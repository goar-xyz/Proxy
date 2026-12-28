"use strict";

/* ===================== MODULE: PB.Crypto (Browser-Wide WebCrypto, PoW, PKCE, ECDSA & AES-GCM Service) ===================== */
PB.register('Crypto', {
  _signingKeyPair: null,

  hasSubtle(){
    return Boolean(window.crypto && crypto.subtle);
  },

  uuid(){
    if(window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = new Uint8Array(16);
    if(window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for(let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
  },

  toBase64Url(bytes){
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for(let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },

  randomToken(byteLen = 32){
    const b = new Uint8Array(byteLen);
    if(window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for(let i = 0; i < byteLen; i++) b[i] = Math.floor(Math.random() * 256);
    return this.toBase64Url(b);
  },

  async sha256Bytes(input){
    const data = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input || ''));
    if(this.hasSubtle()){
      return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    }
    throw new Error('WebCrypto subtle.digest unavailable');
  },

  async sha256Hex(input){
    const u8 = await this.sha256Bytes(input);
    return Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
  },

  async pkcePair(){
    const verifier = this.randomToken(32);
    const challenge = this.toBase64Url(await this.sha256Bytes(verifier));
    return { verifier, challenge, method: 'S256' };
  },

  countLeadingZeroBits(u8){
    let z = 0;
    for(let i = 0; i < u8.length; i++){
      if(u8[i] === 0){ z += 8; }
      else { z += Math.clz32(u8[i]) - 24; break; }
    }
    return z;
  },

  base36(n){
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
    if(n === 0) return '0';
    let s = '';
    while(n > 0){ s = chars[n % 36] + s; n = Math.floor(n / 36); }
    return s;
  },

  async solvePow({ task, need = 16, maxIterations = 4000000, radix = 36 }){
    if(!task) return null;
    if(!this.hasSubtle()) return null;
    const enc = new TextEncoder();
    for(let base = 0; base <= maxIterations; base += 128){
      const batch = [];
      for(let i = 0; i < 128; i++){
        const n = base + i;
        const nonce = radix === 36 ? this.base36(n) : String(n);
        batch.push(crypto.subtle.digest('SHA-256', enc.encode(task + nonce)).then(buf => ({ nonce, buf })));
      }
      const results = await Promise.all(batch);
      for(const { nonce, buf } of results){
        if(this.countLeadingZeroBits(new Uint8Array(buf)) >= need){
          return `${task}|${nonce}`;
        }
      }
      if(base % 2048 === 0) await new Promise(r => setTimeout(r, 0));
    }
    return null;
  },

  async getOrCreateSigningKey(dbPromise, storeName){
    if(this._signingKeyPair) return this._signingKeyPair;
    if(!this.hasSubtle()) return null;
    try{
      const db = await dbPromise;
      const cached = await new Promise((resolve) => {
        try{
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).get('__pb_ecdsa_keypair__');
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        }catch(_){ resolve(null); }
      });
      if(cached && cached.privateKey && cached.publicKey){
        this._signingKeyPair = cached;
        return cached;
      }
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey).catch(() => null);
      const record = { sessionUuid: '__pb_ecdsa_keypair__', updatedAt: 0, privateKey: kp.privateKey, publicKey: kp.publicKey, pubJwk };
      await new Promise((resolve) => {
        try{
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(record);
          tx.oncomplete = resolve; tx.onerror = resolve;
        }catch(_){ resolve(); }
      });
      this._signingKeyPair = record;
      return record;
    }catch(_){ return null; }
  },

  async signObject(payloadObj, dbPromise, storeName){
    try{
      const kp = await this.getOrCreateSigningKey(dbPromise, storeName);
      if(!kp || !kp.privateKey) return null;
      const data = new TextEncoder().encode(JSON.stringify(payloadObj));
      const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, data);
      const bytes = new Uint8Array(sigBuf);
      let bin = ''; for(let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return { alg: 'ECDSA-P256-SHA256', sig: btoa(bin), pubJwk: kp.pubJwk || null };
    }catch(_){ return null; }
  },

  async encryptString(plainText, passphrase){
    if(!this.hasSubtle()) throw new Error('WebCrypto unavailable');
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, enc.encode(plainText));
    return {
      alg: 'AES-256-GCM',
      salt: this.toBase64Url(salt),
      iv: this.toBase64Url(iv),
      data: this.toBase64Url(cipherBuf)
    };
  },

  async decryptString(cipherObj, passphrase){
    if(!this.hasSubtle()) throw new Error('WebCrypto unavailable');
    const dec = new TextDecoder();
    const enc = new TextEncoder();
    const b64uToU8 = (s) => {
      let b = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
      while(b.length % 4) b += '=';
      const bin = atob(b); const out = new Uint8Array(bin.length);
      for(let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    };
    const salt = b64uToU8(cipherObj.salt);
    const iv = b64uToU8(cipherObj.iv);
    const data = b64uToU8(cipherObj.data);
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, data);
    return dec.decode(plainBuf);
  }
});
