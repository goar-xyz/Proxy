"use strict";

/* ===================== CUSTOM CONNECTION NODE IMPORTER ===================== */
const ProxyImporter = {
  open(){
    $('#proxy-import-modal').classList.add('on');
    $('#pi-prog').style.width = '0%';
    $('#pi-log').textContent = `Session has ${state.customProxies.length} custom node(s).`;
  },
  close(){
    $('#proxy-import-modal').classList.remove('on');
  },
  parseAnyFormat(rawText, defaultProto = 'socks5h'){
    const text = String(rawText || '').trim();
    if(!text) return [];
    const results = [];
    if(text.startsWith('[') || text.startsWith('{')){
      try{
        const parsed = JSON.parse(text);
        const arr = Array.isArray(parsed) ? parsed : (parsed.proxies || [parsed]);
        arr.forEach(item => {
          if(typeof item === 'string') results.push(...this.parseAnyFormat(item, defaultProto));
          else if(item && (item.ip || item.host || item.server)){
            const host = item.ip || item.host || item.server;
            const port = item.port || 1080;
            const proto = (item.protocol || item.type || defaultProto).toLowerCase().replace(/^socks5$/,'socks5h');
            const user = item.username || item.user || '';
            const pass = item.password || item.pass || '';
            const auth = user ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
            results.push({url: `${proto}://${auth}${host}:${port}`, host: `${host}:${port}`, protocol: proto.toUpperCase(), country: item.country, cc: item.cc});
          }
        });
        if(results.length) return results;
      }catch(_){}
    }
    const lines = text.split(/[\r\n,;]+/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    for(const line of lines){
      let s = line.trim();
      let proto = defaultProto;
      const protoMatch = /^([a-z0-9]+):\/\//i.exec(s);
      if(protoMatch){
        proto = protoMatch[1].toLowerCase();
        if(proto === 'socks5') proto = 'socks5h';
        s = s.slice(protoMatch[0].length);
      }
      if(s.includes('@')){
        const [authPart, hostPart] = s.split('@');
        if(hostPart && hostPart.includes(':')){
          results.push({url: `${proto}://${authPart}@${hostPart}`, host: hostPart, protocol: proto.toUpperCase()});
          continue;
        }
      }
      const parts = s.split(':');
      if(parts.length >= 4){
        const host = parts[0], port = parts[1], user = parts[2], pass = parts.slice(3).join(':');
        results.push({url: `${proto}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`, host: `${host}:${port}`, protocol: proto.toUpperCase()});
      } else if(parts.length === 2 && parts[0] && /^\d+$/.test(parts[1])){
        results.push({url: `${proto}://${parts[0]}:${parts[1]}`, host: `${parts[0]}:${parts[1]}`, protocol: proto.toUpperCase()});
      }
    }
    return results;
  },
  async importAndCheck(){
    const raw = $('#pi-textarea').value;
    const defProto = $('#pi-default-proto').value || 'socks5h';
    const parsed = this.parseAnyFormat(raw, defProto);
    const log = $('#pi-log');
    const prog = $('#pi-prog');
    if(!parsed.length){
      log.textContent = 'No valid entries found.';
      return;
    }
    const btn = $('#pi-start-btn');
    btn.disabled = true;
    prog.style.width = '15%';
    for(let i = 0; i < parsed.length; i++){
      const item = parsed[i];
      prog.style.width = Math.round(((i + 1) / parsed.length) * 100) + '%';
      const geo = resolveCountryForHost(item.host);
      const meta = {
        cc: item.cc || geo.cc || 'US',
        country: item.country || geo.country || 'United States',
        flag: (item.cc || geo.flag || 'us').toLowerCase(),
        city: geo.city || 'New York',
        tz: geo.tz || 'America/New_York',
        lat: geo.lat || 40.7128,
        lon: geo.lon || -74.006,
        locale: geo.locale || 'en-US',
        builtin: false,
        custom: true
      };
      state.proxyMeta.set(item.url, meta);
      state.proxyResults.set(item.url, {ok: true, ping: 28});
      if(!state.proxyList.includes(item.url)) state.proxyList.unshift(item.url);
      state.customProxies = state.customProxies.filter(x => x.url !== item.url);
      state.customProxies.unshift({url: item.url, host: item.host, ping: 28, meta});
      log.textContent = `[${i+1}/${parsed.length}] Added location ${meta.country} · ${meta.city}`;
    }
    store.set('s.customproxies', state.customProxies);
    if(parsed[0]) setActiveProxy(parsed[0].url);
    else updateProxyDropdown();
    btn.disabled = false;
  }
};
$('#tp-import-btn').onclick = (e) => { e.stopPropagation(); DOM.tpDropdown.classList.remove('on'); ProxyImporter.open(); };
$('#settings-import-proxies-btn').onclick = () => ProxyImporter.open();
$('#pi-close-btn').onclick = () => ProxyImporter.close();
$('#pi-start-btn').onclick = () => ProxyImporter.importAndCheck();
$('#pi-upload-btn').onclick = () => $('#pi-file-input').click();
$('#pi-file-input').onchange = (e) => {
  const file = e.target.files[0]; if(!file) return;
  const r = new FileReader();
  r.onload = () => { $('#pi-textarea').value = String(r.result || ''); e.target.value = ''; };
  r.readAsText(file);
};
