"use strict";

/* ===================== MODULE: PB.ScramjetSW (Scramjet 2.1.0 + proxy-transports Service Worker Proxy) ===================== */
PB.register('ScramjetSW', {
  ready: false,
  mode: 'standalone-wisp',
  version: '2.1.0',
  controller: null,
  transport: null,
  transportName: 'epoxy',
  basePath: '/',
  prefix: '/scramjet/',
  lastError: null,

  CDN: {
    scramjetJs: 'https://cdn.jsdelivr.net/npm/@mercuryworkshop/scramjet@2.1.0/dist/scramjet.js',
    scramjetWasm: 'https://cdn.jsdelivr.net/npm/@mercuryworkshop/scramjet@2.1.0/dist/scramjet.wasm',
    controllerApi: 'https://cdn.jsdelivr.net/npm/@mercuryworkshop/scramjet-controller@0.1.0/dist/controller.api.js',
    controllerInject: 'https://cdn.jsdelivr.net/npm/@mercuryworkshop/scramjet-controller@0.1.0/dist/controller.inject.js',
    epoxyTransport: 'https://cdn.jsdelivr.net/npm/@mercuryworkshop/epoxy-transport@3.0.2/dist/index.mjs',
    libcurlTransport: 'https://cdn.jsdelivr.net/npm/@mercuryworkshop/libcurl-transport@2.0.6/dist/index.mjs'
  },

  getBasePath(){
    const p = location.pathname || '/';
    return p.substring(0, p.lastIndexOf('/') + 1);
  },

  async createTransport(wispUrl){
    try{
      const mod = await import(this.CDN.epoxyTransport);
      const EpoxyTransport = mod.default || mod.EpoxyTransport;
      if(EpoxyTransport){
        this.transportName = 'epoxy-3.0.2';
        return new EpoxyTransport({ wisp: wispUrl });
      }
    }catch(_){}
    const mod2 = await import(this.CDN.libcurlTransport);
    const LibcurlTransport = mod2.default || mod2.LibcurlTransport;
    this.transportName = 'libcurl-2.0.6';
    return new LibcurlTransport({ wisp: wispUrl });
  },

  _bindReviveListeners(){
    if(this._reviveBound) return;
    this._reviveBound = true;
    const syncPort = () => {
      try{
        if(!this.controller) return;
        const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
        if(sw) this.controller.serviceWorkerController = sw;
        if(typeof this.controller.setupMessagePort === 'function'){
          this.controller.setupMessagePort();
        }
      }catch(_){}
    };
    if(navigator.serviceWorker){
      navigator.serviceWorker.addEventListener('controllerchange', syncPort);
    }
    document.addEventListener('visibilitychange', () => {
      if(document.visibilityState === 'visible') syncPort();
    });
  },

  async init(){
    if(this.ready) return true;
    this.basePath = this.getBasePath();
    this.prefix = this.basePath + 'scramjet/';
    if(!/^https?:$/i.test(location.protocol) || !('serviceWorker' in navigator)){
      this.mode = 'standalone-wisp';
      this.updateStatusUI();
      return false;
    }
    try{
      const swCheck = await fetch(this.basePath + 'sw.js', { method: 'HEAD', cache: 'no-store' }).catch(() => null);
      if(!swCheck || !swCheck.ok){
        this.mode = 'standalone-wisp';
        this.updateStatusUI();
        return false;
      }

      await PB.LazyLibs.loadScript(this.CDN.scramjetJs, () => Boolean(window.$scramjet));
      await PB.LazyLibs.loadScript(this.CDN.controllerApi, () => Boolean(window.$scramjetController && window.$scramjetController.Controller));

      const reg = await navigator.serviceWorker.register(this.basePath + 'sw.js', { scope: this.basePath, updateViaCache: 'none' });
      await navigator.serviceWorker.ready;
      const activeSw = navigator.serviceWorker.controller || reg.active;
      if(!activeSw) throw new Error('Service worker registered but not active yet — reload once to activate');

      const wispUrl = (typeof getWispList === 'function' && getWispList()[0])
        || (state.settings.customWisp && /^wss?:\/\//i.test(state.settings.customWisp) ? state.settings.customWisp : '')
        || (ENGINE.wispUrls[0] || 'wss://wisp.mercurywork.shop/');

      this.transport = await this.createTransport(wispUrl);
      const { Controller } = window.$scramjetController;
      this.controller = new Controller({
        serviceworker: activeSw,
        transport: this.transport,
        config: {
          prefix: this.prefix,
          scramjetPath: this.CDN.scramjetJs,
          injectPath: this.CDN.controllerInject,
          wasmPath: this.CDN.scramjetWasm
        }
      });

      await this.controller.wait();
      this._bindReviveListeners();
      this.ready = true;
      this.mode = 'scramjet-2.1-sw';
      this.lastError = null;
      this.updateStatusUI();
      return true;
    }catch(err){
      this.ready = false;
      this.mode = 'standalone-wisp';
      this.lastError = String(err && err.message || err);
      this.updateStatusUI();
      return false;
    }
  },

  async updateWisp(wispUrl){
    if(!this.ready || !this.controller || !wispUrl) return;
    try{
      this.transport = await this.createTransport(wispUrl);
      this.controller.transport = this.transport;
      this.updateStatusUI();
    }catch(_){}
  },

  navigateTab(tab, url){
    if(!this.ready || !this.controller || !tab || !tab.iframe) return false;
    try{
      tab.iframe.removeAttribute('srcdoc');
      if(!tab.sjFrame){
        tab.sjFrame = this.controller.createFrame(tab.iframe);
      }
      tab.sjFrame.go(url);
      return true;
    }catch(_){
      tab.iframe.src = this.encodeUrl(url);
      return true;
    }
  },

  encodeUrl(url){
    const pfx = (this.controller && this.controller.prefix) || this.prefix;
    return pfx + encodeURIComponent(url);
  },

  decodeUrl(rawUrl){
    if(typeof unwrapBrowserUrl === 'function'){
      const unwrapped = unwrapBrowserUrl(rawUrl);
      if(unwrapped && /^https?:\/\//i.test(unwrapped)) return unwrapped;
    }
    try{
      const u = new URL(rawUrl, location.origin);
      const pfx = (this.controller && this.controller.prefix) || this.prefix;
      if(pfx && (u.pathname + '/').indexOf(pfx) === 0){
        let rest = u.pathname.slice(pfx.length) + u.search + u.hash;
        try{ rest = decodeURIComponent(rest); }catch(_){}
        if(/^https?:\/\//i.test(rest)) return rest;
      }
    }catch(_){}
    return rawUrl;
  },

  updateStatusUI(){
    const el = document.getElementById('sw-engine-status-sub');
    if(!el) return;
    if(this.ready){
      el.textContent = 'Fast Proxy Engine Active';
    }else if(this.lastError){
      el.textContent = 'Standard Proxy Engine Active';
    }else{
      el.textContent = 'Standard Proxy Engine Active';
    }
  }
});
