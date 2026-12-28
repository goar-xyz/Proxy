"use strict";

/* ===================== MODULE: PB.UserScripts (Full Tampermonkey / GM_* Compatible Registry) ===================== */
PB.register('UserScripts', {
  list: store.get('pb.userscripts', []),

  parseMetadata(code, fallbackName = 'Custom Userscript'){
    const meta = {
      name: fallbackName,
      namespace: 'pb://userscripts',
      version: '1.0',
      matches: [],
      excludes: [],
      runAt: 'document-end',
      grants: [],
      requires: []
    };
    const block = /==UserScript==([\s\S]*?)==\/UserScript==/i.exec(code || '');
    if(!block) return meta;
    const lines = block[1].split(/\r?\n/);
    for(const line of lines){
      const m = /\/\/\s*@(\S+)\s+(.+)/.exec(line);
      if(!m) continue;
      const key = m[1].toLowerCase(), val = m[2].trim();
      if(key === 'name') meta.name = val;
      else if(key === 'namespace') meta.namespace = val;
      else if(key === 'version') meta.version = val;
      else if(key === 'match' || key === 'include') meta.matches.push(val);
      else if(key === 'exclude') meta.excludes.push(val);
      else if(key === 'run-at') meta.runAt = val.toLowerCase();
      else if(key === 'grant') meta.grants.push(val);
      else if(key === 'require') meta.requires.push(val);
    }
    return meta;
  },

  matchPattern(pattern, url){
    if(!pattern || pattern === '*' || pattern === '<all_urls>') return true;
    try{
      if(pattern.startsWith('/') && pattern.endsWith('/') && pattern.length > 2){
        return new RegExp(pattern.slice(1, -1)).test(url);
      }
      const esc = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      return new RegExp('^' + esc + '$', 'i').test(url);
    }catch(_){ return false; }
  },

  matchesUrl(script, url){
    if(!script || script.enabled === false) return false;
    const matches = script.matches && script.matches.length ? script.matches : (script.allowedOriginRules || ['*']);
    const excludes = script.excludes || [];
    if(excludes.some(ex => this.matchPattern(ex, url))) return false;
    return matches.some(pat => this.matchPattern(pat, url));
  },

  importUserScript(code, filename = 'userscript.user.js'){
    const meta = this.parseMetadata(code, filename.replace(/\.user\.js$/i, ''));
    const item = {
      id: 'us_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: meta.name,
      namespace: meta.namespace,
      version: meta.version,
      matches: meta.matches.length ? meta.matches : ['*'],
      excludes: meta.excludes,
      runAt: meta.runAt,
      grants: meta.grants,
      requires: meta.requires,
      injectionTime: meta.runAt === 'document-start' ? 0 : 1,
      allowedOriginRules: meta.matches.length ? meta.matches : ['*'],
      enabled: true,
      source: String(code || '').trim()
    };
    this.list = this.list.filter(s => !(s.name === item.name && s.namespace === item.namespace));
    this.list.push(item);
    this.save();
    return item;
  },

  buildGmShimSource(){
    return `
      (function(){
        if(window.__pbGmReady) return;
        window.__pbGmReady = true;
        window.unsafeWindow = window;
        window.GM_info = { scriptHandler: 'ProxyBrowser-GM', version: '2.0' };
        window.GM_addStyle = function(css){
          const st = document.createElement('style');
          st.textContent = String(css || '');
          (document.head || document.documentElement).appendChild(st);
          return st;
        };
        window.GM_getValue = function(k, def){
          try{
            const raw = localStorage.getItem('__pb_gm_' + k);
            return raw === null ? def : JSON.parse(raw);
          }catch(_){ return def; }
        };
        window.GM_setValue = function(k, v){
          try{ localStorage.setItem('__pb_gm_' + k, JSON.stringify(v)); }catch(_){}
        };
        window.GM_deleteValue = function(k){
          try{ localStorage.removeItem('__pb_gm_' + k); }catch(_){}
        };
        window.GM_listValues = function(){
          const out = [];
          try{
            for(let i = 0; i < localStorage.length; i++){
              const k = localStorage.key(i);
              if(k && k.startsWith('__pb_gm_')) out.push(k.slice(8));
            }
          }catch(_){}
          return out;
        };
        window.GM_setClipboard = function(text){
          if(navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(String(text || ''));
        };
        window.GM_openInTab = function(url){ return window.open(url, '_blank'); };
        window.GM_xmlhttpRequest = function(details){
          if(!details || !details.url) return;
          window.fetch(details.url, {
            method: details.method || 'GET',
            headers: details.headers || {},
            body: details.data || undefined
          }).then(async (res) => {
            const text = await res.text();
            const payload = { status: res.status, statusText: res.statusText, finalUrl: res.url, responseText: text, response: text };
            if(typeof details.onload === 'function') details.onload(payload);
          }).catch((err) => {
            if(typeof details.onerror === 'function') details.onerror(err);
          });
        };
        window.GM = {
          info: window.GM_info,
          getValue: async (k, d) => window.GM_getValue(k, d),
          setValue: async (k, v) => window.GM_setValue(k, v),
          deleteValue: async (k) => window.GM_deleteValue(k),
          listValues: async () => window.GM_listValues(),
          xmlHttpRequest: window.GM_xmlhttpRequest,
          addStyle: window.GM_addStyle,
          openInTab: window.GM_openInTab,
          setClipboard: window.GM_setClipboard
        };
      })();
    `;
  },

  save(){
    store.set('pb.userscripts', this.list);
    this.syncAllTabs();
  },

  add({ source, injectionTime = 1, allowedOriginRules = ['*'] }){
    const clean = String(source || '').trim();
    if(!clean) return null;
    if(/==UserScript==/i.test(clean)) return this.importUserScript(clean);
    const item = {
      id: 'us_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: 'Custom Script',
      source: clean,
      injectionTime: Number(injectionTime) === 0 ? 0 : 1,
      allowedOriginRules: Array.isArray(allowedOriginRules) && allowedOriginRules.length ? allowedOriginRules : ['*'],
      enabled: true
    };
    this.list.push(item);
    this.save();
    return item;
  },

  clear(){ this.list = []; this.save(); },

  getScriptsForUrl(url, timing){
    return this.list.filter(s => (timing == null || s.injectionTime === timing) && this.matchesUrl(s, url));
  },

  getDocumentStartScriptsForOrigin(origin){
    return this.getScriptsForUrl(origin, 0);
  },

  syncTab(tab){
    if(!tab || !tab.webView) return;
    tab.webView.removeAllUserScripts();
    tab.webView.addUserScript({ source: this.buildGmShimSource(), injectionTime: 0, allowedOriginRules: ['*'] });
    const targetUrl = tab.url || '';
    this.getScriptsForUrl(targetUrl, 1).forEach(s => tab.webView.addUserScript(s));
  },

  syncAllTabs(){
    if(!state || !state.tabs) return;
    state.tabs.forEach(t => this.syncTab(t));
  }
});
