import crypto from 'node:crypto';

const SESSION_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;
const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB cap per encrypted session

function setCors(req, res) {
  const origin = req.headers.origin || '';
  const allowed = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (allowed.length === 0 || allowed.includes('*') || (origin && allowed.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function getS3Config() {
  const endpoint = String(process.env.S3_ENDPOINT || 'https://s3.eu-paris-1.megas4.com').replace(/\/+$/, '');
  const bucket = String(process.env.S3_BUCKET || '').trim();
  const region = String(process.env.S3_REGION || 'eu-paris-1').trim() || 'eu-paris-1';
  const prefix = String(process.env.S3_PREFIX || 'sessions').replace(/^\/+|\/+$/g, '') || 'sessions';
  const accessKey = String(process.env.S3_ACCESS_KEY_ID || '').trim();
  const secretKey = String(process.env.S3_SECRET_ACCESS_KEY || '').trim();
  return { endpoint, bucket, region, prefix, accessKey, secretKey };
}

function hmac(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data || '').digest('hex');
}

async function signedS3Request(cfg, method, objectKey, bodyStr = '') {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const fullUrl = new URL(`${cfg.endpoint}/${cfg.bucket}/${objectKey}`);
  const host = fullUrl.host;
  const payloadHash = sha256Hex(bodyStr);

  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalReq = `${method}\n${fullUrl.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalReq)}`;

  const kDate = hmac(`AWS4${cfg.secretKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const auth = `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(fullUrl.href, {
    method,
    headers: {
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'Authorization': auth,
      ...(bodyStr ? { 'Content-Type': 'application/json' } : {})
    },
    body: method === 'PUT' ? bodyStr : undefined
  });
}

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const cfg = getS3Config();
  const configured = Boolean(cfg.endpoint && cfg.bucket && cfg.accessKey && cfg.secretKey);

  if (req.query?.health === '1' || req.method === 'HEAD') {
    return res.status(200).json({
      ok: true,
      mode: 'vercel-s3',
      configured,
      region: cfg.region,
      prefix: cfg.prefix
    });
  }

  if (!configured) {
    return res.status(503).json({
      ok: false,
      error: 'Vercel S3 Vault not configured. Set S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY in Vercel Environment Variables.'
    });
  }

  const sessionId = String(req.query?.id || '').trim();
  if (!SESSION_ID_RE.test(sessionId)) {
    return res.status(400).json({ ok: false, error: 'Invalid session ID format.' });
  }

  const objectKey = `${cfg.prefix}/${sessionId}.pbenc`;

  try {
    if (req.method === 'GET') {
      const upstream = await signedS3Request(cfg, 'GET', objectKey, '');
      if (upstream.status === 404) {
        return res.status(404).json({ ok: false, error: 'Session not found.' });
      }
      if (!upstream.ok) {
        return res.status(upstream.status).json({ ok: false, error: `Upstream S3 GET HTTP ${upstream.status}` });
      }
      const text = await upstream.text();
      res.setHeader('Content-Type', 'application/json');
      return res.status(200).send(text);
    }

    if (req.method === 'PUT') {
      const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
      if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
        return res.status(413).json({ ok: false, error: 'Encrypted session exceeds 4 MB limit.' });
      }
      let parsed;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return res.status(400).json({ ok: false, error: 'Body must be valid JSON.' });
      }
      if (!parsed || parsed.id !== sessionId || typeof parsed.encrypted !== 'string' || !parsed.encrypted) {
        return res.status(400).json({ ok: false, error: 'Payload must contain matching id and client-encrypted ciphertext.' });
      }
      const upstream = await signedS3Request(cfg, 'PUT', objectKey, rawBody);
      if (!upstream.ok) {
        return res.status(upstream.status).json({ ok: false, error: `Upstream S3 PUT HTTP ${upstream.status}` });
      }
      return res.status(200).json({ ok: true, id: sessionId, objectKey });
    }

    if (req.method === 'DELETE') {
      const upstream = await signedS3Request(cfg, 'DELETE', objectKey, '');
      if (!upstream.ok && upstream.status !== 404) {
        return res.status(upstream.status).json({ ok: false, error: `Upstream S3 DELETE HTTP ${upstream.status}` });
      }
      return res.status(200).json({ ok: true, deleted: sessionId });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return res.status(502).json({ ok: false, error: String(err?.message || err) });
  }
}
