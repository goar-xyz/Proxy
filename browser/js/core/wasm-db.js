"use strict";

/* ===================== SQLITE WASM DATABASE (sql.js + IndexedDB) ===================== */
const WasmDB = {
  SQL: null,
  db: null,
  ready: false,
  saveTimer: null,
  idbName: '__proxy_browser_wasm_db_v17',
  idbStore: 'sqlite_dump',

  openIDB(){
    return new Promise((resolve,reject)=>{
      try{
        const req=indexedDB.open(this.idbName,1);
        req.onupgradeneeded=()=>{
          const db=req.result;
          if(!db.objectStoreNames.contains(this.idbStore))db.createObjectStore(this.idbStore);
        };
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      }catch(e){reject(e);}
    });
  },
  async loadBytesFromIDB(){
    try{
      const idb=await this.openIDB();
      return await new Promise((resolve,reject)=>{
        const tx=idb.transaction(this.idbStore,'readonly');
        const req=tx.objectStore(this.idbStore).get('main');
        req.onsuccess=()=>resolve(req.result||null);
        req.onerror=()=>reject(req.error);
      });
    }catch(e){return null;}
  },
  async saveBytesToIDB(bytes){
    try{
      const idb=await this.openIDB();
      await new Promise((resolve,reject)=>{
        const tx=idb.transaction(this.idbStore,'readwrite');
        tx.objectStore(this.idbStore).put(bytes,'main');
        tx.oncomplete=()=>resolve();
        tx.onerror=()=>reject(tx.error);
      });
    }catch(e){}
  },
  schedulePersist(){
    if(!this.ready||!this.db)return;
    clearTimeout(this.saveTimer);
    this.saveTimer=setTimeout(()=>{
      const runExport=()=>{try{const data=this.db.export();this.saveBytesToIDB(data);this.updateStatusUI();}catch(e){}};
      if(typeof requestIdleCallback==='function')requestIdleCallback(runExport,{timeout:2000});else runExport();
    },2500);
  },
  async init(){
    if(this.ready)return;
    if(typeof initSqlJs!=='function'){
            const det=$('#db-detail-status');
      if(det)det.textContent='Local storage active';
      return;
    }
    try{
      this.SQL=await initSqlJs({
        locateFile:file=>`https://cdn.jsdelivr.net/npm/sql.js@1.12.0/dist/${file}`
      });
      const savedBytes=await this.loadBytesFromIDB();
      if(savedBytes&&savedBytes.byteLength){
        this.db=new this.SQL.Database(new Uint8Array(savedBytes));
      }else{
        this.db=new this.SQL.Database();
      }
      this.createSchema();
      this.hydrateFromDB();
      this.ready=true;
      this.schedulePersist();
      this.updateStatusUI();
      renderBookmarksBar();
      updateDownloadsBadge();
    }catch(err){
      this.ready=false;
      const det=$('#db-detail-status');
      if(det)det.textContent='Local storage active';
    }
  },
  createSchema(){
    this.db.run(`
      CREATE TABLE IF NOT EXISTS kv (
        k TEXT PRIMARY KEY,
        v TEXT,
        updated_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL,
        title TEXT,
        ts INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL,
        title TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cookies (
        domain TEXT NOT NULL,
        name TEXT NOT NULL,
        value TEXT,
        path TEXT NOT NULL DEFAULT '/',
        expires INTEGER,
        httpOnly INTEGER DEFAULT 0,
        secure INTEGER DEFAULT 0,
        sameSite TEXT DEFAULT 'Lax',
        PRIMARY KEY (domain, name, path)
      );
      CREATE TABLE IF NOT EXISTS downloads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filename TEXT NOT NULL,
        url TEXT,
        mime TEXT,
        size INTEGER DEFAULT 0,
        ts INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cache (
        url TEXT PRIMARY KEY,
        ctype TEXT,
        body TEXT,
        status INTEGER,
        ts INTEGER
      );
      CREATE TABLE IF NOT EXISTS wasi_fs (
        path TEXT PRIMARY KEY,
        content TEXT,
        updated_at INTEGER
      );
    `);
  },
  hydrateFromDB(){
    try{
      const hCount=this.scalar('SELECT COUNT(*) FROM history');
      if(hCount===0&&state.history.length){
        state.history.forEach(h=>this.insertHistory(h.url,h.title,h.ts,false));
      }else if(hCount>0){
        state.history=this.queryAll('SELECT url, title, ts FROM history ORDER BY ts DESC LIMIT 400');
      }
      const bCount=this.scalar('SELECT COUNT(*) FROM bookmarks');
      if(bCount===0&&state.bookmarks.length){
        state.bookmarks.forEach(b=>this.insertBookmark(b.url,b.title,false));
      }else if(bCount>0){
        state.bookmarks=this.queryAll('SELECT url, title FROM bookmarks ORDER BY id ASC');
      }
      const cCount=this.scalar('SELECT COUNT(*) FROM cookies');
      if(cCount===0&&state.cookieJar.length){
        this.syncCookies(state.cookieJar,false);
      }else if(cCount>0){
        state.cookieJar=this.queryAll('SELECT domain, name, value, path, expires, httpOnly, secure, sameSite FROM cookies').map(r=>({
          ...r,httpOnly:!!r.httpOnly,secure:!!r.secure
        }));
        if(typeof WorkerPoolEngine!=='undefined'&&WorkerPoolEngine.broadcastToPool)WorkerPoolEngine.broadcastToPool({t:'set-cookies',cookies:state.cookieJar});else if(state.worker)state.worker.postMessage({t:'set-cookies',cookies:state.cookieJar});
      }
      const dCount=this.scalar('SELECT COUNT(*) FROM downloads');
      if(dCount>0){
        const dbDls=this.queryAll('SELECT id, filename, url, mime, size, ts FROM downloads ORDER BY ts DESC LIMIT 100');
        state.downloads=dbDls.map(d=>({...d,blobUrl:null}));
      }
      const kvRows=this.queryAll('SELECT k, v FROM kv');
      kvRows.forEach(r=>{
        if(r.k&&r.v!==undefined){
          try{localStorage.setItem(r.k,r.v);}catch(_){}
        }
      });
      const fsRows=this.queryAll('SELECT path, content FROM wasi_fs');
      if(fsRows.length&&window.WasiWebKitEngine){
        fsRows.forEach(r=>{if(r.path)window.WasiWebKitEngine.memfs.set(r.path,r.content||'');});
      }else if(window.WasiWebKitEngine){
        window.WasiWebKitEngine.memfs.forEach((content,path)=>this.putWasiFile(path,content,false));
      }
    }catch(e){}
  },
  scalar(sql,params=[]){
    if(!this.db)return 0;
    const stmt=this.db.prepare(sql);
    stmt.bind(params);
    let val=0;
    if(stmt.step()){const row=stmt.get();val=row[0];}
    stmt.free();
    return val;
  },
  queryAll(sql,params=[]){
    if(!this.db)return [];
    const stmt=this.db.prepare(sql);
    stmt.bind(params);
    const out=[];
    while(stmt.step())out.push(stmt.getAsObject());
    stmt.free();
    return out;
  },
  setKV(k,v){
    if(!this.db)return;
    try{
      this.db.run('INSERT OR REPLACE INTO kv (k, v, updated_at) VALUES (?, ?, ?)',[k,JSON.stringify(v),Date.now()]);
      this.schedulePersist();
    }catch(e){}
  },
  delKV(k){
    if(!this.db)return;
    try{
      this.db.run('DELETE FROM kv WHERE k = ?',[k]);
      this.schedulePersist();
    }catch(e){}
  },
  insertHistory(url,title,ts=Date.now(),persist=true){
    if(!this.db)return;
    try{
      this.db.run('INSERT INTO history (url, title, ts) VALUES (?, ?, ?)',[url,title||url,ts]);
      this.db.run('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY ts DESC LIMIT 400)');
      if(persist)this.schedulePersist();
    }catch(e){}
  },
  deleteHistoryItem(ts,url){
    if(!this.db)return;
    try{
      this.db.run('DELETE FROM history WHERE ts = ? AND url = ?',[ts,url]);
      this.schedulePersist();
    }catch(e){}
  },
  clearHistory(){
    if(!this.db)return;
    try{this.db.run('DELETE FROM history');this.schedulePersist();}catch(e){}
  },
  insertBookmark(url,title,persist=true){
    if(!this.db)return;
    try{
      this.db.run('INSERT INTO bookmarks (url, title, created_at) VALUES (?, ?, ?)',[url,title||url,Date.now()]);
      if(persist)this.schedulePersist();
    }catch(e){}
  },
  syncBookmarks(list){
    if(!this.db)return;
    try{
      this.db.run('DELETE FROM bookmarks');
      const now=Date.now();
      list.forEach(b=>this.db.run('INSERT INTO bookmarks (url, title, created_at) VALUES (?, ?, ?)',[b.url,b.title||b.url,now]));
      this.schedulePersist();
    }catch(e){}
  },
  syncCookies(jar,persist=true){
    if(!this.db)return;
    try{
      this.db.run('DELETE FROM cookies');
      jar.forEach(c=>{
        this.db.run(
          'INSERT OR REPLACE INTO cookies (domain, name, value, path, expires, httpOnly, secure, sameSite) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [c.domain||'',c.name||'',String(c.value??''),c.path||'/',c.expires||null,c.httpOnly?1:0,c.secure?1:0,c.sameSite||'Lax']
        );
      });
      if(persist)this.schedulePersist();
    }catch(e){}
  },
  insertDownload(filename,url,mime,size,ts=Date.now()){
    if(!this.db)return;
    try{
      this.db.run('INSERT INTO downloads (filename, url, mime, size, ts) VALUES (?, ?, ?, ?, ?)',[filename,url||'',mime||'application/octet-stream',size||0,ts]);
      this.schedulePersist();
    }catch(e){}
  },
  clearDownloads(){
    if(!this.db)return;
    try{this.db.run('DELETE FROM downloads');this.schedulePersist();}catch(e){}
  },
  putCache(url,ctype,body,status=200){
    return;
    try{
      this.db.run('INSERT OR REPLACE INTO cache (url, ctype, body, status, ts) VALUES (?, ?, ?, ?, ?)',[url,ctype||'text/html',body,status,Date.now()]);
      this.db.run('DELETE FROM cache WHERE url NOT IN (SELECT url FROM cache ORDER BY ts DESC LIMIT 35)');
      this.schedulePersist();
    }catch(e){}
  },
  getCache(url, maxAgeMs = 5 * 60 * 1000){
    if(!this.db||!url)return null;
    try{
      const rows=this.queryAll('SELECT url, ctype, body, status, ts FROM cache WHERE url = ?',[url]);
      if(!rows.length) return null;
      const r = rows[0];
      if(maxAgeMs > 0 && r.ts && (Date.now() - r.ts > maxAgeMs)){
        this.db.run('DELETE FROM cache WHERE url = ?', [url]);
        return null;
      }
      return r;
    }catch(e){return null;}
  },
  putWasiFile(path,content,persist=true){
    if(!this.db||!path)return;
    try{
      this.db.run('INSERT OR REPLACE INTO wasi_fs (path, content, updated_at) VALUES (?, ?, ?)',[path,String(content??''),Date.now()]);
      if(persist)this.schedulePersist();
    }catch(e){}
  },
  clearAll(){
    if(!this.db)return;
    try{
      this.db.run('DELETE FROM history; DELETE FROM bookmarks; DELETE FROM cookies; DELETE FROM downloads; DELETE FROM cache; DELETE FROM kv; DELETE FROM wasi_fs;');
      this.schedulePersist();
    }catch(e){}
  },
  updateStatusUI(){
    const det=$('#db-detail-status');
    if(!det)return;
    const wasiTag=(window.WasiWebKitEngine&&window.WasiWebKitEngine.ready)?'WASI + WebKit WebView WASM active':'WebKit WebView active';
    if(!this.ready||!this.db){
      det.textContent=`${wasiTag} · Local storage active`;
      return;
    }
    const h=this.scalar('SELECT COUNT(*) FROM history');
    const b=this.scalar('SELECT COUNT(*) FROM bookmarks');
    const c=this.scalar('SELECT COUNT(*) FROM cookies');
    const d=this.scalar('SELECT COUNT(*) FROM downloads');
    det.textContent=`${wasiTag} · SQLite WASM (${h} history, ${b} bookmarks, ${c} cookies, ${d} downloads)`;
  }
};

/* Lightweight storage/runtime compatibility shim */
