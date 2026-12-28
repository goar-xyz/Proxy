# Third-Party Notices & Runtime Dependencies

`Proxy-Browser` is original software authored and maintained by **goar-xyz**.
It dynamically loads the following open-source libraries at runtime via CDN (jsDelivr). Each library remains the property of its respective authors and is governed by its own license:

## Mercury Workshop
- **[Scramjet](https://github.com/MercuryWorkshop/scramjet)** (`@mercuryworkshop/scramjet@2.1.0`, `@mercuryworkshop/scramjet-controller@0.1.0`) — Client-side Service Worker & DOM rewriting proxy runtime.
- **[Epoxy Transport](https://github.com/MercuryWorkshop/epoxy-tls)** (`@mercuryworkshop/epoxy-transport@3.0.2` / `2.1.27`) — Encrypted TLS/WebSocket transport over Wisp.
- **[Libcurl Transport](https://github.com/MercuryWorkshop/libcurl.js)** (`@mercuryworkshop/libcurl-transport@2.0.6`, `libcurl.js@0.7.4`) — WebAssembly libcurl networking stack over Wisp.

## Other Open-Source Runtime Libraries
- **[Shaka Player](https://github.com/shaka-project/shaka-player)** (`shaka-player@4.12.6`, Apache-2.0) — Adaptive HLS/DASH media playback routed through the proxy fetch pipeline.
- **[JSZip](https://github.com/Stuk/jszip)** (`jszip@3.10.1`, MIT / GPLv3) — Client-side ZIP packaging for session and archive exports.
- **[sql.js](https://github.com/sql-js/sql.js)** (`sql.js@1.12.0`, MIT) — WebAssembly SQLite storage engine.
- **[Eruda](https://github.com/liriliri/eruda)** (`eruda@3.4.1`, MIT) — Optional in-browser mobile developer console.
