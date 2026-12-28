"use strict";

/* ===================== MODULE: PB.AutoArchive (Local All-Instance Raw Session Vault + ZIP Export) ===================== */
PB.register('AutoArchive', {
  dbName: 'pb_raw_sessions_v1',
  storeName: 'sessions',
  db: null,
  timer: null,

  openDB(){
    if(this.db) return Promise.resolve(this.db);
    return new Promise((resolve, reject) => {
      try{
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if(!d.objectStoreNames.contains(this.storeName)){
            d.createObjectStore(this.storeName, { keyPath: 'sessionUuid' });
          }
        };
        req.onsuccess = () => { this.db = req.result; resolve(this.db); };
        req.onerror = () => reject(req.error);
      }catch(e){ reject(e); }
    });
  },

  async signSnapshot(bundle){
    if(!bundle || bundle.sessionUuid === '__pb_ecdsa_keypair__') return bundle;
    if(window.PB && PB.Crypto){
      const integrity = await PB.Crypto.signObject({
        sessionUuid: bundle.sessionUuid,
        updatedAt: bundle.updatedAt || Date.now(),
        tabCount: Array.isArray(bundle.tabs) ? bundle.tabs.length : 0
      }, this.openDB(), this.storeName);
      if(integrity) bundle.integrity = integrity;
    }
    return bundle;
  },

  async saveRawSession(bundle){
    if(!bundle || !bundle.sessionUuid) return;
    try{
      await this.signSnapshot(bundle);
      if(window.PB && PB.VirtualFS){
        PB.VirtualFS.writeFile('/sessions/' + bundle.sessionUuid + '.json', JSON.stringify(bundle)).catch(()=>{});
      }
      const d = await this.openDB();
      await new Promise((resolve, reject) => {
        const tx = d.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).put(bundle);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }catch(_){}
  },

  async getAllRawSessions(){
    try{
      const d = await this.openDB();
      return await new Promise((resolve) => {
        const tx = d.transaction(this.storeName, 'readonly');
        const req = tx.objectStore(this.storeName).getAll();
        req.onsuccess = () => resolve((req.result || []).filter(r => r && r.sessionUuid !== '__pb_ecdsa_keypair__'));
        req.onerror = () => resolve([]);
      });
    }catch(_){ return []; }
  },

  async captureNow(){
    if(typeof SessionHarVault === 'undefined' || state.incognito) return null;
    try{
      const bundle = SessionHarVault.buildBundle();
      if(!bundle || !bundle.sessionUuid) return null;
      await this.saveRawSession(bundle);
      this.updateStatusUI();
      return bundle;
    }catch(_){ return null; }
  },

  async exportAllSessionsZip(){
    try{
      await this.captureNow();
      const all = await this.getAllRawSessions();
      if(!all.length){ showError('No Sessions', 'No raw session data captured yet.'); return; }
      await PB.LazyLibs.ensureJSZip();
      const zip = new JSZip();
      const folder = zip.folder('sessions');
      all.forEach(s => {
        const day = new Date(s.updatedAt || Date.now()).toISOString().slice(0, 10);
        folder.file(`${day}_${s.sessionUuid}.har.json`, JSON.stringify(s, null, 2));
      });
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      downloadFile(`proxy_browser_sessions_${new Date().toISOString().slice(0,10)}.zip`, blob, 'application/zip');
    }catch(err){
      showError('Export Failed', String(err && err.message || err));
    }
  },

  async updateStatusUI(){
    const el = document.getElementById('local-archive-status-sub');
    if(!el) return;
    const all = await this.getAllRawSessions();
    el.textContent = `${all.length} raw session(s) archived locally in IndexedDB & OPFS`;
  },

  init(){
    this.updateStatusUI();
    if(this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => { this.captureNow(); }, 20000);
    document.addEventListener('visibilitychange', () => {
      if(document.visibilityState === 'hidden') this.captureNow();
    });
    window.addEventListener('pagehide', () => { this.captureNow(); });
  }
});
