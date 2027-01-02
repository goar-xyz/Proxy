"use strict";

async function init(){
  try{ if(navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(()=>{}); }catch(_){}


  (function autoFullscreen(){
    try{
      const isStandalone = (window.matchMedia && (window.matchMedia('(display-mode: fullscreen)').matches || window.matchMedia('(display-mode: standalone)').matches)) || window.navigator.standalone;
      if(isStandalone) return;
      const tryFs = () => {
        if(document.fullscreenElement) return;
        const el = document.documentElement;
        const req = el.requestFullscreen || el.webkitRequestFullscreen;
        if(typeof req === 'function'){
          Promise.resolve(req.call(el, { navigationUI: 'hide' })).catch(()=>{});
        }
      };
      tryFs();
      const onFirstGesture = () => {
        tryFs();
        window.removeEventListener('pointerdown', onFirstGesture, true);
        window.removeEventListener('keydown', onFirstGesture, true);
      };
      window.addEventListener('pointerdown', onFirstGesture, true);
      window.addEventListener('keydown', onFirstGesture, true);
    }catch(_){}
  })();


  if(window.visualViewport){
    const syncVv = () => {
      const vv = window.visualViewport;
      const isKbOpen = (window.innerHeight - vv.height) > 140;
      document.body.style.height = vv.height + 'px';
      const bb = document.getElementById('bottombar');
      if(bb) bb.style.display = isKbOpen ? 'none' : '';
    };
    window.visualViewport.addEventListener('resize', syncVv);
  }

  FreshSessionCacheEngine.runOnFreshSessionBoot();
  seedBuiltinSocks5Proxies();
  applyTheme();
  renderShortcuts();
  renderBookmarksBar();
  updateDownloadsBadge();
  if(typeof loadProxyList === "function") loadProxyList().catch(()=>{});
  updateProxyDropdown();
  DOM.bottombar.classList.toggle('hide',!state.settings.bottomNav);

  const topKbBtn = document.getElementById('top-kb-btn');
  if(topKbBtn) topKbBtn.style.display = 'none';
  const navKbBtn = document.getElementById('nav-kb-btn');
  if(navKbBtn) navKbBtn.style.display = 'none';

  LocationStudio.updateStatusText();
  (function hydrateDedupedLogo(){
    const uri = (document.getElementById('pwa-icon-link') && document.getElementById('pwa-icon-link').href) || '';
    if(!uri) return;
    const ati = document.getElementById('appleTouchIcon'); if(ati && !ati.getAttribute('href')) ati.href = uri;
    const bImg = document.querySelector('#brand-pill img'); if(bImg && !bImg.getAttribute('src')) bImg.src = uri;
    const hImg = document.getElementById('home-brand-logo'); if(hImg && !hImg.getAttribute('src')) hImg.src = uri;
  })();
  PB.CapacitorBridge.init();
  if(PB.AndroidBridge) PB.AndroidBridge.init();
  if(PB.WebAuthnBridge) PB.WebAuthnBridge.init();
  if(PB.IntlPolyfill) PB.IntlPolyfill.ensurePolyfill('./js/modules/intl-locale-polyfill.js').catch(()=>{});
  if(PB.Diagnostics) PB.Diagnostics.init();
  if(PB.SiteDashboard) PB.SiteDashboard.onChange(()=>{ if(PB.Diagnostics && PB.Diagnostics.updateUI) PB.Diagnostics.updateUI(); });
  if(PB.Fingerprint) PB.Fingerprint.init();
  if(PB.Profiles) PB.Profiles.init();
  if(PB.JsSandbox) PB.JsSandbox.init();
  if(PB.PopupManager) PB.PopupManager.init();
  if(PB.AskGemini) PB.AskGemini.init();
    PB.WispAuto.selectFastest().catch(()=>{});
  if(PB.WispAuto.startPeriodicFailover) PB.WispAuto.startPeriodicFailover();
  PB.AutoArchive.init();
  if(PB.S3Sessions) PB.S3Sessions.init();
  try{
    if(navigator.serviceWorker && navigator.serviceWorker.getRegistrations){
      navigator.serviceWorker.getRegistrations().then(async (regs) => {
        let dropped = false;
        for(const reg of regs){
          const worker = reg.active || reg.waiting || reg.installing;
          const url = worker && worker.scriptURL || '';
          if(/\/sw\.js(?:\?|$)/.test(url)){
            await reg.unregister();
            dropped = true;
          }
        }
        try{
          if(dropped && window.sessionStorage && !sessionStorage.getItem('pb-single-engine')){
            sessionStorage.setItem('pb-single-engine', '1');
            location.reload();
          }
        }catch(_){}
      }).catch(()=>{});
    }
  }catch(_){}
  PB.Sync.init();
  PB.Palette.initUI();

  /* Ziptie-style Capture-Phase Keyboard Guard + 100ms DocumentFragment Batch Flusher */
  window.PBBatchDOM = window.PBBatchDOM || {
    queues: new Map(),
    _scheduled: false,
    enqueue(container, node){
      if(!container || !node) return;
      let q = this.queues.get(container);
      if(!q){ q = document.createDocumentFragment(); this.queues.set(container, q); }
      q.appendChild(node);
      if(!this._scheduled){
        this._scheduled = true;
        setTimeout(() => this.flush(), 50);
      }
    },
    flush(){
      this._scheduled = false;
      for(const [container, frag] of this.queues.entries()){
        if(frag && frag.childNodes.length){
          container.appendChild(frag);
          container.scrollTop = container.scrollHeight;
        }
      }
    },
    start(){}
  };
  window.PBBatchDOM.start();


  /* Phone Hardware/Gesture Back Button Trap — keeps Back navigation inside the browser PWA instead of exiting */
  try{
    const armBackGuard = () => {
      try{
        if(!history.state || !history.state.pbGuard){
          history.pushState({ pbGuard: true }, '', location.href);
        }
      }catch(_){}
    };
    armBackGuard();
    window.addEventListener('popstate', () => {
      try{
        if(DOM.menuSheet && DOM.menuSheet.classList.contains('on')){ closeMenu(); armBackGuard(); return; }
        if(DOM.tabSwitcher && DOM.tabSwitcher.classList.contains('on')){ closeTabSwitcher(); armBackGuard(); return; }
        if(DOM.mediaModal && DOM.mediaModal.classList.contains('on')){ closeMediaModal(); armBackGuard(); return; }
        if(DOM.findBar && DOM.findBar.classList.contains('on')){ toggleFind(false); armBackGuard(); return; }
        if(DOM.settingsPage && DOM.settingsPage.classList.contains('on')){ closeSettings(); armBackGuard(); return; }
        if(DOM.historyPage && DOM.historyPage.classList.contains('on')){ closeHistory(); armBackGuard(); return; }
        if(DOM.bookmarksPage && DOM.bookmarksPage.classList.contains('on')){ closeBookmarks(); armBackGuard(); return; }
        if(DOM.cookiesPage && DOM.cookiesPage.classList.contains('on')){ closeCookies(); armBackGuard(); return; }
        if(DOM.downloadsPage && DOM.downloadsPage.classList.contains('on')){ closeDownloads(); armBackGuard(); return; }
        const tab = getActiveTab();
        if(DOM.viewport && DOM.viewport.classList.contains('on') && tab){
          if(tab.histIdx > 0){ goBack(); }
          else{ goHomeAction(); }
        }
      }finally{
        setTimeout(armBackGuard, 0);
      }
    });
  }catch(_){}

  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape'){
      if(DOM.menuSheet && DOM.menuSheet.classList.contains('on')){ closeMenu(); e.preventDefault(); return; }
      if(DOM.tabSwitcher && DOM.tabSwitcher.classList.contains('on')){ closeTabSwitcher(); e.preventDefault(); return; }
      if(DOM.mediaModal && DOM.mediaModal.classList.contains('on')){ closeMediaModal(); e.preventDefault(); return; }
      if(DOM.findBar && DOM.findBar.classList.contains('on')){ toggleFind(false); e.preventDefault(); return; }
    }
    if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='t'){ e.preventDefault(); newTab(); return; }
    if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='w'){ e.preventDefault(); if(state.activeTabId) closeTab(state.activeTabId); return; }
    if(e.ctrlKey&&e.key==='Tab'){
      e.preventDefault();
      const ids=Array.from(state.tabs.keys());
      if(ids.length>1){
        const idx=ids.indexOf(state.activeTabId);
        const next=e.shiftKey ? ids[(idx-1+ids.length)%ids.length] : ids[(idx+1)%ids.length];
        activateTab(next);
      }
      return;
    }
    if(e.key === 'Backspace'){
      const ae = document.activeElement;
      const isEditable = ae && (/^(INPUT|TEXTAREA|SELECT)$/i.test(ae.tagName) || ae.isContentEditable || ae.tagName === 'IFRAME');
      if(!isEditable) e.preventDefault();
    }
  }, { capture: true });

  DeepSearchEngine.init();
  PWAEngine.init();
  AndroidPWAEngine.init();
  SelfHealingSupervisor.start();
  bootEngine(getWispList());
  WorkerPoolEngine.init();
  restoreTabs();
  try{
    const qp = new URLSearchParams(location.search);
    if(qp.get('incognito') === '1'){
      state.incognito = true;
      if(typeof applyTheme === 'function') applyTheme();
    }
    const sharedRaw = qp.get('url') || qp.get('text') || '';
    if(sharedRaw){
      const m = sharedRaw.match(/https?:\/\/[^\s]+/i);
      const targetUrl = m ? m[0] : (sharedRaw.includes('.') ? ('https://' + sharedRaw.trim()) : '');
      if(targetUrl && typeof newTab === 'function') newTab(targetUrl);
    }
    if(qp.has('url') || qp.has('text') || qp.has('title') || qp.has('incognito')){
      history.replaceState(null, '', location.pathname);
    }
  }catch(_){}
  SessionHarVault.init();
  const tpSearch = document.getElementById('tp-country-search');
  if(tpSearch) tpSearch.addEventListener('input', () => updateProxyDropdown());
  WasmDB.init().then(()=>{
    renderBookmarksBar();
    updateDownloadsBadge();
  }).catch(()=>{});
}
init();
