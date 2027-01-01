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

  proxyUrlForLibcurl(raw){
    let p = String(raw || '').trim();
    if(!p || /^loc:/i.test(p)) return '';
    if(/^socks5:\/\//i.test(p)) p = p.replace(/^socks5:\/\//i, 'socks5h://');
    else if(/^socks4:\/\//i.test(p)) p = p.replace(/^socks4:\/\//i, 'socks4a://');
    try{
      const proto = new URL(p).protocol;
      if(proto !== 'http:' && proto !== 'socks5h:' && proto !== 'socks4a:') return '';
    }catch(_){ return ''; }
    return p;
  },

  proxyChain(){
    const out = [];
    const push = (raw) => {
      const n = this.proxyUrlForLibcurl(raw);
      if(n && out.indexOf(n) < 0) out.push(n);
    };
    push(typeof state !== 'undefined' ? state.activeProxy : '');
    const list = (typeof state !== 'undefined' && Array.isArray(state.proxyList)) ? state.proxyList : [];
    for(let i = 0; i < list.length && out.length < 3; i++) push(list[i]);
    return out;
  },

  noteWorkingProxy(px){
    try{
      if(!px || typeof state === 'undefined') return;
      const list = Array.isArray(state.proxyList) ? state.proxyList : [];
      const match = list.find(u => this.proxyUrlForLibcurl(u) === px) || px;
      if(state.activeProxy === match) return;
      state.activeProxy = match;
      if(typeof store !== 'undefined') store.set('s.activeproxy', match);
      if(typeof updateProxyDropdown === 'function') updateProxyDropdown();
    }catch(_){}
  },

  async createTransport(wispUrl){
    // Epoxy dials the target from the Wisp server and cannot carry an upstream proxy.
    // libcurl.js uses Wisp as the socket and CURLOPT_PROXY for the live HTTP/SOCKS node,
    // so the exit IP is the proxy the user picked. Scramjet stays the page rewriter.
    const mod = await import(ENGINE.libcurlMjs);
    const curl = mod.libcurl || globalThis.libcurl;
    if(!curl) throw new Error('libcurl failed to load');
    if(typeof curl.load_wasm === 'function') await curl.load_wasm();
    if(!String(wispUrl || '').endsWith('/')) wispUrl += '/';
    curl.set_websocket(wispUrl);
    this.curl = curl;
    this.transportName = 'libcurl.js+proxy';
    const engine = this;
    return {
      async init(){},
      async meta(){},
      async request(remote, method, body, headers, signal){
        const chain = engine.proxyChain();
        if(!chain.length) throw new Error('No live proxy selected');
        const headerObj = {};
        if(headers && typeof headers.forEach === 'function') headers.forEach((v, k) => { headerObj[k] = v; });
        let lastErr = null;
        for(const px of chain){
          try{
            const payload = await curl.fetch(remote.href, {
              method: method || 'GET',
              headers: headerObj,
              body: body || undefined,
              redirect: 'manual',
              proxy: px,
              signal
            });
            engine.noteWorkingProxy(px);
            let rawHeaders = payload && payload.raw_headers;
            if(!rawHeaders && payload && payload.headers && typeof payload.headers.forEach === 'function'){
              rawHeaders = [];
              payload.headers.forEach((v, k) => rawHeaders.push([k, v]));
            }
            return {
              body: payload.body,
              headers: rawHeaders || [],
              status: payload.status,
              statusText: payload.statusText || ''
            };
          }catch(err){
            lastErr = err;
          }
        }
        throw lastErr || new Error('Selected proxy did not connect');
      },
      connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror){
        const px = engine.proxyChain()[0];
        if(!px){
          onerror('No live proxy selected');
          return [() => {}, () => {}];
        }
        const headersObj = {};
        if(requestHeaders && typeof requestHeaders.forEach === 'function'){
          requestHeaders.forEach((v, k) => { headersObj[k] = v; });
        }
        const WS = curl.WebSocket || curl.CurlWebSocket;
        if(!WS){
          onerror('WebSocket transport missing');
          return [() => {}, () => {}];
        }
        const socket = new WS(url.toString(), protocols, { headers: headersObj, proxy: px });
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => onopen('', '');
        socket.onclose = (ev) => onclose(ev && ev.code, ev && ev.reason);
        socket.onerror = () => onerror('WebSocket failed');
        socket.onmessage = (ev) => onmessage(ev.data);
        return [
          (data) => { try{ socket.send(data); }catch(_){} },
          (code, reason) => { try{ socket.close(code, reason); }catch(_){} }
        ];
      }
    };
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
    if(!wispUrl) return;
    try{
      if(this.curl){
        const next = String(wispUrl).endsWith('/') ? wispUrl : (wispUrl + '/');
        this.curl.set_websocket(next);
      }else if(this.ready){
        this.transport = await this.createTransport(wispUrl);
        if(this.controller && typeof this.controller.setTransport === 'function') this.controller.setTransport(this.transport);
        else if(this.controller) this.controller.transport = this.transport;
      }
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
      el.textContent = 'Scramjet + libcurl · exit is the selected proxy';
    }else if(this.lastError){
      el.textContent = 'Proxy worker · ' + String(this.lastError).slice(0, 80);
    }else{
      el.textContent = 'Starting proxy engine…';
    }
  }
});
