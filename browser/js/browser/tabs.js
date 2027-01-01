"use strict";

class Tab{
  constructor(opts){
    this.id=state.nextTabId++;
    this.profileId=(opts&&opts.profileId)||state.activeProfileId||'default';
    this.url='about:blank';
    this.title='New Tab';
    this.history=[];this.histIdx=-1;this.bfCache=new Map();
    this.iframe=null;this.stream=null;this.fetchId=0;this.loading=false;
    this.mediaMode=false;this.readerMode=false;this.blobUrl=null;
    this.detectedMedia=[];
    this.consoleLogs=[];
    this.webView=null;
    this.createElement();
  }
  createElement(){
    this.iframe=document.createElement('iframe');
    this.iframe.id='tab-iframe-'+this.id;
    this.iframe.setAttribute('referrerpolicy','strict-origin-when-cross-origin');
    this.iframe.setAttribute('allow','accelerometer; autoplay; camera; clipboard-read; clipboard-write; display-capture; encrypted-media; fullscreen; gamepad; geolocation; gyroscope; hid; identity-credentials-get; idle-detection; local-fonts; magnetometer; microphone; midi; payment; picture-in-picture; publickey-credentials-create; publickey-credentials-get; screen-wake-lock; serial; speaker-selection; storage-access; usb; xr-spatial-tracking');
    this.iframe.style.display='none';
    DOM.viewport.appendChild(this.iframe);
    this.attachWebView();

    this.iframe.addEventListener('load',()=>{
      if(this.mediaMode)return;
      try{
        const live=this.iframe.contentWindow.location.href;
        const decoded=unwrapBrowserUrl(live);
        if(decoded && /^https?:\/\//i.test(decoded) && decoded!==this.url && !isSandboxContainerUrl(decoded)){
          this.url=decoded;
          if(this.id===state.activeTabId){
            DOM.url.value=decoded;
            updateNavButtons();
            updateBookmarkStar();
          }
          saveTabs();
        }
      }catch(e){}
      let escaped=false;
      try{escaped=!this.iframe.contentDocument;}catch(e){escaped=true;}
      if(!escaped&&window.PB&&PB.Diagnostics){
        PB.Diagnostics.scheduleTabCheck(this);
      }
    });
  }
  setLoading(on){
    this.loading=on;
    if(this.id===state.activeTabId)DOM.progress.classList.toggle('on',on);
    renderChromeTabStrip();
  }
  uaForRequest(){
    return resolveEffectiveUserAgent();
  }
  async navigate(rawUrl,method='GET',body=null,push=true,contentType=null){
    let cleanedRaw=unwrapBrowserUrl(String(rawUrl||'').trim().replace(/&amp;/gi,'&'));
    if(typeof extractEmbeddedHttp==='function'){
      const emb=extractEmbeddedHttp(cleanedRaw);
      if(emb && cleanedRaw.indexOf(emb)>0) cleanedRaw=emb;
    }
    if(isSandboxContainerUrl(cleanedRaw)){
      const recovered=recoverUrlFromSandboxLeak(cleanedRaw,this.url);
      if(!recovered){this.goHome();return;}
      cleanedRaw=recovered;
    }
    const unwrapped=ScramjetEngine.unwrapSearchRedirect(normalizeUrl(cleanedRaw));
    const url=normalizeUrl(unwrapped);
    if(!url||isSandboxContainerUrl(url)){this.goHome();return;}
    if(method==='POST'&&body&&typeof FirefoxGeckoWasmEngine!=='undefined')FirefoxGeckoWasmEngine.captureFormAuthIfPresent(url,body);

    if(push){
      this.history=this.history.slice(0,this.histIdx+1);
      this.history.push({url,method,body});
      this.histIdx=this.history.length-1;
      if(this.history.length>80){this.history.shift();this.histIdx--;}
    }
    this.url=url;this.title=url;this.mediaMode=false;this.readerMode=false;
    this.detectedMedia=[];
    if(this.blobUrl){URL.revokeObjectURL(this.blobUrl);this.blobUrl=null;}
    if(this.id===state.activeTabId){
      DOM.url.value=url;
      DOM.home.classList.remove('on');
      DOM.viewport.classList.add('on');
      this.iframe.style.display='block';
      updateNavButtons();
      updateConnIcon();
      updateBookmarkStar();
      renderDetectedMedia();
    }
    recordHistory(url,this.title);
    saveTabs();
    renderChromeTabStrip();

    // Detect playable streams (only auto-open HLS direct streams; let YouTube/Vimeo load normally so browsing & sign-in work, while offering optional pop-out in Media Control)
    const videoInfo=ScramjetEngine.detectVideoEmbed(url);
    if(videoInfo){
      if(!this.detectedMedia.includes(url)) this.detectedMedia.push(url);
      renderDetectedMedia();
      if(videoInfo.type==='hls'){
        this.title='Live Stream';
        this.showHlsPlayerPage(videoInfo.streamUrl);
        return;
      }
    }

    if(/^pb:\/\/deep-search\?q=/i.test(url)){
      let q='';
      try{ q=decodeURIComponent(url.slice('pb://deep-search?q='.length)); }catch(_){ q=url.split('q=').slice(1).join('q='); }
      this.url='about:blank';
      this.title=q||'Search';
      this.setLoading(false);
      if(this.id===state.activeTabId){
        DOM.home.classList.add('on');
        DOM.viewport.classList.remove('on');
        DOM.url.value=q;
        if(DOM.homeInput) DOM.homeInput.value=q;
        this.iframe.style.display='none';
      }
      if(typeof DeepSearchEngine!=='undefined') DeepSearchEngine.executeDeepSearch(q);
      renderChromeTabStrip();
      return;
    }

    const proxyReady=state.activeProxy && !String(state.activeProxy).startsWith('loc:');
    if(!proxyReady){
      this.pendingNav={url,method,body};
      this.setLoading(true);
      return;
    }

    // Scramjet rewrites the page. Its transport is libcurl over Wisp with the
    // selected proxy, so the exit IP is that proxy rather than the relay.
    if(method==='GET' && window.PB && PB.ScramjetSW && PB.ScramjetSW.ready){
      this.pendingNav=null;
      this.setLoading(true);
      const ok=PB.ScramjetSW.navigateTab(this, url);
      if(ok){
        const onSwLoad=()=>{
          this.iframe.removeEventListener('load', onSwLoad);
          this.setLoading(false);
        };
        this.iframe.addEventListener('load', onSwLoad);
        setTimeout(()=>{ if(this.loading) this.setLoading(false); }, 20000);
        return;
      }
    }

    if(!state.wispReady){
      this.pendingNav={url,method,body};
      this.setLoading(true);
      return;
    }
    this.pendingNav=null;
    if(this.stream&&state.worker)state.worker.postMessage({t:'abort',id:this.stream.id});
    this.setLoading(true);
    const id=++this.fetchId;
    this.startStream(id,url);
    state.worker.postMessage({
      t:'fetch',id,url,method,body,contentType,
      ua:this.uaForRequest(),
      acceptLang:getEffectiveAcceptLanguage(),
      proxy:state.activeProxy,
      proxyFallbacks:(state.proxyList||[]).filter(u => u && u !== state.activeProxy).slice(0, 2),
      noSsl:state.settings.noSsl,
      chHeaders:state.settings.chHeaders,
      referer:(this.history[this.histIdx-1]&&this.history[this.histIdx-1].url)||'',
      profileId:this.profileId||'default',
      cookieList:(window.PB&&PB.Profiles)?PB.Profiles.getCookies(this.profileId):state.cookieJar,
      cookies:true,
      dnt:state.settings.dnt,
      adblock:true,
      adDomains:Array.from(AD_DOMAINS)
    });
  }
  showEmbedPlayerPage(embedUrl,origUrl){
    this.setLoading(false);
    this.mediaMode=true;
    const html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#0f0f0f;display:flex;flex-direction:column;height:100vh}iframe{flex:1;width:100%;border:0}</style></head><body><iframe src="${escapeAttr(embedUrl)}" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></body></html>`;
    try{
      const doc=this.iframe.contentDocument||this.iframe.contentWindow.document;
      doc.open();doc.write(html);doc.close();
    }catch(e){this.iframe.src=embedUrl;}
    this.iframe.style.display='block';
    renderChromeTabStrip();
  }
  showHlsPlayerPage(streamUrl){
    this.setLoading(false);
    this.mediaMode=true;
    const html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js"><\/script><style>body{margin:0;background:#000;display:flex;align-items:center;justify-content:center;height:100vh}video{width:100%;max-height:100vh;outline:none}</style></head><body><video id="v" controls autoplay playsinline></video><script>var v=document.getElementById('v'),u=${JSON.stringify(streamUrl)};if(window.Hls&&Hls.isSupported()){var h=new Hls();h.loadSource(u);h.attachMedia(v);h.on(Hls.Events.MANIFEST_PARSED,function(){v.play().catch(function(){});});}else{v.src=u;}<\/script></body></html>`;
    try{
      const doc=this.iframe.contentDocument||this.iframe.contentWindow.document;
      doc.open();doc.write(html);doc.close();
    }catch(e){}
    this.iframe.style.display='block';
    renderChromeTabStrip();
  }
  goHome(){
    this.url='about:blank';this.title='New Tab';this.stream=null;this.mediaMode=false;this.readerMode=false;
    this.detectedMedia=[];
    if(this.blobUrl){URL.revokeObjectURL(this.blobUrl);this.blobUrl=null;}
    this.iframe.style.display='none';this.iframe.src='about:blank';
    if(this.id===state.activeTabId){
      DOM.url.value='';
      DOM.home.classList.add('on');
      DOM.viewport.classList.remove('on');
      updateNavButtons();
      updateConnIcon();
      updateBookmarkStar();
      renderDetectedMedia();
    }
    this.setLoading(false);
    saveTabs();
    renderChromeTabStrip();
  }
  showErrorPage(title,msg){
    this.setLoading(false);
    this.stream=null;
    const frame=this.iframe;
    const selfUrl=this.url;
    try{
      const doc=frame.contentDocument||frame.contentWindow.document;
      doc.open();
      doc.write(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:-apple-system,sans-serif;background:#202124;color:#e8eaed;margin:0;padding:60px 24px;text-align:center}h1{font-size:22px;margin-bottom:12px}p{color:#9aa0a6;line-height:1.5;font-size:14px;max-width:420px;margin:0 auto 20px}button{background:#8ab4f8;color:#202124;border:0;padding:10px 20px;border-radius:999px;font-weight:600;cursor:pointer;margin:6px}</style></head><body><div style="margin-bottom:16px;opacity:.6">${svg('warn')}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(msg)}</p><div><button onclick="parent.postMessage({type:'retry-tab'},'*')">Retry</button></div></body></html>`);
      doc.close();
    }catch(e){}
    this.iframe.style.display='block';
    if(this.id===state.activeTabId){
      DOM.home.classList.remove('on');
      DOM.viewport.classList.add('on');
    }
    updateConnIcon();
  }
  showMediaPage(buf,ctype,url){
    this.setLoading(false);
    this.stream=null;
    this.mediaMode=true;
    if(this.blobUrl)URL.revokeObjectURL(this.blobUrl);
    const blob=new Blob([buf],{type:ctype||'application/octet-stream'});
    this.blobUrl=URL.createObjectURL(blob);
    const isVideo=/^video\//i.test(ctype);
    const isAudio=/^audio\//i.test(ctype);
    const isImage=/^image\//i.test(ctype);
    const isPdf=/pdf/i.test(ctype);
    const fname=((()=>{try{return new URL(url).pathname.split('/').pop();}catch(e){return '';}})())||'download.bin';

    if(!isImage&&!isVideo&&!isAudio&&!isPdf){
      addDownloadRecord({filename:fname,url,mime:ctype,size:blob.size,blob});
    }else if(isVideo||isAudio){
      if(!this.detectedMedia.includes(url))this.detectedMedia.push(url);
      renderDetectedMedia();
    }

    let html='';
    if(isVideo){
      html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;font-family:system-ui}video{max-width:100%;max-height:calc(100vh - 44px);outline:none}.bar{height:44px;width:100%;background:#18181b;display:flex;align-items:center;justify-content:space-between;padding:0 16px;color:#e8eaed;font-size:12.5px;box-sizing:border-box}a{color:#8ab4f8;text-decoration:none;font-weight:600}</style></head><body><video src="${this.blobUrl}" controls autoplay playsinline></video><div class="bar"><span>${escapeHtml(fname)} (${escapeHtml(formatBytes(blob.size))})</span><a href="${this.blobUrl}" download="${escapeAttr(fname)}">Save Video</a></div></body></html>`;
    }else if(isAudio){
      html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#202124;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;height:100vh;color:#e8eaed;font-family:system-ui}audio{width:90%;max-width:480px}a{color:#8ab4f8;font-weight:600}</style></head><body><audio src="${this.blobUrl}" controls autoplay></audio><a href="${this.blobUrl}" download="${escapeAttr(fname)}">Save Audio (${escapeHtml(formatBytes(blob.size))})</a></body></html>`;
    }else if(isImage){
      html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#18191c;display:flex;align-items:center;justify-content:center;min-height:100vh}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${this.blobUrl}" alt=""></body></html>`;
    }else if(isPdf){
      html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;height:100vh}embed,iframe{width:100%;height:100%;border:0}</style></head><body><embed src="${this.blobUrl}" type="application/pdf"></body></html>`;
    }else{
      html=`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;background:#202124;color:#e8eaed;padding:50px 24px;text-align:center}a{display:inline-block;margin-top:12px;background:#8ab4f8;color:#202124;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:600}</style></head><body><h2>Download ready</h2><p><a href="${this.blobUrl}" download="${escapeAttr(fname)}">Save file</a></p></body></html>`;
    }
    try{
      const doc=this.iframe.contentDocument||this.iframe.contentWindow.document;
      doc.open();doc.write(html);doc.close();
    }catch(e){
      this.iframe.src=this.blobUrl;
    }
    this.iframe.style.display='block';
    if(this.id===state.activeTabId){
      DOM.home.classList.remove('on');
      DOM.viewport.classList.add('on');
    }
    updateConnIcon();
  }
  toggleReaderMode(){
    if(this.url==='about:blank')return;
    this.readerMode=!this.readerMode;
    DOM.readerBtn.classList.toggle('active',this.readerMode);
    if(!this.readerMode){
      if(!this.restoreFromBfCache(this.url))this.navigate(this.url,'GET',null,false);
      return;
    }
    try{
      const doc=this.iframe.contentDocument;
      const baseTitle=(this.title||this.url).replace(/\s*-\s*Reader Mode$/i,'');
      this.title=baseTitle+' - Reader Mode';
      renderChromeTabStrip();
      const root=(doc&&(doc.querySelector('article, [role="main"], main, .post-content, .article-body')||doc.body));
      const blocks=[];
      if(root){
        root.querySelectorAll('h1, h2, h3, p, blockquote, li').forEach(el=>{
          const t=(el.innerText||'').replace(/\s+/g,' ').trim();
          if(t.length<20&&!/^H[1-3]$/.test(el.tagName))return;
          const tag=el.tagName.toLowerCase();
          if(tag==='h1'||tag==='h2'||tag==='h3')blocks.push(`<${tag}>${escapeHtml(t)}</${tag}>`);
          else if(tag==='blockquote')blocks.push(`<blockquote>${escapeHtml(t)}</blockquote>`);
          else blocks.push(`<p>${escapeHtml(t)}</p>`);
        });
      }
      if(!blocks.length&&doc&&doc.body){
        (doc.body.innerText||'').split(/\n{2,}/).map(p=>p.trim()).filter(p=>p.length>25).forEach(p=>blocks.push(`<p>${escapeHtml(p)}</p>`));
      }
      doc.open();
      doc.write(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(this.title)}</title><style>
        :root{--r-bg:#1e1f22;--r-fg:#e8eaed;--r-sub:#9aa0a6;--r-b:#3c4043;--r-font:Georgia,serif;--r-size:18px}
        body[data-rtheme="sepia"]{--r-bg:#f4ecd8;--r-fg:#3b2e20;--r-sub:#6e5a44;--r-b:#d8c8a8}
        body[data-rtheme="light"]{--r-bg:#ffffff;--r-fg:#202124;--r-sub:#5f6368;--r-b:#dadce0}
        body{max-width:700px;margin:0 auto;padding:24px 20px 60px;font:var(--r-size)/1.75 var(--r-font);background:var(--r-bg);color:var(--r-fg);transition:background .15s,color .15s}
        .distiller-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;margin-bottom:24px;border:1px solid var(--r-b);border-radius:10px;font:12px/1 system-ui,sans-serif;flex-wrap:wrap}
        .distiller-bar button{background:transparent;border:1px solid var(--r-b);color:var(--r-fg);padding:5px 10px;border-radius:6px;cursor:pointer;font:600 11.5px/1 system-ui,sans-serif}
        h1{font-family:system-ui,sans-serif;font-size:1.55em;line-height:1.28;margin-bottom:8px}
        h2,h3{font-family:system-ui,sans-serif;margin:24px 0 10px}
        .meta{font-family:system-ui,sans-serif;font-size:12px;color:var(--r-sub);margin-bottom:24px;padding-bottom:14px;border-bottom:1px solid var(--r-b)}
        p{margin-bottom:18px}
        blockquote{border-left:3px solid #8ab4f8;padding-left:14px;color:var(--r-sub);margin:16px 0}
      </style></head><body data-rtheme="dark">
        <div class="distiller-bar">
          <span>Reader View (DOM Distiller)</span>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            <button onclick="document.body.dataset.rtheme='dark'">Dark</button>
            <button onclick="document.body.dataset.rtheme='sepia'">Sepia</button>
            <button onclick="document.body.dataset.rtheme='light'">Light</button>
            <button onclick="document.body.style.setProperty('--r-font','system-ui,sans-serif')">Sans</button>
            <button onclick="document.body.style.setProperty('--r-font','Georgia,serif')">Serif</button>
          </div>
        </div>
        <h1>${escapeHtml(baseTitle)}</h1>
        <div class="meta">${escapeHtml(this.url)}</div>
        ${blocks.join('')||'<p>No readable article text found on this page.</p>'}
      </body></html>`);
      doc.close();
    }catch(e){}
  }
  restoreFromBfCache(url){
    const entry=this.bfCache.get(url);
    if(!entry || (entry.ts && Date.now() - entry.ts > 10 * 60 * 1000)) return false;
    const htmlStr=entry.fullHtml;
    if(!htmlStr)return false;
    this.url=url;
    this.title=(entry&&entry.title)||url;
    this.readerMode=false;
    DOM.readerBtn.classList.remove('active');
    try{
      const processed=processHead(htmlStr,url,this.profileId);
      if(this.blobUrl)URL.revokeObjectURL(this.blobUrl);
      this.blobUrl=URL.createObjectURL(new Blob([processed],{type:'text/html;charset=utf-8'}));
      try{
        this.iframe.srcdoc=processed;
      }catch(_){
        this.iframe.src=this.blobUrl;
      }
    }catch(e){return false;}
    this.setLoading(false);
    if(this.id===state.activeTabId){
      DOM.url.value=url;
      DOM.home.classList.remove('on');
      DOM.viewport.classList.add('on');
      this.iframe.style.display='block';
      updateNavButtons();
      updateConnIcon();
      updateBookmarkStar();
    }
    renderChromeTabStrip();
    saveTabs();
    return true;
  }
  startStream(id,url){
    const frame=this.iframe;
    let doc=null;
    try{doc=frame.contentDocument||frame.contentWindow.document;}catch(e){}
    if(!doc){this.recreateFrame();try{doc=this.iframe.contentDocument||this.iframe.contentWindow.document;}catch(e){}}
    this.stream={id,frame:this.iframe,doc,opened:false,head:'',headDone:false,tailTag:'',base:url,fullHtml:'',startedAt:Date.now()};
  }
  attachWebView(){
    if(!window.PWAInAppWebView || !this.iframe) return;
    if(this.webView){ try{ this.webView.destroy(); }catch(_){} }
    this.scrollPositions = this.scrollPositions || new Map();
    const wv = window.PWAInAppWebView.create('tab-'+this.id, this.iframe, DOM.viewport);
    wv.prepare({
      javaScriptBridgeEnabled: true,
      javaScriptBridgeName: 'pwa_inappwebview',
      javaScriptCanOpenWindowsAutomatically: !state.settings.blockPopups,
      disableContextMenu: !!state.settings.disableContextMenu
    });
    wv.addJavaScriptHandler('navigate', (targetUrl) => {
      if(targetUrl) this.navigate(String(targetUrl), 'GET', null, true);
      return true;
    });
    wv.addJavaScriptHandler('fetch', async (url, opts) => {
      const res = await workerFetch(String(url || ''), typeof opts === 'object' && opts ? opts : {});
      return { status: res.status || 200, headers: res.headers || {}, body: res.body || '', finalUrl: res.finalUrl || url };
    });
    wv.addJavaScriptHandler('getCookies', (targetUrl) => getCookiesForUrl(String(targetUrl || this.url || 'https://www.google.com/')));
    wv.addJavaScriptHandler('setCookie', (rawCookie, targetUrl) => {
      const target = String(targetUrl || this.url || 'https://www.google.com/');
      const imported = CookieEditorLib.autoParse(String(rawCookie || ''), new URL(target).hostname);
      state.cookieJar = state.cookieJar.concat(imported);
      persistCookieJar();
      return true;
    });
    wv.addJavaScriptHandler('getHarLog', () => (typeof HarTrafficRecorder !== 'undefined' ? HarTrafficRecorder.buildHarObject() : { log: { version: '1.2', entries: [] } }));
    wv.addJavaScriptHandler('getTabInfo', () => ({ id: this.id, url: this.url, title: this.title, loading: this.loading }));
    wv.addJavaScriptHandler('getWebGPUInfo', () => PB.WebGPU.init());
    wv.on('onTitleChanged', (_vid, newTitle) => {
      if(newTitle && String(newTitle).trim() && this.url !== 'about:blank'){
        this.title = String(newTitle).trim();
        renderChromeTabStrip();
        renderTabSwitcher();
        saveTabs();
      }
    });
    wv.on('onUpdateVisitedHistory', (_vid, rawNewUrl) => {
      const newUrl = unwrapBrowserUrl((window.PB && PB.ScramjetSW && rawNewUrl) ? PB.ScramjetSW.decodeUrl(rawNewUrl) : rawNewUrl);
      if(newUrl && /^https?:\/\//i.test(newUrl) && !isSandboxContainerUrl(newUrl) && newUrl !== this.url){
        this.url = newUrl;
        if(this.id === state.activeTabId){
          DOM.url.value = newUrl;
          updateConnIcon();
          updateBookmarkStar();
        }
        saveTabs();
      }
    });
    wv.on('onScrollChanged', (_vid, x, y) => {
      if(this.url && this.url !== 'about:blank'){
        this.scrollPositions.set(this.url, { x: Number(x) || 0, y: Number(y) || 0 });
      }
    });
    wv.on('onLoadStop', () => {
      try{
        if(this.iframe && this.iframe.contentWindow) this.iframe.contentWindow.__sjWebViewManaged = true;
      }catch(_){}
      const savedPos = this.scrollPositions.get(this.url);
      if(savedPos && (savedPos.x > 0 || savedPos.y > 0)){
        setTimeout(() => { if(this.webView) this.webView.scrollTo(savedPos.x, savedPos.y, false); }, 60);
      }
    });
    wv.on('onEnterFullscreen', () => {
      document.body.classList.add('wv-fullscreen');
    });
    wv.on('onExitFullscreen', () => {
      document.body.classList.remove('wv-fullscreen');
    });
    wv.on('onCreateWindow', (_vid, newUrl) => {
      if(state.settings.blockPopups) return true;
      // Avoid double-opening when navInjectRuntime already handled window.open
      if(this._lastPopupUrl === newUrl && (Date.now() - (this._lastPopupAt || 0)) < 400) return true;
      if(newUrl && !isSandboxContainerUrl(newUrl)){
        this._lastPopupUrl = newUrl;
        this._lastPopupAt = Date.now();
        newTab(newUrl);
        return true;
      }
      return false;
    });
    wv.on('onCloseWindow', () => {
      if(state.tabs.size > 1) closeTab(this.id);
    });
    wv.on('onConsoleMessage', (_vid, level, msg) => {
      this.consoleLogs.push({ level, msg, ts: Date.now() });
      if(this.consoleLogs.length > 120) this.consoleLogs.shift();
    });
    this.webView = wv;
    if(PB.UserScripts) PB.UserScripts.syncTab(this);
  }
  recreateFrame(){
    const f=document.createElement('iframe');
    f.setAttribute('sandbox',
      'allow-scripts allow-same-origin allow-forms allow-popups '+
      'allow-popups-to-escape-sandbox allow-modals allow-downloads '+
      'allow-top-navigation-by-user-activation allow-presentation'
    );
    f.setAttribute('referrerpolicy','strict-origin-when-cross-origin');
    f.setAttribute('allow','accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen');
    f.style.display='none';
    f.id='tab-iframe-'+this.id;
    this.iframe.replaceWith(f);
    this.iframe=f;
    this.attachWebView();
  }
  activate(){
    state.tabs.forEach(t=>{t.iframe.style.display='none';});
    state.activeTabId=this.id;
    if(window.PB&&PB.Profiles) PB.Profiles.setActive(this.profileId||'default');
    DOM.readerBtn.classList.toggle('active',!!this.readerMode);
    if(this.url==='about:blank'){
      DOM.home.classList.add('on');
      DOM.viewport.classList.remove('on');
      DOM.url.value='';
    }else{
      DOM.home.classList.remove('on');
      DOM.viewport.classList.add('on');
      this.iframe.style.display='block';
      DOM.url.value=this.url;
    }
    applyZoom(state.zoom);
    updateNavButtons();
    updateConnIcon();
    updateBookmarkStar();
    renderDetectedMedia();
    renderChromeTabStrip();
    if(window.PB && PB.AskGemini && PB.AskGemini.openState) PB.AskGemini.refreshContextChip();
  }
  close(){
    if(this.webView){ try{ this.webView.destroy(); }catch(_){} this.webView=null; }
    if(this.stream&&state.worker)state.worker.postMessage({t:'abort',id:this.stream.id});
    if(this.blobUrl)URL.revokeObjectURL(this.blobUrl);
    this.iframe.remove();
  }
}

function renderChromeTabStrip(){
  if(!DOM.tabstripList)return;
  DOM.tabstripList.innerHTML='';
  state.tabs.forEach(tab=>{
    const el=document.createElement('div');
    el.className='chrome-tab'+(tab.id===state.activeTabId?' active':'')+(tab.loading?' loading':'');
    const host=(()=>{try{return tab.url==='about:blank'?'N':new URL(tab.url).hostname.replace(/^www\./,'')[0].toUpperCase();}catch(e){return 'W';}})();
    const _prof = (window.PB && PB.Profiles) ? PB.Profiles.get(tab.profileId || 'default') : null;
    const _profDot = (_prof && _prof.id !== 'default') ? `<span title="${escapeAttr(_prof.name)}" style="width:7px;height:7px;border-radius:50%;background:${escapeAttr(_prof.color)};flex-shrink:0"></span>` : '';
    el.innerHTML=`${_profDot}<div class="chrome-tab-fav">${escapeHtml(host)}</div>
      <div class="chrome-tab-title">${escapeHtml(tab.title||'New Tab')}</div>
      <button class="chrome-tab-close" title="Close Tab">${svg('close')}</button>`;
    el.onclick=(e)=>{
      if(e.target.closest('.chrome-tab-close')){e.stopPropagation();closeTab(tab.id);}
      else activateTab(tab.id);
    };
    el.addEventListener('auxclick',(e)=>{
      if(e.button===1){e.preventDefault();closeTab(tab.id);}
    });
    DOM.tabstripList.appendChild(el);
    if(tab.id===state.activeTabId){
      try{ el.scrollIntoView({block:'nearest',inline:'nearest'}); }catch(_){}
    }
  });
}

function renderBookmarksBar(){
  if(!DOM.bookmarksBar)return;
  const show=!!state.settings.bookmarksBar;
  DOM.bookmarksBar.classList.toggle('hide',!show);
  DOM.bookmarksBar.style.display=show?'flex':'none';
  DOM.bookmarksBar.innerHTML='';
  state.bookmarks.forEach(b=>{
    const btn=document.createElement('button');
    btn.className='bm-chip';
    const ch=(()=>{try{return new URL(b.url).hostname.replace(/^www\./,'')[0].toUpperCase();}catch(e){return 'W';}})();
    btn.innerHTML=`<span class="bm-fav">${escapeHtml(ch)}</span><span>${escapeHtml(b.title||b.url)}</span>`;
    btn.onclick=()=>{const tab=getActiveTab();if(tab)tab.navigate(b.url);};
    DOM.bookmarksBar.appendChild(btn);
  });
}

function updateBookmarkStar(){
  const tab=getActiveTab();
  if(!DOM.bookmarkStarBtn)return;
  const isBm=tab&&tab.url!=='about:blank'&&state.bookmarks.some(b=>b.url===tab.url);
  DOM.bookmarkStarBtn.classList.toggle('active',!!isBm);
}

function newTab(url='about:blank', opts={}){
  const tab=new Tab(opts);
  if(opts && opts.openerTabId) tab.openerTabId=opts.openerTabId;
  state.tabs.set(tab.id,tab);
  activateTab(tab.id);
  if(url&&url!=='about:blank')tab.navigate(url,'GET',null,true);
  updateTabCount();
  renderChromeTabStrip();
  if(DOM.tabSwitcher.classList.contains('on'))renderTabSwitcher();
  saveTabs();
  return tab;
}
function activateTab(id){
  const tab=state.tabs.get(id);
  if(!tab)return;
  state.activeTabId=id;
  tab.activate();
  if(window.PB && PB.SplitView && PB.SplitView.active) PB.SplitView.render();
  updateTabCount();
  renderTabSwitcher();
  saveTabs();
}
function closeTab(id){
  const tab=state.tabs.get(id);
  if(!tab)return;
  const ids=Array.from(state.tabs.keys());
  const idx=ids.indexOf(id);
  tab.close();
  state.tabs.delete(id);
  if(state.activeTabId===id){
    const remaining=ids.filter(x=>x!==id);
    if(remaining.length>0)activateTab(remaining[Math.min(idx,remaining.length-1)]);
    else newTab();
  }
  updateTabCount();
  renderChromeTabStrip();
  if(DOM.tabSwitcher.classList.contains('on'))renderTabSwitcher();
  saveTabs();
}
function getActiveTab(){return state.tabs.get(state.activeTabId);}
function updateTabCount(){
  const n=state.tabs.size;
  DOM.tabCountBtn.textContent=String(n);
  if(DOM.navTabsBadge)DOM.navTabsBadge.textContent=String(n);
}

function isSandboxContainerUrl(u){
  if(!u)return true;
  const s=String(u).trim();
  if(!s||s==='about:blank'||/^(about:|blob:|data:|javascript:)/i.test(s))return true;
  if(/usercontent\.goog/i.test(s))return true;
  try{
    const parsed=new URL(s);
    if(location.hostname&&parsed.hostname===location.hostname)return true;
  }catch(_){}
  return false;
}
function recoverUrlFromSandboxLeak(leakedUrl,currentTabUrl){
  try{
    if(typeof extractEmbeddedHttp==='function'){
      const emb=extractEmbeddedHttp(leakedUrl);
      if(emb && !isSandboxContainerUrl(emb)) return emb;
    }
    if(!currentTabUrl||isSandboxContainerUrl(currentTabUrl))return '';
    const parsed=new URL(String(leakedUrl).replace(/^blob:/i,''));
    const cleanPath=parsed.pathname.replace(/^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?/i,'/');
    if((cleanPath==='/'||!cleanPath)&&!parsed.search&&!parsed.hash)return '';
    return new URL(cleanPath+parsed.search+parsed.hash,currentTabUrl).href;
  }catch(_){return '';}
}
function saveTabs(){
  if(state.incognito)return;
  const list=Array.from(state.tabs.values());
  const activeIdx=Math.max(0,list.findIndex(t=>t.id===state.activeTabId));
  const serializedTabs=list.map(t=>({
    profileId:t.profileId||'default',
    url:isSandboxContainerUrl(t.url)?'about:blank':t.url,
    title:isSandboxContainerUrl(t.url)?'New Tab':t.title,
    history:(t.history||[]).filter(h=>h&&h.url&&!isSandboxContainerUrl(h.url)).slice(-30),
    histIdx:t.histIdx
  }));
  store.set('tabs',serializedTabs);
  store.set('tabsActiveIdx',activeIdx);
  store.set('s.zoom',state.zoom);
}
function unwrapBrowserUrl(raw){
  let s=String(raw||'').trim();
  if(!s) return '';
  const pick=function(rest){
    if(!rest) return '';
    try{ rest=decodeURIComponent(rest); }catch(_){}
    rest=rest.replace(/^[a-z0-9]{6,12}\//i,'');
    try{ rest=decodeURIComponent(rest); }catch(_){}
    const emb=rest.match(/https?:\/\/(?:(?!https?:\/\/)\S)+/i);
    if(emb) return emb[0].replace(/[),.;]+$/,'');
    if(/^https?:\/\//i.test(rest)) return rest;
    return '';
  };
  try{
    const u=new URL(s, location.href);
    const ctrl=window.PB && PB.ScramjetSW && PB.ScramjetSW.controller;
    const pfx=ctrl && ctrl.prefix;
    if(pfx && u.pathname.indexOf(pfx)===0){
      const got=pick(u.pathname.slice(pfx.length)+u.search+u.hash);
      if(got) return got;
    }
    const marker='/scramjet/';
    const i=u.pathname.indexOf(marker);
    if(i>=0){
      const got=pick(u.pathname.slice(i+marker.length)+u.search+u.hash);
      if(got) return got;
    }
  }catch(_){}
  return s;
}
function restoreTabs(fromUser){
  if(!fromUser){
    try{ store.set('tabs', []); store.set('tabsActiveIdx', 0); }catch(_){}
    if(!state.tabs.size) newTab();
    return;
  }
  if(Array.isArray(state.history)){
    const cleanedHist=state.history.filter(h=>h&&h.url&&!isSandboxContainerUrl(h.url));
    if(cleanedHist.length!==state.history.length){
      state.history=cleanedHist;
      store.set('h',state.history);
    }
  }
  const savedZoom=store.get('s.zoom',100);
  if(savedZoom)state.zoom=savedZoom;
  const saved=store.get('tabs',null);
  if(!saved||!saved.length){newTab();return;}
  saved.forEach(t=>{
    const validUrl=(t&&t.url&&!isSandboxContainerUrl(t.url))?t.url:'about:blank';
    const tab=new Tab({profileId:(t&&t.profileId)||'default'});
    state.tabs.set(tab.id,tab);
    if(Array.isArray(t.history)&&t.history.length){
      tab.history=t.history.filter(h=>h&&h.url&&!isSandboxContainerUrl(h.url));
      tab.histIdx=typeof t.histIdx==='number'?Math.min(t.histIdx,tab.history.length-1):(tab.history.length-1);
    }
    if(validUrl!=='about:blank'){
      tab.title=t.title||validUrl;
      const cached=WasmDB.ready?WasmDB.getCache(validUrl, 7*24*3600*1000):null;
      if(cached&&cached.body&&!/cannot process the request because it is malformed|Your request has been blocked by network security|Blocked by network security|whoa there, pardner/i.test(cached.body)){
        tab.bfCache.set(validUrl,{fullHtml:cached.body,title:tab.title,ts:Date.now()});
        if(!tab.history.length){tab.history=[{url:validUrl,method:'GET',body:null}];tab.histIdx=0;}
        tab.restoreFromBfCache(validUrl);
      }else{
        tab.navigate(validUrl,'GET',null,!tab.history.length);
      }
    }
  });
  updateTabCount();
  renderChromeTabStrip();
  const idx=store.get('tabsActiveIdx',saved.length-1);
  const ids=Array.from(state.tabs.keys());
  if(ids[idx])activateTab(ids[idx]);
  else if(ids[0])activateTab(ids[0]);
}
window.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saveTabs();});
window.addEventListener('pagehide',()=>saveTabs());

function applyZoom(pct){
  state.zoom=Math.max(50,Math.min(200,pct));
  const lbl=$('#zoom-val-label');
  if(lbl)lbl.textContent=state.zoom+'%';
  const tab=getActiveTab();
  if(tab&&tab.iframe){
    const s=state.zoom/100;
    if(s===1){
      tab.iframe.style.transform='';
      tab.iframe.style.width='100%';
      tab.iframe.style.height='100%';
    }else{
      tab.iframe.style.transform=`scale(${s})`;
      tab.iframe.style.width=(100/s)+'%';
      tab.iframe.style.height=(100/s)+'%';
    }
  }
}
$('#zoom-in-btn').onclick=()=>applyZoom(state.zoom+10);
$('#zoom-out-btn').onclick=()=>applyZoom(state.zoom-10);
$('#zoom-reset-btn').onclick=()=>applyZoom(100);
