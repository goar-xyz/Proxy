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
    if(r.ok){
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

function getFlagCssUrl(cc){
  let code = String(cc || 'AU').trim().toUpperCase();
  if(code === 'UK') code = 'GB';
  code = code.slice(0, 2);

  function star(cx, cy, R, r, pts, rotDeg = -90){
    const out = [];
    const step = Math.PI / pts;
    const rot = (rotDeg * Math.PI) / 180;
    for(let i = 0; i < pts * 2; i++){
      const rad = (i % 2 === 0) ? R : r;
      const a = rot + i * step;
      out.push((cx + rad * Math.cos(a)).toFixed(2) + ',' + (cy + rad * Math.sin(a)).toFixed(2));
    }
    return out.join(' ');
  }

  const unionJack = (w, h) => `
    <svg viewBox="0 0 60 30" width="${w}" height="${h}" preserveAspectRatio="none">
      <clipPath id="uj-c"><rect width="60" height="30"/></clipPath>
      <g clip-path="url(#uj-c)">
        <rect width="60" height="30" fill="#012169"/>
        <path d="M0,0 L60,30 M60,0 L0,30" stroke="#ffffff" stroke-width="6"/>
        <path d="M0,0 L30,15 M60,0 L30,15 M0,30 L30,15 M60,30 L30,15" stroke="#c8102e" stroke-width="2.6"/>
        <path d="M30,0 V30 M0,15 H60" stroke="#ffffff" stroke-width="10"/>
        <path d="M30,0 V30 M0,15 H60" stroke="#c8102e" stroke-width="6"/>
      </g>
    </svg>`;

  let usStars = '';
  for(let row = 0; row < 9; row++){
    const cols = (row % 2 === 0) ? 6 : 5;
    const y = 1.6 + row * 1.45;
    const xStart = (row % 2 === 0) ? 1.6 : 3.0;
    for(let col = 0; col < cols; col++){
      const x = xStart + col * 2.8;
      usStars += `<polygon points="${star(x, y, 0.72, 0.3, 5)}" fill="#ffffff"/>`;
    }
  }

  let usStripes = '';
  for(let i = 0; i < 13; i++){
    if(i % 2 === 0){
      usStripes += `<rect y="${(i * 28 / 13).toFixed(2)}" width="40" height="${(28 / 13).toFixed(2)}" fill="#b22234"/>`;
    }
  }

  const FLAGS = {
    AU: `<rect width="40" height="28" fill="#012169"/>
      ${unionJack(20, 14)}
      <polygon points="${star(10, 21, 3.1, 1.35, 7)}" fill="#ffffff"/>
      <polygon points="${star(30, 5.5, 1.8, 0.8, 7)}" fill="#ffffff"/>
      <polygon points="${star(25.2, 12.2, 1.8, 0.8, 7)}" fill="#ffffff"/>
      <polygon points="${star(34.5, 10.8, 1.8, 0.8, 7)}" fill="#ffffff"/>
      <polygon points="${star(30, 21.5, 1.8, 0.8, 7)}" fill="#ffffff"/>
      <polygon points="${star(32.3, 15.2, 1.15, 0.5, 5)}" fill="#ffffff"/>`,

    NZ: `<rect width="40" height="28" fill="#012169"/>
      ${unionJack(20, 14)}
      <polygon points="${star(30, 6, 2.1, 0.9, 5)}" fill="#c8102e" stroke="#ffffff" stroke-width="0.45"/>
      <polygon points="${star(25.5, 12.2, 2.0, 0.85, 5)}" fill="#c8102e" stroke="#ffffff" stroke-width="0.45"/>
      <polygon points="${star(34.2, 11.2, 1.9, 0.8, 5)}" fill="#c8102e" stroke="#ffffff" stroke-width="0.45"/>
      <polygon points="${star(30, 21.2, 2.2, 0.95, 5)}" fill="#c8102e" stroke="#ffffff" stroke-width="0.45"/>`,

    GB: unionJack(40, 28),

    US: `<rect width="40" height="28" fill="#ffffff"/>
      ${usStripes}
      <rect width="18.5" height="15.08" fill="#3c3b6e"/>
      ${usStars}`,

    CA: `<rect width="40" height="28" fill="#ffffff"/>
      <rect width="10" height="28" fill="#d80621"/>
      <rect x="30" width="10" height="28" fill="#d80621"/>
      <path d="M20,4.5 L21.4,8.8 L23.5,7.8 L22.6,12.2 L25.2,10.8 L24.6,12.8 L27,13.6 L24.2,16.4 L24.8,17.8 L20.6,17.2 L20.6,23.2 L19.4,23.2 L19.4,17.2 L15.2,17.8 L15.8,16.4 L13,13.6 L15.4,12.8 L14.8,10.8 L17.4,12.2 L16.5,7.8 L18.6,8.8 Z" fill="#d80621"/>`,

    IT: `<rect width="13.33" height="28" fill="#009246"/><rect x="13.33" width="13.34" height="28" fill="#ffffff"/><rect x="26.67" width="13.33" height="28" fill="#ce2b37"/>`,
    FR: `<rect width="13.33" height="28" fill="#002395"/><rect x="13.33" width="13.34" height="28" fill="#ffffff"/><rect x="26.67" width="13.33" height="28" fill="#ed2939"/>`,
    IE: `<rect width="13.33" height="28" fill="#169b62"/><rect x="13.33" width="13.34" height="28" fill="#ffffff"/><rect x="26.67" width="13.33" height="28" fill="#ff883e"/>`,
    BE: `<rect width="13.33" height="28" fill="#000000"/><rect x="13.33" width="13.34" height="28" fill="#fae042"/><rect x="26.67" width="13.33" height="28" fill="#ed2939"/>`,
    RO: `<rect width="13.33" height="28" fill="#002b7f"/><rect x="13.33" width="13.34" height="28" fill="#fcd116"/><rect x="26.67" width="13.33" height="28" fill="#ce1126"/>`,
    MX: `<rect width="13.33" height="28" fill="#006847"/><rect x="13.33" width="13.34" height="28" fill="#ffffff"/><rect x="26.67" width="13.33" height="28" fill="#ce1126"/><circle cx="20" cy="14" r="2.6" fill="#7c4d25"/><path d="M17.2,15.5 Q20,18 22.8,15.5" stroke="#006847" stroke-width="1" fill="none"/>`,

    NL: `<rect width="40" height="9.33" fill="#ae1c28"/><rect y="9.33" width="40" height="9.34" fill="#ffffff"/><rect y="18.67" width="40" height="9.33" fill="#21468b"/>`,
    DE: `<rect width="40" height="9.33" fill="#000000"/><rect y="9.33" width="40" height="9.34" fill="#dd0000"/><rect y="18.67" width="40" height="9.33" fill="#ffce00"/>`,
    RU: `<rect width="40" height="9.33" fill="#ffffff"/><rect y="9.33" width="40" height="9.34" fill="#0039a6"/><rect y="18.67" width="40" height="9.33" fill="#d52b1e"/>`,
    AT: `<rect width="40" height="9.33" fill="#ed2939"/><rect y="9.33" width="40" height="9.34" fill="#ffffff"/><rect y="18.67" width="40" height="9.33" fill="#ed2939"/>`,
    HU: `<rect width="40" height="9.33" fill="#ce2939"/><rect y="9.33" width="40" height="9.34" fill="#ffffff"/><rect y="18.67" width="40" height="9.33" fill="#477050"/>`,

    PL: `<rect width="40" height="14" fill="#ffffff"/><rect y="14" width="40" height="14" fill="#dc143c"/>`,
    ID: `<rect width="40" height="14" fill="#ce1126"/><rect y="14" width="40" height="14" fill="#ffffff"/>`,
    UA: `<rect width="40" height="14" fill="#0057b7"/><rect y="14" width="40" height="14" fill="#ffd700"/>`,

    SG: `<rect width="40" height="14" fill="#ef3340"/><rect y="14" width="40" height="14" fill="#ffffff"/>
      <circle cx="9.6" cy="7" r="4.6" fill="#ffffff"/><circle cx="11.3" cy="7" r="4.0" fill="#ef3340"/>
      <polygon points="${star(13.8, 4.4, 1.1, 0.45, 5)}" fill="#ffffff"/>
      <polygon points="${star(16.1, 6.2, 1.1, 0.45, 5)}" fill="#ffffff"/>
      <polygon points="${star(15.2, 9.0, 1.1, 0.45, 5)}" fill="#ffffff"/>
      <polygon points="${star(12.4, 9.0, 1.1, 0.45, 5)}" fill="#ffffff"/>
      <polygon points="${star(11.5, 6.2, 1.1, 0.45, 5)}" fill="#ffffff"/>`,

    ES: `<rect width="40" height="7" fill="#aa151b"/><rect y="7" width="40" height="14" fill="#f1bf00"/><rect y="21" width="40" height="7" fill="#aa151b"/>
      <rect x="9.5" y="10.2" width="4.6" height="7.4" rx="1.5" fill="#aa151b" stroke="#c87d12" stroke-width="0.8"/>
      <rect x="8" y="10.5" width="0.9" height="6.8" fill="#ffffff"/><rect x="14.7" y="10.5" width="0.9" height="6.8" fill="#ffffff"/>`,

    JP: `<rect width="40" height="28" fill="#ffffff"/><circle cx="20" cy="14" r="7.6" fill="#bc002d"/>`,
    CH: `<rect width="40" height="28" fill="#da291c"/><rect x="17" y="6" width="6" height="16" fill="#ffffff"/><rect x="12" y="11" width="16" height="6" fill="#ffffff"/>`,
    SE: `<rect width="40" height="28" fill="#006aa7"/><rect x="11" width="5" height="28" fill="#fecc02"/><rect y="11.5" width="40" height="5" fill="#fecc02"/>`,
    FI: `<rect width="40" height="28" fill="#ffffff"/><rect x="11" width="5.5" height="28" fill="#002f6c"/><rect y="11.2" width="40" height="5.5" fill="#002f6c"/>`,
    DK: `<rect width="40" height="28" fill="#c8102e"/><rect x="11" width="4.5" height="28" fill="#ffffff"/><rect y="11.7" width="40" height="4.5" fill="#ffffff"/>`,
    NO: `<rect width="40" height="28" fill="#ba0c2f"/><rect x="10.5" width="6.5" height="28" fill="#ffffff"/><rect y="10.7" width="40" height="6.5" fill="#ffffff"/><rect x="12" width="3.5" height="28" fill="#00205b"/><rect y="12.2" width="40" height="3.5" fill="#00205b"/>`,

    BR: `<rect width="40" height="28" fill="#009739"/><polygon points="20,3.2 36.2,14 20,24.8 3.8,14" fill="#fedd00"/><circle cx="20" cy="14" r="5.6" fill="#012169"/><path d="M14.5,13 C18,11.5 22,12.5 25.5,15" stroke="#ffffff" stroke-width="1.3" fill="none"/>`,
    IN: `<rect width="40" height="9.33" fill="#ff9933"/><rect y="9.33" width="40" height="9.34" fill="#ffffff"/><rect y="18.67" width="40" height="9.33" fill="#138808"/><circle cx="20" cy="14" r="3.5" fill="none" stroke="#000080" stroke-width="1.1"/><circle cx="20" cy="14" r="1.1" fill="#000080"/>`,
    KR: `<rect width="40" height="28" fill="#ffffff"/><circle cx="20" cy="14" r="6.2" fill="#cd2e3a"/><path d="M13.8,14 A3.1,3.1 0 0,0 20,14 A3.1,3.1 0 0,1 26.2,14 A6.2,6.2 0 0,1 13.8,14 Z" fill="#0047a0"/><g stroke="#000" stroke-width="1.4"><line x1="8" y1="6" x2="11" y2="9"/><line x1="29" y1="6" x2="32" y2="9"/><line x1="8" y1="22" x2="11" y2="19"/><line x1="29" y1="22" x2="32" y2="19"/></g>`,
    HK: `<rect width="40" height="28" fill="#de2910"/><polygon points="${star(20, 14, 6.2, 2.5, 5)}" fill="#ffffff"/>`,
    TW: `<rect width="40" height="28" fill="#fe0000"/><rect width="20" height="14" fill="#000095"/><polygon points="${star(10, 7, 5.2, 2.8, 12)}" fill="#ffffff"/><circle cx="10" cy="7" r="2.6" fill="#ffffff" stroke="#000095" stroke-width="0.6"/>`,
    VN: `<rect width="40" height="28" fill="#da251d"/><polygon points="${star(20, 14, 7.5, 2.9, 5)}" fill="#ffff00"/>`,
    TH: `<rect width="40" height="4.67" fill="#a51931"/><rect y="4.67" width="40" height="4.67" fill="#f4f5f8"/><rect y="9.33" width="40" height="9.34" fill="#2d2a4a"/><rect y="18.67" width="40" height="4.67" fill="#f4f5f8"/><rect y="23.33" width="40" height="4.67" fill="#a51931"/>`,
    TR: `<rect width="40" height="28" fill="#e30a17"/><circle cx="16.5" cy="14" r="6.5" fill="#ffffff"/><circle cx="18.2" cy="14" r="5.2" fill="#e30a17"/><polygon points="${star(25.2, 14, 2.8, 1.1, 5, -18)}" fill="#ffffff"/>`,
    ZA: `<rect width="40" height="14" fill="#e03c31"/><rect y="14" width="40" height="14" fill="#001489"/><path d="M0,0 L18,14 L0,28 M18,14 H40" stroke="#ffffff" stroke-width="7.5" fill="none"/><path d="M0,0 L18,14 L0,28 M18,14 H40" stroke="#007749" stroke-width="4.5" fill="none"/><polygon points="0,3.5 13,14 0,24.5" fill="#000000" stroke="#ffb81c" stroke-width="1.6"/>`,
    AR: `<rect width="40" height="9.33" fill="#74acdf"/><rect y="9.33" width="40" height="9.34" fill="#ffffff"/><rect y="18.67" width="40" height="9.33" fill="#74acdf"/><circle cx="20" cy="14" r="2.8" fill="#f6b40e"/>`
  };
  const inner = FLAGS[code] || `<rect width="40" height="28" fill="#1e3a8a"/><text x="20" y="18.5" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12.5" font-weight="700" fill="#e8eaed">${code}</text>`;
  const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 28">${inner}<rect width="40" height="28" rx="2" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/></svg>`;
  return `url("data:image/svg+xml;base64,${btoa(svgStr)}")`;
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
