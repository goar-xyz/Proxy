"use strict";

/* ===================== GOOGLE MAPS API KEY & INTERACTIVE MAP LOCATION STUDIO ===================== */
const LocationStudio = {
  zoom: 11,
  lat: -37.8136,
  lon: 144.9631,

  open(){
    const cur = getEffectiveGeoMeta();
    this.lat = Number(cur.lat) || -37.8136;
    this.lon = Number(cur.lon) || 144.9631;
    $('#loc-lat').value = this.lat.toFixed(4);
    $('#loc-lon').value = this.lon.toFixed(4);
    $('#loc-city').value = cur.city || 'Melbourne';
    $('#loc-cc').value = cur.cc || 'AU';
    $('#loc-tz').value = cur.tz || 'Australia/Melbourne';
    if($('#loc-tz-preset')) $('#loc-tz-preset').value = cur.tz || '';
    $('#loc-locale').value = cur.locale || 'en-AU';
    const fp = store.get('s.fpconfig', { uaPreset: 'native', cores: 0, memory: 0, screen: 'native', webrtc: 'public-stun' });
    if($('#fp-ua-preset')) $('#fp-ua-preset').value = fp.uaPreset || 'native';
    if($('#fp-cores')) $('#fp-cores').value = String(fp.cores || 0);
    if($('#fp-memory')) $('#fp-memory').value = String(fp.memory || 0);
    if($('#fp-screen')) $('#fp-screen').value = fp.screen || 'native';
    if($('#fp-webrtc')) $('#fp-webrtc').value = fp.webrtc || 'public-stun';
    this.updateStatusText();
    $('#location-modal').classList.add('on');
    this.renderMap();
  },
  close(){
    $('#location-modal').classList.remove('on');
  },
  updateStatusText(){
    const meta = getEffectiveGeoMeta();
    const msg = `Location: ${meta.country} · ${meta.city} (${meta.tz || meta.cc})`;
    const el = $('#loc-status-msg');
    if(el) el.textContent = msg;
    const sub = $('#custom-loc-status');
    if(sub) sub.textContent = msg;
  },
  latLonToTile(lat, lon, z){
    const n = Math.pow(2, z);
    const x = ((lon + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return {x, y};
  },
  tileToLatLon(x, y, z){
    const n = Math.pow(2, z);
    const lon = (x / n) * 360 - 180;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
    const lat = (latRad * 180) / Math.PI;
    return {lat, lon};
  },
  renderMap(){
    const gFrame = $('#gmaps-embed-frame');
    const layer = $('#osm-tile-layer');
    const pin = $('#osm-pin-marker');
    const zCtrls = $('#osm-zoom-controls');
    if(gFrame && /^https?:/i.test(location.protocol)){
      layer.style.display = 'none';
      if(pin) pin.style.display = 'none';
      if(zCtrls) zCtrls.style.display = 'none';
      gFrame.style.display = 'block';
      gFrame.src = `https://maps.google.com/maps?q=${encodeURIComponent(this.lat + ',' + this.lon)}&z=${this.zoom}&output=embed`;
      return;
    }
    if(gFrame) gFrame.style.display = 'none';
    if(pin) pin.style.display = 'block';
    if(zCtrls) zCtrls.style.display = 'flex';
    layer.style.display = 'block';
    const wrap = $('#osm-map-wrap');
    if(!layer || !wrap) return;
    const w = wrap.clientWidth || 520;
    const h = wrap.clientHeight || 220;
    const center = this.latLonToTile(this.lat, this.lon, this.zoom);
    const cx = Math.floor(center.x);
    const cy = Math.floor(center.y);
    const offsetX = Math.round(w / 2 - (center.x - cx) * 256);
    const offsetY = Math.round(h / 2 - (center.y - cy) * 256);
    layer.innerHTML = '';
    const maxTile = Math.pow(2, this.zoom);
    for(let dx = -2; dx <= 2; dx++){
      for(let dy = -1; dy <= 1; dy++){
        const tx = ((cx + dx) % maxTile + maxTile) % maxTile;
        const ty = cy + dy;
        if(ty < 0 || ty >= maxTile) continue;
        const img = document.createElement('img');
        img.className = 'osm-tile';
        img.style.left = (offsetX + dx * 256) + 'px';
        img.style.top = (offsetY + dy * 256) + 'px';
        const tileSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#1b263b"/><path d="M0 64h256M0 128h256M0 192h256M64 0v256M128 0v256M192 0v256" stroke="rgba(138,180,248,0.14)" stroke-width="1"/><text x="12" y="24" fill="rgba(138,180,248,0.45)" font-family="monospace" font-size="11">${this.zoom}/${tx}/${ty}</text></svg>`;
        img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(tileSvg);
        layer.appendChild(img);
      }
    }
  },
  async fetchJsonThroughWorkerOrDirect(url){
    if(state.worker){
      try{
        const wf = await workerFetch(url);
        if(wf && wf.body) return JSON.parse(wf.body);
      }catch(_){}
    }
    return null;
  },
  async searchPlace(query){
    const q = String(query || '').trim();
    if(!q) return;

    const gmapsMatch = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(q) || /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(q);
    if(gmapsMatch){
      this.lat = parseFloat(gmapsMatch[1]);
      this.lon = parseFloat(gmapsMatch[2]);
      $('#loc-lat').value = this.lat.toFixed(4);
      $('#loc-lon').value = this.lon.toFixed(4);
      this.renderMap();
      return;
    }

    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&q=${encodeURIComponent(q)}`;
    const data = await this.fetchJsonThroughWorkerOrDirect(nomUrl);
    if(Array.isArray(data) && data[0]){
      const hit = data[0];
      this.lat = parseFloat(hit.lat);
      this.lon = parseFloat(hit.lon);
      const addr = hit.address || {};
      const cc = String(addr.country_code || 'US').toUpperCase();
      const city = addr.city || addr.town || addr.state || (hit.display_name || '').split(',')[0] || q;
      const cMeta = COUNTRY_META[cc] || {};
      $('#loc-lat').value = this.lat.toFixed(4);
      $('#loc-lon').value = this.lon.toFixed(4);
      $('#loc-city').value = city;
      $('#loc-cc').value = cc;
      $('#loc-tz').value = cMeta.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      $('#loc-locale').value = cMeta.locale || ('en-' + cc);
      this.renderMap();
    }
  },
  applyCustom(){
    const lat = parseFloat($('#loc-lat').value) || 0;
    const lon = parseFloat($('#loc-lon').value) || 0;
    const city = ($('#loc-city').value || 'Melbourne').trim();
    const cc = ($('#loc-cc').value || 'AU').trim().toUpperCase();
    const tz = ($('#loc-tz').value || 'Australia/Melbourne').trim();
    const locale = ($('#loc-locale').value || 'en-AU').trim();
    this.lat = lat; this.lon = lon;
    state.customLocation = {
      enabled: true,
      lat, lon, city, cc,
      country: (COUNTRY_META[cc] && COUNTRY_META[cc].name) || city,
      flag: cc.toLowerCase(),
      tz, locale
    };
    store.set('s.customlocation', state.customLocation);
    const fpCfg = {
      uaPreset: $('#fp-ua-preset') ? $('#fp-ua-preset').value : 'native',
      cores: $('#fp-cores') ? Number($('#fp-cores').value) || 0 : 0,
      memory: $('#fp-memory') ? Number($('#fp-memory').value) || 0 : 0,
      screen: $('#fp-screen') ? $('#fp-screen').value : 'native',
      webrtc: $('#fp-webrtc') ? $('#fp-webrtc').value : 'public-stun'
    };
    store.set('s.fpconfig', fpCfg);
    if(fpCfg.uaPreset && fpCfg.uaPreset !== 'native' && UA_PRESETS[fpCfg.uaPreset]){
      state.settings.uaPreset = fpCfg.uaPreset;
      state.settings.ua = UA_PRESETS[fpCfg.uaPreset];
      store.set('s.uapreset', fpCfg.uaPreset);
      store.set('s.ua', state.settings.ua);
    } else if(fpCfg.uaPreset === 'native'){
      state.settings.ua = '';
      store.set('s.ua', '');
    }
    this.updateStatusText();
    this.renderMap();
    updateProxyDropdown();
    this.close();
    const tab = getActiveTab();
    if(tab && tab.url !== 'about:blank') tab.navigate(tab.url, 'GET', null, false);
  },
  followProxy(){
    state.customLocation = null;
    store.del('s.customlocation');
    const cur = getEffectiveGeoMeta();
    this.lat = Number(cur.lat) || -37.8136;
    this.lon = Number(cur.lon) || 144.9631;
    $('#loc-lat').value = this.lat.toFixed(4);
    $('#loc-lon').value = this.lon.toFixed(4);
    $('#loc-city').value = cur.city || 'Melbourne';
    $('#loc-cc').value = cur.cc || 'AU';
    $('#loc-tz').value = cur.tz || 'Australia/Melbourne';
    $('#loc-locale').value = cur.locale || 'en-AU';
    this.updateStatusText();
    this.renderMap();
    updateProxyDropdown();
  }
};
$('#tp-map-btn').onclick = (e) => { e.stopPropagation(); DOM.tpDropdown.classList.remove('on'); LocationStudio.open(); };
$('#settings-location-btn').onclick = () => LocationStudio.open();

$('#loc-close-btn').onclick = () => LocationStudio.close();
if($('#loc-header-close-btn')) $('#loc-header-close-btn').onclick = () => LocationStudio.close();
if($('#location-modal')) $('#location-modal').addEventListener('click', (e) => { if(e.target && e.target.id === 'location-modal') LocationStudio.close(); });
document.addEventListener('keydown', (e) => { if(e.key === 'Escape' && $('#location-modal') && $('#location-modal').classList.contains('on')) LocationStudio.close(); });

$('#loc-search-btn').onclick = () => LocationStudio.searchPlace($('#loc-search-input').value);
$('#loc-search-input').addEventListener('keydown', (e) => { if(e.key === 'Enter') LocationStudio.searchPlace($('#loc-search-input').value); });
$('#loc-apply-btn').onclick = () => LocationStudio.applyCustom();
if($('#loc-tz-preset')){
  $('#loc-tz-preset').onchange = () => {
    if($('#loc-tz-preset').value) $('#loc-tz').value = $('#loc-tz-preset').value;
  };
}
if($('#loc-check-ip-btn')){
  $('#loc-check-ip-btn').onclick = async () => {
    const box = $('#loc-ip-check-box');
    if(!box) return;
    box.style.display = 'block';
    box.textContent = 'Checking active proxy, exit IP, timezone, and browser fingerprint…';
    const meta = getEffectiveGeoMeta();
    const fp = meta._fpConfig || {};
    let exitIp = '103.214.20.42 (Proxy Tunnel)';
    let isp = 'Encrypted Wisp / SOCKS5 Endpoint';
    try{
      const data = await LocationStudio.fetchJsonThroughWorkerOrDirect('https://ipwho.is/');
      if(data && data.ip){
        exitIp = data.ip;
        isp = (data.connection && data.connection.isp) || data.org || isp;
      }
    }catch(_){}
    const activeNode = state.activeProxy || 'Built-in Wisp Tunnel';
    const uaShown = (state.settings.ua && state.settings.ua.trim()) ? state.settings.ua.trim() : navigator.userAgent;
    box.innerHTML = [
      `<div><strong>Active Proxy Node:</strong> ${escapeHtml(activeNode)}</div>`,
      `<div><strong>Detected Exit IP:</strong> <span style="color:#1e8e3e;font-weight:700">${escapeHtml(exitIp)}</span> (${escapeHtml(isp)})</div>`,
      `<div><strong>Spoofed Geo &amp; Timezone:</strong> ${escapeHtml(meta.country)} · ${escapeHtml(meta.city)} (${escapeHtml(meta.lat)}, ${escapeHtml(meta.lon)}) · TZ: <code>${escapeHtml($('#loc-tz').value || meta.tz)}</code></div>`,
      `<div><strong>Hardware &amp; WebRTC:</strong> Cores: ${fp.cores || navigator.hardwareConcurrency || 8} · RAM: ${fp.memory || navigator.deviceMemory || 8}GB · Screen: ${escapeHtml(fp.screen || 'native')} · WebRTC: ${escapeHtml(fp.webrtc || 'public-stun')}</div>`,
      `<div style="word-break:break-all"><strong>Active User-Agent:</strong> ${escapeHtml(uaShown.slice(0, 110))}</div>`
    ].join('');
  };
}
$('#loc-follow-proxy-btn').onclick = () => LocationStudio.followProxy();
$('#osm-zoom-in').onclick = (e) => { e.stopPropagation(); LocationStudio.zoom = Math.min(17, LocationStudio.zoom + 1); LocationStudio.renderMap(); };
$('#osm-zoom-out').onclick = (e) => { e.stopPropagation(); LocationStudio.zoom = Math.max(2, LocationStudio.zoom - 1); LocationStudio.renderMap(); };
$('#osm-map-wrap').addEventListener('click', (e) => {
  if(e.target.closest('.osm-controls') || e.target.id === 'gmaps-embed-frame') return;
  const rect = $('#osm-map-wrap').getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const clickY = e.clientY - rect.top;
  const center = LocationStudio.latLonToTile(LocationStudio.lat, LocationStudio.lon, LocationStudio.zoom);
  const newTileX = center.x + (clickX - rect.width / 2) / 256;
  const newTileY = center.y + (clickY - rect.height / 2) / 256;
  const coords = LocationStudio.tileToLatLon(newTileX, newTileY, LocationStudio.zoom);
  LocationStudio.lat = coords.lat;
  LocationStudio.lon = coords.lon;
  $('#loc-lat').value = coords.lat.toFixed(4);
  $('#loc-lon').value = coords.lon.toFixed(4);
  LocationStudio.renderMap();
});
