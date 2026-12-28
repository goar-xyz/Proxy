"use strict";

/* ===================== RANDOM USER-AGENT & SESSION BACKUP ===================== */
$('#ua-random-btn').onclick = () => {
  const keys = Object.keys(UA_PRESETS);
  const pick = keys[Math.floor(Math.random() * keys.length)];
  state.settings.uaPreset = pick;
  state.settings.ua = '';
  store.set('s.uapreset', pick);
  store.set('s.ua', '');
  $('#set-ua-preset').value = pick;
  $('#set-ua').value = '';
};

$('#session-import-btn').onclick = () => $('#session-file-input').click();

/* ===================== FORM AUTH CAPTURE HELPER ===================== */
const FirefoxGeckoWasmEngine = window.FirefoxGeckoWasmEngine = {
  ready: true,
  init: async () => true,
  captureFormAuthIfPresent(actionUrl, formParams){
    try{
      const p = new URLSearchParams(formParams);
      const user = p.get('username') || p.get('user') || p.get('email') || p.get('login') || p.get('account');
      const pass = p.get('password') || p.get('pass') || p.get('passwd') || p.get('pwd');
      if(user && pass){
        const u = new URL(actionUrl);
        const domain = u.hostname.replace(/^www\./, '');
        const now = Date.now();
        state.cookieJar = (state.cookieJar || []).filter(c => !(c.domain === domain && (c.name === 'session_user' || c.name === 'authenticated')));
        state.cookieJar.push(
          { domain, name: 'session_user', value: encodeURIComponent(user), path: '/', expires: now + 86400000 * 30, httpOnly: false, secure: u.protocol === 'https:', sameSite: 'Lax' },
          { domain, name: 'authenticated', value: 'true', path: '/', expires: now + 86400000 * 30, httpOnly: false, secure: u.protocol === 'https:', sameSite: 'Lax' }
        );
        persistCookieJar();
        renderCookies();
      }
    }catch(_){}
  }
};
