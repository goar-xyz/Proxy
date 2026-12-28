import net from 'node:net';

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIPv4(h)) {
    const parts = h.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  if (net.isIPv6(h)) {
    if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  }
  return false;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const target = String(req.query?.url || '').trim();
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return res.status(400).json({ ok: false, error: 'Invalid URL.' });
  }

  if (!['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol) || isBlockedHost(parsed.hostname)) {
    return res.status(403).json({ ok: false, error: 'Blocked protocol or private host.' });
  }

  const probeUrl = parsed.href.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);

  try {
    const r = await fetch(probeUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: ac.signal,
      headers: { 'User-Agent': 'ProxyBrowser-EdgeProbe/1.0' }
    });
    clearTimeout(timer);
    return res.status(200).json({
      ok: r.status < 500,
      status: r.status,
      latencyMs: Date.now() - t0,
      target: parsed.href
    });
  } catch (err) {
    clearTimeout(timer);
    return res.status(200).json({
      ok: false,
      status: 0,
      latencyMs: Date.now() - t0,
      error: String(err?.message || err),
      target: parsed.href
    });
  }
}
