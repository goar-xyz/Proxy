// Proxy Browser Service Worker (PWABuilder Offline + Scramjet 2.1.0)
importScripts("https://cdn.jsdelivr.net/npm/@mercuryworkshop/scramjet-controller@0.1.0/dist/controller.sw.js");

const APP_CACHE = "pb-app-shell-v27";
const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./proxies.html",
  "./manifest.json",
  "./css/styles.css",
  "./icon-192.png",
  "./icon-512.png",
  "./icon.svg"
];
function _escErr(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function _buildChromeErrorPage(rawUrl, errText, isOffline) {
  let targetUrl = rawUrl || "";
  try {
    if (self.$scramjetController && typeof self.$scramjetController.decodeUrl === "function") {
      targetUrl = self.$scramjetController.decodeUrl(rawUrl) || rawUrl;
    }
  } catch (_) {}
  let host = targetUrl;
  try { host = new URL(targetUrl).hostname || targetUrl; } catch (_) {}
  const raw = String(errText || "");
  const isTls = /tls handshake|ssl|unexpectedeof|eof/i.test(raw);
  const errCode = isOffline
    ? "ERR_INTERNET_DISCONNECTED"
    : (isTls ? "ERR_SSL_PROTOCOL_ERROR" : (/timeout|timed out/i.test(raw) ? "ERR_CONNECTION_TIMED_OUT" : (/404|not found/i.test(raw) ? "HTTP_ERROR_404" : "ERR_CONNECTION_CLOSED")));
  const title = isOffline ? "No internet" : "This site can\u2019t be reached";
  const subtitle = isOffline
    ? "Try checking your network cables, modem, or Wi-Fi connection."
    : (isTls
      ? `<strong>${_escErr(host)}</strong> unexpectedly closed the connection during the TLS handshake.`
      : `<strong>${_escErr(host)}</strong> unexpectedly closed the connection.`);

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${_escErr(host || "Error")}</title>
<style>
:root{color-scheme:dark light;--bg:#202124;--fg:#e8eaed;--fg2:#9aa0a6;--btn:#8ab4f8;--btn-fg:#202124;--btn2:#303134;--border:#3c4043}
@media(prefers-color-scheme:light){:root{--bg:#fff;--fg:#202124;--fg2:#5f6368;--btn:#1a73e8;--btn-fg:#fff;--btn2:#f1f3f4;--border:#dadce0}}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;justify-content:center;padding:12vh 24px 32px}
.wrap{width:100%;max-width:600px}
.ico{width:48px;height:48px;color:var(--fg2);margin-bottom:24px}
h1{margin:0 0 12px;font-size:24px;font-weight:500;letter-spacing:-.2px}
p{margin:0 0 14px;color:var(--fg2);font-size:15px}
p strong{color:var(--fg);font-weight:500}
.try{margin:0 0 22px;padding-left:20px;color:var(--fg2);font-size:14px}
.try li{margin:4px 0}
.code{font-size:12px;color:var(--fg2);margin-bottom:28px;letter-spacing:.3px}
.actions{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.btn-primary{background:var(--btn);color:var(--btn-fg);border:0;border-radius:999px;padding:9px 22px;font:500 14px/1 inherit;cursor:pointer}
.btn-secondary{background:transparent;color:var(--btn);border:1px solid var(--border);border-radius:999px;padding:8px 18px;font:500 14px/1 inherit;cursor:pointer}
.details{margin-top:24px;padding:12px 14px;border-radius:8px;background:var(--btn2);border:1px solid var(--border);color:var(--fg2);font:12px/1.5 ui-monospace,monospace;word-break:break-word;display:none}
.details.on{display:block}
</style></head><body><main class="wrap">
<svg class="ico" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6h14l10 10v24a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><path d="M28 6v10h10"/><circle cx="20" cy="24" r="1.3" fill="currentColor" stroke="none"/><circle cx="28" cy="24" r="1.3" fill="currentColor" stroke="none"/><path d="M19 33c2-2.2 8-2.2 10 0"/></svg>
<h1>${title}</h1>
<p>${subtitle}</p>
<ul class="try"><li>Checking the connection or switching proxy location</li><li>Reloading the page in a moment</li></ul>
<div class="code">${errCode}</div>
<div class="actions">
  <button class="btn-primary" onclick="location.reload()">Reload</button>
  ${raw ? `<button class="btn-secondary" onclick="document.getElementById('d').classList.toggle('on')">Details</button>` : ""}
</div>
${raw ? `<pre id="d" class="details">${_escErr(raw)}</pre>` : ""}
</main></body></html>`;
}

const OFFLINE_HTML = _buildChromeErrorPage("", "", true);

const HAR_BC = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("pb-har") : null;
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

function _emitSwHar(req, res, startedAt) {
  if (!HAR_BC || !res) return Promise.resolve();
  try {
    const status = res.status || 200;
    const reqHeaders = {};
    try { req.headers.forEach((v, k) => { reqHeaders[k] = v; }); } catch (_) {}
    const resHeaders = {};
    try { res.headers.forEach((v, k) => { resHeaders[k] = v; }); } catch (_) {}
    const mimeType = (resHeaders["content-type"] || "application/octet-stream").split(";")[0].trim();
    const isText = /^(text\/|application\/(json|javascript|x-javascript|xml|xhtml\+xml|x-www-form-urlencoded)|.*\+json|.*\+xml)/i.test(mimeType);

    const targetUrl = (() => {
      try {
        if (self.$scramjetController && typeof self.$scramjetController.decodeUrl === "function") {
          return self.$scramjetController.decodeUrl(req.url) || req.url;
        }
      } catch (_) {}
      return req.url;
    })();

    const post = (bodyStr, isB64) => {
      try {
        HAR_BC.postMessage({
          startedDateTime: new Date(startedAt).toISOString(),
          time: Math.max(1, Date.now() - startedAt),
          url: targetUrl,
          method: req.method || "GET",
          reqHeaders,
          status,
          statusText: res.statusText || "OK",
          resHeaders,
          resBody: bodyStr,
          base64: isB64,
          mimeType
        });
      } catch (_) {}
    };

    if (NULL_BODY_STATUSES.has(status) || !res.body) {
      post("", false);
      return Promise.resolve();
    }

    const contentLen = parseInt(resHeaders["content-length"] || "0", 10) || 0;
    if (!isText || contentLen > 250000) {
      post("", false);
      return Promise.resolve();
    }
    const clone = res.clone();
    return clone.text().then((t) => post(t.slice(0, 250000), false)).catch(() => post("", false));
  } catch (_) {
    return Promise.resolve();
  }
}

async function _notifyClientsToRevive() {
  try {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of list) {
      try { c.postMessage({ $controller$swrevive: {} }); } catch (_) {}
    }
  } catch (_) {}
}

async function _waitForScramjetController(event, maxWaitMs) {
  if (!self.$scramjetController) return false;
  if (self.$scramjetController.shouldRoute(event)) return true;
  await _notifyClientsToRevive();
  const deadline = Date.now() + (maxWaitMs || 1800);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 40));
    if (self.$scramjetController.shouldRoute(event)) return true;
  }
  return self.$scramjetController.shouldRoute(event);
}

function _routeScramjetRequest(event) {
  const startedAt = Date.now();
  const isNav = event.request.mode === "navigate" || event.request.destination === "document";
  return Promise.resolve(self.$scramjetController.route(event)).then(async (res) => {
    if (!res) return res;
    event.waitUntil(_emitSwHar(event.request, res, startedAt));
    if (isNav && res.status >= 500) {
      try {
        const txt = await res.clone().text();
        if (/Internal Service Worker Error|Hyper client:|tls handshake eof|UnexpectedEof/i.test(txt)) {
          return new Response(_buildChromeErrorPage(event.request.url, txt, false), {
            status: res.status,
            statusText: res.statusText || "Connection Error",
            headers: { "Content-Type": "text/html;charset=utf-8", "Referrer-Policy": "no-referrer" }
          });
        }
      } catch (_) {}
    }
    if (NULL_BODY_STATUSES.has(res.status)) return res;
    try {
      const h = new Headers(res.headers);
      h.set("Referrer-Policy", "no-referrer");
      h.set("X-Content-Type-Options", "nosniff");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    } catch (_) { return res; }
  }).catch((err) => {
    if (isNav) {
      return new Response(_buildChromeErrorPage(event.request.url, String((err && err.message) || err || "Connection failed"), false), {
        status: 502,
        statusText: "Connection Error",
        headers: { "Content-Type": "text/html;charset=utf-8", "Referrer-Policy": "no-referrer" }
      });
    }
    return Response.error();
  });
}

function _extractScramjetTargetFromReferrer(ref) {
  try {
    if (!ref) return null;
    const u = new URL(ref);
    const idx = u.pathname.indexOf("/scramjet/");
    if (idx === -1) return null;
    const prefix = u.pathname.slice(0, idx + "/scramjet/".length);
    const encoded = u.pathname.slice(prefix.length) + u.search + u.hash;
    const decoded = decodeURIComponent(encoded);
    if (!/^https?:\/\//i.test(decoded)) return null;
    return { prefix, targetUrl: decoded };
  } catch (_) {
    return null;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== APP_CACHE).map((k) => caches.delete(k)));
    if (self.registration && self.registration.navigationPreload) {
      await self.registration.navigationPreload.enable().catch(() => {});
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (self.$scramjetController && self.$scramjetController.shouldRoute(event)) {
    event.respondWith(_routeScramjetRequest(event));
    return;
  }

  const req = event.request;
  const url = new URL(req.url);

  // If the SW woke up from idle before controller.api.js re-registered its MessageChannel,
  // NEVER let /scramjet/... fall through to GitHub Pages (which returns 404).
  if (url.origin === self.location.origin && url.pathname.includes("/scramjet/")) {
    const isNav = req.mode === "navigate" || req.destination === "document";
    event.respondWith((async () => {
      const ready = await _waitForScramjetController(event, 1800);
      if (ready) return _routeScramjetRequest(event);
      if (isNav) {
        return new Response(
          `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Loading...</title><script>setTimeout(function(){location.reload();},350);<\/script></head><body style="margin:0;background:#202124;color:#e8eaed;font:14px system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100dvh">Reconnecting proxy service worker...</body></html>`,
          { status: 503, statusText: "Service Worker Reviving", headers: { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store" } }
        );
      }
      return new Response("", { status: 503, statusText: "Service Worker Reviving" });
    })());
    return;
  }

  if (req.method !== "GET") return;
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  event.respondWith((async () => {
    try {
      const preload = event.preloadResponse ? await event.preloadResponse : null;
      const res = preload || await fetch(req, { cache: "no-store" });
      if (res && res.status === 404) {
        // Check if an escaped root-relative request came from a proxied Scramjet page
        const refInfo = _extractScramjetTargetFromReferrer(req.referrer);
        if (refInfo && (req.mode === "navigate" || req.destination === "document")) {
          const targetOrigin = new URL(refInfo.targetUrl).origin;
          const basePrefix = refInfo.prefix;
          const appBase = basePrefix.slice(0, -"/scramjet/".length);
          let relPath = url.pathname;
          if (appBase && relPath.startsWith(appBase + "/")) {
            relPath = relPath.slice(appBase.length);
          }
          const fixedTarget = targetOrigin + relPath + url.search + url.hash;
          return Response.redirect(self.location.origin + basePrefix + encodeURIComponent(fixedTarget), 302);
        }
        if (req.mode === "navigate" || req.destination === "document") {
          return new Response(_buildChromeErrorPage(req.url, "404 Not Found", false), {
            status: 404,
            statusText: "Not Found",
            headers: { "Content-Type": "text/html;charset=utf-8", "Referrer-Policy": "no-referrer" }
          });
        }
      }
      if (res && res.ok && res.type === "basic") {
        const copy = res.clone();
        caches.open(APP_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (_) {
      const cached = await caches.match(req);
      if (cached) return cached;
      if (req.mode === "navigate") {
        return (await caches.match("./index.html")) || new Response(OFFLINE_HTML, { status: 200, headers: { "Content-Type": "text/html;charset=utf-8" } });
      }
      return Response.error();
    }
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("sync", () => {});
self.addEventListener("periodicsync", () => {});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      if (clients.length) return clients[0].focus();
      return self.clients.openWindow("./index.html");
    })
  );
});
