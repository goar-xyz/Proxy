"use strict";

/* ===================== UI HELPERS ===================== */
function openTabSwitcher(){DOM.tabSwitcher.classList.add('on');renderTabSwitcher();}
function closeTabSwitcher(){DOM.tabSwitcher.classList.remove('on');}
function renderTabSwitcher(){
  if(!DOM.tabSwitcher.classList.contains('on'))return;
  DOM.tabSwitcherTitle.textContent=`${state.tabs.size} tab${state.tabs.size===1?'':'s'}`;
  DOM.tabGrid.innerHTML='';
  state.tabs.forEach(tab=>{
    const card=document.createElement('div');
    card.className='tab-card'+(tab.id===state.activeTabId?' active':'');
    const domain=(()=>{try{return tab.url==='about:blank'?'New tab':new URL(tab.url).hostname;}catch(e){return tab.url||'';}})();
    card.innerHTML=`<button class="tab-card-close">${svg('close')}</button><div class="tab-card-preview">${escapeHtml(tab.title||'New Tab')}</div><div class="tab-card-bottom"><div class="tab-card-title">${escapeHtml(tab.title||'New Tab')}</div><div class="tab-card-url">${escapeHtml(domain)}</div></div>`;
    card.addEventListener('click',(e)=>{
      if(e.target.closest('.tab-card-close')){e.stopPropagation();closeTab(tab.id);}
      else{activateTab(tab.id);closeTabSwitcher();}
    });
    DOM.tabGrid.appendChild(card);
  });
}

function syncMenuControls(){
  if($('#incog-check'))$('#incog-check').textContent=state.incognito?'ON':'';
  if($('#desktop-check'))$('#desktop-check').textContent=state.settings.desktop?'ON':'';
  const mqBack=document.getElementById('mq-back');
  const mqFwd=document.getElementById('mq-fwd');
  const topBack=document.getElementById('top-back');
  const topFwd=document.getElementById('top-fwd');
  if(mqBack && topBack) mqBack.disabled = topBack.disabled;
  if(mqFwd && topFwd) mqFwd.disabled = topFwd.disabled;
  const menuUa = document.getElementById('menu-ua-select');
  const setUa = document.getElementById('set-ua-preset');
  if(menuUa && setUa){
    if(!menuUa.options.length) menuUa.innerHTML = setUa.innerHTML;
    menuUa.value = setUa.value || 'native';
  }
  if(window.PB && PB.Profiles) PB.Profiles.renderUI();
  if(typeof getEffectiveGeoMeta === 'function' && typeof getFlagCssUrl === 'function'){
    const meta = getEffectiveGeoMeta();
    const mf = document.getElementById('menu-loc-flag');
    const ml = document.getElementById('menu-loc-label');
    if(mf) mf.style.backgroundImage = getFlagCssUrl(meta.cc || meta.flag);
    if(ml) ml.textContent = meta.country || meta.cc || 'Auto';
  }
}
function openMenu(){
  DOM.menuSheet.classList.add('on');
  syncMenuControls();
}
function closeMenu(){DOM.menuSheet.classList.remove('on');}
async function handleMenuAction(action){
  closeMenu();
  const tab=getActiveTab();
  switch(action){
    case 'new-tab':newTab();break;
    case 'incognito':
      state.incognito=!state.incognito;
      applyTheme();
      break;
    case 'location-picker':{
      const dd=document.getElementById('toolbar-proxy-dropdown');
      if(dd){dd.classList.add('on');if(typeof updateProxyDropdown==='function')updateProxyDropdown();const s=document.getElementById('tp-country-search');if(s)setTimeout(()=>s.focus(),40);}
      break;
    }
    case 'location-map':LocationStudio.open();break;
    case 'web2zip':openWeb2ZipModal(true);break;
    case 'save-html':
      openWeb2ZipModal(false);
      $('#web2zip-singlehtml').click();
      break;
    case 'media-hub':openMediaModal();break;
    case 'downloads':openDownloads();break;
    case 'history':openHistory();break;
    case 'delete-data':{
      const clr=document.getElementById('set-clear');
      if(clr) clr.click();
      break;
    }
    case 'bookmarks':openBookmarks();break;
    case 'cookies':openCookies();break;
    case 'share':doShare();break;
    case 'find':toggleFind(true);break;
    case 'print-page':
      if(tab && tab.webView) tab.webView.printCurrentPage();
      break;
    case 'search-selection': {
      const sel = (tab && tab.webView && tab.webView.getSelectedText()) || '';
      if(sel && sel.trim()){
        DeepSearchEngine.executeDeepSearch(sel.trim());
      }else{
        showError('No Text Selected', 'Select text on the active page first.');
      }
      break;
    }
    case 'split-view':
      PB.SplitView.toggle();
      break;
    case 'mark-ad': if(window.PB && PB.PageTools) PB.PageTools.startMarkAd(); break;
    case 'read-aloud': if(window.PB && PB.PageTools) PB.PageTools.toggleReadAloud(); break;
    case 'force-dark': if(window.PB && PB.PageTools) PB.PageTools.toggleForceDark(); break;
    case 'translate-page': if(window.PB && PB.PageTools) PB.PageTools.translatePage(); break;
    case 'page-resources': if(window.PB && PB.PageTools) PB.PageTools.inspectResources(); break;
    case 'cmd-palette':
      PB.Palette.open();
      break;
    case 'view-source':
      if(tab&&tab.url!=='about:blank'){
        const src=await getHtmlForWeb2Zip(tab.url);
        const t=newTab();
        t.url='view-source:'+tab.url;
        t.title='view-source:'+tab.url;
        DOM.url.value=t.url;
        DOM.home.classList.remove('on');
        DOM.viewport.classList.add('on');
        t.iframe.style.display='block';
        const doc=t.iframe.contentDocument;
        doc.open();
        doc.write(`<!DOCTYPE html><html><head><style>body{margin:0;padding:16px;background:#17181b;color:#e8eaed;font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all}</style></head><body>${escapeHtml(src)}</body></html>`);
        doc.close();
        renderChromeTabStrip();
      }
      break;
    case 'desktop':
      state.settings.desktop=!state.settings.desktop;
      store.set('s.desktop',state.settings.desktop);
      if(tab&&tab.url!=='about:blank')tab.navigate(tab.url,'GET',null,false);
      break;
    case 'settings':openSettings();break;
    case 'about':
      showError('About Proxy Browser','Proxy Browser — Private web browser PWA with live top-tier proxy routing, encrypted cloud sessions, full HAR capture, media streaming, and offline archiving.');
      break;
  }
}

function doShare(){
  const tab=getActiveTab();
  if(!tab||tab.url==='about:blank')return;
  const data={title:tab.title,text:tab.title,url:tab.url};
  if(navigator.share)navigator.share(data).catch(()=>{});
  else if(navigator.clipboard)navigator.clipboard.writeText(tab.url).then(()=>showError('Copied','URL copied.')).catch(()=>{});
}

function openSettings(){DOM.settingsPage.classList.add('on');hydrateSettings();}
function closeSettings(){DOM.settingsPage.classList.remove('on');}
function hydrateSettings(){
  const s=state.settings;
  if($('#set-theme'))$('#set-theme').value=s.theme;
  setSwitch('#set-bmbar',s.bookmarksBar);
  setSwitch('#set-bottomnav',s.bottomNav);
  setSwitch('#set-block-popups',!!s.blockPopups);
  setSwitch('#set-disable-ctx',!!s.disableContextMenu);
  setSwitch('#set-sync-mode', PB.Sync.enabled);
  if(window.PB && PB.AutoArchive){
    const gc = PB.AutoArchive.getGitConfig();
    setSwitch('#set-git-autosync', gc.enabled);
    if($('#git-repo-input')) $('#git-repo-input').value = gc.repo;
    if($('#git-folder-input')) $('#git-folder-input').value = gc.folder;
    if($('#git-token-input')) $('#git-token-input').value = gc.token;
    PB.AutoArchive.updateStatusUI();
  }
  setSwitch('#set-dnt',s.dnt);
  setSwitch('#set-track-strip',s.trackingStrip!==false);
  setSwitch('#set-clip-guard',s.clipboardGuard!==false);
  setSwitch('#set-https-upgrade',s.httpsUpgrade!==false);
  if($('#set-webrtc-policy')) $('#set-webrtc-policy').value = s.webrtcPolicy || 'proxy-only';
  if($('#set-search-engine')) $('#set-search-engine').value = s.search || 'pb://deep-search?q=';
  setSwitch('#set-gemini-on', s.geminiEnabled!==false);
  if($('#set-gemini-key')) $('#set-gemini-key').value = store.get('s.gemini_key', '');
  if($('#fp-active-desc') && window.PB && PB.Fingerprint && PB.Profiles){
    $('#fp-active-desc').textContent = PB.Fingerprint.describe(PB.Profiles.getFingerprint(state.activeProfileId||'default'));
  }
  if(window.PB && PB.JsSandbox) PB.JsSandbox.updateStatusUI();
  if($('#set-ua'))$('#set-ua').value=s.ua;
  if($('#set-wisp'))$('#set-wisp').value=s.customWisp||'wss://wisp.mercurywork.shop/';
  if(typeof SessionHarVault !== 'undefined') SessionHarVault.renderSessionsList();
  const devSec = document.getElementById('dev-section');
  const devOn = !!store.get('pb.dev_unlocked', false);
  if(devSec) devSec.style.display = devOn ? 'block' : 'none';
  const cloud = document.getElementById('cloud-session-block');
  if(cloud) cloud.style.display = devOn ? 'flex' : 'none';
  if(devOn && window.PB && PB.S3Sessions && !PB.S3Sessions._started){
    PB.S3Sessions._started = true;
    PB.S3Sessions.init().catch(()=>{});
  }
  if($('#set-ua-preset'))$('#set-ua-preset').value=s.uaPreset;
  updateProxyDropdown();
}
function setSwitch(sel,on){const el=$(sel);if(!el)return;el.classList.toggle('on',!!on);el.dataset.on=on?'1':'0';}
function bindSwitch(sel,onChange){
  const el=$(sel);if(!el)return;
  el.addEventListener('click',()=>{const now=el.dataset.on!=='1';setSwitch(sel,now);onChange(now);});
}
bindSwitch('#set-bmbar',on=>{state.settings.bookmarksBar=on;store.set('s.bmbar',on);renderBookmarksBar();});
bindSwitch('#set-bottomnav',on=>{state.settings.bottomNav=on;store.set('s.bottomnav',on);DOM.bottombar.classList.toggle('hide',!on);});
bindSwitch('#set-nossl',on=>{state.settings.noSsl=on;store.set('s.nossl',on);if(state.worker)state.worker.postMessage({t:'set-ssl',disable:on});});
bindSwitch('#set-block-popups',on=>{
  state.settings.blockPopups=on;
  store.set('s.blockpopups',on);
  state.tabs.forEach(t=>{ if(t.webView) t.webView.setSettings({ javaScriptCanOpenWindowsAutomatically: !on }); });
});
bindSwitch('#set-disable-ctx',on=>{
  state.settings.disableContextMenu=on;
  store.set('s.disablectx',on);
  state.tabs.forEach(t=>{ if(t.webView) t.webView.setSettings({ disableContextMenu: on }); });
});
bindSwitch('#set-sync-mode', on => { PB.Sync.enabled = on; store.set('s.syncmode', on); PB.Sync.updateStatusUI(); });
const syncShareBtn = document.getElementById('sync-share-btn');
if(syncShareBtn) syncShareBtn.onclick = () => PB.Sync.shareSyncSnapshot();
const exportZipBtn = document.getElementById('export-all-sessions-zip-btn');
if(exportZipBtn) exportZipBtn.onclick = () => PB.AutoArchive.exportAllSessionsZip();

(function bindS3SessionUI(){
  if(!window.PB || !PB.S3Sessions) return;
  const idEl = document.getElementById('s3-session-id');
  const secEl = document.getElementById('s3-session-secret');
  const epEl = document.getElementById('s3-endpoint-input');
  const bkEl = document.getElementById('s3-bucket-input');
  const akEl = document.getElementById('s3-ak-input');
  const skEl = document.getElementById('s3-sk-input');
  const ident = PB.S3Sessions.getSessionIdentity();
  const cfg = PB.S3Sessions.getConfig();
  if(idEl) idEl.value = ident.id;
  if(secEl) secEl.value = ident.secret;
  if(epEl) epEl.value = cfg.endpoint;
  if(bkEl) bkEl.value = cfg.bucket;
  if(akEl) akEl.value = cfg.accessKey;
  if(skEl) skEl.value = cfg.secretKey;
  const persistCfg = () => {
    PB.S3Sessions.saveConfig({
      endpoint: epEl ? epEl.value.trim().replace(/\/+$/, '') : '',
      bucket: bkEl ? bkEl.value.trim() : '',
      region: 'auto',
      prefix: 'sessions',
      accessKey: akEl ? akEl.value.trim() : '',
      secretKey: skEl ? skEl.value.trim() : '',
      presignedBase: '',
      autoSync: true
    });
  };
  [epEl, bkEl, akEl, skEl].forEach(el => { if(el) el.addEventListener('change', persistCfg); });
  const saveBtn = document.getElementById('s3-save-btn');
  if(saveBtn) saveBtn.onclick = async () => {
    persistCfg();
    try{ await PB.S3Sessions.saveToS3(); }
    catch(err){ showError('S3 Save Failed', String(err && err.message || err)); }
  };
  const resBtn = document.getElementById('s3-resume-btn');
  if(resBtn) resBtn.onclick = async () => {
    persistCfg();
    try{ await PB.S3Sessions.resumeFromS3(idEl ? idEl.value : '', secEl ? secEl.value : ''); }
    catch(err){ showError('S3 Resume Failed', String(err && err.message || err)); }
  };
  const cpBtn = document.getElementById('s3-copy-link-btn');
  if(cpBtn) cpBtn.onclick = () => {
    const cur = PB.S3Sessions.getSessionIdentity();
    const u = `${location.origin}${location.pathname}?session=${encodeURIComponent(cur.id)}&key=${encodeURIComponent(cur.secret)}`;
    navigator.clipboard && navigator.clipboard.writeText(u);
    showError('Resume Link Copied', 'Keep this link private—anyone with both the ID and Key can decrypt and resume your session.');
  };
})();

bindSwitch('#set-dnt',on=>{state.settings.dnt=on;store.set('s.dnt',on);});
function updateCaCertStatusUI(){
  const el=$('#ca-cert-status');
  if(!el)return;
  const pem=state.settings.customCaPem||'';
  const count=(pem.match(/BEGIN CERTIFICATE/g)||[]).length;
  el.textContent=count>0
    ?`Mozilla CA bundle + ${count} imported PEM certificate(s) active in WASM/WASI`
    :`Mozilla CA bundle + WASI trust store active`;
}
function applyCustomCaPem(pem){
  if(!pem)return;
  if(window.WasiWebKitEngine){
    const prev=window.WasiWebKitEngine.memfs.get('/etc/ssl/certs/ca-bundle.crt')||'';
    const next=prev+'\n'+pem;
    window.WasiWebKitEngine.memfs.set('/etc/ssl/certs/ca-bundle.crt',next);
    if(WasmDB.ready)WasmDB.putWasiFile('/etc/ssl/certs/ca-bundle.crt',next);
  }
  if(state.worker)state.worker.postMessage({t:'append-cacert',pem});
  updateCaCertStatusUI();
}
bindSwitch('#set-ch-headers',on=>{state.settings.chHeaders=on;store.set('s.chheaders',on);});
bindSwitch('#set-speculation',on=>{state.settings.speculation=on;store.set('s.speculation',on);});
bindSwitch('#set-auto-fast-proxy',on=>{state.settings.autoFastProxy=on;store.set('s.autofastproxy',on);if(on)selectFastestProxyNode();});
bindSwitch('#set-voice-chat',on=>{state.settings.voiceChat=on;store.set('s.voicechat',on);});
if($('#ca-refresh-btn'))$('#ca-refresh-btn').onclick=async()=>{
  const st=$('#ca-cert-status');
  if(st)st.textContent='Syncing Mozilla CA bundle (curl.se/ca/cacert.pem)…';
  try{
    const res=await workerFetch('https://curl.se/ca/cacert.pem');
    if(res&&res.body&&res.body.includes('BEGIN CERTIFICATE')){
      state.settings.customCaPem=res.body;
      store.set('s.customcapem',res.body.slice(0,120000));
      applyCustomCaPem(res.body);
      showError('CA Bundle Updated','Synced Mozilla CA certificate store into libcurl WASM and WASI /etc/ssl/certs.');
    }else{
      throw new Error('Could not retrieve PEM bundle');
    }
  }catch(err){
    updateCaCertStatusUI();
    showError('CA Sync Notice','Built-in Mozilla CA store & WASI trust anchors remain active ('+String(err.message||err)+').');
  }
};
if($('#ca-import-btn'))$('#ca-import-btn').onclick=()=>$('#ca-file-input').click();
if($('#ca-file-input'))$('#ca-file-input').onchange=e=>{
  const file=e.target.files[0];if(!file)return;
  const r=new FileReader();
  r.onload=()=>{
    const text=String(r.result||'');
    if(!text.includes('BEGIN CERTIFICATE')){
      showError('Invalid Certificate','Selected file does not contain a PEM certificate (-----BEGIN CERTIFICATE-----).');
      e.target.value='';
      return;
    }
    state.settings.customCaPem=(state.settings.customCaPem?state.settings.customCaPem+'\n':'')+text;
    store.set('s.customcapem',state.settings.customCaPem);
    applyCustomCaPem(text);
    showError('Certificate Imported','Added PEM certificate(s) to libcurl WASM and WASI trust store.');
    e.target.value='';
  };
  r.readAsText(file);
};

const usImportBtn = document.getElementById('us-import-btn');
const usFileInput = document.getElementById('us-file-input');
if(usImportBtn && usFileInput){
  usImportBtn.onclick = () => usFileInput.click();
  usFileInput.onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if(!file) return;
    const r = new FileReader();
    r.onload = () => {
      const code = String(r.result || '');
      const added = PB.UserScripts.importUserScript(code, file.name);
      renderInstalledUserscripts(); showError('Userscript Imported', `Installed "${added.name}" (${added.matches.join(', ')})`);
      e.target.value = '';
    };
    r.readAsText(file);
  };
}


function renderInstalledUserscripts(){
  const box = document.getElementById('userscripts-installed-list');
  if(!box || !window.PB || !PB.UserScripts) return;
  const list = PB.UserScripts.list || [];
  if(!list.length){
    box.innerHTML = '<div style="font-size:11px;color:var(--text-2)">No .user.js scripts imported yet.</div>';
    return;
  }
  box.innerHTML = '';
  list.forEach((s) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg)';
    row.innerHTML = `<div style="min-width:0;flex:1"><div style="font-size:12px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(s.name || 'Userscript')}</div><div style="font-size:10.5px;color:var(--text-2)">${escapeHtml((s.matches||['*']).join(', '))} · ${escapeHtml(s.runAt||'document-end')}</div></div><div style="display:flex;gap:6px"><button class="btn btn-sm" data-act="toggle">${s.enabled === false ? 'Enable' : 'Disable'}</button><button class="btn btn-sm" data-act="del">Remove</button></div>`;
    row.querySelector('[data-act="toggle"]').onclick = () => { s.enabled = (s.enabled === false); PB.UserScripts.save(); renderInstalledUserscripts(); };
    row.querySelector('[data-act="del"]').onclick = () => { PB.UserScripts.list = PB.UserScripts.list.filter(x => x.id !== s.id); PB.UserScripts.save(); renderInstalledUserscripts(); };
    box.appendChild(row);
  });
}
renderInstalledUserscripts();

const usEl = $('#set-userscript');
if(usEl){
  usEl.onchange=e=>{ state.settings.userscript=e.target.value;store.set('s.userscript',state.settings.userscript); };
  $('#us-preset-dark').onclick=()=>{
    const code = "document.documentElement.style.filter='invert(90%) hue-rotate(180deg)';";
    usEl.value = (usEl.value ? usEl.value + '\n' : '') + code;
    state.settings.userscript = usEl.value;
    store.set('s.userscript', state.settings.userscript);
  };
  $('#us-preset-focus').onclick=()=>{
    const code = "setTimeout(()=>{ const inp = document.querySelector('input:not([type=hidden]), textarea'); if(inp) inp.focus(); }, 400);";
    usEl.value = (usEl.value ? usEl.value + '\n' : '') + code;
    state.settings.userscript = usEl.value;
    store.set('s.userscript', state.settings.userscript);
  };
  $('#us-preset-clear').onclick=()=>{
    usEl.value = '';
    state.settings.userscript = '';
    store.set('s.userscript', '');
  };
}

if($('#set-search'))$('#set-search').onchange=e=>{state.settings.search=e.target.value;store.set('s.search',state.settings.search);};
$('#set-theme').onchange=e=>{state.settings.theme=e.target.value;store.set('s.theme',state.settings.theme);applyTheme();};
$('#set-ua').onchange=e=>{state.settings.ua=e.target.value.trim();store.set('s.ua',state.settings.ua);};
$('#set-ua-preset').onchange=e=>{
  const val=e.target.value;
  state.settings.uaPreset=val;
  store.set('s.uapreset',val);
  state.settings.ua=(val&&val!=='native'&&UA_PRESETS[val])?UA_PRESETS[val]:'';
  store.set('s.ua',state.settings.ua);
  if($('#set-ua'))$('#set-ua').value=state.settings.ua;
  const fp=store.get('s.fpconfig',{uaPreset:'native',cores:0,memory:0,screen:'native',webrtc:'public-stun'});
  fp.uaPreset=val;
  store.set('s.fpconfig',fp);
};
if($('#set-wisp'))$('#set-wisp').onchange=e=>{
  state.settings.customWisp=e.target.value.trim();
  store.set('s.wisp',state.settings.customWisp);
  bootEngine(getWispList());
  if(window.PB && PB.ScramjetSW) PB.ScramjetSW.updateWisp(state.settings.customWisp);
};

function renderWispRelays(){
  const list=document.getElementById('wisp-relay-list');
  if(!list) return;
  const relays=(state.settings.wispRelays||[]).slice();
  const defaults=(typeof getWispList==='function') ? getWispList() : [];
  list.innerHTML='';
  const draw=(url, removable)=>{
    const row=document.createElement('div');
    row.style.cssText='display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2)';
    const label=document.createElement('div');
    label.style.cssText='flex:1;min-width:0;font:12px ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    label.textContent=url;
    label.title=url;
    row.appendChild(label);
    if(removable){
      const btn=document.createElement('button');
      btn.type='button';
      btn.className='btn btn-sm';
      btn.textContent='Remove';
      btn.onclick=()=>{
        state.settings.wispRelays=(state.settings.wispRelays||[]).filter(u=>u!==url);
        store.set('s.wisprelays', state.settings.wispRelays);
        state.settings.customWisp=state.settings.wispRelays[0]||'';
        store.set('s.wisp', state.settings.customWisp);
        renderWispRelays();
        if(typeof bootEngine==='function') bootEngine(getWispList());
        if(window.PB && PB.ScramjetSW && PB.ScramjetSW.ready) PB.ScramjetSW.updateWisp(getWispList()[0]);
      };
      row.appendChild(btn);
    }else{
      const tag=document.createElement('span');
      tag.style.cssText='font-size:11px;color:var(--text-2)';
      tag.textContent='built in';
      row.appendChild(tag);
    }
    list.appendChild(row);
  };
  relays.forEach(u=>draw(u, true));
  defaults.filter(u=>relays.indexOf(u)<0).forEach(u=>draw(u, false));
}
function wispRelayMessage(text){
  const el=document.getElementById('wisp-relay-msg');
  if(el) el.textContent=text||'';
}
const wispAddBtn=document.getElementById('wisp-relay-add');
if(wispAddBtn){
  wispAddBtn.onclick=()=>{
    const input=document.getElementById('wisp-relay-input');
    const norm=normalizeWispUrl(input && input.value);
    if(!norm){ wispRelayMessage('Enter a wss:// Wisp URL.'); return; }
    if(isNostrRelayUrl(norm)){
      wispRelayMessage('That host is a Nostr relay (Primal, Damus, and the like). It does not speak Wisp, so it cannot carry this browser.');
      return;
    }
    const cur=state.settings.wispRelays||[];
    if(cur.indexOf(norm)<0) state.settings.wispRelays=cur.concat([norm]);
    store.set('s.wisprelays', state.settings.wispRelays);
    state.settings.customWisp=norm;
    store.set('s.wisp', norm);
    if(input) input.value='';
    wispRelayMessage('Added. New tunnels use this relay first. The exit IP is still the selected proxy.');
    renderWispRelays();
    if(typeof bootEngine==='function') bootEngine(getWispList());
    if(window.PB && PB.ScramjetSW){
      if(PB.ScramjetSW.ready) PB.ScramjetSW.updateWisp(norm);
      else PB.ScramjetSW.init().catch(()=>{});
    }
  };
}
renderWispRelays();

if($('#db-export-btn'))$('#db-export-btn').onclick=()=>{
  if(!WasmDB.ready||!WasmDB.db){showError('Database not ready','SQLite WASM is still loading.');return;}
  const bytes=WasmDB.db.export();
  downloadFile('proxy-browser.sqlite',new Blob([bytes],{type:'application/x-sqlite3'}));
};
if($('#db-import-btn'))$('#db-import-btn').onclick=()=>$('#db-file-input').click();
if($('#db-file-input'))$('#db-file-input').onchange=e=>{
  const file=e.target.files[0];if(!file)return;
  const r=new FileReader();
  r.onload=async()=>{
    try{
      const bytes=new Uint8Array(r.result);
      WasmDB.db=new WasmDB.SQL.Database(bytes);
      WasmDB.createSchema();
      WasmDB.hydrateFromDB();
      await WasmDB.saveBytesToIDB(bytes);
      WasmDB.updateStatusUI();
      renderHistory();renderBookmarks();renderBookmarksBar();renderCookies();renderDownloads();
      showError('Database Restored','Restored SQLite database successfully.');
    }catch(err){
      showError('Import failed',String(err.message||err));
    }
    e.target.value='';
  };
  r.readAsArrayBuffer(file);
};

$('#set-clear').onclick=async()=>{
  const ok=await showDialog({
    title:'Clear Browsing Data',
    message:'Clear cookies, history, bookmarks, downloads, and cached data?',
    confirmText:'Clear'
  });
  if(!ok)return;
  state.history=[];state.bookmarks=[];state.cookieJar=[];state.downloads=[];
  state.proxyResults.clear();state.proxyList=[];
  store.del('h');store.del('b');store.del('cj');store.del('dl');
  store.del('proxies.cache');store.del('proxies.results');store.del('proxies.at');
  if(WasmDB.ready)WasmDB.clearAll();
  if(typeof WorkerPoolEngine!=='undefined'&&WorkerPoolEngine.broadcastToPool)WorkerPoolEngine.broadcastToPool({t:'clear-cookies'});else if(state.worker)state.worker.postMessage({t:'clear-cookies'});
  updateProxyDropdown();updateDownloadsBadge();
  renderHistory();renderBookmarks();renderBookmarksBar();renderCookies();renderDownloads();
};
$('#settings-back').onclick=closeSettings;
$('#manage-downloads').onclick=()=>{closeSettings();openDownloads();};
$('#manage-cookies').onclick=()=>{closeSettings();openCookies();};
$('#manage-history').onclick=()=>{closeSettings();openHistory();};
$('#manage-bookmarks').onclick=()=>{closeSettings();openBookmarks();};

function recordHistory(url,title){
  if(state.incognito)return;
  if(!url||url==='about:blank')return;
  if(url.startsWith('data:')||url.startsWith('blob:')||url.startsWith('view-source:'))return;
  const ts=Date.now();
  state.history.unshift({url,title:title||url,ts});
  state.history=state.history.slice(0,400);
  store.set('h',state.history);
  if(WasmDB.ready)WasmDB.insertHistory(url,title||url,ts);
}
function openHistory(){renderHistory();DOM.historyPage.classList.add('on');}
function closeHistory(){DOM.historyPage.classList.remove('on');}
function renderHistory(){
  DOM.historyList.innerHTML='';
  if(!state.history.length){
    DOM.historyList.innerHTML=`<div class="empty-state"><div class="icon">${svg('clock')}</div><div>No history yet</div></div>`;
    return;
  }
  const groups=new Map();
  state.history.forEach(h=>{
    const d=new Date(h.ts);const key=d.toDateString();
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(h);
  });
  groups.forEach((items,dateKey)=>{
    const title=document.createElement('div');
    title.className='section';
    title.innerHTML=`<h3>${escapeHtml(dateKey)}</h3>`;
    DOM.historyList.appendChild(title);
    items.forEach(h=>{
      const row=document.createElement('div');
      row.className='list-item';
      const host=(()=>{try{return new URL(h.url).hostname;}catch(e){return '';}})();
      row.innerHTML=`<div class="li-icon">${escapeHtml((host[0]||'?').toUpperCase())}</div><div class="li-meta"><div class="li-title">${escapeHtml(h.title)}</div><div class="li-url">${escapeHtml(h.url)}</div></div><button class="li-del" title="Delete">${svg('trash')}</button>`;
      row.querySelector('.li-del').onclick=(e)=>{
        e.stopPropagation();
        state.history=state.history.filter(x=>x.ts!==h.ts||x.url!==h.url);
        store.set('h',state.history);
        if(WasmDB.ready)WasmDB.deleteHistoryItem(h.ts,h.url);
        renderHistory();
      };
      row.onclick=()=>{const tab=getActiveTab();if(tab)tab.navigate(h.url);closeHistory();};
      DOM.historyList.appendChild(row);
    });
  });
}
$('#history-back').onclick=closeHistory;
$('#history-clear').onclick=async()=>{
  const ok=await showDialog({title:'Clear History',message:'Clear all browsing history?',confirmText:'Clear'});
  if(!ok)return;
  state.history=[];store.del('h');
  if(WasmDB.ready)WasmDB.clearHistory();
  renderHistory();
};
$('#history-export').onclick=()=>downloadFile('history.json',JSON.stringify(state.history,null,2),'application/json');
$('#history-import').onclick=()=>$('#history-file').click();
$('#history-file').onchange=(e)=>{
  const file=e.target.files[0];if(!file)return;
  const r=new FileReader();
  r.onload=()=>{
    try{
      const data=JSON.parse(r.result);
      let imported=[];
      if(Array.isArray(data))imported=data;
      else if(data&&Array.isArray(data['Browser History']))imported=data['Browser History'];
      else throw new Error('bad format');
      imported=imported.filter(x=>x.url).map(x=>({url:x.url,title:x.title||x.url,ts:typeof x.ts==='number'?x.ts:(x.ts?new Date(x.ts).getTime():Date.now())}));
      state.history=state.history.concat(imported).slice(0,400);
      store.set('h',state.history);
      if(WasmDB.ready)imported.forEach(x=>WasmDB.insertHistory(x.url,x.title,x.ts));
      renderHistory();
      showError('Imported',`${imported.length} history items added.`);
    }catch(err){showError('Import failed',String(err.message||err));}
    e.target.value='';
  };
  r.readAsText(file);
};

function openBookmarks(){renderBookmarks();DOM.bookmarksPage.classList.add('on');}
function closeBookmarks(){DOM.bookmarksPage.classList.remove('on');}
function renderBookmarks(){
  DOM.bookmarksList.innerHTML='';
  if(!state.bookmarks.length){
    DOM.bookmarksList.innerHTML=`<div class="empty-state"><div class="icon">${svg('star')}</div><div>No bookmarks yet</div></div>`;
    return;
  }
  state.bookmarks.forEach((b,i)=>{
    const row=document.createElement('div');
    row.className='list-item';
    const host=(()=>{try{return new URL(b.url).hostname;}catch(e){return '';}})();
    row.innerHTML=`<div class="li-icon">${escapeHtml((host[0]||'?').toUpperCase())}</div><div class="li-meta"><div class="li-title">${escapeHtml(b.title)}</div><div class="li-url">${escapeHtml(b.url)}</div></div><button class="li-del" title="Remove">${svg('trash')}</button>`;
    row.querySelector('.li-del').onclick=(e)=>{
      e.stopPropagation();
      state.bookmarks.splice(i,1);
      store.set('b',state.bookmarks);
      if(WasmDB.ready)WasmDB.syncBookmarks(state.bookmarks);
      renderBookmarks();renderBookmarksBar();updateBookmarkStar();
    };
    row.onclick=()=>{const tab=getActiveTab();if(tab)tab.navigate(b.url);closeBookmarks();};
    DOM.bookmarksList.appendChild(row);
  });
}
$('#bookmarks-back').onclick=closeBookmarks;
$('#bookmarks-add-cur').onclick=()=>{
  const tab=getActiveTab();
  if(!tab||tab.url==='about:blank'){showError('Nothing to bookmark','Navigate to a page first.');return;}
  state.bookmarks.push({url:tab.url,title:tab.title||tab.url});
  store.set('b',state.bookmarks);
  if(WasmDB.ready)WasmDB.syncBookmarks(state.bookmarks);
  renderBookmarks();renderBookmarksBar();updateBookmarkStar();
};
$('#bookmarks-add').onclick=async()=>{
  const tab=getActiveTab();
  const defUrl=(tab&&tab.url!=='about:blank')?tab.url:'https://';
  const defTitle=(tab&&tab.url!=='about:blank')?(tab.title||tab.url):'';
  const vals=await showDialog({
    title:'Add Bookmark',
    message:'Enter bookmark URL and title:',
    fields:[
      {placeholder:'https://example.com',value:defUrl,kb:'url'},
      {placeholder:'Title',value:defTitle,kb:'text'}
    ],
    confirmText:'Save'
  });
  if(!vals||!vals[0])return;
  const url=normalizeUrl(vals[0]);
  const title=vals[1]||url;
  state.bookmarks.push({url,title});
  store.set('b',state.bookmarks);
  if(WasmDB.ready)WasmDB.syncBookmarks(state.bookmarks);
  renderBookmarks();renderBookmarksBar();updateBookmarkStar();
};

(function bindDevUnlock(){
  const aboutRow = document.getElementById('about-browser-row');
  const aboutSub = document.getElementById('about-browser-sub');
  const devSec = document.getElementById('dev-section');
  const lockBtn = document.getElementById('dev-lock-btn');
  let taps = 0, lastTap = 0;
  if(aboutRow){
    aboutRow.addEventListener('click', () => {
      const now = Date.now();
      if(now - lastTap > 2000) taps = 0;
      lastTap = now;
      taps++;
      if(store.get('pb.dev_unlocked', false)){
        if(aboutSub) aboutSub.textContent = 'Proxy Browser · Version 16.0 (Developer mode active)';
        return;
      }
      if(taps >= 5){
        taps = 0;
        store.set('pb.dev_unlocked', true);
        if(devSec) devSec.style.display = 'block';
        const cloud = document.getElementById('cloud-session-block');
        if(cloud) cloud.style.display = 'flex';
        if(window.PB && PB.S3Sessions && !PB.S3Sessions._started){
          PB.S3Sessions._started = true;
          PB.S3Sessions.init().catch(()=>{});
        }
        if(aboutSub) aboutSub.textContent = 'Proxy Browser · Version 16.0 (Developer mode unlocked)';
        if(typeof SessionHarVault !== 'undefined') SessionHarVault.renderSessionsList();
      }else if(taps >= 2){
        if(aboutSub) aboutSub.textContent = `Proxy Browser · Version 16.0 (${5 - taps} more tap${5 - taps === 1 ? '' : 's'} for Developer)`;
      }
    });
  }
  if(lockBtn){
    lockBtn.addEventListener('click', () => {
      store.set('pb.dev_unlocked', false);
      if(devSec) devSec.style.display = 'none';
      const cloud = document.getElementById('cloud-session-block');
      if(cloud) cloud.style.display = 'none';
      if(aboutSub) aboutSub.textContent = 'Proxy Browser · Version 16.0';
    });
  }
})();

bindSwitch('#set-track-strip', on => { state.settings.trackingStrip = on; store.set('s.trackstrip', on); });
bindSwitch('#set-https-upgrade', on => { state.settings.httpsUpgrade = on; store.set('s.httpsupgrade', on); });
bindSwitch('#set-gemini-on', on => {
  state.settings.geminiEnabled = on;
  store.set('s.gemini_on', on);
  const gBtn = document.getElementById('ask-gemini-btn');
  if(gBtn) gBtn.style.display = on ? '' : 'none';
});
if($('#set-webrtc-policy')) $('#set-webrtc-policy').addEventListener('change', (e) => {
  state.settings.webrtcPolicy = e.target.value;
  store.set('s.webrtc', e.target.value);
});
if($('#set-search-engine')) $('#set-search-engine').addEventListener('change', (e) => {
  state.settings.search = e.target.value;
  store.set('s.searchengine', e.target.value);
});
if($('#set-gemini-key')) $('#set-gemini-key').addEventListener('change', (e) => {
  store.set('s.gemini_key', e.target.value.trim());
});
if($('#set-fp-regen-btn')) $('#set-fp-regen-btn').addEventListener('click', () => {
  const pid = (typeof state !== 'undefined' && state.activeProfileId) || 'default';
  if(window.PB && PB.Fingerprint && PB.Fingerprint.regenerateForProfile){
    const fp = PB.Fingerprint.regenerateForProfile(pid);
    if($('#fp-active-desc')) $('#fp-active-desc').textContent = PB.Fingerprint.describe(fp);
    if(PB.Profiles) PB.Profiles.renderUI();
  }
});
if($('#set-sync-now-btn')) $('#set-sync-now-btn').addEventListener('click', () => {
  if(window.PB && PB.Sync) PB.Sync.syncNow();
});
if($('#js-sandbox-test-btn')) $('#js-sandbox-test-btn').addEventListener('click', async () => {
  if(!window.PB || !PB.JsSandbox) return;
  const el = document.getElementById('js-sandbox-status');
  try{
    const iso = PB.JsSandbox.createIsolate({ maxHeapSizeBytes: 16 * 1024 * 1024, timeoutMs: 2000 });
    await iso.provideNamedData('probe', { engine: 'androidx.javascriptengine', ts: Date.now() });
    const out = await iso.evaluateJavaScriptAsync('return { ok: true, engine: namedData.probe.engine };');
    iso.close();
    if(el) el.textContent = 'Verified Isolate OK: ' + out;
  }catch(err){
    if(el) el.textContent = 'Isolate Error: ' + String(err && err.message || err);
  }
});

bindSwitch('#set-clip-guard', on => { state.settings.clipboardGuard = on; store.set('s.clipguard', on); });

(function bindURNetworkUI(){
  const refBtn = document.getElementById('ur-refresh-btn');
  if(refBtn) refBtn.onclick = async () => {
    try{
      await PB.URNetwork.fetchProviderLocations(true);
      await PB.URNetwork.ensureAutoSession();
    }catch(e){ showError('Location', String(e.message || e)); }
  };
  const createBtn = document.getElementById('ur-create-exit-btn');
  if(createBtn) createBtn.onclick = async () => {
    const locId = document.getElementById('ur-country-select')?.value || '';
    try{
      const res = await PB.URNetwork.connectCountry(locId);
      window._lastUrClientId = res && res.clientId;
      showError('Connected', `Routing via ${res.countryName} (${res.cc}).`);
    }catch(e){ showError('Connection Failed', String(e.message || e)); }
  };
  const rotBtn = document.getElementById('ur-rotate-exit-btn');
  if(rotBtn) rotBtn.onclick = async () => {
    try{
      await PB.URNetwork.ensureAutoSession();
      const list = await PB.URNetwork.listProxies();
      const cid = window._lastUrClientId || (list[0] && list[0].client_id);
      if(!cid){ showError('Location', 'Connect a country first.'); return; }
      await PB.URNetwork.rotateExit(cid);
      showError('Exit Rotated', 'Rotated IP successfully.');
    }catch(e){ showError('Rotate Failed', String(e.message || e)); }
  };
})();

(function bindMenuUaSelect(){
  const menuUa = document.getElementById('menu-ua-select');
  const setUa = document.getElementById('set-ua-preset');
  if(menuUa && setUa){
    if(!menuUa.options.length) menuUa.innerHTML = setUa.innerHTML;
    menuUa.value = setUa.value || 'native';
    menuUa.addEventListener('change', () => {
      setUa.value = menuUa.value;
      setUa.dispatchEvent(new Event('change'));
    });
  }
})();

(function bindChromeMenuQuickAndSettingsSearch(){
  const mqBack = document.getElementById('mq-back');
  const mqFwd = document.getElementById('mq-fwd');
  const mqBmk = document.getElementById('mq-bmk');
  const mqDl = document.getElementById('mq-dl');
  const mqReload = document.getElementById('mq-reload');
  if(mqBack) mqBack.onclick = () => { closeMenu(); const b = document.getElementById('top-back'); if(b && !b.disabled) b.click(); };
  if(mqFwd) mqFwd.onclick = () => { closeMenu(); const b = document.getElementById('top-fwd'); if(b && !b.disabled) b.click(); };
  if(mqBmk) mqBmk.onclick = () => { closeMenu(); const b = document.getElementById('bookmark-star-btn'); if(b) b.click(); };
  if(mqDl) mqDl.onclick = () => { closeMenu(); if(typeof openDownloads === 'function') openDownloads(); };
  if(mqReload) mqReload.onclick = () => { closeMenu(); const b = document.getElementById('reload-btn'); if(b) b.click(); };

  const setSearch = document.getElementById('settings-search');
  if(setSearch){
    setSearch.addEventListener('input', () => {
      const q = setSearch.value.trim().toLowerCase();
      document.querySelectorAll('#settings-page .section').forEach(sec => {
        if(sec.id === 'dev-section' && sec.style.display === 'none') return;
        let vis = 0;
        sec.querySelectorAll('.row').forEach(row => {
          if(row.style.display === 'none' && !row.dataset.pbSearchHid) return;
          const txt = (row.textContent || '').toLowerCase();
          const match = !q || txt.includes(q);
          row.style.display = match ? '' : 'none';
          if(!match) row.dataset.pbSearchHid = '1';
          else delete row.dataset.pbSearchHid;
          if(match) vis++;
        });
        sec.style.display = vis > 0 ? '' : 'none';
      });
    });
  }
})();
