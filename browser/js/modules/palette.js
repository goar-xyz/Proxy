"use strict";

/* ===================== MODULE: PB.Palette (Command Palette — Ctrl+K / Cmd+K) ===================== */
PB.register('Palette', {
  isOpen: false,
  selectedIdx: 0,
  items: [],

  open(){
    const el = document.getElementById('cmd-palette');
    const inp = document.getElementById('cp-input');
    if(!el || !inp) return;
    this.isOpen = true;
    el.classList.add('on');
    inp.value = '';
    this.filter('');
    setTimeout(() => inp.focus(), 20);
  },

  close(){
    const el = document.getElementById('cmd-palette');
    if(el) el.classList.remove('on');
    this.isOpen = false;
  },

  buildCommands(){
    const cmds = [
      { label: 'New Tab', tag: 'Action', run: () => newTab() },
      { label: 'Toggle Split View (Side-by-Side Tabs)', tag: 'Layout', run: () => PB.SplitView.toggle() },
      { label: 'Toggle Dark / Light Theme', tag: 'Appearance', run: () => { state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark'; store.set('s.theme', state.settings.theme); applyTheme(); PB.Sync.broadcast('theme', state.settings.theme); } },
      { label: 'Toggle Incognito Mode', tag: 'Privacy', run: () => { state.incognito = !state.incognito; applyTheme(); } },
      { label: 'Share / Export Browser Sync Snapshot', tag: 'Sync', run: () => PB.Sync.shareSyncSnapshot() },
      { label: 'Test WebGPU Compute Pipeline', tag: 'GPU', run: () => { openSettings(); document.getElementById('webgpu-test-btn')?.click(); } },
      { label: 'Clear Browser Cache', tag: 'Data', run: () => FreshSessionCacheEngine.clearCache({ isFreshSession: false }) },
      { label: 'Print Active Page', tag: 'Page', run: () => { const t = getActiveTab(); if(t && t.webView) t.webView.printCurrentPage(); } },
      { label: 'Open Cookie-Editor', tag: 'Tools', run: () => openCookies() },
      { label: 'Open Location & Map Studio', tag: 'Tools', run: () => LocationStudio.open() }
    ];
    state.tabs.forEach(t => {
      cmds.push({ label: `Switch to Tab: ${t.title || t.url}`, tag: 'Tab', run: () => activateTab(t.id) });
    });
    state.bookmarks.slice(0, 12).forEach(b => {
      cmds.push({ label: b.title || b.url, tag: 'Bookmark', run: () => { const t = getActiveTab(); if(t) t.navigate(b.url); } });
    });
    return cmds;
  },

  filter(q){
    const query = String(q || '').trim().toLowerCase();
    const all = this.buildCommands();
    this.items = query ? all.filter(c => c.label.toLowerCase().includes(query) || c.tag.toLowerCase().includes(query)) : all;
    this.selectedIdx = 0;
    this.render();
  },

  render(){
    const list = document.getElementById('cp-list');
    if(!list) return;
    if(!this.items.length){
      list.innerHTML = '<div class="cp-item" style="color:var(--text-2);cursor:default">No matching commands</div>';
      return;
    }
    list.innerHTML = this.items.slice(0, 16).map((it, idx) =>
      `<div class="cp-item${idx === this.selectedIdx ? ' sel' : ''}" data-cp-idx="${idx}"><span>${escapeHtml(it.label)}</span><span class="cp-tag">${escapeHtml(it.tag)}</span></div>`
    ).join('');
    list.querySelectorAll('[data-cp-idx]').forEach(el => {
      el.onclick = () => {
        const item = this.items[Number(el.dataset.cpIdx)];
        this.close();
        if(item && item.run) item.run();
      };
    });
  },

  initUI(){
    const overlay = document.getElementById('cmd-palette');
    const inp = document.getElementById('cp-input');
    if(overlay) overlay.addEventListener('click', (e) => { if(e.target === overlay) this.close(); });
    if(inp){
      inp.addEventListener('input', () => this.filter(inp.value));
      inp.addEventListener('keydown', (e) => {
        if(e.key === 'Escape'){ this.close(); }
        else if(e.key === 'ArrowDown'){ e.preventDefault(); this.selectedIdx = Math.min(this.items.length - 1, this.selectedIdx + 1); this.render(); }
        else if(e.key === 'ArrowUp'){ e.preventDefault(); this.selectedIdx = Math.max(0, this.selectedIdx - 1); this.render(); }
        else if(e.key === 'Enter'){
          e.preventDefault();
          const item = this.items[this.selectedIdx];
          this.close();
          if(item && item.run) item.run();
        }
      });
    }
    document.addEventListener('keydown', (e) => {
      if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){
        e.preventDefault();
        if(this.isOpen) this.close(); else this.open();
      }
    });
  }
});
