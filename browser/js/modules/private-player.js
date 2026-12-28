/* Proxy Browser — Private YouTube Player (youtube-nocookie.com, zero branding/telemetry) */
(function () {
  "use strict";
  const PB = (window.PB = window.PB || {});

  const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
  const YT_HOST_RE = /^(?:www\.|m\.|music\.|gaming\.)?(?:youtube\.com|youtube-nocookie\.com)$/i;
  const YT_SHORT_RE = /^(?:www\.)?youtu\.be$/i;

  function parseTimestamp(raw) {
    if (raw === null || raw === undefined || raw === "") return null;
    const str = String(raw).trim().toLowerCase();
    if (/^\d+$/.test(str)) return parseInt(str, 10);
    const m = str.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    if (!m || (!m[1] && !m[2] && !m[3])) return null;
    return (parseInt(m[1] || "0", 10) * 3600) +
           (parseInt(m[2] || "0", 10) * 60) +
           parseInt(m[3] || "0", 10);
  }

  function parseYouTubeUrl(input) {
    if (!input) return null;
    const raw = String(input).trim();
    if (VIDEO_ID_RE.test(raw)) {
      return { videoId: raw, startSeconds: null };
    }
    let url;
    try {
      url = new URL(raw);
    } catch (_) {
      return null;
    }
    let videoId = null;
    if (YT_SHORT_RE.test(url.hostname)) {
      const seg = url.pathname.replace(/^\/+/, "").split("/")[0];
      if (VIDEO_ID_RE.test(seg)) videoId = seg;
    } else if (YT_HOST_RE.test(url.hostname)) {
      const v = url.searchParams.get("v");
      if (v && VIDEO_ID_RE.test(v)) {
        videoId = v;
      } else {
        const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})(?:[/?#]|$)/);
        if (m) videoId = m[1];
      }
    }
    if (!videoId) return null;
    const startSeconds = parseTimestamp(url.searchParams.get("t") || url.searchParams.get("start"));
    return { videoId, startSeconds };
  }

  function buildEmbedUrl(input, opts = {}) {
    const parsed = parseYouTubeUrl(input);
    if (!parsed) return null;
    const embed = new URL(`https://www.youtube-nocookie.com/embed/${parsed.videoId}`);
    embed.searchParams.set("rel", "0");
    embed.searchParams.set("modestbranding", "1");
    if (opts.autoplay) embed.searchParams.set("autoplay", "1");
    const start = opts.startSeconds != null ? opts.startSeconds : parsed.startSeconds;
    if (start != null && start > 0) embed.searchParams.set("start", String(start));
    if (opts.controls === false) embed.searchParams.set("controls", "0");
    return embed.toString();
  }

  function classifyError(reasonOrText) {
    const s = String(reasonOrText || "").toLowerCase();
    if (/age[- ]restricted|confirm your age|inappropriate for some users/.test(s)) return "age-restricted";
    if (/sign in to confirm|not a bot|sign-in-required|verify you are human/.test(s)) return "sign-in-required";
    if (/playback on other websites has been disabled|embedding disabled|no-embed|video unavailable/.test(s)) return "no-embed";
    return "unknown";
  }

  function injectPipStyles(doc) {
    const target = doc || document;
    if (!target || typeof CSSStyleSheet === "undefined") return false;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("button.ytp-pip-button { display: inline-block !important; }");
      target.adoptedStyleSheets = [...(target.adoptedStyleSheets || []), sheet];
      return true;
    } catch (_) {
      return false;
    }
  }

  function createFocusMode(container, opts = {}) {
    if (!container || typeof window === "undefined") {
      return { destroy() {} };
    }
    const idleMs = Number(opts.idleMs) > 0 ? Number(opts.idleMs) : 2000;
    const minHeight = Number(opts.minHeight) > 0 ? Number(opts.minHeight) : 450;
    let timer = null;

    const reset = () => {
      if (timer) clearTimeout(timer);
      container.classList.remove("pb-focus-idle");
      if (window.innerHeight < minHeight) return;
      timer = setTimeout(() => {
        if (window.innerHeight >= minHeight) {
          container.classList.add("pb-focus-idle");
        }
      }, idleMs);
    };

    const events = ["mousemove", "touchstart", "keydown", "pointerdown", "resize"];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();

    return {
      reset,
      destroy() {
        if (timer) clearTimeout(timer);
        events.forEach((ev) => window.removeEventListener(ev, reset));
        container.classList.remove("pb-focus-idle");
      }
    };
  }

  function clearTrackingStorage(win) {
    const target = win || (typeof window !== "undefined" ? window : null);
    if (!target) return 0;
    let removed = 0;
    for (const storeName of ["localStorage", "sessionStorage"]) {
      try {
        const store = target[storeName];
        if (!store || typeof store.length !== "number") continue;
        const keys = [];
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k && !k.startsWith("yt-player")) keys.push(k);
        }
        keys.forEach((k) => {
          store.removeItem(k);
          removed++;
        });
      } catch (_) {}
    }
    return removed;
  }


  function rewriteWatchLinks(root, opts = {}) {
    const target = root || (typeof document !== "undefined" ? document : null);
    if (!target || typeof target.querySelectorAll !== "function") return 0;
    const anchors = target.querySelectorAll('a[href*="youtube.com/watch"], a[href*="youtu.be/"], a[href*="youtube.com/shorts/"]');
    let count = 0;
    anchors.forEach((a) => {
      const embedUrl = buildEmbedUrl(a.href, opts);
      if (embedUrl) {
        a.dataset.pbOriginalHref = a.href;
        a.href = embedUrl;
        a.rel = "noopener noreferrer";
        count++;
      }
    });
    return count;
  }


  function autoFocusFrame(iframe, opts = {}) {
    if (!iframe || typeof requestAnimationFrame !== "function") return () => {};
    const maxAttempts = Number(opts.maxAttempts) || 1000;
    let attempt = 0;
    let rafId = 0;
    function check() {
      let doc = null;
      try { doc = iframe.contentDocument; } catch (_) { return; }
      if (!doc || attempt > maxAttempts) return;
      attempt += 1;
      const video = doc.body && doc.body.querySelector("#player video, video");
      if (!video) {
        rafId = requestAnimationFrame(check);
        return;
      }
      try { video.focus(); } catch (_) {}
      if (typeof document !== "undefined" && document.body) {
        document.body.dataset.videoState = "loaded+focussed";
      }
    }
    rafId = requestAnimationFrame(check);
    return () => { if (rafId) cancelAnimationFrame(rafId); };
  }

  function watchTitle(iframe, onTitle) {
    if (!iframe || typeof onTitle !== "function") return () => {};
    let doc = null, win = null;
    try { doc = iframe.contentDocument; win = iframe.contentWindow; } catch (_) { return () => {}; }
    if (!doc) return () => {};
    const clean = (t) => String(t || "").replace(/\s*-\s*YouTube\s*$/i, "").trim();
    if (doc.title) {
      const v = clean(doc.title);
      if (v) onTitle(v);
    }
    const titleEl = doc.querySelector("title");
    if (win && win.MutationObserver && titleEl) {
      const obs = new win.MutationObserver((muts) => {
        for (const m of muts) {
          const v = clean(m.target.textContent);
          if (v) onTitle(v);
        }
      });
      obs.observe(titleEl, { childList: true });
      return () => obs.disconnect();
    }
    return () => {};
  }

  function attachErrorLinkCapture(root, onFallback) {
    const target = root || (typeof document !== "undefined" ? document : null);
    if (!target || typeof target.addEventListener !== "function" || typeof onFallback !== "function") {
      return () => {};
    }
    const handler = (ev) => {
      const a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!a) return;
      if (a.href && /emb_err_woyt|youtube\.com\/watch/i.test(a.href)) {
        ev.preventDefault();
        onFallback(a.href);
      }
    };
    target.addEventListener("click", handler, true);
    return () => target.removeEventListener("click", handler, true);
  }


  function openModal(input, opts = {}) {
    if (typeof document === "undefined") return null;
    const embedUrl = buildEmbedUrl(input, opts);
    if (!embedUrl) return null;
    const existing = document.getElementById("pb-private-player-dialog");
    if (existing) existing.remove();

    const dlg = document.createElement("dialog");
    dlg.id = "pb-private-player-dialog";
    dlg.className = "pb-pp-dialog";
    dlg.setAttribute("role", "dialog");
    dlg.setAttribute("aria-modal", "true");
    dlg.setAttribute("aria-label", "Private Video Player");

    const bar = document.createElement("div");
    bar.className = "pb-pp-bar pb-focus-hide";
    const titleEl = document.createElement("div");
    titleEl.className = "pb-pp-title";
    titleEl.textContent = "Private Player";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "pb-sd-icon-btn";
    closeBtn.setAttribute("aria-label", "Close player");
    closeBtn.textContent = "\u00D7";

    bar.appendChild(titleEl);
    bar.appendChild(closeBtn);

    const frame = document.createElement("iframe");
    frame.src = embedUrl;
    frame.className = "pb-pp-frame";
    frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "no-referrer";

    const focusCtl = createFocusMode(dlg);
    let stopFocus = () => {};
    let stopTitle = () => {};
    frame.addEventListener("load", () => {
      try { if (frame.contentDocument) injectPipStyles(frame.contentDocument); } catch (_) {}
      stopFocus = autoFocusFrame(frame);
      stopTitle = watchTitle(frame, (t) => { titleEl.textContent = t; });
    });

    const cleanup = () => {
      focusCtl.destroy();
      stopFocus();
      stopTitle();
      clearTrackingStorage();
      dlg.remove();
    };
    closeBtn.onclick = () => { dlg.close(); cleanup(); };
    dlg.addEventListener("cancel", cleanup);

    dlg.appendChild(bar);
    dlg.appendChild(frame);
    document.body.appendChild(dlg);
    if (typeof dlg.showModal === "function") dlg.showModal();
    return dlg;
  }

  PB.PrivatePlayer = {
    VIDEO_ID_RE,
    parseTimestamp,
    parseYouTubeUrl,
    buildEmbedUrl,
    classifyError,
    injectPipStyles,
    createFocusMode,
    clearTrackingStorage,
    rewriteWatchLinks,
    autoFocusFrame,
    watchTitle,
    attachErrorLinkCapture,
    openModal
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = PB.PrivatePlayer;
  }
})();
