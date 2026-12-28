import net from 'node:net';

const MAX_BYTES = 4 * 1024 * 1024;

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIPv4(h)) {
    const p = h.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
  }
  if (net.isIPv6(h)) {
    if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  }
  return false;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : {};
  const target = String(req.query?.url || body.url || '').trim();
  const method = String(body.method || req.query?.method || 'GET').toUpperCase();

  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return res.status(400).json({ error: 'Invalid target URL.' });
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || isBlockedHost(parsed.hostname)) {
    return res.status(403).json({ error: 'Blocked protocol or private network host.' });
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 12000);

  try {
    const fwdHeaders = { ...(body.headers || {}) };
    delete fwdHeaders.host;
    delete fwdHeaders.Host;
    delete fwdHeaders.origin;
    delete fwdHeaders.referer;
    if (!fwdHeaders['User-Agent'] && !fwdHeaders['user-agent']) {
      fwdHeaders['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    }

    const upstream = await fetch(parsed.href, {
      method,
      headers: fwdHeaders,
      body: ['POST', 'PUT', 'PATCH'].includes(method) && body.body != null ? body.body : undefined,
      redirect: 'follow',
      signal: ac.signal
    });
    clearTimeout(timer);

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) {
      return res.status(413).json({ error: 'Response exceeds 4 MB edge relay cap.' });
    }

    const ct = upstream.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('X-Relay-Status', String(upstream.status));
    res.setHeader('X-Relay-Final-Url', upstream.url || parsed.href);
    res.setHeader('Content-Type', ct);
    return res.status(upstream.status).send(buf);
  } catch (err) {
    clearTimeout(timer);
    return res.status(502).json({ error: String(err?.message || err) });
  }
}
