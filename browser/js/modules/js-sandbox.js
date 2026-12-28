"use strict";

/* ===================== MODULE: PB.JsSandbox (Chromium androidx.javascriptengine / js_sandbox Isolate) ===================== */
PB.register('JsSandbox', {
  isolates: new Map(),
  nextId: 1,

  isSupported(){
    return typeof Worker === 'function' && typeof Blob === 'function';
  },

  createIsolate(opts = {}){
    if(!this.isSupported()) throw new Error('WebWorker JsSandbox unsupported');
    const id = 'iso_' + (this.nextId++);
    const maxHeapBytes = Number(opts.maxHeapSizeBytes) || (32 * 1024 * 1024);
    const defaultTimeoutMs = Number(opts.timeoutMs) || 3500;
    const profileId = opts.profileId || (typeof state !== 'undefined' && state.activeProfileId) || 'default';
    const namedData = new Map();

    const workerCode = `
      "use strict";
      const __namedData = Object.create(null);
      try { self.importScripts = undefined; } catch(_) {}
      try { self.WebSocket = undefined; } catch(_) {}
      try { self.indexedDB = undefined; } catch(_) {}
      self.onmessage = async (ev) => {
        const msg = ev.data || {};
        if(msg.t === 'provide'){
          __namedData[String(msg.name || '')] = msg.data;
          self.postMessage({ t: 'provided', id: msg.id });
          return;
        }
        if(msg.t === 'eval'){
          try{
            if(self.performance && performance.memory && performance.memory.usedJSHeapSize > ${maxHeapBytes}){
              throw new Error('MemoryLimitExceededException: heap exceeded ${maxHeapBytes} bytes');
            }
            const fn = new Function('namedData', '"use strict"; return (async () => { ' + String(msg.code || '') + ' })();');
            const res = await fn(__namedData);
            let out = res;
            try{ out = JSON.stringify(res); }catch(_){ out = String(res); }
            self.postMessage({ t: 'eval-res', id: msg.id, ok: true, result: out });
          }catch(err){
            self.postMessage({ t: 'eval-res', id: msg.id, ok: false, error: String(err && err.message || err) });
          }
        }
      };
    `;

    const blobUrl = URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' }));
    let worker = new Worker(blobUrl);
    let closed = false;
    let seq = 1;
    const pending = new Map();

    worker.onmessage = (ev) => {
      const m = ev.data || {};
      const cb = pending.get(m.id);
      if(!cb) return;
      pending.delete(m.id);
      clearTimeout(cb.timer);
      if(m.t === 'provided') cb.resolve(true);
      else if(m.ok) cb.resolve(m.result);
      else cb.reject(new Error(m.error || 'EvaluationFailedException'));
    };

    worker.onerror = (err) => {
      pending.forEach(p => { clearTimeout(p.timer); p.reject(new Error(err.message || 'IsolateTerminatedException')); });
      pending.clear();
    };

    const isolate = {
      id,
      profileId,
      maxHeapSizeBytes: maxHeapBytes,
      provideNamedData(name, data){
        if(closed) return Promise.reject(new Error('Isolate closed'));
        namedData.set(name, data);
        return new Promise((resolve, reject) => {
          const rid = seq++;
          const timer = setTimeout(() => { pending.delete(rid); reject(new Error('provideNamedData timeout')); }, defaultTimeoutMs);
          pending.set(rid, { resolve, reject, timer });
          worker.postMessage({ t: 'provide', id: rid, name, data });
        });
      },
      evaluateJavaScriptAsync(code, timeoutMs){
        if(closed) return Promise.reject(new Error('Isolate closed'));
        const ms = Number(timeoutMs) || defaultTimeoutMs;
        return new Promise((resolve, reject) => {
          const rid = seq++;
          const timer = setTimeout(() => {
            pending.delete(rid);
            isolate.close();
            reject(new Error('JavaScriptIsolate timeout (' + ms + 'ms) — isolate terminated'));
          }, ms);
          pending.set(rid, { resolve, reject, timer });
          worker.postMessage({ t: 'eval', id: rid, code: String(code || '') });
        });
      },
      close(){
        if(closed) return;
        closed = true;
        pending.forEach(p => { clearTimeout(p.timer); p.reject(new Error('Isolate closed')); });
        pending.clear();
        try{ worker.terminate(); }catch(_){}
        try{ URL.revokeObjectURL(blobUrl); }catch(_){}
        PB.JsSandbox.isolates.delete(id);
      }
    };

    this.isolates.set(id, isolate);
    this.updateStatusUI();
    return isolate;
  },

  updateStatusUI(){
    const el = document.getElementById('js-sandbox-status');
    if(!el) return;
    el.textContent = this.isSupported()
      ? `Active (${this.isolates.size} isolate${this.isolates.size === 1 ? '' : 's'} running · V8 Worker Sandbox)`
      : 'Unavailable in this browser';
  },

  init(){
    this.updateStatusUI();
  }
});
