# Proxy Browser

Optional client for the [goar-xyz/Proxy](https://github.com/goar-xyz/Proxy) feed. It is not the feed, the scraper, or the checker.

| | |
| --- | --- |
| Landing | [https://goar-xyz.github.io/Proxy/](https://goar-xyz.github.io/Proxy/) |
| List and checker | [https://goar-xyz.github.io/Proxy/list.html](https://goar-xyz.github.io/Proxy/list.html) |
| This browser | [https://goar-xyz.github.io/Proxy/browser/](https://goar-xyz.github.io/Proxy/browser/) |
| Records it loads | `data/live/live.json` in the parent repo |

There is one proxy source. This app reads the scraped list. It does not add its own exits, and it does not use UR Network / bringyour.

## What it does here

- Loads the live feed (local file, then jsDelivr, then GitHub raw).
- Lets you pick a proxy and open a page through Scramjet plus libcurl over a public Wisp relay.
- `socks5://` is sent as `socks5h://` so DNS goes through the proxy.

A proxy that passed the list checker can still fail inside the browser. The list checks the proxy itself. The browser asks that proxy to carry a full page through Wisp.

## What GitHub Pages does not run

`api/session.js`, `api/doh.js`, `api/fetch.js`, and `api/proxy-check.js` are Vercel functions. On GitHub Pages they are inert files. Cloud session save, DoH, the fetch relay, and the server-side probe need a host that actually runs them. Do not treat those settings as part of the public site.

## Credits

UI and shell by [goar-xyz](https://github.com/goar-xyz), MIT. See [LICENSE](LICENSE).

Engines, loaded as shipped in `engine/` and from their CDNs: [Mercury Workshop](https://github.com/MercuryWorkshop) Scramjet, epoxy-transport, libcurl-transport, libcurl.js. Also Shaka Player, JSZip, sql.js, and Eruda. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
