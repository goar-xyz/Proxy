"use strict";

/* ===================== PUBLIC PROXY LIST & COUNTRY GEO-RESOLUTION ===================== */
async function loadProxyList(){
  const urls = [];
  const metaMap = new Map();
  const cleanUri = (u) => {
    if (!u) return '';
    u = String(u).trim();
    if (/bringyour\.com|ur\.io/i.test(u)) return '';
    const m = u.match(/(https?|socks4a?|socks5h?):\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})/i);
    if (!m) return '';
    let proto = m[1].toLowerCase();
    if (proto === 'https') proto = 'http';
    if (proto === 'socks4a') proto = 'socks4';
    if (proto === 'socks5' || proto === 'socks5h') proto = 'socks5h';
    const port = parseInt(m[3], 10);
    if (!(port >= 1 && port <= 65535)) return '';
    const parts = m[2].split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => n > 255)) return '';
    return proto + '://' + m[2] + ':' + port;
  };

  try{
    const feedUrls = ['../data/live/live.json', '/Proxy/data/live/live.json', 'https://cdn.jsdelivr.net/gh/goar-xyz/Proxy@main/data/live/live.json', atob('aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL2dvYXIteHl6L1Byb3h5L21haW4vZGF0YS9saXZlL2xpdmUuanNvbg==')];
    let r = null;
    for (const fu of feedUrls) {
      r = await fetch(fu, { cache: 'no-store' }).catch(() => null);
      if (r && r.ok) break;
    }
    if(r && r.ok){
      const rows = await r.json();
      if(Array.isArray(rows) && rows.length){
        const typeScore = { residential: 0, mobile: 1, corporate: 2 };
        const getUri = (x) => {
          if(!x) return '';
          if(x.uri) return String(x.uri);
          if(Array.isArray(x.uris) && x.uris.length){
            const s5 = x.uris.find(u => /^socks5/i.test(u));
            return s5 ? s5.replace(/^socks5:\/\//i, 'socks5h://') : String(x.uris[0]);
          }
          if(x.dsn) return (x.socks5 ? 'socks5h://' : 'http://') + String(x.dsn);
          return '';
        };
        const allValid = rows
          .map(x => ({ x, uri: getUri(x) }))
          .filter(item => Boolean(item.uri));
        const cmpNode = (a, b) =>
          ((typeScore[(a.x.ipType || '').toLowerCase()] ?? 3) - (typeScore[(b.x.ipType || '').toLowerCase()] ?? 3)) ||
          (Number(b.x.score || 0) - Number(a.x.score || 0)) ||
          ((a.x.latencyMs || 9999) - (b.x.latencyMs || 9999));

        // Group by countryCode so EVERY available country is guaranteed proxy coverage
        const byCountry = new Map();
        allValid.forEach(item => {
          const cc = String(item.x.countryCode || 'XX').toUpperCase();
          if(!byCountry.has(cc)) byCountry.set(cc, []);
          byCountry.get(cc).push(item);
        });

        const selected = [];
        const seenUris = new Set();
        const addNode = (item) => {
          if(seenUris.has(item.uri)) return;
          seenUris.add(item.uri);
          selected.push(item);
        };

        // Pass 1: pick the best node from EVERY country (70+ countries)
        const countryEntries = Array.from(byCountry.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        countryEntries.forEach(([, list]) => {
          list.sort(cmpNode);
          if(list[0]) addNode(list[0]);
        });
        // Pass 2: add a 2nd backup node per country where available, then fill top-ranked nodes up to 160
        countryEntries.forEach(([, list]) => {
          if(selected.length < 160 && list[1]) addNode(list[1]);
        });
        const globalRanked = allValid.slice().sort(cmpNode);
        for(const item of globalRanked){
          if(selected.length >= 160) break;
          addNode(item);
        }

        selected.forEach(({ x, uri }) => {
          const c = cleanUri(uri);
          if(!c || urls.includes(c)) return;
          urls.push(c);
          const cc = (x.countryCode || 'XX').toUpperCase();
          const cm = (typeof COUNTRY_META !== 'undefined' && COUNTRY_META[cc]) || null;
          metaMap.set(c, {
            cc,
            country: x.country || (cm && cm.name) || cc,
            city: x.city || (cm && cm.city) || '',
            flag: cc.toLowerCase(),
            tz: (cm && cm.tz) || 'UTC',
            locale: (cm && cm.locale) || 'en-US',
            lat: (cm && cm.lat) || 0,
            lon: (cm && cm.lon) || 0,
            ipType: x.ipType || '',
            latencyMs: x.latencyMs || null,
            score: x.score || null,
            anonymity: x.anonymity || 'elite'
          });
        });
      }
    }
  }catch(_){}

  if(!urls.length){
    for(const ep of [atob('aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL2dvYXIteHl6L1Byb3h5L21haW4vZGF0YS9saXZlL2Zhc3Rlc3QudHh0'), atob('aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL2dvYXIteHl6L1Byb3h5L21haW4vZGF0YS9saXZlL2VsaXRlLnR4dA==')]){
      try{
        let text = '';
        const r = await fetch(ep, { cache: 'no-store' }).catch(() => null);
        if(r && r.ok) text = await r.text();
        else if(state.worker){
          const wf = await workerFetch(ep).catch(() => null);
          if(wf && wf.body) text = wf.body;
        }
        if(text){
          text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).forEach(line => {
            const u = cleanUri(line) || cleanUri('http://' + line);
            if(u && !urls.includes(u)) urls.push(u);
          });
          if(urls.length) break;
        }
      }catch(_){}
    }
  }

  if(urls.length){
    const existingLoc = (state.proxyList || []).filter(u => String(u).startsWith('loc:'));
    state.proxyList = urls.concat(existingLoc);
    metaMap.forEach((m, u) => {
      state.proxyMeta.set(u, m);
      if(typeof state.proxyResults !== 'undefined'){
        state.proxyResults.set(u, { ok: true, ping: m.latencyMs || 150 });
      }
    });
    if(/bringyour\.com|ur\.io/i.test(String(state.activeProxy||''))) state.activeProxy = '';
    if(!state.activeProxy || String(state.activeProxy).startsWith('loc:') || !state.proxyList.includes(state.activeProxy)){
      state.activeProxy = urls[0];
      store.set('s.activeproxy', state.activeProxy);
    }
    updateProxyDropdown();
    if(state.wispReady || (window.PB && PB.ScramjetSW && PB.ScramjetSW.ready)){
      for(const t of state.tabs.values()){
        if(!t.pendingNav) continue;
        const pend = t.pendingNav;
        t.pendingNav = null;
        t.navigate(pend.url, pend.method, pend.body, false);
      }
    }
  }
  if(!window._pbProxyRefreshTimer){
    window._pbProxyRefreshTimer = setInterval(() => { loadProxyList().catch(()=>{}); }, 3 * 3600 * 1000);
  }
  return state.proxyList || [];
}

function resolveCountryForHost(host){
  const clean=String(host||'').replace(/^[a-z0-9]+:\/\//i,'').split(':')[0].toLowerCase();
  const top=clean.split('.').pop();
  if(top&&top.length===2&&top!=='io'&&top!=='co'&&top!=='me'&&top!=='tv'&&top!=='cc'){
    const cc=top.toUpperCase();
    const entry=COUNTRY_META[cc];
    if(entry)return {cc,country:entry.name,flag:entry.flag,city:entry.city||entry.name,tz:entry.tz,lat:entry.lat,lon:entry.lon,locale:entry.locale};
  }
  let sum=0;
  for(let i=0;i<clean.length;i++)sum=(sum*31+clean.charCodeAt(i))>>>0;
  const ccs=Object.keys(COUNTRY_META);
  const picked=ccs[sum%ccs.length];
  const e=COUNTRY_META[picked];
  return {cc:picked,country:e.name,flag:e.flag,city:e.city||e.name,tz:e.tz,lat:e.lat,lon:e.lon,locale:e.locale};
}

function getProxyDisplayMeta(proxyUrl){
  if(state.customLocation && state.customLocation.enabled && (!proxyUrl || proxyUrl === state.activeProxy)){
    return state.customLocation;
  }
  if(!proxyUrl)return {cc:'XX',country:'Loading Proxies',flag:'un',city:'Selecting Top-Tier',tz:'UTC',lat:0,lon:0,locale:'en-US',builtin:false};
  if(state.proxyMeta.has(proxyUrl))return state.proxyMeta.get(proxyUrl);
  const host=proxyUrl.replace(/^[a-z0-9]+:\/\/(?:[^@]+@)?/i,'');
  const res=resolveCountryForHost(host);
  const meta={cc:res.cc,country:res.country,flag:res.flag,city:res.city,tz:res.tz||'UTC',lat:res.lat||0,lon:res.lon||0,locale:res.locale||'en-US',builtin:false};
  state.proxyMeta.set(proxyUrl,meta);
  return meta;
}

function resolveEffectiveUserAgent(){
  if(state.settings.ua && state.settings.ua.trim()) return state.settings.ua.trim();
  const fp = store.get('s.fpconfig', null);
  const presetKey = (fp && fp.uaPreset && fp.uaPreset !== 'native') ? fp.uaPreset : state.settings.uaPreset;
  if(presetKey && presetKey !== 'native' && UA_PRESETS[presetKey]) return UA_PRESETS[presetKey];
  if(state.settings.desktop) return UA_PRESETS['chrome-desktop'];
  return navigator.userAgent || UA_PRESETS['chrome-desktop'];
}

function getEffectiveAcceptLanguage(){
  const loc = (state.customLocation && state.customLocation.enabled && state.customLocation.locale)
    ? state.customLocation.locale
    : ((getProxyDisplayMeta(state.activeProxy || '') || {}).locale || 'en-US');
  const clean = String(loc || 'en-US').trim();
  const primary = clean.split('-')[0] || 'en';
  if(clean.toLowerCase() === 'en-us') return 'en-US,en;q=0.9';
  return `${clean},${primary};q=0.9,en-US;q=0.8,en;q=0.7`;
}

function getEffectiveGeoMeta(){
  const base = (state.customLocation && state.customLocation.enabled)
    ? Object.assign({}, state.customLocation)
    : Object.assign({}, getProxyDisplayMeta(state.activeProxy || ''));
  base._fpConfig = store.get('s.fpconfig', {
    uaPreset: 'native',
    cores: 0,
    memory: 0,
    screen: 'native',
    webrtc: 'public-stun'
  });
  base._effectiveUa = resolveEffectiveUserAgent();
  base._acceptLang = getEffectiveAcceptLanguage();
  return base;
}

async function startProxyTest(){
  await loadProxyList();
  updateProxyDropdown();
}

function flagIso(cc){
  let code = String(cc || '').trim().toLowerCase();
  if(code === 'uk') code = 'gb';
  if(code === 'un' || code === 'xx' || !/^[a-z]{2}$/.test(code)) return '';
  return code;
}
function getFlagCssUrl(cc){
  const code = flagIso(cc);
  if(!code) return 'none';
  return 'url("https://flagcdn.com/w80/' + code + '.png")';
}

function buildProxyOptionsList(container,onClose){
  container.innerHTML='';
  const current=state.activeProxy;
  const ur = null;
  const isUrUrl = (u) => /bringyour\.com|ur\.io/i.test(String(u||''));
  const qEl = document.getElementById('tp-country-search');
  const q = (qEl && container === DOM.tpList) ? qEl.value.trim().toLowerCase() : '';

  const matchesQuery = (country, cc, city) => {
    if(!q) return true;
    return String(country||'').toLowerCase().includes(q) ||
           String(cc||'').toLowerCase().includes(q) ||
           String(city||'').toLowerCase().includes(q);
  };

  const addSectionHeader = (title) => {
    const h = document.createElement('div');
    h.className = 'proxy-section-head';
    h.style.cssText = 'font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--text-2);background:var(--surface-2);padding:6px 14px;border-bottom:1px solid var(--border);position:sticky;top:0;z-index:1;';
    h.textContent = title;
    container.appendChild(h);
  };

  const renderProxyNode = (p) => {
    const isAct = p.isCustomMap ? true : (!(state.customLocation && state.customLocation.enabled) && current===p.url);
    const opt=document.createElement('div');
    opt.className='proxy-option'+(isAct?' active':'');
    const subParts = [];
    if(p.ipType) subParts.push(p.ipType);
    if(p.latencyMs) subParts.push(p.latencyMs + 'ms');
    if(p.score) subParts.push('Score ' + p.score);
    const subText = subParts.length ? subParts.join(' · ') : (p.tz || p.cc || '');
    opt.innerHTML=`<div class="flag" style='background-image:${getFlagCssUrl(p.cc||p.flag)}'></div>
      <div class="meta"><div class="country">${escapeHtml(p.country)}${p.city ? ' · ' + escapeHtml(p.city) : ''}</div><div class="city">${escapeHtml(subText)}</div></div>
      ${isAct?'<div class="check">'+svg('check')+'</div>':''}`;
    opt.onclick=()=>{
      if(!p.isCustomMap) setActiveProxy(p.url);
      if(onClose)onClose();
    };
    container.appendChild(opt);
  };

  const topNodes = [];
  if(state.customLocation && state.customLocation.enabled){
    topNodes.push({url:'custom:map', ...state.customLocation, isCustomMap:true});
  }
  if(Array.isArray(state.customProxies)&&state.customProxies.length){
    state.customProxies.forEach(cp=>{
      if(cp&&cp.url){
        const meta=getProxyDisplayMeta(cp.url);
        topNodes.push({url:cp.url,...meta});
      }
    });
  }
  if(Array.isArray(state.proxyList)&&state.proxyList.length){
    state.proxyList.forEach(u=>{
      if(!isUrUrl(u)) return;
      if(topNodes.some(n=>n.url===u)) return;
      const meta=getProxyDisplayMeta(u);
      topNodes.push({url:u,...meta});
    });
  }
  const filteredTop = topNodes.filter(p => matchesQuery(p.country, p.cc, p.city));
  filteredTop.forEach(renderProxyNode);

  const urLocs = (ur && Array.isArray(ur.locations)) ? ur.locations : [];
  const filteredUrLocs = urLocs.filter(l => matchesQuery(l.country || l.name, l.country_code, 'URNetwork'));
  const currentMeta = isUrUrl(current) && !(state.customLocation && state.customLocation.enabled) ? getProxyDisplayMeta(current) : null;
  if(filteredUrLocs.length){
    addSectionHeader(`Locations · ${urLocs.length} Countries`);
    filteredUrLocs.forEach(loc => {
      const cc = String(loc.country_code || 'US').toUpperCase();
      const countryName = loc.country || loc.name || cc;
      const isAct = !!(currentMeta && String(currentMeta.cc || '').toUpperCase() === cc);
      const opt = document.createElement('div');
      opt.className = 'proxy-option' + (isAct ? ' active' : '');
      const provTxt = loc.provider_count ? `${loc.provider_count} providers` : 'Auto-exit';
      opt.innerHTML = `<div class="flag" style='background-image:${getFlagCssUrl(cc)}'></div>
        <div class="meta"><div class="country">${escapeHtml(countryName)} (${escapeHtml(cc)})</div><div class="city">${escapeHtml(provTxt)}</div></div>
        ${isAct ? '<div class="check">' + svg('check') + '</div>' : ''}`;
      opt.onclick = async () => {
        if(ur._switching) return;
        opt.style.opacity = '0.6';
        opt.style.pointerEvents = 'none';
        if(DOM.tpHeadStatus) DOM.tpHeadStatus.textContent = `Connecting to ${countryName}…`;
        try{
          await ur.connectCountry(loc.location_id);
          if(onClose) onClose();
        }catch(e){
          if(typeof showError === 'function') showError('Location', String((e && e.message) || e));
          updateProxyDropdown();
        }
      };
      container.appendChild(opt);
    });
  }

  const fallbackNodes = [];
  if(Array.isArray(state.proxyList)&&state.proxyList.length){
    state.proxyList.forEach(u=>{
      if(isUrUrl(u)) return;
      if(topNodes.some(n=>n.url===u)) return;
      const meta=getProxyDisplayMeta(u);
      if(matchesQuery(meta.country, meta.cc, meta.city)){
        fallbackNodes.push({url:u,...meta});
      }
    });
  }
  if(fallbackNodes.length){
    addSectionHeader(`Live proxies (${fallbackNodes.length})`);
    fallbackNodes.forEach(renderProxyNode);
  }

  return filteredTop.length + filteredUrLocs.length + fallbackNodes.length;
}

function updateProxyDropdown(){
  const dd=$('#proxy-dropdown');
  const selFlag=$('#proxy-flag');
  const selName=$('#proxy-name');
  const meta=getEffectiveGeoMeta();

  if(selFlag)selFlag.style.backgroundImage=getFlagCssUrl(meta.cc||meta.flag);
  if(selName)selName.textContent=`${meta.country} · ${meta.city}`;
  if(DOM.tpFlag){
    DOM.tpFlag.style.backgroundImage=getFlagCssUrl(meta.cc||meta.flag);
    DOM.tpFlag.classList.add('on');
  }
  if(DOM.tpBtn)DOM.tpBtn.title=`Location: ${meta.country} · ${meta.city}`;
  if(DOM.tpLabel)DOM.tpLabel.textContent=meta.cc||'AU';
  if(DOM.tpDot)DOM.tpDot.className='dot';

  if(dd)buildProxyOptionsList(dd,()=>dd.classList.remove('on'));
  if(DOM.tpList){
    buildProxyOptionsList(DOM.tpList,()=>DOM.tpDropdown.classList.remove('on'));
    const menuLocFlag = document.getElementById('menu-loc-flag');
    const menuLocLabel = document.getElementById('menu-loc-label');
    if(menuLocFlag) menuLocFlag.style.backgroundImage = getFlagCssUrl(meta.cc||meta.flag);
    if(menuLocLabel) menuLocLabel.textContent = meta.country || meta.cc || 'Auto';
    if(DOM.tpHeadStatus){
      const ur = (window.PB && PB.URNetwork) ? PB.URNetwork : null;
      const urCnt = (ur && Array.isArray(ur.locations)) ? ur.locations.length : 0;
      if(ur && ur.isUrProxyUrl(state.activeProxy)){
        DOM.tpHeadStatus.textContent = `${meta.country} · ${urCnt || 88} countries`;
      }else if(urCnt){
        DOM.tpHeadStatus.textContent = `${meta.country} · ${urCnt} countries`;
      }else{
        const _cnt = (state.proxyList && state.proxyList.length) || 0;
        const _ccs = new Set((state.proxyList||[]).map(u => (getProxyDisplayMeta(u)||{}).cc).filter(Boolean)).size;
        DOM.tpHeadStatus.textContent=`${meta.country}${_cnt ? ' · ' + _ccs + ' countries (' + _cnt + ' nodes)' : ''}`;
      }
    }
  }
}

function selectFastestProxyNode(){}

function setActiveProxy(url){
  state.customLocation=null;
  store.del('s.customlocation');
  state.activeProxy=url||(state.proxyList&&state.proxyList[0])||'';
  store.set('s.activeproxy',state.activeProxy);
  updateProxyDropdown();
  const tab=getActiveTab();
  if(tab&&tab.url!=='about:blank')tab.navigate(tab.url,'GET',null,false);
}

function toggleProxyDropdown(){
  const dd=$('#proxy-dropdown');
  if(!dd)return;
  dd.classList.toggle('on');
  if(dd.classList.contains('on'))updateProxyDropdown();
}
