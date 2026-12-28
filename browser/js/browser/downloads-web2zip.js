"use strict";

/* ===================== DOWNLOADS & WEB2ZIP ARCHIVER ===================== */
function addDownloadRecord({filename,url,mime,size,blob}){
  const ts=Date.now();
  const blobUrl=blob?URL.createObjectURL(blob):null;
  const rec={id:ts,filename,url:url||'',mime:mime||'application/octet-stream',size:size||(blob?blob.size:0),ts,blobUrl};
  state.downloads.unshift(rec);
  state.downloads=state.downloads.slice(0,100);
  store.set('dl',state.downloads.map(d=>({id:d.id,filename:d.filename,url:d.url,mime:d.mime,size:d.size,ts:d.ts})));
  if(WasmDB.ready)WasmDB.insertDownload(rec.filename,rec.url,rec.mime,rec.size,rec.ts);
  updateDownloadsBadge();
  renderDownloads();
  if(blob)downloadFile(filename,blob,mime);
  return rec;
}

function updateDownloadsBadge(){
  const n=state.downloads.length;
  if(DOM.dlBadge){
    DOM.dlBadge.style.display=n>0?'inline-block':'none';
    DOM.dlBadge.textContent=String(n);
  }
}

function openDownloads(){renderDownloads();DOM.downloadsPage.classList.add('on');}
function closeDownloads(){DOM.downloadsPage.classList.remove('on');}
function renderDownloads(){
  if(!DOM.downloadsList)return;
  DOM.downloadsList.innerHTML='';
  if(!state.downloads.length){
    DOM.downloadsList.innerHTML=`<div class="empty-state"><div class="icon">${svg('download')}</div><div>No downloads yet</div></div>`;
    return;
  }
  state.downloads.forEach((d,idx)=>{
    const row=document.createElement('div');
    row.className='list-item';
    const isZip=/\.zip$/i.test(d.filename);
    row.innerHTML=`<div class="li-icon">${svg(isZip?'zip':'download')}</div>
      <div class="li-meta">
        <div class="li-title">${escapeHtml(d.filename)} <span style="font-size:11px;color:var(--accent);margin-left:6px">${escapeHtml(formatBytes(d.size))}</span></div>
        <div class="li-url">${escapeHtml(d.url||d.mime||'Local archive')} · ${new Date(d.ts).toLocaleTimeString()}</div>
      </div>
      ${d.blobUrl?`<button class="btn btn-sm" data-act="save">Save</button>`:''}
      <button class="li-del" title="Remove">${svg('trash')}</button>`;
    const saveBtn=row.querySelector('[data-act="save"]');
    if(saveBtn)saveBtn.onclick=(e)=>{
      e.stopPropagation();
      const a=document.createElement('a');
      a.href=d.blobUrl;a.download=d.filename;a.click();
    };
    row.querySelector('.li-del').onclick=(e)=>{
      e.stopPropagation();
      if(d.blobUrl)URL.revokeObjectURL(d.blobUrl);
      state.downloads.splice(idx,1);
      store.set('dl',state.downloads.map(x=>({id:x.id,filename:x.filename,url:x.url,mime:x.mime,size:x.size,ts:x.ts})));
      updateDownloadsBadge();
      renderDownloads();
    };
    row.onclick=()=>{
      if(d.url&&/^https?:/i.test(d.url)){const tab=getActiveTab();if(tab)tab.navigate(d.url);closeDownloads();}
    };
    DOM.downloadsList.appendChild(row);
  });
}

$('#downloads-back').onclick=closeDownloads;
$('#downloads-clear').onclick=async()=>{
  const ok=await showDialog({title:'Clear Downloads',message:'Clear all download history?',confirmText:'Clear'});
  if(!ok)return;
  state.downloads.forEach(d=>{if(d.blobUrl)URL.revokeObjectURL(d.blobUrl);});
  state.downloads=[];store.del('dl');
  if(WasmDB.ready)WasmDB.clearDownloads();
  updateDownloadsBadge();renderDownloads();
};
$('#downloads-url-btn').onclick=async()=>{
  const vals=await showDialog({
    title:'Download File from URL',
    message:'Enter a direct file URL to download:',
    fields:[{placeholder:'https://example.com/file.pdf',value:'',kb:'url'}],
    confirmText:'Download'
  });
  if(!vals||!vals[0])return;
  const target=normalizeUrl(vals[0]);
  try{
    const res=await workerFetch(target,{wantBinary:true});
    const blob=new Blob([res.buf||res.body||''],{type:res.ctype||'application/octet-stream'});
    const name=(new URL(target).pathname.split('/').pop())||'download.bin';
    addDownloadRecord({filename:name,url:target,mime:res.ctype,size:blob.size,blob});
  }catch(err){
    showError('Download Failed',String(err.message||err));
  }
};
$('#downloads-web2zip-btn').onclick=()=>{closeDownloads();openWeb2ZipModal(true);};

function openWeb2ZipModal(autoRun=true){
  const tab=getActiveTab();
  const hasPage=!!(tab&&tab.url&&tab.url!=='about:blank');
  DOM.web2zipUrlInput.value=hasPage?tab.url:'https://example.com';
  DOM.web2zipProg.style.width='0%';
  DOM.web2zipLog.textContent='Preparing offline archive…';
  DOM.web2zipModal.classList.add('on');
  if(autoRun&&hasPage){
    setTimeout(()=>{const b=$('#web2zip-start');if(b&&!b.disabled)b.click();},60);
  }
}
$('#web2zip-close').onclick=()=>DOM.web2zipModal.classList.remove('on');

async function getHtmlForWeb2Zip(targetUrl){
  const tab=getActiveTab();
  if(tab&&tab.url===targetUrl){
    if(tab.stream&&tab.stream.fullHtml)return tab.stream.fullHtml;
    try{
      const doc=tab.iframe.contentDocument;
      if(doc&&doc.documentElement)return '<!DOCTYPE html>\n'+doc.documentElement.outerHTML;
    }catch(e){}
  }
  const cached=WasmDB.getCache(targetUrl);
  if(cached&&cached.body)return cached.body;
  const res=await workerFetch(targetUrl);
  return res.body||'';
}

$('#web2zip-singlehtml').onclick=async()=>{
  const target=normalizeUrl(DOM.web2zipUrlInput.value||'https://example.com');
  if(!target)return;
  DOM.web2zipLog.textContent='Saving HTML for '+target+'…';
  DOM.web2zipProg.style.width='50%';
  try{
    const html=await getHtmlForWeb2Zip(target);
    const host=(new URL(target).hostname||'page').replace(/[^a-z0-9.-]/gi,'_');
    const blob=new Blob([html],{type:'text/html;charset=utf-8'});
    DOM.web2zipProg.style.width='100%';
    DOM.web2zipLog.textContent='Saved '+host+'.html ('+formatBytes(blob.size)+')';
    addDownloadRecord({filename:`${host}.html`,url:target,mime:'text/html',size:blob.size,blob});
  }catch(err){
    DOM.web2zipLog.textContent='Error: '+String(err.message||err);
  }
};

$('#web2zip-start').onclick=async()=>{
  if(typeof JSZip==='undefined'){
    DOM.web2zipLog.textContent='Loading JSZip library…';
    try{ await PB.LazyLibs.ensureJSZip(); }
    catch(e){ showError('Archive Error','Could not load JSZip: '+String(e.message||e)); return; }
  }
  const target=normalizeUrl(DOM.web2zipUrlInput.value||'https://example.com');
  if(!target)return;
  const btn=$('#web2zip-start');
  btn.disabled=true;
  DOM.web2zipProg.style.width='8%';
  DOM.web2zipLog.textContent='Fetching document: '+target;
  try{
    let html=await getHtmlForWeb2Zip(target);
    if(!html)html=`<!DOCTYPE html><html><head><title>${escapeHtml(target)}</title></head><body><h1>Offline Snapshot: ${escapeHtml(target)}</h1></body></html>`;
    const zip=new JSZip();
    const parser=new DOMParser();
    const doc=parser.parseFromString(html,'text/html');
    const assets=[];

    doc.querySelectorAll('link[rel="stylesheet"][href]').forEach((el,i)=>{
      try{
        const abs=new URL(el.getAttribute('href'),target).href;
        const localPath=`css/style_${i+1}.css`;
        assets.push({url:abs,localPath,type:'text',el,attr:'href'});
      }catch(e){}
    });
    doc.querySelectorAll('script[src]').forEach((el,i)=>{
      try{
        const src=el.getAttribute('src');
        if(src&&!src.includes('eruda')&&!src.includes('sql-wasm')){
          const abs=new URL(src,target).href;
          const localPath=`js/script_${i+1}.js`;
          assets.push({url:abs,localPath,type:'text',el,attr:'src'});
        }
      }catch(e){}
    });
    doc.querySelectorAll('img[src]').forEach((el,i)=>{
      try{
        const src=el.getAttribute('src');
        if(src&&!/^(data:|blob:)/i.test(src)){
          const abs=new URL(src,target).href;
          const ext=(new URL(abs).pathname.split('.').pop()||'png').replace(/[^a-z0-9]/gi,'').slice(0,4)||'png';
          const localPath=`assets/img_${i+1}.${ext}`;
          assets.push({url:abs,localPath,type:'binary',el,attr:'src'});
        }
      }catch(e){}
    });

    const capped=assets.slice(0,24);
    for(let i=0;i<capped.length;i++){
      const item=capped[i];
      const pct=15+Math.round(((i+1)/Math.max(1,capped.length))*65);
      DOM.web2zipProg.style.width=pct+'%';
      DOM.web2zipLog.textContent=`Bundling asset (${i+1}/${capped.length}): ${item.localPath}`;
      try{
        const res=await workerFetch(item.url,{wantBinary:item.type==='binary'});
        if(item.type==='binary'&&res.buf){
          zip.file(item.localPath,res.buf);
        }else{
          zip.file(item.localPath,res.body||'');
        }
        item.el.setAttribute(item.attr,item.localPath);
      }catch(_){}
    }

    doc.querySelectorAll('base').forEach(b=>b.remove());
    const rewrittenHtml='<!DOCTYPE html>\n'+doc.documentElement.outerHTML;
    zip.file('index.html',rewrittenHtml);
    zip.file('original_source.html',html);

    DOM.web2zipProg.style.width='90%';
    DOM.web2zipLog.textContent='Compressing .zip archive…';
    const zipBlob=await zip.generateAsync({type:'blob',compression:'DEFLATE'});
    const host=(new URL(target).hostname||'website').replace(/[^a-z0-9.-]/gi,'_');
    const filename=`${host}.zip`;

    DOM.web2zipProg.style.width='100%';
    DOM.web2zipLog.textContent=`Saved ${filename} (${formatBytes(zipBlob.size)})`;
    addDownloadRecord({filename,url:target,mime:'application/zip',size:zipBlob.size,blob:zipBlob});
  }catch(err){
    DOM.web2zipLog.textContent='Error: '+String(err.message||err);
  }finally{
    btn.disabled=false;
  }
};
