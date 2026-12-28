"use strict";

/* ===================== MODULE: PB.URNetwork (Primary Seamless 30GB Auto-Session + 88-Country Exits) ===================== */
PB.register('URNetwork', {
  BASE_URL: 'https://api.bringyour.com',
  CLIENT_VERSION: '1.0.0-ur',
  locations: [],
  proxies: [],
  balance: null,
  networkStatus: null,
  loadedAt: 0,
  _autoPromise: null,
  _switching: false,

  getToken(){
    try{ return localStorage.getItem('byJwt') || ''; }catch(_){ return ''; }
  },
  setToken(jwt, meta = {}){
    try{
      if(jwt) localStorage.setItem('byJwt', jwt);
      else localStorage.removeItem('byJwt');
      if(meta.network_name) localStorage.setItem('ur_network_name', meta.network_name);
      if(meta.seedphrase) localStorage.setItem('ur_seedphrase', meta.seedphrase);
    }catch(_){}
    this.updateUI();
  },
  getSeedphrase(){
    try{ return localStorage.getItem('ur_seedphrase') || ''; }catch(_){ return ''; }
  },
  parseJwt(jwt){
    try{
      const part = String(jwt || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(decodeURIComponent(atob(part).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')));
    }catch(_){ return null; }
  },

  isUrProxyUrl(url){
    return /bringyour\.com/i.test(String(url || ''));
  },

  isBalanceExpiredOrEmpty(bal){
    if(!bal) return false;
    const rem = Number(bal.balance_byte_count ?? 0);
    if(rem <= 0) return true;
    const active = Array.isArray(bal.active_transfer_balances) ? bal.active_transfer_balances : [];
    if(active.length && active[0].end_time){
      const endMs = Date.parse(active[0].end_time);
      if(Number.isFinite(endMs) && endMs <= Date.now() + 60 * 1000) return true;
    }
    return false;
  },

  async request(method, path, body, authMode = 'optional'){
    const headers = {
      'Accept': 'application/json',
      'X-Client-Version': this.CLIENT_VERSION
    };
    const tok = this.getToken();
    if((authMode === 'bearer' || (authMode === 'optional' && tok)) && tok){
      headers['Authorization'] = 'Bearer ' + tok;
    }
    const opts = { method, headers };
    if(body !== undefined){
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const url = this.BASE_URL + path;
    let res = null;
    try{
      res = await fetch(url, opts);
    }catch(_){
      if(typeof workerFetch === 'function'){
        const wf = await workerFetch(url, { method, headers, body: opts.body });
        const parsed = wf && wf.body ? JSON.parse(wf.body) : {};
        if(wf && wf.status >= 400) throw new Error((parsed.error && parsed.error.message) || ('HTTP ' + wf.status));
        return parsed;
      }
      throw new Error('Network request failed');
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if(!res.ok){
      throw new Error((data && data.error && data.error.message) || data.message || ('HTTP ' + res.status));
    }
    return data;
  },

  async createFreshGuestNetwork(){
    const created = await this.request('POST', '/auth/network-create', {
      terms: true,
      guest_mode: true
    }, 'none');
    const net = created && created.network;
    if(net && net.by_jwt){
      this.setToken(net.by_jwt, {
        network_name: net.network_name || '',
        seedphrase: created.seedphrase || ''
      });
      return net.by_jwt;
    }
    return '';
  },

  async ensureAutoSession(forceRenew = false){
    if(this._autoPromise && !forceRenew) return this._autoPromise;
    this._autoPromise = (async () => {
      try{
        let tok = forceRenew ? '' : this.getToken();
        const claims = tok ? this.parseJwt(tok) : null;
        const expired = claims && claims.exp && (claims.exp * 1000 < Date.now() + 3600 * 1000);
        if(!tok || expired){
          if(tok && expired){
            try{
              const ref = await this.request('POST', '/auth/network-refresh', undefined, 'bearer');
              if(ref && ref.by_jwt){
                this.setToken(ref.by_jwt);
                tok = ref.by_jwt;
              }
            }catch(_){ tok = ''; }
          }
          if(!tok) tok = await this.createFreshGuestNetwork();
        }
        if(tok){
          let bal = await this.fetchBalance().catch(() => null);
          if(this.isBalanceExpiredOrEmpty(bal)){
            tok = await this.createFreshGuestNetwork();
            bal = await this.fetchBalance().catch(() => null);
          }
          let proxies = await this.listProxies().catch(() => []);
          if(!proxies || !proxies.length){
            await this.createProxyClient({ description: 'Proxy Browser (US)' }).catch(() => null);
            proxies = await this.listProxies().catch(() => []);
          }
          this.registerExitsIntoProxyList(true);
          return { token: tok, balance: bal, proxies: this.proxies };
        }
      }catch(_){}
      finally{
        this.updateUI();
      }
      return null;
    })();
    return this._autoPromise;
  },

  async fetchBalance(){
    if(!this.getToken()) return null;
    const data = await this.request('GET', '/subscription/balance', undefined, 'bearer');
    this.balance = data;
    this.updateUI();
    return data;
  },

  async fetchProviderLocations(force = false){
    if(!force && this.locations.length && (Date.now() - this.loadedAt) < 10 * 60 * 1000){
      return this.locations;
    }
    const [data, st] = await Promise.all([
      this.request('GET', '/network/provider-locations', undefined, 'none'),
      this.request('GET', '/status', undefined, 'none').catch(() => null)
    ]);
    if(st && typeof st === 'object') this.networkStatus = st;
    const locs = Array.isArray(data && data.locations) ? data.locations : [];
    this.locations = locs
      .filter(l => l && l.location_id && l.country_code)
      .sort((a, b) => (Number(b.provider_count || 0) - Number(a.provider_count || 0)) || String(a.name || '').localeCompare(String(b.name || '')));
    this.loadedAt = Date.now();
    this.updateUI();
    if(typeof updateProxyDropdown === 'function') updateProxyDropdown();
    return this.locations;
  },

  async findProviderLocations(query){
    return this.request('POST', '/network/find-provider-locations', { query: String(query || '') }, 'none');
  },

  async findProviders2(query){
    return this.request('POST', '/network/find-providers2', query || {}, 'none');
  },

  async listProxies(){
    if(!this.getToken()) return [];
    try{
      const data = await this.request('GET', '/network/proxies', undefined, 'bearer');
      this.proxies = Array.isArray(data && data.clients) ? data.clients : [];
      return this.proxies;
    }catch(err){
      const data = await this.request('GET', '/network/clients', undefined, 'bearer');
      this.proxies = Array.isArray(data && data.clients) ? data.clients.filter(c => c && c.proxy_client) : [];
      return this.proxies;
    }
  },

  async removeClient(clientId){
    if(!clientId) return;
    try{
      await this.request('POST', '/network/remove-client', { client_id: clientId }, 'bearer');
    }catch(_){}
  },

  pruneOldUrUrls(){
    if(typeof state === 'undefined') return;
    if(Array.isArray(state.proxyList)){
      state.proxyList = state.proxyList.filter(u => !this.isUrProxyUrl(u));
    }
    if(state.proxyMeta){
      for(const k of Array.from(state.proxyMeta.keys())){
        if(this.isUrProxyUrl(k)) state.proxyMeta.delete(k);
      }
    }
  },

  async createProxyClient({ locationId, description = 'Proxy Browser Exit', enableWg = false } = {}){
    const tz = (() => { try{ return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }catch(_){ return ''; } })();
    const lang = (() => { try{ return navigator.language || 'en-US'; }catch(_){ return 'en-US'; } })();
    const langs = (() => { try{ return (Array.isArray(navigator.languages) ? navigator.languages : [lang]).filter(Boolean).slice(0, 8); }catch(_){ return ['en-US']; } })();
    const res = await this.request('POST', '/network/auth-client', {
      description,
      proxy_config: {
        enable_wg: !!enableWg,
        initial_device_state: {
          location: {
            connect_location_id: locationId ? { location_id: locationId } : { best_available: true }
          }
        }
      },
      time_zone: tz,
      locale: lang,
      locales: langs
    }, 'bearer');
    if(res && res.error && res.error.message){
      throw new Error(res.error.message);
    }
    return res;
  },

  async connectCountry(locationId){
    if(this._switching) return null;
    this._switching = true;
    try{
      await this.ensureAutoSession();
      const loc = this.locations.find(l => l.location_id === locationId) || null;
      const cc = loc ? String(loc.country_code || 'US').toUpperCase() : 'US';
      const countryName = loc ? (loc.country || loc.name || cc) : 'Best Available';

      // Remove existing active proxy client(s) first so free 1-proxy limit is never exceeded
      const existing = await this.listProxies().catch(() => []);
      for(const c of existing){
        if(c && c.client_id) await this.removeClient(c.client_id);
      }
      this.pruneOldUrUrls();

      const res = await this.createProxyClient({
        locationId,
        description: `Proxy Browser (${cc})`
      });
      const pcr = res && res.proxy_config_result;
      const proxyUrl = (pcr && (pcr.https_proxy_url || pcr.http_proxy_url)) || '';
      if(!proxyUrl) throw new Error('No proxy URL returned for this location');

      this.registerProxyUrl(proxyUrl, { cc, country: countryName, city: 'Global Proxy' });
      if(typeof setActiveProxy === 'function') setActiveProxy(proxyUrl);
      await this.listProxies().catch(() => []);
      return { clientId: res.client_id, proxyUrl, cc, countryName };
    }finally{
      this._switching = false;
    }
  },

  registerProxyUrl(proxyUrl, meta = {}){
    if(!proxyUrl || typeof state === 'undefined') return;
    const cc = (meta.cc || 'US').toUpperCase();
    const cm = (typeof COUNTRY_META !== 'undefined' && COUNTRY_META[cc]) || null;
    if(!Array.isArray(state.proxyList)) state.proxyList = [];
    if(!state.proxyList.includes(proxyUrl)) state.proxyList.unshift(proxyUrl);
    state.proxyMeta.set(proxyUrl, {
      cc,
      country: meta.country || (cm && cm.name) || cc,
      city: meta.city || (cm && cm.city) || 'Global Proxy',
      flag: cc.toLowerCase(),
      tz: (cm && cm.tz) || 'UTC',
      locale: (cm && cm.locale) || 'en-US',
      lat: (cm && cm.lat) || 0,
      lon: (cm && cm.lon) || 0,
      ipType: 'Global Proxy',
      latencyMs: null,
      score: 10,
      anonymity: 'elite'
    });
    if(typeof updateProxyDropdown === 'function') updateProxyDropdown();
  },

  registerExitsIntoProxyList(autoActivate = false){
    if(!Array.isArray(this.proxies) || !this.proxies.length) return;
    let firstUrUrl = '';
    this.proxies.forEach(c => {
      const pc = c && c.proxy_client;
      const u = pc && (pc.https_proxy_url || pc.http_proxy_url);
      if(!u) return;
      if(!firstUrUrl) firstUrUrl = u;
      const m = /\(([A-Z]{2})\)/.exec(String(c.description || ''));
      const cc = m ? m[1] : 'US';
      this.registerProxyUrl(u, { cc, city: 'Global Proxy' });
    });
    if(autoActivate && firstUrUrl && typeof state !== 'undefined'){
      if(!state.activeProxy || !this.isUrProxyUrl(state.activeProxy)){
        state.activeProxy = firstUrUrl;
        if(typeof store !== 'undefined') store.set('s.activeproxy', firstUrUrl);
        if(typeof updateProxyDropdown === 'function') updateProxyDropdown();
      }
    }
  },

  async rotateExit(clientId){
    return this.request('POST', '/network/proxy/rotate-exit', { client_id: clientId }, 'bearer');
  },

  async getWgConfig(clientId){
    return this.request('POST', '/network/proxy/wg-config', { client_id: clientId }, 'bearer');
  },

  formatGiB(bytes){
    const gb = (Number(bytes) || 0) / (1024 ** 3);
    return gb.toFixed(gb >= 10 ? 1 : 2) + ' GB';
  },

  updateUI(){
    const sub = document.getElementById('ur-status-sub');
    const sel = document.getElementById('ur-country-select');
    const seedEl = document.getElementById('ur-seedphrase-box');
    const tok = this.getToken();
    const claims = tok ? this.parseJwt(tok) : null;
    if(sub){
      const locCnt = this.locations.length;
      const locTxt = locCnt ? `${locCnt} countries available` : 'Loading countries…';
      sub.textContent = claims ? `Connected · ${locTxt}` : `Connecting · ${locTxt}`;
    }
    if(seedEl){
      const sp = this.getSeedphrase();
      seedEl.textContent = sp || 'Auto-generated on first connection';
    }
    if(sel && this.locations.length){
      const prev = sel.value;
      sel.innerHTML = '';
      this.locations.forEach(l => {
        const opt = document.createElement('option');
        opt.value = l.location_id;
        opt.textContent = `${l.country || l.name} (${String(l.country_code || '').toUpperCase()}) · ${l.provider_count || 0} providers`;
        sel.appendChild(opt);
      });
      if(prev) sel.value = prev;
    }
  },

  init(){
    this.fetchProviderLocations().catch(() => {});
    this.ensureAutoSession().catch(() => {});
  }
});
