# Proxy Browser

A standalone, zero-install **Scramjet 2.1.0 + Wisp** Progressive Web App (PWA) browser authored and maintained by **[goar-xyz](https://github.com/goar-xyz)**. Designed for both desktop and mobile browsers, with encrypted resumable cloud sessions, live self-checked proxy routing, full HAR 1.2 capture, and Vercel Serverless / Edge acceleration.

---

## Key Capabilities

- **Dual Proxy Engine**: Runs **Scramjet 2.1.0** Service Worker rewriting (`sw.js`) with **Epoxy** and **libcurl.js** WebAssembly transports over Wisp, plus automatic Wisp failover.
- **Live 3-Hour Proxy Feed & Developer Portal**: Automatically pulls and ranks verified `elite` residential/mobile proxies from `goar-xyz/Proxy`, with a dedicated status dashboard (`proxies.html`) and API documentation (`api.html`).
- **Rammerhead-Style Encrypted Cloud Sessions**: Client-side **AES-256-GCM** encrypted session snapshots (`PB.S3Sessions`) keyed by unguessable 144-bit session IDs, backed transparently by `/api/session` on Vercel or custom S3/pre-signed storage on static hosts.
- **Full HAR 1.2 Capture (IndexedDB Vault)**: Records both main-thread `workerFetch` and Service Worker `/scramjet/*` traffic (text + `base64` binary payloads, cookies, and timings) into an async IndexedDB vault (`pb_har_vault_db`).
- **Privacy, Anti-Debug & Userscripts**: Device-aware random fingerprints (`PB.Fingerprint`), `Referrer-Policy: no-referrer`, tracking parameter stripping, WebRTC local-IP filtering, `debugger;` trap neutralization, and Tampermonkey-compatible `@match`/`GM_*` userscripts (`PB.UserScripts`).
- **Vercel Edge Enhancements**: `COOP`/`COEP` (`credentialless`) headers unlocking `SharedArrayBuffer` & multi-threaded WASM, CORS-free DNS-over-HTTPS (`/api/doh`), edge proxy/Wisp health probes (`/api/proxy-check`), and an SSRF-protected HTTP fallback relay (`/api/fetch`).

---

## Project Structure

```text
├── index.html               # PWA browser shell
├── proxies.html             # Live proxy availability dashboard
├── api.html                 # Developer API documentation
├── sw.js                    # Scramjet 2.1.0 Service Worker + HAR telemetry
├── manifest.json            # Installable PWA manifest & icons
├── vercel.json              # COOP/COEP headers, instant SW cache rules, /api routing
├── .env.example             # Template for Vercel server-side environment variables
├── api/
│   ├── session.js           # Zero-key S3 encrypted session vault (AWS SigV4)
│   ├── doh.js               # DNS-over-HTTPS resolver (Cloudflare + Google)
│   ├── proxy-check.js       # Server-side proxy/Wisp latency & health probe
│   └── fetch.js             # SSRF-protected HTTP fallback relay
├── css/styles.css           # Responsive desktop & mobile stylesheet
├── js/
│   ├── core/                # Config, DOM helpers, state, SQLite WASM DB
│   ├── proxy/               # Wisp/libcurl workers, Scramjet rewriter, proxy feed
│   ├── modules/             # S3 sessions, crypto, fingerprints, userscripts, Shaka
│   ├── browser/             # Tabs, HAR vault, media sniffer, downloads, deep search
│   ├── ui/                  # Settings, cookie editor, location studio
│   └── boot.js              # Startup orchestrator
├── LICENSE                  # MIT License (Copyright © 2026 goar-xyz)
└── THIRD_PARTY_NOTICES.md   # Runtime CDN library attributions
```

---


## Credits & Acknowledgments

Original codebase and UI by **[goar-xyz](https://github.com/goar-xyz)**, licensed under the [MIT License](./LICENSE).

Runtime proxy and media engines are loaded via CDN and remain the work of their respective authors (see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)):
- **[Mercury Workshop](https://github.com/MercuryWorkshop)** — `Scramjet` (`2.1.0`), `scramjet-controller`, `epoxy-transport`, `libcurl-transport`, and `libcurl.js`.
- **Shaka Player**, **JSZip**, **sql.js**, and **Eruda** — adaptive streaming, ZIP archiving, SQLite WASM, and mobile DevTools.
