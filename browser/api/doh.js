export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const name = String(req.query?.name || '').trim();
  const type = String(req.query?.type || 'A').trim().toUpperCase();
  if (!name || name.length > 253 || !/^[a-zA-Z0-9._-]+$/.test(name)) {
    return res.status(400).json({ error: 'Invalid domain name.' });
  }
  if (!['A', 'AAAA', 'TXT', 'CNAME', 'MX', 'NS', 'HTTPS'].includes(type)) {
    return res.status(400).json({ error: 'Unsupported DNS record type.' });
  }

  const cfUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`;
  const ggUrl = `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`;

  try {
    const data = await Promise.any([
      fetch(cfUrl, { headers: { Accept: 'application/dns-json' } }).then(r => {
        if (!r.ok) throw new Error(`CF ${r.status}`);
        return r.json();
      }),
      fetch(ggUrl, { headers: { Accept: 'application/dns-json' } }).then(r => {
        if (!r.ok) throw new Error(`Google ${r.status}`);
        return r.json();
      })
    ]);
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({ error: 'All DoH upstreams failed', detail: String(err?.message || err) });
  }
}
