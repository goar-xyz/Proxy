"use strict";

/* ===================== MODULE: PB.AskGemini (Chrome Gemini Nano + Direct Google AI Mode udm=50 Fetch, No Iframe) ===================== */
PB.register('AskGemini', {
  openState: false,
  messages: [],
  busy: false,

  toggle(force){
    const panel = document.getElementById('gemini-panel');
    if(!panel) return;
    this.openState = (typeof force === 'boolean') ? force : !this.openState;
    panel.classList.toggle('on', this.openState);
    document.body.classList.toggle('gemini-open', this.openState);
    const btn = document.getElementById('ask-gemini-btn');
    if(btn) btn.classList.toggle('active', this.openState);
    if(this.openState){
      this.refreshContextChip();
      const inp = document.getElementById('gemini-input');
      if(inp) setTimeout(() => inp.focus(), 60);
    }
  },

  getPageContext(){
    const tab = (typeof getActiveTab === 'function') ? getActiveTab() : null;
    if(!tab || tab.url === 'about:blank'){
      return { url: 'New Tab', title: 'New Tab', text: '', selection: '' };
    }
    let text = '';
    let selection = '';
    try{
      if(tab.webView && typeof tab.webView.getSelectedText === 'function'){
        selection = tab.webView.getSelectedText() || '';
      }
      const doc = tab.iframe && (tab.iframe.contentDocument || (tab.iframe.contentWindow && tab.iframe.contentWindow.document));
      if(doc && doc.body){
        const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';
        const headings = Array.from(doc.querySelectorAll('h1,h2,h3')).slice(0, 12).map(h => (h.innerText || h.textContent || '').trim()).filter(Boolean).join(' | ');
        const bodyTxt = (window.PB && PB.PageTools && PB.PageTools.extractMainText) ? PB.PageTools.extractMainText(doc) : String(doc.body.innerText || doc.body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 6000);
        text = [metaDesc ? ('Description: ' + metaDesc) : '', headings ? ('Headings: ' + headings) : '', bodyTxt].filter(Boolean).join('\n').slice(0, 6500);
      }
    }catch(_){}
    if(!text && tab.bfCache && tab.bfCache.has(tab.url)){
      const raw = (tab.bfCache.get(tab.url) || {}).fullHtml || '';
      text = raw.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 6500);
    }
    return { url: tab.url, title: tab.title || tab.url, text, selection };
  },

  refreshContextChip(){
    const el = document.getElementById('gemini-page-chip');
    if(!el) return;
    const ctx = this.getPageContext();
    el.textContent = ctx.url === 'New Tab' ? 'Current tab' : (ctx.title || ctx.url).slice(0, 42);
    el.title = ctx.url;
  },

  appendMsg(role, text){
    const list = document.getElementById('gemini-messages');
    if(!list) return null;
    const empty = document.getElementById('gemini-empty');
    if(empty) empty.style.display = 'none';
    const div = document.createElement('div');
    div.className = 'gemini-msg ' + (role === 'user' ? 'user' : 'assistant');
    div.textContent = text;
    list.appendChild(div);
    list.scrollTop = list.scrollHeight;
    return div;
  },

  extractGoogleAiText(rawHtml){
    if(!rawHtml) return '';
    let cleaned = String(rawHtml);
    // Strip XSSI prefix if async endpoint returns )]}'
    cleaned = cleaned.replace(/^\)\]\}'\s*\n?/, '');
    const doc = new DOMParser().parseFromString(cleaned, 'text/html');
    doc.querySelectorAll('script,style,noscript,svg,header,footer,nav').forEach(el => el.remove());

    const selectors = [
      '.Y3BBE', '.WaaZC', '.LT6XE', '.mNme1d', '.p8Jhnd',
      '[data-attrid*="ai" i]', '[data-mg-cp]', '[data-al]'
    ];
    for(const sel of selectors){
      const nodes = Array.from(doc.querySelectorAll(sel));
      if(nodes.length){
        const txt = nodes.map(n => (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim()).filter(t => t.length > 12).join('\n\n');
        if(txt.length > 30) return txt.slice(0, 4000);
      }
    }

    const rso = doc.querySelector('#rso, #center_col, main');
    if(rso){
      const blocks = Array.from(rso.querySelectorAll('p, li, div[role="heading"], span'))
        .map(n => (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(t => t.length > 25 && !/^https?:\/\//i.test(t));
      const dedup = [];
      for(const b of blocks){
        if(!dedup.some(x => x.includes(b) || b.includes(x))) dedup.push(b);
        if(dedup.length >= 8) break;
      }
      if(dedup.length) return dedup.join('\n\n').slice(0, 4000);
    }
    return '';
  },

  async fetchGoogleAiMode(queryText){
    const pid = (typeof state !== 'undefined' && state.activeProfileId) || 'default';
    const cookieList = (window.PB && PB.Profiles) ? PB.Profiles.getCookies(pid) : (typeof state !== 'undefined' ? state.cookieJar : []);
    const targetUrl = 'https://www.google.com/search?udm=50&ie=UTF-8&q=' + encodeURIComponent(String(queryText || '').slice(0, 1800));
    const res = await workerFetch(targetUrl, {
      method: 'GET',
      profileId: pid,
      cookieList,
      cookies: true,
      referer: 'https://www.google.com/'
    });
    const html = (res && res.body) || '';
    let answer = this.extractGoogleAiText(html);

    // Follow Google AI Mode async endpoint (/async/folwr or /async/ai_overview) if present in SSR HTML
    if(!answer && html){
      const m = html.match(/\/async\/(?:folwr|ai_overview|gws)[^"'\\<\s]+/i);
      if(m && m[0]){
        const asyncUrl = 'https://www.google.com' + m[0].replace(/\\u003d/g, '=').replace(/\\u0026/g, '&').replace(/&amp;/g, '&');
        const res2 = await workerFetch(asyncUrl, {
          method: 'GET',
          profileId: pid,
          cookieList,
          cookies: true,
          referer: targetUrl
        }).catch(() => null);
        if(res2 && res2.body){
          answer = this.extractGoogleAiText(res2.body);
        }
      }
    }
    return answer;
  },

  async askBuiltInNano(sysPrompt, q){
    try{
      if(typeof LanguageModel !== 'undefined' && typeof LanguageModel.create === 'function'){
        const avail = typeof LanguageModel.availability === 'function' ? await LanguageModel.availability() : 'available';
        if(avail && avail !== 'unavailable'){
          const session = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: sysPrompt }] });
          const res = await session.prompt(q);
          if(session.destroy) session.destroy();
          return String(res || '').trim();
        }
      }
      if(window.ai && window.ai.languageModel && typeof window.ai.languageModel.create === 'function'){
        const session = await window.ai.languageModel.create({ systemPrompt: sysPrompt });
        const res = await session.prompt(q);
        if(session.destroy) session.destroy();
        return String(res || '').trim();
      }
    }catch(_){}
    return '';
  },

  async ask(promptText){
    const q = String(promptText || '').trim();
    if(!q || this.busy) return;
    this.busy = true;
    const ctx = this.getPageContext();
    this.refreshContextChip();
    this.appendMsg('user', q);
    const thinkingEl = this.appendMsg('assistant', 'Thinking…');

    const sysPrompt = `You are Gemini inside Chrome. Answer concisely, accurately, and directly based on the user's open webpage.\nCurrent tab: ${ctx.title} (${ctx.url})\n${ctx.selection ? 'Selected text: ' + ctx.selection + '\n' : ''}${ctx.text ? 'Visible page content:\n' + ctx.text.slice(0, 6000) : ''}`;
    let answer = await this.askBuiltInNano(sysPrompt, q);

    if(!answer){
      try{
        const aiQuery = ctx.url && ctx.url !== 'New Tab'
          ? `${q} ${ctx.url}${ctx.selection ? ' ' + ctx.selection.slice(0, 300) : ''}`
          : q;
        answer = await this.fetchGoogleAiMode(aiQuery);
      }catch(e){
        answer = 'Unable to reach Google AI Mode: ' + String((e && e.message) || e);
      }
    }

    if(!answer){
      answer = 'Google AI Mode did not return a text summary for this query. Try rephrasing or signing in to Google in this profile.';
    }

    this.messages.push({ role: 'user', text: q }, { role: 'model', text: answer });
    if(thinkingEl) thinkingEl.textContent = answer;
    const list = document.getElementById('gemini-messages');
    if(list) list.scrollTop = list.scrollHeight;
    this.busy = false;
  },

  init(){
    const btn = document.getElementById('ask-gemini-btn');
    const closeBtn = document.getElementById('gemini-close-btn');
    const form = document.getElementById('gemini-form');
    const inp = document.getElementById('gemini-input');
    const clearBtn = document.getElementById('gemini-clear-btn');
    if(btn) btn.addEventListener('click', () => this.toggle());
    if(closeBtn) closeBtn.addEventListener('click', () => this.toggle(false));
    const emptyTpl = document.getElementById('gemini-empty')?.outerHTML || '<div id="gemini-empty" class="gemini-empty"><div class="gemini-empty-title">Ask Gemini</div></div>';
    if(clearBtn) clearBtn.addEventListener('click', () => {
      this.messages = [];
      const list = document.getElementById('gemini-messages');
      if(list) list.innerHTML = emptyTpl;
    });
    if(form && inp){
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = inp.value.trim();
        if(!v) return;
        inp.value = '';
        this.ask(v);
      });
    }
    const msgList = document.getElementById('gemini-messages');
    if(msgList){
      msgList.addEventListener('click', (e) => {
        const ch = e.target.closest('.gemini-chip');
        if(!ch) return;
        const p = ch.getAttribute('data-prompt');
        if(p) this.ask(p);
      });
    }
    const enabled = store.get('s.gemini_on', true);
    if(btn) btn.style.display = enabled ? '' : 'none';
  }
});
