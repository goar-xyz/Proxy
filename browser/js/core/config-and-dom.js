"use strict";

// 0. Host-Level SafeURL & Storage Migration (Prevents any Invalid URL / Invalid base URL in host & purges stale poisoned state)
(function(){
  const _NativeURL = window.URL;
  function HostSafeURL(url, base){
    let uStr = String(url == null ? '' : url).trim().replace(/&amp;/gi, '&');
    let hasBase = arguments.length >= 2 && base !== undefined && base !== null && String(base).trim() !== '';
    let bStr = hasBase ? String(base).trim() : undefined;
    const fallbackOrigin = 'https://www.google.com/';
    if(hasBase){
      try{
        const tb = new _NativeURL(bStr);
        if(!/^https?:/i.test(tb.protocol) || /usercontent\.goog/i.test(tb.hostname)) bStr = fallbackOrigin;
      }catch(_){
        bStr = fallbackOrigin;
      }
    }
    if(!uStr || uStr === 'null' || /^about:(?:srcdoc|blank)$/i.test(uStr)){
      uStr = bStr || fallbackOrigin;
    } else if(uStr.startsWith('//') && !bStr){
      uStr = 'https:' + uStr;
    } else if(!hasBase && /^(\/|\.{1,2}\/|\?|#)/.test(uStr)){
      bStr = fallbackOrigin;
    }
    try{
      return bStr !== undefined ? new _NativeURL(uStr, bStr) : new _NativeURL(uStr);
    }catch(_){
      try{ return new _NativeURL(uStr, bStr || fallbackOrigin); }
      catch(_2){ return new _NativeURL(fallbackOrigin); }
    }
  }
  try{
    Object.setPrototypeOf(HostSafeURL, _NativeURL);
    HostSafeURL.prototype = _NativeURL.prototype;
    HostSafeURL.createObjectURL = _NativeURL.createObjectURL.bind(_NativeURL);
    HostSafeURL.revokeObjectURL = _NativeURL.revokeObjectURL.bind(_NativeURL);
    if(_NativeURL.canParse) HostSafeURL.canParse = function(u, b){ try{ new HostSafeURL(u, b); return true; }catch(_){ return false; } };
    if(_NativeURL.parse) HostSafeURL.parse = function(u, b){ try{ return new HostSafeURL(u, b); }catch(_){ return null; } };
    window.URL = HostSafeURL;
  }catch(_){}

  // Ensure window.localStorage never throws SecurityError in opaque/sandboxed origins
  try{
    const _testLs = window.localStorage;
    _testLs.getItem("__pb_probe");
  }catch(_){
    const _mem = new Map();
    const _safeLs = {
      getItem: k => _mem.has(String(k)) ? _mem.get(String(k)) : null,
      setItem: (k, v) => _mem.set(String(k), String(v)),
      removeItem: k => _mem.delete(String(k)),
      clear: () => _mem.clear(),
      key: i => Array.from(_mem.keys())[i] || null,
      get length(){ return _mem.size; }
    };
    try{ Object.defineProperty(window, "localStorage", {get: () => _safeLs, configurable: true}); }catch(_2){}
  }

  // Clean schema migration v17: purge poisoned localStorage & old IndexedDB SQLite dump
  try{
    if(localStorage.getItem('__pb_schema_v27') !== '1'){
      ['s.native','s.search','proxies.cache','proxies.at','proxies.meta','proxies.results','tabs','tabsActiveIdx'].forEach(k => localStorage.removeItem(k));
      localStorage.removeItem('s.activeproxy');
      try{
        const cp = JSON.parse(localStorage.getItem('s.customproxies') || '[]');
        if(Array.isArray(cp)) localStorage.setItem('s.customproxies', JSON.stringify(cp.filter(x => x && x.url && !String(x.url).includes('ipvanish') && !String(x.url).startsWith('loc:'))));
      }catch(_){}
      localStorage.removeItem('s.eruda');
      localStorage.setItem('__pb_schema_v27', '1');
      try{ indexedDB.deleteDatabase('__proxy_browser_wasm_db'); }catch(_){}
    }
  }catch(_){}
})();

const GEO_LOCATION_PROFILES = [
  { cc: "AU", country: "Australia", flag: "au", city: "Melbourne", tz: "Australia/Melbourne", lat: -37.8136, lon: 144.9631, locale: "en-AU" },
  { cc: "CA", country: "Canada", flag: "ca", city: "Toronto", tz: "America/Toronto", lat: 43.6532, lon: -79.3832, locale: "en-CA" },
  { cc: "IT", country: "Italy", flag: "it", city: "Milan", tz: "Europe/Rome", lat: 45.4642, lon: 9.1900, locale: "it-IT" },
  { cc: "NL", country: "Netherlands", flag: "nl", city: "Amsterdam", tz: "Europe/Amsterdam", lat: 52.3676, lon: 4.9041, locale: "nl-NL" },
  { cc: "PL", country: "Poland", flag: "pl", city: "Warsaw", tz: "Europe/Warsaw", lat: 52.2297, lon: 21.0122, locale: "pl-PL" },
  { cc: "SG", country: "Singapore", flag: "sg", city: "Singapore", tz: "Asia/Singapore", lat: 1.3521, lon: 103.8198, locale: "en-SG" },
  { cc: "ES", country: "Spain", flag: "es", city: "Madrid", tz: "Europe/Madrid", lat: 40.4168, lon: -3.7038, locale: "es-ES" },
  { cc: "GB", country: "United Kingdom", flag: "gb", city: "London", tz: "Europe/London", lat: 51.5074, lon: -0.1278, locale: "en-GB" },
  { cc: "US", country: "United States", flag: "us", city: "Ashburn (IAD)", tz: "America/New_York", lat: 39.0438, lon: -77.4874, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Atlanta", tz: "America/New_York", lat: 33.7490, lon: -84.3880, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Chicago", tz: "America/Chicago", lat: 41.8781, lon: -87.6298, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Dallas", tz: "America/Chicago", lat: 32.7767, lon: -96.7970, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Miami", tz: "America/New_York", lat: 25.7617, lon: -80.1918, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Phoenix", tz: "America/Phoenix", lat: 33.4484, lon: -112.0740, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Cincinnati", tz: "America/New_York", lat: 39.1031, lon: -84.5120, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "Los Angeles", tz: "America/Los_Angeles", lat: 34.0522, lon: -118.2437, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "New York", tz: "America/New_York", lat: 40.7128, lon: -74.0060, locale: "en-US" },
  { cc: "US", country: "United States", flag: "us", city: "San Jose", tz: "America/Los_Angeles", lat: 37.3382, lon: -121.8863, locale: "en-US" }
].map(n => ({
  ...n,
  url: `loc:${n.cc}:${n.city.replace(/\s+/g,'_')}`,
  socks5Url: `loc:${n.cc}:${n.city.replace(/\s+/g,'_')}`,
  protocol: "LOCATION",
  builtin: true
}));

const ENGINE = {
  wispUrls: ["d3NzOi8vd2lzcC5tZXJjdXJ5d29yay5zaG9wLw==", "d3NzOi8vd2lzcC5tZXJjdXJ5d29yay5zaG9wL3dpc3Av", "d3NzOi8vd2lzcC5rdG9nLmV1Lw==", "d3NzOi8vYW51cmEucHJvLw==", "d3NzOi8vd2lzcC5yaHcub25lLw=="].map(s => atob(s)),
  wispProbes: [
    "http://example.com/",
    "http://httpbin.org/ip"
  ],
  wispRetryDelay: 400,
  libcurlCdn: "https://cdn.jsdelivr.net/npm/libcurl.js@0.7.4/libcurl_full.js",
  libcurlFallbacks: ["https://cdn.jsdelivr.net/npm/libcurl.js@0.7.4/libcurl_full.js", "https://unpkg.com/libcurl.js@0.7.4/libcurl_full.js", "https://cdn.jsdelivr.net/npm/libcurl.js@latest/libcurl_full.js"],
  libcurlMjs: "https://cdn.jsdelivr.net/npm/libcurl.js@0.7/libcurl_full.mjs",
  epoxyMjs: "https://cdn.jsdelivr.net/npm/@mercuryworkshop/epoxy-transport@2.1.27/dist/index.mjs",
  proxyListUrl: atob('aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL2dvYXIteHl6L1Byb3h5L21haW4vZGF0YS9saXZlL2xpdmUuanNvbg=='),
  proxyTestUrl: "http://example.com/",
  proxyTestTimeout: 4000,
  proxyBatchSize: 6,
  socks5Nodes: GEO_LOCATION_PROFILES
};
window.flaw_PWA = {
  wispUrl: ENGINE.wispUrls,
  libcurlCdn: ENGINE.libcurlCdn,
  libcurlMjs: ENGINE.libcurlMjs
};

const UA_PRESETS = {
  "native":"",
  "mac-safari":"Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  "ios-safari":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "chrome-android":"Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "chrome-samsung":"Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "firefox-android":"Mozilla/5.0 (Android 15; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0",
  "samsung-internet":"Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36",
  "brave-android":"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "opera-android":"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 OPR/85.0.0.0",
  "safari-ios":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "chrome-ios":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  "safari-ipad":"Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "firefox-ios":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15",
  "chrome-desktop":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "edge-desktop":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  "firefox-desktop":"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
  "brave-desktop":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "opera-gx":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0",
  "safari-desktop":"Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  "chrome-mac":"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "firefox-mac":"Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:132.0) Gecko/20100101 Firefox/132.0",
  "arc-mac":"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "chrome-linux":"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "firefox-linux":"Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
  "chromeos":"Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "ps5":"Mozilla/5.0 (PlayStation; PlayStation 5/10.20) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  "switch":"Mozilla/5.0 (Nintendo Switch; WifiWebAuthApplet) AppleWebKit/609.4 (KHTML, like Gecko) NF/6.0.2.21.3 NintendoBrowser/5.1.0.22474",
  "smarttv-webos":"Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.211 Safari/537.36 WebAppManager",
  "googlebot":"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "googlebot-mobile":"Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "bingbot":"Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"
};

const AD_DOMAINS = new Set([
  "doubleclick.net","googlesyndication.com","googleadservices.com","google-analytics.com",
  "googletagmanager.com","googletagservices.com","adservice.google.com","pagead2.googlesyndication.com",
  "amazon-adsystem.com","scorecardresearch.com","quantserve.com","outbrain.com","taboola.com",
  "criteo.com","criteo.net","pubmatic.com","rubiconproject.com","openx.net","appnexus.com",
  "adsrvr.org","moatads.com","adnxs.com","bidswitch.net","casalemedia.com","smartadserver.com",
  "sharethrough.com","teads.tv","spotxchange.com","yieldmo.com","adsafeprotected.com",
  "serving-sys.com","adform.net","adroll.com","mathtag.com","sitescout.com","turn.com","tapad.com",
  "hotjar.com","fullstory.com","mixpanel.com","segment.io","amplitude.io","heap.io","kissmetrics.com",
  "crazyegg.com","clicktale.net","inspectlet.com","newrelic.com","nr-data.net","bugsnag.com",
  "connect.facebook.net","platform.twitter.com","platform.linkedin.com","static.ads-twitter.com",
  "analytics.twitter.com","bat.bing.com","clarity.ms","facebook.net","fbcdn.net"
]);

const COUNTRY_META = {
  US:{name:"United States",flag:"us",city:"New York",tz:"America/New_York",lat:40.7128,lon:-74.0060,locale:"en-US"},
  GB:{name:"United Kingdom",flag:"gb",city:"London",tz:"Europe/London",lat:51.5074,lon:-0.1278,locale:"en-GB"},
  DE:{name:"Germany",flag:"de",city:"Frankfurt",tz:"Europe/Berlin",lat:50.1109,lon:8.6821,locale:"de-DE"},
  NL:{name:"Netherlands",flag:"nl",city:"Amsterdam",tz:"Europe/Amsterdam",lat:52.3676,lon:4.9041,locale:"nl-NL"},
  FR:{name:"France",flag:"fr",city:"Paris",tz:"Europe/Paris",lat:48.8566,lon:2.3522,locale:"fr-FR"},
  CA:{name:"Canada",flag:"ca",city:"Toronto",tz:"America/Toronto",lat:43.6532,lon:-79.3832,locale:"en-CA"},
  JP:{name:"Japan",flag:"jp",city:"Tokyo",tz:"Asia/Tokyo",lat:35.6762,lon:139.6503,locale:"ja-JP"},
  SG:{name:"Singapore",flag:"sg",city:"Singapore",tz:"Asia/Singapore",lat:1.3521,lon:103.8198,locale:"en-SG"},
  AU:{name:"Australia",flag:"au",city:"Melbourne",tz:"Australia/Melbourne",lat:-37.8136,lon:144.9631,locale:"en-AU"},
  CH:{name:"Switzerland",flag:"ch",city:"Zurich",tz:"Europe/Zurich",lat:47.3769,lon:8.5417,locale:"de-CH"},
  SE:{name:"Sweden",flag:"se",city:"Stockholm",tz:"Europe/Stockholm",lat:59.3293,lon:18.0686,locale:"sv-SE"},
  FI:{name:"Finland",flag:"fi",city:"Helsinki",tz:"Europe/Helsinki",lat:60.1699,lon:24.9384,locale:"fi-FI"},
  NO:{name:"Norway",flag:"no",city:"Oslo",tz:"Europe/Oslo",lat:59.9139,lon:10.7522,locale:"nb-NO"},
  PL:{name:"Poland",flag:"pl",city:"Warsaw",tz:"Europe/Warsaw",lat:52.2297,lon:21.0122,locale:"pl-PL"},
  BR:{name:"Brazil",flag:"br",city:"São Paulo",tz:"America/Sao_Paulo",lat:-23.5505,lon:-46.6333,locale:"pt-BR"},
  IN:{name:"India",flag:"in",city:"Mumbai",tz:"Asia/Kolkata",lat:19.0760,lon:72.8777,locale:"hi-IN"},
  KR:{name:"South Korea",flag:"kr",city:"Seoul",tz:"Asia/Seoul",lat:37.5665,lon:126.9780,locale:"ko-KR"},
  HK:{name:"Hong Kong",flag:"hk",city:"Hong Kong",tz:"Asia/Hong_Kong",lat:22.3193,lon:114.1694,locale:"zh-HK"},
  TW:{name:"Taiwan",flag:"tw",city:"Taipei",tz:"Asia/Taipei",lat:25.0330,lon:121.5654,locale:"zh-TW"},
  IT:{name:"Italy",flag:"it",city:"Milan",tz:"Europe/Rome",lat:45.4642,lon:9.1900,locale:"it-IT"},
  ES:{name:"Spain",flag:"es",city:"Madrid",tz:"Europe/Madrid",lat:40.4168,lon:-3.7038,locale:"es-ES"},
  RU:{name:"Russia",flag:"ru",city:"Moscow",tz:"Europe/Moscow",lat:55.7558,lon:37.6173,locale:"ru-RU"},
  ID:{name:"Indonesia",flag:"id",city:"Jakarta",tz:"Asia/Jakarta",lat:-6.2088,lon:106.8456,locale:"id-ID"},
  VN:{name:"Vietnam",flag:"vn",city:"Hanoi",tz:"Asia/Bangkok",lat:21.0285,lon:105.8542,locale:"vi-VN"},
  TH:{name:"Thailand",flag:"th",city:"Bangkok",tz:"Asia/Bangkok",lat:13.7563,lon:100.5018,locale:"th-TH"},
  TR:{name:"Turkey",flag:"tr",city:"Istanbul",tz:"Europe/Istanbul",lat:41.0082,lon:28.9784,locale:"tr-TR"},
  MX:{name:"Mexico",flag:"mx",city:"Mexico City",tz:"America/Mexico_City",lat:19.4326,lon:-99.1332,locale:"es-MX"},
  ZA:{name:"South Africa",flag:"za",city:"Johannesburg",tz:"Africa/Johannesburg",lat:-26.2041,lon:28.0473,locale:"en-ZA"},
  AR:{name:"Argentina",flag:"ar",city:"Buenos Aires",tz:"America/Argentina/Buenos_Aires",lat:-34.6037,lon:-58.3816,locale:"es-AR"},
  UA:{name:"Ukraine",flag:"ua",city:"Kyiv",tz:"Europe/Kyiv",lat:50.4501,lon:30.5234,locale:"uk-UA"}
};

const $ = (s,r=document)=>r.querySelector(s);
const $$ = (s,r=document)=>Array.from(r.querySelectorAll(s));
const _storeMem = new Map();
const store = window.store = {
  get(k,def=null){try{if(_storeMem.has(k))return _storeMem.get(k);const v=localStorage.getItem(k);return v===null?def:JSON.parse(v);}catch(e){return _storeMem.has(k)?_storeMem.get(k):def;}},
  set(k,v){_storeMem.set(k,v);try{localStorage.setItem(k,JSON.stringify(v));}catch(e){};if(WasmDB.ready)WasmDB.setKV(k,v);},
  del(k){_storeMem.delete(k);try{localStorage.removeItem(k);}catch(e){};if(WasmDB.ready)WasmDB.delKV(k);}
};

function escapeHtml(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function escapeAttr(s){return escapeHtml(s);}
function formatBytes(b){
  b=Number(b)||0;
  if(b<1024)return b+' B';
  if(b<1048576)return (b/1024).toFixed(1)+' KB';
  return (b/1048576).toFixed(2)+' MB';
}
function downloadFile(name,content,type){
  const blob=content instanceof Blob?content:new Blob([content],{type:type||'application/octet-stream'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=name;a.style.display='none';
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function svg(name){return `<svg><use href="#i-${name}"/></svg>`;}

const DOM = {
  tabstripList:$('#tabstrip-list'),tabstripNew:$('#tabstrip-new'),incogPill:$('#incog-pill'),
  topBack:$('#top-back'),topFwd:$('#top-fwd'),reloadBtn:$('#reload-btn'),topHome:$('#top-home'),
  urlbar:$('#urlbar-wrap'),secIcon:$('#sec-icon'),url:$('#url'),
  readerBtn:$('#reader-btn'),bookmarkStarBtn:$('#bookmark-star-btn'),
  omniboxSuggest:$('#omnibox-suggest'),
  tpWrap:$('#toolbar-proxy-wrap'),tpBtn:$('#toolbar-proxy-btn'),tpDot:$('#tp-dot'),
  tpFlag:$('#tp-flag'),tpLabel:$('#tp-label'),tpDropdown:$('#toolbar-proxy-dropdown'),
  tpHeadStatus:$('#tp-head-status'),tpRetestBtn:$('#tp-retest-btn'),tpList:$('#toolbar-proxy-list'),
  mediaBtn:$('#media-btn'),mediaBadge:$('#media-badge'),
  downloadsBtn:$('#downloads-btn'),dlBadge:$('#dl-badge'),
  progress:$('#progress'),tabCountBtn:$('#tab-count-btn'),menuBtn:$('#menu-btn'),
  bookmarksBar:$('#bookmarks-bar'),
  home:$('#home'),homeInput:$('#home-input'),shortcuts:$('#shortcuts'),
  viewport:$('#viewport'),bottombar:$('#bottombar'),
  navBack:$('#nav-back'),navFwd:$('#nav-fwd'),navHome:$('#nav-home'),
  navTabs:$('#nav-tabs'),navTabsBadge:$('#nav-tabs-badge'),navMenu:$('#nav-menu'),
  tabSwitcher:$('#tab-switcher'),tabGrid:$('#tab-grid'),tabSwitcherTitle:$('#tab-switcher-title'),
  tabSwitcherNewTab:$('#tab-switcher-newtab'),tabSwitcherClose:$('#tab-switcher-close'),
  menuSheet:$('#menu-sheet'),menuContent:$('#menu-content'),
  settingsPage:$('#settings-page'),historyPage:$('#history-page'),
  bookmarksPage:$('#bookmarks-page'),cookiesPage:$('#cookies-page'),downloadsPage:$('#downloads-page'),
  historyList:$('#history-list'),bookmarksList:$('#bookmarks-list'),
  cookiesList:$('#cookies-list'),downloadsList:$('#downloads-list'),
  findbar:$('#findbar'),findInput:$('#find-input'),findInfo:$('#find-info'),
  findPrev:$('#find-prev'),findNext:$('#find-next'),findClose:$('#find-close'),
  overlay:$('#overlay'),overlayTitle:$('#overlay-title'),overlayMsg:$('#overlay-msg'),
  overlayOk:$('#overlay-ok'),overlayRetry:$('#overlay-retry'),
  dialogOverlay:$('#dialog-overlay'),dialogTitle:$('#dialog-title'),dialogMsg:$('#dialog-msg'),
  dialogInputs:$('#dialog-inputs'),dialogCancel:$('#dialog-cancel'),dialogOk:$('#dialog-ok'),
  web2zipModal:$('#web2zip-modal'),web2zipUrlInput:$('#web2zip-url-input'),
  web2zipProg:$('#web2zip-prog'),web2zipLog:$('#web2zip-log'),
  mediaModal:$('#media-modal'),cinemaContainer:$('#cinema-container'),cinemaVideo:$('#cinema-video'),
  mediaUrlInput:$('#media-url-input'),detectedMediaList:$('#detected-media-list'),detectedMediaCount:$('#detected-media-count')
};

/* ===================== IN-PAGE MODAL DIALOG ===================== */
function showDialog({title='Input',message='',fields=[],confirmText='Confirm',cancelText='Cancel'}){
  return new Promise(resolve=>{
    DOM.dialogTitle.textContent=title;
    DOM.dialogMsg.textContent=message||'';
    DOM.dialogMsg.style.display=message?'block':'none';
    DOM.dialogInputs.innerHTML='';
    const inputs=[];
    fields.forEach(f=>{
      const inp=document.createElement('input');
      inp.type='text';
      inp.placeholder=f.placeholder||'';
      inp.value=f.value||'';
      inp.setAttribute('data-secure-kb',f.kb||'text');
      DOM.dialogInputs.appendChild(inp);
      inputs.push(inp);
    });
    DOM.dialogInputs.style.display=fields.length?'flex':'none';
    DOM.dialogOk.textContent=confirmText;
    DOM.dialogCancel.textContent=cancelText;
    DOM.dialogOverlay.classList.add('on');
    if(inputs[0])setTimeout(()=>inputs[0].focus(),40);

    function cleanup(val){
      DOM.dialogOverlay.classList.remove('on');
      DOM.dialogOk.onclick=null;
      DOM.dialogCancel.onclick=null;
      resolve(val);
    }
    DOM.dialogCancel.onclick=()=>cleanup(null);
    DOM.dialogOk.onclick=()=>{
      if(!fields.length)return cleanup(true);
      cleanup(inputs.map(i=>i.value.trim()));
    };
  });
}
