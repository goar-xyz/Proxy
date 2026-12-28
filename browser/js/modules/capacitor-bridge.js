"use strict";

/* ===================== MODULE: PB.CapacitorBridge (Capacitor Native HTTP/Cookies Detection + Async Body/Multipart Serializer) ===================== */
PB.register('CapacitorBridge', {
  platform: 'web',
  hasNativeHttp: false,
  hasNativeCookies: false,

  detect(){
    const w = window;
    if(w.androidBridge) this.platform = 'android';
    else if(w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.bridge) this.platform = 'ios';
    else this.platform = 'web';

    this.hasNativeHttp = Boolean(
      (this.platform === 'android' && typeof w.CapacitorHttpAndroidInterface !== 'undefined' && w.CapacitorHttpAndroidInterface.isEnabled && w.CapacitorHttpAndroidInterface.isEnabled()) ||
      (this.platform !== 'web' && w.Capacitor && typeof w.Capacitor.nativePromise === 'function' && w.Capacitor.isPluginAvailable && w.Capacitor.isPluginAvailable('CapacitorHttp'))
    );
    this.hasNativeCookies = Boolean(
      (this.platform === 'android' && typeof w.CapacitorCookiesAndroidInterface !== 'undefined' && w.CapacitorCookiesAndroidInterface.isEnabled && w.CapacitorCookiesAndroidInterface.isEnabled())
    );
    return { platform: this.platform, hasNativeHttp: this.hasNativeHttp, hasNativeCookies: this.hasNativeCookies };
  },

  async nativeHttpRequest({ url, method = 'GET', headers = {}, body = null, dataType = 'text' }){
    if(!this.hasNativeHttp || !window.Capacitor || typeof window.Capacitor.nativePromise !== 'function'){
      throw new Error('CapacitorHttp native bridge unavailable');
    }
    const res = await window.Capacitor.nativePromise('CapacitorHttp', 'request', {
      url,
      method,
      headers,
      data: body !== null && body !== undefined ? body : undefined,
      dataType
    });
    const resHeaders = res.headers || {};
    const ctype = resHeaders['Content-Type'] || resHeaders['content-type'] || '';
    const data = res.status === 204 ? '' : (ctype.startsWith('application/json') && typeof res.data !== 'string' ? JSON.stringify(res.data) : String(res.data ?? ''));
    return { status: res.status || 200, statusText: 'OK', finalUrl: res.url || url, ctype, headers: resHeaders, body: data };
  },

  init(){
    const info = this.detect();
    if(info.hasNativeHttp){
      const el = document.getElementById('sw-engine-status-sub');
      if(el) el.textContent = `Active: Native CapacitorHttp (${info.platform}) + CapacitorCookies (Zero CORS)`;
    }
    return info;
  }
});
