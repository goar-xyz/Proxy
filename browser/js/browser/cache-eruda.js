"use strict";

/* ===================== FRESH SESSION CACHE CLEANER & FAST CACHE MANAGER ===================== */
const FreshSessionCacheEngine = window.FreshSessionCacheEngine = {
  lastClearedAt: 0,
  clearedOnBoot: false,

  clearCache(opts = {}){
    try{
      // 1. Revoke & clear script blob cache
      if(typeof _scriptBlobCache !== 'undefined' && _scriptBlobCache){
        _scriptBlobCache.forEach(bUrl => { try{ URL.revokeObjectURL(bUrl); }catch(_){} });
        _scriptBlobCache.clear();
      }
      // 2. Clear per-tab bfCache & transient stream buffers
      if(typeof state !== 'undefined' && state && state.tabs){
        state.tabs.forEach(t => {
          if(t && t.bfCache) t.bfCache.clear();
          if(t && t.blobUrl){ try{ URL.revokeObjectURL(t.blobUrl); }catch(_){} t.blobUrl = null; }
        });
      }
      // 3. Clear WasmDB HTTP cache table without touching bookmarks/cookies
      if(typeof WasmDB !== 'undefined' && WasmDB && WasmDB.db){
        try{ WasmDB.db.run('DELETE FROM cache'); }catch(_){}
      }
      // 4. Clear stale localStorage cache entries (and stale tab snapshots on fresh session boot)
      const transientKeys = ['proxies.cache', 'proxies.at', 'proxies.meta', 'proxies.results'];
      if(opts.isFreshSession){
        transientKeys.push('tabs', 'tabsActiveIdx');
      }
      transientKeys.forEach(k => {
        try{ localStorage.removeItem(k); }catch(_){}
        if(typeof _storeMem !== 'undefined') _storeMem.delete(k);
      });
      // 5. Clear browser CacheStorage API
      if(typeof caches !== 'undefined' && caches && typeof caches.keys === 'function'){
        caches.keys().then(keys => keys.forEach(k => caches.delete(k))).catch(() => {});
      }
      // 6. Reset Worker & WorkerPool HTTP session pools
      if(typeof WorkerPoolEngine !== 'undefined'){
        WorkerPoolEngine.broadcastToPool({ t: 'clear-cache' });
      }else if(typeof state !== 'undefined' && state && state.worker){
        try{ state.worker.postMessage({ t: 'clear-cache' }); }catch(_){}
      }
      this.lastClearedAt = Date.now();
      const sub = document.getElementById('cache-status-sub');
      if(sub){
        sub.textContent = opts.isFreshSession
          ? 'Cache automatically cleared for this fresh session (0 B cached)'
          : 'Cache cleared just now (0 B cached)';
      }
      return true;
    }catch(_){
      return false;
    }
  },

  runOnFreshSessionBoot(){
    try{
      let isFresh = true;
      try{
        if(window.sessionStorage && sessionStorage.getItem('__pb_fresh_session_active') === '1'){
          isFresh = false;
        }else if(window.sessionStorage){
          sessionStorage.setItem('__pb_fresh_session_active', '1');
        }
      }catch(_){ isFresh = true; }

      if(isFresh){
        this.clearedOnBoot = true;
        this.clearCache({ isFreshSession: true });
      }
    }catch(_){}
  }
};
window.clearBrowserCache = (opts) => FreshSessionCacheEngine.clearCache(opts);

const clearCacheBtn = document.getElementById('set-clear-cache');
if(clearCacheBtn){
  clearCacheBtn.onclick = () => {
    FreshSessionCacheEngine.clearCache({ isFreshSession: false });
  };
}

const harDlBtn = document.getElementById('session-har-download-btn');
if(harDlBtn){
  harDlBtn.onclick = () => {
    SessionHarVault.downloadSessionHar();
  };
}

$('#session-export-btn').onclick = () => {
  SessionHarVault.saveCurrentSession();
  SessionHarVault.renderSessionsList();
  SessionHarVault.downloadSessionHar();
};

$('#session-file-input').onchange = (e) => {
  const file = e.target.files[0]; if(!file) return;
  const r = new FileReader();
  r.onload = () => {
    try{
      const parsed = JSON.parse(r.result);
      const res = SessionHarVault.loadSessionBundle(parsed);
      showError('Session & HAR Restored', `Loaded Session UUID ${res.sessionUuid} (${res.entryCount} HAR entries).`);
    }catch(err){
      showError('Restore Error', String(err.message || err));
    }
    e.target.value = '';
  };
  r.readAsText(file);
};
