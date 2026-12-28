/* Proxy Browser — Hardened BareMux v2.1.7 Worker (HTTP/2 sanitization, transient retry & transparent non-blocking HAR 1.2 capture) */
!function(){"use strict";
const postMsg = MessagePort.prototype.postMessage;
let canTransferStream = null;
const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-connection", "transfer-encoding",
  "upgrade", "http2-settings", "proxy-authenticate", "proxy-authorization"
]);

// Dedicated non-blocking HAR telemetry channel (zero interference with BareMux traffic)
const harChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("proxy-browser-har-v1") : null;
let harEnabled = true;
let harIncludeBodies = true;
const MAX_TEXT_CAPTURE = 512 * 1024;   // 512 KB for HTML/JSON/JS/CSS/text
const MAX_BIN_CAPTURE = 128 * 1024;    // 128 KB for small images/assets
const MAX_REQ_CAPTURE = 256 * 1024;    // 256 KB for POST/PUT request bodies

if (harChannel) {
  harChannel.onmessage = (ev) => {
    const d = ev && ev.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "har-config") {
      if (typeof d.enabled === "boolean") harEnabled = d.enabled;
      if (typeof d.includeBodies === "boolean") harIncludeBodies = d.includeBodies;
    }
  };
}

function sanitizeHeaders(raw) {
  if (!raw || typeof raw !== "object") return raw;
  const out = {};
  const entries = raw instanceof Headers
    ? Array.from(raw.entries())
    : Array.isArray(raw)
      ? raw
      : Object.entries(raw);
  for (let i = 0; i < entries.length; i++) {
    const pair = entries[i];
    if (!pair || !pair[0]) continue;
    const k = String(pair[0]).trim();
    const kl = k.toLowerCase();
    if (!k || k.startsWith(":") || HOP_BY_HOP.has(kl)) continue;
    if (kl === "te" && String(pair[1] || "").toLowerCase() !== "trailers") continue;
    if (pair[1] === undefined || pair[1] === null) continue;
    out[k] = String(pair[1]);
  }
  return out;
}

function normalizeHeaderPairs(raw) {
  const pairs = [];
  if (!raw || typeof raw !== "object") return pairs;
  if (raw instanceof Headers) {
    raw.forEach((v, k) => pairs.push([String(k), String(v)]));
    return pairs;
  }
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      if (p && p[0]) pairs.push([String(p[0]), String(p[1] ?? "")]);
    }
    return pairs;
  }
  for (const k of Object.keys(raw)) {
    const val = raw[k];
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) pairs.push([k, String(val[i] ?? "")]);
    } else if (val !== undefined && val !== null) {
      pairs.push([k, String(val)]);
    }
  }
  return pairs;
}

function getHeaderCI(pairs, lowerName) {
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0].toLowerCase() === lowerName) return pairs[i][1];
  }
  return "";
}

function isTextMime(mime) {
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  if (!m) return true;
  if (m.startsWith("text/")) return true;
  if (m === "application/json" || m === "application/javascript" || m === "application/x-javascript" ||
      m === "application/xml" || m === "application/xhtml+xml" || m === "application/x-www-form-urlencoded" ||
      m === "image/svg+xml" || m === "application/manifest+json" || m === "application/graphql") return true;
  return m.endsWith("+json") || m.endsWith("+xml");
}

function isHeavyStreamMime(mime) {
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  return m.startsWith("video/") || m.startsWith("audio/") ||
    m === "application/octet-stream" || m === "application/vnd.apple.mpegurl" ||
    m.startsWith("font/");
}

function bytesToBase64(bytes) {
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

function decodeCapturedBytes(bytes, mime) {
  if (!bytes || !bytes.byteLength) return { text: "", encoding: undefined, size: 0 };
  if (isTextMime(mime)) {
    try {
      return { text: new TextDecoder("utf-8", { fatal: false }).decode(bytes), encoding: undefined, size: bytes.byteLength };
    } catch (_) {}
  }
  return { text: bytesToBase64(bytes), encoding: "base64", size: bytes.byteLength };
}

async function snapshotRequestBody(body, mime) {
  if (!harEnabled || !harIncludeBodies || body == null) return { text: "", encoding: undefined, size: 0 };
  try {
    if (typeof body === "string") {
      const len = new TextEncoder().encode(body).byteLength;
      return { text: body.slice(0, MAX_REQ_CAPTURE), encoding: undefined, size: len };
    }
    if (body instanceof ArrayBuffer) {
      const slice = new Uint8Array(body, 0, Math.min(body.byteLength, MAX_REQ_CAPTURE));
      const res = decodeCapturedBytes(slice, mime);
      res.size = body.byteLength;
      return res;
    }
    if (ArrayBuffer.isView(body)) {
      const len = Math.min(body.byteLength, MAX_REQ_CAPTURE);
      const slice = new Uint8Array(body.buffer, body.byteOffset, len);
      const res = decodeCapturedBytes(slice, mime);
      res.size = body.byteLength;
      return res;
    }
    if (typeof Blob !== "undefined" && body instanceof Blob) {
      const total = body.size;
      const ab = await body.slice(0, MAX_REQ_CAPTURE).arrayBuffer();
      const res = decodeCapturedBytes(new Uint8Array(ab), mime || body.type);
      res.size = total;
      return res;
    }
  } catch (_) {}
  return { text: "", encoding: undefined, size: 0 };
}

async function readStreamCapped(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let captured = 0;
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      const chunk = r.value instanceof Uint8Array ? r.value : new Uint8Array(r.value);
      total += chunk.byteLength;
      if (!truncated) {
        const remain = maxBytes - captured;
        if (chunk.byteLength <= remain) {
          chunks.push(chunk);
          captured += chunk.byteLength;
        } else {
          if (remain > 0) {
            chunks.push(chunk.subarray(0, remain));
            captured += remain;
          }
          truncated = true;
          try { await reader.cancel(); } catch (_) {}
          break;
        }
      }
    }
  } catch (_) {
    try { await reader.cancel(); } catch (_2) {}
  }
  const merged = new Uint8Array(captured);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return { bytes: merged, totalSize: total, truncated };
}

function emitHarEntry(payload) {
  if (!harEnabled || !harChannel) return;
  try { harChannel.postMessage({ type: "har-entry", entry: payload }); } catch (_) {}
}

function isRetryableH2Error(err) {
  const msg = String((err && (err.message || err)) || "");
  return /PROTOCOL_ERROR|Reset\(StreamId|GOAWAY|http2 error|connection closed|broken pipe|ECONNRESET|early eof|error code (?:7|28|35|52|55|56)\b|Could not connect to server|Empty reply from server|Recv failure/i.test(msg);
}

function supportsStreamTransfer() {
  if (canTransferStream !== null) return canTransferStream;
  const mc = new MessageChannel();
  const rs = new ReadableStream();
  try {
    postMsg.call(mc.port1, rs, [rs]);
    canTransferStream = true;
  } catch (_) {
    canTransferStream = false;
  }
  return canTransferStream;
}

function sendError(port, err, action) {
  console.error(`bare-mux error while processing '${action}':`, err);
  port.postMessage({ type: "error", error: err });
}

async function handleFetch(msg, port, transport) {
  const remoteUrl = new URL(msg.fetch.remote);
  const method = msg.fetch.method || "GET";
  const headers = sanitizeHeaders(msg.fetch.headers);
  const reqHeaderPairs = normalizeHeaderPairs(headers);
  const reqMime = getHeaderCI(reqHeaderPairs, "content-type") || "application/octet-stream";
  const startedAt = performance.now();
  const startedIso = new Date().toISOString();

  // Capture request body snapshot BEFORE transport potentially consumes/transfers it
  const reqSnap = await snapshotRequestBody(msg.fetch.body, reqMime);

  const canRetry = /^(GET|HEAD|OPTIONS)$/i.test(method) && !msg.fetch.body;
  let resp;
  try {
    resp = await transport.request(remoteUrl, method, msg.fetch.body, headers, null);
  } catch (err) {
    if (canRetry && isRetryableH2Error(err)) {
      try {
        resp = await transport.request(remoteUrl, method, null, headers, null);
      } catch (err2) {
        emitHarEntry({
          startedDateTime: startedIso,
          time: Math.max(1, Math.round(performance.now() - startedAt)),
          url: remoteUrl.href,
          method,
          reqHeaders: reqHeaderPairs,
          reqBody: reqSnap.text,
          reqBodyEncoding: reqSnap.encoding,
          reqBodySize: reqSnap.size,
          reqMimeType: reqMime,
          status: 0,
          statusText: String((err2 && err2.message) || err2 || "Network Error"),
          resHeaders: [],
          resBody: "",
          resBodySize: 0,
          mimeType: "text/plain",
          source: "scramjet-sw"
        });
        throw err2;
      }
    } else {
      emitHarEntry({
        startedDateTime: startedIso,
        time: Math.max(1, Math.round(performance.now() - startedAt)),
        url: remoteUrl.href,
        method,
        reqHeaders: reqHeaderPairs,
        reqBody: reqSnap.text,
        reqBodyEncoding: reqSnap.encoding,
        reqBodySize: reqSnap.size,
        reqMimeType: reqMime,
        status: 0,
        statusText: String((err && err.message) || err || "Network Error"),
        resHeaders: [],
        resBody: "",
        resBodySize: 0,
        mimeType: "text/plain",
        source: "scramjet-sw"
      });
      throw err;
    }
  }

  const waitMs = Math.max(1, Math.round(performance.now() - startedAt));
  const resHeaderPairs = normalizeHeaderPairs(resp.headers);
  const resMime = getHeaderCI(resHeaderPairs, "content-type") || "application/octet-stream";
  const contentLen = parseInt(getHeaderCI(resHeaderPairs, "content-length") || "0", 10) || 0;
  const isText = isTextMime(resMime);
  const shouldCaptureBody = harEnabled && harIncludeBodies && !isHeavyStreamMime(resMime) &&
    (isText || (contentLen === 0 || contentLen <= MAX_BIN_CAPTURE));
  const maxCap = isText ? MAX_TEXT_CAPTURE : MAX_BIN_CAPTURE;

  const baseHar = {
    startedDateTime: startedIso,
    waitMs,
    url: remoteUrl.href,
    method,
    reqHeaders: reqHeaderPairs,
    reqBody: reqSnap.text,
    reqBodyEncoding: reqSnap.encoding,
    reqBodySize: reqSnap.size,
    reqMimeType: reqMime,
    status: Number(resp.status) || 200,
    statusText: String(resp.statusText || ""),
    resHeaders: resHeaderPairs,
    mimeType: resMime,
    redirectURL: getHeaderCI(resHeaderPairs, "location") || "",
    source: "scramjet-sw"
  };

  if (harEnabled && harChannel) {
    if (shouldCaptureBody && resp.body instanceof ReadableStream) {
      try {
        const [clientBranch, harBranch] = resp.body.tee();
        resp.body = clientBranch;
        // Consume background branch asynchronously so live delivery has zero delay
        readStreamCapped(harBranch, maxCap).then(({ bytes, totalSize }) => {
          const dec = decodeCapturedBytes(bytes, resMime);
          emitHarEntry(Object.assign({}, baseHar, {
            time: Math.max(waitMs, Math.round(performance.now() - startedAt)),
            resBody: dec.text,
            resBodyEncoding: dec.encoding,
            resBodySize: Math.max(contentLen, totalSize, dec.size)
          }));
        }).catch(() => {
          emitHarEntry(Object.assign({}, baseHar, {
            time: waitMs, resBody: "", resBodySize: contentLen
          }));
        });
      } catch (_) {
        emitHarEntry(Object.assign({}, baseHar, {
          time: waitMs, resBody: "", resBodySize: contentLen
        }));
      }
    } else if (shouldCaptureBody && resp.body instanceof ArrayBuffer) {
      const total = resp.body.byteLength;
      const copy = new Uint8Array(resp.body.slice(0, Math.min(total, maxCap)));
      const dec = decodeCapturedBytes(copy, resMime);
      emitHarEntry(Object.assign({}, baseHar, {
        time: waitMs,
        resBody: dec.text,
        resBodyEncoding: dec.encoding,
        resBodySize: Math.max(contentLen, total)
      }));
    } else if (shouldCaptureBody && typeof resp.body === "string") {
      const total = new TextEncoder().encode(resp.body).byteLength;
      emitHarEntry(Object.assign({}, baseHar, {
        time: waitMs,
        resBody: resp.body.slice(0, maxCap),
        resBodySize: Math.max(contentLen, total)
      }));
    } else {
      emitHarEntry(Object.assign({}, baseHar, {
        time: waitMs,
        resBody: "",
        resBodySize: contentLen
      }));
    }
  }

  if (!supportsStreamTransfer() && resp.body instanceof ReadableStream) {
    const r = new Response(resp.body);
    resp.body = await r.arrayBuffer();
  }
  if (resp.body instanceof ReadableStream || resp.body instanceof ArrayBuffer) {
    postMsg.call(port, { type: "fetch", fetch: resp }, [resp.body]);
  } else {
    postMsg.call(port, { type: "fetch", fetch: resp });
  }
}

let activeTransport = null;
let transportName = "";

function noClientError() {
  return new Error("there are no bare clients", {
    cause: "No BareTransport was set. Try creating a BareMuxConnection and calling setTransport() or setManualTransport() on it before using BareClient."
  });
}

function forwardRemote(msg, port) {
  const target = activeTransport;
  const transfer = [port];
  if (msg.fetch && msg.fetch.body) transfer.push(msg.fetch.body);
  if (msg.websocket && msg.websocket.channel) transfer.push(msg.websocket.channel);
  postMsg.call(target, { message: msg, port }, transfer);
}

function attachPort(port) {
  port.onmessage = async (ev) => {
    const replyPort = ev.data.port;
    const msg = ev.data.message;
    if (msg.type === "ping") {
      postMsg.call(replyPort, { type: "pong" });
    } else if (msg.type === "set") {
      try {
        const AsyncFunction = (async function(){}).constructor;
        if (msg.client.function === "bare-mux-remote") {
          activeTransport = msg.client.args[0];
          transportName = `bare-mux-remote (${msg.client.args[1]})`;
        } else {
          const loader = new AsyncFunction(msg.client.function);
          const [TransportCtor, name] = await loader();
          activeTransport = new TransportCtor(...msg.client.args);
          transportName = name;
        }
        console.log("set transport to", activeTransport, transportName);
        postMsg.call(replyPort, { type: "set" });
      } catch (err) {
        sendError(replyPort, err, "set");
      }
    } else if (msg.type === "get") {
      replyPort.postMessage({ type: "get", name: transportName });
    } else if (msg.type === "fetch") {
      try {
        if (!activeTransport) throw noClientError();
        if (activeTransport instanceof MessagePort) return void forwardRemote(msg, replyPort);
        if (!activeTransport.ready) await activeTransport.init();
        await handleFetch(msg, replyPort, activeTransport);
      } catch (err) {
        sendError(replyPort, err, "fetch");
      }
    } else if (msg.type === "websocket") {
      try {
        if (!activeTransport) throw noClientError();
        if (activeTransport instanceof MessagePort) return void forwardRemote(msg, replyPort);
        if (!activeTransport.ready) await activeTransport.init();
        const [sendData, closeWs] = activeTransport.connect(
          new URL(msg.websocket.url),
          msg.websocket.protocols,
          sanitizeHeaders(msg.websocket.requestHeaders),
          (proto) => { postMsg.call(msg.websocket.channel, { type: "open", args: [proto] }); },
          (data) => {
            if (data instanceof ArrayBuffer) {
              postMsg.call(msg.websocket.channel, { type: "message", args: [data] }, [data]);
            } else {
              postMsg.call(msg.websocket.channel, { type: "message", args: [data] });
            }
          },
          (code, reason) => { postMsg.call(msg.websocket.channel, { type: "close", args: [code, reason] }); },
          (err) => { postMsg.call(msg.websocket.channel, { type: "error", args: [err] }); }
        );
        msg.websocket.channel.onmessage = (wEv) => {
          if (wEv.data.type === "data") sendData(wEv.data.data);
          else if (wEv.data.type === "close") closeWs(wEv.data.closeCode, wEv.data.closeReason);
        };
        postMsg.call(replyPort, { type: "websocket" });
      } catch (err) {
        sendError(replyPort, err, "websocket");
      }
    }
  };
}

new BroadcastChannel("bare-mux").postMessage({ type: "refreshPort" });
self.onconnect = (ev) => { attachPort(ev.ports[0]); };
console.debug("bare-mux: running v2.1.7 (hardened HTTP/2 + retry + transparent HAR 1.2)");
}();
