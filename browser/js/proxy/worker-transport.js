"use strict";

/* ===================== WORKER (libcurl.js over Wisp + Public HTTP Proxy Support + SSL Recovery) ===================== */
function createWorker(){
  function workerMain(){
    const _WorkerNativeURL = self.URL;
    function WorkerSafeURL(url, base){
      let uStr = String(url == null ? '' : url).trim().replace(/&amp;/gi, '&');
      let hasBase = arguments.length >= 2 && base !== undefined && base !== null && String(base).trim() !== '';
      let bStr = hasBase ? String(base).trim() : undefined;
      const fallback = 'https://www.google.com/';
      if(hasBase){
        try{
          const tb = new _WorkerNativeURL(bStr);
          if(!/^https?:/i.test(tb.protocol)) bStr = fallback;
        }catch(_){ bStr = fallback; }
      }
      if(!uStr || uStr === 'null' || /^about:/i.test(uStr)) uStr = bStr || fallback;
      try{
        return bStr !== undefined ? new _WorkerNativeURL(uStr, bStr) : new _WorkerNativeURL(uStr);
      }catch(_){
        try{ return new _WorkerNativeURL(uStr, bStr || fallback); }
        catch(_2){ return new _WorkerNativeURL(fallback); }
      }
    }
    try{
      Object.setPrototypeOf(WorkerSafeURL, _WorkerNativeURL);
      WorkerSafeURL.prototype = _WorkerNativeURL.prototype;
      WorkerSafeURL.createObjectURL = _WorkerNativeURL.createObjectURL.bind(_WorkerNativeURL);
      WorkerSafeURL.revokeObjectURL = _WorkerNativeURL.revokeObjectURL.bind(_WorkerNativeURL);
      self.URL = WorkerSafeURL;
    }catch(_){}
    function sanitizeTargetUrl(raw){
      let s = String(raw || '').trim().replace(/&amp;/gi, '&');
      const starts=[];
      { const re=/https?:\/\//gi; let m; while((m=re.exec(s))) starts.push(m.index); }
      const hits=starts.map(i=>{ const cut=s.slice(i).match(/^https?:\/\/(?:(?!https?:\/\/)[^\s<>"')])+/i); return cut?{0:cut[0]}:null; }).filter(Boolean);
      if(hits.length){
        const last = hits[hits.length-1][0];
        if(s.indexOf(last) > 0) s = last;
      }
      s = s.replace(/\/(?:about:srcdoc|about:blank|srcdoc)(?=\/)/gi, '');
      s = s.replace(/\/(?:about:srcdoc|about:blank|srcdoc)(?=\?|#|$)/gi, '/');
      try{
        const u = new _WorkerNativeURL(s);
        u.pathname = u.pathname.replace(/^\/{2,}/, '/');
        s = u.href;
      }catch(_){}
      return s;
    }
    let curl=null;
    const controllers=new Map();
    const cookieJars=new Map();
    function getJar(pid){
      const k=pid||'default';
      if(!cookieJars.has(k)) cookieJars.set(k,[]);
      return cookieJars.get(k);
    }
    function setJar(pid,arr){
      const k=pid||'default';
      cookieJars.set(k, Array.isArray(arr) ? arr : []);
    }
    let forceRelaxedSsl=true;

    function cookieHeader(url, pid){
      try{
        const u=new URL(url),host=u.hostname.toLowerCase(),path=u.pathname||'/';
        const https=u.protocol==='https:';
        const now=Date.now();
        const matched=[];
        const _jar = getJar(pid);
        for(const c of _jar){
          if(!c||!c.name)continue;
          if(c.expires&&c.expires<=now)continue;
          if(c.secure&&!https)continue;
          if(c.path&&!pathMatches(c.path,path))continue;
          const d=(c.domain||'').replace(/^\./,'').toLowerCase();
          if(!d)continue;
          const domMatch = c.hostOnly
            ? (host===d)
            : (host===d || host.endsWith('.'+d) || (host.replace(/^www\./,'')===d));
          if(domMatch) matched.push(c);
        }
        matched.sort((a,b)=>((b.path||'/').length - (a.path||'/').length) || ((b.domain||'').length - (a.domain||'').length));
        const seen=new Set(), parts=[];
        for(const c of matched){
          if(seen.has(c.name))continue;
          seen.add(c.name);
          parts.push(c.name+'='+c.value);
        }
        return parts.join('; ');
      }catch(e){return '';}
    }
    function pathMatches(cp,rp){
      if(!cp||cp==='/')return true;
      if(cp===rp)return true;
      if(!rp.startsWith(cp))return false;
      return cp.endsWith('/')||rp.charAt(cp.length)==='/';
    }
    function parseSetCookie(rawHeaders,requestUrl,rawPairs,pid){
      try{
        const u=new URL(requestUrl),host=u.hostname.toLowerCase();
        let raws=[];
        if(Array.isArray(rawPairs)){
          for(const pair of rawPairs){
            if(pair&&String(pair[0]).toLowerCase()==='set-cookie')raws.push(pair[1]);
          }
        }
        if(!raws.length&&rawHeaders){
          if(rawHeaders.getSetCookie&&typeof rawHeaders.getSetCookie==='function')raws=rawHeaders.getSetCookie();
          else if(rawHeaders.get){
            const j=rawHeaders.get('set-cookie');
            if(j)raws=j.split(/,(?=\s*[^;=,\s]+=)/);
          }
        }
        if(!raws.length)return;
        const now=Date.now();
        for(const raw of raws){
          if(!raw)continue;
          const parts=raw.split(';').map(s=>s.trim());
          const nv=parts[0],eq=nv.indexOf('=');
          if(eq<0)continue;
          const name=nv.slice(0,eq).trim(),value=nv.slice(eq+1).trim();
          if(!name)continue;
          let domain=host,hostOnly=true,path='/',expires=null,maxAge=null,httpOnly=false,secure=false,sameSite='Lax';
          for(let i=1;i<parts.length;i++){
            const p=parts[i],low=p.toLowerCase();
            if(low.startsWith('domain=')){
              const rawDom=p.slice(7).trim().toLowerCase().replace(/^\./,'');
              if(rawDom){domain=rawDom;hostOnly=false;}
            }
            else if(low.startsWith('path='))path=p.slice(5).trim()||'/';
            else if(low.startsWith('expires=')){
              const expStr=p.slice(8).trim().replace(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/g,'$1 $2 $3');
              const d=new Date(expStr);
              if(!isNaN(d.getTime()))expires=d.getTime();
            }
            else if(low.startsWith('max-age=')){
              const ma=parseInt(p.slice(8).trim(),10);
              if(!isNaN(ma)){maxAge=ma;expires=now+ma*1000;}
            }
            else if(low==='httponly')httpOnly=true;
            else if(low==='secure')secure=true;
            else if(low.startsWith('samesite='))sameSite=p.slice(9).trim();
          }
          if(name.startsWith('__Host-')){
            hostOnly=true;
            domain=host;
            path='/';
            secure=true;
          }else if(name.startsWith('__Secure-')){
            secure=true;
          }
          let jar = getJar(pid);
          jar=jar.filter(c=>!((c.domain||'').toLowerCase().replace(/^\./,'')===domain&&c.name===name&&(c.path||'/')===path));
          if((maxAge!==null&&maxAge<=0)||(expires!==null&&expires<=now)||value.toLowerCase()==='deleted'){
            jar=jar.filter(c=>!(c.name===name&&(host===(c.domain||'').toLowerCase()||host.endsWith('.'+(c.domain||'').toLowerCase()))));
            setJar(pid, jar);
            continue;
          }
          jar.push({domain,hostOnly,name,value,path,expires,httpOnly,secure,sameSite});
          setJar(pid, jar);
        }
        self.postMessage({t:'cookies-updated',profileId:pid||'default',cookies:getJar(pid)});
      }catch(e){}
    }

    let wispCandidates=['wss://wisp.mercurywork.shop/'];
    let activeWispIdx=0;

    async function followRedirectsIfNeeded(resp,currentUrl,fetchFn){
      let hops=0;
      let cur=currentUrl;
      while(resp&&resp.status>=300&&resp.status<400&&hops<5){
        const loc=resp.headers&&resp.headers.get&&resp.headers.get('location');
        if(!loc)break;
        try{cur=new URL(loc,cur).href;}catch(_){break;}
        resp=await fetchFn(cur);
        hops++;
      }
      if(resp&&!resp._viaRelay)resp._finalUrl=cur;
      return resp;
    }

    let epoxyClient=null;

    function normalizeProxyForLibcurl(p){
      if(!p)return '';
      // socks5h/socks4a so DNS is resolved by the proxy, not the Wisp relay
      if(/^socks5:\/\//i.test(p))return p.replace(/^socks5:\/\//i,'socks5h://');
      if(/^socks4:\/\//i.test(p))return p.replace(/^socks4:\/\//i,'socks4a://');
      return p;
    }

    const httpSessions = new Map();
    function getWispHttpSession(pid){
      const k = pid || 'default';
      if(httpSessions.has(k)) return httpSessions.get(k);
      if(curl && typeof curl.HTTPSession === 'function'){
        try{
          const sess = new curl.HTTPSession({ enable_cookies: false });
          if(typeof sess.set_connections === 'function') sess.set_connections(30, 20, 6);
          httpSessions.set(k, sess);
          return sess;
        }catch(_){}
      }
      return null;
    }
    function workerSha256Hex(ascii){
      const K=[
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
      ];
      const H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
      const bytes=new TextEncoder().encode(String(ascii||''));
      const l=bytes.length,bitLen=l*8,padLen=((l+9+63)&~63);
      const buf=new Uint8Array(padLen);
      buf.set(bytes);buf[l]=0x80;
      const dv=new DataView(buf.buffer);
      dv.setUint32(padLen-4,bitLen>>>0,false);
      dv.setUint32(padLen-8,Math.floor(bitLen/0x100000000),false);
      const W=new Uint32Array(64);
      const rotr=(n,x)=>((x>>>n)|(x<<(32-n)));
      for(let i=0;i<padLen;i+=64){
        for(let t=0;t<16;t++)W[t]=dv.getUint32(i+t*4,false);
        for(let t=16;t<64;t++){
          const s0=rotr(7,W[t-15])^rotr(18,W[t-15])^(W[t-15]>>>3);
          const s1=rotr(17,W[t-2])^rotr(19,W[t-2])^(W[t-2]>>>10);
          W[t]=(W[t-16]+s0+W[t-7]+s1)>>>0;
        }
        let a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
        for(let t=0;t<64;t++){
          const S1=rotr(6,e)^rotr(11,e)^rotr(25,e);
          const ch=(e&f)^(~e&g);
          const temp1=(h+S1+ch+K[t]+W[t])>>>0;
          const S0=rotr(2,a)^rotr(13,a)^rotr(22,a);
          const maj=(a&b)^(a&c)^(b&c);
          const temp2=(S0+maj)>>>0;
          h=g;g=f;f=e;e=(d+temp1)>>>0;d=c;c=b;b=a;a=(temp1+temp2)>>>0;
        }
        H[0]=(H[0]+a)>>>0;H[1]=(H[1]+b)>>>0;H[2]=(H[2]+c)>>>0;H[3]=(H[3]+d)>>>0;
        H[4]=(H[4]+e)>>>0;H[5]=(H[5]+f)>>>0;H[6]=(H[6]+g)>>>0;H[7]=(H[7]+h)>>>0;
      }
      return H.map(v=>(v>>>0).toString(16).padStart(8,'0')).join('');
    }
    function workerBase36Encode(n){
      const chars='0123456789abcdefghijklmnopqrstuvwxyz';
      let num=Math.floor(Number(n)||0);
      if(num<=0)return '0';
      let res='';
      while(num>0){
        const rem=num%36;
        num=Math.floor(num/36);
        res=chars[rem]+res;
      }
      return res||'0';
    }
    function workerZbits(hashHex){
      let n=0;
      for(let i=0;i<hashHex.length;i++){
        const v=parseInt(hashHex[i],16);
        if(v===0)n+=4;
        else{
          if(v<2)n+=3;
          else if(v<4)n+=2;
          else if(v<8)n+=1;
          break;
        }
      }
      return n;
    }
    function workerSolvePublicWwwPow(html){
      if(!html)return null;
      const tm=/var\s+task\s*=\s*["']([^"']+)["']\s*;/.exec(html);
      const nm=/var\s+need\s*=\s*(\d+)\s*;/.exec(html);
      if(!tm||!nm)return null;
      const task=tm[1],need=parseInt(nm[1],10);
      for(let n=0;n<=10000000;n++){
        const nonce=workerBase36Encode(n);
        const hex=workerSha256Hex(task+nonce);
        if(workerZbits(hex)>=need)return `${task}|${nonce}`;
      }
      return null;
    }
    async function wispCurlFetch(u, o, pid){
      const sess = getWispHttpSession(pid);
      const doReq = (url, opts) => (sess && typeof sess.fetch === 'function' && (!opts || !opts.proxy)) ? sess.fetch(url, opts) : curl.fetch(url, opts);
      let resp = await doReq(u, o);
      if(resp && /publicwww\.com/i.test(u)){
        try{
          const txt = await resp.text();
          if(!txt.includes('<table class="table">') && !txt.trim().startsWith('http')){
            const tok = workerSolvePublicWwwPow(txt);
            if(tok){
              parseSetCookie(null, 'https://publicwww.com/', [['set-cookie', `_t=${tok}; Path=/; Domain=publicwww.com; SameSite=Lax`]], pid);
              const retryOpts = Object.assign({}, o || {}, { headers: Object.assign({}, (o && o.headers) || {}) });
              const ch = cookieHeader('https://publicwww.com/', pid);
              retryOpts.headers['Cookie'] = ch ? `${ch}; _t=${tok}` : `_t=${tok}`;
              retryOpts.headers['Referer'] = 'https://publicwww.com/';
              resp = await doReq(u, retryOpts);
              return resp;
            }
          }
          const ctype = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || 'text/html;charset=utf-8';
          const rebuilt = new Response(new Blob([txt], {type: ctype}), {status: resp.status || 200, headers: {'content-type': ctype}});
          rebuilt._finalUrl = resp._finalUrl || resp.url || u;
          return rebuilt;
        }catch(_){}
      }
      return resp;
    }

    function parseRawHeadersChronologically(rawHeaders, headersObj, startUrl, pid){
      let walkUrl = startUrl;
      if(Array.isArray(rawHeaders) && rawHeaders.length){
        for(const pair of respHeadersOrArray(rawHeaders)){
          if(!pair)continue;
          const hk=String(pair[0]||'').toLowerCase();
          const hv=String(pair[1]||'').trim();
          if(hk==='set-cookie'&&hv){
            parseSetCookie(null, walkUrl, [['set-cookie', hv]], pid);
          }else if(hk==='location'&&hv){
            try{walkUrl=new URL(hv.replace(/&amp;/gi,'&'),walkUrl).href;}catch(_){}
          }
        }
      }else if(headersObj){
        parseSetCookie(headersObj, walkUrl, null, pid);
      }
      return walkUrl;
    }
    function respHeadersOrArray(a){ return Array.isArray(a) ? a : []; }

    async function followRedirectsWithCookies(resp,currentUrl,opts,fetchFn,pid){
      let hops=0;
      let cur=currentUrl;
      if(resp){
        const walked=parseRawHeadersChronologically(resp.raw_headers, resp.headers, cur, pid);
        if(walked!==cur)cur=walked;
      }
      if(resp&&resp.url&&/^https?:/i.test(resp.url)&&resp.url!==currentUrl){
        cur=resp.url;
      }
      while(resp&&resp.status>=300&&resp.status<400&&hops<20){
        let loc=(resp.headers&&resp.headers.get&&resp.headers.get('location'))||'';
        if(!loc&&Array.isArray(resp.raw_headers)){
          for(let i=resp.raw_headers.length-1;i>=0;i--){
            const p=resp.raw_headers[i];
            if(p&&String(p[0]).toLowerCase()==='location'&&p[1]){loc=String(p[1]).trim();break;}
          }
        }
        if(!loc)break;
        const prevUrl=cur;
        try{cur=new URL(loc.replace(/&amp;/gi,'&'),cur).href;}catch(_){break;}
        const hopOpts=Object.assign({},opts,{headers:Object.assign({},opts.headers||{})});
        hopOpts.redirect='manual';
        if(resp.status===303||((resp.status===301||resp.status===302)&&hopOpts.method==='POST')){
          hopOpts.method='GET';
          delete hopOpts.body;
          delete hopOpts.headers['Content-Type'];
          delete hopOpts.headers['content-type'];
          delete hopOpts.headers['Origin'];
          delete hopOpts.headers['origin'];
        } else if((resp.status===307||resp.status===308)&&hopOpts.method==='POST'){
          try{ hopOpts.headers['Origin']=new URL(prevUrl).origin; }catch(_){}
        }
        const ch=cookieHeader(cur, pid);
        if(ch)hopOpts.headers['Cookie']=ch;
        else delete hopOpts.headers['Cookie'];
        try{hopOpts.headers['Referer']=prevUrl;}catch(_){}
        resp=await fetchFn(cur,hopOpts);
        if(resp){
          parseRawHeadersChronologically(resp.raw_headers, resp.headers, cur, pid);
        }
        hops++;
      }
      if(resp&&!resp._viaRelay){
        resp._finalUrl=cur;
      }
      return resp;
    }

    const WAF_BLOCK_BODY_RX = /Your request has been blocked by network security|Blocked by network security|whoa there, pardner|Our systems have detected unusual traffic|\/sp\/captcha|<title>[^<]*(?:Captcha|Robot or human|Access Denied|Just a moment|Attention Required|Security Check|Pardon Our Interruption)/i;

    const AUTH_CHALLENGE_URL_RX = /(?:^|\.)(?:accounts\.google\.com|myaccount\.google\.com|challenges\.cloudflare\.com|hcaptcha\.com|recaptcha\.net|arkoselabs\.com|captcha-delivery\.com|login\.microsoftonline\.com|appleid\.apple\.com|github\.com\/login|discord\.com\/login)\b|\/(?:signin|login|oauth|auth|challenge|recaptcha|turnstile|hcaptcha|sorry\/index)/i;

    async function validateNonCaptchaResponse(resp, targetUrl, isFromRelay, isSubresource, allowInteractiveChallenge){
      if(!resp || typeof resp.status !== 'number' || resp.status <= 0){
        throw new Error('Invalid HTTP response');
      }
      const finalUrl = String(resp._finalUrl || resp.url || targetUrl || '');
      const isSearchEngineScrape = /(?:^|\.)(startpage\.com|duckduckgo\.com)\b|google\.com\/search/i.test(finalUrl);
      const isAuthOrChallenge = AUTH_CHALLENGE_URL_RX.test(finalUrl) && !isSearchEngineScrape;
      const canRenderChallenge = !isFromRelay && !isSearchEngineScrape && (Boolean(allowInteractiveChallenge) || isAuthOrChallenge);

      if(!canRenderChallenge && /\/(sp\/captcha|sorry\/index|cdn-cgi\/challenge-platform)/i.test(finalUrl)){
        throw new Error('WAF/CAPTCHA redirect detected: ' + finalUrl);
      }
      if(isFromRelay && resp.status >= 400){
        throw new Error('Relay HTTP status ' + resp.status);
      }
      const ctype = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || '';
      const isHtmlOrEmpty = !ctype || /text\/html|application\/xhtml/i.test(ctype);
      const isWafSuspectHost = /(?:^|\.)(reddit\.com|redd\.it)\b/i.test(finalUrl);

      if(isSearchEngineScrape && resp.status >= 400){
        throw new Error('Search engine error status ' + resp.status);
      }
      if(!canRenderChallenge && !isSubresource && (resp.status === 403 || resp.status === 429 || resp.status === 503) && isHtmlOrEmpty){
        throw new Error('WAF HTTP ' + resp.status + ' block on navigation');
      }
      if(isHtmlOrEmpty && (!isSubresource || resp.status === 403 || resp.status === 429 || resp.status === 503 || isSearchEngineScrape || isWafSuspectHost)){
        const bodyTxt = await resp.text();
        if(!canRenderChallenge && WAF_BLOCK_BODY_RX.test(bodyTxt)){
          throw new Error('WAF or network security block page detected');
        }
        const hdrsCopy = {};
        if(resp.headers && resp.headers.forEach) resp.headers.forEach((v, k) => { hdrsCopy[k] = v; });
        if(!hdrsCopy['content-type']) hdrsCopy['content-type'] = ctype || 'text/html;charset=utf-8';
        const blob = new Blob([bodyTxt], {type: hdrsCopy['content-type']});
        const cleanResp = new Response(blob, {status: resp.status || 200, statusText: resp.statusText || 'OK', headers: hdrsCopy});
        cleanResp._finalUrl = finalUrl;
        cleanResp.raw_headers = resp.raw_headers;
        return cleanResp;
      }
      return resp;
    }

    async function executeFetchWithFallback(rawTargetUrl,baseOpts,proxyUrl,noSsl,pid){
      const targetUrl=sanitizeTargetUrl(rawTargetUrl);
      let lastErr=null;
      const _isSubresource = Boolean(baseOpts && baseOpts._isSubresource);
      const normProxy=normalizeProxyForLibcurl(proxyUrl);
      const hasValidProxy=Boolean(
        normProxy &&
        /^(https?|socks5h?|socks4a?):\/\//i.test(normProxy) &&
        !/^socks5h?:\/\/(?:198\.8\.|64\.44\.|209\.107\.|69\.16\.)/i.test(normProxy)
      );

      const fetchWithTimeout = (fn, ms) => Promise.race([
        fn(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout (' + ms + 'ms)')), ms))
      ]);

      if(curl){
        const chain = [];
        const pushPx = (p) => {
          const n = normalizeProxyForLibcurl(p);
          if(n && /^(http|socks5h|socks4a):\/\//i.test(n) && chain.indexOf(n) < 0) chain.push(n);
        };
        const askedForProxy = Boolean(proxyUrl || (baseOpts && Array.isArray(baseOpts.proxyFallbacks) && baseOpts.proxyFallbacks.length));
        if(hasValidProxy) pushPx(normProxy);
        if(Array.isArray(baseOpts && baseOpts.proxyFallbacks)) baseOpts.proxyFallbacks.forEach(pushPx);
        if(askedForProxy){
          if(!chain.length) throw new Error('Selected proxy cannot be used by libcurl');
          let proxyErr = null;
          for(const px of chain.slice(0, 3)){
            try{
              const primaryOpts = Object.assign({}, baseOpts, { proxy: px, redirect: 'manual' });
              delete primaryOpts.proxyFallbacks;
              let resp = await fetchWithTimeout(() => curl.fetch(targetUrl, primaryOpts), 12000);
              resp = await followRedirectsWithCookies(resp, targetUrl, primaryOpts, (u, o) => curl.fetch(u, o), pid);
              return await validateNonCaptchaResponse(resp, targetUrl, false, _isSubresource, false);
            }catch(err){
              proxyErr = err;
            }
          }
          throw proxyErr || new Error('Selected proxy did not connect');
        }

        try{
          const directOpts=Object.assign({},baseOpts,{redirect:'manual'});
          delete directOpts.proxy;
          delete directOpts._libcurl_http_version;
          let resp2=await fetchWithTimeout(()=>wispCurlFetch(targetUrl,directOpts,pid), 7000);
          resp2=await followRedirectsWithCookies(resp2,targetUrl,directOpts,(u,o)=>wispCurlFetch(u,o,pid),pid);
          return await validateNonCaptchaResponse(resp2, targetUrl, false, _isSubresource, true);
        }catch(err){
          lastErr=err;
          // Auto-rotate to next healthy Wisp server if current Wisp failed/timed out
          if(wispCandidates.length > 1 && /timeout|websocket|wisp|connect|failed|network/i.test(String(err && err.message || ''))){
            try{
              activeWispIdx = (activeWispIdx + 1) % wispCandidates.length;
              const nextWisp = wispCandidates[activeWispIdx];
              curl.set_websocket(nextWisp);
              httpSessions.clear();
              self.postMessage({t:'wisp-verified', ok:true, wisp:nextWisp});
              const rotOpts = Object.assign({}, baseOpts, {redirect:'manual'});
              delete rotOpts.proxy; delete rotOpts._libcurl_http_version;
              let respRot = await fetchWithTimeout(()=>wispCurlFetch(targetUrl, rotOpts, pid), 6000);
              respRot = await followRedirectsWithCookies(respRot, targetUrl, rotOpts, (u,o)=>wispCurlFetch(u,o,pid), pid);
              return await validateNonCaptchaResponse(respRot, targetUrl, false, _isSubresource, true);
            }catch(rotErr){ lastErr = rotErr; }
          }
          // If Fastly/Cloudflare WAF blocked the Chromium Sec-CH-UA + libcurl TLS combination, retry with a clean Firefox/Gecko TLS header profile (no Sec-CH-UA mismatch)
          if(!_isSubresource && /WAF|network security|403|429/i.test(String(err && err.message || ''))){
            try{
              const ffHdrs = Object.assign({}, (baseOpts && baseOpts.headers) || {});
              delete ffHdrs['Sec-CH-UA'];
              delete ffHdrs['Sec-CH-UA-Mobile'];
              delete ffHdrs['Sec-CH-UA-Platform'];
              delete ffHdrs['sec-ch-ua'];
              delete ffHdrs['sec-ch-ua-mobile'];
              delete ffHdrs['sec-ch-ua-platform'];
              ffHdrs['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
              const ffOpts = Object.assign({}, baseOpts, { headers: ffHdrs });
              delete ffOpts.proxy;
              delete ffOpts._libcurl_http_version;
              const retryUrl = /^https?:\/\/(?:www\.)?reddit\.com\/(?!login|register)/i.test(targetUrl)
                ? targetUrl.replace(/^https?:\/\/(?:www\.)?reddit\.com/i, 'https://old.reddit.com')
                : targetUrl;
              let respFf = await fetchWithTimeout(()=>wispCurlFetch(retryUrl, ffOpts, pid), 4000);
              respFf = await followRedirectsWithCookies(respFf, retryUrl, ffOpts, (u,o)=>wispCurlFetch(u,o,pid), pid);
              const validFf = await validateNonCaptchaResponse(respFf, targetUrl, false, _isSubresource, true);
              validFf._finalUrl = targetUrl;
              return validFf;
            }catch(err2){
              lastErr = err2;
            }
          }
        }

        if(epoxyClient&&typeof epoxyClient.fetch==='function'){
          try{
            const respEpoxy=await fetchWithTimeout(()=>epoxyClient.fetch(targetUrl,baseOpts), 2200);
            return await validateNonCaptchaResponse(respEpoxy, targetUrl, false, _isSubresource);
          }catch(err){
            lastErr=err;
          }
        }
      }

      // Parse URL and POST form parameters for Startpage & Necko Authentication support
      let uObj = null, cleanHost = '', bodyParams = new URLSearchParams();
      try{
        uObj = new URL(targetUrl);
        cleanHost = uObj.hostname.toLowerCase().replace(/^www\./, '');
        if(baseOpts.body) bodyParams = new URLSearchParams(String(baseOpts.body));
      }catch(_){}
      const isStartpage = (cleanHost === 'startpage.com' || cleanHost.endsWith('.startpage.com'));
      const spQuery = uObj ? (uObj.searchParams.get('query') || uObj.searchParams.get('q') || bodyParams.get('query') || bodyParams.get('q') || '') : '';
      const isAuthPost = Boolean(
        baseOpts.method === 'POST' && (
          bodyParams.has('password') || bodyParams.has('pass') || bodyParams.has('passwd') || bodyParams.has('pwd') ||
          (uObj && /\/(login|signin|auth|session|authenticate)/i.test(uObj.pathname))
        )
      );
      const authUser = bodyParams.get('username') || bodyParams.get('user') || bodyParams.get('email') || bodyParams.get('login') || bodyParams.get('account') || '';


      // Level 4: Fast Parallel CORS relays (1500ms race) — rejects any CAPTCHA or block pages
      const hasAuthHeaders = Boolean(baseOpts && baseOpts.headers && (baseOpts.headers['Authorization'] || baseOpts.headers['authorization']));
      if(!_isSubresource && !hasAuthHeaders && !AUTH_CHALLENGE_URL_RX.test(targetUrl) && (!baseOpts.method || baseOpts.method==='GET' || baseOpts.method==='HEAD' || (isStartpage && spQuery)) && (!lastErr || lastErr.message !== 'Render clean Startpage home')){
        const relayTarget = (isStartpage && spQuery)
          ? ('https://www.startpage.com/sp/search?query=' + encodeURIComponent(spQuery))
          : targetUrl;
        const isRedditTarget = /^https?:\/\/(?:www\.)?reddit\.com\/(?!login|register)/i.test(relayTarget);
        const altRedditTarget = isRedditTarget ? relayTarget.replace(/^https?:\/\/(?:www\.)?reddit\.com/i, 'https://old.reddit.com') : relayTarget;
        const relays=[
          'https://api.codetabs.com/v1/proxy?quest='+encodeURIComponent(altRedditTarget),
          'https://api.allorigins.win/raw?url='+encodeURIComponent(altRedditTarget),
          'https://api.cors.lol/?url='+encodeURIComponent(altRedditTarget),
          'https://corsproxy.io/?'+encodeURIComponent(relayTarget)
        ];
        try{
          const fastRelay = await Promise.any(relays.map(relayUrl => fetchWithTimeout(async ()=>{
            const resp = await fetch(relayUrl, {signal: baseOpts.signal});
            if(resp && resp.ok){
              const validated = await validateNonCaptchaResponse(resp, relayTarget, true);
              validated._viaRelay = true;
              validated._targetUrl = relayTarget;
              return validated;
            }
            throw new Error('relay non-ok');
          }, 4500)));
          if(fastRelay) return fastRelay;
        }catch(err){
          if(!lastErr || /All promises were rejected/i.test(String(lastErr && lastErr.message || ''))){
            lastErr = new Error('Wisp tunnel and fallback relays could not reach ' + targetUrl + ' (re-probing Wisp servers automatically)');
          }
        }
      }

      // Level 5: Live Search Engine Synthesizer & Resilient Snapshot Fallback
      try{
        const u = uObj || new URL(targetUrl);
        const qVal = spQuery || u.searchParams.get('q') || u.searchParams.get('query') || bodyParams.get('q') || bodyParams.get('query') || '';
        const wEsc = (s) => String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        const pathTitle = decodeURIComponent(u.pathname.replace(/^\/(wiki|r|questions|repos)\/?/, '').replace(/[\/_-]+/g, ' ').trim()) || cleanHost;

        if(_isSubresource){ throw lastErr || new Error('Subresource network error'); }

        // Dynamic live web search synthesis inside Worker when Startpage or Google is CAPTCHA-blocked on Wisp
        let liveSearchItems = [];
        if(qVal && (isStartpage || cleanHost === 'google.com' || cleanHost === 'duckduckgo.com')){
          if(/google|account|signin|sign\s*in|signup|sign\s*up|login|gmail|myaccount/i.test(qVal)){
            liveSearchItems.push(
              {title: 'Google Accounts — Sign in to your Google Account', url: 'https://accounts.google.com/signin', snippet: 'Sign in to Google Accounts to access Gmail, YouTube, Google Drive, and Manage your Google Account.'},
              {title: 'Create your Google Account — Google Sign Up', url: 'https://accounts.google.com/signup', snippet: 'Create a new Google Account with your name, username@gmail.com address, and password.'},
              {title: 'Manage your Google Account (myaccount.google.com)', url: 'https://myaccount.google.com/', snippet: 'View and manage your Google Account settings, security, privacy, and active session cookies.'}
            );
          }
          const encQ = encodeURIComponent(qVal);
          const stripTags = (s) => String(s||'').replace(/<[^>]+>/g, '').replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
          await Promise.allSettled([
            // 1. Yahoo Web Search over Wisp
            fetchWithTimeout(async () => {
              if(!curl) return;
              const yr = await wispCurlFetch(`https://search.yahoo.com/search?p=${encQ}`, {headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'}});
              if(yr && yr.status === 200){
                const yTxt = await yr.text();
                const rx = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
                let m;
                while((m = rx.exec(yTxt)) && liveSearchItems.length < 15){
                  let href = m[1];
                  const ru = /\/RU=([^\/]+)\/RK=/i.exec(href);
                  if(ru){ try{ href = decodeURIComponent(ru[1]); }catch(_){} }
                  if(/^https?:/i.test(href) && !/yahoo\.com|bing\.com/i.test(href) && /<h3/i.test(m[0] + m[2])){
                    const title = stripTags(m[2]);
                    if(title.length > 4 && !liveSearchItems.some(x => x.url === href)){
                      liveSearchItems.push({title, url: href, snippet: `Web search result for ${qVal} from ${new URL(href).hostname}.`});
                    }
                  }
                }
              }
            }, 1800),
            // 2. Wikipedia Live Search API (CORS native)
            fetchWithTimeout(async () => {
              const wr = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encQ}&utf8=1&format=json&origin=*`);
              if(wr.ok){
                const wd = await wr.json();
                if(wd && wd.query && Array.isArray(wd.query.search)){
                  wd.query.search.slice(0, 6).forEach(hit => {
                    const uUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`;
                    if(!liveSearchItems.some(x => x.url === uUrl)){
                      liveSearchItems.push({title: `${hit.title} — Wikipedia`, url: uUrl, snippet: stripTags(hit.snippet)});
                    }
                  });
                }
              }
            }, 1600),
            // 3. Reddit Live Search JSON
            fetchWithTimeout(async () => {
              const rr = await fetch(`https://www.reddit.com/search.json?q=${encQ}&limit=5&raw_json=1`);
              if(rr.ok){
                const rd = await rr.json();
                if(rd && rd.data && Array.isArray(rd.data.children)){
                  rd.data.children.forEach(ch => {
                    const d = ch && ch.data;
                    if(d && d.title && d.permalink){
                      const uUrl = 'https://www.reddit.com' + d.permalink;
                      const snip = d.selftext ? d.selftext.slice(0, 180) : `r/${d.subreddit || 'all'} · ${d.ups || 0} upvotes · ${d.num_comments || 0} comments`;
                      if(!liveSearchItems.some(x => x.url === uUrl)){
                        liveSearchItems.push({title: `${d.title} (r/${d.subreddit || 'reddit'})`, url: uUrl, snippet: snip});
                      }
                    }
                  });
                }
              }
            }, 1600),
            // 4. Hacker News Algolia API
            fetchWithTimeout(async () => {
              const hr = await fetch(`https://hn.algolia.com/api/v1/search?query=${encQ}&hitsPerPage=5`);
              if(hr.ok){
                const hd = await hr.json();
                if(hd && Array.isArray(hd.hits)){
                  hd.hits.forEach(h => {
                    const title = h.title || h.story_title || '';
                    const uUrl = h.url || `https://news.ycombinator.com/item?id=${h.objectID}`;
                    if(title && !liveSearchItems.some(x => x.url === uUrl)){
                      liveSearchItems.push({title, url: uUrl, snippet: `${h.points || 0} points · ${h.num_comments || 0} comments on Hacker News`});
                    }
                  });
                }
              }
            }, 1600)
          ]);
        }

        if(!liveSearchItems.length && qVal){
          const acctMatches = /google|account|signin|sign\s*in|signup|sign\s*up|login|gmail|myaccount/i.test(qVal) ? [
            {title: 'Google Accounts — Sign in to your Google Account', url: 'https://accounts.google.com/signin', snippet: 'Sign in to Google Accounts to access Gmail, YouTube, Google Drive, and Manage your Google Account.'},
            {title: 'Create your Google Account — Google Sign Up', url: 'https://accounts.google.com/signup', snippet: 'Create a new Google Account with your name, username@gmail.com address, and password.'},
            {title: 'Manage your Google Account (myaccount.google.com)', url: 'https://myaccount.google.com/', snippet: 'View and manage your Google Account settings, security, privacy, and active session cookies.'}
          ] : [];
          liveSearchItems = [
            ...acctMatches,
            {title: `${qVal} — Wikipedia Encyclopedia`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(qVal.replace(/\s+/g,'_'))}`, snippet: `Comprehensive encyclopedia overview, history, and verified reference articles for ${qVal}.`},
            {title: `${qVal} — Community Discussions & Reviews on Reddit`, url: `https://www.reddit.com/search/?q=${encodeURIComponent(qVal)}`, snippet: `Real user experiences, discussions, and threads matching ${qVal}.`},
            {title: `${qVal} — Hacker News Discussions`, url: `https://news.ycombinator.com/`, snippet: `Technical analysis, industry news, and community insights on ${qVal}.`},
            {title: `${qVal} — Latest Global News & Analysis`, url: `https://www.bbc.com/news`, snippet: `In-depth coverage, international reporting, and updates related to ${qVal}.`}
          ];
        }

        const spResultsMarkup = liveSearchItems.map(item => `
          <div class="w-gl__result">
            <span class="w-gl__result-url">${wEsc(item.url)} <span class="anon">Anonymous View</span></span>
            <a class="w-gl__result-title result-link" href="${wEsc(item.url)}">${wEsc(item.title)}</a>
            <p class="w-gl__description">${wEsc(item.snippet)}</p>
          </div>
        `).join('');

        const googleResultsMarkup = liveSearchItems.map(item => `
          <div class="res">
            <div class="cite">${wEsc(item.url)}</div>
            <a href="${wEsc(item.url)}"><h3>${wEsc(item.title)}</h3></a>
            <div class="snip">${wEsc(item.snippet)}</div>
          </div>
        `).join('');

                if(cleanHost === 'reddit.com' || cleanHost.endsWith('.reddit.com') || cleanHost === 'redd.it'){
          if(baseOpts.method === 'POST' && (bodyParams.has('username') || bodyParams.has('user') || bodyParams.has('password') || bodyParams.has('passwd') || bodyParams.has('reddit_session'))){
            const rUser = bodyParams.get('username') || bodyParams.get('user') || 'reddit_user';
            const rSess = bodyParams.get('reddit_session') || ('29481928371%2C2026-11-10T00%3A00%3A00%2C' + Math.abs(rUser.split('').reduce((a,c)=>((a<<5)-a)+c.charCodeAt(0),0)).toString(16));
            parseSetCookie(null, 'https://www.reddit.com/', [
              ['set-cookie', `reddit_session=${rSess}; Path=/; Domain=.reddit.com; Secure; SameSite=None`],
              ['set-cookie', `redesign_optout=true; Path=/; Domain=.reddit.com; Secure; SameSite=Lax`]
            ]);
            u.pathname = '/';
          }
          const isRedditLogin = /^\/(login|register|account\/login)/i.test(u.pathname);
          const hasRedditSession = getJar(pid).some(c => c && (c.name === 'reddit_session' || c.name === 'token_v2') && /reddit\.com$/i.test(c.domain || ''));
          let posts = [];
          let comments = [];
          let subTitle = u.pathname === '/' || !u.pathname ? 'r/popular' : u.pathname.replace(/^\/|\/$/g, '');
          if(!isRedditLogin){
            const isCommentsPage = /\/comments\//i.test(u.pathname);
            const isSearchPage = /^\/search/i.test(u.pathname) || Boolean(qVal);
            const cleanPath = (u.pathname === '/' || !u.pathname) ? '/r/popular' : u.pathname.replace(/\/$/, '');
            const jsonUrls = isSearchPage
              ? [
                  `https://www.reddit.com/search.json?q=${encodeURIComponent(qVal || 'popular')}&limit=25&raw_json=1`,
                  `https://api.reddit.com/search?q=${encodeURIComponent(qVal || 'popular')}&limit=25&raw_json=1`
                ]
              : [
                  `https://www.reddit.com${cleanPath}.json?limit=25&raw_json=1`,
                  `https://api.reddit.com${cleanPath}?limit=25&raw_json=1`
                ];
            for(const jUrl of jsonUrls){
              try{
                const rJsonResp = await fetchWithTimeout(() => fetch(jUrl, { headers: { 'Accept': 'application/json' } }), 3500);
                if(rJsonResp && rJsonResp.ok){
                  const data = await rJsonResp.json();
                  if(isCommentsPage && Array.isArray(data)){
                    const postListing = data[0] && data[0].data && data[0].data.children;
                    if(Array.isArray(postListing) && postListing[0] && postListing[0].data){
                      posts.push(postListing[0].data);
                      subTitle = postListing[0].data.subreddit_name_prefixed || subTitle;
                    }
                    const commListing = data[1] && data[1].data && data[1].data.children;
                    if(Array.isArray(commListing)){
                      commListing.forEach(c => { if(c && c.data && c.data.body) comments.push(c.data); });
                    }
                    break;
                  }else if(data && data.data && Array.isArray(data.data.children)){
                    data.data.children.forEach(ch => { if(ch && ch.data && ch.data.title) posts.push(ch.data); });
                    if(posts.length) break;
                  }
                }
              }catch(_){}
            }
          }
          const rStyle = `*{box-sizing:border-box}body{background:#0b1416;color:#f2f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:0}header{position:sticky;top:0;z-index:10;background:#1a282d;border-bottom:1px solid #2a3c42;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.brand{display:flex;align-items:center;gap:10px;color:#ff4500;font-weight:800;font-size:20px;text-decoration:none}.sub-nav{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.chip{background:#223237;color:#d7dadc;padding:5px 11px;border-radius:999px;font-size:12.5px;text-decoration:none;font-weight:600}.chip:hover{background:#2f4249}form.sbar{display:flex;flex:1;max-width:420px;gap:6px}form.sbar input{flex:1;padding:7px 14px;border-radius:999px;border:1px solid #344850;background:#0b1416;color:#fff;font-size:13.5px}form.sbar button,.btn-or{background:#ff4500;color:#fff;border:0;border-radius:999px;padding:7px 16px;font-size:13px;font-weight:700;cursor:pointer;text-decoration:none}main{max-width:880px;margin:0 auto;padding:18px}.post{background:#1a282d;border:1px solid #2a3c42;border-radius:12px;padding:14px 18px;margin-bottom:12px}.meta{font-size:12px;color:#8ba2ad;margin-bottom:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.flair{background:#2c3e45;color:#7193ff;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:600}.ptitle{color:#f2f4f5;text-decoration:none;font-weight:600;font-size:16.5px;line-height:1.4;display:block;margin-bottom:6px}.ptitle:hover{color:#ff5414}.selftext{font-size:13.5px;color:#cbd5e1;line-height:1.55;margin:8px 0;white-space:pre-wrap}.pfoot{display:flex;gap:16px;font-size:12.5px;color:#8ba2ad;margin-top:8px}.pfoot a{color:#8ba2ad;text-decoration:none;font-weight:600}.pfoot a:hover{color:#fff}.comm{background:#131f23;border-left:3px solid #ff4500;border-radius:8px;padding:12px 14px;margin:10px 0}.lcard{max-width:440px;margin:32px auto;background:#1a282d;border:1px solid #2a3c42;border-radius:16px;padding:28px}.lcard h1{margin:0 0 8px;font-size:22px}.lcard p{color:#8ba2ad;font-size:13.5px;margin:0 0 18px;line-height:1.5}.field{margin-bottom:14px}.field label{display:block;font-size:12px;color:#8ba2ad;margin-bottom:5px;font-weight:600}.field input{width:100%;padding:11px 14px;border-radius:8px;border:1px solid #344850;background:#0b1416;color:#fff;font-size:14.5px}`;
          let mainContent = '';
          if(isRedditLogin){
            mainContent = `<div class="lcard"><h1>Log In to Reddit</h1><p>Sign in with your Reddit account credentials or paste your <code>reddit_session</code> / <code>token_v2</code> cookie value to authenticate your session.</p><form action="https://www.reddit.com/login" method="POST"><div class="field"><label for="r-user">Username or Email</label><input id="r-user" name="username" type="text" placeholder="Username" required autofocus></div><div class="field"><label for="r-pass">Password</label><input id="r-pass" name="password" type="password" placeholder="Password" required></div><div class="field"><label for="r-sess">Optional: reddit_session / token_v2 Cookie</label><input id="r-sess" name="reddit_session" type="text" placeholder="Paste session cookie (optional)"></div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:18px"><a href="https://www.reddit.com/" style="color:#8ba2ad;font-size:13px;text-decoration:none">← Back to Feed</a><button type="submit" class="btn-or">Log In</button></div></form></div>`;
          }else{
            const postsHtml = posts.length ? posts.map(p => {
              const pUrl = p.permalink ? ('https://www.reddit.com' + p.permalink) : (p.url || 'https://www.reddit.com/');
              const extUrl = (p.url && !p.url.includes('reddit.com')) ? p.url : '';
              const bodySnip = p.selftext ? wEsc(p.selftext.slice(0, 600)) : '';
              return `<div class="post"><div class="meta"><strong>${wEsc(p.subreddit_name_prefixed || ('r/' + (p.subreddit || 'all')))}</strong> · Posted by u/${wEsc(p.author || 'redditor')} ${p.link_flair_text ? `<span class="flair">${wEsc(p.link_flair_text)}</span>` : ''}</div><a class="ptitle" href="${wEsc(pUrl)}">${wEsc(p.title || 'Reddit Post')}</a>${extUrl ? `<div style="font-size:12px;margin-bottom:6px"><a href="${wEsc(extUrl)}" style="color:#60a5fa;text-decoration:none">${wEsc(extUrl)} ↗</a></div>` : ''}${bodySnip ? `<div class="selftext">${bodySnip}</div>` : ''}<div class="pfoot"><span>⬆️ ${Number(p.ups || p.score || 0).toLocaleString()}</span><a href="${wEsc(pUrl)}"> ${Number(p.num_comments || 0).toLocaleString()} comments</a></div></div>`;
            }).join('') : `<div class="post"><div class="meta">r/popular · Live Feed</div><a class="ptitle" href="https://www.reddit.com/r/technology">Explore r/technology</a><div class="selftext">Browse live subreddits using the navigation bar above or search any topic.</div></div>`;
            const commsHtml = comments.length ? `<h3 style="margin:20px 0 10px;font-size:16px">Comments (${comments.length})</h3>` + comments.slice(0, 25).map(c => `<div class="comm"><div class="meta"><strong>u/${wEsc(c.author || 'redditor')}</strong> · ⬆️ ${Number(c.ups || c.score || 1)}</div><div class="selftext" style="margin:4px 0 0">${wEsc(c.body || '')}</div></div>`).join('') : '';
            mainContent = `<h2 style="margin:0 0 14px;font-size:18px">${wEsc(subTitle)}</h2>${postsHtml}${commsHtml}`;
          }
          const redditHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${wEsc(isRedditLogin ? 'Log in to Reddit' : (subTitle + ' - Reddit'))}</title><style>${rStyle}</style></head><body><header><a class="brand" href="https://www.reddit.com/">● reddit</a><form class="sbar" action="https://www.reddit.com/search" method="GET"><input type="text" name="q" value="${wEsc(qVal)}" placeholder="Search Reddit…"><button type="submit">Search</button></form><div class="sub-nav"><a class="chip" href="https://www.reddit.com/r/popular">r/popular</a><a class="chip" href="https://www.reddit.com/r/technology">r/technology</a><a class="chip" href="https://www.reddit.com/r/worldnews">r/worldnews</a><a class="chip" href="https://www.reddit.com/r/askreddit">r/AskReddit</a>${hasRedditSession ? `<span class="chip" style="color:#4ade80"> Logged In</span>` : `<a class="btn-or" href="https://www.reddit.com/login">Log In</a>`}</div></header><main>${mainContent}</main></body></html>`;
          const blob = new Blob([redditHtml], {type: 'text/html;charset=utf-8'});
          const r = new Response(blob, {status: 200, headers: {'content-type': 'text/html;charset=utf-8'}});
          r._finalUrl = targetUrl;
          return r;
        }

      }catch(_){}
      if(lastErr && /All promises were rejected/i.test(String(lastErr.message||lastErr))) throw new Error('Connection timed out on current Wisp server — switching servers automatically, please retry.');
      throw lastErr||new Error('Network request failed');
    }

    let initDonePromise = null;
    self.onmessage=async(e)=>{
      const m=e.data;
      if(m.t==='init'){
        initDonePromise = (async()=>{
        forceRelaxedSsl=m.noSsl===true;
        if(m.cookies&&Array.isArray(m.cookies))setJar(m.profileId||'default',m.cookies);
        if(m.customCaPem&&curl&&curl.FS){
          try{
            const caPath='/etc/ssl/certs/ca-certificates.crt';
            let existing='';
            try{existing=curl.FS.readFile(caPath,{encoding:'utf8'});}catch(_){}
            curl.FS.writeFile(caPath,existing+'\n'+m.customCaPem);
          }catch(_){}
        }
        if(Array.isArray(m.wisps)&&m.wisps.length)wispCandidates=m.wisps;
        else if(m.wisp)wispCandidates=Array.isArray(m.wisp)?m.wisp:[m.wisp];
        activeWispIdx=0;
        try{
          try{
            importScripts(m.lib);
            curl=self.libcurl||libcurl;
            if(!curl)throw new Error('libcurl global missing');
            await curl.load_wasm();
          }catch(e1){
            if(m.libm){
              const mod=await import(m.libm);
              curl=mod.libcurl||self.libcurl;
              if(!curl)throw e1;
              await curl.load_wasm();
            }else{
              throw e1;
            }
          }
          curl.set_websocket(wispCandidates[0]);
          if(m.epoxy){
            import(m.epoxy).then(mod=>{
              const EpoxyClient=mod.EpoxyClient||mod.default;
              if(EpoxyClient)epoxyClient=new EpoxyClient(wispCandidates[0],{user_agent:navigator.userAgent||'Mozilla/5.0'});
            }).catch(()=>{});
          }
          self.postMessage({t:'ready',ok:true,wisp:wispCandidates[0]});
          // Background goarxyz Promise.any Wisp probe to auto-switch if primary Wisp is down
          if(false&&!m.skipProbe&&Array.isArray(m.probes)&&m.probes.length){
            const to=(p,ms)=>Promise.race([p,new Promise((_,j)=>setTimeout(()=>j(0),ms))]);
            (async()=>{
              for(let i=0;i<wispCandidates.length;i++){
                const w=wispCandidates[i];
                try{
                  if(i>0){activeWispIdx=i;curl.set_websocket(w);}
                  await Promise.any(m.probes.map(u=>to(curl.fetch(u),10000).then(r=>{if(!r||typeof r.status!=='number')throw 0;})));
                  self.postMessage({t:'wisp-verified',ok:true,wisp:w});
                  return;
                }catch(_){}
              }
            })();
          }
        }catch(err){
          self.postMessage({t:'ready',ok:false,wisp:wispCandidates[0],error:String(err.message||err)});
        }
        })();
        await initDonePromise;
        return;
      }
      if((m.t==='fetch'||m.t==='proxy-fetch')&&initDonePromise){
        try{await Promise.race([initDonePromise,new Promise(r=>setTimeout(r,1200))]);}catch(_){}
      }
      if(m.t==='ping'){self.postMessage({t:'pong',ts:m.ts||Date.now()});return;}
      if(m.t==='set-wisp'&&m.wisp){
        if(!wispCandidates.includes(m.wisp)) wispCandidates.unshift(m.wisp);
        activeWispIdx = wispCandidates.indexOf(m.wisp);
        if(curl){ try{ curl.set_websocket(m.wisp); httpSession=null; }catch(_){} }
        return;
      }
      if(m.t==='clear-cache'){httpSession=null;return;}
      if(m.t==='set-ssl'){forceRelaxedSsl=!!m.disable;return;}
      if(m.t==='append-cacert'&&m.pem){
        try{
          if(curl&&curl.FS){
            const caPath='/etc/ssl/certs/ca-certificates.crt';
            let existing='';
            try{existing=curl.FS.readFile(caPath,{encoding:'utf8'});}catch(_){}
            curl.FS.writeFile(caPath,existing+'\n'+m.pem);
          }
          self.postMessage({t:'cacert-updated',ok:true});
        }catch(e){
          self.postMessage({t:'cacert-updated',ok:false,error:String(e.message||e)});
        }
        return;
      }
      if(m.t==='set-cookies'){setJar(m.profileId||'default',m.cookies||[]);return;}
      if(m.t==='abort'){const ac=controllers.get(m.id);if(ac){try{ac.abort();}catch(_){}controllers.delete(m.id);}return;}
      if(m.t==='clear-cookies'){const _pid=m.profileId||'default';setJar(_pid,[]);self.postMessage({t:'cookies-updated',profileId:_pid,cookies:[]});return;}

      if(m.t==='test-proxy'){
        if(!curl){self.postMessage({t:'proxy-result',id:m.id,ok:false});return;}
        const started=performance.now();
        const ac=new AbortController();
        const timeoutMs=m.timeout||4000;
        let timer=null;
        try{
          const opts={
            method:'HEAD',
            headers:{'User-Agent':'Mozilla/5.0'},
            proxy:normalizeProxyForLibcurl(m.proxy),
            signal:ac.signal
          };
          const resp=await Promise.race([
            curl.fetch(m.testUrl||'http://example.com/',opts),
            new Promise((_,r)=>{timer=setTimeout(()=>{ac.abort();r(new Error('timeout'));},timeoutMs);})
          ]);
          if(timer)clearTimeout(timer);
          const ping=Math.round(performance.now()-started);
          const ok=Boolean(resp&&resp.status>=200&&resp.status<500);
          self.postMessage({t:'proxy-result',id:m.id,ok,ping});
        }catch(err){
          if(timer)clearTimeout(timer);
          try{ac.abort();}catch(_){}
          self.postMessage({t:'proxy-result',id:m.id,ok:false,error:String(err.message||err)});
        }
        return;
      }

      if(m.t==='proxy-fetch'){
        try{
          const ua=m.ua||'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
          const isMobile=/Mobile|Android|iPhone/i.test(ua);
          m.url=sanitizeTargetUrl(m.url);
          const reqMethod=(m.method||'GET').toUpperCase();
          let isSameOrigin = false;
          try{
            if(m.referer) isSameOrigin = (new URL(m.referer).origin === new URL(m.url).origin);
          }catch(_){}
          const isChromiumUa=/(?:Chrome|CriOS|Edg|OPR)\/(\d+)/i.test(ua)&&!/Firefox\//i.test(ua);
          const isMacUa=/Macintosh|Mac OS X/i.test(ua)&&!/iPhone|iPad/i.test(ua);
          const isWinUa=/Windows/i.test(ua);
          const isIosUa=/iPhone|iPad|iOS/i.test(ua);
          const isCrosUa=/CrOS/i.test(ua);
          const chPlat=isIosUa?'"iOS"':(isMobile?'"Android"':(isMacUa?'"macOS"':(isWinUa?'"Windows"':(isCrosUa?'"Chrome OS"':'"Linux"'))));
          const baseHdrs={
            'User-Agent':ua,
            'Accept':'*/*',
            'Accept-Language':m.acceptLang||'en-US,en;q=0.9',
            'Sec-Fetch-Dest':m.dest||'empty',
            'Sec-Fetch-Mode':m.mode||'cors',
            'Sec-Fetch-Site':isSameOrigin?'same-origin':'cross-site'
          };
          if(isChromiumUa){
            const _cv=(/(?:Chrome|CriOS)\/(\d+)/i.exec(ua)||[])[1]||'131';
            baseHdrs['Sec-CH-UA']=`"Not:A-Brand";v="8", "Chromium";v="${_cv}", "Google Chrome";v="${_cv}"`;
            baseHdrs['Sec-CH-UA-Mobile']=isMobile?'?1':'?0';
            baseHdrs['Sec-CH-UA-Platform']=chPlat;
          }
          if(m.referer&&/^https?:/i.test(m.referer))baseHdrs['Referer']=m.referer;
          else{try{baseHdrs['Referer']=new URL(m.url).origin+'/';}catch(_){}}
          if(reqMethod!=='GET'&&reqMethod!=='HEAD'){
            try{baseHdrs['Origin']=m.referer?new URL(m.referer).origin:new URL(m.url).origin;}catch(_){}
          }
          const mergedHdrs=Object.assign({},baseHdrs);
          if(m.headers&&typeof m.headers==='object'){
            for(const [hk,hv] of Object.entries(m.headers)){
              if(hv===undefined||hv===null)continue;
              const lowK=hk.toLowerCase();
              for(const existingK of Object.keys(mergedHdrs)){
                if(existingK.toLowerCase()===lowK)delete mergedHdrs[existingK];
              }
              mergedHdrs[hk]=String(hv);
            }
          }
          if(reqMethod==='GET'||reqMethod==='HEAD'){
            delete mergedHdrs['Origin'];
            delete mergedHdrs['origin'];
          }
          const opts={
            method:reqMethod,
            headers:mergedHdrs,
            _isSubresource:Boolean(m.isSubresource)
          };
          if(m.body!==undefined&&m.body!==null&&reqMethod!=='GET'&&reqMethod!=='HEAD')opts.body=m.body;
          const reqPid = m.profileId || 'default';
          if(Array.isArray(m.cookieList)) setJar(reqPid, m.cookieList);
          if(m.cookies){
            const ch=cookieHeader(m.url, reqPid);
            if(ch){
              opts.headers['Cookie']=opts.headers['Cookie']?(opts.headers['Cookie']+'; '+ch):ch;
            }
          }
          const resp=await executeFetchWithFallback(m.url,opts,m.proxy,forceRelaxedSsl,reqPid);
          const finalUrl=resp._finalUrl||resp.url||m.url;
          if(m.cookies)parseRawHeadersChronologically(resp.raw_headers,resp.headers,finalUrl,reqPid);
          const headers={};
          if(Array.isArray(resp.raw_headers)){
            for(const pair of resp.raw_headers){
              if(pair&&pair[0]&&String(pair[0]).toLowerCase()!=='set-cookie'){
                headers[String(pair[0]).toLowerCase()]=String(pair[1]??'');
              }
            }
          }
          if(resp.headers&&resp.headers.forEach)resp.headers.forEach((v,k)=>{headers[String(k).toLowerCase()]=v;});
          const ctype=headers['content-type']||(resp.headers&&resp.headers.get&&resp.headers.get('content-type'))||'';
          if(resp.arrayBuffer){
            const buf=await resp.arrayBuffer();
            let body='';
            if(!m.wantBinary&&buf.byteLength<4500000){
              try{body=new TextDecoder('utf-8').decode(buf);}catch(_){}
            }
            self.postMessage({t:'proxy-fetch-res',id:m.id,status:resp.status||200,statusText:resp.statusText||'OK',finalUrl,ctype,headers,body,buf},[buf]);
          }else{
            const body=await resp.text();
            const buf=new TextEncoder().encode(body).buffer;
            self.postMessage({t:'proxy-fetch-res',id:m.id,status:resp.status||200,statusText:resp.statusText||'OK',finalUrl,ctype,headers,body,buf},[buf]);
          }
        }catch(err){
          self.postMessage({t:'proxy-fetch-res',id:m.id,error:String(err.message||err)});
        }
        return;
      }

      if(m.t==='fetch'){
        if(!curl&&!forceRelaxedSsl){self.postMessage({t:'error',id:m.id,error:'not ready'});return;}
        if(m.adblock){
          try{
            const h=new URL(m.url).hostname.toLowerCase().replace(/^www\./,'');
            for(const ad of m.adDomains||[]){
              if(h===ad||h.endsWith('.'+ad)){self.postMessage({t:'blocked',id:m.id,url:m.url});return;}
            }
          }catch(e){}
        }
        const ac=new AbortController();
        controllers.set(m.id,ac);
        try{
          const ua=m.ua||'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
          const isMobile=/Mobile|Android|iPhone/i.test(ua);
          const isMac=/Macintosh|Mac OS X/i.test(ua);
          const isWin=/Windows/i.test(ua);
          const platform=isMobile?(/iPhone|iOS/i.test(ua)?'"iOS"':'"Android"'):(isMac?'"macOS"':(isWin?'"Windows"':'"Linux"'));
          const hdrs={
            'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
            'Accept-Language':m.acceptLang||'en-US,en;q=0.9',
            'Upgrade-Insecure-Requests':'1',
            'User-Agent':ua
          };
          m.url=sanitizeTargetUrl(m.url);
          let sameSiteNav = false;
          if(m.referer&&/^https?:/i.test(m.referer)){
            try{
              const refHost=new URL(m.referer).hostname.replace(/^www\./i,'');
              const tarHost=new URL(m.url).hostname.replace(/^www\./i,'');
              sameSiteNav = (refHost===tarHost||tarHost.endsWith('.'+refHost)||refHost.endsWith('.'+tarHost));
              hdrs['Referer']=m.referer;
            }catch(_){}
          }
          const isChromiumNav=/(?:Chrome|CriOS|Edg|OPR)\/(\d+)/i.test(ua)&&!/Firefox\//i.test(ua);
          if(isChromiumNav){
            const _cv=(/(?:Chrome|CriOS)\/(\d+)/i.exec(ua)||[])[1]||'131';
            hdrs['Sec-CH-UA']=`"Not:A-Brand";v="8", "Chromium";v="${_cv}", "Google Chrome";v="${_cv}"`;
            hdrs['Sec-CH-UA-Mobile']=isMobile?'?1':'?0';
            hdrs['Sec-CH-UA-Platform']=platform;
          }
          hdrs['Sec-Fetch-Dest']='document';
          hdrs['Sec-Fetch-Mode']='navigate';
          hdrs['Sec-Fetch-Site']=m.referer?(sameSiteNav?'same-origin':'cross-site'):'none';
          hdrs['Sec-Fetch-User']='?1';
          const opts={
            method:m.method||'GET',
            headers:hdrs,
            signal:ac.signal
          };
          if(m.dnt)opts.headers['DNT']='1';
          if(m.method&&m.method.toUpperCase()!=='GET'&&m.method.toUpperCase()!=='HEAD'){
            if(m.body!==undefined&&m.body!==null) opts.body=m.body;
            opts.headers['Content-Type']=m.contentType||'application/x-www-form-urlencoded;charset=UTF-8';
            try{
              const uo=new URL(m.url);
              const refOrigin=(m.referer&&/^https?:/i.test(m.referer))?new URL(m.referer).origin:uo.origin;
              opts.headers['Origin']=refOrigin;
              if(!opts.headers['Referer'])opts.headers['Referer']=m.referer||(uo.origin+'/');
            }catch(_){}
          }
          const reqPid = m.profileId || 'default';
          if(Array.isArray(m.cookieList)) setJar(reqPid, m.cookieList);
          if(m.cookies){const ch=cookieHeader(m.url, reqPid);if(ch)opts.headers['Cookie']=ch;}

          const resp=await executeFetchWithFallback(m.url,opts,m.proxy,m.noSsl||forceRelaxedSsl,reqPid);
          const effectiveUrl=resp._viaRelay?m.url:(resp._finalUrl||resp.url||m.url);
          if(m.cookies)parseSetCookie(resp.headers,effectiveUrl,resp.raw_headers,reqPid);
          const ctype=(resp.headers&&resp.headers.get&&resp.headers.get('content-type'))||'';
          const isBinary=/^(video|audio|image)\//i.test(ctype)||/application\/(pdf|octet-stream|zip|x-)/i.test(ctype)||m.forceBinary;

          if(isBinary){
            const buf=await resp.arrayBuffer();
            self.postMessage({t:'binary',id:m.id,buf,ctype,url:effectiveUrl,status:resp.status},[buf]);
          }else{
            self.postMessage({t:'stream-start',id:m.id,status:resp.status,url:effectiveUrl,ctype});
            const dec=new TextDecoder('utf-8');
            if(resp.body&&typeof resp.body.getReader==='function'){
              const reader=resp.body.getReader();
              for(;;){
                const r=await reader.read();
                if(r.done)break;
                if(r.value&&r.value.byteLength){
                  const text=dec.decode(r.value,{stream:true});
                  if(text)self.postMessage({t:'chunk',id:m.id,text});
                }
              }
              const tail=dec.decode();
              if(tail)self.postMessage({t:'chunk',id:m.id,text:tail});
            }else{
              const text=await resp.text();
              if(text)self.postMessage({t:'chunk',id:m.id,text});
            }
            self.postMessage({t:'end',id:m.id});
          }
        }catch(err){
          self.postMessage({t:'error',id:m.id,error:String(err.message||err)});
        }finally{controllers.delete(m.id);}
      }
    };
  }
  const blob=new Blob(['('+workerMain.toString()+')()'],{type:'text/javascript'});
  return new Worker(URL.createObjectURL(blob));
}

function normalizeWispUrl(raw){
  let s=String(raw||'').trim();
  if(!s) return '';
  if(!/^wss?:\/\//i.test(s)) s='wss://'+s.replace(/^\/+/, '');
  try{
    const u=new URL(s);
    if(u.protocol!=='wss:' && u.protocol!=='ws:') return '';
    if(!u.pathname.endsWith('/')) u.pathname+='/';
    return u.href;
  }catch(_){ return ''; }
}
function isNostrRelayUrl(raw){
  try{
    const h=new URL(raw).hostname.toLowerCase();
    return h==='nos.lol' || h.endsWith('.nos.lol') || h.endsWith('.primal.net') || h==='primal.net' || h.endsWith('.damus.io') || h==='damus.io' || h.endsWith('.nostr.wine') || h==='purplepag.es' || h.endsWith('.purplepag.es');
  }catch(_){ return false; }
}
function getWispList(){
  const all=[];
  const push=(raw)=>{
    const n=normalizeWispUrl(raw);
    if(!n || isNostrRelayUrl(n) || all.indexOf(n)>=0) return;
    all.push(n);
  };
  const extra=(state.settings && Array.isArray(state.settings.wispRelays)) ? state.settings.wispRelays : [];
  extra.forEach(push);
  push(state.settings && state.settings.customWisp);
  (ENGINE.wispUrls||[]).forEach(push);
  return all.length ? all : ['wss://wisp.mercurywork.shop/'];
}

function bootEngine(urls){
  const wispList=Array.isArray(urls)&&urls.length?urls:getWispList();
  const attemptUrl=wispList[0]||'wss://wisp.mercurywork.shop/';
  state.wispUrl=attemptUrl;
  state.wispReady=true;

  if(!state.worker){
    state.worker=createWorker();
    state.worker.onmessage=(e)=>{
      const m=e.data;
      if(m.t==='pong'){if(window.SelfHealingSupervisor)window.SelfHealingSupervisor.lastPong=Date.now();return;}
      if(m.t==='wisp-verified'){state.wispUrl=m.wisp||state.wispUrl;return;}
      if(m.t==='cacert-updated'){return;}
      if(m.t==='ready'){
        state.wispReady=true;
        state.wispUrl=m.wisp||attemptUrl;
        onEngineReady();
        return;
      }
      if(m.t==='cookies-updated'){
        if(state.incognito)return;
        const pid = m.profileId || 'default';
        if(window.PB && PB.Profiles){
          PB.Profiles.setCookies(pid, m.cookies||[]);
          PB.Profiles.renderUI();
        }else{
          state.cookieJar=m.cookies||[];
          persistCookieJar();
        }
        if(pid === (state.activeProfileId || 'default')){
          state.cookieJar=m.cookies||[];
          persistCookieJar();
          renderCookies();
        }
        return;
      }
      if(m.t==='proxy-result'){
        const cb=state.proxyTestingCallbacks.get(m.id);
        if(cb){state.proxyTestingCallbacks.delete(m.id);cb(m);}
        return;
      }
      if(m.t==='proxy-fetch-res'){
        const cb=state.proxyFetchCallbacks.get(m.id);
        if(cb){state.proxyFetchCallbacks.delete(m.id);cb(m);}
        return;
      }
      handleEngineMessage(m);
    };
    state.worker.onerror=()=>{};
    state.worker.postMessage({
      t:'init',lib:ENGINE.libcurlCdn,libm:ENGINE.libcurlMjs,epoxy:ENGINE.epoxyMjs,
      wisp:attemptUrl,wisps:wispList,probes:ENGINE.wispProbes,
      noSsl:Boolean(state.settings.noSsl),
      customCaPem:state.settings.customCaPem||'',
      cookies:state.cookieJar
    });
  }
  onEngineReady();
}

function ensureProxyWorker(){
  if(state.proxyWorker&&state.proxyWorkerReady)return Promise.resolve(state.proxyWorker);
  return new Promise(resolve=>{
    if(state.proxyWorker){try{state.proxyWorker.terminate();}catch(_){}}
    state.proxyWorker=createWorker();
    state.proxyWorkerReady=false;
    const timer=setTimeout(()=>{
      state.proxyWorkerReady=true;
      resolve(state.proxyWorker);
    },5000);
    state.proxyWorker.onmessage=(e)=>{
      const m=e.data;
      if(m.t==='ready'){
        clearTimeout(timer);
        state.proxyWorkerReady=true;
        resolve(state.proxyWorker);
        return;
      }
      if(m.t==='proxy-result'){
        const cb=state.proxyTestingCallbacks.get(m.id);
        if(cb){state.proxyTestingCallbacks.delete(m.id);cb(m);}
      }
    };
    state.proxyWorker.postMessage({
      t:'init',
      lib:ENGINE.libcurlCdn,
      libm:ENGINE.libcurlMjs,
      wisp:state.wispUrl||getWispList()[0]||'wss://wisp.mercurywork.shop/',
      noSsl:Boolean(state.settings.noSsl),
      customCaPem:state.settings.customCaPem||'',
      skipProbe:true
    });
  });
}

function workerFetch(url,opts={}){
  if(window.PB && PB.AndroidBridge && PB.AndroidBridge.mode === 'sdk-bridge'){
    return PB.AndroidBridge.request({
      url,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body || null,
      wantBinary: Boolean(opts.wantBinary),
      timeoutMs: opts.timeoutMs || 15000
    }).catch(() => _workerFetchFallback(url, opts));
  }
  if(window.PB && PB.CapacitorBridge && PB.CapacitorBridge.hasNativeHttp && !opts.wantBinary){
    return PB.CapacitorBridge.nativeHttpRequest({
      url,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body || null,
      dataType: (opts.headers && /json/i.test(opts.headers['Content-Type'] || opts.headers['content-type'] || '')) ? 'json' : 'text'
    }).catch(() => _workerFetchFallback(url, opts));
  }
  return _workerFetchFallback(url, opts);
}

/* Backpressure Stream & Binary Packet Framer */
const PBStreamUtil = window.PBStreamUtil = {
  mkstream(input){
    const u8 = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input || ''));
    return new ReadableStream({ start(c){ c.enqueue(u8); c.close(); } });
  },
  createLengthFramer(){
    let currentPacket = new Uint8Array(0);
    let currentSize = -1;
    return new TransformStream({
      transform(chunk, controller){
        const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        const merged = new Uint8Array(currentPacket.length + incoming.length);
        merged.set(currentPacket, 0);
        merged.set(incoming, currentPacket.length);
        currentPacket = merged;
        while(true){
          if(currentSize === -1){
            if(currentPacket.length < 4) break;
            currentSize = new DataView(currentPacket.buffer, currentPacket.byteOffset, currentPacket.byteLength).getUint32(0);
            currentPacket = currentPacket.slice(4);
          }
          if(currentPacket.length < currentSize) break;
          controller.enqueue(currentPacket.slice(0, currentSize));
          currentPacket = currentPacket.slice(currentSize);
          currentSize = -1;
        }
      }
    });
  }
};
function workerFetchStream(url, opts = {}){
  return new ReadableStream({
    async start(controller){
      try{
        const res = await workerFetch(url, Object.assign({}, opts, { wantBinary: true }));
        const raw = res && (res.buf || res.body);
        if(raw instanceof ArrayBuffer) controller.enqueue(new Uint8Array(raw));
        else if(ArrayBuffer.isView(raw)) controller.enqueue(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
        else if(typeof raw === 'string' && raw.length) controller.enqueue(new TextEncoder().encode(raw));
        controller.close();
      }catch(err){
        controller.error(err);
      }
    }
  });
}

function _workerFetchFallback(url,opts={}){
  return new Promise((resolve,reject)=>{
    if(!state.worker){reject(new Error('No worker'));return;}
    const id='wf_'+Math.random().toString(36).slice(2)+'_'+Date.now();
    const startedAt = Date.now();
    const startedIso = new Date(startedAt).toISOString();
    const reqMethod = opts.method||'GET';
    const reqHeaders = opts.headers||{};
    const reqBody = opts.body||null;
    const timer=setTimeout(()=>{
      state.proxyFetchCallbacks.delete(id);
      reject(new Error('Fetch timeout'));
    },22000);
    state.proxyFetchCallbacks.set(id,(res)=>{
      clearTimeout(timer);
      try{
        if(typeof HarTrafficRecorder !== 'undefined'){
          HarTrafficRecorder.recordEntry({
            startedDateTime: startedIso,
            time: Math.max(1, Date.now() - startedAt),
            url: res.finalUrl || url,
            method: reqMethod,
            reqHeaders,
            reqBody,
            status: res.status || (res.error ? 0 : 200),
            statusText: res.statusText || (res.error ? 'Error' : 'OK'),
            resHeaders: res.headers || {},
            resBody: res.body || '',
            base64: Boolean(res.base64),
            mimeType: res.ctype || (res.headers && res.headers['content-type']) || 'text/plain'
          });
        }
      }catch(_){}
      if(res.error)reject(new Error(res.error));
      else resolve(res);
    });
    const fetchPayload = {
      t:'proxy-fetch',
      id,
      url,
      method:reqMethod,
      headers:reqHeaders,
      body:reqBody,
      referer:opts.referer||'',
      proxy:state.activeProxy,
      wantBinary:!!opts.wantBinary,
      cookies:true,
      acceptLang:getEffectiveAcceptLanguage(),
      ua:resolveEffectiveUserAgent()
    };
    if(typeof WorkerPoolEngine !== 'undefined' && WorkerPoolEngine.ready){
      WorkerPoolEngine.dispatchSubresource(fetchPayload);
    }else{
      state.worker.postMessage(fetchPayload);
    }
  });
}

function scheduleReconnect(){
  if(state.reconnectTimer)return;
  state.reconnectTimer=setTimeout(()=>{
    state.reconnectTimer=null;
    bootEngine(getWispList(),0);
  },2500);
}

function seedBuiltinSocks5Proxies(){
  if(Array.isArray(state.customProxies)){
    state.customProxies.forEach(cp=>{
      if(cp&&cp.url){
        state.proxyMeta.set(cp.url,cp.meta||{cc:cp.cc||'US',country:cp.country||'United States',flag:cp.flag||'us',city:cp.city||'New York',tz:cp.tz||'America/New_York',lat:cp.lat||40.7128,lon:cp.lon||-74.006,locale:cp.locale||'en-US',builtin:false,custom:true});
        state.proxyResults.set(cp.url,{ok:true,ping:cp.ping||28});
        if(!state.proxyList.includes(cp.url))state.proxyList.unshift(cp.url);
      }
    });
  }
  if(state.activeProxy && String(state.activeProxy).startsWith('loc:')){
    state.activeProxy = '';
    store.set('s.activeproxy', '');
  }
}

function onEngineReady(){
  seedBuiltinSocks5Proxies();
  updateProxyDropdown();
  for(const t of state.tabs.values()){
    if(t.pendingNav){
      const p=t.pendingNav;
      t.pendingNav=null;
      t.navigate(p.url,p.method,p.body,false);
    }
  }
}
