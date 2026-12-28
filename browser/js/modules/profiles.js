"use strict";

/* ===================== MODULE: PB.Profiles (Isolated Multi-Login Browser Containers) ===================== */
PB.register('Profiles', {
  DEFAULTS: [
    { id: 'default', name: 'Default', icon: '', color: '#8ab4f8', builtin: true },
    { id: 'work', name: 'Work', icon: '', color: '#81c995', builtin: true },
    { id: 'personal', name: 'Personal', icon: '', color: '#f28b82', builtin: true }
  ],
  PALETTE: ['#8ab4f8', '#81c995', '#f28b82', '#fdd663', '#c58af9', '#78d9ec', '#fcad70'],
  ICONS: [''],

  list(){
    const saved = store.get('pb.profiles', null);
    if(Array.isArray(saved) && saved.length){
      const hasDef = saved.some(p => p && p.id === 'default');
      return hasDef ? saved : [this.DEFAULTS[0]].concat(saved);
    }
    store.set('pb.profiles', this.DEFAULTS);
    return this.DEFAULTS.slice();
  },

  get(id){
    const pid = id || 'default';
    return this.list().find(p => p.id === pid) || this.DEFAULTS[0];
  },

  getActiveId(){
    return (typeof state !== 'undefined' && state.activeProfileId) ? state.activeProfileId : store.get('pb.activeProfileId', 'default');
  },

  getActive(){
    return this.get(this.getActiveId());
  },

  cookieStoreKey(profileId){
    const pid = profileId || 'default';
    return pid === 'default' ? 'cj' : ('cj.' + pid);
  },

  storageKey(kind, profileId, origin){
    const pid = profileId || 'default';
    const prefix = pid === 'default' ? ('sj.' + kind + '.') : ('sj.' + kind + '.' + pid + '.');
    return prefix + String(origin || '');
  },

  getCookies(profileId){
    const key = this.cookieStoreKey(profileId);
    const list = store.get(key, []);
    return Array.isArray(list) ? list : [];
  },

  setCookies(profileId, cookies){
    const pid = profileId || 'default';
    const clean = Array.isArray(cookies) ? cookies : [];
    store.set(this.cookieStoreKey(pid), clean);
    if(typeof state !== 'undefined' && pid === (state.activeProfileId || 'default')){
      state.cookieJar = clean;
    }
    return clean;
  },

  getFingerprint(profileId){
    const pid = profileId || 'default';
    if(PB.Fingerprint && typeof PB.Fingerprint.getForProfile === 'function'){
      return PB.Fingerprint.getForProfile(pid);
    }
    return PB.Fingerprint ? PB.Fingerprint.getActive() : null;
  },

  setActive(profileId){
    const p = this.get(profileId);
    if(typeof state !== 'undefined'){
      state.activeProfileId = p.id;
      state.cookieJar = this.getCookies(p.id);
    }
    store.set('pb.activeProfileId', p.id);
    this.renderUI();
    return p;
  },

  create(name, icon, color){
    const cleanName = String(name || '').trim().slice(0, 28);
    if(!cleanName) return null;
    const list = this.list();
    const idx = list.length;
    const id = 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const prof = {
      id,
      name: cleanName,
      icon: '',
      color: color || this.PALETTE[idx % this.PALETTE.length],
      builtin: false
    };
    list.push(prof);
    store.set('pb.profiles', list);
    this.getFingerprint(id);
    this.renderUI();
    return prof;
  },

  remove(profileId){
    if(!profileId || profileId === 'default') return false;
    const list = this.list().filter(p => p.id !== profileId);
    store.set('pb.profiles', list);
    try{
      localStorage.removeItem(this.cookieStoreKey(profileId));
      localStorage.removeItem('pb.fp.' + profileId);
      const lsPrefix = 'sj.ls.' + profileId + '.';
      const ssPrefix = 'sj.ss.' + profileId + '.';
      Object.keys(localStorage).forEach(k => {
        if(k.startsWith(lsPrefix) || k.startsWith(ssPrefix)) localStorage.removeItem(k);
      });
    }catch(_){}
    if(typeof state !== 'undefined' && state.tabs){
      state.tabs.forEach(t => {
        if(t.profileId === profileId) t.profileId = 'default';
      });
      if(state.activeProfileId === profileId) this.setActive('default');
    }
    if(typeof renderChromeTabStrip === 'function') renderChromeTabStrip();
    this.renderUI();
    return true;
  },

  renderUI(){
    const dot = document.getElementById('menu-prof-dot');
    const lbl = document.getElementById('menu-prof-label');
    const listEl = document.getElementById('toolbar-profile-list');
    const activeTab = (typeof getActiveTab === 'function') ? getActiveTab() : null;
    const activePid = (activeTab && activeTab.profileId) ? activeTab.profileId : this.getActiveId();
    const cur = this.get(activePid);
    if(dot) dot.style.background = cur.color || '#8ab4f8';
    if(lbl) lbl.textContent = cur.name;
    if(!listEl) return;

    listEl.innerHTML = '';
    this.list().forEach(p => {
      const isAct = p.id === cur.id;
      const cookieCount = this.getCookies(p.id).length;
      const fp = this.getFingerprint(p.id);
      const fpDesc = (PB.Fingerprint && PB.Fingerprint.describe) ? PB.Fingerprint.describe(fp) : '';
      const tabCount = (typeof state !== 'undefined' && state.tabs)
        ? Array.from(state.tabs.values()).filter(t => (t.profileId || 'default') === p.id).length
        : 0;
      const row = document.createElement('div');
      row.className = 'proxy-option' + (isAct ? ' active' : '');
      row.innerHTML = `<span style="width:10px;height:10px;border-radius:50%;background:${escapeAttr(p.color)};flex-shrink:0"></span>
        <div class="meta">
          <div class="country">${escapeHtml(p.name)}</div>
          <div class="city">${tabCount} tab${tabCount===1?'':'s'} · ${cookieCount} cookie${cookieCount===1?'':'s'}</div>
          ${fpDesc ? `<div class="city" style="opacity:.78;font-size:10px">${escapeHtml(fpDesc)}</div>` : ''}
        </div>
        <div style="display:flex;gap:4px;align-items:center">
          <button type="button" class="prof-fp-btn" title="New unique fingerprint" style="background:var(--surface-2);border:1px solid var(--border);color:var(--text);border-radius:6px;padding:2px 5px;font-size:11px;cursor:pointer">New ID</button>
          <button type="button" class="prof-newtab-btn" title="Open new tab in ${escapeAttr(p.name)}" style="background:var(--surface-2);border:1px solid var(--border);color:var(--text);border-radius:6px;padding:2px 6px;font-size:11px;cursor:pointer">+ Tab</button>
          ${!p.builtin ? '<button type="button" class="prof-del-btn" title="Delete profile" style="background:transparent;border:0;color:var(--text-2);cursor:pointer;font-size:13px;padding:2px 4px">×</button>' : ''}
        </div>`;
      row.addEventListener('click', (e) => {
        if(e.target.closest('.prof-fp-btn')){
          e.stopPropagation();
          if(PB.Fingerprint && PB.Fingerprint.regenerateForProfile) PB.Fingerprint.regenerateForProfile(p.id);
          this.renderUI();
          return;
        }
        if(e.target.closest('.prof-newtab-btn')){
          e.stopPropagation();
          this.setActive(p.id);
          if(typeof newTab === 'function') newTab('about:blank', { profileId: p.id });
          if(typeof closeMenu === 'function') closeMenu();
          return;
        }
        if(e.target.closest('.prof-del-btn')){
          e.stopPropagation();
          this.remove(p.id);
          return;
        }
        this.setActive(p.id);
        const tab = (typeof getActiveTab === 'function') ? getActiveTab() : null;
        if(tab && tab.url === 'about:blank'){
          tab.profileId = p.id;
          if(typeof saveTabs === 'function') saveTabs();
          if(typeof renderChromeTabStrip === 'function') renderChromeTabStrip();
        }else if(typeof newTab === 'function'){
          newTab('about:blank', { profileId: p.id });
        }
        if(typeof closeMenu === 'function') closeMenu();
      });
      listEl.appendChild(row);
    });
  },

  init(){
    if(typeof state !== 'undefined'){
      const pid = store.get('pb.activeProfileId', 'default');
      state.activeProfileId = this.get(pid).id;
      state.cookieJar = this.getCookies(state.activeProfileId);
    }
    const toggleBtn = document.getElementById('menu-profile-toggle');
    const panel = document.getElementById('menu-profile-panel');
    const addBtn = document.getElementById('tprof-add-btn');
    if(toggleBtn && panel){
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = panel.style.display !== 'none';
        panel.style.display = open ? 'none' : 'block';
        if(!open) this.renderUI();
      });
    }
    if(addBtn){
      addBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if(typeof showDialog === 'function'){
          const res = await showDialog({
            title: 'New Login Profile',
            message: 'Create an isolated container with its own cookies, storage, and fingerprint.',
            fields: [{ placeholder: 'Profile name (e.g. Account 2, Work, Shopping)' }],
            confirmText: 'Create'
          });
          if(res && res[0]){
            const created = this.create(res[0]);
            if(created){
              this.setActive(created.id);
              if(typeof newTab === 'function') newTab('about:blank', { profileId: created.id });
              if(typeof closeMenu === 'function') closeMenu();
            }
          }
        }
      });
    }
    this.renderUI();
  }
});
