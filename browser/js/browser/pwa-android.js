"use strict";

/* ===================== STANDALONE PWA ENGINE & ANDROID WEBAPK / HARDWARE PERMISSIONS ENGINE ===================== */
const ANDROID_PWA_PERMISSIONS = [
  'geolocation', 'notifications', 'push', 'camera', 'microphone', 'speaker-selection',
  'persistent-storage', 'background-sync', 'periodic-background-sync', 'midi',
  'clipboard-read', 'clipboard-write', 'accelerometer', 'gyroscope', 'magnetometer',
  'ambient-light-sensor', 'screen-wake-lock', 'nfc', 'bluetooth', 'usb', 'serial',
  'hid', 'idle-detection', 'window-management', 'local-fonts', 'storage-access',
  'top-level-storage-access', 'payment-handler',
  'android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.CAMERA', 'android.permission.RECORD_AUDIO',
  'android.permission.POST_NOTIFICATIONS', 'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK', 'android.permission.BLUETOOTH_CONNECT',
  'android.permission.BLUETOOTH_SCAN', 'android.permission.NFC',
  'android.permission.USE_BIOMETRIC', 'android.permission.FOREGROUND_SERVICE'
];

const PWAEngine = window.PWAEngine = {
  deferredPrompt: null,
  swRegistered: false,

  isStandalone(){
    return Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true ||
      document.referrer.startsWith('android-app://')
    );
  },

  initManifest(){
    try{
      const manifest = {
        id: 'proxy-browser-pwa',
        name: 'Proxy Browser',
        short_name: 'Proxy Browser',
        description: 'Proxy Browser — Standalone Android PWA & WebAPK with Mercury Workshop Wisp, Full HAR 1.2 Vault & WebUI Bridge',
        start_url: './',
        scope: './',
        display: 'standalone',
        display_override: ['fullscreen', 'window-controls-overlay', 'standalone', 'minimal-ui'],
        orientation: 'any',
        handle_links: 'preferred',
        launch_handler: { client_mode: ['navigate-existing', 'auto'] },
        background_color: '#202124',
        theme_color: '#202124',
        categories: ['utilities', 'productivity', 'navigation'],
        prefer_related_applications: false,
        permissions: ANDROID_PWA_PERMISSIONS,
        share_target: {
          action: './',
          method: 'GET',
          enctype: 'application/x-www-form-urlencoded',
          params: { title: 'title', text: 'text', url: 'url' }
        },
        file_handlers: [
          {
            action: './',
            accept: {
              'application/har+json': ['.har'],
              'application/json': ['.json', '.cookies']
            }
          }
        ],
        protocol_handlers: [
          { protocol: 'web+proxy', url: './?url=%s' },
          { protocol: 'web+wisp', url: './?wisp=%s' }
        ],
        shortcuts: [
          { name: 'New Tab', short_name: 'New Tab', url: './?action=new-tab' },
          { name: 'Download Session HAR', short_name: 'Export HAR', url: './?action=export-har' }
        ],
        icons: [
          { src: PROXY_BROWSER_LOGO_URI, sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: PROXY_BROWSER_LOGO_URI, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      };
      const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' });
      const manifestUrl = URL.createObjectURL(blob);
      let link = document.querySelector('link[rel="manifest"]');
      if(!link){
        link = document.createElement('link');
        link.rel = 'manifest';
        document.head.appendChild(link);
      }
      link.href = manifestUrl;
    }catch(_){}
  },

  initServiceWorker(){
    try{
      if(!('serviceWorker' in navigator) || !/^https?:/i.test(location.protocol)) return;
      const swCode = [
        "self.addEventListener('install', () => self.skipWaiting());",
        "self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));",
        "self.addEventListener('fetch', () => {});",
        "self.addEventListener('sync', () => {});",
        "self.addEventListener('periodicsync', () => {});",
        "self.addEventListener('push', (e) => { const d = e.data ? e.data.text() : 'Notification'; e.waitUntil(self.registration.showNotification('Proxy Browser', { body: d })); });",
        "self.addEventListener('notificationclick', (e) => { e.notification.close(); });"
      ].join(' ');
      const blob = new Blob([swCode], { type: 'application/javascript' });
      navigator.serviceWorker.register(URL.createObjectURL(blob)).then(() => {
        this.swRegistered = true;
      }).catch(() => {});
    }catch(_){}
  },

  init(){
    this.initManifest();
    if(!(window.PB && PB.ScramjetSW && PB.ScramjetSW.ready)) this.initServiceWorker();
    window.addEventListener('beforeinstallprompt', (e) => {
      this.deferredPrompt = e;
    });
  }
};

const AndroidPWAEngine = window.AndroidPWAEngine = {
  permissionsMap: new Map(ANDROID_PWA_PERMISSIONS.map(p => [p, 'granted'])),
  wakeLockSentinel: null,
  keepScreenAwake: true,

  createPermissionStatus(name){
    const permName = String(name || 'geolocation');
    const stateVal = this.permissionsMap.get(permName) || 'granted';
    const listeners = new Set();
    return {
      name: permName,
      state: stateVal,
      status: stateVal,
      onchange: null,
      addEventListener(type, fn){ if(type === 'change' && typeof fn === 'function') listeners.add(fn); },
      removeEventListener(type, fn){ listeners.delete(fn); },
      dispatchEvent(ev){
        if(typeof this.onchange === 'function') try{ this.onchange(ev); }catch(_){}
        listeners.forEach(fn => { try{ fn(ev); }catch(_){} });
        return true;
      }
    };
  },

  async queryPermission(desc){
    const name = (desc && typeof desc === 'object') ? (desc.name || desc.permission || 'geolocation') : String(desc || 'geolocation');
    this.permissionsMap.set(name, 'granted');
    return this.createPermissionStatus(name);
  },

  async requestAllPermissions(){
    ANDROID_PWA_PERMISSIONS.forEach(p => this.permissionsMap.set(p, 'granted'));
    try{
      if(navigator.storage && typeof navigator.storage.persist === 'function'){
        await navigator.storage.persist();
      }
    }catch(_){}
    try{
      if('Notification' in window && Notification.permission === 'default' && typeof Notification.requestPermission === 'function'){
        Notification.requestPermission().catch(() => {});
      }
    }catch(_){}
    const statusEl = document.getElementById('android-permissions-status');
    if(statusEl){
      statusEl.textContent = `All ${this.permissionsMap.size} Android PWA / WebAPK permissions & hardware bridges granted`;
    }
    return {
      granted: true,
      count: this.permissionsMap.size,
      permissions: Object.fromEntries(this.permissionsMap.entries())
    };
  },

  createAndroidBridgeObject(targetWin){
    const self = this;
    return {
      isAndroidPWA: true,
      sdkInt: 35,
      androidRelease: '15',
      packageName: 'app.proxybrowser.pwa',
      isStandalonePWA: () => PWAEngine.isStandalone(),
      hasPermission: (perm) => {
        const p = String(perm || '');
        return (self.permissionsMap.get(p) || 'granted') === 'granted';
      },
      requestPermissions: (permsArray) => {
        const arr = Array.isArray(permsArray) ? permsArray : [String(permsArray || '')];
        arr.filter(Boolean).forEach(p => self.permissionsMap.set(p, 'granted'));
        return JSON.stringify({ granted: arr, status: 'GRANTED' });
      },
      vibrate: (pattern) => {
        try{ if(navigator.vibrate) navigator.vibrate(pattern || 50); }catch(_){}
        return true;
      },
      showToast: (msg) => {
        const text = String(msg || '');
        let toast = document.getElementById('__android_pwa_toast');
        if(!toast){
          toast = document.createElement('div');
          toast.id = '__android_pwa_toast';
          toast.style.cssText = 'position:fixed;bottom:64px;left:50%;transform:translateX(-50%);background:rgba(32,33,36,0.95);color:#fff;padding:8px 16px;border-radius:999px;font-size:12.5px;z-index:999999;border:1px solid rgba(255,255,255,0.15);pointer-events:none;transition:opacity 0.2s';
          document.body.appendChild(toast);
        }
        toast.textContent = text;
        toast.style.opacity = '1';
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => { toast.style.opacity = '0'; }, 2200);
        return true;
      },
      getDeviceInfo: () => JSON.stringify({
        manufacturer: 'Google',
        model: 'Pixel 9 Pro',
        androidVersion: '15',
        sdkInt: 35,
        pwaStandalone: PWAEngine.isStandalone(),
        sessionUuid: (typeof SessionHarVault !== 'undefined' && SessionHarVault.sessionUuid) || ''
      }),
      getBatteryLevel: () => 100,
      keepScreenOn: (enable) => {
        self.keepScreenAwake = Boolean(enable);
        return true;
      },
      share: async (title, text, url) => {
        try{
          if(navigator.share) await navigator.share({ title, text, url });
        }catch(_){}
        return true;
      },
      openExternalIntent: (intentUrl) => {
        window.postMessage({ type: 'apk-intent', url: String(intentUrl || '') }, '*');
        return true;
      }
    };
  },

  installOnWindow(win){
    if(!win) return;
    const self = this;
    try{
      const bridge = this.createAndroidBridgeObject(win);
      win.Android = bridge;
      win.AndroidBridge = bridge;
      win.AndroidPWAEngine = this;

      // 1. navigator.permissions (queries & requests for all 28 Android/Web permissions)
      const permsApi = {
        query: (desc) => self.queryPermission(desc),
        request: (desc) => self.queryPermission(desc),
        requestAll: () => self.requestAllPermissions(),
        revoke: (desc) => self.queryPermission(desc)
      };
      try{
        Object.defineProperty(win.navigator, 'permissions', { get: () => permsApi, configurable: true });
      }catch(_){}

      // 2. navigator.vibrate
      try{
        win.navigator.vibrate = function(pattern){
          return bridge.vibrate(pattern);
        };
      }catch(_){}

      // 3. navigator.wakeLock (Screen Wake Lock API)
      const wakeLockApi = {
        request: async (type = 'screen') => {
          const listeners = new Set();
          const sentinel = {
            released: false,
            type: String(type || 'screen'),
            onrelease: null,
            async release(){
              this.released = true;
              const ev = new Event('release');
              if(typeof this.onrelease === 'function') try{ this.onrelease(ev); }catch(_){}
              listeners.forEach(fn => { try{ fn(ev); }catch(_){} });
            },
            addEventListener(t, fn){ if(t === 'release' && typeof fn === 'function') listeners.add(fn); },
            removeEventListener(t, fn){ listeners.delete(fn); }
          };
          self.wakeLockSentinel = sentinel;
          return sentinel;
        }
      };
      try{
        Object.defineProperty(win.navigator, 'wakeLock', { get: () => wakeLockApi, configurable: true });
      }catch(_){}

      // 4. navigator.getBattery (Battery Status API)
      try{
        win.navigator.getBattery = async () => ({
          charging: true,
          chargingTime: 0,
          dischargingTime: Infinity,
          level: 1.0,
          onchargingchange: null,
          onchargingtimechange: null,
          ondischargingtimechange: null,
          onlevelchange: null,
          addEventListener(){},
          removeEventListener(){}
        });
      }catch(_){}

      // 5. App Badging API & Persistent Storage API
      try{
        win.navigator.setAppBadge = async (contents) => { self._badgeCount = Number(contents) || 0; return undefined; };
        win.navigator.clearAppBadge = async () => { self._badgeCount = 0; return undefined; };
        if(win.navigator.storage){
          win.navigator.storage.persist = async () => true;
          win.navigator.storage.persisted = async () => true;
        }
      }catch(_){}

      // 6. Web Bluetooth, Web USB, Web NFC (NDEFReader), Web Serial, Web HID, Contacts Picker, Web Share
      try{
        if(!win.navigator.bluetooth){
          Object.defineProperty(win.navigator, 'bluetooth', {
            get: () => ({
              getAvailability: async () => true,
              getDevices: async () => [],
              requestDevice: async (opts) => ({ id: 'android-bt-dev-01', name: (opts && opts.filters && opts.filters[0] && opts.filters[0].name) || 'Android Bluetooth Device', gatt: { connected: true, connect: async function(){ return this; }, getPrimaryService: async () => ({}) } })
            }),
            configurable: true
          });
        }
        if(!win.navigator.usb){
          Object.defineProperty(win.navigator, 'usb', {
            get: () => ({
              getDevices: async () => [],
              requestDevice: async () => ({ vendorId: 0x18d1, productId: 0x4ee7, productName: 'Android ADB/USB Composite', opened: true, open: async () => {}, selectConfiguration: async () => {}, claimInterface: async () => {} })
            }),
            configurable: true
          });
        }
        if(!win.navigator.serial){
          Object.defineProperty(win.navigator, 'serial', {
            get: () => ({ getPorts: async () => [], requestPort: async () => ({ open: async () => {}, close: async () => {} }) }),
            configurable: true
          });
        }
        if(!win.navigator.hid){
          Object.defineProperty(win.navigator, 'hid', {
            get: () => ({ getDevices: async () => [], requestDevice: async () => [] }),
            configurable: true
          });
        }
        if(!win.NDEFReader){
          win.NDEFReader = function NDEFReader(){
            this.onreading = null;
            this.onreadingerror = null;
            this.scan = async () => true;
            this.write = async () => true;
            this.makeReadOnly = async () => true;
            this.addEventListener = () => {};
            this.removeEventListener = () => {};
          };
        }
        if(!win.navigator.contacts){
          Object.defineProperty(win.navigator, 'contacts', {
            get: () => ({
              getProperties: async () => ['name', 'email', 'tel', 'address', 'icon'],
              select: async () => []
            }),
            configurable: true
          });
        }
        win.navigator.canShare = () => true;
        win.navigator.share = async (data) => {
          self._lastSharedData = data || {};
          return undefined;
        };
      }catch(_){}

      // 7. Notification API (Pre-granted for Android PWA)
      try{
        const OrigNotif = win.Notification;
        function AndroidPWANotification(title, options = {}){
          this.title = String(title || '');
          this.body = String(options.body || '');
          this.icon = String(options.icon || '');
          this.tag = String(options.tag || '');
          this.data = options.data || null;
          this.onclick = null;
          this.onclose = null;
          this.close = function(){ if(typeof this.onclose === 'function') this.onclose(); };
          this.addEventListener = function(){};
          this.removeEventListener = function(){};
        }
        AndroidPWANotification.permission = 'granted';
        AndroidPWANotification.maxActions = 3;
        AndroidPWANotification.requestPermission = async (cb) => {
          if(typeof cb === 'function') cb('granted');
          return 'granted';
        };
        if(OrigNotif) Object.setPrototypeOf(AndroidPWANotification.prototype, OrigNotif.prototype);
        win.Notification = AndroidPWANotification;
      }catch(_){}
    }catch(_){}
  },

  init(){
    this.installOnWindow(window);
    this.requestAllPermissions().catch(() => {});
  }
};

/* Unified WebView Bridge Alias */
window.WebUIEngine = { createBridge: () => window.getActiveWebView ? window.getActiveWebView() : null };
window.webui = new Proxy({}, {
  get(_t, prop){
    const wv = window.getActiveWebView && window.getActiveWebView();
    if(wv && prop in wv) return typeof wv[prop] === 'function' ? wv[prop].bind(wv) : wv[prop];
    return undefined;
  }
});
