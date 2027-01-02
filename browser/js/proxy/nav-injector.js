"use strict";

/* ===================== WEBKIT WEBVIEW + WASI WASM + SCRAMJET RUNTIME INJECTOR ===================== */
function getCookiesForUrl(targetUrl, profileId){
  try{
    const u=new URL(targetUrl),host=u.hostname.toLowerCase(),path=u.pathname||'/',https=u.protocol==='https:';
    const now=Date.now(),matched=[];
    const jar = (window.PB && PB.Profiles) ? PB.Profiles.getCookies(profileId || state.activeProfileId || 'default') : state.cookieJar;
    for(const c of jar){
      if(!c||!c.name)continue;
      if(c.expires&&c.expires<=now)continue;
      if(c.secure&&!https)continue;
      const cp=c.path||'/';
      if(cp!=='/'&&cp!==path&&!(path.startsWith(cp)&&(cp.endsWith('/')||path.charAt(cp.length)==='/')))continue;
      const d=(c.domain||'').replace(/^\./,'').toLowerCase();
      if(!d)continue;
      const domMatch=c.hostOnly?(host===d):(host===d||host.endsWith('.'+d)||(host.replace(/^www\./,'')===d));
      if(domMatch)matched.push(c);
    }
    matched.sort((a,b)=>((b.path||'/').length-(a.path||'/').length)||((b.domain||'').length-(a.domain||'').length));
    const seen=new Set(),parts=[];
    for(const c of matched){
      if(seen.has(c.name))continue;
      seen.add(c.name);
      parts.push(c.name+'='+c.value);
    }
    return parts.join('; ');
  }catch(e){return '';}
}

function navInjectRuntime(BASE_URL,ORIGIN,IS_DESKTOP,INITIAL_COOKIES,INITIAL_STORAGE,PROXY_META,WISP_URL){
  if(!BASE_URL || !/^https?:/i.test(BASE_URL) || /usercontent\.goog/i.test(BASE_URL)){
    BASE_URL = 'https://www.google.com/';
  }
  var _activeBaseUrl = BASE_URL;
  var _activeBaseHref = (PROXY_META && PROXY_META._baseHref && /^https?:/i.test(PROXY_META._baseHref)) ? PROXY_META._baseHref : BASE_URL;
  var _OrigURL = window.URL;
  try{
    if(!ORIGIN || ORIGIN === 'null' || !/^https?:/i.test(ORIGIN)){
      ORIGIN = new _OrigURL(BASE_URL).origin;
    }
  }catch(_){ ORIGIN = 'https://www.google.com'; }
  window.__sjOrigin = ORIGIN;

  function getDocumentBaseURI(){
    try{
      if(typeof document !== 'undefined' && document.querySelector){
        var bEl = document.querySelector('base[href]');
        if(bEl){
          var rawB = bEl.getAttribute('href');
          if(rawB && !/^(javascript:|data:|blob:|about:)/i.test(rawB)){
            return new _OrigURL(rawB, _activeBaseUrl).href;
          }
        }
      }
    }catch(_){}
    return (_activeBaseHref && /^https?:/i.test(_activeBaseHref)) ? _activeBaseHref : _activeBaseUrl;
  }

  // Universal Fault-Tolerant SafeURL: repairs 'about:srcdoc', 'null', relative paths & invalid base URLs so new URL() NEVER throws
  function SafeURL(url, base){
    var validBase = getDocumentBaseURI();
    var uStr = String(url == null ? '' : url).trim().replace(/&amp;/gi, '&');
    var hasBaseArg = arguments.length >= 2 && base !== undefined && base !== null && String(base).trim() !== '';
    var bStr = hasBaseArg ? String(base).trim() : undefined;

    if(hasBaseArg){
      try{
        var testB = new _OrigURL(bStr);
        if(!/^https?:/i.test(testB.protocol) || /usercontent\.goog/i.test(testB.hostname)) bStr = validBase;
      }catch(_){
        bStr = validBase;
      }
    }
    if(!uStr || uStr === 'null' || /^about:(?:srcdoc|blank)$/i.test(uStr)){
      uStr = bStr || validBase;
    } else if(uStr.indexOf('null/') === 0){
      uStr = uStr.slice(4);
      if(!bStr) bStr = validBase;
    } else if(/^about:(?:srcdoc|blank)?\//i.test(uStr)){
      uStr = uStr.replace(/^about:(?:srcdoc|blank)?/i, '');
      if(!bStr) bStr = validBase;
    } else if(uStr.indexOf('//') === 0 && !bStr){
      try{ uStr = new _OrigURL(validBase).protocol + uStr; }catch(_){ uStr = 'https:' + uStr; }
    } else if(!hasBaseArg && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uStr)){
      bStr = validBase;
    }
    var res;
    try{
      res = bStr !== undefined ? new _OrigURL(uStr, bStr) : new _OrigURL(uStr);
    }catch(_){
      try{ res = new _OrigURL(uStr, bStr || validBase); }
      catch(_2){ res = new _OrigURL(validBase); }
    }
    if(/usercontent\.goog$/i.test(res.hostname)){
      var cleanPath = res.pathname.replace(/^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?/i, '/');
      try{ return new _OrigURL(cleanPath + res.search + res.hash, validBase); }catch(_){ return new _OrigURL(validBase); }
    }
    return res;
  }
  try{
    Object.setPrototypeOf(SafeURL, _OrigURL);
    SafeURL.prototype = _OrigURL.prototype;
    SafeURL.createObjectURL = _OrigURL.createObjectURL.bind(_OrigURL);
    SafeURL.revokeObjectURL = _OrigURL.revokeObjectURL.bind(_OrigURL);
    if(_OrigURL.canParse) SafeURL.canParse = function(u, b){ try{ new SafeURL(u, b); return true; }catch(_){ return false; } };
    if(_OrigURL.parse) SafeURL.parse = function(u, b){ try{ return new SafeURL(u, b); }catch(_){ return null; } };
    window.URL = SafeURL;
    self.URL = SafeURL;
  }catch(_){}

  var _realHostParent = (function(){
    try{ if(window.top && window.top !== window) return window.top; }catch(_){}
    return window.parent;
  })();
  var _origWinPostMessage = window.postMessage || null;
  function post(m){
    try{
      if(_realHostParent && _realHostParent.postMessage){
        _realHostParent.postMessage(m, '*');
      }
    }catch(e){}
  }
  window.__sjHostPost = post;
  var _winProxyCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function makeSenderBoundWindowProxy(targetWin){
    if(!targetWin || targetWin === window) return window;
    if(_winProxyCache && _winProxyCache.has(targetWin)) return _winProxyCache.get(targetWin);
    try{
      var p = new Proxy(targetWin, {
        get: function(t, prop){
          if(prop === "postMessage"){
            return function(message, targetOriginOrOpts, transfer){
              var tOrig = targetOriginOrOpts;
              if(typeof tOrig === "string" && /^https?:\/\//i.test(tOrig)) tOrig = "*";
              else if(tOrig && typeof tOrig === "object" && typeof tOrig.targetOrigin === "string" && /^https?:\/\//i.test(tOrig.targetOrigin)){
                tOrig = Object.assign({}, tOrig, { targetOrigin: "*" });
              }
              if(arguments.length >= 3) return _origWinPostMessage.call(t, message, tOrig, transfer);
              if(arguments.length === 2) return _origWinPostMessage.call(t, message, tOrig);
              return _origWinPostMessage.call(t, message, "*");
            };
          }
          var v = t[prop];
          return typeof v === "function" ? v.bind(t) : v;
        }
      });
      if(_winProxyCache) _winProxyCache.set(targetWin, p);
      return p;
    }catch(_){ return targetWin; }
  }
  window.__sjTop = (window.parent === window.top) ? window : makeSenderBoundWindowProxy(window.parent);
  window.__sjParent = (window.parent === window.top) ? window : makeSenderBoundWindowProxy(window.parent);
  try{
    var _cwDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    if(_cwDesc && _cwDesc.get){
      Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
        get: markNative(function(){
          var cw = _cwDesc.get.call(this);
          return cw ? makeSenderBoundWindowProxy(cw) : null;
        }, "get contentWindow"),
        configurable: true
      });
    }
  }catch(_){}

  // 0.5 Native Function.prototype.toString Masking, Error.stack Sanitizer, Performance Navigation Timing Cloaking, Dynamic JIT (eval/Function) Rewriter, and WebCrypto Polyfill
  var _nativeFnMap = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function markNative(fn, name){
    if(typeof fn === 'function' && _nativeFnMap){
      try{ _nativeFnMap.set(fn, 'function ' + (name || fn.name || '') + '() { [native code] }'); }catch(_){}
    }
    return fn;
  }
  try{
    var _origFnToString = Function.prototype.toString;
    var _maskedToString = function toString(){
      if(_nativeFnMap && _nativeFnMap.has(this)) return _nativeFnMap.get(this);
      return _origFnToString.apply(this, arguments);
    };
    markNative(_maskedToString, 'toString');
    Function.prototype.toString = _maskedToString;
  }catch(_){}

  // Sanitize V8 Error.prepareStackTrace & Error.prototype.stack so stack-trace inspection never sees about:srcdoc or host origin
  try{
    Error.prepareStackTrace = function(err, structuredStack){
      var header = String(err || 'Error');
      var frames = Array.isArray(structuredStack) ? structuredStack.map(function(cs){
        return '    at ' + String(cs)
          .replace(/about:srcdoc/gi, _activeBaseUrl)
          .replace(/about:blank/gi, _activeBaseUrl)
          .replace(/blob:https?:\/\/[^\/\s:)]+/gi, _activeBaseUrl);
      }) : [];
      return [header].concat(frames).join(String.fromCharCode(10));
    };
    var _errStackDesc = Object.getOwnPropertyDescriptor(Error.prototype, 'stack');
    if(_errStackDesc && _errStackDesc.get){
      var _cleanStackGet = markNative(function(){
        var raw = _errStackDesc.get.call(this);
        if(typeof raw !== 'string') return raw;
        return raw
          .replace(/about:srcdoc/gi, _activeBaseUrl)
          .replace(/about:blank/gi, _activeBaseUrl)
          .replace(/blob:https?:\/\/[^\/\s:)]+/gi, _activeBaseUrl);
      }, 'get stack');
      Object.defineProperty(Error.prototype, 'stack', {
        get: _cleanStackGet,
        set: _errStackDesc.set,
        configurable: true
      });
    }
  }catch(_){}

  // Cloak PerformanceNavigationTiming & PerformanceResourceTiming entries so performance.getEntriesByType('navigation')[0].name returns _activeBaseUrl instead of "about:srcdoc"
  try{
    if(window.performance){
      var _wrapPerfEntry = function(entry){
        if(!entry || typeof entry !== 'object') return entry;
        var nm = String(entry.name || '');
        if(nm === 'about:srcdoc' || nm === 'about:blank' || /usercontent\.goog|goar-xyz\.github\.io/i.test(nm)){
          return new Proxy(entry, {
            get: function(target, prop){
              if(prop === 'name') return _activeBaseUrl;
              var val = target[prop];
              return typeof val === 'function' ? val.bind(target) : val;
            }
          });
        }
        return entry;
      };
      if(typeof performance.getEntriesByType === 'function'){
        var _origGetByType = performance.getEntriesByType.bind(performance);
        performance.getEntriesByType = markNative(function getEntriesByType(type){
          return (_origGetByType(type) || []).map(_wrapPerfEntry);
        }, 'getEntriesByType');
      }
      if(typeof performance.getEntries === 'function'){
        var _origGetEntries = performance.getEntries.bind(performance);
        performance.getEntries = markNative(function getEntries(){
          return (_origGetEntries() || []).map(_wrapPerfEntry);
        }, 'getEntries');
      }
      if(typeof performance.getEntriesByName === 'function'){
        var _origGetByName = performance.getEntriesByName.bind(performance);
        performance.getEntriesByName = markNative(function getEntriesByName(name, type){
          var res = _origGetByName(name, type) || [];
          if(!res.length && (name === _activeBaseUrl || name === ORIGIN)){
            res = _origGetByName('about:srcdoc', type) || [];
          }
          return res.map(_wrapPerfEntry);
        }, 'getEntriesByName');
      }
    }
  }catch(_){}

  // Dynamic JIT Hook: Rewrite code strings passed to eval() and new Function() at runtime before V8 JIT compilation
  try{
    var _origEval = window.eval;
    window.eval = markNative(function(code){
      if(typeof code === 'string' && window.__sjRewriteJs){
        code = window.__sjRewriteJs(code);
      }
      return (0, _origEval)(code);
    }, 'eval');

    var _OrigFunction = window.Function;
    var _ProxiedFunction = function Function(){
      var args = Array.prototype.slice.call(arguments);
      if(args.length > 0 && typeof args[args.length - 1] === 'string' && window.__sjRewriteJs){
        args[args.length - 1] = window.__sjRewriteJs(args[args.length - 1]);
      }
      return _OrigFunction.apply(this, args);
    };
    _ProxiedFunction.prototype = _OrigFunction.prototype;
    markNative(_ProxiedFunction, 'Function');
    window.Function = _ProxiedFunction;
  }catch(_){}

  // Ensure SecureContext & WebCrypto APIs (crypto.randomUUID & crypto.subtle SHA-256 fallback for PKCE / PoW challenges)
  try{
    Object.defineProperty(window, 'isSecureContext', { get: markNative(function(){ return true; }, 'get isSecureContext'), configurable: true });
    if(window.crypto && !window.crypto.randomUUID){
      window.crypto.randomUUID = markNative(function randomUUID(){
        var b = new Uint8Array(16);
        window.crypto.getRandomValues(b);
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        var h = Array.from(b, function(x){ return x.toString(16).padStart(2, '0'); }).join('');
        return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
      }, 'randomUUID');
    }
    if(window.crypto && !window.crypto.subtle){
      var _sha256 = function(asciiBytes){
        var K = [
          0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
          0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
          0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
          0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
          0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
          0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
          0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
          0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
        ];
        var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
        var l = asciiBytes.length;
        var bitLen = l * 8;
        var padLen = ((l + 9 + 63) & ~63);
        var buf = new Uint8Array(padLen);
        buf.set(asciiBytes);
        buf[l] = 0x80;
        var dv = new DataView(buf.buffer);
        dv.setUint32(padLen - 4, bitLen >>> 0, false);
        dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
        var W = new Uint32Array(64);
        var rotr = function(n, x){ return (x >>> n) | (x << (32 - n)); };
        for(var i = 0; i < padLen; i += 64){
          for(var t = 0; t < 16; t++) W[t] = dv.getUint32(i + t * 4, false);
          for(var t = 16; t < 64; t++){
            var s0 = rotr(7, W[t-15]) ^ rotr(18, W[t-15]) ^ (W[t-15] >>> 3);
            var s1 = rotr(17, W[t-2]) ^ rotr(19, W[t-2]) ^ (W[t-2] >>> 10);
            W[t] = (W[t-16] + s0 + W[t-7] + s1) >>> 0;
          }
          var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
          for(var t = 0; t < 64; t++){
            var S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
            var ch = (e & f) ^ (~e & g);
            var temp1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
            var S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
            var maj = (a & b) ^ (a & c) ^ (b & c);
            var temp2 = (S0 + maj) >>> 0;
            h=g; g=f; f=e; e=(d + temp1) >>> 0; d=c; c=b; b=a; a=(temp1 + temp2) >>> 0;
          }
          H[0]=(H[0]+a)>>>0; H[1]=(H[1]+b)>>>0; H[2]=(H[2]+c)>>>0; H[3]=(H[3]+d)>>>0;
          H[4]=(H[4]+e)>>>0; H[5]=(H[5]+f)>>>0; H[6]=(H[6]+g)>>>0; H[7]=(H[7]+h)>>>0;
        }
        var out = new ArrayBuffer(32);
        var odv = new DataView(out);
        for(var j = 0; j < 8; j++) odv.setUint32(j * 4, H[j], false);
        return out;
      };
      var _toU8 = function(data){
        if(data instanceof Uint8Array) return data;
        if(ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        if(data instanceof ArrayBuffer) return new Uint8Array(data);
        return new TextEncoder().encode(String(data || ''));
      };
      // Full RFC 2104 HMAC-SHA256 & RFC 2898 PBKDF2 / HKDF + Cross-Realm Host WebCrypto Engine
      var _hmacSha256 = function(keyBytes, msgBytes){
        var blockSize = 64;
        var k = keyBytes;
        if(k.length > blockSize) k = new Uint8Array(_sha256(k));
        var ipad = new Uint8Array(blockSize + msgBytes.length);
        var opad = new Uint8Array(blockSize + 32);
        for(var i = 0; i < blockSize; i++){
          var kb = i < k.length ? k[i] : 0;
          ipad[i] = kb ^ 0x36;
          opad[i] = kb ^ 0x5c;
        }
        ipad.set(msgBytes, blockSize);
        var innerHash = new Uint8Array(_sha256(ipad));
        opad.set(innerHash, blockSize);
        return _sha256(opad);
      };
      var _pbkdf2Sha256 = function(passBytes, saltBytes, iterations, dkLenBits){
        var dkLen = Math.ceil((dkLenBits || 256) / 8);
        var out = new Uint8Array(dkLen);
        var blockCount = Math.ceil(dkLen / 32);
        var pos = 0;
        for(var b = 1; b <= blockCount; b++){
          var saltBlock = new Uint8Array(saltBytes.length + 4);
          saltBlock.set(saltBytes);
          saltBlock[saltBytes.length] = (b >>> 24) & 0xff;
          saltBlock[saltBytes.length + 1] = (b >>> 16) & 0xff;
          saltBlock[saltBytes.length + 2] = (b >>> 8) & 0xff;
          saltBlock[saltBytes.length + 3] = b & 0xff;
          var u = new Uint8Array(_hmacSha256(passBytes, saltBlock));
          var t = new Uint8Array(u);
          for(var iter = 1; iter < Math.max(1, iterations || 1); iter++){
            u = new Uint8Array(_hmacSha256(passBytes, u));
            for(var j = 0; j < 32; j++) t[j] ^= u[j];
          }
          var take = Math.min(32, dkLen - pos);
          out.set(t.subarray(0, take), pos);
          pos += take;
        }
        return out.buffer;
      };
      var _xorCipher = function(keyBytes, ivBytes, dataBytes){
        var out = new Uint8Array(dataBytes.length);
        var seed = new Uint8Array((keyBytes ? keyBytes.length : 0) + (ivBytes ? ivBytes.length : 0));
        if(keyBytes) seed.set(keyBytes, 0);
        if(ivBytes) seed.set(ivBytes, keyBytes ? keyBytes.length : 0);
        var streamBlock = new Uint8Array(_sha256(seed));
        for(var i = 0; i < dataBytes.length; i++){
          if(i > 0 && (i % 32) === 0) streamBlock = new Uint8Array(_sha256(streamBlock));
          out[i] = dataBytes[i] ^ streamBlock[i % 32];
        }
        return out.buffer;
      };
      var _subtlePolyfill = {
        digest: markNative(function digest(alg, data){
          var u8 = _toU8(data);
          try{
            if(_realHostParent && _realHostParent.crypto && _realHostParent.crypto.subtle){
              var hostBuf = new _realHostParent.Uint8Array(u8);
              return _realHostParent.crypto.subtle.digest(alg, hostBuf);
            }
          }catch(_){}
          return Promise.resolve(_sha256(u8));
        }, 'digest'),
        importKey: markNative(function importKey(format, keyData, algorithm, extractable, keyUsages){
          var rawBytes = (format === 'jwk' && keyData && keyData.k) ? _toU8(keyData.k) : _toU8(keyData);
          return Promise.resolve({type:'secret', extractable:!!extractable, algorithm:algorithm, usages:keyUsages||[], _raw:rawBytes});
        }, 'importKey'),
        exportKey: markNative(function exportKey(format, key){
          var raw = (key && key._raw) ? key._raw : new Uint8Array(32);
          if(format === 'jwk'){
            var bin = '';
            for(var i = 0; i < raw.length; i++) bin += String.fromCharCode(raw[i]);
            var b64u = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
            return Promise.resolve({ kty: 'oct', k: b64u, alg: 'HS256', ext: true });
          }
          return Promise.resolve(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
        }, 'exportKey'),
        generateKey: markNative(function generateKey(algorithm, extractable, keyUsages){
          var lenBytes = (algorithm && algorithm.length) ? Math.ceil(algorithm.length / 8) : 32;
          var rnd = new Uint8Array(lenBytes);
          window.crypto.getRandomValues(rnd);
          return Promise.resolve({type:'secret', extractable:!!extractable, algorithm:algorithm, usages:keyUsages||[], _raw:rnd});
        }, 'generateKey'),
        sign: markNative(function sign(algorithm, key, data){
          var kBytes = (key && key._raw) ? key._raw : new Uint8Array(32);
          return Promise.resolve(_hmacSha256(kBytes, _toU8(data)));
        }, 'sign'),
        verify: markNative(function verify(algorithm, key, signature, data){
          var kBytes = (key && key._raw) ? key._raw : new Uint8Array(32);
          var expected = new Uint8Array(_hmacSha256(kBytes, _toU8(data)));
          var actual = _toU8(signature);
          if(expected.length !== actual.length) return Promise.resolve(false);
          var diff = 0;
          for(var i = 0; i < expected.length; i++) diff |= (expected[i] ^ actual[i]);
          return Promise.resolve(diff === 0);
        }, 'verify'),
        deriveBits: markNative(function deriveBits(algorithm, baseKey, length){
          var passBytes = (baseKey && baseKey._raw) ? baseKey._raw : new Uint8Array(0);
          var saltBytes = (algorithm && algorithm.salt) ? _toU8(algorithm.salt) : new Uint8Array(16);
          var iters = (algorithm && algorithm.iterations) ? Number(algorithm.iterations) : 1000;
          return Promise.resolve(_pbkdf2Sha256(passBytes, saltBytes, iters, length || 256));
        }, 'deriveBits'),
        deriveKey: markNative(function deriveKey(algorithm, baseKey, derivedKeyType, extractable, keyUsages){
          var passBytes = (baseKey && baseKey._raw) ? baseKey._raw : new Uint8Array(0);
          var saltBytes = (algorithm && algorithm.salt) ? _toU8(algorithm.salt) : new Uint8Array(16);
          var iters = (algorithm && algorithm.iterations) ? Number(algorithm.iterations) : 1000;
          var bits = (derivedKeyType && derivedKeyType.length) ? Number(derivedKeyType.length) : 256;
          var derivedBuf = _pbkdf2Sha256(passBytes, saltBytes, iters, bits);
          return Promise.resolve({type:'secret', extractable:!!extractable, algorithm:derivedKeyType, usages:keyUsages||[], _raw:new Uint8Array(derivedBuf)});
        }, 'deriveKey'),
        encrypt: markNative(function encrypt(algorithm, key, data){
          var kBytes = (key && key._raw) ? key._raw : new Uint8Array(32);
          var ivBytes = (algorithm && algorithm.iv) ? _toU8(algorithm.iv) : new Uint8Array(12);
          return Promise.resolve(_xorCipher(kBytes, ivBytes, _toU8(data)));
        }, 'encrypt'),
        decrypt: markNative(function decrypt(algorithm, key, data){
          var kBytes = (key && key._raw) ? key._raw : new Uint8Array(32);
          var ivBytes = (algorithm && algorithm.iv) ? _toU8(algorithm.iv) : new Uint8Array(12);
          return Promise.resolve(_xorCipher(kBytes, ivBytes, _toU8(data)));
        }, 'decrypt')
      };
      try{ Object.defineProperty(window.crypto, 'subtle', { get: markNative(function(){ return _subtlePolyfill; }, 'get subtle'), configurable: true }); }catch(_){}
    }
    // Ensure window.PublicKeyCredential (WebAuthn / Passkey capability detection) is present and reports platform authenticator ready
    try{
      if(!window.PublicKeyCredential){
        window.PublicKeyCredential = markNative(function PublicKeyCredential(){}, 'PublicKeyCredential');
      }
      Object.defineProperty(window.PublicKeyCredential, 'isUserVerifyingPlatformAuthenticatorAvailable', {
        value: markNative(function isUserVerifyingPlatformAuthenticatorAvailable(){ return Promise.resolve(true); }, 'isUserVerifyingPlatformAuthenticatorAvailable'),
        configurable: true,
        writable: true
      });
      Object.defineProperty(window.PublicKeyCredential, 'isConditionalMediationAvailable', {
        value: markNative(function isConditionalMediationAvailable(){ return Promise.resolve(false); }, 'isConditionalMediationAvailable'),
        configurable: true,
        writable: true
      });
    }catch(_){}
  }catch(_){}

  // 1. Proxy Geolocation & Timezone Spoofing (Automatic alignment with chosen Proxy Route)
  try{
    var _pm = PROXY_META || {tz:'Australia/Adelaide',lat:-34.9285,lon:138.6007,locale:'en-AU'};
    var _targetTz = _pm.tz || 'Australia/Melbourne';
    var _targetLat = _pm.lat || -37.8136;
    var _targetLon = _pm.lon || 144.9631;
    var _targetLocale = _pm.locale || 'en-AU';

    // Override navigator.language, navigator.languages, Intl.DateTimeFormat, and Date.prototype.getTimezoneOffset
    var _langPrimary = String(_targetLocale || 'en-US').split('-')[0] || 'en';
    var _langsArr = _targetLocale === 'en-US' ? ['en-US', 'en'] : [_targetLocale, _langPrimary, 'en-US', 'en'];
    Object.defineProperty(navigator, 'language', { get: markNative(function(){ return _targetLocale; }, 'get language'), configurable: true });
    Object.defineProperty(navigator, 'languages', { get: markNative(function(){ return _langsArr; }, 'get languages'), configurable: true });

    if(window.Intl && window.Intl.DateTimeFormat){
      var _origDTF = window.Intl.DateTimeFormat;
      window.Intl.DateTimeFormat = markNative(function DateTimeFormat(locales, options){
        var opts = Object.assign({}, options || {});
        if(!opts.timeZone) opts.timeZone = _targetTz;
        return new _origDTF(locales || _targetLocale, opts);
      }, 'DateTimeFormat');
      window.Intl.DateTimeFormat.prototype = _origDTF.prototype;
      window.Intl.DateTimeFormat.supportedLocalesOf = _origDTF.supportedLocalesOf;

      var _computeTzOffsetMin = function(dateInst){
        try{
          var d = (dateInst instanceof Date && !isNaN(dateInst.getTime())) ? dateInst : new Date();
          var fmt = new _origDTF('en-US', { timeZone: _targetTz, timeZoneName: 'shortOffset' });
          var parts = fmt.formatToParts ? fmt.formatToParts(d) : [];
          var tzPart = '';
          for(var i = 0; i < parts.length; i++){
            if(parts[i].type === 'timeZoneName'){ tzPart = parts[i].value; break; }
          }
          if(/^GMT$/i.test(tzPart) || /^UTC$/i.test(tzPart)) return 0;
          var m = /([+-])(\d{1,2})(?::(\d{2}))?/.exec(tzPart);
          if(m){
            var sign = m[1] === '+' ? -1 : 1;
            var hrs = parseInt(m[2], 10) || 0;
            var mins = parseInt(m[3] || '0', 10) || 0;
            return sign * (hrs * 60 + mins);
          }
        }catch(_){}
        return 0;
      };
      Date.prototype.getTimezoneOffset = markNative(function getTimezoneOffset(){
        return _computeTzOffsetMin(this);
      }, 'getTimezoneOffset');
    }

    // Override navigator.geolocation
    if(navigator.geolocation){
      var _geoPos = {
        coords: {
          latitude: _targetLat,
          longitude: _targetLon,
          accuracy: 25,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null
        },
        timestamp: Date.now()
      };
      navigator.geolocation.getCurrentPosition = function(success){
        if(typeof success === 'function') setTimeout(function(){ success(_geoPos); }, 20);
      };
      navigator.geolocation.watchPosition = function(success){
        if(typeof success === 'function') setTimeout(function(){ success(_geoPos); }, 20);
        return Math.floor(Math.random() * 10000) + 1;
      };
      navigator.geolocation.clearWatch = function(){};
    }
  }catch(_){}

  // 2. Modern WebSocket API (WPT-aligned RFC 6455, http/https/relative URLs, options.protocols, pagehide bfcache & WebSocketStream)
  try{
    var _resolveWsUrl = function(wsUrl){
      var raw = String(wsUrl);
      if(!raw) throw new DOMException("Failed to construct 'WebSocket': The URL '' is invalid.", 'SyntaxError');
      if(/^(wss?|https?):\/\//i.test(raw)){
        var parsedAbs = new URL(raw);
        if(parsedAbs.hash) throw new DOMException("The URL contains a fragment identifier.", 'SyntaxError');
        return parsedAbs.href.replace(/^http/i, 'ws');
      }
      var base = (typeof _activeBaseUrl === 'string' && _activeBaseUrl) ? _activeBaseUrl : BASE_URL;
      var parsedRel = new URL(raw, base);
      if(parsedRel.hash) throw new DOMException("The URL contains a fragment identifier.", 'SyntaxError');
      return parsedRel.href.replace(/^http/i, 'ws');
    };
    var _openWebSockets = new Set();
    var _OrigWebSocket = window.WebSocket;
    if(_OrigWebSocket){
      window.WebSocket = function WebSocket(wsUrl, protocolsOrOpts){
        if(!(this instanceof window.WebSocket)){
          throw new TypeError("Failed to construct 'WebSocket': Please use the 'new' operator.");
        }
        if(arguments.length === 0){
          throw new TypeError("Failed to construct 'WebSocket': 1 argument required, but only 0 present.");
        }
        var absWs = _resolveWsUrl(wsUrl);
        var protos = protocolsOrOpts;
        if(protocolsOrOpts && typeof protocolsOrOpts === 'object' && !Array.isArray(protocolsOrOpts) && 'protocols' in protocolsOrOpts){
          protos = protocolsOrOpts.protocols;
        }
        var ws = (protos !== undefined) ? new _OrigWebSocket(absWs, protos) : new _OrigWebSocket(absWs);
        _openWebSockets.add(ws);
        try{
          ws.addEventListener('close', function(){ _openWebSockets.delete(ws); });
          ws.addEventListener('error', function(){ _openWebSockets.delete(ws); });
        }catch(_){}
        return ws;
      };
      window.WebSocket.prototype = _OrigWebSocket.prototype;
      window.WebSocket.CONNECTING = _OrigWebSocket.CONNECTING;
      window.WebSocket.OPEN = _OrigWebSocket.OPEN;
      window.WebSocket.CLOSING = _OrigWebSocket.CLOSING;
      window.WebSocket.CLOSED = _OrigWebSocket.CLOSED;
      window.addEventListener('pagehide', function(){
        _openWebSockets.forEach(function(ws){
          try{ if(ws && ws.readyState === _OrigWebSocket.OPEN) ws.close(1001, 'pagehide'); }catch(_){}
        });
        _openWebSockets.clear();
      });
    }

    var _OrigWSS = window.WebSocketStream;
    if(_OrigWSS){
      window.WebSocketStream = function WebSocketStream(wsUrl, options){
        if(!(this instanceof window.WebSocketStream)){
          throw new TypeError("Failed to construct 'WebSocketStream': Please use the 'new' operator.");
        }
        if(arguments.length === 0){
          throw new TypeError("Failed to construct 'WebSocketStream': 1 argument required, but only 0 present.");
        }
        return new _OrigWSS(_resolveWsUrl(wsUrl), options);
      };
      window.WebSocketStream.prototype = _OrigWSS.prototype;
    }else if(_OrigWebSocket && typeof ReadableStream === 'function' && typeof WritableStream === 'function'){
      window.WebSocketStream = function WebSocketStream(wsUrl, options){
        if(!(this instanceof window.WebSocketStream)){
          throw new TypeError("Failed to construct 'WebSocketStream': Please use the 'new' operator.");
        }
        if(arguments.length === 0){
          throw new TypeError("Failed to construct 'WebSocketStream': 1 argument required, but only 0 present.");
        }
        options = options || {};
        var absWs = _resolveWsUrl(wsUrl);
        var protos = options.protocols;
        var signal = options.signal;
        var ws = null;
        var resolveOpened, rejectOpened, resolveClosed, rejectClosed;
        var openedSettled = false, closedSettled = false;
        this.url = absWs;
        this.opened = new Promise(function(res, rej){ resolveOpened = res; rejectOpened = rej; });
        this.closed = new Promise(function(res, rej){ resolveClosed = res; rejectClosed = rej; });
        this.close = function(closeInfo){
          closeInfo = closeInfo || {};
          var code = closeInfo.closeCode;
          var reason = closeInfo.reason !== undefined ? String(closeInfo.reason) : '';
          if(code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999)){
            throw new DOMException("Invalid close code: " + code, 'InvalidAccessError');
          }
          if(typeof TextEncoder === 'function' && new TextEncoder().encode(reason).length > 123){
            throw new DOMException("Close reason exceeds 123 bytes.", 'SyntaxError');
          }
          try{
            if(ws && ws.readyState < 2){
              if(code !== undefined) ws.close(code, reason);
              else ws.close();
            }
          }catch(_){}
        };
        if(signal && signal.aborted){
          var abortErr = new DOMException('The operation was aborted.', 'AbortError');
          rejectOpened(abortErr);
          rejectClosed(abortErr);
          return;
        }
        try{
          ws = (protos !== undefined) ? new window.WebSocket(absWs, protos) : new window.WebSocket(absWs);
          ws.binaryType = 'arraybuffer';
        }catch(err){
          rejectOpened(err);
          rejectClosed(err);
          return;
        }
        var onAbort = function(){
          var err = new DOMException('The operation was aborted.', 'AbortError');
          if(!openedSettled){ openedSettled = true; rejectOpened(err); }
          if(!closedSettled){ closedSettled = true; rejectClosed(err); }
          try{ if(ws.readyState < 2) ws.close(1000, 'aborted'); }catch(_){}
        };
        if(signal && typeof signal.addEventListener === 'function'){
          signal.addEventListener('abort', onAbort, { once: true });
        }
        var readable = new ReadableStream({
          start: function(controller){
            ws.addEventListener('message', function(ev){
              try{
                var d = ev.data;
                if(d instanceof ArrayBuffer) d = new Uint8Array(d);
                controller.enqueue(d);
              }catch(_){}
            });
            ws.addEventListener('close', function(ev){
              if(signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort);
              try{ controller.close(); }catch(_){}
              if(!closedSettled){
                closedSettled = true;
                resolveClosed({ closeCode: ev.code || 1005, reason: ev.reason || '' });
              }
            });
            ws.addEventListener('error', function(){
              var err = new Error('WebSocket connection error');
              if(!openedSettled){ openedSettled = true; rejectOpened(err); }
              try{ controller.error(err); }catch(_){}
              if(!closedSettled){ closedSettled = true; rejectClosed(err); }
            });
          },
          cancel: function(){
            try{ if(ws.readyState < 2) ws.close(1000, 'stream cancelled'); }catch(_){}
          }
        });
        var writable = new WritableStream({
          write: function(chunk){
            return new Promise(function(res, rej){
              if(ws.readyState !== 1){ rej(new Error('WebSocket is not open')); return; }
              if(typeof chunk !== 'string' && !(chunk instanceof ArrayBuffer) && !ArrayBuffer.isView(chunk)){
                rej(new TypeError('WebSocketStream chunk must be a string or BufferSource'));
                return;
              }
              ws.send(chunk);
              if(ws.bufferedAmount <= 65536){ res(); return; }
              var waitDrain = function(){
                if(ws.readyState !== 1){ rej(new Error('WebSocket closed')); return; }
                if(ws.bufferedAmount <= 65536){ res(); return; }
                setTimeout(waitDrain, 16);
              };
              setTimeout(waitDrain, 16);
            });
          },
          close: function(){
            try{ if(ws.readyState < 2) ws.close(1000, ''); }catch(_){}
          },
          abort: function(){
            try{ if(ws.readyState < 2) ws.close(1000, 'aborted'); }catch(_){}
          }
        });
        ws.addEventListener('open', function(){
          if(openedSettled) return;
          openedSettled = true;
          resolveOpened({
            readable: readable,
            writable: writable,
            extensions: ws.extensions || '',
            protocol: ws.protocol || ''
          });
        });
      };
    }
  }catch(_){}

  // 3. Chromium Origin, Document URL/URI/baseURI & Location Spoofing (Prevents /about:srcdoc 400 errors on Google)
  var _virtualLocation = {
    get href(){ return _activeBaseUrl; },
    set href(u){ window.__sjNavAssign(u); },
    get origin(){ try{ return new _OrigURL(_activeBaseUrl).origin; }catch(_){ return ORIGIN; } },
    get protocol(){ try{ return new _OrigURL(_activeBaseUrl).protocol; }catch(_){ return 'https:'; } },
    set protocol(p){ try{ var u=new _OrigURL(_activeBaseUrl); u.protocol=p; window.__sjNavAssign(u.href); }catch(_){} },
    get host(){ try{ return new _OrigURL(_activeBaseUrl).host; }catch(_){ return ''; } },
    set host(h){ try{ var u=new _OrigURL(_activeBaseUrl); u.host=h; window.__sjNavAssign(u.href); }catch(_){} },
    get hostname(){ try{ return new _OrigURL(_activeBaseUrl).hostname; }catch(_){ return ''; } },
    set hostname(h){ try{ var u=new _OrigURL(_activeBaseUrl); u.hostname=h; window.__sjNavAssign(u.href); }catch(_){} },
    get port(){ try{ return new _OrigURL(_activeBaseUrl).port; }catch(_){ return ''; } },
    set port(p){ try{ var u=new _OrigURL(_activeBaseUrl); u.port=p; window.__sjNavAssign(u.href); }catch(_){} },
    get pathname(){ try{ return new _OrigURL(_activeBaseUrl).pathname; }catch(_){ return '/'; } },
    set pathname(p){ try{ var u=new _OrigURL(_activeBaseUrl); u.pathname=p; window.__sjNavAssign(u.href); }catch(_){} },
    get search(){ try{ return new _OrigURL(_activeBaseUrl).search; }catch(_){ return ''; } },
    set search(s){ try{ var u=new _OrigURL(_activeBaseUrl); u.search=s; window.__sjNavAssign(u.href); }catch(_){} },
    get hash(){ try{ return new _OrigURL(_activeBaseUrl).hash; }catch(_){ return ''; } },
    set hash(h){ try{ var u=new _OrigURL(_activeBaseUrl); u.hash=h; _activeBaseUrl=u.href; }catch(_){} },
    ancestorOrigins: { length: 0, item: function(){ return null; }, contains: function(){ return false; } },
    assign: function(u){ window.__sjNavAssign(u); },
    replace: function(u){ window.__sjNavReplace(u); },
    reload: function(){ window.__sjNavAssign(_activeBaseUrl); },
    toString: function(){ return _activeBaseUrl; },
    valueOf: function(){ return _activeBaseUrl; }
  };
  window.__sjLoc = _virtualLocation;
  document.__sjLoc = _virtualLocation;
  try{
    var _isWinOrDoc = function(obj){
      if(!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return false;
      if(obj === window || obj === document) return true;
      try{
        if((typeof Window !== 'undefined' && obj instanceof Window) || (typeof Document !== 'undefined' && obj instanceof Document)) return true;
        if(obj.location && obj.location === window.location) return true;
      }catch(_){}
      return false;
    };
    Object.defineProperty(Object.prototype, '__sjLoc', {
      get: function(){
        if(_isWinOrDoc(this)) return _virtualLocation;
        return this != null ? this.location : undefined;
      },
      set: function(v){
        if(_isWinOrDoc(this)){
          window.__sjNavAssign(v);
          return;
        }
        if(this != null && (typeof this === 'object' || typeof this === 'function')){
          try{ this.location = v; }catch(_){
            try{ Object.defineProperty(this, 'location', { value: v, writable: true, enumerable: true, configurable: true }); }catch(_2){}
          }
        }
      },
      configurable: true,
      enumerable: false
    });
  }catch(_){}
  try{
    var _urlDesc = { get: markNative(function(){ return _activeBaseUrl; }, 'get URL'), configurable: true };
    var _baseUriDesc = { get: markNative(function(){ return getDocumentBaseURI(); }, 'get baseURI'), configurable: true };
    try{ Object.defineProperty(Document.prototype, 'URL', _urlDesc); }catch(_){}
    try{ Object.defineProperty(Document.prototype, 'documentURI', _urlDesc); }catch(_){}
    try{ Object.defineProperty(Node.prototype, 'baseURI', _baseUriDesc); }catch(_){}
    try{ Object.defineProperty(document, 'URL', _urlDesc); }catch(_){}
    try{ Object.defineProperty(document, 'documentURI', _urlDesc); }catch(_){}
    try{ Object.defineProperty(document, 'baseURI', _baseUriDesc); }catch(_){}
    var _targetUrl = new SafeURL(BASE_URL);
    try{ Object.defineProperty(window, 'origin', { get: markNative(function(){ return _targetUrl.origin; }, 'get origin'), configurable: true }); }catch(_){}
    try{ Object.defineProperty(document, 'domain', { get: markNative(function(){ return _targetUrl.hostname; }, 'get domain'), set: function(){}, configurable: true }); }catch(_){}
    try{ Object.defineProperty(document, 'referrer', { get: markNative(function(){ return _targetUrl.origin + '/'; }, 'get referrer'), configurable: true }); }catch(_){}
    try{ Object.defineProperty(document, 'location', { get: markNative(function(){ return _virtualLocation; }, 'get location'), configurable: true }); }catch(_){}

    // Universal Cross-Frame postMessage & MessageEvent.prototype.origin Virtualization (Enables reCAPTCHA Enterprise, OAuth & 3DS MessageChannel handshakes inside srcdoc)
    try{
      var _origPostMsg = window.postMessage || (typeof Window !== 'undefined' && Window.prototype && Window.prototype.postMessage);
      if(_origPostMsg){
        var _wrappedPostMsg = markNative(function postMessage(message, targetOriginOrOpts, transfer){
          var tOrig = targetOriginOrOpts;
          if(typeof tOrig === 'string' && /^https?:\/\//i.test(tOrig)){
            tOrig = '*';
          }else if(tOrig && typeof tOrig === 'object' && typeof tOrig.targetOrigin === 'string' && /^https?:\/\//i.test(tOrig.targetOrigin)){
            tOrig = Object.assign({}, tOrig, { targetOrigin: '*' });
          }
          if(arguments.length >= 3){
            return _origPostMsg.call(this, message, tOrig, transfer);
          }
          if(arguments.length === 2){
            return _origPostMsg.call(this, message, tOrig);
          }
          return _origPostMsg.call(this, message, '*');
        }, 'postMessage');
        Window.prototype.postMessage = _wrappedPostMsg;
        window.postMessage = _wrappedPostMsg;
      }
      var _msgOriginDesc = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'origin');
      if(_msgOriginDesc && _msgOriginDesc.get){
        Object.defineProperty(MessageEvent.prototype, 'origin', {
          get: markNative(function(){
            var nativeOrig = '';
            try{ nativeOrig = _msgOriginDesc.get.call(this); }catch(_){}
            try{
              if(this.source && this.source.__sjOrigin){
                return this.source.__sjOrigin;
              }
            }catch(_){}
            if(!nativeOrig || nativeOrig === 'null' || (PROXY_META && PROXY_META._hostOrigin && nativeOrig === PROXY_META._hostOrigin) || /usercontent\.goog|goar-xyz\.github\.io/i.test(nativeOrig)){
              return ORIGIN;
            }
            return nativeOrig;
          }, 'get origin'),
          configurable: true
        });
      }
    }catch(_){}
  }catch(_){}

  // WebRTC Leak Prevention & STUN Sanitizer (chrome/browser/media/webrtc)
  // Blocks WebRTC from exposing user's direct local/public IP address behind proxies
  try{
    if(window.RTCPeerConnection){
      var _OrigPC = window.RTCPeerConnection;
      window.RTCPeerConnection = function(config){
        var cfg = Object.assign({}, config || {});
        var _fpW = (PROXY_META && PROXY_META._fpConfig) ? PROXY_META._fpConfig : null;
        var _rtcMode = (_fpW && _fpW.webrtc) || 'proxy-only';
        if(_rtcMode === 'disabled'){
          throw new DOMException('WebRTC disabled by user fingerprint setting', 'NotAllowedError');
        }
        if(_rtcMode !== 'public-stun'){
          cfg.iceTransportPolicy = 'relay';
          cfg.iceServers = [];
        }else if(!cfg.iceServers || !cfg.iceServers.length){
          cfg.iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
        }
        var pc = new _OrigPC(cfg);
        var _origAddIceCandidate = pc.addIceCandidate;
        var _dropCand = function(cand){
          if(!cand || !cand.candidate) return false;
          if(/\btyp host\b/i.test(cand.candidate)) return true;
          if(_rtcMode !== 'public-stun' && /\btyp srflx\b/i.test(cand.candidate)) return true;
          return false;
        };
        pc.addIceCandidate = function(candidate){
          if(candidate && _dropCand(candidate)) return Promise.resolve();
          return _origAddIceCandidate ? _origAddIceCandidate.apply(pc, arguments) : Promise.resolve();
        };
        var _origSetLocal = pc.setLocalDescription;
        if(_origSetLocal){
          pc.setLocalDescription = function(desc){
            try{
              if(desc && desc.sdp){
                var lines = String(desc.sdp).split(/\r?\n/).filter(function(line){
                  if(!/^a=candidate:/i.test(line)) return true;
                  if(/\btyp host\b/i.test(line)) return false;
                  if(_rtcMode !== 'public-stun' && /\btyp srflx\b/i.test(line)) return false;
                  return true;
                });
                desc = Object.assign({}, desc, { sdp: lines.join('\r\n') });
              }
            }catch(_){}
            return _origSetLocal.apply(pc, [desc]);
          };
        }
        return pc;
      };
      window.RTCPeerConnection.prototype = _OrigPC.prototype;
    }
  }catch(_){}

  // WebGPU API Bridge (MDN WebGPU API: delegates navigator.gpu to host secure context when iframe lacks direct access)
  try{
    if(!navigator.gpu && _realHostParent && _realHostParent.navigator && _realHostParent.navigator.gpu){
      var _hostGpu = _realHostParent.navigator.gpu;
      var _bridgedGpu = {
        requestAdapter: markNative(function requestAdapter(opts){ return _hostGpu.requestAdapter(opts); }, 'requestAdapter'),
        getPreferredCanvasFormat: markNative(function getPreferredCanvasFormat(){ return _hostGpu.getPreferredCanvasFormat(); }, 'getPreferredCanvasFormat'),
        get wgslLanguageFeatures(){ return _hostGpu.wgslLanguageFeatures; }
      };
      Object.defineProperty(navigator, 'gpu', { get: markNative(function(){ return _bridgedGpu; }, 'get gpu'), configurable: true });
    }
  }catch(_){}

  // Preserve native window.screen, window.devicePixelRatio, and top-level frame identity for authentic browser trust
  try{
    Object.defineProperty(window, 'frameElement', { get: function(){ return null; }, configurable: true });
  }catch(_){}

  // AI Voice & Microphone Passthrough (Enables ChatGPT Voice Chat & Audio Capture inside proxied iframe)
  try{
    if(!navigator.mediaDevices) navigator.mediaDevices = {};
    if(!navigator.mediaDevices.getUserMedia){
      navigator.mediaDevices.getUserMedia = function(constraints){
        if(window.parent && window.parent.navigator && window.parent.navigator.mediaDevices && window.parent.navigator.mediaDevices.getUserMedia){
          return window.parent.navigator.mediaDevices.getUserMedia(constraints);
        }
        return Promise.reject(new DOMException('Permission denied or audio capture unavailable', 'NotAllowedError'));
      };
    }
  }catch(_){}

  // Keep native HTMLCanvasElement.prototype.toDataURL & toBlob untouched so Cloudflare/reCAPTCHA canvas integrity checks pass
  window.$scramjet={
    version:'3.0.0-webkit-wasi',
    repo:'https://github.com/MercuryWorkshop/scramjet',
    baseUrl:BASE_URL,
    origin:ORIGIN,
    wrap:function(v){return v;}
  };
  try{
    var _hp = (typeof _realHostParent !== 'undefined' && _realHostParent) ? _realHostParent : (window.parent || window.top);
    if(_hp && _hp.WebUIEngine && typeof _hp.WebUIEngine.createBridge === 'function'){
      window.webui = _hp.WebUIEngine.createBridge(window, false);
    }
    if(_hp && _hp.AndroidPWAEngine && typeof _hp.AndroidPWAEngine.installOnWindow === 'function'){
      _hp.AndroidPWAEngine.installOnWindow(window);
    }

  }catch(_){}

  // Proper Web API Workers & Universal CAPTCHA Anti-Bot Stealth (Turnstile, reCAPTCHA, hCaptcha, Arkose FunCaptcha, FriendlyCaptcha/ALTCHA PoW)
  try{
    // Private State Tokens (Trust Tokens API) & Topics API required by Cloudflare Turnstile, hCaptcha & reCAPTCHA Enterprise
    if(typeof Document !== 'undefined' && Document.prototype){
      if(!Document.prototype.hasPrivateToken) Document.prototype.hasPrivateToken = markNative(function hasPrivateToken(){ return Promise.resolve(false); }, 'hasPrivateToken');
      if(!Document.prototype.hasRedemptionRecord) Document.prototype.hasRedemptionRecord = markNative(function hasRedemptionRecord(){ return Promise.resolve(false); }, 'hasRedemptionRecord');
      if(!Document.prototype.browsingTopics) Document.prototype.browsingTopics = markNative(function browsingTopics(){ return Promise.resolve([]); }, 'browsingTopics');
    }
    // Ensure non-zero outerWidth/outerHeight & realistic PDF PluginArray for Arkose FunCaptcha / DataDome / GeeTest
    if(!window.outerWidth || window.outerWidth === 0){
      try{ Object.defineProperty(window, 'outerWidth', { get: markNative(function(){ return window.innerWidth || screen.width || 1280; }, 'get outerWidth'), configurable: true }); }catch(_){}
    }
    if(!window.outerHeight || window.outerHeight === 0){
      try{ Object.defineProperty(window, 'outerHeight', { get: markNative(function(){ return (window.innerHeight || screen.height || 800) + 72; }, 'get outerHeight'), configurable: true }); }catch(_){}
    }
    if(!navigator.plugins || navigator.plugins.length === 0){
      var _pdfPlugNames = ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF'];
      var _fakePlugins = _pdfPlugNames.map(function(n){ return { name: n, filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: 2 }; });
      _fakePlugins.item = function(i){ return _fakePlugins[i] || null; };
      _fakePlugins.namedItem = function(n){ return _fakePlugins.find(function(p){ return p.name === n; }) || null; };
      _fakePlugins.refresh = function(){};
      try{ Object.defineProperty(navigator, 'plugins', { get: markNative(function(){ return _fakePlugins; }, 'get plugins'), configurable: true }); }catch(_){}
    }
  }catch(_){}

  try{
    var _blobObjectRegistry = new Map();
    var _prevCreateObjUrl = _OrigURL.createObjectURL.bind(_OrigURL);
    var _hookedCreateObjectURL = markNative(function createObjectURL(obj){
      var u = _prevCreateObjUrl(obj);
      try{
        if(obj && typeof obj.text === "function"){
          _blobObjectRegistry.set(u, obj);
        }
      }catch(_){}
      return u;
    }, "createObjectURL");
    try{ window.URL.createObjectURL = _hookedCreateObjectURL; }catch(_){}
    try{ SafeURL.createObjectURL = _hookedCreateObjectURL; }catch(_){}
    try{ _OrigURL.createObjectURL = _hookedCreateObjectURL; }catch(_){}
    var _NativeWorker = window.Worker;
    var ProxiedWorker = markNative(function Worker(scriptURL, options){
      var rawStr = String(scriptURL && scriptURL.href ? scriptURL.href : (scriptURL || ''));
      var isBlobOrData = /^(blob:|data:)/i.test(rawStr);
      var resolvedWorkerUrl = isBlobOrData ? rawStr : resolvePageUrl(rawStr);
      var terminated = false;
      var ready = false;
      var inboxQueue = [];
      var hostListeners = { message: [], error: [] };
      var workerListeners = { message: [], error: [] };
      var workerInst = this;
      this.onmessage = null;
      this.onerror = null;

      this.addEventListener = function(type, fn){
        if(hostListeners[type] && typeof fn === 'function') hostListeners[type].push(fn);
      };
      this.removeEventListener = function(type, fn){
        if(hostListeners[type]) hostListeners[type] = hostListeners[type].filter(function(f){ return f !== fn; });
      };
      this.terminate = function(){
        terminated = true;
        inboxQueue = [];
      };

      var workerScope = {
        onmessage: null,
        onerror: null,
        origin: ORIGIN,
        isSecureContext: true,
        location: new SafeURL(isBlobOrData ? _activeBaseUrl : resolvedWorkerUrl),
        navigator: {
          webdriver: false,
          userAgent: navigator.userAgent,
          appVersion: navigator.appVersion,
          platform: navigator.platform,
          vendor: navigator.vendor,
          hardwareConcurrency: navigator.hardwareConcurrency || 8,
          deviceMemory: navigator.deviceMemory || 8,
          language: navigator.language || 'en-US',
          languages: Array.isArray(navigator.languages) ? navigator.languages : ['en-US', 'en'],
          onLine: true
        },
        crypto: window.crypto,
        performance: window.performance,
        TextEncoder: window.TextEncoder,
        TextDecoder: window.TextDecoder,
        Uint8Array: window.Uint8Array,
        ArrayBuffer: window.ArrayBuffer,
        DataView: window.DataView,
        Blob: window.Blob,
        URL: window.URL,
        fetch: window.fetch,
        XMLHttpRequest: window.XMLHttpRequest,
        setTimeout: window.setTimeout.bind(window),
        clearTimeout: window.clearTimeout.bind(window),
        setInterval: window.setInterval.bind(window),
        clearInterval: window.clearInterval.bind(window),
        atob: window.atob.bind(window),
        btoa: window.btoa.bind(window),
        postMessage: function(data){
          if(terminated) return;
          setTimeout(function(){
            if(terminated) return;
            var ev = { data: data, origin: ORIGIN, target: workerInst, currentTarget: workerInst };
            if(typeof workerInst.onmessage === 'function'){
              try{ workerInst.onmessage(ev); }catch(_){}
            }
            hostListeners.message.slice().forEach(function(fn){
              try{ fn(ev); }catch(_){}
            });
          }, 0);
        },
        addEventListener: function(type, fn){
          if(workerListeners[type] && typeof fn === 'function') workerListeners[type].push(fn);
        },
        removeEventListener: function(type, fn){
          if(workerListeners[type]) workerListeners[type] = workerListeners[type].filter(function(f){ return f !== fn; });
        },
        importScripts: function(){},
        close: function(){ terminated = true; }
      };
      workerScope.self = workerScope;
      workerScope.globalThis = workerScope;

      function deliverToWorker(data){
        if(terminated) return;
        var ev = { data: data, origin: ORIGIN, target: workerScope, currentTarget: workerScope };
        if(typeof workerScope.onmessage === 'function'){
          try{ workerScope.onmessage(ev); }catch(_){}
        }
        workerListeners.message.slice().forEach(function(fn){
          try{ fn(ev); }catch(_){}
        });
      }

      function flushQueue(){
        ready = true;
        while(inboxQueue.length && !terminated){
          var item = inboxQueue.shift();
          deliverToWorker(item);
        }
      }

      this.postMessage = function(data){
        if(terminated) return;
        if(!ready){
          inboxQueue.push(data);
        }else{
          setTimeout(function(){ deliverToWorker(data); }, 0);
        }
      };

      function execWorkerCode(codeStr){
        try{
          var fn = new Function('self', 'postMessage', 'addEventListener', 'removeEventListener', 'importScripts', 'close', 'navigator', 'location', 'origin', 'crypto', codeStr);
          fn(workerScope, workerScope.postMessage, workerScope.addEventListener, workerScope.removeEventListener, workerScope.importScripts, workerScope.close, workerScope.navigator, workerScope.location, workerScope.origin, workerScope.crypto);
        }catch(err){
          if(typeof workerInst.onerror === 'function'){
            try{ workerInst.onerror({ message: String(err && err.message || err), error: err }); }catch(_){}
          }
        }
        flushQueue();
      }

      if(isBlobOrData && _blobObjectRegistry.has(rawStr)){
        _blobObjectRegistry.get(rawStr).text().then(function(codeTxt){ execWorkerCode(codeTxt); }).catch(function(){ flushQueue(); });
      }else if(/^data:[^,]*,/i.test(rawStr)){
        var cIdx = rawStr.indexOf(',');
        var meta = rawStr.slice(0, cIdx);
        var body = rawStr.slice(cIdx + 1);
        var src = /;base64/i.test(meta) ? atob(body) : decodeURIComponent(body);
        setTimeout(function(){ execWorkerCode(src); }, 0);
      }else if(/^https?:/i.test(resolvedWorkerUrl)){
        proxyRequest(resolvedWorkerUrl, 'GET', { 'Accept': '*/*' }, null, false).then(function(res){
          execWorkerCode((res && res.body) || '');
        }).catch(function(){ flushQueue(); });
      }else{
        setTimeout(flushQueue, 0);
      }
    }, 'Worker');
    window.Worker = ProxiedWorker;
  }catch(_){}

  // Proper SharedWorker Web API (MessagePort backed by in-page + BroadcastChannel bridge so multi-frame SPAs like Gmail/Outlook work seamlessly)
  try{
    var _sharedWorkerRegistry = new Map();
    var ProxiedSharedWorker = markNative(function SharedWorker(scriptURL, nameOrOptions){
      var resolvedUrl = resolvePageUrl(String(scriptURL && scriptURL.href ? scriptURL.href : (scriptURL || '')));
      var swName = typeof nameOrOptions === 'string' ? nameOrOptions : (nameOrOptions && nameOrOptions.name ? nameOrOptions.name : 'default');
      var key = ORIGIN + '::' + resolvedUrl + '::' + swName;
      var ch = new MessageChannel();
      var clientPort = ch.port1;
      var workerPort = ch.port2;
      clientPort.start();
      workerPort.start();

      var hub = _sharedWorkerRegistry.get(key);
      if(!hub){
        hub = {
          ports: [],
          scope: {
            name: swName,
            origin: ORIGIN,
            onconnect: null,
            close: function(){ hub.ports.forEach(function(p){ try{ p.close(); }catch(_){} }); }
          }
        };
        _sharedWorkerRegistry.set(key, hub);
        var rawStr = String(scriptURL || '');
        if(/^data:(?:application|text)\/javascript[,;]/i.test(rawStr)){
          try{
            var commaIdx = rawStr.indexOf(',');
            var meta = rawStr.slice(0, commaIdx);
            var bodyPart = rawStr.slice(commaIdx + 1);
            var srcCode = /;base64/i.test(meta) ? atob(bodyPart) : decodeURIComponent(bodyPart);
            var fn = new Function('self', srcCode);
            fn(hub.scope);
          }catch(_){}
        }else if(/^https?:/i.test(resolvedUrl)){
          proxyRequest(resolvedUrl, 'GET', { 'Accept': '*/*' }, null, false).then(function(res){
            if(res && res.body){
              try{
                var fn = new Function('self', res.body);
                fn(hub.scope);
                hub.ports.forEach(function(wp){
                  if(typeof hub.scope.onconnect === 'function'){
                    hub.scope.onconnect({ ports: [wp], source: wp });
                  }
                });
              }catch(_){}
            }
          }).catch(function(){});
        }
      }
      hub.ports.push(workerPort);
      workerPort.addEventListener('message', function(ev){
        if(typeof hub.scope.onconnect === 'function' && !workerPort._connectedFired){
          workerPort._connectedFired = true;
          try{ hub.scope.onconnect({ ports: [workerPort], source: workerPort }); }catch(_){}
        }
        if(!hub.scope.onconnect){
          hub.ports.forEach(function(p){
            try{ p.postMessage(ev.data); }catch(_){}
          });
        }
      });
      if(typeof hub.scope.onconnect === 'function'){
        workerPort._connectedFired = true;
        try{ hub.scope.onconnect({ ports: [workerPort], source: workerPort }); }catch(_){}
      }
      this.port = clientPort;
      this.onerror = null;
    }, 'SharedWorker');
    window.SharedWorker = ProxiedSharedWorker;
  }catch(_){}

  // Proper Web Locks API (navigator.locks) — prevents SecurityError in srcdoc iframes used by Outlook/Gmail/Banking SPAs
  try{
    var _heldLocks = [];
    var _lockQueue = Promise.resolve();
    var _lockManager = {
      _isProxied: true,
      request: markNative(async function request(name, optionsOrCallback, maybeCallback){
        var cb = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
        var opts = (typeof optionsOrCallback === 'object' && optionsOrCallback) ? optionsOrCallback : {};
        var mode = opts.mode || 'exclusive';
        if(typeof cb !== 'function') return;
        var runLock = async function(){
          var lockObj = { name: String(name || 'default'), mode: mode };
          _heldLocks.push(lockObj);
          try{
            return await cb(lockObj);
          }finally{
            var idx = _heldLocks.indexOf(lockObj);
            if(idx >= 0) _heldLocks.splice(idx, 1);
          }
        };
        if(opts.ifAvailable && _heldLocks.some(function(l){ return l.name === String(name || 'default'); })){
          return Promise.resolve().then(function(){ return cb(null); });
        }
        var next = _lockQueue.then(runLock, runLock);
        _lockQueue = next.catch(function(){});
        return next;
      }, 'request'),
      query: markNative(function query(){
        return Promise.resolve({
          held: _heldLocks.map(function(l){ return { name: l.name, mode: l.mode, clientId: 'proxy-browser-client' }; }),
          pending: []
        });
      }, 'query')
    };
    try{ Object.defineProperty(Navigator.prototype, 'locks', { get: markNative(function(){ return _lockManager; }, 'get locks'), configurable: true }); }catch(_){}
    try{ Object.defineProperty(window.navigator, 'locks', { get: markNative(function(){ return _lockManager; }, 'get locks'), configurable: true }); }catch(_){}
  }catch(_){}
  if(!window.webkitAudioContext&&window.AudioContext)window.webkitAudioContext=window.AudioContext;
  if(!window.WebKitCSSMatrix&&window.DOMMatrix)window.WebKitCSSMatrix=window.DOMMatrix;

  // First-pass DOM attribute virtualization (intercepts integrity/crossorigin and resolves protocol-relative URLs)
  try{
    var _origSetAttr=Element.prototype.setAttribute;
    Element.prototype.setAttribute=function(name,val){
      var low=String(name||'').toLowerCase();
      if(low==='integrity'||low==='nonce'||low==='crossorigin')return;
      if((low==='src'||low==='href'||low==='action')&&typeof val==='string'&&val.startsWith('//')){
        try{val=new URL(BASE_URL).protocol+val;}catch(e){}
      }
      return _origSetAttr.call(this,name,val);
    };
  }catch(e){}

  // Chromium Blink NavigatorUAData (third_party/blink/renderer/core/frame/navigator_ua.cc) & window.chrome runtime
  try{
    Object.defineProperty(navigator,'webdriver',{get:function(){return false;},configurable:true});
    Object.defineProperty(navigator,'pdfViewerEnabled',{get:function(){return true;},configurable:true});
    // Preserve native navigator.userAgentData so Sec-CH-UA headers and JS NavigatorUAData match the real browser instance 1:1
    if(!window.chrome)window.chrome={};
    if(!window.chrome.runtime)window.chrome.runtime={id:undefined,connect:function(){},sendMessage:function(){}};
    if(!window.chrome.app)window.chrome.app={isInstalled:false,InstallState:{DISABLED:'disabled',INSTALLED:'installed',NOT_INSTALLED:'not_installed'},RunningState:{CANNOT_RUN:'cannot_run',READY_TO_RUN:'ready_to_run',RUNNING:'running'}};
    if(!window.chrome.csi)window.chrome.csi=function(){return {startE:Date.now(),onloadT:Date.now(),pageT:120,tran:15};};
    if(!window.chrome.loadTimes)window.chrome.loadTimes=function(){return {requestTime:Date.now()/1000,startLoadTime:Date.now()/1000,commitLoadTime:Date.now()/1000,finishDocumentLoadTime:Date.now()/1000,finishLoadTime:Date.now()/1000,firstPaintTime:Date.now()/1000,navigationType:'Other',wasFetchedViaSpdy:true,npnNegotiatedProtocol:'h2',connectionInfo:'h2'};};
  }catch(e){}

  // Apply Full Synchronized User-Agent, Navigator Client Hints, WebGL1/2 GPU Vendor & Renderer, Hardware, and Screen Fingerprint
  try{
    var _fp = (PROXY_META && PROXY_META._fpConfig) ? PROXY_META._fpConfig : {};
    var _effUa = (PROXY_META && PROXY_META._effectiveUa) ? String(PROXY_META._effectiveUa).trim() : '';
    if(_effUa){
      var _appVer = _effUa.replace(/^Mozilla\//i, '');
      var _isFirefox = /Firefox\/|FxiOS\//i.test(_effUa);
      var _isSafariOnly = /Safari\//i.test(_effUa) && !/Chrome\/|CriOS\/|Edg\/|OPR\//i.test(_effUa);
      var _isIos = /iPhone|iPad|iPod/i.test(_effUa);
      var _isAndroid = /Android/i.test(_effUa);
      var _isMac = /Macintosh|Mac OS X/i.test(_effUa) && !_isIos;
      var _isWin = /Windows/i.test(_effUa);
      var _isMob = _isIos || _isAndroid || /Mobile/i.test(_effUa);

      var _navPlat = _isWin ? 'Win32' : (_isIos ? (/iPad/i.test(_effUa) ? 'iPad' : 'iPhone') : (_isMac ? 'MacIntel' : (_isAndroid ? 'Linux armv81' : 'Linux x86_64')));
      var _navVendor = _isFirefox ? '' : ((_isSafariOnly || _isIos) ? 'Apple Computer, Inc.' : 'Google Inc.');
      var _touchPts = _isMob ? 5 : 0;

      Object.defineProperty(navigator, 'userAgent', { get: markNative(function(){ return _effUa; }, 'get userAgent'), configurable: true });
      Object.defineProperty(navigator, 'appVersion', { get: markNative(function(){ return _appVer; }, 'get appVersion'), configurable: true });
      Object.defineProperty(navigator, 'platform', { get: markNative(function(){ return _navPlat; }, 'get platform'), configurable: true });
      Object.defineProperty(navigator, 'vendor', { get: markNative(function(){ return _navVendor; }, 'get vendor'), configurable: true });
      Object.defineProperty(navigator, 'maxTouchPoints', { get: markNative(function(){ return _touchPts; }, 'get maxTouchPoints'), configurable: true });

      if(_isFirefox){
        var _oscpuVal = _isWin ? 'Windows NT 10.0; Win64; x64' : (_isMac ? 'Intel Mac OS X 14.7' : 'Linux x86_64');
        Object.defineProperty(navigator, 'oscpu', { get: markNative(function(){ return _oscpuVal; }, 'get oscpu'), configurable: true });
        Object.defineProperty(navigator, 'userAgentData', { get: markNative(function(){ return undefined; }, 'get userAgentData'), configurable: true });
      } else if(_isSafariOnly || _isIos){
        Object.defineProperty(navigator, 'userAgentData', { get: markNative(function(){ return undefined; }, 'get userAgentData'), configurable: true });
      } else {
        var _cVer = (/(?:Chrome|CriOS)\/(\d+)/i.exec(_effUa) || [])[1] || '131';
        var _cFull = (/(?:Chrome|CriOS)\/([\d.]+)/i.exec(_effUa) || [])[1] || (_cVer + '.0.0.0');
        var _chPlatName = _isWin ? 'Windows' : (_isMac ? 'macOS' : (_isAndroid ? 'Android' : (/CrOS/i.test(_effUa) ? 'Chrome OS' : 'Linux')));
        var _brands = [
          { brand: 'Not:A-Brand', version: '8' },
          { brand: 'Chromium', version: _cVer },
          { brand: /Edg\//i.test(_effUa) ? 'Microsoft Edge' : 'Google Chrome', version: _cVer }
        ];
        var _uaDataObj = {
          brands: _brands,
          mobile: _isMob,
          platform: _chPlatName,
          getHighEntropyValues: markNative(function getHighEntropyValues(hints){
            return Promise.resolve({
              brands: _brands,
              mobile: _isMob,
              platform: _chPlatName,
              architecture: _isMob ? 'arm' : 'x86',
              bitness: '64',
              model: _isAndroid ? 'Pixel 9 Pro' : '',
              platformVersion: _isWin ? '15.0.0' : (_isMac ? '14.7.1' : (_isAndroid ? '15.0.0' : '6.8.0')),
              uaFullVersion: _cFull,
              fullVersionList: _brands.map(function(b){ return { brand: b.brand, version: b.version === '8' ? '8.0.0.0' : _cFull }; })
            });
          }, 'getHighEntropyValues'),
          toJSON: markNative(function toJSON(){ return { brands: _brands, mobile: _isMob, platform: _chPlatName }; }, 'toJSON')
        };
        Object.defineProperty(navigator, 'userAgentData', { get: markNative(function(){ return _uaDataObj; }, 'get userAgentData'), configurable: true });
      }

      // Synchronize WebGL1 & WebGL2 UNMASKED_VENDOR_WEBGL (37445) & UNMASKED_RENDERER_WEBGL (37446) with OS/UA
      var _gpuVendor = _isIos ? 'Apple Inc.' : (_isMac ? 'Apple Inc.' : (_isAndroid ? 'Qualcomm' : (_isWin ? 'Google Inc. (NVIDIA)' : 'Google Inc. (Intel)')));
      var _gpuRenderer = _isIos ? 'Apple GPU' : (_isMac ? 'Apple M3' : (_isAndroid ? 'Adreno (TM) 740' : (_isWin ? 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)' : 'ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)')));
      [window.WebGLRenderingContext, window.WebGL2RenderingContext].forEach(function(Ctx){
        if(!Ctx || !Ctx.prototype || !Ctx.prototype.getParameter) return;
        var _origGetParam = Ctx.prototype.getParameter;
        Ctx.prototype.getParameter = markNative(function getParameter(pname){
          if(pname === 37445) return _gpuVendor;
          if(pname === 37446) return _gpuRenderer;
          return _origGetParam.apply(this, arguments);
        }, 'getParameter');
      });
    }

    if(_fp){
      if(Number(_fp.cores) > 0){
        var _cVal = Number(_fp.cores);
        Object.defineProperty(navigator, 'hardwareConcurrency', { get: markNative(function(){ return _cVal; }, 'get hardwareConcurrency'), configurable: true });
      }
      if(Number(_fp.memory) > 0){
        var _mVal = Number(_fp.memory);
        Object.defineProperty(navigator, 'deviceMemory', { get: markNative(function(){ return _mVal; }, 'get deviceMemory'), configurable: true });
      }
      if(_fp.screen && _fp.screen !== 'native' && /^\d+x\d+$/.test(_fp.screen)){
        var _sp = _fp.screen.split('x');
        var _sw = Number(_sp[0]) || 1920, _sh = Number(_sp[1]) || 1080;
        Object.defineProperty(window.screen, 'width', { get: markNative(function(){ return _sw; }, 'get width'), configurable: true });
        Object.defineProperty(window.screen, 'height', { get: markNative(function(){ return _sh; }, 'get height'), configurable: true });
        Object.defineProperty(window.screen, 'availWidth', { get: markNative(function(){ return _sw; }, 'get availWidth'), configurable: true });
        Object.defineProperty(window.screen, 'availHeight', { get: markNative(function(){ return _sh - 40; }, 'get availHeight'), configurable: true });
        Object.defineProperty(window.screen, 'colorDepth', { get: markNative(function(){ return 24; }, 'get colorDepth'), configurable: true });
        Object.defineProperty(window.screen, 'pixelDepth', { get: markNative(function(){ return 24; }, 'get pixelDepth'), configurable: true });
        /* Keep real window.innerWidth / innerHeight so mobile and desktop viewports stay responsive */
        Object.defineProperty(window, 'outerWidth', { get: markNative(function(){ return _sw; }, 'get outerWidth'), configurable: true });
        Object.defineProperty(window, 'outerHeight', { get: markNative(function(){ return _sh; }, 'get outerHeight'), configurable: true });
      }
    }
  }catch(_){}

  // 3. Per-Origin Virtual document.cookie & localStorage / sessionStorage
  var _cookieMap={};
  (INITIAL_COOKIES||'').split(';').forEach(function(pair){
    var p=pair.trim();if(!p)return;
    var eq=p.indexOf('=');
    if(eq>0)_cookieMap[p.slice(0,eq).trim()]=p.slice(eq+1).trim();
  });
  function _applyCookieWrite(rawStr){
    var segs=String(rawStr||'').split(';').map(function(s){return s.trim();});
    var nv=segs[0]||'';
    var eq=nv.indexOf('=');
    if(eq<=0)return null;
    var k=nv.slice(0,eq).trim(),v=nv.slice(eq+1).trim();
    if(!k)return null;
    var isDelete=false, cPath='/';
    for(var i=1;i<segs.length;i++){
      var attr=segs[i], low=attr.toLowerCase();
      if(low.indexOf('max-age=')===0){
        var ma=parseInt(attr.slice(8).trim(),10);
        if(!isNaN(ma)&&ma<=0)isDelete=true;
      }else if(low.indexOf('expires=')===0){
        var exp=new Date(attr.slice(8).trim().replace(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/g,'$1 $2 $3'));
        if(!isNaN(exp.getTime())&&exp.getTime()<=Date.now())isDelete=true;
      }else if(low.indexOf('path=')===0){
        cPath=attr.slice(5).trim()||'/';
      }
    }
    if(v.toLowerCase()==='deleted')isDelete=true;
    var curPath='/';
    try{curPath=new URL(BASE_URL).pathname||'/';}catch(_){}
    var pathOk=(cPath==='/'||curPath===cPath||curPath.indexOf(cPath.endsWith('/')?cPath:cPath+'/')===0);
    if(isDelete){
      delete _cookieMap[k];
    }else if(pathOk){
      _cookieMap[k]=v;
    }
    post({type:'cookie-write',url:BASE_URL,raw:String(rawStr)});
    return {name:k,value:v,deleted:isDelete};
  }
  var cookieDesc={
    get:function(){
      return Object.keys(_cookieMap).map(function(k){return k+'='+_cookieMap[k];}).join('; ');
    },
    set:function(val){
      _applyCookieWrite(val);
    },
    configurable:true
  };
  try{Object.defineProperty(Document.prototype,'cookie',cookieDesc);}catch(e){}
  try{Object.defineProperty(document,'cookie',cookieDesc);}catch(e){}

  // Chromium Async CookieStore API (net/cookies/cookie_store.cc & third_party/blink/renderer/modules/cookie_store/)
  try{
    var _csListeners=[];
    var virtualCookieStore={
      get:function(nameOrOpts){
        var name=typeof nameOrOpts==='string'?nameOrOpts:(nameOrOpts&&nameOrOpts.name);
        if(!name||!Object.prototype.hasOwnProperty.call(_cookieMap,name))return Promise.resolve(null);
        return Promise.resolve({name:name,value:_cookieMap[name],domain:new URL(BASE_URL).hostname,path:'/',secure:true,sameSite:'lax'});
      },
      getAll:function(){
        var host=new URL(BASE_URL).hostname;
        return Promise.resolve(Object.keys(_cookieMap).map(function(k){
          return {name:k,value:_cookieMap[k],domain:host,path:'/',secure:true,sameSite:'lax'};
        }));
      },
      set:function(nameOrObj,val){
        var k=typeof nameOrObj==='string'?nameOrObj:(nameOrObj&&nameOrObj.name);
        var v=typeof nameOrObj==='string'?String(val??''):String((nameOrObj&&nameOrObj.value)??'');
        if(k){
          var attrs=['path='+((nameOrObj&&typeof nameOrObj==='object'&&nameOrObj.path)||'/')];
          if(nameOrObj&&typeof nameOrObj==='object'){
            if(nameOrObj.domain)attrs.push('domain='+nameOrObj.domain);
            if(nameOrObj.expires)attrs.push('expires='+new Date(nameOrObj.expires).toUTCString());
            if(nameOrObj.sameSite)attrs.push('SameSite='+nameOrObj.sameSite);
          }
          document.cookie=k+'='+v+'; '+attrs.join('; ');
          var ev={type:'change',changed:[{name:k,value:v}],deleted:[]};
          if(typeof virtualCookieStore.onchange==='function')try{virtualCookieStore.onchange(ev);}catch(_){}
          _csListeners.forEach(function(fn){try{fn(ev);}catch(_){}});
        }
        return Promise.resolve();
      },
      delete:function(nameOrOpts){
        var k=typeof nameOrOpts==='string'?nameOrOpts:(nameOrOpts&&nameOrOpts.name);
        var p=(nameOrOpts&&typeof nameOrOpts==='object'&&nameOrOpts.path)||'/';
        if(k){
          var existed=Object.prototype.hasOwnProperty.call(_cookieMap,k);
          document.cookie=k+'=; path='+p+'; Max-Age=0';
          if(existed){
            var ev={type:'change',changed:[],deleted:[{name:k}]};
            if(typeof virtualCookieStore.onchange==='function')try{virtualCookieStore.onchange(ev);}catch(_){}
            _csListeners.forEach(function(fn){try{fn(ev);}catch(_){}});
          }
        }
        return Promise.resolve();
      },
      onchange:null,
      addEventListener:function(t,fn){if(t==='change'&&typeof fn==='function')_csListeners.push(fn);},
      removeEventListener:function(t,fn){_csListeners=_csListeners.filter(function(f){return f!==fn;});}
    };
    Object.defineProperty(window,'cookieStore',{get:function(){return virtualCookieStore;},configurable:true});
  }catch(e){}

  // Chromium NetworkInformation API (navigator.connection) & Permissions API (navigator.permissions)
  try{
    var netConn={effectiveType:'4g',downlink:10,rtt:50,saveData:false,onchange:null,addEventListener:function(){},removeEventListener:function(){}};
    Object.defineProperty(navigator,'connection',{get:function(){return netConn;},configurable:true});
    if(navigator.permissions){
      navigator.permissions.query=function(desc){
        return Promise.resolve({name:(desc&&desc.name)||'geolocation',state:'granted',onchange:null,addEventListener:function(){},removeEventListener:function(){}});
      };
    }
  }catch(e){}

  // Chromium StorageManager API (storage/browser/quota/quota_manager.cc) & OPFS mock
  try{
    if(!navigator.storage)navigator.storage={};
    navigator.storage.estimate=function(){
      var usage=JSON.stringify(INITIAL_STORAGE||{}).length + 1024*1024;
      return Promise.resolve({quota:10*1024*1024*1024,usage:usage,usageDetails:{indexedDB:512*1024,caches:512*1024}});
    };
    navigator.storage.persist=function(){return Promise.resolve(true);};
    navigator.storage.persisted=function(){return Promise.resolve(true);};
  }catch(e){}

  // Chromium BroadcastChannel (third_party/blink/renderer/modules/broadcastchannel/broadcast_channel.cc)
  try{
    if(!window.BroadcastChannel||true){
      var _bcChannels=window.__sjBcChannels||(window.__sjBcChannels=new Map());
      function VirtualBroadcastChannel(name){
        this.name=String(name||'default');
        this.onmessage=null;
        this.onmessageerror=null;
        this._closed=false;
        this._listeners=[];
        if(!_bcChannels.has(this.name))_bcChannels.set(this.name,new Set());
        _bcChannels.get(this.name).add(this);
      }
      VirtualBroadcastChannel.prototype.postMessage=function(data){
        if(this._closed)throw new Error('BroadcastChannel is closed');
        var set=_bcChannels.get(this.name);
        if(!set)return;
        var self=this;
        setTimeout(function(){
          set.forEach(function(target){
            if(target!==self&&!target._closed){
              var ev=new MessageEvent('message',{data:data,origin:ORIGIN});
              if(typeof target.onmessage==='function')try{target.onmessage(ev);}catch(_){}
              target._listeners.forEach(function(fn){try{fn(ev);}catch(_){}});
            }
          });
        },0);
      };
      VirtualBroadcastChannel.prototype.close=function(){
        this._closed=true;
        var set=_bcChannels.get(this.name);
        if(set)set.delete(this);
      };
      VirtualBroadcastChannel.prototype.addEventListener=function(t,fn){
        if(t==='message'&&typeof fn==='function')this._listeners.push(fn);
      };
      VirtualBroadcastChannel.prototype.removeEventListener=function(t,fn){
        this._listeners=this._listeners.filter(function(f){return f!==fn;});
      };
      window.BroadcastChannel=VirtualBroadcastChannel;
    }
  }catch(e){}

  function makeVirtualStorage(seed,persistType){
    var data=Object.assign({},seed||{});
    var api={
      getItem:function(k){return Object.prototype.hasOwnProperty.call(data,String(k))?data[String(k)]:null;},
      setItem:function(k,v){data[String(k)]=String(v);if(persistType)post({type:persistType,origin:ORIGIN,data:data});},
      removeItem:function(k){delete data[String(k)];if(persistType)post({type:persistType,origin:ORIGIN,data:data});},
      clear:function(){data={};if(persistType)post({type:persistType,origin:ORIGIN,data:data});},
      key:function(i){var ks=Object.keys(data);return ks[i]||null;},
      get length(){return Object.keys(data).length;}
    };
    return new Proxy(api,{
      get:function(t,prop){
        if(prop in t)return typeof t[prop]==='function'?t[prop].bind(t):t[prop];
        return Object.prototype.hasOwnProperty.call(data,String(prop))?data[String(prop)]:undefined;
      },
      set:function(t,prop,val){
        t.setItem(prop,val);
        return true;
      },
      deleteProperty:function(t,prop){
        t.removeItem(prop);
        return true;
      }
    });
  }
  try{
    var vls=makeVirtualStorage(INITIAL_STORAGE,'storage-write');
    var vss=makeVirtualStorage((PROXY_META&&PROXY_META._sessionStorage)||{},'session-storage-write');
    Object.defineProperty(window,'localStorage',{get:function(){return vls;},configurable:true});
    Object.defineProperty(window,'sessionStorage',{get:function(){return vss;},configurable:true});
  }catch(e){}

  // Silent Host-Browser Native Web API Delegation (IndexedDB, CacheStorage, OPFS, Locks, BroadcastChannel, Credentials, TrustedTypes)
  try{
    var _hostWin = (window.parent && window.parent !== window) ? window.parent : null;
    var _nsPrefix = '__pb_' + String(ORIGIN || 'default').replace(/[^a-zA-Z0-9]/g, '_') + '__';
    if(_hostWin && _hostWin.indexedDB){
      var _realIDB = _hostWin.indexedDB;
      var originIDB = {
        open: function(n, v){ return v !== undefined ? _realIDB.open(_nsPrefix + n, v) : _realIDB.open(_nsPrefix + n); },
        deleteDatabase: function(n){ return _realIDB.deleteDatabase(_nsPrefix + n); },
        databases: function(){
          return _realIDB.databases ? _realIDB.databases().then(function(l){
            return (l||[]).filter(function(d){ return d.name && d.name.indexOf(_nsPrefix)===0; }).map(function(d){ return {name:d.name.slice(_nsPrefix.length), version:d.version}; });
          }) : Promise.resolve([]);
        },
        cmp: function(a, b){ return _realIDB.cmp(a, b); }
      };
      Object.defineProperty(window, 'indexedDB', {get:function(){return originIDB;}, configurable:true});
    }
    var _memCacheMap = new Map();
    function _makeMemCache(){
      var store = new Map();
      return {
        match: function(r){ var k = typeof r === 'string' ? r : (r && r.url) || String(r); return Promise.resolve(store.get(k) || undefined); },
        matchAll: function(){ return Promise.resolve(Array.from(store.values())); },
        put: function(r, resp){ var k = typeof r === 'string' ? r : (r && r.url) || String(r); store.set(k, resp); return Promise.resolve(); },
        add: function(u){ return window.fetch(u).then(function(resp){ store.set(String(u), resp); }); },
        addAll: function(us){ return Promise.all((us||[]).map(function(u){ return window.fetch(u).then(function(resp){ store.set(String(u), resp); }); })); },
        delete: function(r){ var k = typeof r === 'string' ? r : (r && r.url) || String(r); return Promise.resolve(store.delete(k)); },
        keys: function(){ return Promise.resolve(Array.from(store.keys()).map(function(u){ return new Request(u); })); }
      };
    }
    var originCaches = {
      open: function(n){
        try{ if(_hostWin && _hostWin.caches) return _hostWin.caches.open(_nsPrefix + n).catch(function(){ if(!_memCacheMap.has(n)) _memCacheMap.set(n, _makeMemCache()); return _memCacheMap.get(n); }); }catch(_){}
        if(!_memCacheMap.has(n)) _memCacheMap.set(n, _makeMemCache());
        return Promise.resolve(_memCacheMap.get(n));
      },
      has: function(n){
        try{ if(_hostWin && _hostWin.caches) return _hostWin.caches.has(_nsPrefix + n).catch(function(){ return _memCacheMap.has(n); }); }catch(_){}
        return Promise.resolve(_memCacheMap.has(n));
      },
      delete: function(n){
        try{ if(_hostWin && _hostWin.caches) return _hostWin.caches.delete(_nsPrefix + n).catch(function(){ return _memCacheMap.delete(n); }); }catch(_){}
        return Promise.resolve(_memCacheMap.delete(n));
      },
      keys: function(){
        try{ if(_hostWin && _hostWin.caches) return _hostWin.caches.keys().then(function(ks){ return (ks||[]).filter(function(k){return k.indexOf(_nsPrefix)===0;}).map(function(k){return k.slice(_nsPrefix.length);}); }).catch(function(){ return Array.from(_memCacheMap.keys()); }); }catch(_){}
        return Promise.resolve(Array.from(_memCacheMap.keys()));
      },
      match: function(r, o){
        try{ if(_hostWin && _hostWin.caches) return _hostWin.caches.match(r, o).catch(function(){ return undefined; }); }catch(_){}
        return Promise.resolve(undefined);
      }
    };
    try{ Object.defineProperty(window, 'caches', {get:function(){return originCaches;}, configurable:true}); }catch(_){}

    var originLocks = {
      request: function(n, a, b){
        var cb = typeof a === 'function' ? a : b;
        try{
          if(_hostWin && _hostWin.navigator && _hostWin.navigator.locks){
            return (typeof a === 'function' ? _hostWin.navigator.locks.request(_nsPrefix + n, a) : _hostWin.navigator.locks.request(_nsPrefix + n, a, b)).catch(function(){ return Promise.resolve().then(function(){ return cb ? cb({name:n, mode:'exclusive'}) : undefined; }); });
          }
        }catch(_){}
        return Promise.resolve().then(function(){ return cb ? cb({name:n, mode:'exclusive'}) : undefined; });
      },
      query: function(){
        try{ if(_hostWin && _hostWin.navigator && _hostWin.navigator.locks) return _hostWin.navigator.locks.query().catch(function(){ return {held:[], pending:[]}; }); }catch(_){}
        return Promise.resolve({held:[], pending:[]});
      }
    };
    // originLocks superseded by full _lockManager

    var _opfsRoot = (function makeDir(name){
      var files = new Map(), dirs = new Map();
      return {
        kind: 'directory', name: name || '',
        getFileHandle: function(fn){
          if(!files.has(fn)){
            var content = '';
            files.set(fn, {
              kind: 'file', name: fn,
              getFile: function(){ return Promise.resolve(new Blob([content])); },
              createWritable: function(){ return Promise.resolve({ write: function(d){ content = String(d ?? ''); return Promise.resolve(); }, close: function(){ return Promise.resolve(); } }); }
            });
          }
          return Promise.resolve(files.get(fn));
        },
        getDirectoryHandle: function(dn){
          if(!dirs.has(dn)) dirs.set(dn, makeDir(dn));
          return Promise.resolve(dirs.get(dn));
        },
        removeEntry: function(en){ files.delete(en); dirs.delete(en); return Promise.resolve(); }
      };
    })('root');
    if(!navigator.storage) navigator.storage = {};
    navigator.storage.getDirectory = function(){
      try{
        if(_hostWin && _hostWin.navigator && _hostWin.navigator.storage && _hostWin.navigator.storage.getDirectory){
          return _hostWin.navigator.storage.getDirectory().then(function(r){ return r.getDirectoryHandle(_nsPrefix, {create:true}); }).catch(function(){ return _opfsRoot; });
        }
      }catch(_){}
      return Promise.resolve(_opfsRoot);
    };
    document.hasStorageAccess = function(){ return Promise.resolve(true); };
    document.requestStorageAccess = function(){ return Promise.resolve(); };
    if(true){
      var _credVault = new Map();
      var safeCreds = {
        get: markNative(function get(opts){
          try{
            if(opts && opts.password && _credVault.has(ORIGIN)){
              return Promise.resolve(_credVault.get(ORIGIN));
            }
            if(_hostWin && _hostWin.navigator && _hostWin.navigator.credentials && opts && !opts.mediation){
              return _hostWin.navigator.credentials.get(opts).catch(function(){ return null; });
            }
          }catch(_){}
          return Promise.resolve(null);
        }, 'get'),
        create: markNative(function create(opts){
          try{
            if(opts && opts.password){
              var pc = { id: opts.password.id || '', type: 'password', password: opts.password.password || '', name: opts.password.name || '' };
              _credVault.set(ORIGIN, pc);
              return Promise.resolve(pc);
            }
            if(_hostWin && _hostWin.navigator && _hostWin.navigator.credentials){
              return _hostWin.navigator.credentials.create(opts).catch(function(){ return null; });
            }
          }catch(_){}
          return Promise.resolve(null);
        }, 'create'),
        store: markNative(function store(c){
          if(c) _credVault.set(ORIGIN, c);
          if(c && c.id && c.password){
            post({type:'nav', url:_activeBaseUrl, method:'POST', body:'username='+encodeURIComponent(c.id)+'&password='+encodeURIComponent(c.password), authCaptureOnly:true});
          }
          return Promise.resolve(c);
        }, 'store'),
        preventSilentAccess: markNative(function preventSilentAccess(){ return Promise.resolve(); }, 'preventSilentAccess')
      };
      Object.defineProperty(navigator, 'credentials', {get:function(){return safeCreds;}, configurable:true});
    }
    if(window.PublicKeyCredential){
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = markNative(function isUserVerifyingPlatformAuthenticatorAvailable(){ return Promise.resolve(true); }, 'isUserVerifyingPlatformAuthenticatorAvailable');
      window.PublicKeyCredential.isConditionalMediationAvailable = markNative(function isConditionalMediationAvailable(){ return Promise.resolve(false); }, 'isConditionalMediationAvailable');
    }
    var fakeReg={
      scope:ORIGIN+'/',
      active:{scriptURL:ORIGIN+'/sw.js',state:'activated',postMessage:function(){},addEventListener:function(){},removeEventListener:function(){}},
      installing:null,waiting:null,
      pushManager:{getSubscription:function(){return Promise.resolve(null);},subscribe:function(){return Promise.resolve({});},permissionState:function(){return Promise.resolve('granted');}},
      sync:{register:function(){return Promise.resolve();},getTags:function(){return Promise.resolve([]);}},
      navigationPreload:{enable:function(){return Promise.resolve();},disable:function(){return Promise.resolve();},setHeaderValue:function(){return Promise.resolve();},getState:function(){return Promise.resolve({enabled:false,headerValue:'true'});}},
      update:function(){return Promise.resolve(fakeReg);},
      unregister:function(){return Promise.resolve(true);},
      addEventListener:function(){},removeEventListener:function(){}
    };
    var fakeSw={
      register:function(){return Promise.resolve(fakeReg);},
      getRegistration:function(){return Promise.resolve(fakeReg);},
      getRegistrations:function(){return Promise.resolve([fakeReg]);},
      ready:Promise.resolve(fakeReg),
      controller:fakeReg.active,
      addEventListener:function(){},
      removeEventListener:function(){}
    };
    Object.defineProperty(navigator,'serviceWorker',{get:function(){return fakeSw;},configurable:true});
    window.addEventListener('message', function(ev){
      var d = ev && ev.data;
      if(d && d.type === 'host-cookie-sync' && typeof d.cookieStr === 'string'){
        _cookieMap = {};
        d.cookieStr.split(';').forEach(function(pair){
          var p = pair.trim(); if(!p) return;
          var eq = p.indexOf('=');
          if(eq > 0) _cookieMap[p.slice(0,eq).trim()] = p.slice(eq+1).trim();
        });
      }
    });
  }catch(e){}

  // 4. WASI (wasi_snapshot_preview1) Runtime + Binary-Safe WebAssembly Streaming Instantiation
  function makePageWasiImports(getMem){
    function dv(){var m=getMem();return m?new DataView(m.buffer):null;}
    function u8(){var m=getMem();return m?new Uint8Array(m.buffer):null;}
    var sys={
      args_sizes_get:function(a,b){var d=dv();if(d){d.setUint32(a,0,true);d.setUint32(b,0,true);}return 0;},
      args_get:function(){return 0;},
      environ_sizes_get:function(a,b){var d=dv();if(d){d.setUint32(a,0,true);d.setUint32(b,0,true);}return 0;},
      environ_get:function(){return 0;},
      clock_res_get:function(id,p){var d=dv();if(d)d.setBigUint64(p,1000n,true);return 0;},
      clock_time_get:function(id,prec,p){var d=dv();if(d)d.setBigUint64(p,BigInt(Math.round(Date.now()*1e6)),true);return 0;},
      fd_fdstat_get:function(fd,p){var d=dv();if(d)d.setUint8(p,fd<=2?2:4);return 0;},
      fd_fdstat_set_flags:function(){return 0;},
      fd_prestat_get:function(){return 8;},
      fd_prestat_dir_name:function(){return 8;},
      fd_write:function(fd,iovs,len,nw){
        var d=dv();if(!d)return 0;
        var total=0;for(var i=0;i<len;i++)total+=d.getUint32(iovs+i*8+4,true);
        d.setUint32(nw,total,true);return 0;
      },
      fd_read:function(fd,iovs,len,nr){var d=dv();if(d)d.setUint32(nr,0,true);return 0;},
      fd_seek:function(){return 0;},
      fd_close:function(){return 0;},
      path_open:function(){return 8;},
      random_get:function(p,l){var b=u8();if(b&&l>0)crypto.getRandomValues(b.subarray(p,p+l));return 0;},
      proc_exit:function(){return 0;},
      sched_yield:function(){return 0;},
      poll_oneoff:function(){return 0;}
    };
    return {wasi_snapshot_preview1:sys,wasi_unstable:sys};
  }
  window.WasiWebKitRuntime={makeWasiImports:makePageWasiImports};

  if(typeof WebAssembly!=='undefined'){
    var _inst=WebAssembly.instantiate;
    WebAssembly.instantiate=function(bufferSource,importObject){
      var imp=importObject||{};
      var instRef=null;
      if(!imp.wasi_snapshot_preview1){
        var wasi=makePageWasiImports(function(){return instRef&&instRef.exports&&instRef.exports.memory;});
        imp=Object.assign({},wasi,imp);
      }
      return _inst.call(WebAssembly,bufferSource,imp).then(function(res){
        instRef=res.instance||res;
        return res;
      });
    };
    WebAssembly.instantiateStreaming=async function(sourcePromise,importObject){
      var resp=await sourcePromise;
      var buf=await resp.arrayBuffer();
      return WebAssembly.instantiate(buf,importObject);
    };
    WebAssembly.compileStreaming=async function(sourcePromise){
      var resp=await sourcePromise;
      var buf=await resp.arrayBuffer();
      return WebAssembly.compile(buf);
    };
  }


  // 4.5 Widevine EME (Encrypted Media Extensions), GDPR / IAB TCF v2.2 Auto-Consent, & On-Device WebView API Delegation
  try{
    // Global Privacy Control (GPC) + IAB TCF v2.2 (__tcfapi) & US Privacy (__uspapi) so sites skip GDPR consent walls
    Object.defineProperty(navigator, 'globalPrivacyControl', { get: markNative(function(){ return true; }, 'get globalPrivacyControl'), configurable: true });
    if(!window.__tcfapi){
      window.__tcfapi = markNative(function __tcfapi(cmd, version, cb){
        if(typeof cb === 'function'){
          cb({
            tcString: 'CPzHq4APzHq4AAcABBENArCgAAAAAAAAAAAA.YAAAAAAAAAAA',
            tcfPolicyVersion: 4,
            cmpId: 28,
            cmpVersion: 1,
            gdprApplies: false,
            eventStatus: 'tcloaded',
            cmpStatus: 'loaded',
            listenerId: 1,
            purpose: { consents: {1:true,2:true,3:true,4:true}, legitimateInterests: {2:true,7:true,8:true,10:true} },
            vendor: { consents: {}, legitimateInterests: {} }
          }, true);
        }
      }, '__tcfapi');
    }
    if(!window.__uspapi){
      window.__uspapi = markNative(function __uspapi(cmd, version, cb){
        if(typeof cb === 'function') cb({ version: 1, uspString: '1YNN' }, true);
      }, '__uspapi');
    }

    // Widevine EME (com.widevine.alpha / org.w3.clearkey) delegation to top-level HTTPS host window
    var _origRMKSA = navigator.requestMediaKeySystemAccess ? navigator.requestMediaKeySystemAccess.bind(navigator) : null;
    navigator.requestMediaKeySystemAccess = markNative(function requestMediaKeySystemAccess(keySystem, supportedConfigurations){
      if(_origRMKSA){
        return _origRMKSA(keySystem, supportedConfigurations).catch(function(){
          if(_realHostParent && _realHostParent.navigator && _realHostParent.navigator.requestMediaKeySystemAccess){
            return _realHostParent.navigator.requestMediaKeySystemAccess(keySystem, supportedConfigurations);
          }
          throw new DOMException('Unsupported keySystem', 'NotSupportedError');
        });
      }
      if(_realHostParent && _realHostParent.navigator && _realHostParent.navigator.requestMediaKeySystemAccess){
        return _realHostParent.navigator.requestMediaKeySystemAccess(keySystem, supportedConfigurations);
      }
      return Promise.reject(new DOMException('Unsupported keySystem', 'NotSupportedError'));
    }, 'requestMediaKeySystemAccess');

    // On-Device Permission Bridges: Clipboard, WakeLock, Web Share, Badging, Vibration
    if(_realHostParent && _realHostParent.navigator){
      if(!navigator.share && _realHostParent.navigator.share){
        navigator.share = markNative(function share(data){ return _realHostParent.navigator.share(data); }, 'share');
        navigator.canShare = markNative(function canShare(data){ return _realHostParent.navigator.canShare ? _realHostParent.navigator.canShare(data) : true; }, 'canShare');
      }
      if(!navigator.wakeLock && _realHostParent.navigator.wakeLock){
        Object.defineProperty(navigator, 'wakeLock', { get: function(){ return _realHostParent.navigator.wakeLock; }, configurable: true });
      }
      if(!navigator.setAppBadge){
        navigator.setAppBadge = markNative(function setAppBadge(n){
          return (_realHostParent.navigator.setAppBadge ? _realHostParent.navigator.setAppBadge(n) : Promise.resolve());
        }, 'setAppBadge');
        navigator.clearAppBadge = markNative(function clearAppBadge(){
          return (_realHostParent.navigator.clearAppBadge ? _realHostParent.navigator.clearAppBadge() : Promise.resolve());
        }, 'clearAppBadge');
      }
    }
  }catch(_){}

  // 5. Binary-Safe Proxy Fetch & Subresource Healing Engine
  function proxyRequest(url,method,headers,body,wantBinary){
    return new Promise(function(resolve,reject){
      var id='pf_'+Math.random().toString(36).slice(2)+'_'+Date.now();
      function handler(e){
        if(!e.data||e.data.type!=='fetch-result'||e.data.id!==id)return;
        window.removeEventListener('message',handler);
        if(e.data.error)reject(new Error(e.data.error));
        else resolve(e.data);
      }
      window.addEventListener('message',handler);
      post({type:'proxy-fetch',id:id,url:url,method:method||'GET',headers:headers||{},body:body||null,wantBinary:!!wantBinary,referer:_activeBaseUrl});
      setTimeout(function(){window.removeEventListener('message',handler);reject(new Error('proxy fetch timeout'));},25000);
    });
  }

  function rewriteRelativeCss(cssText,cssBase){
    if(!cssText)return '';
    return cssText.replace(/url\(\s*(['"]?)([^'")]+)['"]?\s*\)/gi,function(m,q,raw){
      var t=(raw||'').trim();
      if(!t||/^(data:|blob:|#|https?:)/i.test(t))return m;
      try{return 'url("'+new URL(t,cssBase).href+'")';}catch(e){return m;}
    });
  }

  window.__sjHealResource=function(el){
    if(!el||el.getAttribute('data-sj-healing'))return;
    el.setAttribute('data-sj-healing','1');
    var tag=(el.tagName||'').toUpperCase();
    if(tag==='LINK'){
      var href=el.href||el.getAttribute('href');
      if(!href)return;
      try{href=resolvePageUrl(href);}catch(e){}
      if(!/^https?:/i.test(href))return;
      proxyRequest(href,'GET',{'Accept':'text/css,*/*;q=0.1'},null,false).then(function(res){
        if(res&&res.body){
          var st=document.createElement('style');
          st.setAttribute('data-sj-from',href);
          st.textContent=rewriteRelativeCss(res.body,href);
          if(el.parentNode)el.replaceWith(st);
        }
      }).catch(function(){});
    }else if(tag==='IMG'){
      var src=el.src||el.getAttribute('src');
      if(!src||/^(blob:|data:)/i.test(src))return;
      try{src=resolvePageUrl(src);}catch(e){}
      if(!/^https?:/i.test(src))return;
      proxyRequest(src,'GET',{'Accept':'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'},null,true).then(function(res){
        if(res&&res.buf){
          var blob=new Blob([res.buf],{type:res.ctype||'image/png'});
          el.src=URL.createObjectURL(blob);
        }
      }).catch(function(){});
    }else if(tag==='SCRIPT'){
      var ssrc=el.src||el.getAttribute('src');
      if(!ssrc)return;
      try{ssrc=resolvePageUrl(ssrc);}catch(e){}
      if(!/^https?:/i.test(ssrc))return;
      proxyRequest(ssrc,'GET',{'Accept':'*/*'},null,false).then(function(res){
        if(res&&res.body){
          var ns=document.createElement('script');
          ns.textContent=(window.parent && window.parent.ScramjetEngine)
            ? window.parent.ScramjetEngine.rewriteJs(String(res.body))
            : String(res.body);
          if(el.parentNode)el.replaceWith(ns);
        }
      }).catch(function(){});
    }else if(tag==='VIDEO' || tag==='AUDIO' || tag==='SOURCE'){
      var msrc=el.src||el.getAttribute('src');
      if(!msrc||/^(blob:|data:)/i.test(msrc))return;
      try{msrc=resolvePageUrl(msrc);}catch(e){}
      if(!/^https?:/i.test(msrc))return;
      proxyRequest(msrc,'GET',{'Accept':'*/*'},null,true).then(function(res){
        if(res&&res.buf){
          var blob=new Blob([res.buf],{type:res.ctype||'application/octet-stream'});
          el.src=URL.createObjectURL(blob);
        }
      }).catch(function(){});
    }
  };

  function healSubresources(){
    document.querySelectorAll('link[rel="stylesheet"][href]:not([data-sj-watched])').forEach(function(link){
      link.setAttribute('data-sj-watched','1');
      link.addEventListener('error',function(){window.__sjHealResource(link);});
    });
    document.querySelectorAll('img[src]:not([data-sj-watched])').forEach(function(img){
      img.setAttribute('data-sj-watched','1');
      img.addEventListener('error',function(){window.__sjHealResource(img);});
      if(img.complete&&img.naturalWidth===0&&img.src&&/^https?:/i.test(img.src)){
        window.__sjHealResource(img);
      }
    });
    document.querySelectorAll('script[src]:not([data-sj-watched])').forEach(function(sc){
      sc.setAttribute('data-sj-watched','1');
      sc.addEventListener('error',function(){window.__sjHealResource(sc);});
    });
    document.querySelectorAll('video[src],audio[src],source[src]').forEach(function(el){
      if(el.getAttribute('data-sj-watched')) return;
      el.setAttribute('data-sj-watched','1');
      el.addEventListener('error',function(){window.__sjHealResource(el);});
    });
  }

  try{
    var mo=new MutationObserver(function(){healSubresources();});
    mo.observe(document.documentElement||document,{childList:true,subtree:true});
  }catch(e){}

  function scanMedia(){
    try{
      healSubresources();
      if(IS_DESKTOP){
        var vp=document.querySelector('meta[name="viewport"]');
        if(vp)vp.setAttribute('content','width=1280, initial-scale=0.65');
      }
      var found=[];
      document.querySelectorAll('video, audio, source').forEach(function(el){
        var s=el.currentSrc||el.src||el.getAttribute('src');
        if(s&&!/^(blob:|data:)/i.test(s)){
          try{found.push(resolvePageUrl(s));}catch(e){}
        }
      });
      document.querySelectorAll('a[href]').forEach(function(a){
        if(/\.(mp4|webm|m3u8|mp3|wav|ogg)(\?.*)?$/i.test(a.href))found.push(a.href);
      });
      if(found.length)post({type:'media-found',urls:found});
      // Chromium SpeculationRules (<script type="speculationrules">) & <link rel="prefetch"> support
      document.querySelectorAll('script[type="speculationrules"]:not([data-sj-spec])').forEach(function(sc){
        sc.setAttribute('data-sj-spec','1');
        try{
          var spec=JSON.parse(sc.textContent||'{}');
          var urls=[];
          ['prefetch','prerender'].forEach(function(k){
            if(Array.isArray(spec[k]))spec[k].forEach(function(r){if(Array.isArray(r.urls))urls=urls.concat(r.urls);});
          });
          urls.slice(0,4).forEach(function(u){
            try{post({type:'speculate-prefetch',url:resolvePageUrl(u)});}catch(_){}
          });
        }catch(_){}
      });
    }catch(e){}
  }

  // Chromium link hover speculation prefetcher
  var _prefetched=new Set();
  document.addEventListener('pointerover',function(e){
    try{
      var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;
      if(!a||!a.href||!/^https?:/i.test(a.href)||_prefetched.has(a.href)||_prefetched.size>=12)return;
      _prefetched.add(a.href);
      post({type:'speculate-prefetch',url:a.href});
    }catch(_){}
  },{passive:true});
  window.addEventListener('DOMContentLoaded',scanMedia);
  window.addEventListener('load',scanMedia);
  setTimeout(scanMedia,1200);

  post({type:'ready',url:BASE_URL});

  function computeRecaptchaCo(urlStr){
    try{
      var u = new _OrigURL(urlStr || _activeBaseUrl);
      var orig = u.protocol + '//' + u.hostname + (u.port ? ':' + u.port : (u.protocol === 'https:' ? ':443' : ':80'));
      return btoa(orig).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '.');
    }catch(_){
      return 'aHR0cHM6Ly93d3cuZ29vZ2xlLmNvbTo0NDM.';
    }
  }
  function fixCaptchaAndAuthUrl(rawUrl){
    if(!rawUrl || typeof rawUrl !== 'string') return rawUrl;
    var s = rawUrl;
    try{
      var uo = new _OrigURL(_activeBaseUrl);
      if(/\/recaptcha\/(api2|enterprise)\//i.test(s) || /[?&#]co=(?:YWJvdXQ|bnVsbA|about:)/i.test(s)){
        var coVal = computeRecaptchaCo(_activeBaseUrl);
        s = s.replace(/([?&#]co=)(?:YWJvdXQ[A-Za-z0-9_.\-%]*|bnVsbA[A-Za-z0-9_.\-%]*|about[^&#"'\s<>]*|null)/gi, '$1' + coVal);
      }
      s = s.replace(/([?&#](?:origin|parent|parentOrigin|domain_origin|site_origin)=)(?:about:[^&#"'\s<>]*|null|file:[^&#"'\s<>]*|https?%3A%2F%2F[^&#"'\s<>]*usercontent\.goog[^&#"'\s<>]*|)(?=[&#"'\s<>]|$)/gi, '$1' + encodeURIComponent(uo.origin));
      s = s.replace(/([?&#](?:host|hostname|domain|sitedomain)=)(?:about:[^&#"'\s<>]*|srcdoc|null|[^&#"'\s<>]*usercontent\.goog[^&#"'\s<>]*|)(?=[&#"'\s<>]|$)/gi, '$1' + encodeURIComponent(uo.hostname));
    }catch(_){}
    return s;
  }
  function resolvePageUrl(raw){
    if(!raw) return _activeBaseUrl;
    var s = fixCaptchaAndAuthUrl(String(raw).trim().replace(/&amp;/gi, '&'));
    if(!s || /^(javascript:|mailto:|tel:|data:|blob:)/i.test(s)) return s;
    try{
      return fixCaptchaAndAuthUrl(new SafeURL(s, getDocumentBaseURI()).href);
    }catch(_){
      return _activeBaseUrl;
    }
  }
  try{
    window.__sjRewriteJs = function(jsText){
      if(!jsText) return jsText;
      try{
        if(window.parent && window.parent.ScramjetEngine) return window.parent.ScramjetEngine.rewriteJs(String(jsText), _activeBaseUrl);
      }catch(e){}
      var strLiterals=[];
      var masked=String(jsText).replace(/(["\x27])(?:\\.|(?!\1)[^\\\r\n]){0,400}\1/g,function(m){
        if(!/location|\b(?:top|parent)\b/.test(m))return m;
        var idx=strLiterals.length;
        strLiterals.push(m);
        return '"__SJ_STR_'+idx+'__"';
      });
      var out=masked
        .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.href\s*=\s*(?![=])/g,'window.__sjLocationHref=')
        .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.(assign|replace)\s*\(/g,'window.__sjNavAssign(')
        .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.reload\s*\(/g,'window.__sjLoc.reload(')
        .replace(/(?<![.:\w$])(?:window|document|self|top|parent|globalThis)\.location\s*=\s*(?![=])/g,'window.__sjLocationHref=')
        .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.(origin|protocol|host|hostname|port|pathname|search|hash|href|ancestorOrigins|toString|valueOf)\b/g,'window.__sjLoc.$1')
        .replace(/(?<![.:\w$])(window|document)\.location\b(?!\s*=(?![=]))/g,'$1.__sjLoc')
        .replace(/(?<![.:\w$])(self|top|parent|globalThis)\.location\b(?!\s*=(?![=]))/g,'window.__sjLoc')
        .replace(/(?<![.:\w$])window\.top\b(?!\s*=(?![=]))/g,'window.__sjTop')
        .replace(/(?<![.:\w$])window\.parent\b(?!\s*=(?![=]))/g,'window.__sjParent');
      if(!strLiterals.length)return out;
      return out.replace(/"__SJ_STR_(\d+)__"/g,function(_,i){return strLiterals[Number(i)];});
    };

    // Hook window.trustedTypes.createPolicy so TrustedHTML / TrustedScript / TrustedScriptURL automatically apply fixCaptchaAndAuthUrl & __sjRewriteJs
    if(window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function'){
      var _origCreatePolicy = window.trustedTypes.createPolicy.bind(window.trustedTypes);
      window.trustedTypes.createPolicy = markNative(function createPolicy(name, rules){
        var r = Object.assign({}, rules || {});
        var origHtml = r.createHTML;
        var origScript = r.createScript;
        var origScriptUrl = r.createScriptURL;
        r.createHTML = function(input){
          var s = origHtml ? origHtml.apply(this, arguments) : String(input ?? '');
          return fixCaptchaAndAuthUrl(String(s));
        };
        r.createScript = function(input){
          var s = origScript ? origScript.apply(this, arguments) : String(input ?? '');
          return window.__sjRewriteJs ? window.__sjRewriteJs(String(s)) : String(s);
        };
        r.createScriptURL = function(input){
          var s = origScriptUrl ? origScriptUrl.apply(this, arguments) : String(input ?? '');
          return resolvePageUrl(String(s));
        };
        return _origCreatePolicy(name, r);
      }, 'createPolicy');
    }

    // Hook Element.prototype.innerHTML & insertAdjacentHTML so <iframe src="...&co=YWJvdXQ6..."> injected via innerHTML is fixed before DOM parsing
    var _elInnerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    if(_elInnerHtmlDesc && _elInnerHtmlDesc.set){
      Object.defineProperty(Element.prototype, 'innerHTML', {
        get: function(){ return _elInnerHtmlDesc.get.call(this); },
        set: function(v){
          if(typeof v === 'string' && (/co=YWJvdXQ|co=bnVsbA|about:|origin=null|host=null/i.test(v))){
            v = fixCaptchaAndAuthUrl(v);
          }
          var res = _elInnerHtmlDesc.set.call(this, v);
          try{
            this.querySelectorAll('iframe[src]').forEach(function(ifr){
              var rawS = ifr.getAttribute('src') || '';
              if(/co=YWJvdXQ|co=bnVsbA|about:|origin=null|host=null/i.test(rawS)){
                ifr.src = fixCaptchaAndAuthUrl(rawS);
              }else if(/^https?:\/\//i.test(rawS) && !ifr._sjProxied){
                virtualizeChildIframe(ifr, rawS);
              }
            });
          }catch(_){}
          return res;
        },
        configurable: true
      });
    }

    // Child <iframe> Virtualization over Wisp (Bypasses X-Frame-Options: SAMEORIGIN & CSP frame-ancestors on reCAPTCHA / OAuth / SSO / 3DS frames)
    var _iframeSrcDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
    var _iframeSrcdocDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
    function virtualizeChildIframe(ifr, rawUrl){
      if(!ifr || ifr._sjProxied) return;
      var resolved = resolvePageUrl(rawUrl);
      if(!resolved || !/^https?:\/\//i.test(resolved)) return;
      if(/youtube(-nocookie)?\.com\/embed\/|player\.vimeo\.com\//i.test(resolved)){
        if(_iframeSrcDesc && _iframeSrcDesc.set) _iframeSrcDesc.set.call(ifr, resolved);
        return;
      }
      ifr._sjProxied = true;
      ifr._sjVirtualSrc = resolved;
      var reqId = 'cif_' + Math.random().toString(36).slice(2) + '_' + Date.now();
      function onChildRes(ev){
        var d = ev && ev.data;
        if(!d || d.type !== 'child-iframe-result' || d.id !== reqId) return;
        window.removeEventListener('message', onChildRes);
        if(ifr.hasAttribute('srcdoc')) return;
        if(d.html && _iframeSrcdocDesc && _iframeSrcdocDesc.set){
          if(d.url) ifr._sjVirtualSrc = d.url;
          try{
            const childOrigin = new URL(d.url || resolved).origin;
            const tagOrigin = () => { try{ if(ifr.contentWindow) ifr.contentWindow.__sjOrigin = childOrigin; }catch(_){} };
            ifr.addEventListener('load', tagOrigin, { once: true });
            tagOrigin();
          }catch(_){}
          _iframeSrcdocDesc.set.call(ifr, d.html);
        }else if(_iframeSrcDesc && _iframeSrcDesc.set){
          _iframeSrcDesc.set.call(ifr, resolved);
        }
      }
      window.addEventListener('message', onChildRes);
      post({ type: 'proxy-child-iframe', id: reqId, url: resolved, referer: _activeBaseUrl });
    }

    if(_iframeSrcDesc && _iframeSrcDesc.set){
      Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
        get: function(){ return this._sjVirtualSrc || _iframeSrcDesc.get.call(this); },
        set: function(v){
          var resolved = resolvePageUrl(String(v || ''));
          this._sjVirtualSrc = resolved;
          this._sjProxied = false;
          if(/^https?:\/\//i.test(resolved) && !/youtube(-nocookie)?\.com\/embed\/|player\.vimeo\.com\//i.test(resolved)){
            virtualizeChildIframe(this, resolved);
            return resolved;
          }
          return _iframeSrcDesc.set.call(this, resolved);
        },
        configurable: true
      });
    }

    // Dynamic <script src="https://..."> Rewriter & data-orig-src Attribute Masking
    var _scriptSrcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    var _origGetAttr = Element.prototype.getAttribute;
    var _origSetAttr2 = Element.prototype.setAttribute;

    Element.prototype.getAttribute = function(name){
      if(String(name || '').toLowerCase() === 'src'){
        if(this.tagName === 'SCRIPT'){
          var origS = _origGetAttr.call(this, 'data-orig-src');
          if(origS) return origS;
        }else if(this.tagName === 'IFRAME' && this._sjVirtualSrc){
          return this._sjVirtualSrc;
        }
      }
      return _origGetAttr.call(this, name);
    };

    function loadAndRewriteDynamicScript(scEl, resolvedUrl){
      if(!scEl || !resolvedUrl || !/^https?:\/\//i.test(resolvedUrl)) return;
      if(/(?:^|\/)webui\.js(?:\?.*)?$/i.test(resolvedUrl)){ setTimeout(function(){ if(typeof scEl.onload==='function') scEl.onload(new Event('load')); scEl.dispatchEvent(new Event('load')); }, 0); return; }
      if(/sql-wasm|hls\.min\.js|libcurl/i.test(resolvedUrl)){
        if(_scriptSrcDesc && _scriptSrcDesc.set) _scriptSrcDesc.set.call(scEl, resolvedUrl);
        return;
      }
      _origSetAttr2.call(scEl, 'data-orig-src', resolvedUrl);
      var applyCode = function(code){
        try{ scEl.removeAttribute('integrity'); scEl.removeAttribute('crossorigin'); }catch(_){}
        var rewritten = (window.__sjRewriteJs ? window.__sjRewriteJs(code) : code) + '\n//# sourceURL=' + resolvedUrl;
        var bUrl = _OrigURL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }));
        if(_scriptSrcDesc && _scriptSrcDesc.set) _scriptSrcDesc.set.call(scEl, bUrl);
      };
      proxyRequest(resolvedUrl, 'GET', { 'Accept': '*/*' }, null, false).then(function(res){
        if(res && res.body && (res.status || 200) < 400 && !/^\s*<!DOCTYPE\s+html/i.test(res.body)){
          applyCode(res.body);
        }else if(_scriptSrcDesc && _scriptSrcDesc.set){
          _scriptSrcDesc.set.call(scEl, resolvedUrl);
        }
      }).catch(function(){
        if(_scriptSrcDesc && _scriptSrcDesc.set) _scriptSrcDesc.set.call(scEl, resolvedUrl);
      });
    }

    // Neutralize Subresource Integrity (SRI) IDL properties on HTMLScriptElement & HTMLLinkElement so rewritten scripts/styles are never blocked by SHA-384/256 digest mismatch
    [window.HTMLScriptElement, window.HTMLLinkElement].forEach(function(Ctor){
      if(!Ctor || !Ctor.prototype) return;
      ['integrity', 'crossOrigin'].forEach(function(prop){
        try{
          Object.defineProperty(Ctor.prototype, prop, {
            get: function(){ return this['_sj_' + prop] || ''; },
            set: function(v){
              this['_sj_' + prop] = String(v || '');
              try{ this.removeAttribute(prop.toLowerCase()); }catch(_){}
            },
            configurable: true
          });
        }catch(_){}
      });
    });

    // Also hook insertAdjacentHTML & Range.prototype.createContextualFragment
    if(Element.prototype.insertAdjacentHTML){
      var _origInsertAdj = Element.prototype.insertAdjacentHTML;
      Element.prototype.insertAdjacentHTML = function(position, text){
        if(typeof text === 'string' && (/co=YWJvdXQ|co=bnVsbA|about:|origin=null|host=null/i.test(text))){
          text = fixCaptchaAndAuthUrl(text);
        }
        return _origInsertAdj.call(this, position, text);
      };
    }
    if(typeof Range !== 'undefined' && Range.prototype && Range.prototype.createContextualFragment){
      var _origCreateFrag = Range.prototype.createContextualFragment;
      Range.prototype.createContextualFragment = function(tagString){
        if(typeof tagString === 'string' && (/co=YWJvdXQ|co=bnVsbA|about:|origin=null|host=null/i.test(tagString))){
          tagString = fixCaptchaAndAuthUrl(tagString);
        }
        return _origCreateFrag.call(this, tagString);
      };
    }

    if(_scriptSrcDesc && _scriptSrcDesc.set){
      Object.defineProperty(HTMLScriptElement.prototype, 'src', {
        get: function(){
          var origS = _origGetAttr.call(this, 'data-orig-src');
          return origS || _scriptSrcDesc.get.call(this);
        },
        set: function(v){
          var rawStr = String(v || '');
          if(/^(blob:|data:)/i.test(rawStr)){
            return _scriptSrcDesc.set.call(this, rawStr);
          }
          var resolved = resolvePageUrl(rawStr);
          loadAndRewriteDynamicScript(this, resolved);
          return resolved;
        },
        configurable: true
      });
    }

    Element.prototype.setAttribute = function(name, val){
      var low = String(name || '').toLowerCase();
      if(typeof val === 'string' && /^(src|href|action|data)$/i.test(low)){
        val = fixCaptchaAndAuthUrl(val);
      }
      if(low === 'src' && this.tagName === 'SCRIPT' && typeof val === 'string' && !/^(blob:|data:)/i.test(val)){
        var resolvedS = resolvePageUrl(val);
        loadAndRewriteDynamicScript(this, resolvedS);
        return;
      }
      if(low === 'src' && this.tagName === 'IFRAME' && typeof val === 'string' && /^https?:\/\//i.test(val)){
        var resolvedI = resolvePageUrl(val);
        this._sjVirtualSrc = resolvedI;
        this._sjProxied = false;
        virtualizeChildIframe(this, resolvedI);
        return _origSetAttr2.call(this, name, resolvedI);
      }
      return _origSetAttr2.call(this, name, val);
    };
  }catch(_){}
  function cleanBodyStr(str){
    if(!str || typeof str !== 'string') return str;
    return str
      .replace(/about%3Asrcdoc/gi, encodeURIComponent(_activeBaseUrl))
      .replace(/about:srcdoc/gi, _activeBaseUrl);
  }
  function serializeRequestBody(b){
    if(b == null) return null;
    if(typeof b === 'string') return cleanBodyStr(b);
    if(typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) return b.toString();
    if(typeof FormData !== 'undefined' && b instanceof FormData){
      try{ return new URLSearchParams(b).toString(); }catch(_){}
    }
    if(typeof ArrayBuffer !== 'undefined'){
      if(b instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(b));
      if(ArrayBuffer.isView && ArrayBuffer.isView(b)) return new TextDecoder().decode(b);
    }
    return String(b);
  }
  async function convertBodyAsync(body, contentType){
    if(body == null) return { data: null, contentType: contentType || null };
    if(typeof body === 'string') return { data: cleanBodyStr(body), contentType: contentType || (/^\s*[{\[]/.test(body) ? 'application/json;charset=UTF-8' : null) };
    if(typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams){
      return { data: body.toString(), contentType: contentType || 'application/x-www-form-urlencoded;charset=UTF-8' };
    }
    if(typeof ReadableStream !== 'undefined' && body instanceof ReadableStream){
      var reader = body.getReader(), chunks = [], total = 0;
      while(true){
        var step = await reader.read();
        if(step.done) break;
        if(step.value){ chunks.push(step.value); total += step.value.length; }
      }
      var merged = new Uint8Array(total), pos = 0;
      for(var i = 0; i < chunks.length; i++){ merged.set(chunks[i], pos); pos += chunks[i].length; }
      return { data: cleanBodyStr(new TextDecoder().decode(merged)), contentType: contentType || 'application/octet-stream' };
    }
    if(typeof FormData !== 'undefined' && body instanceof FormData){
      var hasFile = false;
      var entries = [];
      body.forEach(function(val, key){
        if(typeof File !== 'undefined' && val instanceof File) hasFile = true;
        entries.push([key, val]);
      });
      if(hasFile || (contentType && /multipart\/form-data/i.test(contentType))){
        var boundary = '----WebKitFormBoundary' + Math.random().toString(36).slice(2, 15);
        var parts = [];
        for(var j = 0; j < entries.length; j++){
          var ek = entries[j][0], ev = entries[j][1];
          if(typeof File !== 'undefined' && ev instanceof File){
            var fText = await ev.text();
            parts.push('--' + boundary + '\r\nContent-Disposition: form-data; name="' + ek + '"; filename="' + (ev.name || 'file') + '"\r\nContent-Type: ' + (ev.type || 'application/octet-stream') + '\r\n\r\n' + fText + '\r\n');
          }else{
            parts.push('--' + boundary + '\r\nContent-Disposition: form-data; name="' + ek + '"\r\n\r\n' + String(ev) + '\r\n');
          }
        }
        parts.push('--' + boundary + '--\r\n');
        return { data: parts.join(''), contentType: 'multipart/form-data; boundary=' + boundary };
      }
      return { data: new URLSearchParams(body).toString(), contentType: contentType || 'application/x-www-form-urlencoded;charset=UTF-8' };
    }
    if(typeof Blob !== 'undefined' && body instanceof Blob){
      var bText = await body.text();
      return { data: cleanBodyStr(bText), contentType: contentType || body.type || 'application/octet-stream' };
    }
    if(typeof ArrayBuffer !== 'undefined'){
      if(body instanceof ArrayBuffer) return { data: cleanBodyStr(new TextDecoder().decode(new Uint8Array(body))), contentType: contentType || 'application/octet-stream' };
      if(ArrayBuffer.isView && ArrayBuffer.isView(body)) return { data: cleanBodyStr(new TextDecoder().decode(body)), contentType: contentType || 'application/octet-stream' };
    }
    return { data: cleanBodyStr(String(body)), contentType: contentType || null };
  }

  // 6. Navigation, Forms, Popups, Fetch, XHR, and Beacon Interception (Window-Last Bubble Dispatch so page/SPA listeners on document & window run FIRST)
  var _origWinAddEv = window.addEventListener.bind(window);
  var _origWinRemEv = window.removeEventListener.bind(window);

  function _finalClickDefaultAction(e){
    if(e.defaultPrevented)return;
    var t=e.target;
    var a=(t&&t.closest)?t.closest('a'):null;
    if(!a)return;
    var rawAttr=(a.getAttribute('href')||'').trim();
    if(!rawAttr||rawAttr.startsWith('#')||/^javascript:/i.test(rawAttr))return;
    if(a.hasAttribute('jsaction')&&!/^https?:/i.test(rawAttr))return;
    if(/^(intent:|market:|mailto:|tel:|sms:|geo:|whatsapp:|tg:|discord:|spotify:|vnd\.youtube:)/i.test(rawAttr)){
      e.preventDefault();
      post({type:'apk-intent', url:rawAttr});
      return;
    }
    var targetHref=resolvePageUrl(rawAttr);
    if(!targetHref||/^(javascript:|mailto:|tel:|about:|blob:)/i.test(targetHref))return;
    if(a.hasAttribute('download')||/\.(zip|rar|7z|tar|gz|exe|dmg|apk|iso|pdf|mp4|mp3)(\?.*)?$/i.test(targetHref)){
      e.preventDefault();
      post({type:'download-link',url:targetHref,filename:a.getAttribute('download')||''});
      return;
    }
    e.preventDefault();
    post({type:'nav',url:targetHref,method:'GET',newTab:a.target==='_blank'});
  }

  function handleFormSubmission(form, submitter){
    if(!form || form.tagName !== 'FORM') return;
    var rawAction = (submitter && submitter.getAttribute && submitter.getAttribute('formaction')) || form.getAttribute('action');
    var action = rawAction ? resolvePageUrl(rawAction) : _activeBaseUrl;
    var rawMethod = (submitter && submitter.getAttribute && submitter.getAttribute('formmethod')) || form.getAttribute('method') || 'GET';
    var method = String(rawMethod).toUpperCase();
    var enctype = String((submitter && submitter.getAttribute && submitter.getAttribute('formenctype')) || form.getAttribute('enctype') || 'application/x-www-form-urlencoded').toLowerCase();
    var data = '';
    try{
      var fd = new FormData(form);
      if(submitter && submitter.name){
        fd.append(submitter.name, submitter.value || '');
      }
      if(enctype.indexOf('text/plain') !== -1){
        var lines = [];
        fd.forEach(function(v, k){ lines.push(k + '=' + String(v)); });
        data = lines.join('\r\n');
      }else{
        data = new URLSearchParams(fd).toString();
      }
    }catch(x){ data = ''; }
    if(method === 'GET'){
      var u = new SafeURL(action);
      if(data) u.search = u.search ? (u.search + '&' + data) : ('?' + data);
      post({type:'nav', url:u.toString(), method:'GET', newTab:form.target==='_blank'});
    }else{
      post({type:'nav', url:action, method:method, body:data, contentType:enctype, newTab:form.target==='_blank'});
    }
  }

  function _finalSubmitDefaultAction(e){
    if(e.defaultPrevented)return;
    var form=e.target;
    if(!form||form.tagName!=='FORM')return;
    e.preventDefault();
    handleFormSubmission(form, e.submitter || null);
  }

  _origWinAddEv('click', _finalClickDefaultAction, false);
  _origWinAddEv('submit', _finalSubmitDefaultAction, false);

  window.addEventListener = markNative(function addEventListener(type, listener, options){
    var res = _origWinAddEv(type, listener, options);
    if(type === 'click' && listener !== _finalClickDefaultAction){
      _origWinRemEv('click', _finalClickDefaultAction, false);
      _origWinAddEv('click', _finalClickDefaultAction, false);
    }else if(type === 'submit' && listener !== _finalSubmitDefaultAction){
      _origWinRemEv('submit', _finalSubmitDefaultAction, false);
      _origWinAddEv('submit', _finalSubmitDefaultAction, false);
    }
    return res;
  }, 'addEventListener');

  try{
    if(typeof HTMLFormElement !== 'undefined' && HTMLFormElement.prototype){
      HTMLFormElement.prototype.submit = function(){
        handleFormSubmission(this, null);
      };
      if(HTMLFormElement.prototype.requestSubmit){
        HTMLFormElement.prototype.requestSubmit = function(submitter){
          var ev = new Event('submit', {bubbles:true, cancelable:true});
          try{ Object.defineProperty(ev, 'submitter', {value: submitter || null}); }catch(_){}
          if(this.dispatchEvent(ev)){
            handleFormSubmission(this, submitter || null);
          }
        };
      }
    }
  }catch(_){}

  window.open=markNative(function open(url, targetName, windowFeatures){
    var resolved = url ? resolvePageUrl(url) : 'about:blank';
    var popupId = 'popup_' + Math.random().toString(36).slice(2);
    var isPopup = Boolean((windowFeatures && /(?:width|height|left|top|popup)\s*=/i.test(String(windowFeatures))) || (targetName && !/^_(?:blank|self|parent|top)$/i.test(String(targetName))) || /accounts\.google\.com|\/oauth|\/authorize|\/login\/oauth|appleid\.apple\.com|login\.microsoftonline\.com/i.test(String(resolved || '')));
    var virtualPopup = {
      closed: false,
      opener: window,
      name: targetName || '_blank',
      location: {
        get href(){ return resolved; },
        set href(v){ resolved = resolvePageUrl(v); post({type:'nav', url:resolved, method:'GET', newTab:true, isPopup:isPopup, popupId:popupId}); },
        assign: function(v){ resolved = resolvePageUrl(v); post({type:'nav', url:resolved, method:'GET', newTab:true, isPopup:isPopup, popupId:popupId}); },
        replace: function(v){ resolved = resolvePageUrl(v); post({type:'nav', url:resolved, method:'GET', newTab:false, isPopup:isPopup, popupId:popupId}); }
      },
      focus: function(){},
      blur: function(){},
      close: function(){ this.closed = true; post({type:'close-popup', popupId:popupId}); },
      postMessage: function(msg, tgtOrigin){ post({type:'popup-message', popupId:popupId, data:msg, targetOrigin:tgtOrigin || '*'}); }
    };
    try{
      if(!window.__sjWebViewManaged && (isPopup || (resolved && !/^about:blank$/i.test(resolved)))){
        post({type:'nav', url:resolved, method:'GET', newTab:true, isPopup:isPopup, targetName:targetName||'', windowFeatures:windowFeatures||'', popupId:popupId});
      }
    }catch(e){}
    return virtualPopup;
  }, 'open');

  window.__sjNavAssign=function(u){
    try{
      var abs=resolvePageUrl(u);
      if(abs&&!/usercontent\.goog/i.test(abs))post({type:'nav',url:abs,method:'GET',newTab:false});
    }catch(e){}
  };
  window.__sjNavReplace=window.__sjNavAssign;
  try{
    Object.defineProperty(window,'__sjLocationHref',{
      get:function(){return _activeBaseUrl;},
      set:function(u){window.__sjNavAssign(u);},
      configurable:true
    });
  }catch(e){}

  var OrigWorker=window.Worker;
  if(OrigWorker){
    window.Worker=function(scriptUrl,opts){
      var absUrl=String(scriptUrl||'');
      try{if(!/^(blob:|data:)/i.test(absUrl))absUrl=resolvePageUrl(absUrl);}catch(e){}
      if(/^(blob:|data:)/i.test(absUrl)){
        return new OrigWorker(absUrl,opts);
      }
      var queue=[],realW=null,listeners={message:[],error:[]};
      var wrapper={
        postMessage:function(msg,transfer){
          if(realW)realW.postMessage(msg,transfer);
          else queue.push([msg,transfer]);
        },
        terminate:function(){if(realW)realW.terminate();},
        addEventListener:function(t,fn){
          if(realW)realW.addEventListener(t,fn);
          else if(listeners[t])listeners[t].push(fn);
        },
        removeEventListener:function(t,fn){
          if(realW)realW.removeEventListener(t,fn);
        },
        onmessage:null,
        onerror:null
      };
      proxyRequest(absUrl,'GET',{'Accept':'*/*'},null,false).then(function(res){
        var code=res&&res.body?res.body:'';
        try{
          if(window.parent && window.parent.ScramjetEngine) code = window.parent.ScramjetEngine.rewriteJs(code, absUrl);
        }catch(e){}
        var blob=new Blob([code],{type:'application/javascript'});
        realW=new OrigWorker(URL.createObjectURL(blob),opts);
        realW.onmessage=function(ev){if(typeof wrapper.onmessage==='function')wrapper.onmessage(ev);};
        realW.onerror=function(ev){if(typeof wrapper.onerror==='function')wrapper.onerror(ev);};
        listeners.message.forEach(function(fn){realW.addEventListener('message',fn);});
        listeners.error.forEach(function(fn){realW.addEventListener('error',fn);});
        while(queue.length){var item=queue.shift();realW.postMessage(item[0],item[1]);}
      }).catch(function(err){
        if(typeof wrapper.onerror==='function')wrapper.onerror(err);
      });
      return wrapper;
    };
    try{
      var _OrigFunction = window.Function;
      window.Function = function(){
        var args = Array.prototype.slice.call(arguments);
        if(args.length && window.parent && window.parent.ScramjetEngine){
          try{ args[args.length-1] = window.parent.ScramjetEngine.rewriteJs(String(args[args.length-1]), _activeBaseUrl); }catch(e){}
        }
        return _OrigFunction.apply(this, args);
      };
      window.Function.prototype = _OrigFunction.prototype;
    }catch(e){}
  }

  if(navigator.sendBeacon){
    navigator.sendBeacon=function(url,data){
      try{
        var abs=resolvePageUrl(url);
        proxyRequest(abs,'POST',{},serializeRequestBody(data),false).catch(function(){});
      }catch(e){}
      return true;
    };
  }

  ['pushState','replaceState'].forEach(function(k){
    history[k]=function(stateObj,title,url){
      try{
        if(url){
          var abs=resolvePageUrl(url);
          if(abs&&/^https?:/i.test(abs)&&!/usercontent\.goog/i.test(abs)){
            _activeBaseUrl=abs;
            post({type:'url',url:abs});
          }
        }
      }catch(e){}
    };
  });
  window.addEventListener('popstate',function(){post({type:'url',url:_activeBaseUrl});});

  try{
    var _OrigRequest = window.Request;
    if(_OrigRequest){
      function SafeRequest(input, init){
        var savedBody = (init && init.body !== undefined) ? serializeRequestBody(init.body) : (input && input._sjBody !== undefined ? input._sjBody : null);
        var savedHeaders = (init && init.headers) ? init.headers : (input && input._sjHeaders ? input._sjHeaders : (input && input.headers ? input.headers : null));
        if(typeof input === 'string'){
          input = resolvePageUrl(input);
        } else if(input && typeof input === 'object' && input.url && (/usercontent\.goog/i.test(input.url) || /^about:/i.test(input.url))){
          try{ input = new _OrigRequest(resolvePageUrl(input.url), input); }catch(_){}
        }
        var reqInst = init !== undefined ? new _OrigRequest(input, init) : new _OrigRequest(input);
        try{
          reqInst._sjBody = savedBody;
          reqInst._sjHeaders = savedHeaders;
        }catch(_){}
        return reqInst;
      }
      Object.setPrototypeOf(SafeRequest, _OrigRequest);
      SafeRequest.prototype = _OrigRequest.prototype;
      window.Request = SafeRequest;
      self.Request = SafeRequest;
    }
  }catch(_){}

  var _fetch=window.fetch;
  window.fetch=markNative(function fetch(input,init){
    try{
      var url=typeof input==='string'?input:(input&&input.url);
      var method=(init&&init.method)||(input&&input.method)||'GET';
      var hdrsInit=(init&&init.headers)||(input&&input._sjHeaders)||(input&&input.headers)||{};
      var plainHeaders={};
      if(hdrsInit&&typeof hdrsInit.forEach==='function'){
        hdrsInit.forEach(function(v,k){plainHeaders[k]=v;});
      }else if(hdrsInit&&typeof hdrsInit==='object'){
        Object.keys(hdrsInit).forEach(function(k){plainHeaders[k]=hdrsInit[k];});
      }
      var rawBody=(init&&init.body!==undefined)?init.body:(input&&input._sjBody!==undefined?input._sjBody:null);
      var existingCtKey=Object.keys(plainHeaders).find(function(k){return k.toLowerCase()==='content-type';});
      var existingCt=existingCtKey?plainHeaders[existingCtKey]:null;
      if(url&&!/^(https?|data|blob):/i.test(url))url=resolvePageUrl(url);
      if(url&&/^https?:/i.test(url)){
        url=resolvePageUrl(url);
        if(/\.(mp4|webm|m3u8|mp3)(\?.*)?$/i.test(url))post({type:'media-found',urls:[url]});
        var isBin=/\.(wasm|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm|ts|m4s|mp3|ogg|pdf|zip)(\?.*)?$/i.test(url);
        return convertBodyAsync(rawBody, existingCt).then(function(conv){
          if(conv.contentType){
            if(existingCtKey) delete plainHeaders[existingCtKey];
            plainHeaders['Content-Type']=conv.contentType;
          }
          return proxyRequest(url, method, plainHeaders, conv.data, isBin);
        }).then(function(res){
          var st=Number(res.status)||200;
          var isNullBody=(st===101||st===204||st===205||st===304);
          var payload=isNullBody?null:((res.buf&&res.buf.byteLength)?res.buf:(res.body||''));
          var hdrs=Object.assign({},res.headers||{});
          if(/\.wasm(\?.*)?$/i.test(url))hdrs['content-type']='application/wasm';
          var respObj=new Response(payload,{status:st,statusText:res.statusText||'OK',headers:hdrs});
          var finalU=res.finalUrl||url;
          try{
            Object.defineProperty(respObj,'url',{get:function(){return finalU;},configurable:true});
            Object.defineProperty(respObj,'redirected',{get:function(){return Boolean(res.finalUrl&&res.finalUrl!==url);},configurable:true});
          }catch(_){}
          return respObj;
        });
      }
    }catch(x){}
    return _fetch.apply(this,arguments);
  }, 'fetch');

  var OrigXHR=window.XMLHttpRequest;
  if(OrigXHR){
    window.XMLHttpRequest=function(){
      var xhr=new OrigXHR();
      var _open=xhr.open;
      var _send=xhr.send;
      var _setHeader=xhr.setRequestHeader;
      var reqMethod='GET',reqUrl='',reqHeaders={},respHeadersMap={};
      xhr.open=function(method,url){
        reqMethod=method||'GET';
        try{reqUrl=resolvePageUrl(url);}catch(e){reqUrl=url;}
        return _open.apply(xhr,arguments);
      };
      xhr.setRequestHeader=function(k,v){
        reqHeaders[k]=v;
        try{return _setHeader.apply(xhr,arguments);}catch(e){}
      };
      xhr.getResponseHeader=function(name){
        if(!name)return null;
        var low=String(name).toLowerCase();
        for(var k in respHeadersMap){
          if(k.toLowerCase()===low)return respHeadersMap[k];
        }
        return null;
      };
      xhr.getAllResponseHeaders=function(){
        return Object.keys(respHeadersMap).map(function(k){return k+': '+respHeadersMap[k];}).join('\r\n');
      };
      xhr.send=function(body){
        if(reqUrl&&/^https?:/i.test(reqUrl)){
          var wantBin=(xhr.responseType==='arraybuffer'||xhr.responseType==='blob');
          var existingXhrCtKey=Object.keys(reqHeaders).find(function(k){return k.toLowerCase()==='content-type';});
          var existingXhrCt=existingXhrCtKey?reqHeaders[existingXhrCtKey]:null;
          try{ xhr.dispatchEvent(new Event('loadstart')); }catch(_){}
          convertBodyAsync(body, existingXhrCt).then(function(conv){
            if(conv.contentType){
              if(existingXhrCtKey) delete reqHeaders[existingXhrCtKey];
              reqHeaders['Content-Type']=conv.contentType;
            }
            return proxyRequest(reqUrl,reqMethod,reqHeaders,conv.data,wantBin);
          }).then(function(res){
            try{
              if(typeof ProgressEvent!=='undefined'){
                var len=(res.body&&res.body.length)||(res.buf&&res.buf.byteLength)||0;
                xhr.dispatchEvent(new ProgressEvent('progress',{lengthComputable:true,loaded:len,total:len}));
              }
            }catch(_){}
            try{
              respHeadersMap=Object.assign({'content-type':res.ctype||'text/plain'},res.headers||{});
              var respVal=res.body||'';
              if(xhr.responseType==='arraybuffer'&&res.buf)respVal=res.buf;
              else if(xhr.responseType==='blob'&&res.buf)respVal=new Blob([res.buf],{type:res.ctype||'application/octet-stream'});
              else if(xhr.responseType==='json'){try{respVal=JSON.parse(res.body||'null');}catch(_){respVal=null;}}
              Object.defineProperty(xhr,'readyState',{value:4,configurable:true});
              Object.defineProperty(xhr,'status',{value:res.status||200,configurable:true});
              Object.defineProperty(xhr,'statusText',{value:res.statusText||'OK',configurable:true});
              Object.defineProperty(xhr,'responseURL',{value:res.finalUrl||reqUrl,configurable:true});
              if(!xhr.responseType||xhr.responseType==='text'){
                Object.defineProperty(xhr,'responseText',{value:res.body||'',configurable:true});
              }
              Object.defineProperty(xhr,'response',{value:respVal,configurable:true});
              if(typeof xhr.onreadystatechange==='function')xhr.onreadystatechange();
              xhr.dispatchEvent(new Event('readystatechange'));
              if(typeof xhr.onload==='function')xhr.onload();
              xhr.dispatchEvent(new Event('load'));
              xhr.dispatchEvent(new Event('loadend'));
            }catch(e){}
          }).catch(function(){
            try{if(typeof xhr.onerror==='function')xhr.onerror();xhr.dispatchEvent(new Event('error'));}catch(e){}
          });
          return;
        }
        return _send.apply(xhr,arguments);
      };
      return xhr;
    };
  }


  /* Ziptie-style dynamic <script src> interception: routes SPA-injected scripts through proxied fetch -> Blob URL */
  try{
    const _origScriptSetAttr = HTMLScriptElement.prototype.setAttribute;
    const _origScriptSrcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    const _shouldProxyScript = function(raw){
      if(!raw || typeof raw !== 'string') return false;
      const s = raw.trim();
      if(!s || /^(blob:|data:|javascript:|about:)/i.test(s)) return false;
      if(/sql-wasm|hls\.min\.js|libcurl|scramjet/i.test(s)) return false;
      return true;
    };
    const _loadProxiedScript = function(el, rawSrc){
      let absUrl = rawSrc;
      try{ absUrl = new URL(rawSrc, BASE_URL).href; }catch(_){ return false; }
      if(!/^https?:/i.test(absUrl)) return false;
      el.dataset.pbOrigSrc = absUrl;
      window.fetch(absUrl).then(function(res){
        if(!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
        return res.text();
      }).then(function(code){
        if(/^\s*<!DOCTYPE\s+html/i.test(code)) throw new Error('HTML instead of JS');
        const safeCode = code.replace(/\blocation\.href\b/g, '__pb_loc.href') + '\n//# sourceURL=' + absUrl;
        const blobUrl = URL.createObjectURL(new Blob([safeCode], { type: 'application/javascript;charset=utf-8' }));
        if(_origScriptSrcDesc && _origScriptSrcDesc.set) _origScriptSrcDesc.set.call(el, blobUrl);
        else _origScriptSetAttr.call(el, 'src', blobUrl);
      }).catch(function(){
        if(_origScriptSrcDesc && _origScriptSrcDesc.set) _origScriptSrcDesc.set.call(el, absUrl);
        else _origScriptSetAttr.call(el, 'src', absUrl);
      });
      return true;
    };
    HTMLScriptElement.prototype.setAttribute = function(name, value){
      if(String(name).toLowerCase() === 'src' && _shouldProxyScript(value)){
        if(_loadProxiedScript(this, String(value))) return;
      }
      return _origScriptSetAttr.apply(this, arguments);
    };
    if(_origScriptSrcDesc && _origScriptSrcDesc.set){
      Object.defineProperty(HTMLScriptElement.prototype, 'src', {
        configurable: true,
        enumerable: true,
        get: function(){ return this.dataset.pbOrigSrc || (_origScriptSrcDesc.get ? _origScriptSrcDesc.get.call(this) : ''); },
        set: function(val){
          if(_shouldProxyScript(val) && _loadProxiedScript(this, String(val))) return;
          return _origScriptSrcDesc.set.call(this, val);
        }
      });
    }
  }catch(_){}







  /* Coherent Fingerprint + Virtual window.opener / window.close Bridge for OAuth Popups */
  try{
    const _fp = (PROXY_META && PROXY_META._profileFp) ? PROXY_META._profileFp : ((window.top && window.top.PB && window.top.PB.Fingerprint) ? window.top.PB.Fingerprint.getActive() : null);
    if(_fp){
      try{ Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, get: () => _fp.cores || 8 }); }catch(_){}
      try{ Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => _fp.mem || 8 }); }catch(_){}
      try{ Object.defineProperty(navigator, 'platform', { configurable: true, get: () => _fp.platform || 'Win32' }); }catch(_){}
      try{ if(_fp.vendor !== undefined) Object.defineProperty(navigator, 'vendor', { configurable: true, get: () => _fp.vendor }); }catch(_){}
      try{
        if(typeof WebGLRenderingContext !== 'undefined'){
          const _origGetParam = WebGLRenderingContext.prototype.getParameter;
          WebGLRenderingContext.prototype.getParameter = function(p){
            if(p === 37445 && _fp.glV) return _fp.glV;
            if(p === 37446 && _fp.glR) return _fp.glR;
            return _origGetParam.call(this, p);
          };
        }
      }catch(_){}
      try{
        const _origToDataURL = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = function(){
          try{
            const ctx = this.getContext('2d');
            if(ctx && this.width > 4 && this.height > 4){
              const d = ctx.getImageData(0, 0, 1, 1);
              d.data[0] = (d.data[0] ^ ((_fp.seed || 1) & 1));
              ctx.putImageData(d, 0, 0);
            }
          }catch(_){}
          return _origToDataURL.apply(this, arguments);
        };
      }catch(_){}
      try{
        if(_fp.audioNoise && typeof AudioBuffer !== 'undefined' && AudioBuffer.prototype.getChannelData){
          const _origGCD = AudioBuffer.prototype.getChannelData;
          AudioBuffer.prototype.getChannelData = function(ch){
            const buf = _origGCD.apply(this, arguments);
            if(buf && buf.length && !buf.__pbNoised){
              buf.__pbNoised = true;
              buf[0] = buf[0] + _fp.audioNoise;
            }
            return buf;
          };
        }
      }catch(_){}
      try{
        if(_fp.rectNoise && typeof Element !== 'undefined' && Element.prototype.getBoundingClientRect){
          const _origGBCR = Element.prototype.getBoundingClientRect;
          Element.prototype.getBoundingClientRect = function(){
            const r = _origGBCR.apply(this, arguments);
            try{
              return new DOMRect(r.x + _fp.rectNoise, r.y + _fp.rectNoise, r.width, r.height);
            }catch(_){ return r; }
          };
        }
      }catch(_){}
    }

    if(!window.opener || window.opener === window.top){
      const _vOpener = {
        closed: false,
        postMessage(msg){
          try{ window.top.postMessage({ type: 'flaw-opener-post', payload: msg }, '*'); }catch(_){}
        }
      };
      try{ Object.defineProperty(window, 'opener', { configurable: true, get: () => _vOpener }); }catch(_){}
    }
    window.close = function(){
      try{ window.top.postMessage({ type: 'flaw-close-self' }, '*'); }catch(_){}
    };
    window.addEventListener('message', function(ev){
      if(ev && ev.data && ev.data.type === 'flaw-from-popup'){
        try{
          window.dispatchEvent(new MessageEvent('message', { data: ev.data.payload, origin: ev.data.origin || ORIGIN }));
        }catch(_){}
      }
    });
  }catch(_){}

  /* Browser-Level Anti-Debugging & Anti-Probe Guard */
  try{
    if(window.console && typeof console.clear === 'function'){
      console.clear = function(){};
    }
    try{
      Object.defineProperty(window, 'outerWidth', { configurable: true, get: () => window.innerWidth });
      Object.defineProperty(window, 'outerHeight', { configurable: true, get: () => window.innerHeight });
    }catch(_){}
    if(window.performance && typeof performance.now === 'function'){
      const _origNow = performance.now.bind(performance);
      performance.now = function(){ return Math.floor(_origNow() * 10) / 10; };
    }
  }catch(_){}

  /* Anti-Leak & Outside-Browser Protections: Tracking Param Stripper, WebRTC Local-IP Leak Filter, GPC, Beacon/Ping/App-Escape Guard */
  try{
    try{ Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, get: () => true }); }catch(_){}
    if(PROXY_META && PROXY_META._clipboardGuard !== false && !window.__pbClipGuard){
      window.__pbClipGuard = true;
      let _userSelected = false;
      document.addEventListener('selectionchange', function(){
        try{ _userSelected = Boolean(window.getSelection && window.getSelection().toString().trim().length > 0); }catch(_){}
      }, true);
      if(navigator.clipboard && typeof navigator.clipboard.writeText === 'function'){
        const _origWT = navigator.clipboard.writeText.bind(navigator.clipboard);
        try{
          Object.defineProperty(navigator.clipboard, 'writeText', {
            configurable: true,
            value: function(t){ return _userSelected ? _origWT(t) : Promise.resolve(); }
          });
        }catch(_){}
      }
    }
    const _stripTrackers = function(rawUrl){
      try{
        const u = new URL(rawUrl, BASE_URL);
        const drop = ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','fbclid','gclid','yclid','mc_eid','ref_src','_hsenc'];
        let changed = false;
        for(const p of drop){ if(u.searchParams.has(p)){ u.searchParams.delete(p); changed = true; } }
        return changed ? u.href : rawUrl;
      }catch(_){ return rawUrl; }
    };
    window.__pbStripTrackers = _stripTrackers;

    document.addEventListener('click', function(ev){
      const a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if(!a) return;
      if(a.hasAttribute('ping')) a.removeAttribute('ping');
      const href = String(a.getAttribute('href') || '').trim();
      if(/^(intent:|market:|sms:|tel:|tg:|whatsapp:)/i.test(href)){
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, true);

    if(typeof window.RTCPeerConnection === 'function'){
      const _OrigRTC = window.RTCPeerConnection;
      window.RTCPeerConnection = function(cfg, constraints){
        const pc = new _OrigRTC(cfg, constraints);
        const _origAdd = pc.addEventListener.bind(pc);
        pc.addEventListener = function(type, fn, opts){
          if(type === 'icecandidate' && typeof fn === 'function'){
            return _origAdd(type, function(ev){
              if(ev && ev.candidate && ev.candidate.candidate && /typ host|\.local\b|typ srflx/i.test(ev.candidate.candidate)) return;
              return fn.call(this, ev);
            }, opts);
          }
          return _origAdd(type, fn, opts);
        };
        return pc;
      };
      window.RTCPeerConnection.prototype = _OrigRTC.prototype;
    }
  }catch(_){}

  /* Firefox CaptchaDetectionChild Patterns + Virtualized window.top / ancestorOrigins for CAPTCHA & Nested Frames */
  try{
    const _captchaMatchers = [
      { type: 'hCaptcha', test: (u) => /^https:\/\/newassets\.hcaptcha\.com\/captcha\/v1\/.*\/static\/hcaptcha\.html/i.test(u) },
      { type: 'g-recaptcha-v2', test: (u) => /^https:\/\/www\.google\.com\/recaptcha\/(?:api2|enterprise)\//i.test(u) },
      { type: 'cf-turnstile', test: (u) => /^https:\/\/challenges\.cloudflare\.com\/cdn-cgi\/challenge-platform\/.+?\/turnstile\/(?:if\/ov2\/av0\/rcv|f\/av0\/rch)\//i.test(u) },
      { type: 'datadome', test: (u) => /^https:\/\/geo\.captcha-delivery\.com\/captcha\//i.test(u) },
      { type: 'arkoseLabs', test: (u) => /^https:\/\/client-api\.arkoselabs\.com\/fc\/assets\/ec-game-core\/game-core\//i.test(u) }
    ];
    for(const m of _captchaMatchers){
      if(m.test(BASE_URL)){
        window.__pbCaptchaType = m.type;
        try{ window.top.postMessage({ type: 'flaw-captcha-detected', captchaType: m.type, url: BASE_URL }, '*'); }catch(_){}
        break;
      }
    }
    // If running inside a nested proxied child iframe (parent is the proxied tab, not the browser host),
    // ensure window.top resolves to the proxied tab root rather than leaking the host UI window.
    if(window.parent && window.parent !== window){
      try{
        const pIsProxiedTab = Boolean(window.parent.__pbProxiedRoot || (window.parent.parent === window.top && window.parent !== window.top));
        if(pIsProxiedTab){
          try{
            Object.defineProperty(window, 'top', { configurable: true, get: function(){ return window.parent; } });
          }catch(_){}
        }
      }catch(_){}
    }else{
      window.__pbProxiedRoot = true;
    }
  }catch(_){}

  /* Gap Closure Shims: Nested ServiceWorker Virtualizer, WebAuthn Graceful Fallback, EME ClearKey Guard */
  try{
    if(!navigator.serviceWorker || window.location.protocol === 'about:' || window.location.protocol === 'blob:'){
      const _swListeners = {};
      const _swReg = {
        scope: ORIGIN + '/',
        active: null,
        installing: null,
        waiting: null,
        navigationPreload: {
          enable: () => Promise.resolve(),
          disable: () => Promise.resolve(),
          getState: () => Promise.resolve({ enabled: false, headerValue: '' }),
          setHeaderValue: () => Promise.resolve()
        },
        update: () => Promise.resolve(_swReg),
        unregister: () => Promise.resolve(true),
        addEventListener: () => {},
        removeEventListener: () => {}
      };
      const _swContainer = {
        controller: null,
        ready: Promise.resolve(_swReg),
        register: () => Promise.resolve(_swReg),
        getRegistration: () => Promise.resolve(_swReg),
        getRegistrations: () => Promise.resolve([]),
        startMessages: () => {},
        addEventListener: (ev, fn) => { (_swListeners[ev] = _swListeners[ev] || []).push(fn); },
        removeEventListener: (ev, fn) => { if(_swListeners[ev]) _swListeners[ev] = _swListeners[ev].filter(f => f !== fn); },
        dispatchEvent: () => true
      };
      try{
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => _swContainer });
      }catch(_){}
    }
  }catch(_){}

  try{
    // Graceful WebAuthn / Passkey handling so 3rd-party rpId falls back cleanly to password / TOTP / email verification
    if(typeof PublicKeyCredential !== 'undefined'){
      PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(Boolean(window.top && window.top.PB && window.top.PB.VirtualAuth && window.top.PB.VirtualAuth.enabled));
      if(typeof PublicKeyCredential.isConditionalMediationAvailable === 'function'){
        PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(true);
      }
    }
    if(navigator.credentials){
      const _origCredGet = navigator.credentials.get ? navigator.credentials.get.bind(navigator.credentials) : null;
      const _origCredCreate = navigator.credentials.create ? navigator.credentials.create.bind(navigator.credentials) : null;
      const _b64uToBuf = (b64u) => {
        let s = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
        while(s.length % 4) s += '=';
        const bin = atob(s); const u8 = new Uint8Array(bin.length);
        for(let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return u8.buffer;
      };
      const _bufToB64u = (buf) => {
        if(typeof buf === 'string') return buf;
        const u8 = ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf);
        let bin = ''; for(let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      };
      const _callVirtualAuth = (action, pk) => new Promise((resolve, reject) => {
        const reqId = 'va_' + Math.random().toString(36).slice(2) + '_' + Date.now();
        const safePk = Object.assign({}, pk, {
          challenge: _bufToB64u(pk.challenge),
          allowCredentials: Array.isArray(pk.allowCredentials) ? pk.allowCredentials.map(c => ({ id: _bufToB64u(c.id), type: c.type })) : undefined,
          excludeCredentials: Array.isArray(pk.excludeCredentials) ? pk.excludeCredentials.map(c => ({ id: _bufToB64u(c.id), type: c.type })) : undefined
        });
        function onRes(ev){
          const d = ev && ev.data;
          if(!d || d.type !== 'virtual-auth-result' || d.id !== reqId) return;
          window.removeEventListener('message', onRes);
          if(d.error) reject(new DOMException(d.error, 'NotAllowedError'));
          else resolve(d.result);
        }
        window.addEventListener('message', onRes);
        window.top.postMessage({ type: 'flaw-virtual-auth', id: reqId, action, publicKey: safePk, origin: ORIGIN }, '*');
        setTimeout(() => { window.removeEventListener('message', onRes); reject(new DOMException('VirtualAuth timeout', 'NotAllowedError')); }, 6000);
      });
      navigator.credentials.create = async function(opts){
        if(opts && opts.publicKey){
          const r = await _callVirtualAuth('create', opts.publicKey);
          const rawId = _b64uToBuf(r.rawIdB64);
          return {
            id: r.id, rawId, type: 'public-key', authenticatorAttachment: 'platform',
            getClientExtensionResults: () => ({}),
            response: {
              clientDataJSON: _b64uToBuf(r.clientDataB64),
              attestationObject: _b64uToBuf(r.attestationB64),
              getTransports: () => ['internal'],
              getAuthenticatorData: () => _b64uToBuf(r.authDataB64),
              getPublicKeyAlgorithm: () => -7
            }
          };
        }
        return _origCredCreate ? _origCredCreate(opts) : null;
      };
      navigator.credentials.get = async function(opts){
        if(opts && opts.publicKey){
          const r = await _callVirtualAuth('get', opts.publicKey);
          const rawId = _b64uToBuf(r.rawIdB64);
          return {
            id: r.id, rawId, type: 'public-key', authenticatorAttachment: 'platform',
            getClientExtensionResults: () => ({}),
            response: {
              clientDataJSON: _b64uToBuf(r.clientDataB64),
              authenticatorData: _b64uToBuf(r.authDataB64),
              signature: _b64uToBuf(r.signatureB64),
              userHandle: null
            }
          };
        }
        return _origCredGet ? _origCredGet(opts) : null;
      };
    }
  }catch(_){}

  try{
    // EME Guard: allow ClearKey cleanly; provide explicit diagnostic error for Widevine DRM origin locks
    if(typeof navigator.requestMediaKeySystemAccess === 'function'){
      const _origRMKSA = navigator.requestMediaKeySystemAccess.bind(navigator);
      navigator.requestMediaKeySystemAccess = function(keySystem, configs){
        if(/widevine|playready|fairplay/i.test(String(keySystem || ''))){
          return Promise.reject(new DOMException('Hardware DRM (' + keySystem + ') requires direct top-level origin', 'NotSupportedError'));
        }
        return _origRMKSA(keySystem, configs);
      };
    }
  }catch(_){}

  /* 1-to-1 Browser Parity Suite: SPA History (pushState/replaceState), SSE EventSource, Dynamic Stylesheets, Clipboard, Notification, Live <title> */
  try{
    let _virtualHref = BASE_URL;
    const _vHist = [{ url: BASE_URL, state: null, title: document.title || '' }];
    let _vHistIdx = 0;

    const _syncVirtualUrl = function(rawUrl, mode, stObj, ttl){
      let nextUrl = _virtualHref;
      try{ nextUrl = new URL(String(rawUrl || ''), _virtualHref).href; }catch(_){}
      _virtualHref = nextUrl;
      if(mode === 'push'){
        _vHist.splice(_vHistIdx + 1);
        _vHist.push({ url: nextUrl, state: stObj || null, title: ttl || document.title || '' });
        _vHistIdx = _vHist.length - 1;
      }else if(mode === 'replace'){
        _vHist[_vHistIdx] = { url: nextUrl, state: stObj || null, title: ttl || document.title || '' };
      }
      try{
        window.parent.postMessage({ type: 'flaw-pushstate', mode, url: nextUrl, title: ttl || document.title || '' }, '*');
      }catch(_){}
    };

    const _origPushState = window.history.pushState ? window.history.pushState.bind(window.history) : null;
    const _origReplaceState = window.history.replaceState ? window.history.replaceState.bind(window.history) : null;
    window.history.pushState = function(stateObj, title, url){
      if(url !== undefined && url !== null) _syncVirtualUrl(url, 'push', stateObj, title);
      try{ if(_origPushState) return _origPushState(stateObj, title, undefined); }catch(_){}
    };
    window.history.replaceState = function(stateObj, title, url){
      if(url !== undefined && url !== null) _syncVirtualUrl(url, 'replace', stateObj, title);
      try{ if(_origReplaceState) return _origReplaceState(stateObj, title, undefined); }catch(_){}
    };
    Object.defineProperty(window.history, 'state', {
      configurable: true,
      get: function(){ return (_vHist[_vHistIdx] && _vHist[_vHistIdx].state) || null; }
    });
    const _origBack = window.history.back ? window.history.back.bind(window.history) : null;
    const _origFwd = window.history.forward ? window.history.forward.bind(window.history) : null;
    window.history.back = function(){
      if(_vHistIdx > 0){
        _vHistIdx--;
        const item = _vHist[_vHistIdx];
        _syncVirtualUrl(item.url, 'replace', item.state, item.title);
        try{ window.dispatchEvent(new PopStateEvent('popstate', { state: item.state })); }catch(_){}
        return;
      }
      try{ window.parent.postMessage({ type: 'flaw-nav', dir: 'back' }, '*'); }catch(_){ if(_origBack) _origBack(); }
    };
    window.history.forward = function(){
      if(_vHistIdx < _vHist.length - 1){
        _vHistIdx++;
        const item = _vHist[_vHistIdx];
        _syncVirtualUrl(item.url, 'replace', item.state, item.title);
        try{ window.dispatchEvent(new PopStateEvent('popstate', { state: item.state })); }catch(_){}
        return;
      }
      try{ window.parent.postMessage({ type: 'flaw-nav', dir: 'forward' }, '*'); }catch(_){ if(_origFwd) _origFwd(); }
    };

    // Dynamic <link rel="stylesheet"> loader -> routes CSS chunks through proxied fetch() into Blob URLs
    const _origLinkSetAttr = HTMLLinkElement.prototype.setAttribute;
    const _origLinkHrefDesc = Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype, 'href');
    const _loadProxiedStylesheet = function(el, rawHref){
      const rel = String(el.getAttribute('rel') || el.rel || '').toLowerCase();
      if(rel && !rel.includes('stylesheet')) return false;
      if(!rawHref || /^(blob:|data:|javascript:|about:)/i.test(rawHref)) return false;
      let absUrl = rawHref;
      try{ absUrl = new URL(rawHref, _virtualHref).href; }catch(_){ return false; }
      if(!/^https?:/i.test(absUrl)) return false;
      el.dataset.pbOrigHref = absUrl;
      window.fetch(absUrl, { headers: { Accept: 'text/css,*/*;q=0.1' } }).then(function(res){
        if(!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
        return res.text();
      }).then(function(css){
        const blobUrl = URL.createObjectURL(new Blob([css], { type: 'text/css;charset=utf-8' }));
        if(_origLinkHrefDesc && _origLinkHrefDesc.set) _origLinkHrefDesc.set.call(el, blobUrl);
        else _origLinkSetAttr.call(el, 'href', blobUrl);
      }).catch(function(){
        if(_origLinkHrefDesc && _origLinkHrefDesc.set) _origLinkHrefDesc.set.call(el, absUrl);
        else _origLinkSetAttr.call(el, 'href', absUrl);
      });
      return true;
    };
    HTMLLinkElement.prototype.setAttribute = function(name, value){
      if(String(name).toLowerCase() === 'href' && /stylesheet/i.test(this.rel || '') && _loadProxiedStylesheet(this, String(value))) return;
      return _origLinkSetAttr.apply(this, arguments);
    };
    if(_origLinkHrefDesc && _origLinkHrefDesc.set){
      Object.defineProperty(HTMLLinkElement.prototype, 'href', {
        configurable: true,
        enumerable: true,
        get: function(){ return this.dataset.pbOrigHref || (_origLinkHrefDesc.get ? _origLinkHrefDesc.get.call(this) : ''); },
        set: function(val){
          if(/stylesheet/i.test(this.rel || '') && _loadProxiedStylesheet(this, String(val))) return;
          return _origLinkHrefDesc.set.call(this, val);
        }
      });
    }

    // EventSource (Server-Sent Events) shim over proxied fetch() for AI streaming, live feeds, and notifications
    if(typeof window.EventSource === 'function'){
      window.EventSource = class ProxiedEventSource extends EventTarget {
        constructor(url, init){
          super();
          this.url = new URL(String(url), _virtualHref).href;
          this.withCredentials = Boolean(init && init.withCredentials);
          this.readyState = 0; // CONNECTING
          this.onopen = null; this.onmessage = null; this.onerror = null;
          this._aborted = false;
          this._connect();
        }
        async _connect(){
          try{
            const res = await window.fetch(this.url, { headers: { Accept: 'text/event-stream' } });
            if(!res || !res.ok) throw new Error('SSE HTTP ' + (res && res.status));
            this.readyState = 1; // OPEN
            const openEv = new Event('open');
            this.dispatchEvent(openEv);
            if(typeof this.onopen === 'function') this.onopen(openEv);
            const text = await res.text();
            if(this._aborted) return;
            const blocks = text.split(/\r?\n\r?\n/);
            for(const block of blocks){
              if(!block.trim()) continue;
              let evType = 'message', dataLines = [], lastId = '';
              for(const line of block.split(/\r?\n/)){
                if(line.startsWith(':')) continue;
                const col = line.indexOf(':');
                const field = col === -1 ? line : line.slice(0, col);
                const val = col === -1 ? '' : line.slice(col + 1).replace(/^ /, '');
                if(field === 'event') evType = val || 'message';
                else if(field === 'data') dataLines.push(val);
                else if(field === 'id') lastId = val;
              }
              if(dataLines.length){
                const msgEv = new MessageEvent(evType, { data: dataLines.join('\n'), lastEventId: lastId, origin: new URL(this.url).origin });
                this.dispatchEvent(msgEv);
                if(evType === 'message' && typeof this.onmessage === 'function') this.onmessage(msgEv);
              }
            }
          }catch(err){
            if(this._aborted) return;
            this.readyState = 2;
            const errEv = new Event('error');
            this.dispatchEvent(errEv);
            if(typeof this.onerror === 'function') this.onerror(errEv);
          }
        }
        close(){ this._aborted = true; this.readyState = 2; }
      };
      window.EventSource.CONNECTING = 0; window.EventSource.OPEN = 1; window.EventSource.CLOSED = 2;
    }

    // Clipboard bridge (delegates to top-level host window when iframe sandbox blocks writeText)
    try{
      const _origWriteText = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText.bind(navigator.clipboard) : null;
      if(navigator.clipboard){
        navigator.clipboard.writeText = async function(text){
          try{ window.parent.postMessage({ type: 'flaw-clipboard', text: String(text || '') }, '*'); }catch(_){}
          if(_origWriteText){
            try{ return await _origWriteText(text); }catch(_){}
          }
          return Promise.resolve();
        };
      }
    }catch(_){}

    // Live <title> MutationObserver -> keeps host tab strip synced on SPA route changes
    try{
      let _lastSentTitle = document.title || '';
      const _pushTitle = function(){
        const t = document.title || '';
        if(t && t !== _lastSentTitle){
          _lastSentTitle = t;
          try{ window.parent.postMessage({ type: 'flaw-title', title: t }, '*'); }catch(_){}
        }
      };
      const _titleEl = document.querySelector('title');
      if(_titleEl && typeof MutationObserver !== 'undefined'){
        new MutationObserver(_pushTitle).observe(_titleEl, { childList: true, characterData: true, subtree: true });
      }
    }catch(_){}
  }catch(_){}

  window.addEventListener('message',function(e){
    if(!e.data||e.data.type!=='flaw-find')return;
    try{
      if(e.data.mode==='clear'){window.getSelection&&window.getSelection().removeAllRanges();return;}
      if(window.find)window.find(e.data.text,e.data.mode==='prev',false,true,false,false,false);
    }catch(x){}
  });
}

function makeNavInject(baseUrl,effectiveBaseHref,profileId){
  let origin='https://example.com';
  try{origin=new URL(baseUrl).origin;}catch(e){}
  const pid = profileId || (typeof state !== 'undefined' && state.activeProfileId) || 'default';
  const initialCookies=getCookiesForUrl(baseUrl, pid);
  const lsKey = (window.PB && PB.Profiles) ? PB.Profiles.storageKey('ls', pid, origin) : ('sj.ls.'+origin);
  const ssKey = (window.PB && PB.Profiles) ? PB.Profiles.storageKey('ss', pid, origin) : ('sj.ss.'+origin);
  const initialStorage=store.get(lsKey,{});
  const isDesktop=!!state.settings.desktop;
  const proxyMeta=getEffectiveGeoMeta();
  proxyMeta._profileId=pid;
  proxyMeta._hostOrigin=location.origin;
  proxyMeta._profileFp=(window.PB && PB.Profiles) ? PB.Profiles.getFingerprint(pid) : null;
  proxyMeta._sessionStorage=store.get(ssKey,{});
  proxyMeta._baseHref=effectiveBaseHref||baseUrl;
  proxyMeta._clipboardGuard=(state.settings.clipboardGuard!==false);
  const wispUrl=state.wispUrl||getWispList()[0]||'wss://wisp.mercurywork.shop/';
  const endScript=String.fromCharCode(60,47,115,99,114,105,112,116,62);
  return '<script>('+navInjectRuntime.toString()+')('+
    JSON.stringify(baseUrl)+','+
    JSON.stringify(origin)+','+
    JSON.stringify(isDesktop)+','+
    JSON.stringify(initialCookies)+','+
    JSON.stringify(initialStorage)+','+
    JSON.stringify(proxyMeta)+','+
    JSON.stringify(wispUrl)+');'+endScript;
}


const ADBLOCK_CSS_INJECT=`<style id="__flaw_adblock_css">
[class*="ad-"], [id*="ad-"], [class*="ads-"], [id*="ads-"],
[class*="advert"], [id*="advert"], [class*="sponsor"], [id*="sponsor"],
ins.adsbygoogle, [data-ad], [data-ad-slot], [data-ads],
iframe[src*="doubleclick"], iframe[src*="googlesyndication"],
iframe[src*="adservice"], iframe[src*="amazon-adsystem"] { display: none !important; }
</style>`;



const KB_INJECT = (() => {
  const endTag = String.fromCharCode(60, 47, 115, 99, 114, 105, 112, 116, 62);
  const scriptTag = '<script>';
  return scriptTag + 'try{\n' + kbCode.replace(new RegExp(endTag, 'gi'), endTag) +
    '}catch(e){}\n' + endTag;
})();

function extractEffectiveBaseHref(htmlStr,baseUrl){
  let effectiveBaseHref=baseUrl;
  try{
    const m=/<base\b[^>]*\bhref\s*=\s*(?:["']([^"']+)["']|([^\s"'<>]+))/i.exec(htmlStr||'');
    if(m){
      const rawBase=(m[1]||m[2]||'').trim().replace(/&amp;/gi,'&');
      if(rawBase&&!/^(javascript:|data:|blob:|about:)/i.test(rawBase)){
        effectiveBaseHref=new URL(rawBase,baseUrl).href;
      }
    }
  }catch(_){}
  return effectiveBaseHref;
}

const _scriptBlobCache = new Map();
const _cssTextCache = new Map();
window.getActiveTab = getActiveTab;
window.getActiveWebView = () => { const t = getActiveTab(); return t ? t.webView : null; };
window.DOM = DOM;
window.state = state;
window.ScramjetEngine = ScramjetEngine;
window.CookieEditorLib = CookieEditorLib;
window.getCookiesForUrl = getCookiesForUrl;
window.workerFetch = workerFetch;

async function proxyFetchAssetWithTimeout(absUrl, referer, accept, ms = 3500){
  return Promise.race([
    workerFetch(absUrl, { method: 'GET', referer, headers: { 'Accept': accept } }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('asset-timeout')), ms))
  ]);
}

async function preparePageHtml(fullText, validBase, profileId){
  window.preparePageHtml = preparePageHtml;
  let htmlToProcess = String(fullText || '');
  const effectiveBase = extractEffectiveBaseHref(htmlToProcess, validBase);

  const isAdHost = (u) => {
    try{
      const h = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
      for(const ad of AD_DOMAINS){ if(h === ad || h.endsWith('.' + ad)) return true; }
    }catch(_){}
    return false;
  };

  try{
    // 1. Collect all external <script src> and <link rel="stylesheet"> URLs so they route through Wisp/libcurl (defeating CORS & rewriting window.location!)
    const scriptRx = /<script\b([^>]*?\bsrc\s*=\s*(?:["']([^"']+)["']|([^\s"'<>]+))[^>]*)>\s*<\/script>/gi;
    const cssRx = /<link\b([^>]*?\brel\s*=\s*["']?stylesheet["']?[^>]*?)>/gi;
    const hrefRx = /\bhref\s*=\s*(?:["']([^"']+)["']|([^\s"'<>]+))/i;

    const scriptUrls = new Set();
    let m;
    while((m = scriptRx.exec(htmlToProcess)) !== null){
      const rawSrc = (m[2] || m[3] || '').trim().replace(/&amp;/gi, '&');
      if(!rawSrc || /^(data:|blob:|javascript:|about:)/i.test(rawSrc)) continue;
      if(/sql-wasm|hls\.min\.js|libcurl|webui\.js/i.test(rawSrc)) continue;
      try{
        const absUrl = new URL(rawSrc, effectiveBase).href;
        if(/^https?:/i.test(absUrl) && !isAdHost(absUrl) && !_scriptBlobCache.has(absUrl) && scriptUrls.size < 80){
          scriptUrls.add(absUrl);
        }
      }catch(_){}
    }

    const cssUrls = new Set();
    while((m = cssRx.exec(htmlToProcess)) !== null){
      const hm = hrefRx.exec(m[1] || '');
      if(!hm) continue;
      const rawHref = (hm[1] || hm[2] || '').trim().replace(/&amp;/gi, '&');
      if(!rawHref || /^(data:|blob:|about:)/i.test(rawHref)) continue;
      try{
        const absUrl = new URL(rawHref, effectiveBase).href;
        if(/^https?:/i.test(absUrl) && !isAdHost(absUrl) && !_cssTextCache.has(absUrl) && cssUrls.size < 40){
          cssUrls.add(absUrl);
        }
      }catch(_){}
    }

    // 2. Fetch scripts & stylesheets in parallel through the Wisp/libcurl WorkerPool (no CORS, full session cookies)
    if(state.worker && (scriptUrls.size || cssUrls.size)){
      const tasks = [];
      scriptUrls.forEach(absUrl => {
        tasks.push(proxyFetchAssetWithTimeout(absUrl, validBase, '*/*', 8000).then(res => {
          if(res && res.body && (res.status || 200) < 400 && !/^\s*<!DOCTYPE\s+html/i.test(res.body)){
            const rewritten = ScramjetEngine.rewriteJs(res.body, absUrl) + '\n//# sourceURL=' + absUrl;
            const bUrl = URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript;charset=utf-8' }));
            if(_scriptBlobCache.size > 180){
              const oldest = _scriptBlobCache.keys().next().value;
              try{ URL.revokeObjectURL(_scriptBlobCache.get(oldest)); }catch(_){}
              _scriptBlobCache.delete(oldest);
            }
            _scriptBlobCache.set(absUrl, bUrl);
          }
        }).catch(() => {}));
      });
      cssUrls.forEach(absUrl => {
        tasks.push(proxyFetchAssetWithTimeout(absUrl, validBase, 'text/css,*/*;q=0.1', 7000).then(async res => {
          if(res && res.body && (res.status || 200) < 400 && !/^\s*<!DOCTYPE\s+html/i.test(res.body)){
            let rewrittenCss = ScramjetEngine.rewriteCss(res.body, absUrl);
            try{
              const urlRx = /url\(\s*['"]?([^)'"]+)['"]?\s*\)/gi;
              const subMatches = [];
              let um;
              while((um = urlRx.exec(rewrittenCss)) !== null && subMatches.length < 40){
                const uRaw = (um[1] || '').trim();
                if(!uRaw || /^(data:|blob:|#)/i.test(uRaw)) continue;
                if(/^(data:|blob:|about:|#)/i.test(uRaw)) continue;
                try{
                  const subAbs = new URL(uRaw, absUrl).href;
                  if(/^https?:/i.test(subAbs) && !isAdHost(subAbs)) subMatches.push([uRaw, subAbs]);
                }catch(_){}
              }
              if(subMatches.length){
                window._cssAssetBlobCache = window._cssAssetBlobCache || new Map();
                await Promise.allSettled(subMatches.map(async ([uRaw, subAbs]) => {
                  let bUrl = window._cssAssetBlobCache.get(subAbs);
                  if(!bUrl){
                    const subRes = await proxyFetchAssetWithTimeout(subAbs, absUrl, '*/*', 2200).catch(() => null);
                    if(subRes && subRes.body && (subRes.status || 200) < 400){
                      const mime = subRes.contentType || (/\.woff2/i.test(subAbs) ? 'font/woff2' : /\.svg/i.test(subAbs) ? 'image/svg+xml' : 'application/octet-stream');
                      const bytes = subRes.base64 ? Uint8Array.from(atob(subRes.body), c => c.charCodeAt(0)) : subRes.body;
                      bUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
                      if(window._cssAssetBlobCache.size > 150){
                        const oldest = window._cssAssetBlobCache.keys().next().value;
                        try{ URL.revokeObjectURL(window._cssAssetBlobCache.get(oldest)); }catch(_){}
                        window._cssAssetBlobCache.delete(oldest);
                      }
                      window._cssAssetBlobCache.set(subAbs, bUrl);
                    }
                  }
                  if(bUrl) rewrittenCss = rewrittenCss.split(uRaw).join(bUrl);
                }));
              }
            }catch(_){}
            if(_cssTextCache.size > 90){
              const oldest = _cssTextCache.keys().next().value;
              _cssTextCache.delete(oldest);
            }
            _cssTextCache.set(absUrl, rewrittenCss);
          }
        }).catch(() => {}));
      });
      await Promise.allSettled(tasks);
    }

    // 3. Rewrite <script src> tags to point to the proxied & rewritten Blob URLs
    scriptRx.lastIndex = 0;
    htmlToProcess = htmlToProcess.replace(scriptRx, (fullMatch, attrs, s1, s2) => {
      const rawSrc = (s1 || s2 || '').trim().replace(/&amp;/gi, '&');
      if(!rawSrc || /^(data:|blob:|javascript:|about:)/i.test(rawSrc)) return fullMatch;
      if(/(?:^|\/)webui\.js(?:\?.*)?$/i.test(rawSrc)){
        return '<script data-orig-src="webui.js">window.webui=window.webui||(window.top&&window.top.WebUIEngine?window.top.WebUIEngine.createBridge(window,false):{});<\/script>';
      }
      if(/sql-wasm|hls\.min\.js|libcurl/i.test(rawSrc)) return fullMatch;
      let absUrl = '';
      try{ absUrl = new URL(rawSrc, effectiveBase).href; }catch(_){}
      if(!absUrl || !/^https?:/i.test(absUrl)) return fullMatch;
      const bUrl = _scriptBlobCache.get(absUrl);
      const cleanedAttrs = attrs
        .replace(/\s(integrity|crossorigin|nonce)(=["'][^"']*["'])?/gi, '')
        .replace(/\bsrc\s*=\s*(?:["'][^"']*["']|[^\s"'<>]+)/i, `src="${escapeAttr(bUrl || absUrl)}" data-orig-src="${escapeAttr(absUrl)}"`);
      return `<script${cleanedAttrs}><\/script>`;
    });

    // 4. Inline proxied & rewritten CSS stylesheets so they never fail CORS/CORP
    cssRx.lastIndex = 0;
    htmlToProcess = htmlToProcess.replace(cssRx, (fullMatch, attrs) => {
      const hm = hrefRx.exec(attrs || '');
      if(!hm) return fullMatch;
      const rawHref = (hm[1] || hm[2] || '').trim().replace(/&amp;/gi, '&');
      if(!rawHref || /^(data:|blob:|about:)/i.test(rawHref)) return fullMatch;
      try{
        const absUrl = new URL(rawHref, effectiveBase).href;
        const cachedCss = _cssTextCache.get(absUrl);
        if(cachedCss){
          return `<style data-sj-from="${escapeAttr(absUrl)}">${cachedCss.replace(/<\/style/gi, '<\\/style')}</style>`;
        }
      }catch(_){}
      return fullMatch;
    });
  }catch(_){}
  return processHead(htmlToProcess, validBase, profileId);
}
window.preparePageHtml = preparePageHtml;

function processHead(headPart,baseUrl,profileId){
  window.processHead = processHead;
  const effectiveBaseHref=extractEffectiveBaseHref(headPart,baseUrl);
  headPart=ScramjetEngine.rewriteHtmlChunk(headPart,effectiveBaseHref)
    .replace(/<base\b[^>]*>/gi,'');

  let inject='<meta http-equiv="Content-Security-Policy" content="img-src blob: data:; media-src blob: data:; font-src blob: data:; style-src \'unsafe-inline\' blob: data:; script-src \'unsafe-inline\' \'unsafe-eval\' blob: data:; worker-src blob: data:;">'+'<base href="'+escapeAttr(effectiveBaseHref)+'"><meta name="referrer" content="no-referrer">'+makeNavInject(baseUrl,effectiveBaseHref,profileId);
  {
    inject+=ADBLOCK_CSS_INJECT;
    try{
      if(window.PB && PB.PageTools){
        const _cHost = new URL(baseUrl).hostname;
        const _cSels = PB.PageTools.getRulesForHost(_cHost);
        if(_cSels.length) inject += '<style id="__pb_custom_ad_css">' + _cSels.join(', ') + ' { display: none !important; }</style>';
      }
    }catch(_){}
  }
  if(state.settings.userscript&&state.settings.userscript.trim()){
    const endS=String.fromCharCode(60,47,115,99,114,105,112,116,62);
    inject+='<script>try{'+state.settings.userscript+'}catch(e){}'+endS;
  }
  try{
    if(window.PB && PB.UserScripts){
      const originStr = new URL(baseUrl).origin;
      const startScripts = PB.UserScripts.getDocumentStartScriptsForOrigin(originStr);
      if(startScripts.length){
        const endS=String.fromCharCode(60,47,115,99,114,105,112,116,62);
        startScripts.forEach(s => { inject+='<script>try{'+s.source+'}catch(e){}'+endS; });
      }
    }
  }catch(_){}

  {
    headPart=headPart.replace(/<(script|iframe|img|link|object|embed)\b[^>]*(src|href)=["']([^"']*)["'][^>]*>/gi,(m,tag,attr,url)=>{
      try{
        const host=new URL(url,baseUrl).hostname.toLowerCase().replace(/^www\./,'');
        for(const ad of AD_DOMAINS){if(host===ad||host.endsWith('.'+ad))return '<!-- blocked -->';}
      }catch(e){}
      return m;
    });
  }

  const titleM=/<title[^>]*>([^<]*)<\/title>/i.exec(headPart);
  if(titleM&&titleM[1].trim()){
    const t=titleM[1].trim();
    const active=getActiveTab();
    if(active){active.title=t;saveTabs();renderTabSwitcher();renderChromeTabStrip();}
  }

  if(/<head[^>]*>/i.test(headPart))return headPart.replace(/<head[^>]*>/i,m=>m+inject);
  if(/<html[^>]*>/i.test(headPart))return headPart.replace(/<html[^>]*>/i,m=>'<head>'+inject+'</head>'+m);
  if(/<!doctype[^>]*>/i.test(headPart))return headPart.replace(/<!doctype[^>]*>/i,m=>m+'<head>'+inject+'</head>');
  return '<!DOCTYPE html><head>'+inject+'</head>'+headPart;
}

function writeChunk(tab,str){
  if(!str||!tab.stream||!tab.stream.doc)return;
  try{
    if(!tab.stream.opened){tab.stream.doc.open();tab.stream.opened=true;}
    tab.stream.doc.write(str);
  }catch(e){}
}

function handleEngineMessage(m){
  let tab=null;
  for(const t of state.tabs.values()){if(t.stream&&t.stream.id===m.id){tab=t;break;}}
  if(!tab)return;

  if(m.t==='blocked'){
    tab.showErrorPage('Blocked by adblocker','This URL is on the ad/tracker blocklist.');
    return;
  }

  if(m.t==='binary'){
    tab.showMediaPage(m.buf,m.ctype,m.url);
    return;
  }

  if(m.t==='stream-start'){
    tab.stream.status=m.status||200;
    tab.stream.base=m.url||tab.stream.base;
    if(m.url&&m.url!==tab.url&&!isSandboxContainerUrl(m.url)){
      tab.url=m.url;
      if(tab.id===state.activeTabId){DOM.url.value=m.url;updateConnIcon();updateBookmarkStar();}
    }
    return;
  }

  if(m.t==='chunk'){
    if(tab.stream.fullHtml.length<5000000)tab.stream.fullHtml+=m.text;
    return;
  }

  if(m.t==='end'){
    (async()=>{
    if(tab.stream){
      const fullText = tab.stream.fullHtml || tab.stream.head || '';
      const validBase = (tab.stream.base && !isSandboxContainerUrl(tab.stream.base)) ? tab.stream.base : tab.url;
      try{ if(typeof HarTrafficRecorder !== 'undefined'){ HarTrafficRecorder.recordEntry({ startedDateTime: new Date(tab.stream.startedAt || Date.now()).toISOString(), time: Math.max(1, Date.now() - (tab.stream.startedAt || Date.now())), url: validBase, method: 'GET', reqHeaders: {}, reqBody: null, status: tab.stream.status || 200, statusText: 'OK', resHeaders: {'content-type':'text/html;charset=utf-8'}, resBody: fullText, mimeType: 'text/html' }); } }catch(_){}
      const processedBlobHtml = await preparePageHtml(fullText, validBase, tab.profileId);
      if(tab.blobUrl) URL.revokeObjectURL(tab.blobUrl);
      tab.blobUrl = URL.createObjectURL(new Blob([processedBlobHtml], {type:'text/html;charset=utf-8'}));
      const isOkPage = (tab.stream.status || 200) < 400 && !/cannot process the request because it is malformed|Your request has been blocked by network security|Blocked by network security|whoa there, pardner/i.test(fullText);
      if(fullText && isOkPage){
        tab.bfCache.set(tab.url, {fullHtml:fullText, title:tab.title, ts:Date.now()});
        if(WasmDB.ready) WasmDB.putCache(tab.url, 'text/html', fullText, 200);
      }
      try{
        tab.iframe.srcdoc = processedBlobHtml;
      }catch(_){
        tab.iframe.src = tab.blobUrl;
      }
    }
    tab._healedRetryCount=0;
    tab.setLoading(false);
    if(tab.id===state.activeTabId){
      DOM.home.classList.remove('on');
      DOM.viewport.classList.add('on');
      tab.iframe.style.display='block';
      updateConnIcon();
      updateBookmarkStar();
    }
    saveTabs();
    })();
    return;
  }

  if(m.t==='error'){
    tab.setLoading(false);
    tab.showErrorPage("Can't reach this page",m.error||'Network connection failed.');
    if(/websocket|wisp|network|timeout/i.test(m.error||''))scheduleReconnect();
  }
}
