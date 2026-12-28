/* Proxy Browser — Intl.Locale Polyfill Guard (Chromium v8 issue 10682) */
(function () {
  "use strict";
  const PB = (window.PB = window.PB || {});

  function hasIntlGetCanonicalLocalesBug() {
    try {
      if (typeof Intl === "undefined" || typeof Intl.Locale !== "function") {
        return true;
      }
      return new Intl.Locale("und-x-private").toString() === "x-private";
    } catch (_) {
      return true;
    }
  }

  function shouldPolyfill() {
    return typeof Intl === "undefined" || !("Locale" in Intl) || hasIntlGetCanonicalLocalesBug();
  }

  let _loaded = false;
  function ensurePolyfill(polyfillUrl) {
    if (_loaded || !shouldPolyfill()) return Promise.resolve(false);
    if (!polyfillUrl) return Promise.resolve(false);
    _loaded = true;
    return new Promise((resolve) => {
      try {
        const script = document.createElement("script");
        script.src = polyfillUrl;
        script.async = true;
        script.onload = () => resolve(true);
        script.onerror = () => resolve(false);
        (document.head || document.documentElement).appendChild(script);
      } catch (_) {
        resolve(false);
      }
    });
  }

  PB.IntlPolyfill = {
    hasIntlGetCanonicalLocalesBug,
    shouldPolyfill,
    ensurePolyfill
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = PB.IntlPolyfill;
  }
})();
