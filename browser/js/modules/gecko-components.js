"use strict";

/* ===================== MODULE: PB.VirtualFS & PB.ImageCodec (Adapted from firefox-wasm provider-fs & hostimg-bridge) ===================== */
PB.register('VirtualFS', {
  mem: new Map(),
  _opfsRoot: null,

  async getRoot(){
    if(this._opfsRoot) return this._opfsRoot;
    if(navigator.storage && typeof navigator.storage.getDirectory === 'function'){
      try{
        this._opfsRoot = await navigator.storage.getDirectory();
        return this._opfsRoot;
      }catch(_){}
    }
    return null;
  },

  _norm(path){
    return String(path || '/').replace(/^\/+/, '').replace(/\/+/g, '/');
  },

  async writeFile(path, data){
    const key = this._norm(path);
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data));
    this.mem.set(key, bytes);
    const root = await this.getRoot();
    if(root){
      try{
        const parts = key.split('/').filter(Boolean);
        const fname = parts.pop();
        let dir = root;
        for(const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
        const fh = await dir.getFileHandle(fname, { create: true });
        const w = await fh.createWritable();
        await w.write(bytes);
        await w.close();
      }catch(_){}
    }
    return { ok: true, path: '/' + key, size: bytes.byteLength };
  },

  async readFile(path){
    const key = this._norm(path);
    if(this.mem.has(key)) return this.mem.get(key);
    const root = await this.getRoot();
    if(root){
      try{
        const parts = key.split('/').filter(Boolean);
        const fname = parts.pop();
        let dir = root;
        for(const p of parts) dir = await dir.getDirectoryHandle(p);
        const fh = await dir.getFileHandle(fname);
        const file = await fh.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        this.mem.set(key, bytes);
        return bytes;
      }catch(_){}
    }
    return null;
  },

  async stat(path){
    const key = this._norm(path);
    if(this.mem.has(key)) return { exists: true, isDir: false, size: this.mem.get(key).byteLength };
    const root = await this.getRoot();
    if(root){
      try{
        const parts = key.split('/').filter(Boolean);
        const name = parts.pop();
        let dir = root;
        for(const p of parts) dir = await dir.getDirectoryHandle(p);
        try{
          const fh = await dir.getFileHandle(name);
          const f = await fh.getFile();
          return { exists: true, isDir: false, size: f.size };
        }catch(_){
          await dir.getDirectoryHandle(name);
          return { exists: true, isDir: true, size: 0 };
        }
      }catch(_){}
    }
    return { exists: false, isDir: false, size: 0 };
  },

  async readdir(dirPath = '/'){
    const key = this._norm(dirPath);
    const entries = new Set();
    const prefix = key ? key + '/' : '';
    for(const k of this.mem.keys()){
      if(k.startsWith(prefix)){
        const rest = k.slice(prefix.length);
        const seg = rest.split('/')[0];
        if(seg) entries.add(rest.includes('/') ? seg + '/' : seg);
      }
    }
    const root = await this.getRoot();
    if(root){
      try{
        let dir = root;
        for(const p of key.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(p);
        for await (const [name, handle] of dir.entries()){
          entries.add(handle.kind === 'directory' ? name + '/' : name);
        }
      }catch(_){}
    }
    return Array.from(entries).sort();
  }
});

PB.register('ImageCodec', {
  isSupported(){
    return typeof ImageDecoder !== 'undefined' || typeof createImageBitmap === 'function';
  },

  async decodeToBitmap(bytesOrBlob, mimeType = 'image/png'){
    const u8 = bytesOrBlob instanceof Blob
      ? new Uint8Array(await bytesOrBlob.arrayBuffer())
      : (bytesOrBlob instanceof Uint8Array ? bytesOrBlob : new Uint8Array(bytesOrBlob));

    if(typeof ImageDecoder !== 'undefined'){
      let decoder = null;
      try{
        if(await ImageDecoder.isTypeSupported(mimeType)){
          decoder = new ImageDecoder({ data: u8, type: mimeType });
          const { image } = await decoder.decode({ frameIndex: 0 });
          const bmp = await createImageBitmap(image);
          image.close();
          decoder.close();
          return bmp;
        }
      }catch(_){
        try{ if(decoder) decoder.close(); }catch(__){}
      }
    }
    if(typeof createImageBitmap === 'function'){
      return await createImageBitmap(new Blob([u8], { type: mimeType }));
    }
    throw new Error('No hardware image decoder available');
  }
});
