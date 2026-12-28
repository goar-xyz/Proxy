"use strict";

/* ===================== MODULE: PB.PopupManager (In-Browser Chrome Popup Windows for OAuth & window.open) ===================== */
PB.register('PopupManager', {
  popups: new Map(),
  activePopupId: null,

  isPopupRequest(url, targetName, windowFeatures){
    const feat = String(windowFeatures || '').trim();
    const tgt = String(targetName || '').trim().toLowerCase();
    if(feat && /(?:width|height|left|top|popup)\s*=/i.test(feat)) return true;
    if(tgt && tgt !== '_blank' && tgt !== '_self' && tgt !== '_parent' && tgt !== '_top') return true;
    if(/accounts\.google\.com|\/oauth|\/authorize|\/login\/oauth|appleid\.apple\.com|login\.microsoftonline\.com/i.test(String(url || ''))) return true;
    return false;
  },

  open(url, opts = {}){
    const popupId = opts.popupId || ('popup_' + Math.random().toString(36).slice(2, 10));
    const profileId = opts.profileId || (typeof state !== 'undefined' && state.activeProfileId) || 'default';
    const openerTabId = opts.openerTabId || null;

    if(this.popups.has(popupId)){
      const existing = this.popups.get(popupId);
      if(url && !/^about:blank$/i.test(url)) this.navigate(popupId, url);
      this.focus(popupId);
      return existing;
    }

    const modal = document.getElementById('pb-popup-modal');
    const host = document.getElementById('pb-popup-frame-host');
    if(!modal || !host){
      if(typeof newTab === 'function') return newTab(url, { openerTabId, profileId });
      return null;
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'pb-popup-iframe-' + popupId;
    iframe.className = 'pb-popup-iframe';
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('allow', 'accelerometer; autoplay; camera; clipboard-read; clipboard-write; encrypted-media; fullscreen; geolocation; identity-credentials-get; microphone; payment; publickey-credentials-create; publickey-credentials-get; storage-access');
    host.appendChild(iframe);

    const rec = {
      popupId,
      profileId,
      openerTabId,
      iframe,
      url: url || 'about:blank',
      title: 'Loading…',
      fetchId: 0
    };
    this.popups.set(popupId, rec);
    this.focus(popupId);

    if(url && !/^about:blank$/i.test(url)){
      this.navigate(popupId, url);
    }else{
      this.updateHeader(rec);
    }
    return rec;
  },

  focus(popupId){
    const rec = this.popups.get(popupId);
    const modal = document.getElementById('pb-popup-modal');
    if(!rec || !modal) return;
    this.activePopupId = popupId;
    this.popups.forEach((p, id) => { p.iframe.style.display = (id === popupId) ? 'block' : 'none'; });
    modal.classList.add('on');
    this.updateHeader(rec);
  },

  updateHeader(rec){
    const titleEl = document.getElementById('pb-popup-title');
    const urlEl = document.getElementById('pb-popup-url');
    const profEl = document.getElementById('pb-popup-profile');
    if(titleEl) titleEl.textContent = rec.title || 'Popup Window';
    if(urlEl) urlEl.textContent = rec.url || 'about:blank';
    if(profEl && window.PB && PB.Profiles){
      const p = PB.Profiles.get(rec.profileId);
      profEl.textContent = p.name;
      profEl.style.borderColor = p.color;
    }
  },

  async navigate(popupId, rawUrl, method = 'GET', body = null){
    const rec = this.popups.get(popupId);
    if(!rec) return;
    const url = (typeof normalizeUrl === 'function') ? normalizeUrl(rawUrl) : rawUrl;
    rec.url = url;
    try{ rec.title = new URL(url).hostname; }catch(_){ rec.title = url; }
    this.updateHeader(rec);

    try{
      const res = await workerFetch(url, {
        method: method || 'GET',
        body: body || null,
        profileId: rec.profileId,
        cookieList: (window.PB && PB.Profiles) ? PB.Profiles.getCookies(rec.profileId) : state.cookieJar,
        cookies: state.settings.cookies,
        referer: url
      });
      const finalUrl = (res && res.finalUrl) || url;
      rec.url = finalUrl;
      const rawHtml = (res && res.body) || '';
      const tm = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(rawHtml);
      if(tm && tm[1]) rec.title = tm[1].trim();
      this.updateHeader(rec);

      const processed = (typeof preparePageHtml === 'function')
        ? await preparePageHtml(rawHtml, finalUrl, rec.profileId)
        : rawHtml;
      rec.iframe.srcdoc = processed;
    }catch(err){
      rec.iframe.srcdoc = `<!DOCTYPE html><html><body style="font-family:system-ui;background:#202124;color:#e8eaed;padding:28px;text-align:center"><h3>Popup failed to load</h3><p style="color:#9aa0a6;font-size:13px">${escapeHtml(String(err && err.message || err))}</p></body></html>`;
    }
  },

  promoteToTab(popupId){
    const pid = popupId || this.activePopupId;
    const rec = this.popups.get(pid);
    if(!rec) return;
    const url = rec.url;
    const profileId = rec.profileId;
    const openerTabId = rec.openerTabId;
    this.close(pid);
    if(typeof newTab === 'function' && url && url !== 'about:blank'){
      newTab(url, { profileId, openerTabId });
    }
  },

  close(popupId){
    const pid = popupId || this.activePopupId;
    const rec = this.popups.get(pid);
    if(!rec) return;
    try{ rec.iframe.remove(); }catch(_){}
    this.popups.delete(pid);
    if(this.popups.size > 0){
      const nextId = Array.from(this.popups.keys()).pop();
      this.focus(nextId);
    }else{
      this.activePopupId = null;
      const modal = document.getElementById('pb-popup-modal');
      if(modal) modal.classList.remove('on');
    }
  },

  init(){
    const closeBtn = document.getElementById('pb-popup-close');
    const popoutBtn = document.getElementById('pb-popup-tab-btn');
    const modal = document.getElementById('pb-popup-modal');
    if(closeBtn) closeBtn.addEventListener('click', () => this.close());
    if(popoutBtn) popoutBtn.addEventListener('click', () => this.promoteToTab());
    if(modal) modal.addEventListener('click', (e) => { if(e.target === modal) this.close(); });
  }
});
