"use strict";

/* ===================== MODULE: PB.Fingerprint (Device-Aware Unique Coherent Fingerprint & UA Generator) ===================== */
PB.register('Fingerprint', {
  desktopProfiles: [
    { mobile: false, label: 'Win11 · Chrome 132 · RTX 4070', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36', platform: 'Win32', vendor: 'Google Inc.', cores: 16, mem: 16, w: 2560, h: 1440, glV: 'Google Inc. (NVIDIA)', glR: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0)' },
    { mobile: false, label: 'Win10 · Chrome 131 · RTX 3060', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Win32', vendor: 'Google Inc.', cores: 8, mem: 8, w: 1920, h: 1080, glV: 'Google Inc. (NVIDIA)', glR: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)' },
    { mobile: false, label: 'macOS · Chrome 132 · Apple M3', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36', platform: 'MacIntel', vendor: 'Google Inc.', cores: 10, mem: 16, w: 1512, h: 982, glV: 'Google Inc. (Apple)', glR: 'ANGLE (Apple, Apple M3 Pro, OpenGL 4.1)' },
    { mobile: false, label: 'macOS · Chrome 131 · Apple M2', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'MacIntel', vendor: 'Google Inc.', cores: 8, mem: 8, w: 1440, h: 900, glV: 'Google Inc. (Apple)', glR: 'ANGLE (Apple, Apple M2, OpenGL 4.1)' },
    { mobile: false, label: 'Win11 · Edge 132 · Intel Iris', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 Edg/132.0.0.0', platform: 'Win32', vendor: 'Google Inc.', cores: 12, mem: 16, w: 1920, h: 1080, glV: 'Google Inc. (Intel)', glR: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0)' },
    { mobile: false, label: 'Win11 · Firefox 134 · RX 7800', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0', platform: 'Win32', vendor: '', cores: 12, mem: 16, w: 1920, h: 1080, glV: 'Mozilla', glR: 'ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0)' },
    { mobile: false, label: 'Linux · Chrome 132 · UHD 620', ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36', platform: 'Linux x86_64', vendor: 'Google Inc.', cores: 8, mem: 8, w: 1920, h: 1080, glV: 'Intel', glR: 'Mesa Intel(R) UHD Graphics 620 (KBL GT2)' }
  ],
  mobileProfiles: [
    { mobile: true, label: 'Pixel 9 Pro · Android 15', ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.83 Mobile Safari/537.36', platform: 'Linux armv8l', vendor: 'Google Inc.', cores: 8, mem: 8, w: 412, h: 915, glV: 'Qualcomm', glR: 'Adreno (TM) 740' },
    { mobile: true, label: 'Galaxy S24 Ultra · Android 14', ua: 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.83 Mobile Safari/537.36', platform: 'Linux armv8l', vendor: 'Google Inc.', cores: 8, mem: 12, w: 384, h: 854, glV: 'Qualcomm', glR: 'Adreno (TM) 750' },
    { mobile: true, label: 'OnePlus 12 · Android 14', ua: 'Mozilla/5.0 (Linux; Android 14; CPH2583) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.200 Mobile Safari/537.36', platform: 'Linux armv8l', vendor: 'Google Inc.', cores: 8, mem: 12, w: 412, h: 915, glV: 'Qualcomm', glR: 'Adreno (TM) 750' },
    { mobile: true, label: 'iPhone 16 Pro · iOS 18.2', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', platform: 'iPhone', vendor: 'Apple Computer, Inc.', cores: 6, mem: 8, w: 402, h: 874, glV: 'Apple Inc.', glR: 'Apple GPU' },
    { mobile: true, label: 'iPhone 15 · iOS 17.6', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1', platform: 'iPhone', vendor: 'Apple Computer, Inc.', cores: 6, mem: 6, w: 393, h: 852, glV: 'Apple Inc.', glR: 'Apple GPU' }
  ],
  current: null,

  isMobileDevice(){
    try{
      return Boolean(
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        Math.min(window.innerWidth || 9999, window.screen?.width || 9999) <= 680
      );
    }catch(_){ return false; }
  },

  buildUniqueProfile(profileId){
    const isMob = this.isMobileDevice();
    const pool = isMob ? this.mobileProfiles : this.desktopProfiles;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const seed = (Math.random() * 0x7fffffff) | 0;
    const audioNoise = ((seed % 89) + 11) * 1e-7;
    const rectNoise = ((seed % 11) - 5) * 0.0001;
    return Object.assign({}, pick, {
      seed,
      audioNoise,
      rectNoise,
      profileId: profileId || 'default',
      createdAt: Date.now()
    });
  },

  describe(fp){
    if(!fp) return 'Unique Fingerprint';
    return (fp.label || fp.platform || 'Custom') + ' · #' + String((fp.seed || 0) % 9999).padStart(4, '0');
  },

  randomize(persist = true){
    this.current = this.buildUniqueProfile('default');
    if(persist){
      store.set('pb.fingerprint', this.current);
      if(state && state.settings){
        state.settings.ua = this.current.ua;
        store.set('s.ua', this.current.ua);
      }
    }
    return this.current;
  },

  regenerateForProfile(profileId){
    const pid = profileId || 'default';
    if(pid === 'default') return this.randomize(true);
    const fp = this.buildUniqueProfile(pid);
    store.set('pb.fp.' + pid, fp);
    return fp;
  },

  getForProfile(profileId){
    const pid = profileId || 'default';
    if(pid === 'default') return this.getActive();
    const isMob = this.isMobileDevice();
    const key = 'pb.fp.' + pid;
    const saved = store.get(key, null);
    if(saved && saved.ua && Boolean(saved.mobile) === isMob && saved.audioNoise !== undefined) return saved;
    const fp = this.buildUniqueProfile(pid);
    store.set(key, fp);
    return fp;
  },

  getActive(){
    const isMob = this.isMobileDevice();
    if(this.current && Boolean(this.current.mobile) === isMob && this.current.audioNoise !== undefined) return this.current;
    const saved = store.get('pb.fingerprint', null);
    if(saved && saved.ua && Boolean(saved.mobile) === isMob && saved.audioNoise !== undefined){
      this.current = saved;
      return saved;
    }
    return this.randomize(true);
  },

  init(){
    const fp = this.getActive();
    if(state && state.settings){
      state.settings.ua = fp.ua;
    }
    return fp;
  }
});
