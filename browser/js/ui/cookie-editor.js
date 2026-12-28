"use strict";

const CookieEditorLib = {
  formatJSON(cookies){
    return JSON.stringify(cookies.map(c => ({
      domain: c.hostOnly ? (c.domain||'').replace(/^\./,'') : (c.domain&&c.domain.startsWith('.')?c.domain:'.'+(c.domain||'')),
      expirationDate: c.expires ? Math.floor(c.expires / 1000) : null,
      hostOnly: !!c.hostOnly,
      httpOnly: !!c.httpOnly,
      name: c.name || '',
      path: c.path || '/',
      sameSite: (c.sameSite || 'Lax').toLowerCase(),
      secure: !!c.secure,
      session: !c.expires,
      storeId: null,
      value: String(c.value ?? '')
    })), null, 2);
  },
  parseJSON(rawText, defaultDomain = 'google.com'){
    const data = JSON.parse(rawText);
    let arr = Array.isArray(data) ? data : (data && Array.isArray(data.cookies) ? data.cookies : null);
    if(!arr && data && typeof data === 'object'){
      arr = Object.keys(data).map(k => ({ domain: defaultDomain, name: k, value: String(data[k] ?? '') }));
    }
    if(!arr) throw new Error('JSON must be an array or object of cookies');
    return arr.filter(c => c && c.name).map(c => ({
      domain: String(c.domain || defaultDomain || 'google.com').replace(/^\./, '').toLowerCase(),
      name: String(c.name).trim(),
      value: String(c.value ?? ''),
      path: c.path || '/',
      expires: c.session ? null : (c.expirationDate ? (Number(c.expirationDate) < 1e11 ? Number(c.expirationDate) * 1000 : Number(c.expirationDate)) : (c.expires ? (Number(c.expires) < 1e11 ? Number(c.expires) * 1000 : Number(c.expires)) : null)),
      httpOnly: !!c.httpOnly,
      hostOnly: !!c.hostOnly,
      secure: c.secure !== undefined ? !!c.secure : true,
      sameSite: c.sameSite ? (String(c.sameSite).charAt(0).toUpperCase() + String(c.sameSite).slice(1).toLowerCase()) : 'Lax'
    }));
  },
  formatNetscape(cookies){
    let out = '# Netscape HTTP Cookie File\n';
    cookies.forEach(c => {
      const prefix = c.httpOnly ? '#HttpOnly_' : '';
      const dom = (!c.hostOnly && c.domain && !c.domain.startsWith('.')) ? ('.' + c.domain) : (c.domain || '');
      const includeSub = c.hostOnly ? 'FALSE' : 'TRUE';
      const path = c.path || '/';
      const sec = c.secure ? 'TRUE' : 'FALSE';
      const exp = c.expires ? Math.floor(c.expires / 1000) : 0;
      out += `${prefix}${dom}\t${includeSub}\t${path}\t${sec}\t${exp}\t${c.name || ''}\t${c.value ?? ''}\n`;
    });
    return out;
  },
  parseNetscape(rawText){
    const lines = String(rawText || '').split(/\r?\n/);
    const out = [];
    for(let line of lines){
      let trimmed = line.trim();
      if(!trimmed.length) continue;
      let httpOnly = false;
      if(/^#HttpOnly_/i.test(trimmed)){ httpOnly = true; trimmed = trimmed.replace(/^#HttpOnly_/i, '').trim(); }
      else if(trimmed.startsWith('#')) continue;
      let parts = trimmed.split('\t');
      if(parts.length < 6){
        // Also support space-separated Netscape cookie lines: domain flag path secure expiration name [value]
        const m = /^(\S+)\s+(TRUE|FALSE)\s+(\S+)\s+(TRUE|FALSE)\s+(-?\d+)\s+(\S+)(?:\s+(.*))?$/i.exec(trimmed);
        if(m) parts = [m[1], m[2], m[3], m[4], m[5], m[6], m[7] || ''];
      }
      if(parts.length < 6) continue;
      const name = parts[5].trim();
      if(!name) continue;
      const expSec = parseInt(parts[4].trim(), 10);
      out.push({
        domain: parts[0].trim().replace(/^\./, '').toLowerCase(),
        hostOnly: parts[1].trim().toUpperCase() === 'FALSE',
        path: parts[2].trim() || '/',
        secure: parts[3].trim().toUpperCase() === 'TRUE',
        expires: expSec > 0 ? (expSec < 1e11 ? expSec * 1000 : expSec) : null,
        name,
        value: parts[6] !== undefined ? String(parts[6]).replace(/\r$/, '') : '',
        httpOnly,
        sameSite: 'Lax'
      });
    }
    if(!out.length) throw new Error('No valid Netscape cookies found');
    return out;
  },
  formatHeaderString(cookies){
    return cookies.map(c => `${c.name}=${c.value ?? ''}`).join('; ');
  },
  parseHeaderString(rawText, defaultDomain = 'google.com'){
    const clean = String(rawText || '').replace(/^Cookie:\s*/i, '').trim();
    const pairs = clean.split(';').map(s => s.trim()).filter(Boolean);
    const out = [];
    for(const p of pairs){
      const eq = p.indexOf('=');
      if(eq <= 0) continue;
      const name = p.slice(0, eq).trim();
      const value = p.slice(eq + 1).trim();
      if(/^(path|domain|expires|max-age|samesite|secure|httponly)$/i.test(name)) continue;
      out.push({domain: defaultDomain.replace(/^\./, '').toLowerCase(), name, value, path: '/', expires: null, httpOnly: false, hostOnly: false, secure: true, sameSite: 'Lax'});
    }
    if(!out.length) throw new Error('No valid key=value pairs found');
    return out;
  },
  autoParse(rawText, defaultDomain = 'google.com'){
    const t = String(rawText || '').trim();
    if(!t) throw new Error('Input is empty');
    if(t.startsWith('[') || t.startsWith('{')) return this.parseJSON(t, defaultDomain);
    if(t.includes('\t') || /^#\s*Netscape/im.test(t) || /#HttpOnly_/i.test(t) || /^\S+\s+(?:TRUE|FALSE)\s+\/\S*\s+(?:TRUE|FALSE)\s+-?\d+\s+\S+/im.test(t)){
      return this.parseNetscape(t);
    }
    return this.parseHeaderString(t, defaultDomain);
  }
};

function persistCookieJar(){
  const pid = (typeof state !== 'undefined' && state.activeProfileId) || 'default';
  if(window.PB && PB.Profiles){
    PB.Profiles.setCookies(pid, state.cookieJar);
  }else{
    store.set('cj', state.cookieJar);
  }
  if(pid === 'default' && WasmDB.ready) WasmDB.syncCookies(state.cookieJar);
  if(typeof WorkerPoolEngine !== 'undefined' && WorkerPoolEngine.broadcastToPool){
    WorkerPoolEngine.broadcastToPool({t:'set-cookies', profileId:pid, cookies:state.cookieJar});
  }else if(state.worker){
    state.worker.postMessage({t:'set-cookies', profileId:pid, cookies:state.cookieJar});
  }
  if(window.PB && PB.Sync && PB.Sync.enabled) PB.Sync.broadcast('cookies', { profileId: pid, cookies: state.cookieJar });
  for(const t of state.tabs.values()){
    if((t.profileId||'default') === pid && t.iframe && t.iframe.contentWindow && t.url && /^https?:/i.test(t.url)){
      try{
        const host = new URL(t.url).hostname.toLowerCase();
        const cStr = state.cookieJar.filter(c => {
          const d = (c.domain||'').replace(/^\./,'').toLowerCase();
          return host === d || host.endsWith('.' + d);
        }).map(c => c.name + '=' + c.value).join('; ');
        t.iframe.contentWindow.postMessage({type:'host-cookie-sync', cookieStr:cStr}, '*');
      }catch(_){}
    }
  }
}

function getFilteredCookies(){
  const q = (($('#ce-search') && $('#ce-search').value) || '').trim().toLowerCase();
  const scope = ($('#ce-scope') && $('#ce-scope').value) || 'all';
  const tab = getActiveTab();
  let tabHost = '';
  try{ if(tab && tab.url && !isSandboxContainerUrl(tab.url)) tabHost = new URL(tab.url).hostname.toLowerCase(); }catch(_){}
  return state.cookieJar.filter(c => {
    const dom = (c.domain || '').toLowerCase().replace(/^\./, '');
    if(scope === 'tab' && tabHost){
      if(!(tabHost === dom || tabHost.endsWith('.' + dom))) return false;
    }
    if(q){
      return (c.name||'').toLowerCase().includes(q) || dom.includes(q) || String(c.value||'').toLowerCase().includes(q);
    }
    return true;
  });
}

function openCookies(){ const pid = (state && state.activeProfileId) || 'default'; if(window.PB && PB.Profiles){ state.cookieJar = PB.Profiles.getCookies(pid); } renderCookies(); DOM.cookiesPage.classList.add('on'); }
function closeCookies(){ DOM.cookiesPage.classList.remove('on'); }

function renderCookies(openKey = null){
  if(!DOM.cookiesList) return;
  DOM.cookiesList.innerHTML = '';
  const list = getFilteredCookies();
  if(!list.length){
    DOM.cookiesList.innerHTML = `<div class="empty-state"><div class="icon">${svg('cookie')}</div><div>No cookies found</div></div>`;
    return;
  }
  list.forEach((c) => {
    const itemKey = `${c.domain}|${c.name}|${c.path||'/'}`;
    const wrap = document.createElement('div');
    wrap.className = 'ce-item' + (openKey === itemKey ? ' open' : '');
    const expStr = c.expires ? new Date(c.expires).toISOString().slice(0, 16) : '';
    wrap.innerHTML = `
      <div class="ce-row-head">
        <div class="ce-row-left">
          <span class="ce-chevron">▶</span>
          <span class="ce-cookie-name">${escapeHtml(c.name)}</span>
          <span class="ce-cookie-dom">${escapeHtml(c.domain || '')}</span>
        </div>
        <button class="ce-del-icon" type="button" title="Delete cookie">${svg('trash')}</button>
      </div>
      <div class="ce-drawer">
        <div class="ce-form-row"><label>Name</label><input type="text" data-f="name" value="${escapeAttr(c.name || '')}"></div>
        <div class="ce-form-row"><label>Value</label><textarea data-f="value">${escapeHtml(c.value ?? '')}</textarea></div>
        <div class="ce-form-grid">
          <div class="ce-form-row"><label>Domain</label><input type="text" data-f="domain" value="${escapeAttr(c.domain || '')}"></div>
          <div class="ce-form-row"><label>Path</label><input type="text" data-f="path" value="${escapeAttr(c.path || '/')}"></div>
          <div class="ce-form-row"><label>Expiration</label><input type="datetime-local" data-f="expires" value="${escapeAttr(expStr)}"></div>
          <div class="ce-form-row">
            <label>SameSite</label>
            <select data-f="sameSite">
              <option value="Lax" ${(!c.sameSite||/lax/i.test(c.sameSite))?'selected':''}>Lax</option>
              <option value="Strict" ${/strict/i.test(c.sameSite||'')?'selected':''}>Strict</option>
              <option value="None" ${/none|no_restriction/i.test(c.sameSite||'')?'selected':''}>None</option>
            </select>
          </div>
        </div>
        <div class="ce-checks">
          <label><input type="checkbox" data-f="hostOnly" ${c.hostOnly?'checked':''}> HostOnly</label>
          <label><input type="checkbox" data-f="session" ${!c.expires?'checked':''}> Session</label>
          <label><input type="checkbox" data-f="secure" ${c.secure?'checked':''}> Secure</label>
          <label><input type="checkbox" data-f="httpOnly" ${c.httpOnly?'checked':''}> HttpOnly</label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button class="btn primary btn-sm" data-act="save" type="button">Save</button>
        </div>
      </div>`;
    wrap.querySelector('.ce-row-head').onclick = (e) => {
      if(e.target.closest('.ce-del-icon')) return;
      wrap.classList.toggle('open');
    };
    wrap.querySelector('.ce-del-icon').onclick = (e) => {
      e.stopPropagation();
      state.cookieJar = state.cookieJar.filter(x => x !== c);
      persistCookieJar();
      renderCookies();
    };
    const sessCb = wrap.querySelector('[data-f="session"]');
    const expInp = wrap.querySelector('[data-f="expires"]');
    sessCb.onchange = () => { if(sessCb.checked) expInp.value = ''; };
    expInp.oninput = () => { if(expInp.value) sessCb.checked = false; };
    wrap.querySelector('[data-act="save"]').onclick = () => {
      c.name = wrap.querySelector('[data-f="name"]').value.trim() || c.name;
      c.value = wrap.querySelector('[data-f="value"]').value;
      c.domain = wrap.querySelector('[data-f="domain"]').value.trim().replace(/^\./, '').toLowerCase() || c.domain;
      c.path = wrap.querySelector('[data-f="path"]').value.trim() || '/';
      c.sameSite = wrap.querySelector('[data-f="sameSite"]').value;
      c.hostOnly = wrap.querySelector('[data-f="hostOnly"]').checked;
      c.secure = wrap.querySelector('[data-f="secure"]').checked;
      c.httpOnly = wrap.querySelector('[data-f="httpOnly"]').checked;
      const isSess = wrap.querySelector('[data-f="session"]').checked;
      const rawExp = wrap.querySelector('[data-f="expires"]').value.trim();
      c.expires = (!isSess && rawExp) ? new Date(rawExp).getTime() : null;
      persistCookieJar();
      renderCookies(`${c.domain}|${c.name}|${c.path}`);
    };
    DOM.cookiesList.appendChild(wrap);
  });
}

$('#cookies-back').onclick = closeCookies;
if($('#ce-search')) $('#ce-search').addEventListener('input', () => renderCookies());
if($('#ce-scope')) $('#ce-scope').addEventListener('change', () => renderCookies());

$('#cookies-add').onclick = () => {
  const tab = getActiveTab();
  let defDomain = 'google.com';
  try{ if(tab && tab.url && !isSandboxContainerUrl(tab.url)) defDomain = new URL(tab.url).hostname.replace(/^www\./, ''); }catch(_){}
  const newCookie = {domain: defDomain, name: 'new_cookie_' + (state.cookieJar.length + 1), value: '', path: '/', expires: null, httpOnly: false, hostOnly: false, secure: true, sameSite: 'Lax'};
  state.cookieJar.unshift(newCookie);
  persistCookieJar();
  renderCookies(`${newCookie.domain}|${newCookie.name}|/`);
};

$('#cookies-clear').onclick = async () => {
  const ok = await showDialog({title:'Delete All Cookies', message:'Delete all stored cookies?', confirmText:'Delete All'});
  if(!ok) return;
  state.cookieJar = [];
  persistCookieJar();
  const pid = (state && state.activeProfileId) || 'default';
  if(typeof WorkerPoolEngine!=='undefined'&&WorkerPoolEngine.broadcastToPool) WorkerPoolEngine.broadcastToPool({t:'clear-cookies', profileId: pid}); else if(state.worker) state.worker.postMessage({t:'clear-cookies', profileId: pid});
  renderCookies();
};

$('#cookies-export').onclick = () => {
  const fmt = ($('#ce-format-select') && $('#ce-format-select').value) || 'json';
  const list = getFilteredCookies();
  const out = fmt === 'netscape' ? CookieEditorLib.formatNetscape(list) : (fmt === 'header' ? CookieEditorLib.formatHeaderString(list) : CookieEditorLib.formatJSON(list));
  $('#ce-io-title').textContent = 'Export Cookies';
  $('#ce-io-text').value = out;
  $('#ce-io-confirm').textContent = 'Download';
  $('#ce-io-modal').dataset.mode = 'export';
  $('#ce-io-modal').classList.add('on');
};

$('#cookies-import').onclick = () => {
  $('#ce-io-title').textContent = 'Import Cookies';
  $('#ce-io-text').value = '';
  $('#ce-io-confirm').textContent = 'Import';
  $('#ce-io-modal').dataset.mode = 'import';
  $('#ce-io-modal').classList.add('on');
};
$('#ce-format-select').onchange = () => {
  if($('#ce-io-modal').dataset.mode === 'export') $('#cookies-export').click();
};
$('#ce-io-cancel').onclick = () => $('#ce-io-modal').classList.remove('on');
$('#ce-io-file-btn').onclick = () => $('#cookies-file').click();
$('#ce-io-confirm').onclick = () => {
  const mode = $('#ce-io-modal').dataset.mode;
  const raw = $('#ce-io-text').value;
  if(mode === 'export'){
    const fmt = ($('#ce-format-select') && $('#ce-format-select').value) || 'json';
    downloadFile(fmt === 'netscape' ? 'cookies.txt' : 'cookies.json', raw, 'text/plain');
    $('#ce-io-modal').classList.remove('on');
    return;
  }
  try{
    const tab = getActiveTab();
    let defDomain = 'google.com';
    try{ if(tab && tab.url && !isSandboxContainerUrl(tab.url)) defDomain = new URL(tab.url).hostname; }catch(_){}
    const imported = CookieEditorLib.autoParse(raw, defDomain);
    const keys = new Set(imported.map(c => `${c.domain}|${c.name}|${c.path||'/'}`));
    state.cookieJar = state.cookieJar.filter(c => !keys.has(`${c.domain||''}|${c.name}|${c.path||'/'}`)).concat(imported);
    persistCookieJar();
    $('#ce-io-modal').classList.remove('on');
    renderCookies();
  }catch(err){
    showError('Import Error', String(err.message || err));
  }
};
$('#cookies-file').onchange = (e) => {
  const file = e.target.files[0]; if(!file) return;
  const r = new FileReader();
  r.onload = () => { $('#ce-io-text').value = String(r.result || ''); e.target.value = ''; };
  r.readAsText(file);
};

function toggleFind(force){
  const on=typeof force==='boolean'?force:!DOM.findbar.classList.contains('on');
  DOM.findbar.classList.toggle('on',on);
  if(on){DOM.findInput.focus();DOM.findInput.select();}
  else{DOM.findInfo.textContent='';postFindToFrame('','clear');}
}
function postFindToFrame(text,mode='find'){
  const tab=getActiveTab();
  if(!tab||!tab.iframe.contentWindow)return;
  try{tab.iframe.contentWindow.postMessage({type:'flaw-find',text,mode},'*');}catch(e){}
}
DOM.findInput.addEventListener('input',()=>{
  const text=DOM.findInput.value;
  if(text){postFindToFrame(text,'find');DOM.findInfo.textContent='Searching';}
  else{DOM.findInfo.textContent='';postFindToFrame('','clear');}
});
DOM.findNext.onclick=()=>postFindToFrame(DOM.findInput.value,'next');
DOM.findPrev.onclick=()=>postFindToFrame(DOM.findInput.value,'prev');
DOM.findClose.onclick=()=>toggleFind(false);
