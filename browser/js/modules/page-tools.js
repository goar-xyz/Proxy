"use strict";

/* ===================== MODULE: PB.PageTools (Mark Ad Element Picker, Read Aloud TTS, Force Dark Page, Translate, Page Resources) ===================== */
PB.register('PageTools', {
  speaking: false,

  extractMainText(doc){
    if(!doc || !doc.body) return '';
    try{
      const preferred = doc.querySelector('article, [role="main"], main, .post-content, .article-body, #content');
      const root = preferred || doc.body;
      const blocks = Array.from(root.querySelectorAll('h1,h2,h3,p,li,blockquote,pre'))
        .filter(el => !el.closest('nav,header,footer,aside,[role="navigation"],[aria-hidden="true"]'))
        .map(el => String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(t => t.length > 20);
      if(blocks.length >= 2) return blocks.join('\n\n').slice(0, 7000);
      return String(root.innerText || root.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 7000);
    }catch(_){
      return '';
    }
  },

  getCustomRules(){
    const list = store.get('pb.custom_ad_rules', []);
    return Array.isArray(list) ? list : [];
  },

  addCustomRule(rule){
    const r = String(rule || '').trim();
    if(!r) return;
    const list = this.getCustomRules();
    if(!list.includes(r)){
      list.push(r);
      store.set('pb.custom_ad_rules', list);
    }
    this.applyCustomRulesToTab(typeof getActiveTab === 'function' ? getActiveTab() : null);
  },

  getRulesForHost(hostname){
    const h = String(hostname || '').toLowerCase().replace(/^www\./, '');
    return this.getCustomRules()
      .filter(r => r.includes('##'))
      .map(r => {
        const idx = r.indexOf('##');
        return { host: r.slice(0, idx).toLowerCase().replace(/^www\./, ''), sel: r.slice(idx + 2) };
      })
      .filter(x => x.sel && (!x.host || x.host === h || h.endsWith('.' + x.host)))
      .map(x => x.sel);
  },

  applyCustomRulesToTab(tab){
    if(!tab || !tab.iframe) return;
    try{
      const doc = tab.iframe.contentDocument;
      if(!doc || !tab.url || tab.url === 'about:blank') return;
      const host = new URL(tab.url).hostname;
      const sels = this.getRulesForHost(host);
      if(!sels.length) return;
      let st = doc.getElementById('__pb_custom_ad_css');
      if(!st){
        st = doc.createElement('style');
        st.id = '__pb_custom_ad_css';
        (doc.head || doc.documentElement).appendChild(st);
      }
      st.textContent = sels.join(', ') + ' { display: none !important; }';
    }catch(_){}
  },

  startMarkAd(){
    const tab = typeof getActiveTab === 'function' ? getActiveTab() : null;
    if(!tab || !tab.iframe || tab.url === 'about:blank'){
      showError('Mark Ad', 'Open a webpage first to pick an element to block.');
      return;
    }
    try{
      const doc = tab.iframe.contentDocument;
      const win = tab.iframe.contentWindow;
      if(!doc || !doc.body){ showError('Mark Ad', 'Page is still loading.'); return; }
      if(win.__pbMarkAdActive){ win.__pbExitMarkAd && win.__pbExitMarkAd(); return; }
      win.__pbMarkAdActive = true;

      const rect = doc.createElement('div');
      rect.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #ff5722;background:rgba(255,87,34,0.14);z-index:2147483647;display:none;border-radius:4px';
      const tip = doc.createElement('div');
      tip.style.cssText = 'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);background:#202124;color:#e8eaed;border:1px solid #3c4043;padding:8px 14px;border-radius:999px;font:12px system-ui;z-index:2147483647;box-shadow:0 6px 20px rgba(0,0,0,.45)';
      tip.textContent = 'Tap any ad or element on the page to block it (Esc to cancel)';
      doc.body.appendChild(rect);
      doc.body.appendChild(tip);

      const buildSelector = (el) => {
        const parts = [];
        let cur = el;
        while(cur && cur !== doc.body && parts.length < 4){
          let seg = cur.tagName.toLowerCase();
          if(cur.id){ seg += '#' + CSS.escape(cur.id); parts.unshift(seg); break; }
          if(cur.className && typeof cur.className === 'string'){
            const cls = cur.className.trim().split(/\s+/).filter(c => c && !/^\d+$/.test(c)).slice(0, 2);
            if(cls.length) seg += '.' + cls.map(c => CSS.escape(c)).join('.');
          }
          parts.unshift(seg);
          cur = cur.parentElement;
        }
        return parts.join(' > ');
      };

      const cleanup = () => {
        win.__pbMarkAdActive = false;
        doc.removeEventListener('mousemove', onMove, true);
        doc.removeEventListener('click', onClick, true);
        doc.removeEventListener('keydown', onKey, true);
        rect.remove();
        tip.remove();
      };
      win.__pbExitMarkAd = cleanup;

      const onMove = (e) => {
        const el = doc.elementFromPoint(e.clientX, e.clientY);
        if(!el || el === rect || el === tip || el === doc.body || el === doc.documentElement) return;
        const r = el.getBoundingClientRect();
        rect.style.display = 'block';
        rect.style.top = r.top + 'px';
        rect.style.left = r.left + 'px';
        rect.style.width = r.width + 'px';
        rect.style.height = r.height + 'px';
      };

      const onClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const el = doc.elementFromPoint(e.clientX, e.clientY);
        if(!el || el === rect || el === tip){ cleanup(); return; }
        const sel = buildSelector(el);
        const host = new URL(tab.url).hostname;
        el.style.setProperty('display', 'none', 'important');
        cleanup();
        if(sel){
          PB.PageTools.addCustomRule(host + '##' + sel);
        }
      };

      const onKey = (e) => { if(e.key === 'Escape') cleanup(); };
      doc.addEventListener('mousemove', onMove, true);
      doc.addEventListener('click', onClick, true);
      doc.addEventListener('keydown', onKey, true);
    }catch(err){
      showError('Mark Ad', String(err && err.message || err));
    }
  },

  toggleReadAloud(){
    if(typeof speechSynthesis === 'undefined'){
      showError('Read Aloud', 'Speech synthesis is not supported in this browser.');
      return;
    }
    if(this.speaking || speechSynthesis.speaking){
      speechSynthesis.cancel();
      this.speaking = false;
      const lbl = document.getElementById('tts-check');
      if(lbl) lbl.textContent = '';
      return;
    }
    const ctx = (window.PB && PB.AskGemini) ? PB.AskGemini.getPageContext() : null;
    const text = (ctx && (ctx.selection || ctx.text)) || '';
    if(!text){
      showError('Read Aloud', 'Open an article or webpage with readable text first.');
      return;
    }
    const utt = new SpeechSynthesisUtterance(text.slice(0, 8000));
    utt.rate = 1.0;
    utt.onend = () => {
      this.speaking = false;
      const lbl = document.getElementById('tts-check');
      if(lbl) lbl.textContent = '';
    };
    this.speaking = true;
    const lbl = document.getElementById('tts-check');
    if(lbl) lbl.textContent = 'ON';
    speechSynthesis.speak(utt);
  },

  toggleForceDark(){
    const tab = typeof getActiveTab === 'function' ? getActiveTab() : null;
    if(!tab || !tab.iframe || tab.url === 'about:blank') return;
    try{
      const doc = tab.iframe.contentDocument;
      if(!doc) return;
      const existing = doc.getElementById('__pb_force_dark_css');
      if(existing){ existing.remove(); return; }
      const st = doc.createElement('style');
      st.id = '__pb_force_dark_css';
      st.textContent = 'html{filter:invert(0.92) hue-rotate(180deg) !important;background:#111 !important} img,video,picture,canvas,svg,iframe{filter:invert(1) hue-rotate(180deg) !important}';
      (doc.head || doc.documentElement).appendChild(st);
    }catch(_){}
  },

  translatePage(){
    const tab = typeof getActiveTab === 'function' ? getActiveTab() : null;
    if(!tab || tab.url === 'about:blank') return;
    const lang = (navigator.language || 'en').split('-')[0] || 'en';
    const transUrl = 'https://translate.google.com/translate?sl=auto&tl=' + encodeURIComponent(lang) + '&u=' + encodeURIComponent(tab.url);
    tab.navigate(transUrl, 'GET', null, true);
  },

  inspectResources(){
    const tab = typeof getActiveTab === 'function' ? getActiveTab() : null;
    if(!tab || !tab.iframe || tab.url === 'about:blank'){
      showError('Page Resources', 'Open a webpage first.');
      return;
    }
    try{
      const doc = tab.iframe.contentDocument;
      if(!doc) return;
      const imgs = Array.from(doc.querySelectorAll('img[src]')).map(x => x.getAttribute('src')).filter(Boolean);
      const scripts = Array.from(doc.querySelectorAll('script[src]')).map(x => x.getAttribute('src')).filter(Boolean);
      const styles = Array.from(doc.querySelectorAll('link[rel="stylesheet"][href]')).map(x => x.getAttribute('href')).filter(Boolean);
      const media = Array.from(doc.querySelectorAll('video[src],audio[src],source[src]')).map(x => x.getAttribute('src')).filter(Boolean);
      const summary = [
        `Images: ${imgs.length}`,
        `Scripts: ${scripts.length}`,
        `Stylesheets: ${styles.length}`,
        `Media: ${media.length}`,
        '',
        ...imgs.slice(0, 6).map(u => 'IMG: ' + u),
        ...media.slice(0, 4).map(u => 'MEDIA: ' + u),
        ...scripts.slice(0, 4).map(u => 'JS: ' + u)
      ].join('\n');
      showError('Page Resources', summary);
    }catch(err){
      showError('Page Resources', String(err && err.message || err));
    }
  }
});
