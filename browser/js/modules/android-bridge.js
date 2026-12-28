"use strict";

/* ===================== MODULE: PB.AndroidBridge (Seamless On-Device Android / HarmonyOS SDK & MessagePort Bridge) ===================== */
PB.register('AndroidBridge', {
  available: false,
  mode: 'none', // 'sdk-bridge' | 'port' | 'capacitor' | 'webview' | 'twa' | 'none'
  osType: 'unknown', // 'Android' | 'iOS' | 'HarmonyOS' | 'unknown'
  isAndroidWebView: false,
  isTWA: false,
  webviewPort: null,
  _messageEvents: {},
  _readyCallbacks: [],
  pending: new Map(),
  _reqSeq: 1,

  detect(){
    const ua = navigator.userAgent || navigator.vendor || '';
    if(/harmonyos|OpenHarmony/i.test(ua)) this.osType = 'HarmonyOS';
    else if(/ipad|iphone|ipod/i.test(ua) && !window.MSStream) this.osType = 'iOS';
    else if(/android/i.test(ua)) this.osType = 'Android';
    else this.osType = 'unknown';

    this.isAndroidWebView = /Android|HarmonyOS|OpenHarmony/i.test(ua) && (/;\s*wv\)/i.test(ua) || /Version\/\d+\.\d+.*Chrome/i.test(ua));
    this.isTWA = document.referrer.startsWith('android-app://');

    if(this.webviewPort){
      this.available = true;
      this.mode = 'port';
    }else if(window.AndroidSdkBridge && typeof window.AndroidSdkBridge.request === 'function'){
      this.available = true;
      this.mode = 'sdk-bridge';
    }else if(window.PB && PB.CapacitorBridge && PB.CapacitorBridge.hasNativeHttp){
      this.available = true;
      this.mode = 'capacitor';
    }else if(this.isAndroidWebView){
      this.available = false;
      this.mode = 'webview';
    }else if(this.isTWA){
      this.available = false;
      this.mode = 'twa';
    }else{
      this.available = false;
      this.mode = 'none';
    }
    return {
      available: this.available,
      mode: this.mode,
      osType: this.osType,
      isAndroidWebView: this.isAndroidWebView,
      isTWA: this.isTWA
    };
  },

  _bindPortHandshake(){
    if(this._portBound) return;
    this._portBound = true;
    window.addEventListener('message', (event) => {
      if(!event || event.data !== '__init_alr_port__') return;
      const port = event.ports && event.ports[0];
      if(!port) return;
      port.onmessage = (msg) => this._handlePortMessage(msg && msg.data);
      this.webviewPort = port;
      this.available = true;
      this.mode = 'port';
      while(this._readyCallbacks.length){
        const cb = this._readyCallbacks.shift();
        try{ cb(); }catch(_){}
      }
    });
  },

  _handlePortMessage(raw){
    let resp = raw;
    if(typeof raw === 'string'){
      try{ resp = JSON.parse(raw); }catch(_){ return; }
    }
    if(!resp || typeof resp !== 'object') return;
    const id = resp.callback_id || resp.id;
    if(id && this.pending.has(id)){
      const entry = this.pending.get(id);
      this.pending.delete(id);
      clearTimeout(entry.timer);
      if(resp.error) entry.reject(new Error(String(resp.error)));
      else entry.resolve(resp.data !== undefined ? resp.data : resp);
    }
    if(resp.type && this._messageEvents[resp.type]){
      this._messageEvents[resp.type].forEach((cb) => {
        try{ cb(resp.data); }catch(_){}
      });
    }
  },

  onNativeMessage(type, callback){
    if(typeof callback !== 'function') return;
    if(!this._messageEvents[type]) this._messageEvents[type] = [];
    this._messageEvents[type].push(callback);
  },

  onNativeReady(callback){
    if(typeof callback !== 'function') return;
    if(this.webviewPort || this.available || this.osType === 'iOS'){
      callback();
      return;
    }
    this._readyCallbacks.push(callback);
  },

  // Called by AndroidSdkBridge via WebView.evaluateJavascript("window.__pbAndroidResolve(...)")
  _resolve(id, payload){
    const entry = this.pending.get(id);
    if(!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if(payload && payload.error){
      entry.reject(new Error(payload.error));
    }else{
      entry.resolve(payload);
    }
  },

  async request({ url, method = 'GET', headers = {}, body = null, wantBinary = false, timeoutMs = 15000 }){
    if(this.mode !== 'sdk-bridge' && this.mode !== 'port'){
      throw new Error('AndroidSdkBridge not attached');
    }
    const id = 'pb_and_' + (this._reqSeq++);
    let bodyB64 = null;
    if(body != null){
      if(typeof body === 'string'){
        bodyB64 = btoa(unescape(encodeURIComponent(body)));
      }else if(body instanceof ArrayBuffer || ArrayBuffer.isView(body)){
        const u8 = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        let bin = '';
        for(let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
        bodyB64 = btoa(bin);
      }
    }

    const reqPayload = JSON.stringify({
      id,
      callback_id: id,
      type: 'http_request',
      url,
      method: String(method || 'GET').toUpperCase(),
      headers: headers || {},
      bodyBase64: bodyB64,
      wantBinary: Boolean(wantBinary),
      timeoutMs
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('AndroidSdkBridge request timed out'));
      }, timeoutMs + 1000);
      this.pending.set(id, { resolve, reject, timer });
      try{
        if(this.webviewPort){
          this.webviewPort.postMessage(reqPayload);
        }else if(window.AndroidSdkBridge){
          window.AndroidSdkBridge.request(reqPayload);
        }else{
          throw new Error('No native bridge available');
        }
      }catch(err){
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    }).then((res) => {
      const resHeaders = res.headers || {};
      const ctype = res.contentType || resHeaders['Content-Type'] || resHeaders['content-type'] || '';
      if(wantBinary && res.bodyBase64){
        const bin = atob(res.bodyBase64);
        const bytes = new Uint8Array(bin.length);
        for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return {
          status: res.status || 200,
          statusText: res.statusText || 'OK',
          finalUrl: res.finalUrl || url,
          ctype,
          headers: resHeaders,
          body: bytes.buffer,
          base64: res.bodyBase64
        };
      }
      return {
        status: res.status || 200,
        statusText: res.statusText || 'OK',
        finalUrl: res.finalUrl || url,
        ctype,
        headers: resHeaders,
        body: res.body != null ? String(res.body) : ''
      };
    });
  },

  syncCookie(url, cookieLine){
    try{
      if(window.AndroidSdkBridge && typeof window.AndroidSdkBridge.setCookie === 'function'){
        window.AndroidSdkBridge.setCookie(String(url), String(cookieLine));
        return true;
      }
    }catch(_){}
    return false;
  },

  getCookies(url){
    try{
      if(window.AndroidSdkBridge && typeof window.AndroidSdkBridge.getCookies === 'function'){
        return String(window.AndroidSdkBridge.getCookies(String(url)) || '');
      }
    }catch(_){}
    return '';
  },

  getNetworkInfo(){
    try{
      if(window.AndroidSdkBridge && typeof window.AndroidSdkBridge.getNetworkInfo === 'function'){
        return JSON.parse(window.AndroidSdkBridge.getNetworkInfo());
      }
    }catch(_){}
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return conn ? { effectiveType: conn.effectiveType, downlink: conn.downlink, saveData: conn.saveData } : null;
  },

  init(){
    window.__pbAndroidResolve = (id, payload) => this._resolve(id, payload);
    this._bindPortHandshake();
    const info = this.detect();
    if(info.mode === 'sdk-bridge' || info.mode === 'port'){
      const el = document.getElementById('sw-engine-status-sub');
      if(el) el.textContent = 'Active: On-Device Native Bridge (Zero-CORS TLS + CookieManager)';
    }
    return info;
  }
});
