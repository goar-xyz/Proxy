"use strict";

/* ===================== MODULAR FRAMEWORK REGISTRY (PB) ===================== */
const PB = window.PB = {
  _modules: new Map(),
  register(name, mod){
    this._modules.set(name, mod);
    this[name] = mod;
    return mod;
  },
  get(name){ return this._modules.get(name) || null; },
  list(){ return Array.from(this._modules.keys()); }
};
