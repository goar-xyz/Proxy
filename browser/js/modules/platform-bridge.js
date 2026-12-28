/* Proxy Browser — Platform Bridge, Retry Helper & Orientation Watcher
 * Clean adaptations of call-with-retry, platform-features, unified messaging
 * transport (android/webkit/windows/browser), and orientation tracking.
 */
(function () {
  "use strict";
  const PB = (window.PB = window.PB || {});

  async function callWithRetry(fn, params = {}) {
    const maxAttempts = Math.max(1, Number(params.maxAttempts) || 10);
    const intervalMs = Math.max(0, Number(params.intervalMs) || 300);
    let attempt = 1;
    while (attempt <= maxAttempts) {
      try {
        return { value: await fn(), attempt };
      } catch (error) {
        if (attempt === maxAttempts) {
          return { error: `Max attempts reached: ${error}` };
        }
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
        attempt++;
      }
    }
    return { error: "Unreachable: value not retrieved" };
  }

  function detectPlatform(ua) {
    const s = String(ua || (typeof navigator !== "undefined" ? navigator.userAgent : "") || "");
    if (/android/i.test(s)) return "android";
    if (/iphone|ipad|ipod/i.test(s)) return "ios";
    if (/macintosh|mac os x/i.test(s)) return "macos";
    if (/windows/i.test(s)) return "windows";
    return "browser";
  }

  const PLATFORM_FEATURES = Object.freeze({
    android: Object.freeze({ ripple: true, randomisedCategories: true, supportsWebViewBridge: true, supportsToggleReport: true, nativeShare: true }),
    ios: Object.freeze({ ripple: false, randomisedCategories: true, supportsWebViewBridge: true, supportsToggleReport: true, nativeShare: true }),
    macos: Object.freeze({ ripple: false, randomisedCategories: false, supportsWebViewBridge: true, supportsToggleReport: true, nativeShare: true }),
    windows: Object.freeze({ ripple: false, randomisedCategories: false, supportsWebViewBridge: true, supportsToggleReport: true, nativeShare: false }),
    browser: Object.freeze({ ripple: false, randomisedCategories: false, supportsWebViewBridge: false, supportsToggleReport: false, nativeShare: typeof navigator !== "undefined" && typeof navigator.share === "function" })
  });

  function getPlatformFeatures(platform) {
    const p = platform || detectPlatform();
    return PLATFORM_FEATURES[p] || PLATFORM_FEATURES.browser;
  }


  // Zero-dependency strict boundary schema validator (replaces Zod bundle overhead)
  const MESSAGE_SCHEMAS = Object.freeze({
    setPermission: { domain: "string", id: "string", value: ["ask", "allow", "deny"] },
    setProtection: { domain: "string", enabled: "boolean" },
    submitBrokenSiteReport: { url: "string", category: "string", description: "string?" },
    telemetrySpan: { name: "string", durationMs: "number?", meta: "object?" },
    openUrl: { url: "string" }
  });

  function validatePayload(method, params) {
    const schema = MESSAGE_SCHEMAS[method];
    if (!schema) return { ok: true, value: params || {} };
    if (!params || typeof params !== "object") {
      return { ok: false, error: `Invalid payload for ${method}: expected object` };
    }
    for (const [k, rule] of Object.entries(schema)) {
      const val = params[k];
      if (Array.isArray(rule)) {
        if (!rule.includes(val)) return { ok: false, error: `Invalid ${method}.${k}: expected one of ${rule.join("|")}` };
      } else {
        const optional = rule.endsWith("?");
        const expected = optional ? rule.slice(0, -1) : rule;
        if (val === undefined || val === null) {
          if (!optional) return { ok: false, error: `Missing required ${method}.${k}` };
          continue;
        }
        if (expected === "object" ? (typeof val !== "object" || Array.isArray(val)) : typeof val !== expected) {
          return { ok: false, error: `Invalid ${method}.${k}: expected ${expected}` };
        }
      }
    }
    return { ok: true, value: params };
  }

  function createMessageTransport(opts = {}) {
    const handlerName = String(opts.handlerName || "PBBridge");
    const win = opts.window || (typeof window !== "undefined" ? window : null);

    function detectKind() {
      if (!win) return "browser";
      if (win[handlerName] && typeof win[handlerName].postMessage === "function") return "android";
      if (win.webkit && win.webkit.messageHandlers && win.webkit.messageHandlers[handlerName]) return "webkit";
      if (win.chrome && win.chrome.webview && typeof win.chrome.webview.postMessage === "function") return "windows";
      return "browser";
    }

    function send(method, params = {}) {
      const check = validatePayload(String(method || ""), params);
      if (!check.ok) return { ok: false, transport: detectKind(), error: check.error };
      const payload = { method: String(method || ""), params: check.value };
      const kind = detectKind();
      try {
        if (kind === "android") {
          win[handlerName].postMessage(JSON.stringify(payload));
          return { ok: true, transport: "android" };
        }
        if (kind === "webkit") {
          win.webkit.messageHandlers[handlerName].postMessage(payload);
          return { ok: true, transport: "webkit" };
        }
        if (kind === "windows") {
          win.chrome.webview.postMessage(payload);
          return { ok: true, transport: "windows" };
        }
      } catch (err) {
        return { ok: false, transport: kind, error: String(err) };
      }
      return { ok: false, transport: "browser", error: "No native bridge attached" };
    }

    return { detectKind, send };
  }

  function watchOrientation(onChange) {
    if (typeof window === "undefined" || typeof onChange !== "function") {
      return () => {};
    }
    const fromWidth = () => (window.innerWidth > window.innerHeight ? "landscape" : "portrait");
    const fromScreen = () => {
      const t = (typeof screen !== "undefined" && screen.orientation && screen.orientation.type) || "";
      return t ? (t.includes("landscape") ? "landscape" : "portrait") : fromWidth();
    };
    onChange(fromScreen());
    const onOrient = () => onChange(fromScreen());
    let timer = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => onChange(fromWidth()), 300);
    };
    if (typeof screen !== "undefined" && screen.orientation && typeof screen.orientation.addEventListener === "function") {
      screen.orientation.addEventListener("change", onOrient);
    }
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      if (typeof screen !== "undefined" && screen.orientation && typeof screen.orientation.removeEventListener === "function") {
        screen.orientation.removeEventListener("change", onOrient);
      }
      window.removeEventListener("resize", onResize);
    };
  }

  PB.PlatformBridge = {
    callWithRetry,
    MESSAGE_SCHEMAS,
    validatePayload,
    detectPlatform,
    PLATFORM_FEATURES,
    getPlatformFeatures,
    createMessageTransport,
    watchOrientation
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = PB.PlatformBridge;
  }
})();
