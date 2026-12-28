"use strict";

/* ===================== MEDIA PLAYER & SNIFFER ===================== */

/* WebCodecs Pipeline (Opus AudioDecoder TransformStream + VideoDecoder Frame Renderer + AudioContext PCM Player) */
const MediaCodecPipeline = window.MediaCodecPipeline = {
  isSupported(){
    return typeof AudioDecoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
  },
  mkstream(input){
    const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input || ''));
    return new ReadableStream({ start(c){ c.enqueue(bytes); c.close(); } });
  },
  createOpusTransform(config){
    if(typeof AudioDecoder === 'undefined') throw new Error('WebCodecs AudioDecoder unavailable');
    let decoder = null;
    return new TransformStream({
      start(controller){
        decoder = new AudioDecoder({
          error(err){ controller.error(err); },
          output(audioData){
            try{
              const opts = { format: 'f32', planeIndex: 0 };
              const buf = new Float32Array(audioData.allocationSize(opts) / Float32Array.BYTES_PER_ELEMENT);
              audioData.copyTo(buf, opts);
              controller.enqueue(buf);
            }finally{
              try{ audioData.close(); }catch(_){}
            }
          }
        });
        decoder.configure(config || { codec: 'opus', sampleRate: 48000, numberOfChannels: 2 });
      },
      transform(chunk){
        if(!chunk || !chunk.data || !chunk.data.length) return;
        decoder.decode(new EncodedAudioChunk({ type: chunk.key === false ? 'delta' : 'key', timestamp: chunk.timestamp || 0, data: chunk.data }));
      },
      async flush(){ if(decoder) await decoder.flush(); }
    });
  },
  createPcmPlayer(sampleRate = 48000, channels = 2){
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if(!Ctx) return null;
    const ctx = new Ctx({ sampleRate });
    let nextTime = ctx.currentTime;
    let workletNode = null;
    let workletReady = false;
    const pendingChunks = [];

    if(ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined'){
      const workletSrc = [
        'class PBPcmOut extends AudioWorkletProcessor {',
        '  constructor(){ super(); this.q=[]; this.off=0; this.port.onmessage=(e)=>{ if(e.data) this.q.push(e.data); }; }',
        '  process(inputs, outputs){',
        '    const out = outputs[0]; if(!out || !out.length) return true;',
        '    const chs = out.length, frames = out[0].length;',
        '    for(let i=0; i<frames; i++){',
        '      while(this.q.length && this.off >= this.q[0].length){ this.q.shift(); this.off=0; }',
        '      if(!this.q.length){ for(let c=0;c<chs;c++) out[c][i]=0; continue; }',
        '      const cur = this.q[0];',
        '      for(let c=0;c<chs;c++) out[c][i] = cur[this.off + c] || 0;',
        '      this.off += chs;',
        '    }',
        '    return true;',
        '  }',
        '}',
        'registerProcessor("pb-pcm-out", PBPcmOut);'
      ].join('\n');
      const wUrl = URL.createObjectURL(new Blob([workletSrc], { type: 'application/javascript' }));
      ctx.audioWorklet.addModule(wUrl).then(() => {
        URL.revokeObjectURL(wUrl);
        workletNode = new AudioWorkletNode(ctx, 'pb-pcm-out', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [channels] });
        workletNode.connect(ctx.destination);
        workletReady = true;
        while(pendingChunks.length){
          const c = pendingChunks.shift();
          workletNode.port.postMessage(c, [c.buffer]);
        }
      }).catch(() => { try{ URL.revokeObjectURL(wUrl); }catch(_){} });
    }

    return {
      feed(f32){
        if(!f32 || !f32.length) return;
        if(workletReady && workletNode){
          const copy = new Float32Array(f32);
          workletNode.port.postMessage(copy, [copy.buffer]);
          return;
        }
        if(ctx.audioWorklet && !workletReady && pendingChunks.length < 24){
          pendingChunks.push(new Float32Array(f32));
          return;
        }
        const frames = Math.floor(f32.length / channels);
        if(!frames) return;
        const buf = ctx.createBuffer(channels, frames, sampleRate);
        for(let ch = 0; ch < channels; ch++){
          const out = buf.getChannelData(ch);
          for(let i = 0; i < frames; i++) out[i] = f32[i * channels + ch] || 0;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        const startAt = Math.max(ctx.currentTime, nextTime);
        src.start(startAt);
        nextTime = startAt + buf.duration;
      },
      close(){ try{ if(workletNode) workletNode.disconnect(); ctx.close(); }catch(_){} }
    };
  },
  createVideoRenderer(canvas, config){
    if(typeof VideoDecoder === 'undefined') throw new Error('WebCodecs VideoDecoder unavailable');
    const ctx = canvas.getContext('2d');
    const decoder = new VideoDecoder({
      output(frame){
        try{
          if(canvas.width !== frame.displayWidth) canvas.width = frame.displayWidth;
          if(canvas.height !== frame.displayHeight) canvas.height = frame.displayHeight;
          ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
        }finally{
          try{ frame.close(); }catch(_){}
        }
      },
      error(err){ console.warn('WebCodecs VideoDecoder error:', err); }
    });
    decoder.configure(config || { codec: 'avc1.42E01E' });
    return decoder;
  }
};

function openMediaModal(initialUrl=''){
  const tab=getActiveTab();
  if(initialUrl)DOM.mediaUrlInput.value=initialUrl;
  else if(tab&&tab.detectedMedia&&tab.detectedMedia.length&&!DOM.mediaUrlInput.value){
    DOM.mediaUrlInput.value=tab.detectedMedia[0];
  }
  renderDetectedMedia();
  DOM.mediaModal.classList.add('on');
  if(initialUrl)playInCinema(initialUrl);
}
function closeMediaModal(){
  DOM.mediaModal.classList.remove('on');
  if(state.hlsInstance){try{state.hlsInstance.destroy();}catch(e){}state.hlsInstance=null;}
  if(state.shakaPlayer){try{state.shakaPlayer.destroy();}catch(e){}state.shakaPlayer=null;}
  const v=$('#cinema-video');
  if(v&&v.pause)v.pause();
}
$('#media-close-btn').onclick=closeMediaModal;

function renderDetectedMedia(){
  const tab=getActiveTab();
  const list=(tab&&tab.detectedMedia)||[];
  DOM.detectedMediaCount.textContent=String(list.length);
  if(DOM.mediaBtn){
    DOM.mediaBtn.style.display=list.length>0?'flex':'none';
  }
  if(DOM.mediaBadge){
    DOM.mediaBadge.style.display=list.length?'inline-block':'none';
    DOM.mediaBadge.textContent=String(list.length);
  }
  if(!list.length){
    DOM.detectedMediaList.innerHTML='<div style="padding:12px;text-align:center;color:var(--text-2);font-size:11.5px">No media streams detected on this tab.</div>';
    return;
  }
  DOM.detectedMediaList.innerHTML='';
  list.forEach(mUrl=>{
    const row=document.createElement('div');
    row.className='media-row';
    row.innerHTML=`<div class="m-url" title="${escapeAttr(mUrl)}">${escapeHtml(mUrl)}</div>
      <button class="btn btn-sm primary" data-act="play">Play</button>
      <button class="btn btn-sm" data-act="dl">Save</button>`;
    row.querySelector('[data-act="play"]').onclick=()=>{
      DOM.mediaUrlInput.value=mUrl;
      playInCinema(mUrl);
    };
    row.querySelector('[data-act="dl"]').onclick=async()=>{
      try{
        const res=await workerFetch(mUrl,{wantBinary:true});
        const blob=new Blob([res.buf||res.body||''],{type:res.ctype||'video/mp4'});
        const name=(new URL(mUrl).pathname.split('/').pop())||'media_stream.mp4';
        addDownloadRecord({filename:name,url:mUrl,mime:res.ctype||'video/mp4',size:blob.size,blob});
      }catch(err){
        window.open(mUrl,'_blank');
      }
    };
    DOM.detectedMediaList.appendChild(row);
  });
}

async function playInCinema(rawUrl){
  const url=(rawUrl||DOM.mediaUrlInput.value||'').trim();
  if(!url)return;
  if(state.hlsInstance){try{state.hlsInstance.destroy();}catch(e){}state.hlsInstance=null;}
  const embed=ScramjetEngine.detectVideoEmbed(url);
  if(embed&&(embed.type==='youtube'||embed.type==='vimeo')){
    DOM.cinemaContainer.innerHTML=`<iframe src="${escapeAttr(embed.embedUrl)}" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
    return;
  }
  DOM.cinemaContainer.innerHTML=`<video id="cinema-video" controls autoplay playsinline></video>`;
  const video=$('#cinema-video');
  if(state.shakaPlayer){try{await state.shakaPlayer.destroy();}catch(e){}state.shakaPlayer=null;}
  if(/\.(mpd|m3u8)(\?.*)?$/i.test(url)){
    try{
      if(typeof shaka === 'undefined') await PB.LazyLibs.ensureShaka();
      if(typeof shaka !== 'undefined' && shaka.Player && shaka.Player.isBrowserSupported()){
        shaka.polyfill.installAll();
        if(shaka.net && shaka.net.NetworkingEngine && !shaka.net.NetworkingEngine._pbRegistered){
          shaka.net.NetworkingEngine._pbRegistered = true;
          const pbPlugin = function(uri, request){
            let aborted = false;
            const promise = (async () => {
              const res = await workerFetch(uri, {
                method: request.method || 'GET',
                headers: request.headers || {},
                body: request.body || null,
                wantBinary: true
              });
              const raw = res && (res.buf || res.body);
              const data = raw instanceof ArrayBuffer ? raw : (ArrayBuffer.isView(raw) ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) : new TextEncoder().encode(String(raw || '')).buffer);
              return { uri: res.finalUrl || uri, originalUri: uri, data, headers: res.headers || {}, timeMs: 1 };
            })();
            return new shaka.util.AbortableOperation(promise, () => { aborted = true; return Promise.resolve(); });
          };
          shaka.net.NetworkingEngine.registerScheme('https', pbPlugin, shaka.net.NetworkingEngine.PluginPriority.PREFERRED);
          shaka.net.NetworkingEngine.registerScheme('http', pbPlugin, shaka.net.NetworkingEngine.PluginPriority.PREFERRED);
        }
        const player = new shaka.Player();
        await player.attach(video);
        state.shakaPlayer = player;
        await player.load(url);
        video.play().catch(()=>{});
        return;
      }
    }catch(_){}
  }

  video.src=url;
  video.onerror=async()=>{
    try{
      const res=await workerFetch(url,{wantBinary:true});
      if(res&&res.buf){
        const ctype=(res.ctype||'').toLowerCase();
        if(/opus/i.test(ctype+url) && MediaCodecPipeline.isSupported()){
          try{
            const pcm=MediaCodecPipeline.createPcmPlayer(48000,2);
            const opusTx=MediaCodecPipeline.createOpusTransform({codec:'opus',sampleRate:48000,numberOfChannels:2});
            if(pcm&&opusTx){
              const writer=opusTx.writable.getWriter();
              opusTx.readable.pipeTo(new WritableStream({write(chunk){pcm.feed(chunk);}})).catch(()=>{});
              await writer.write({data:new Uint8Array(res.buf),timestamp:0,key:true});
              await writer.close();
              return;
            }
          }catch(_){}
        }
        const blob=new Blob([res.buf],{type:res.ctype||'video/mp4'});
        video.src=URL.createObjectURL(blob);
        video.play().catch(()=>{});
      }
    }catch(e){}
  };
}

$('#media-play-btn').onclick=()=>playInCinema(DOM.mediaUrlInput.value);
$('#media-pip-btn').onclick=()=>{
  const v=$('#cinema-video');
  if(v&&v.requestPictureInPicture)v.requestPictureInPicture().catch(()=>{});
};
$('#media-dl-btn').onclick=async()=>{
  const url=(DOM.mediaUrlInput.value||'').trim();
  if(!url)return;
  try{
    const res=await workerFetch(url,{wantBinary:true});
    const blob=new Blob([res.buf||res.body||''],{type:res.ctype||'video/mp4'});
    const name=(new URL(url).pathname.split('/').pop())||'video.mp4';
    addDownloadRecord({filename:name,url,mime:res.ctype||'video/mp4',size:blob.size,blob});
  }catch(err){
    showError('Download Failed',String(err.message||err));
  }
};
