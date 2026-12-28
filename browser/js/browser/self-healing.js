"use strict";

/* ===================== AUTONOMOUS SELF-HEALING SUPERVISOR ===================== */
const SelfHealingSupervisor = {
  lastPong: Date.now(),
  watchdogTimer: null,
  healEvents: 0,

  start(){
    if(this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.lastPong = Date.now();
    this.watchdogTimer = setInterval(() => this.tick(), 8000);
  },

  tick(){
    // 1. Worker Heartbeat & Automatic Respawn
    if(state.worker){
      try{
        state.worker.postMessage({t:'ping', ts:Date.now()});
      }catch(_){
        this.healWorker();
      }
      if(Date.now() - this.lastPong > 25000){
        this.healWorker();
      }
    }else{
      this.healWorker();
    }

    // 2. Stalled Tab Stream Recovery
    state.tabs.forEach(tab => {
      if(tab.loading && tab.stream && tab.stream.startedAt && Date.now() - tab.stream.startedAt > 20000){
        this.healEvents++;
        this.rotateToNextHealthyProxy();
        tab.navigate(tab.url, 'GET', null, false);
      }
    });
  },

  healWorker(){
    this.healEvents++;
    this.lastPong = Date.now();
    bootEngine(getWispList(), 0);
    if(state.settings.customCaPem) applyCustomCaPem(state.settings.customCaPem);
  },

  recoverBlankTab(tab){
    if(!tab || !tab.url || tab.url === 'about:blank') return false;
    this.healEvents++;
    this.rotateToNextHealthyProxy();
    try{
      tab.navigate(tab.url, 'GET', null, false);
      return true;
    }catch(_){ return false; }
  },

  rotateToNextHealthyProxy(){
    const healthy = [];
    state.proxyResults.forEach((v, k) => {
      if(v && v.ok) healthy.push(k);
    });
    if(healthy.length < 2) return false;
    const curIdx = healthy.indexOf(state.activeProxy);
    const nextProxy = healthy[(curIdx + 1) % healthy.length];
    state.activeProxy = nextProxy;
    store.set('s.activeproxy', nextProxy);
    updateProxyDropdown();
    this.healEvents++;
    return true;
  }
};
window.SelfHealingSupervisor = SelfHealingSupervisor;
