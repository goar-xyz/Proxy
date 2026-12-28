# Proxy

Automated, zero-auth public proxy list and Open API updated **every hour** via GitHub Actions.

Every candidate proxy is checked asynchronously across **HTTP**, **SOCKS4**, and **SOCKS5**, graded for anonymity (`elite`, `anonymous`, `transparent`), strictly deduplicated by unique **exit IP**, and enriched **100% offline** using all three **MaxMind GeoLite2** databases (`City`, `Country`, and `ASN`) paired with official AWS, Google Cloud, and Cloudflare CIDR ranges.

- **Live Web App (single-file HTML):** [`https://goar-xyz.github.io/Proxy/`](https://goar-xyz.github.io/Proxy/)
- **jsDelivr CDN Base:** `https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main`
- **GitHub Raw Base:** `https://raw.githubusercontent.com/goar-xyz/Proxy/main`

---

## Features

- **Hourly Self-Checked Sync** — Runs every hour (`cron: "15 * * * *"`) with `asyncio` + `aiohttp` + `aiohttp-socks` (400 concurrent checks by default) and automatically purges the jsDelivr edge cache after every commit.
- **Strict Unique `exitIp` Deduplication** — Keeps only the single cleanest, lowest-latency proxy per distinct external exit IP.
- **Offline GeoLite2 Enrichment (No API Rate Limits)** — Downloads and combines all three databases from [`6Kmfi6HP/maxmind`](https://github.com/6Kmfi6HP/maxmind) with zero external GeoIP API fallback:
  - `GeoLite2-City.mmdb` — city, region, timezone, latitude/longitude
  - `GeoLite2-Country.mmdb` — country ISO code & continent verification
  - `GeoLite2-ASN.mmdb` — ASN (`AS#####`) and ISP / organization name
- **Accurate Network Classification** — Combines official **AWS**, **GCP**, and **Cloudflare** CIDR lists with `GeoLite2-ASN` keyword rules to classify exits as `Residential`, `Mobile`, or `Corporate`.
- **Proxy Checker & Webhook Sync** — Paste or upload custom proxy lists from the web UI's **Check** modal (wired to your GitHub webhook `repository_dispatch` trigger), run `workflow_dispatch` (`check_mode: merge_only`), or drop `.txt` files into `data/submissions/`.
- **Single-File Minimal Frontend** — One self-contained `index.html` with dynamic Country / Type / Status cross-filtering, instant ASN/ISP/City/Region/Timezone/Exit-IP search, expandable GeoLite2 detail cards, live Stats dashboard, Check & Add modal, Open API explorer, and Download/Copy menu.

---

## Public CDN Endpoints

All text endpoints are CORS-enabled, require **no API key**, and return one `protocol://ip:port` per line (except `plain.txt`, which returns `ip:port` only).

| Endpoint | Description |
| --- | --- |
| `/data/live/all.txt` | All live unique-exit proxies (`protocol://ip:port`) |
| `/data/live/plain.txt` | All live unique-exit proxies (`ip:port` only) |
| `/data/live/elite.txt` | Elite anonymity proxies only (zero leaked headers) |
| `/data/live/fastest.txt` | Top 100 lowest-latency live proxies |
| `/data/live/live.json` | Structured JSON enriched with full GeoLite2 metadata |
| `/data/live/stats.json` | Hourly summary stats, top countries, cities, and ASNs |
| `/data/asn/top.json` | Top 100 ASNs ranked by live unique exit count |
| `/data/type/{type}.txt` | `http`, `socks4`, `socks5`, `residential`, `mobile`, `corporate` |
| `/data/country/{CC}.txt` | All live protocols for a 2-letter ISO country code (e.g. `US`, `DE`, `AU`) |
| `/data/country/{proto}/{CC}.txt` | Filtered by protocol (`http`, `socks4`, `socks5`) and country code |

---

## Quick Start

### cURL
```bash
curl -fsSL "https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/all.txt"
```

### Python
```python
import urllib.request

url = "https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/type/residential.txt"
proxies = urllib.request.urlopen(url).read().decode().splitlines()
print(f"Loaded {len(proxies)} residential proxies")
```

### JavaScript
```javascript
const res = await fetch("https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/live.json");
const proxies = await res.json();
const au = proxies.filter(p => p.countryCode === "AU");
console.log(au);
```

---

## Checking & Auto-Adding Your Own Proxies

You can verify **any amount** of proxies and automatically merge live unique exits into the repository in three ways:

1. **Web UI (`index.html` → Check)** — Paste proxies or upload a `.txt` file to clean/deduplicate them in the browser and trigger the dedicated **Quick Proxy Check (Webhook)** workflow (`check-proxies.yml`, `repository_dispatch` event `check-proxies`).
2. **GitHub Actions (`workflow_dispatch`)** — Open **Actions → Quick Proxy Check (Webhook) → Run workflow** and paste your list into `custom_proxies`.
3. **Large lists (10,000+ proxies)** — Commit one or more `.txt` files into `data/submissions/` (picked up automatically on the next hourly run) or run locally:
   ```bash
   pip install aiohttp aiohttp-socks maxminddb
   python3 sync_proxies.py --input my_proxies.txt --mode merge_only
   ```

---

## JSON Schema (`data/live/live.json`)

```json
{
  "dsn": "203.0.113.10:8080",
  "proto": "http",
  "uri": "http://203.0.113.10:8080",
  "exitIp": "203.0.113.10",
  "anonymity": "elite",
  "latencyMs": 312,
  "countryCode": "AU",
  "country": "Australia",
  "continent": "OC",
  "region": "New South Wales",
  "city": "Sydney",
  "lat": -33.869,
  "lon": 151.209,
  "timezone": "Australia/Sydney",
  "asn": "AS1221",
  "isp": "Telstra Limited",
  "cloud": "",
  "ipType": "Mobile",
  "checkedAt": "2026-12-27T09:15:00+00:00"
}
```

---

## Repository Layout

```text
.
├── .github/workflows/
│   ├── daily-proxy-sync.yml   # Hourly full feed sync + GeoLite2 + CDN purge
│   └── check-proxies.yml      # Separate fast webhook quick-check & merge workflow
├── sync_proxies.py            # Async checker, exitIp dedup & GeoLite2 enricher
├── data/
│   ├── live/                  # all.txt, plain.txt, elite.txt, fastest.txt, live.json, stats.json
│   ├── type/                  # http, socks4, socks5, residential, mobile, corporate
│   ├── country/               # <CC>.txt and <proto>/<CC>.txt
│   ├── asn/                   # top.json
│   └── submissions/           # Drop custom .txt proxy lists here for auto-checking
├── index.html                 # Single-file web app (browser, check, API, stats, docs)
├── openapi.json               # OpenAPI 3.0.3 specification
└── README.md
```

---

## Disclaimer

This repository aggregates and verifies publicly available free proxy lists automatically. Free public proxies are operated by third parties, are inherently unstable, and may log traffic. Never send passwords, cookies, banking details, or sensitive data through public proxies. Provided as-is under the MIT License for testing, research, and legitimate automation.
