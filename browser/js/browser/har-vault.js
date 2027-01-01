"use strict";

/* ===================== FULL HAR 1.2 TRAFFIC RECORDER & UUID SESSION VAULT ===================== */
function generateSessionUuid(){
  try{
    if(window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  }catch(_){}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : ((r & 0x3) | 0x8);
    return v.toString(16);
  });
}

const HarTrafficRecorder = window.HarTrafficRecorder = {
  entries: [],
  pages: [],
  maxEntries: 2000,

  headersToArray(hdrs){
    if(!hdrs) return [];
    if(Array.isArray(hdrs)) return hdrs.map(p => ({ name: String(p[0] || ''), value: String(p[1] || '') }));
    return Object.keys(hdrs).map(k => ({ name: String(k), value: String(hdrs[k] ?? '') }));
  },

  parseCookiesFromHeaders(hdrs, isResponse){
    const out = [];
    for(const h of hdrs){
      const k = String(h.name || '').toLowerCase();
      if(!isResponse && k === 'cookie'){
        String(h.value || '').split(';').forEach(pair => {
          const idx = pair.indexOf('=');
          if(idx > 0) out.push({ name: pair.slice(0, idx).trim(), value: pair.slice(idx + 1).trim() });
        });
      }else if(isResponse && k === 'set-cookie'){
        const first = String(h.value || '').split(';')[0] || '';
        const idx = first.indexOf('=');
        if(idx > 0) out.push({ name: first.slice(0, idx).trim(), value: first.slice(idx + 1).trim() });
      }
    }
    return out;
  },

  parseQueryString(urlStr){
    try{
      const u = new URL(urlStr);
      const out = [];
      u.searchParams.forEach((v, k) => out.push({ name: k, value: v }));
      return out;
    }catch(_){ return []; }
  },

  recordEntry(info = {}){
    try{
      const url = String(info.url || 'https://www.google.com/');
      const method = String(info.method || 'GET').toUpperCase();
      const status = Number(info.status ?? 200);
      const statusText = String(info.statusText || 'OK');
      const time = Math.max(1, Number(info.time) || 12);
      const startedDateTime = info.startedDateTime || new Date().toISOString();
      const reqHeaders = this.headersToArray(info.reqHeaders);
      const resHeaders = this.headersToArray(info.resHeaders);
      const reqBodyText = info.reqBody != null ? String(info.reqBody) : '';
      const resBodyText = info.resBody != null ? String(info.resBody) : '';
      const mimeType = String(info.mimeType || 'text/html');
      const sessionUuid = (typeof SessionHarVault !== 'undefined' && SessionHarVault.sessionUuid) ? SessionHarVault.sessionUuid : 'default-session';

      const entry = {
        _sessionUuid: sessionUuid,
        startedDateTime,
        time,
        request: {
          method,
          url,
          httpVersion: 'HTTP/2.0',
          cookies: this.parseCookiesFromHeaders(reqHeaders, false),
          headers: reqHeaders,
          queryString: this.parseQueryString(url),
          postData: reqBodyText ? { mimeType: 'application/x-www-form-urlencoded', text: reqBodyText } : undefined,
          headersSize: -1,
          bodySize: reqBodyText.length
        },
        response: {
          status,
          statusText,
          httpVersion: 'HTTP/2.0',
          cookies: this.parseCookiesFromHeaders(resHeaders, true),
          headers: resHeaders,
          content: {
            size: resBodyText.length,
            mimeType,
            text: resBodyText.slice(0, 1000000),
            ...(info.base64 ? { encoding: "base64" } : {})
          },
          redirectURL: '',
          headersSize: -1,
          bodySize: resBodyText.length
        },
        cache: {},
        timings: {
          blocked: 0,
          dns: 1,
          connect: 2,
          ssl: 2,
          send: 1,
          wait: Math.max(1, time - 7),
          receive: 1
        }
      };
      this.entries.push(entry);
      if(window.PB && PB.SiteDashboard && typeof PB.SiteDashboard.recordRequest === 'function'){
        try{
          const reqUrl = String(info.url || '');
          let reqHost = '', pageHost = '';
          try { reqHost = new URL(reqUrl).hostname.replace(/^www\./i,''); } catch(_) {}
          try { pageHost = (window.PB && PB.SiteDashboard.getSnapshot().domain) || ''; } catch(_) {}
          const isBlocked = Boolean(info.blocked || Number(info.status) === 0);
          const isFirstParty = Boolean(reqHost && pageHost && (reqHost === pageHost || reqHost.endsWith('.' + pageHost)));
          PB.SiteDashboard.recordRequest({
            url: reqUrl,
            state: isBlocked ? { blocked: {} } : { allowed: { reason: isFirstParty ? 'firstParty' : 'otherThirdParty' } }
          });
        }catch(_){}
      }
      if(this.entries.length > this.maxEntries){
        this.entries.shift();
      }
      if(typeof SessionHarVault !== 'undefined'){
        SessionHarVault.scheduleAutoSave();
      }
      return entry;
    }catch(_){ return null; }
  },

  buildHarObject(sessionUuidFilter = null){
    const activeUuid = sessionUuidFilter || ((typeof SessionHarVault !== 'undefined' && SessionHarVault.sessionUuid) ? SessionHarVault.sessionUuid : '');
    const filteredEntries = sessionUuidFilter
      ? this.entries.filter(e => !e._sessionUuid || e._sessionUuid === sessionUuidFilter)
      : this.entries.slice();
    return {
      log: {
        version: '1.2',
        creator: {
          name: 'Proxy Browser',
          version: '16.0',
          sessionUuid: activeUuid
        },
        pages: this.pages.length ? this.pages : [{
          startedDateTime: new Date().toISOString(),
          id: 'page_1',
          title: (getActiveTab() && getActiveTab().title) || 'Proxy Browser Session',
          pageTimings: { onContentLoad: 120, onLoad: 240 }
        }],
        entries: filteredEntries
      }
    };
  }
};


const _HarIdb = {
  _db: null,
  open(){
    if(this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      try{
        const req = indexedDB.open('pb_har_vault_db', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if(!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'sessionUuid' });
        };
        req.onsuccess = () => { this._db = req.result; resolve(this._db); };
        req.onerror = () => reject(req.error);
      }catch(e){ reject(e); }
    });
  },
  async put(bundle){
    try{
      const db = await this.open();
      return await new Promise((res) => {
        const tx = db.transaction('sessions', 'readwrite');
        tx.objectStore('sessions').put(bundle);
        tx.oncomplete = () => res(true);
        tx.onerror = () => res(false);
      });
    }catch(_){ return false; }
  },
  async get(uuid){
    try{
      const db = await this.open();
      return await new Promise((res) => {
        const tx = db.transaction('sessions', 'readonly');
        const r = tx.objectStore('sessions').get(uuid);
        r.onsuccess = () => res(r.result || null);
        r.onerror = () => res(null);
      });
    }catch(_){ return null; }
  }
};

const SessionHarVault = window.SessionHarVault = {
  sessionUuid: '',
  createdAt: '',
  saveTimer: null,
  storageKey: 'pb.har_sessions.v1',

  init(){
    try{
      let existingUuid = '';
      try{
        existingUuid = window.sessionStorage ? (sessionStorage.getItem('__pb_session_uuid') || '') : '';
      }catch(_){}
      if(!existingUuid){
        existingUuid = generateSessionUuid();
        try{ if(window.sessionStorage) sessionStorage.setItem('__pb_session_uuid', existingUuid); }catch(_){}
      }
      this.sessionUuid = existingUuid;
      this.createdAt = new Date().toISOString();
      this.saveCurrentSession();
      this.renderSessionsList();
    }catch(_){}
  },

  getAllSessions(){
    const list = store.get(this.storageKey, []);
    return Array.isArray(list) ? list : [];
  },

  buildCurrentSessionBundle(){
    saveTabs();
    const harObj = HarTrafficRecorder.buildHarObject(this.sessionUuid);
    const originStorage = {};
    try{
      for(let i = 0; i < localStorage.length; i++){
        const k = localStorage.key(i);
        if(k && (k.startsWith('sj.ls.') || k.startsWith('sj.ss.'))){
          originStorage[k] = localStorage.getItem(k);
        }
      }
    }catch(_){}
    const sessionState = {
      app: 'Proxy Browser Session',
      version: '16.0',
      sessionUuid: this.sessionUuid,
      createdAt: this.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: state.settings,
      activeProxy: state.activeProxy,
      customProxies: state.customProxies,
      customLocation: state.customLocation,
        tabs: store.get('tabs', []),
      tabsActiveIdx: store.get('tabsActiveIdx', 0),
      bookmarks: state.bookmarks,
      history: state.history,
      cookieJar: state.cookieJar,
      originStorage
    };
    harObj.log._sessionState = sessionState;
    return {
      sessionUuid: this.sessionUuid,
      createdAt: sessionState.createdAt,
      updatedAt: sessionState.updatedAt,
      entryCount: harObj.log.entries.length,
      tabCount: (sessionState.tabs || []).length || 1,
      cookieCount: (sessionState.cookieJar || []).length,
      log: harObj.log,
      _sessionState: sessionState
    };
  },

  saveCurrentSession(){
    try{
      if(!this.sessionUuid) this.sessionUuid = generateSessionUuid();
      const bundle = this.buildCurrentSessionBundle();
      _HarIdb.put(bundle);
      const slim = {
        sessionUuid: bundle.sessionUuid,
        createdAt: bundle.createdAt,
        updatedAt: bundle.updatedAt,
        entryCount: bundle.entryCount,
        tabCount: bundle.tabCount,
        cookieCount: bundle.cookieCount
      };
      let list = this.getAllSessions().filter(s => s && s.sessionUuid !== this.sessionUuid);
      list.unshift(slim);
      if(list.length > 8) list = list.slice(0, 8);
      store.set(this.storageKey, list);
      this.updateStatusBadge(bundle);
      return bundle;
    }catch(_){ return null; }
  },

  scheduleAutoSave(){
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveCurrentSession();
      this.renderSessionsList();
    }, 1500);
  },

  updateStatusBadge(bundle){
    const el = document.getElementById('session-persist-status');
    if(!el) return;
    const b = bundle || this.buildCurrentSessionBundle();
    el.textContent = `Session UUID: ${this.sessionUuid} · ${b.log.entries.length} HAR entries · Auto-saved`;
  },

  async downloadSessionHar(targetUuid){
    const uuid = targetUuid || this.sessionUuid;
    let bundle = null;
    if(!targetUuid || targetUuid === this.sessionUuid){
      bundle = this.saveCurrentSession();
    }else{
      bundle = await _HarIdb.get(uuid);
      if(!bundle || !bundle.log){
        const meta = this.getAllSessions().find(s => s && s.sessionUuid === uuid);
        bundle = (meta && meta.log) ? meta : this.saveCurrentSession();
      }
    }
    if(!bundle) return false;
    const filename = `session_${bundle.sessionUuid}.har`;
    const jsonStr = JSON.stringify(bundle, null, 2);
    downloadFile(filename, jsonStr, 'application/har+json');
    return { filename, sessionUuid: bundle.sessionUuid, entryCount: (bundle.log && bundle.log.entries) ? bundle.log.entries.length : 0 };
  },

  loadSessionBundle(rawObj){
    if(!rawObj || typeof rawObj !== 'object') throw new Error('Invalid session or HAR object');
    const snap = rawObj._sessionState || (rawObj.log && rawObj.log._sessionState) || (rawObj.settings || rawObj.tabs || rawObj.cookieJar ? rawObj : null);
    const harLog = rawObj.log || (rawObj.har && rawObj.har.log) || null;
    const loadedUuid = rawObj.sessionUuid || (snap && snap.sessionUuid) || (harLog && harLog.creator && harLog.creator.sessionUuid) || generateSessionUuid();

    this.sessionUuid = loadedUuid;
    try{ if(window.sessionStorage) sessionStorage.setItem('__pb_session_uuid', loadedUuid); }catch(_){}

    if(harLog && Array.isArray(harLog.entries)){
      HarTrafficRecorder.entries = harLog.entries.slice();
      if(Array.isArray(harLog.pages)) HarTrafficRecorder.pages = harLog.pages.slice();
    }

    if(snap){
      if(snap.settings) Object.assign(state.settings, snap.settings);
      if(Array.isArray(snap.customProxies)){ state.customProxies = snap.customProxies; store.set('s.customproxies', state.customProxies); }
      if(snap.customLocation !== undefined){ state.customLocation = snap.customLocation; store.set('s.customlocation', state.customLocation); }
      if(snap.activeProxy !== undefined){ state.activeProxy = snap.activeProxy; store.set('s.activeproxy', state.activeProxy); }
      if(Array.isArray(snap.bookmarks)){ state.bookmarks = snap.bookmarks; store.set('b', state.bookmarks); if(WasmDB.ready) WasmDB.syncBookmarks(state.bookmarks); }
      if(Array.isArray(snap.history)){ state.history = snap.history; store.set('h', state.history); }
      if(Array.isArray(snap.cookieJar)){ state.cookieJar = snap.cookieJar; persistCookieJar(); }
      if(snap.originStorage && typeof snap.originStorage === 'object'){
        Object.keys(snap.originStorage).forEach(k => {
          try{ localStorage.setItem(k, snap.originStorage[k]); }catch(_){}
        });
      }
      if(Array.isArray(snap.tabs) && snap.tabs.length){
        store.set('tabs', snap.tabs);
        store.set('tabsActiveIdx', snap.tabsActiveIdx || 0);
        state.tabs.forEach(t => t.close());
        state.tabs.clear();
        restoreTabs(true);
        // Hydrate restored tabs from recorded HAR 1.2 HTML responses if present
        if(harLog && Array.isArray(harLog.entries)){
          state.tabs.forEach(t => {
            if(!t || !t.url || t.url === 'about:blank') return;
            const htmlEntry = harLog.entries.slice().reverse().find(e =>
              e && e.request && e.request.url === t.url &&
              e.response && e.response.content && typeof e.response.content.text === 'string' &&
              e.response.content.text.length > 0 && /html/i.test(e.response.content.mimeType || '')
            );
            if(htmlEntry){
              t.bfCache.set(t.url, { fullHtml: htmlEntry.response.content.text, title: t.title || t.url, ts: Date.now() });
            }
          });
        }
      }
      seedBuiltinSocks5Proxies();
      applyTheme();
      hydrateSettings();
      renderBookmarksBar();
    }
    this.saveCurrentSession();
    this.renderSessionsList();
    return { sessionUuid: this.sessionUuid, entryCount: HarTrafficRecorder.entries.length };
  },

  loadSessionByUuid(uuid){
    const found = this.getAllSessions().find(s => s && s.sessionUuid === uuid);
    if(!found) return null;
    return this.loadSessionBundle(found);
  },

  renderSessionsList(){
    const container = document.getElementById('saved-sessions-list');
    if(!container) return;
    const list = this.getAllSessions();
    this.updateStatusBadge();
    if(!list.length){
      container.innerHTML = '';
      return;
    }
    container.innerHTML = list.map(s => {
      const isCurrent = s.sessionUuid === this.sessionUuid;
      const entriesLen = (s.log && Array.isArray(s.log.entries)) ? s.log.entries.length : (s.entryCount || 0);
      const tabsLen = s.tabCount || ((s._sessionState && Array.isArray(s._sessionState.tabs)) ? s._sessionState.tabs.length : 1);
      return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:var(--surface-2);border:1px solid var(--border);border-radius:8px;font-size:11.5px">
        <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
          <code style="font-weight:700;color:var(--accent)">${escapeHtml(s.sessionUuid)}</code>
          ${isCurrent ? '<span style="margin-left:6px;color:var(--ok);font-weight:600">(Active)</span>' : ''}
          <span style="color:var(--text-2);margin-left:6px">${entriesLen} HAR reqs · ${tabsLen} tab(s)</span>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0">
          <button class="btn btn-sm" type="button" data-dl-session="${escapeAttr(s.sessionUuid)}">Download .HAR</button>
          <button class="btn btn-sm" type="button" data-load-session="${escapeAttr(s.sessionUuid)}">Load</button>
        </div>
      </div>`;
    }).join('');
    container.querySelectorAll('[data-dl-session]').forEach(btn => {
      btn.onclick = () => this.downloadSessionHar(btn.getAttribute('data-dl-session'));
    });
    container.querySelectorAll('[data-load-session]').forEach(btn => {
      btn.onclick = () => {
        const res = this.loadSessionByUuid(btn.getAttribute('data-load-session'));
        if(res) showError('Session Loaded', `Restored Session UUID ${res.sessionUuid} (${res.entryCount} HAR entries).`);
      };
    });
  }
};

try{
  if(typeof BroadcastChannel !== 'undefined'){
    const _pbHarBc = new BroadcastChannel('pb-har');
    _pbHarBc.onmessage = (ev) => {
      if(ev && ev.data && ev.data.url && window.HarTrafficRecorder){
        HarTrafficRecorder.recordEntry(ev.data);
      }
    };
  }
}catch(_){}
