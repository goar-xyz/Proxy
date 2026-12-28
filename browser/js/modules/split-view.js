"use strict";

/* ===================== MODULE: PB.SplitView (Side-by-Side Dual Tab Mode) ===================== */
PB.register('SplitView', {
  active: false,
  secondaryTabId: null,

  toggle(){
    if(this.active){ this.disable(); return; }
    const primary = getActiveTab();
    if(!primary) return;
    let secondary = null;
    for(const t of state.tabs.values()){
      if(t.id !== primary.id){ secondary = t; break; }
    }
    if(!secondary){
      secondary = new Tab();
      state.tabs.set(secondary.id, secondary);
      updateTabCount();
      renderChromeTabStrip();
    }
    this.active = true;
    this.secondaryTabId = secondary.id;
    this.render();
  },

  disable(){
    this.active = false;
    this.secondaryTabId = null;
    DOM.viewport.classList.remove('split-view');
    state.tabs.forEach(t => {
      t.iframe.classList.remove('split-pane', 'active-pane');
      t.iframe.style.display = t.id === state.activeTabId && t.url !== 'about:blank' ? 'block' : 'none';
    });
    const chk = document.getElementById('split-check');
    if(chk) chk.textContent = '';
  },

  render(){
    if(!this.active) return;
    const primary = getActiveTab();
    const secondary = state.tabs.get(this.secondaryTabId);
    if(!primary || !secondary || primary.id === secondary.id){
      this.disable();
      return;
    }
    DOM.home.classList.remove('on');
    DOM.viewport.classList.add('on', 'split-view');
    state.tabs.forEach(t => {
      t.iframe.classList.remove('split-pane', 'active-pane');
      if(t.id === primary.id || t.id === secondary.id){
        t.iframe.classList.add('split-pane');
        if(t.id === primary.id) t.iframe.classList.add('active-pane');
        t.iframe.style.display = 'block';
      }else{
        t.iframe.style.display = 'none';
      }
    });
    const chk = document.getElementById('split-check');
    if(chk) chk.textContent = 'ON';
  }
});
