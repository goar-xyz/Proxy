# Proxy

Public, zero-auth, hourly-verified proxy feed. Every listed proxy is live-checked across HTTP, SOCKS4, and SOCKS5, graded for anonymity, deduplicated by unique exit IP, and enriched offline with MaxMind GeoLite2 (City + Country + ASN) plus official AWS, GCP, and Cloudflare CIDR ranges.

**Live app:** [https://goar-xyz.github.io/Proxy/](https://goar-xyz.github.io/Proxy/)  
**CDN:** `https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main`  
**Raw:** `https://raw.githubusercontent.com/goar-xyz/Proxy/main`

---

## Why this one

Most free proxy lists are stale dumps. This one is different:

- **Hourly full rebuild** — every candidate is re-checked; dead proxies disappear.
- **Strict unique exit IP** — one cleanest entry per external IP (no duplicate exits).
- **Offline GeoLite2** — city, region, timezone, lat/lon, country, ASN, ISP. No rate-limited GeoIP API.
- **Accurate network class** — Residential / Mobile / Corporate using official cloud CIDR lists + ASN rules.
- **Anonymity grade** — elite / anonymous / transparent, measured from header echo.
- **Two isolated workflows** — hourly full sync and a fast webhook quick-check that merges without colliding.
- **Append-only history** — `data/archive/master.txt` and `live-master.txt` keep every candidate and every live URI ever seen.
- **Single-file UI** — filter by country, protocol, type, search ASN/ISP/city, expand GeoLite2 cards, check your own lists, copy or download.
- **Zero auth, CORS-ready** — every text and JSON endpoint is public.

---

## Endpoints

| Path | Content |
| --- | --- |
| `/data/live/all.txt` | All live unique-exit proxies (`protocol://ip:port`) |
| `/data/live/plain.txt` | Same list, `ip:port` only |
| `/data/live/elite.txt` | Elite anonymity only |
| `/data/live/fastest.txt` | Top 100 by latency |
| `/data/live/live.json` | Full structured records (exitIp, anonymity, latency, GeoLite2, ipType, …) |
| `/data/live/stats.json` | Counts, top countries, cities, ASNs |
| `/data/asn/top.json` | Top 100 ASNs |
| `/data/type/{http\|socks4\|socks5\|residential\|mobile\|corporate}.txt` | By protocol or class |
| `/data/country/{CC}.txt` | All protocols for an ISO country |
| `/data/country/{proto}/{CC}.txt` | Protocol + country |

All text endpoints are one entry per line. JSON is pretty-printed.

---

## Quick start

```bash
curl -fsSL "https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/all.txt"
```

```python
import urllib.request
url = "https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/type/residential.txt"
print(len(urllib.request.urlopen(url).read().decode().splitlines()), "residential")
```

```javascript
const data = await fetch("https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/live.json").then(r => r.json());
console.log(data.filter(p => p.countryCode === "US").length, "US exits");
```

---

## Checking your own proxies

Three ways, no token in the browser:

1. **Web UI** — open the live app, click **Check**, paste or upload a list. The page cleans and copies it. Then either:
   - Go to **Actions → Quick Proxy Check (Webhook) → Run workflow** and paste the list, or
   - Commit a `.txt` into `data/submissions/` (picked up on the next hourly run).
2. **API dispatch** (server-side only) — POST to `https://api.github.com/repos/goar-xyz/Proxy/dispatches` with `event_type: "check-proxies"` and `client_payload.custom_proxies`. Requires a token with `repo` scope; never put the token in the page.
3. **Local** — `pip install aiohttp aiohttp-socks maxminddb && python3 sync_proxies.py --input list.txt --mode merge_only`

The quick-check workflow runs in `merge_only` mode: verifies the submitted proxies, enriches survivors, merges them into the existing live set (still deduplicated by exit IP), and regenerates every zone.

---

## What is kept

- **Live zones** (`data/live`, `data/type`, `data/country`, `data/asn`) — wiped and rebuilt every successful run from the current verified unique-exit set.
- **History** — `data/archive/master.txt` (every candidate ever pulled) and `data/archive/live-master.txt` (every URI that ever passed). Daily snapshots in `data/archive/daily/`.
- **GeoLite2** — temporary on the runner only (`.mmdb/`). Re-downloaded if missing or older than 24 h. Never committed.

---

## Workflows

| Workflow | Trigger | Mode | Timeout |
| --- | --- | --- | --- |
| Hourly Proxy Sync (GeoLite2) | `cron: 15 * * * *`, push to script/workflow, manual | `full` | 45 min |
| Quick Proxy Check (Webhook) | `repository_dispatch: check-proxies`, manual | `merge_only` | 10 min |

Both use the same `sync_proxies.py`, both rebase before push, and both purge the jsDelivr edge cache after a successful commit. Concurrency groups keep them from colliding.

---

## Pages

GitHub Pages is enabled from the `main` branch root. The single `index.html` is the live app.

---

## License

MIT. The proxy lists themselves are public data; use them responsibly.


## Browser

The proxy browser PWA lives in `/browser/`. It uses the same live feed produced by this repo (`data/live/live.json`).

- Local path: `browser/index.html`
- Pages: `https://goar-xyz.github.io/Proxy/browser/`

No separate proxy source. All nodes come from the scraped, verified set in this repository.
