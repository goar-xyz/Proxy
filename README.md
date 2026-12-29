# Proxy

Public proxy feed. Candidates are scraped, checked, deduplicated by exit IP, tagged with offline GeoLite2, and published as plain files. No account, no key.

The list and the files are the product. The [browser](browser/) is an optional client that reads the same feed. It is not a second source and it does not replace the API.

**Site:** [https://goar-xyz.github.io/Proxy/](https://goar-xyz.github.io/Proxy/)  
**List and checker:** [https://goar-xyz.github.io/Proxy/list.html](https://goar-xyz.github.io/Proxy/list.html)  
**Browser (extra):** [https://goar-xyz.github.io/Proxy/browser/](https://goar-xyz.github.io/Proxy/browser/)  
**CDN:** `https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main`  
**Raw:** `https://raw.githubusercontent.com/goar-xyz/Proxy/main`  
**Spec:** [`openapi.json`](openapi.json)

---

## What you can do

| | What it is |
| --- | --- |
| **Live list** | Filter, copy, export, and check your own proxies in the browser. |
| **Files** | `all.txt`, `live.json`, per-protocol, per-country. CORS is open. |
| **Scraper** | Hourly GitHub Action. Rebuilds the live zones. Archive is append-only. |
| **Quick check** | `repository_dispatch` workflow. Verifies a list you send and merges survivors. |
| **Browser** | Optional. Loads `data/live/live.json` and opens pages through a Wisp relay. |
| **Share links** | V2Ray, VLESS, VMess, Shadowsocks, Trojan, Hysteria2, and a Shadowrocket subscription. Separate files. Not exit-IP checked. |

---

## Why the feed is different

Most free lists are a stale paste. This one:

- **Rebuilds on a schedule.** Dead proxies leave the live files. They stay in the archive.
- **One exit IP, one row.** The cleanest record wins.
- **Geo is offline.** City, country, ASN from GeoLite2 on the runner. The databases are not committed.
- **Classified.** Residential, mobile, or corporate, using cloud CIDRs plus ASN.
- **Graded.** Elite, anonymous, or transparent, from the check response headers.
- **Two workflows that do not share a lock.** Hourly full sync, and a short webhook merge.

---

## Files

| Path | Content |
| --- | --- |
| `/data/live/all.txt` | Live proxies, `protocol://ip:port` |
| `/data/live/plain.txt` | Same list, `ip:port` only |
| `/data/live/elite.txt` | Elite only |
| `/data/live/fastest.txt` | Top 100 by latency |
| `/data/live/live.json` | Full records |
| `/data/live/stats.json` | Counts |
| `/data/asn/top.json` | Top ASNs |
| `/data/type/{http,socks4,socks5,residential,mobile,corporate}.txt` | By protocol or class |
| `/data/country/{CC}.txt` | By ISO country |
| `/data/country/{proto}/{CC}.txt` | Protocol and country |
| `/data/archive/master.txt` | Every candidate ever pulled |
| `/data/archive/live-master.txt` | Every URI that ever passed |

Text files are one entry per line.

### Share links

Scraped from public V2Ray, Shadowsocks, Trojan, and Shadowrocket subscriptions (plain text and base64). A link is kept when the URI parses. It is not run through the HTTP/SOCKS exit check, and it does not get a GeoLite2 record.

| Path | Content |
| --- | --- |
| `/data/share/all.txt` | Every parsed share link |
| `/data/share/v2ray.txt` | VLESS + VMess + Trojan, one per line |
| `/data/share/v2ray-base64.txt` | Same set, base64 subscription |
| `/data/share/shadowrocket.txt` | Base64 of every share link (Shadowrocket / 小火箭) |
| `/data/share/vless.txt` | VLESS |
| `/data/share/vmess.txt` | VMess |
| `/data/share/ss.txt` | Shadowsocks (`ss://`) |
| `/data/share/ssr.txt` | ShadowsocksR |
| `/data/share/trojan.txt` | Trojan |
| `/data/share/hysteria2.txt` | Hysteria2 |
| `/data/share/tuic.txt` | TUIC |
| `/data/share/index.json` | Counts |
| `/data/share/sources.json` | Which feeds answered |
| `/data/share/gists.txt` | Gist URLs discovered inside those feeds |

Page: [share.html](https://goar-xyz.github.io/Proxy/share.html)

```bash
curl -fsSL "https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/all.txt"
```

```javascript
const data = await fetch("https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/live.json").then(r => r.json());
```

---

## Checking a list you already have

The page does not take a GitHub token.

1. Open the [list](https://goar-xyz.github.io/Proxy/list.html) and press **Check**. That runs in your browser.
2. For a server-side merge into the public feed, either commit a `.txt` into `data/submissions/` (next hourly run) or dispatch the workflow. The token stays on the machine that calls the API, never in the page.

```bash
curl -X POST \
  -H "Accept: application/vnd.github+json" \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  https://api.github.com/repos/goar-xyz/Proxy/dispatches \
  -d '{"event_type":"check-proxies","client_payload":{"custom_proxies":"1.2.3.4:8080\n5.6.7.8:1080"}}'
```

Local merge, same script the Action runs:

```bash
pip install aiohttp aiohttp-socks maxminddb
python3 sync_proxies.py --input list.txt --mode merge_only
```

`merge_only` checks what you sent, enriches what survived, and merges by exit IP. `full` rebuilds from the scraped set.

---

## Workflows

| Workflow | Trigger | Mode | Limit |
| --- | --- | --- | --- |
| Hourly Proxy Sync (GeoLite2) | `15 * * * *`, push of the script or workflow, manual | `full` | 45 min |
| Quick Proxy Check (Webhook) | `repository_dispatch: check-proxies`, manual | `merge_only` | 10 min |

Both rebase before pushing. Concurrency groups keep them apart. Details: [SETUP.md](SETUP.md).

---

## Pages

GitHub Pages serves the `main` branch from `/`.

| URL | Role |
| --- | --- |
| `/` | Landing page |
| `/list.html` | Live list and in-browser checker |
| `/share.html` | V2Ray, Shadowsocks, Trojan, Shadowrocket files |
| `/browser/` | Optional proxy browser |
| `/openapi.json` | API spec |

---

## Browser

`browser/` is a separate PWA. It consumes `data/live/live.json`. It does not scrape, and it does not publish.

On GitHub Pages the static shell works: pick a proxy from this feed and browse through Wisp. The files in `browser/api/` (`session`, `doh`, `fetch`, `proxy-check`) are Vercel functions. Pages will not run them. Treat cloud session and those relays as optional if you deploy that folder to a host that executes them.

---

## License

MIT. The lists are public data. Use them responsibly.
