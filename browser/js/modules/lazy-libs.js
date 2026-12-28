"use strict";

/* ===================== MODULE: PB.LazyLibs (On-Demand CDN Loader for JSZip & hls.js) ===================== */
PB.register('LazyLibs', {
  _loaded: new Map(),
  loadScript(url, globalCheck){
    if(typeof globalCheck === 'function' && globalCheck()) return Promise.resolve(true);
    if(this._loaded.has(url)) return this._loaded.get(url);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => { this._loaded.delete(url); reject(new Error('Failed to load ' + url)); };
      document.head.appendChild(s);
    });
    this._loaded.set(url, p);
    return p;
  },
  ensureJSZip(){ return this.loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', () => typeof window.JSZip !== 'undefined'); },
  ensureShaka(){ return this.loadScript('https://cdn.jsdelivr.net/npm/shaka-player@4.12.6/dist/shaka-player.compiled.js', () => typeof window.shaka !== 'undefined'); }
});
