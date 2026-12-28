"use strict";

/* ===================== MODULE: PB.VirtualAuth (Software WebAuthn / Passkey Virtual Authenticator via WebCrypto) ===================== */
PB.register('VirtualAuth', {
  enabled: store.get('s.virtualauth', false),
  creds: store.get('pb.virtual_creds', {}),

  save(){
    store.set('pb.virtual_creds', this.creds);
  },

  b64uEncode(buf){
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = '';
    for(let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },

  b64uDecode(str){
    let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while(s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },

  // Minimal CBOR encoder for COSE EC2 P-256 key & attestationObject ("none")
  cborEncodeCoseP256(xBytes, yBytes){
    // Map(5): {1: 2, 3: -7, -1: 1, -2: x(32), -3: y(32)}
    return new Uint8Array([
      0xa5,
      0x01, 0x02,
      0x03, 0x26,
      0x20, 0x01,
      0x21, 0x58, 0x20, ...xBytes,
      0x22, 0x58, 0x20, ...yBytes
    ]);
  },

  cborEncodeAttestationNone(authData){
    // Map(3): {"fmt": "none", "attStmt": {}, "authData": bstr}
    const fmt = [0x63, 0x66, 0x6d, 0x74, 0x64, 0x6e, 0x6f, 0x6e, 0x65]; // "fmt": "none"
    const attStmt = [0x67, 0x61, 0x74, 0x74, 0x53, 0x74, 0x6d, 0x74, 0xa0]; // "attStmt": {}
    const keyAuthData = [0x68, 0x61, 0x75, 0x74, 0x68, 0x44, 0x61, 0x74, 0x61]; // "authData"
    const len = authData.length;
    const bstrHdr = len < 24 ? [0x40 | len] : len < 256 ? [0x58, len] : [0x59, (len >> 8) & 0xff, len & 0xff];
    return new Uint8Array([0xa3, ...fmt, ...attStmt, ...keyAuthData, ...bstrHdr, ...authData]);
  },

  // WebCrypto ECDSA P-256 raw (r||s 64B) -> ASN.1 DER signature required by WebAuthn
  rawSigToDer(raw){
    const r = raw.slice(0, 32), s = raw.slice(32, 64);
    const padInt = (arr) => {
      let i = 0; while(i < arr.length - 1 && arr[i] === 0) i++;
      let trimmed = arr.slice(i);
      if(trimmed[0] & 0x80) trimmed = new Uint8Array([0, ...trimmed]);
      return new Uint8Array([0x02, trimmed.length, ...trimmed]);
    };
    const dr = padInt(r), ds = padInt(s);
    return new Uint8Array([0x30, dr.length + ds.length, ...dr, ...ds]);
  },

  async createCredential(publicKey, origin){
    if(!this.enabled || !window.crypto || !crypto.subtle) throw new DOMException('VirtualAuth disabled', 'NotAllowedError');
    const rpId = (publicKey.rp && publicKey.rp.id) || new URL(origin).hostname;
    const existing = this.creds[rpId] || [];
    if(Array.isArray(publicKey.excludeCredentials) && publicKey.excludeCredentials.some(ex => existing.some(c => c.id === ex.id))){
      throw new DOMException('Credential already excluded', 'InvalidStateError');
    }
    const challengeB64 = typeof publicKey.challenge === 'string' ? publicKey.challenge : this.b64uEncode(publicKey.challenge);

    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const xBytes = this.b64uDecode(pubJwk.x);
    const yBytes = this.b64uDecode(pubJwk.y);

    const credIdBytes = crypto.getRandomValues(new Uint8Array(16));
    const credIdB64 = this.b64uEncode(credIdBytes);

    this.creds[rpId] = this.creds[rpId] || [];
    this.creds[rpId].push({
      id: credIdB64,
      rpId,
      origin,
      userName: (publicKey.user && (publicKey.user.name || publicKey.user.displayName)) || 'user',
      signCount: 1,
      jwk
    });
    this.save();

    const clientDataStr = JSON.stringify({
      type: 'webauthn.create',
      challenge: challengeB64,
      origin,
      crossOrigin: false
    });
    const clientDataBytes = new TextEncoder().encode(clientDataStr);
    const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
    const flags = 0x45; // UP | UV | AT
    const aaguid = new Uint8Array(16); // zero AAGUID for software authenticator
    const credLen = new Uint8Array([0x00, credIdBytes.length]);
    const cosePub = this.cborEncodeCoseP256(xBytes, yBytes);
    const authData = new Uint8Array([
      ...rpIdHash, flags, 0, 0, 0, 1,
      ...aaguid, ...credLen, ...credIdBytes, ...cosePub
    ]);
    const attObj = this.cborEncodeAttestationNone(authData);

    return {
      id: credIdB64,
      rawIdB64: credIdB64,
      clientDataB64: this.b64uEncode(clientDataBytes),
      attestationB64: this.b64uEncode(attObj),
      authDataB64: this.b64uEncode(authData)
    };
  },

  async getAssertion(publicKey, origin){
    if(!this.enabled || !window.crypto || !crypto.subtle) throw new DOMException('VirtualAuth disabled', 'NotAllowedError');
    const rpId = publicKey.rpId || new URL(origin).hostname;
    const list = this.creds[rpId] || [];
    if(!list.length) throw new DOMException('No virtual passkey stored for ' + rpId, 'NotAllowedError');
    let cred = list[list.length - 1];
    if(Array.isArray(publicKey.allowCredentials) && publicKey.allowCredentials.length){
      const allowIds = new Set(publicKey.allowCredentials.map(a => a && a.id).filter(Boolean));
      const matched = list.find(c => allowIds.has(c.id));
      if(!matched) throw new DOMException('No matching virtual passkey for allowCredentials', 'NotAllowedError');
      cred = matched;
    }
    cred.signCount = (cred.signCount || 1) + 1;
    this.save();

    const challengeB64 = typeof publicKey.challenge === 'string' ? publicKey.challenge : this.b64uEncode(publicKey.challenge);
    const clientDataStr = JSON.stringify({
      type: 'webauthn.get',
      challenge: challengeB64,
      origin,
      crossOrigin: false
    });
    const clientDataBytes = new TextEncoder().encode(clientDataStr);
    const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
    const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
    const sc = cred.signCount;
    const authData = new Uint8Array([
      ...rpIdHash, 0x05,
      (sc >>> 24) & 0xff, (sc >>> 16) & 0xff, (sc >>> 8) & 0xff, sc & 0xff
    ]);
    const sigInput = new Uint8Array(authData.length + clientHash.length);
    sigInput.set(authData, 0);
    sigInput.set(clientHash, authData.length);

    const privKey = await crypto.subtle.importKey('jwk', cred.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, sigInput));
    const derSig = this.rawSigToDer(rawSig);

    return {
      id: cred.id,
      rawIdB64: cred.id,
      clientDataB64: this.b64uEncode(clientDataBytes),
      authDataB64: this.b64uEncode(authData),
      signatureB64: this.b64uEncode(derSig)
    };
  }
});
