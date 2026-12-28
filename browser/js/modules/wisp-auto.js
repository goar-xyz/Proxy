"use strict";

/* ===================== MODULE: PB.WispAuto (Automated Zero-Config Wisp Health Racing) ===================== */
PB.register('WispAuto', {
  bestWisp: null,
  probing: false,

  async pingWs(url, timeoutMs = 2800){
    if(/^https:\/\//i.test(url) && typeof WebTransport !== 'undefined'){
      const t0 = performance.now();
      try{
        const wt = new WebTransport(url);
        const timer = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs));
        await Promise.race([wt.ready, timer]);
        try{ wt.close(); }catch(_){}
        return { url, ok: true, ms: Math.round(performance.now() - t0), proto: 'WebTransport-H3' };
      }catch(_){ return { url, ok: false, ms: 9999 }; }
    }
    if(typeof WebSocketStream !== 'undefined'){
      const t0 = performance.now();
      try{
        const wss = new WebSocketStream(url);
        const timer = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs));
        await Promise.race([wss.opened, timer]);
        try{ wss.close(); }catch(_){}
        return { url, ok: true, ms: Math.round(performance.now() - t0), proto: 'WebSocketStream' };
      }catch(_){ /* fall through to classic WebSocket probe */ }
    }
    return new Promise((resolve) => {
      const t0 = performance.now();
      let done = false;
      try{
        const ws = new WebSocket(url);
        const timer = setTimeout(() => {
          if(done) return; done = true;
          try{ ws.close(); }catch(_){}
          resolve({ url, ok: false, ms: 9999 });
        }, timeoutMs);
        ws.onopen = () => {
          if(done) return; done = true;
          clearTimeout(timer);
          try{ ws.close(); }catch(_){}
          resolve({ url, ok: true, ms: Math.round(performance.now() - t0) });
        };
        ws.onerror = () => {
          if(done) return; done = true;
          clearTimeout(timer);
          resolve({ url, ok: false, ms: 9999 });
        };
      }catch(_){
        resolve({ url, ok: false, ms: 9999 });
      }
    });
  },

  async selectFastest(){
    if(this.probing) return this.bestWisp;
    this.probing = true;
    try{
      const candidates = getWispList();
      const results = await Promise.all(candidates.map(u => this.pingWs(u, 2800)));
      const healthy = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms);
      if(healthy.length){
        this.bestWisp = healthy[0].url;
        state.wispUrl = this.bestWisp;
        if(typeof WorkerPoolEngine !== 'undefined' && WorkerPoolEngine.broadcastToPool){
          WorkerPoolEngine.broadcastToPool({ t: 'set-wisp', wisp: this.bestWisp });
        }else if(state.worker){
          state.worker.postMessage({ t: 'set-wisp', wisp: this.bestWisp });
        }
        if(PB.ScramjetSW && PB.ScramjetSW.ready){
          PB.ScramjetSW.updateWisp(this.bestWisp);
        }
      }
    }catch(_){}
    this.probing = false;
    return this.bestWisp;
  },

  startPeriodicFailover(intervalMs = 90000){
    if(this._failoverTimer) return;
    this._failoverTimer = setInterval(async () => {
      try{
        const cur = state.wispUrl || this.bestWisp;
        if(!cur) return;
        const probe = await this.pingWs(cur, 2800);
        if(!probe.ok || probe.ms > 2400){
          await this.selectFastest();
        }
      }catch(_){}
    }, intervalMs);
  }
});
