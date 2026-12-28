"use strict";

/* ===================== MODULE: PB.Diagnostics (Local Web Vitals, Blank-Screen Guard & Error Ring Buffer) ===================== */
PB.register('Diagnostics', {
  vitals: {
    ttfb: null,
    fcp: null,
    lcp: null,
    cls: 0,
    inp: null,
    domContentLoaded: null,
    loadEvent: null
  },
  errors: [],
  blankEvents: [],
  _healedUrls: new Set(),
  _observers: [],
  _maxErrors: 50,
  _inited: false,

  init(){
    if(this._inited) return;
    this._inited = true;
    this._initErrorCapture();
    this._initPerfObservers();
    this.updateUI();
  },

  /* ---------- Stack Parser & Error Ring Buffer (from webview-sdk.js modules 16 & 50) ---------- */
  parseStack(stack){
    if(typeof stack !== 'string' || !stack) return [];
    const chromeRe = /^\s*at (?:(.+?\)(?: \[.+\])?|.*?) ?\((?:address at )?)?(?:async )?((?:<anonymous>|[-a-z]+:|.*bundle|\/)?.*?)(?::(\d+))?(?::(\d+))?\)?\s*$/i;
    const geckoRe = /^\s*(.*?)(?:\((.*?)\))?(?:^|@)?((?:[-a-z]+)?:\/.*?|\[native code\]|[^@]*(?:bundle|\d+\.js)|\/[\w\-. /=]+)(?::(\d+))?(?::(\d+))?\s*$/i;
    const frames = [];
    const lines = stack.split('\n');
    for(let i = 0; i < lines.length && frames.length < 8; i++){
      const line = lines[i];
      if(!line || line.length > 1024) continue;
      let m = chromeRe.exec(line);
      if(m){
        frames.push({
          function: (m[1] || 'UNKNOWN').trim() === '<anonymous>' ? 'UNKNOWN' : (m[1] || 'UNKNOWN').trim(),
          filename: m[2] || '',
          lineno: m[3] ? +m[3] : undefined,
          colno: m[4] ? +m[4] : undefined
        });
        continue;
      }
      m = geckoRe.exec(line);
      if(m){
        frames.push({
          function: (m[1] || 'UNKNOWN').trim(),
          filename: m[3] || '',
          lineno: m[4] ? +m[4] : undefined,
          colno: m[5] ? +m[5] : undefined
        });
      }
    }
    return frames;
  },

  recordError(source, errObj, extra){
    try{
      const err = (errObj instanceof ErrorEvent) ? (errObj.error || { name: 'ErrorEvent', message: errObj.message, stack: '' })
        : (errObj instanceof PromiseRejectionEvent) ? (errObj.reason instanceof Error ? errObj.reason : { name: 'UnhandledRejection', message: String(errObj.reason || 'Rejected'), stack: '' })
        : errObj;
      if(!err || typeof err !== 'object') return;
      const name = String(err.name || 'Error');
      const message = String(err.message || '');
      const stack = String(err.stack || '');
      if(!message || /^Script error\.?$/i.test(message)) return;
      const frames = this.parseStack(stack);
      const topFrame = frames[0] ? `${frames[0].filename}:${frames[0].lineno || ''}` : '';
      const id = name + '|' + message + '|' + topFrame;
      const existing = this.errors.find(e => e.id === id);
      if(existing){
        existing.times++;
        existing.lastAt = Date.now();
      }else{
        this.errors.unshift({
          id,
          source,
          name,
          message: message.slice(0, 300),
          frames,
          times: 1,
          lastAt: Date.now(),
          extra: extra || null
        });
        if(this.errors.length > this._maxErrors) this.errors.length = this._maxErrors;
      }
      this.updateUI();
    }catch(_){}
  },

  _initErrorCapture(){
    window.addEventListener('error', (e) => {
      const target = e.target || e.srcElement;
      if(target && target.nodeType === 1) return;
      this.recordError('onError', e);
    }, true);
    window.addEventListener('unhandledrejection', (e) => {
      this.recordError('unhandledRejection', e);
    }, true);
  },

  /* ---------- Web Vitals & Timing (from webview-sdk.js modules 19, 20, 55 — local only) ---------- */
  _initPerfObservers(){
    const PO = window.PerformanceObserver;
    if(typeof PO !== 'function') return;
    const supported = PO.supportedEntryTypes || [];
    const observe = (type, cb, opts) => {
      if(!supported.includes(type)) return;
      try{
        const obs = new PO((list) => cb(list.getEntries()));
        obs.observe(Object.assign({ type, buffered: true }, opts || {}));
        this._observers.push(obs);
      }catch(_){}
    };

    observe('navigation', (entries) => {
      const nav = entries[entries.length - 1];
      if(!nav) return;
      if(nav.responseStart > 0) this.vitals.ttfb = Math.round(nav.responseStart - nav.fetchStart);
      if(nav.domContentLoadedEventEnd > 0) this.vitals.domContentLoaded = Math.round(nav.domContentLoadedEventEnd - nav.fetchStart);
      if(nav.loadEventEnd > 0) this.vitals.loadEvent = Math.round(nav.loadEventEnd - nav.fetchStart);
      this.updateUI();
    });

    observe('paint', (entries) => {
      entries.forEach((e) => {
        if(e.name === 'first-contentful-paint'){
          this.vitals.fcp = Math.round(e.startTime);
          this.updateUI();
        }
      });
    });

    observe('largest-contentful-paint', (entries) => {
      const last = entries[entries.length - 1];
      if(last){
        this.vitals.lcp = Math.round(last.startTime);
        this.updateUI();
      }
    });

    observe('layout-shift', (entries) => {
      entries.forEach((e) => {
        if(!e.hadRecentInput) this.vitals.cls = Math.round((this.vitals.cls + e.value) * 1000) / 1000;
      });
      this.updateUI();
    });

    observe('event', (entries) => {
      entries.forEach((e) => {
        if(e.interactionId && (this.vitals.inp === null || e.duration > this.vitals.inp)){
          this.vitals.inp = Math.round(e.duration);
        }
      });
    }, { durationThreshold: 40 });
  },

  /* ---------- White-Screen / Blank-Tab Sample Detector (from webview-sdk.js modules 17 & 54) ---------- */
  sampleCheckDocument(doc, win){
    try{
      if(!doc || !doc.body || !win) return { hasContent: true, reason: 'unavailable' };
      const textLen = (doc.body.innerText || doc.body.textContent || '').trim().length;
      if(textLen > 12) return { hasContent: true, reason: 'text' };

      const w = win.innerWidth || doc.documentElement.clientWidth || 0;
      const h = win.innerHeight || doc.documentElement.clientHeight || 0;
      if(w <= 0 || h <= 0) return { hasContent: true, reason: 'hidden' };

      const cx = w / 2, cy = h / 2;
      const steps = 4;
      const dx = (w / 2) / (steps + 1);
      const dy = (h / 2) / (steps + 1);
      const pts = [[cx, cy]];
      for(let i = 1; i <= steps; i++){
        pts.push([cx + i * dx, cy], [cx - i * dx, cy], [cx, cy + i * dy], [cx, cy - i * dy]);
        pts.push([cx + i * dx, cy + i * dy], [cx - i * dx, cy - i * dy]);
      }

      let blankHits = 0;
      for(let i = 0; i < pts.length; i++){
        const el = doc.elementFromPoint(pts[i][0], pts[i][1]);
        if(!el || el === doc.documentElement || el === doc.body){
          blankHits++;
        }
      }
      const rate = blankHits / pts.length;
      const mediaCount = doc.body.querySelectorAll('img,svg,canvas,video,iframe').length;
      const hasContent = rate < 0.85 || mediaCount > 0;
      return { hasContent, rate: Math.round(rate * 100) / 100, blankHits, checkPoints: pts.length, mediaCount };
    }catch(_){
      return { hasContent: true, reason: 'cross-origin' };
    }
  },

  scheduleTabCheck(tab, delayMs){
    if(!tab || !tab.iframe || !tab.url || tab.url === 'about:blank' || tab.mediaMode) return;
    if(tab._blankTimer) clearTimeout(tab._blankTimer);
    tab._blankTimer = setTimeout(() => {
      tab._blankTimer = null;
      this.checkTabWhiteScreen(tab);
    }, delayMs || 1100);
  },

  checkTabWhiteScreen(tab){
    if(!tab || !tab.iframe || !tab.url || tab.url === 'about:blank' || tab.loading) return;
    try{
      const doc = tab.iframe.contentDocument;
      const win = tab.iframe.contentWindow;
      const res = this.sampleCheckDocument(doc, win);
      if(!res.hasContent){
        this.blankEvents.unshift({ url: tab.url, rate: res.rate, at: Date.now() });
        if(this.blankEvents.length > 20) this.blankEvents.length = 20;
        this.updateUI();
        if(!this._healedUrls.has(tab.url) && window.SelfHealingSupervisor && typeof window.SelfHealingSupervisor.recoverBlankTab === 'function'){
          this._healedUrls.add(tab.url);
          window.SelfHealingSupervisor.recoverBlankTab(tab);
        }
      }
    }catch(_){}
  },

  getSummary(){
    return {
      vitals: Object.assign({}, this.vitals),
      errorCount: this.errors.length,
      blankCount: this.blankEvents.length
    };
  },

  clear(){
    this.errors = [];
    this.blankEvents = [];
    this._healedUrls.clear();
    this.updateUI();
  },

  updateUI(){
    const el = document.getElementById('dev-diagnostics-sub');
    if(!el) return;
    const v = this.vitals;
    const parts = [];
    if(v.ttfb != null) parts.push(`TTFB ${v.ttfb}ms`);
    if(v.fcp != null) parts.push(`FCP ${v.fcp}ms`);
    if(v.lcp != null) parts.push(`LCP ${v.lcp}ms`);
    parts.push(`CLS ${v.cls}`);
    if(v.inp != null) parts.push(`INP ${v.inp}ms`);
    parts.push(`Errors ${this.errors.length}`);
    parts.push(`Blank guards ${this.blankEvents.length}`);
    if(PB.SiteDashboard && typeof PB.SiteDashboard.getSnapshot === 'function'){
      const sd = PB.SiteDashboard.getSnapshot();
      const blk = sd.requestDetails && sd.requestDetails.blocked ? sd.requestDetails.blocked.requestCount : 0;
      const ent = sd.requestDetails && sd.requestDetails.all ? sd.requestDetails.all.entitiesCount : 0;
      if(ent > 0 || blk > 0) parts.push(`Entities ${ent} · Blocked ${blk}`);
      if(sd.breakageReportCount > 0) parts.push(`Reports ${sd.breakageReportCount}`);
    }
    el.textContent = parts.join(' · ');
  }
});
