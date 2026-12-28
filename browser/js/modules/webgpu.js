"use strict";

/* ===================== MODULE: PB.WebGPU (MDN WebGPU API + Lazy Probe + WGSL Compute Test) ===================== */
PB.register('WebGPU', {
  adapter: null,
  device: null,
  adapterInfo: null,
  preferredFormat: null,
  wgslFeatures: [],
  supported: false,
  lastError: null,
  _probed: false,

  isAvailable(){
    return typeof navigator !== 'undefined' && Boolean(navigator.gpu);
  },

  async init(opts = {}){
    if(this._probed && this.device && !opts.force) return this.getSummary();
    this._probed = true;
    this.lastError = null;
    if(!this.isAvailable()){
      this.supported = false;
      this.lastError = 'navigator.gpu is not supported in this browser';
      this.updateStatusUI();
      return this.getSummary();
    }
    try{
      this.preferredFormat = typeof navigator.gpu.getPreferredCanvasFormat === 'function'
        ? navigator.gpu.getPreferredCanvasFormat()
        : 'bgra8unorm';
      this.wgslFeatures = navigator.gpu.wgslLanguageFeatures
        ? Array.from(navigator.gpu.wgslLanguageFeatures)
        : [];
      let adapter = await navigator.gpu.requestAdapter({ powerPreference: opts.powerPreference || 'high-performance' });
      if(!adapter){
        adapter = await navigator.gpu.requestAdapter({ compatibilityMode: true });
      }
      if(!adapter){
        this.supported = false;
        this.lastError = 'No WebGPU adapter available';
        this.updateStatusUI();
        return this.getSummary();
      }
      this.adapter = adapter;
      const rawInfo = adapter.info || (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo().catch(() => ({})) : {});
      this.adapterInfo = {
        vendor: rawInfo.vendor || 'unknown',
        architecture: rawInfo.architecture || 'unknown',
        device: rawInfo.device || '',
        description: rawInfo.description || '',
        isFallbackAdapter: Boolean(adapter.isFallbackAdapter),
        featuresCount: adapter.features ? adapter.features.size : 0,
        maxBufferSize: adapter.limits ? adapter.limits.maxBufferSize : 0
      };
      const device = await adapter.requestDevice({ label: 'ProxyBrowser-WebGPU-Device' });
      this.device = device;
      this.supported = true;
      device.addEventListener('uncapturederror', (ev) => {
        this.lastError = ev && ev.error ? ev.error.message : 'Uncaptured WebGPU error';
      });
      device.lost.then((info) => {
        this.device = null;
        if(info && info.reason !== 'destroyed') this._probed = false;
      }).catch(() => {});
      this.updateStatusUI();
      return this.getSummary();
    }catch(err){
      this.supported = false;
      this.lastError = String(err && err.message || err);
      this.updateStatusUI();
      return this.getSummary();
    }
  },

  async runComputeSelfTest(){
    const summary = await this.init();
    if(!summary.supported || !this.device){
      return { ok: false, reason: this.lastError || 'WebGPU unavailable', summary };
    }
    const t0 = performance.now();
    const device = this.device;
    const wgsl = `
      @group(0) @binding(0) var<storage, read_write> data: array<u32>;
      @compute @workgroup_size(4)
      fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
        let i = gid.x;
        data[i] = data[i] * 2u + 1u;
      }
    `;
    const shaderModule = device.createShaderModule({ label: 'pb-compute-test', code: wgsl });
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: shaderModule, entryPoint: 'main' }
    });
    const input = new Uint32Array([1, 2, 3, 4]);
    const gpuBuf = device.createBuffer({
      size: input.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(gpuBuf, 0, input);
    const readBuf = device.createBuffer({
      size: input.byteLength,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: gpuBuf } }]
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(gpuBuf, 0, readBuf, 0, input.byteLength);
    device.queue.submit([encoder.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ);
    const out = Array.from(new Uint32Array(readBuf.getMappedRange()));
    readBuf.unmap();
    gpuBuf.destroy();
    readBuf.destroy();
    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    const ok = out.join(',') === '3,5,7,9';
    return { ok, output: out, elapsedMs, summary };
  },

  getSummary(){
    return {
      supported: this.supported,
      available: this.isAvailable(),
      preferredFormat: this.preferredFormat,
      wgslFeatures: this.wgslFeatures,
      adapterInfo: this.adapterInfo,
      lastError: this.lastError
    };
  },

  updateStatusUI(extraMsg = ''){
    const sub = document.getElementById('webgpu-status-sub');
    if(!sub) return;
    if(extraMsg){ sub.textContent = extraMsg; return; }
    if(!this.isAvailable()){
      sub.textContent = 'WebGPU unavailable in this browser (WebGL fallback active)';
      return;
    }
    if(this.supported && this.adapterInfo){
      const label = [this.adapterInfo.vendor, this.adapterInfo.architecture, this.adapterInfo.description].filter(Boolean).join(' · ') || 'GPU Adapter';
      sub.textContent = `Active: ${label} (${this.preferredFormat}, ${this.adapterInfo.featuresCount} features)`;
    }else if(this.lastError){
      sub.textContent = 'WebGPU error: ' + this.lastError;
    }
  }
});
