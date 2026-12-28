"use strict";

/* ===================== MULTI-WORKER POOL ENGINE (PARALLEL SUBRESOURCE, CRASH RECOVERY & TRANSFERABLE BUFFERS) ===================== */
const WorkerPoolEngine = window.WorkerPoolEngine = {
  poolSize: ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || Math.min(window.innerWidth || 9999, window.screen?.width || 9999) <= 680) ? 1 : Math.min(3, Math.max(2, Number(navigator.hardwareConcurrency) ? Math.floor(navigator.hardwareConcurrency / 2) : 2)),
  MAX_REQ_PER_WORKER: 250,
  netWorkers: [],
  inFlightCounts: [],
  reqCounts: [],
  reqWorkerMap: new Map(),
  computeWorker: null,
  computeCallbacks: new Map(),
  computeSeq: 1,
  ready: false,

  collectTransferables(obj, seen = new Set()){
    const out = [];
    const scan = (val) => {
      if(!val || typeof val !== 'object') return;
      if(val instanceof ArrayBuffer){
        if(!seen.has(val)){ seen.add(val); out.push(val); }
        return;
      }
      if(ArrayBuffer.isView(val) && val.buffer instanceof ArrayBuffer){
        if(!seen.has(val.buffer)){ seen.add(val.buffer); out.push(val.buffer); }
        return;
      }
      if(Array.isArray(val)){
        for(let i = 0; i < val.length; i++) scan(val[i]);
        return;
      }
      if(Object.prototype.toString.call(val) === '[object Object]'){
        const keys = Object.keys(val);
        for(let i = 0; i < keys.length; i++) scan(val[keys[i]]);
      }
    };
    scan(obj);
    return out;
  },

  postWithTransfer(worker, payload){
    if(!worker) return;
    const xfer = this.collectTransferables(payload);
    if(xfer.length){
      try{ worker.postMessage(payload, xfer); return; }catch(_){}
    }
    worker.postMessage(payload);
  },

  failPendingForWorker(worker, reason = 'Worker crashed; recovered automatically'){
    if(!worker) return;
    for(const [reqId, owner] of Array.from(this.reqWorkerMap.entries())){
      if(owner === worker){
        this.reqWorkerMap.delete(reqId);
        const cb = state.proxyFetchCallbacks && state.proxyFetchCallbacks.get(reqId);
        if(cb){
          state.proxyFetchCallbacks.delete(reqId);
          try{ cb({ t: 'proxy-fetch-res', id: reqId, error: reason }); }catch(_){}
        }
      }
    }
  },

  recycleWorker(idx, reason = 'Worker recycled'){
    const oldW = this.netWorkers[idx];
    if(oldW){
      this.failPendingForWorker(oldW, reason);
      try{ oldW.terminate(); }catch(_){}
    }
    this.inFlightCounts[idx] = 0;
    this.reqCounts[idx] = 0;
    this.spawnNetWorker(idx);
  },

  spawnNetWorker(idx){
    const wispList = getWispList();
    const primaryWisp = wispList[0] || 'wss://wisp.mercurywork.shop/';
    const w = createWorker();
    this.inFlightCounts[idx] = 0;
    this.reqCounts[idx] = 0;

    w.onmessage = (e) => {
      const m = e.data;
      if(!m) return;
      if(m.t === 'cookies-updated'){
        if(!state.incognito){
          const pid = m.profileId || 'default';
          if(window.PB && PB.Profiles){
            PB.Profiles.setCookies(pid, m.cookies || []);
            PB.Profiles.renderUI();
          }
          if(pid === (state.activeProfileId || 'default')){
            state.cookieJar = m.cookies || [];
            persistCookieJar();
            renderCookies();
          }
        }
        return;
      }
      if(m.t === 'proxy-fetch-res'){
        this.inFlightCounts[idx] = Math.max(0, (this.inFlightCounts[idx] || 1) - 1);
        this.reqCounts[idx] = (this.reqCounts[idx] || 0) + 1;
        this.reqWorkerMap.delete(m.id);
        const cb = state.proxyFetchCallbacks.get(m.id);
        if(cb){
          state.proxyFetchCallbacks.delete(m.id);
          cb(m);
        }
        if(this.inFlightCounts[idx] === 0 && this.reqCounts[idx] >= this.MAX_REQ_PER_WORKER){
          this.recycleWorker(idx, 'Worker recycled');
        }
        return;
      }
    };

    const handleCrash = () => {
      if(this.netWorkers[idx] !== w) return;
      this.recycleWorker(idx, 'Worker crashed; recovered automatically');
    };
    w.onerror = handleCrash;
    w.onmessageerror = handleCrash;

    w.postMessage({
      t: 'init',
      lib: ENGINE.libcurlCdn,
      libm: ENGINE.libcurlMjs,
      epoxy: ENGINE.epoxyMjs,
      wisp: primaryWisp,
      wisps: wispList,
      probes: [],
      skipProbe: true,
      noSsl: Boolean(state.settings && state.settings.noSsl),
      cookies: state.cookieJar
    });
    this.netWorkers[idx] = w;
    return w;
  },

  spawnComputeWorker(){
    const computeCode = `
      self.onmessage = async (e) => {
        const d = e.data;
        if(!d || !d.id) return;
        try {
          if(d.op === 'sha256'){
            let hex = '';
            if(self.crypto && self.crypto.subtle && typeof self.crypto.subtle.digest === 'function'){
              const buf = new TextEncoder().encode(String(d.input || ''));
              const hashBuf = await self.crypto.subtle.digest('SHA-256', buf);
              hex = Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
            }else{
              const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
              const H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
              const bytes=new TextEncoder().encode(String(d.input||''));
              const l=bytes.length,bitLen=l*8,padLen=((l+9+63)&~63);
              const buf=new Uint8Array(padLen);buf.set(bytes);buf[l]=0x80;
              const dv=new DataView(buf.buffer);dv.setUint32(padLen-4,bitLen>>>0,false);dv.setUint32(padLen-8,Math.floor(bitLen/0x100000000),false);
              const W=new Uint32Array(64),rotr=(n,x)=>((x>>>n)|(x<<(32-n)));
              for(let i=0;i<padLen;i+=64){
                for(let t=0;t<16;t++)W[t]=dv.getUint32(i+t*4,false);
                for(let t=16;t<64;t++){const s0=rotr(7,W[t-15])^rotr(18,W[t-15])^(W[t-15]>>>3),s1=rotr(17,W[t-2])^rotr(19,W[t-2])^(W[t-2]>>>10);W[t]=(W[t-16]+s0+W[t-7]+s1)>>>0;}
                let a=H[0],b=H[1],c=H[2],dd=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
                for(let t=0;t<64;t++){const S1=rotr(6,e)^rotr(11,e)^rotr(25,e),ch=(e&f)^(~e&g),t1=(h+S1+ch+K[t]+W[t])>>>0,S0=rotr(2,a)^rotr(13,a)^rotr(22,a),maj=(a&b)^(a&c)^(b&c),t2=(S0+maj)>>>0;h=g;g=f;f=e;e=(dd+t1)>>>0;dd=c;c=b;b=a;a=(t1+t2)>>>0;}
                H[0]=(H[0]+a)>>>0;H[1]=(H[1]+b)>>>0;H[2]=(H[2]+c)>>>0;H[3]=(H[3]+dd)>>>0;H[4]=(H[4]+e)>>>0;H[5]=(H[5]+f)>>>0;H[6]=(H[6]+g)>>>0;H[7]=(H[7]+h)>>>0;
              }
              hex=H.map(v=>(v>>>0).toString(16).padStart(8,'0')).join('');
            }
            self.postMessage({ id: d.id, ok: true, result: hex });
          } else if(d.op === 'eval-task'){
            const fn = new Function('payload', d.code);
            const res = await fn(d.payload);
            const xfer = (res instanceof ArrayBuffer) ? [res] : (ArrayBuffer.isView(res) ? [res.buffer] : []);
            self.postMessage({ id: d.id, ok: true, result: res }, xfer);
          } else {
            self.postMessage({ id: d.id, ok: true, result: d.payload });
          }
        } catch(err) {
          self.postMessage({ id: d.id, ok: false, error: String(err && err.message || err) });
        }
      };
    `;
    const blobUrl = URL.createObjectURL(new Blob([computeCode], { type: 'application/javascript' }));
    const cw = new Worker(blobUrl);
    try{ URL.revokeObjectURL(blobUrl); }catch(_){}
    cw.onmessage = (e) => {
      const d = e.data;
      if(d && this.computeCallbacks.has(d.id)){
        const { resolve, reject } = this.computeCallbacks.get(d.id);
        this.computeCallbacks.delete(d.id);
        if(d.ok) resolve(d.result);
        else reject(new Error(d.error || 'Compute worker error'));
      }
    };
    const handleComputeCrash = () => {
      for(const [id, cbs] of Array.from(this.computeCallbacks.entries())){
        this.computeCallbacks.delete(id);
        try{ cbs.reject(new Error('Compute worker crashed; restarted')); }catch(_){}
      }
      try{ cw.terminate(); }catch(_){}
      if(this.computeWorker === cw){
        this.computeWorker = this.spawnComputeWorker();
      }
    };
    cw.onerror = handleComputeCrash;
    cw.onmessageerror = handleComputeCrash;
    this.computeWorker = cw;
    return cw;
  },

  init(){
    if(this.ready) return;
    try{
      this.netWorkers = [];
      for(let i = 0; i < this.poolSize; i++){
        this.spawnNetWorker(i);
      }
      this.spawnComputeWorker();
      this.ready = true;
    }catch(_){}
  },

  selectLeastLoadedWorker(){
    if(!this.netWorkers.length) return state.worker;
    let bestIdx = 0;
    let bestLoad = this.inFlightCounts[0] || 0;
    for(let i = 1; i < this.netWorkers.length; i++){
      const load = this.inFlightCounts[i] || 0;
      if(load < bestLoad){
        bestLoad = load;
        bestIdx = i;
      }
    }
    this.inFlightCounts[bestIdx] = (this.inFlightCounts[bestIdx] || 0) + 1;
    return this.netWorkers[bestIdx];
  },

  dispatchSubresource(payload){
    if(!this.ready) this.init();
    if(state.worker && state.worker.postMessage !== Worker.prototype.postMessage){
      this.postWithTransfer(state.worker, payload);
      return;
    }
    const w = this.selectLeastLoadedWorker() || state.worker;
    if(w){
      if(payload && payload.id) this.reqWorkerMap.set(payload.id, w);
      this.postWithTransfer(w, payload);
    }
  },

  broadcastToPool(msg){
    if(state.worker){
      try{ state.worker.postMessage(msg); }catch(_){}
    }
    this.netWorkers.forEach(w => {
      try{ w.postMessage(msg); }catch(_){}
    });
  },

  runCompute(op, payload, code = ''){
    if(!this.ready) this.init();
    if(!this.computeWorker) return Promise.reject(new Error('Compute worker unavailable'));
    const id = this.computeSeq++;
    return new Promise((resolve, reject) => {
      this.computeCallbacks.set(id, { resolve, reject });
      this.postWithTransfer(this.computeWorker, { id, op, input: payload, payload, code });
    });
  }
};
