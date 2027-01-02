"use strict";

/* ===================== SCRAMJET REWRITER & STREAM ENGINE ===================== */
const ScramjetEngine = {
  unwrapSearchRedirect(rawUrl){
    try{
      const u=new URL(rawUrl);
      // Unwrap DuckDuckGo /l/?uddg= redirect links so search result clicks navigate immediately
      if(u.hostname.includes('duckduckgo.com')&&u.pathname.startsWith('/l/')&&u.searchParams.get('uddg')){
        return u.searchParams.get('uddg');
      }
      // Unwrap Google /url?q= redirect links
      if(u.hostname.includes('google.')&&u.pathname==='/url'&&(u.searchParams.get('q')||u.searchParams.get('url'))){
        return u.searchParams.get('q')||u.searchParams.get('url');
      }
    }catch(e){}
    return rawUrl;
  },
  detectVideoEmbed(rawUrl){
    try{
      const u=new URL(rawUrl);
      const h=u.hostname.toLowerCase().replace(/^www\./,'').replace(/^m\./,'');
      if(h==='youtube.com'||h==='youtu.be'||h==='youtube-nocookie.com'){
        let vid=u.searchParams.get('v');
        if(!vid&&h==='youtu.be')vid=u.pathname.slice(1).split('/')[0];
        if(!vid&&u.pathname.startsWith('/shorts/'))vid=u.pathname.split('/')[2];
        if(!vid&&u.pathname.startsWith('/embed/'))vid=u.pathname.split('/')[2];
        if(vid&&/^[A-Za-z0-9_-]{6,15}$/.test(vid)){
          return {type:'youtube',embedUrl:`https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&playsinline=1`,videoId:vid};
        }
      }
      if(h==='vimeo.com'&&/^\/\d+/.test(u.pathname)){
        const id=u.pathname.slice(1).split('/')[0];
        return {type:'vimeo',embedUrl:`https://player.vimeo.com/video/${id}?autoplay=1`};
      }
      if(/\.(m3u8)(\?.*)?$/i.test(u.pathname+u.search)){
        return {type:'hls',streamUrl:rawUrl};
      }
      if(/\.(mp4|webm|ogv|mov)(\?.*)?$/i.test(u.pathname+u.search)){
        return {type:'video',streamUrl:rawUrl};
      }
      if(/\.(mp3|wav|ogg|flac|m4a)(\?.*)?$/i.test(u.pathname+u.search)){
        return {type:'audio',streamUrl:rawUrl};
      }
    }catch(e){}
    return null;
  },
  rewriteJs(jsText, baseUrl){
    if(!jsText)return jsText;
    const strLiterals=[];
    const masked=String(jsText).replace(/(["\x27])(?:\\.|(?!\1)[^\\\r\n]){0,400}\1/g,(m)=>{
      if(!/location|\b(?:top|parent)\b/.test(m))return m;
      const idx=strLiterals.length;
      strLiterals.push(m);
      return `"__SJ_STR_${idx}__"`;
    });
    let out=masked
      .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.href\s*=\s*(?![=])/g,'window.__sjLocationHref=')
      .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.(assign|replace)\s*\(/g,'window.__sjNavAssign(')
      .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.reload\s*\(/g,'window.__sjLoc.reload(')
      .replace(/(?<![.:\w$])(?:window|document|self|top|parent|globalThis)\.location\s*=\s*(?![=])/g,'window.__sjLocationHref=')
      .replace(/(?<![.:\w$])(?:(?:window|document|self|top|parent|globalThis)\.)?location\.(origin|protocol|host|hostname|port|pathname|search|hash|href|ancestorOrigins|toString|valueOf)\b/g,'window.__sjLoc.$1')
      .replace(/(?<![.:\w$])location\s*\[\s*(['"])href\1\s*\]/g,'window.__sjLoc.href')
      .replace(/(?<![.:\w$])location\s*\[\s*(['"])(assign|replace)\1\s*\]/g,'window.__sjLoc.$2')
      .replace(/(?<![.:\w$])location\s*\[\s*(['"])reload\1\s*\]/g,'window.__sjLoc.reload')
      .replace(/(?<![.:\w$])location\s*\[\s*(['"])(origin|protocol|host|hostname|port|pathname|search|hash)\1\s*\]/g,'window.__sjLoc.$2')
      .replace(/(?<![.:\w$])(window|document)\.location\b(?!\s*=(?![=]))/g,'$1.__sjLoc')
      .replace(/(?<![.:\w$])(self|top|parent|globalThis)\.location\b(?!\s*=(?![=]))/g,'window.__sjLoc')
      .replace(/(?<![.:\w$])window\.top\b(?!\s*=(?![=]))/g,'window.__sjTop')
      .replace(/(?<![.:\w$])window\.parent\b(?!\s*=(?![=]))/g,'window.__sjParent');
    if(strLiterals.length){
      out=out.replace(/"__SJ_STR_(\d+)__"/g,(_,i)=>strLiterals[Number(i)]);
    }
    if(baseUrl){
      out=out.replace(/\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,(m,q,spec)=>{
        if(/^(https?:|data:|blob:|javascript:)/i.test(spec))return m;
        try{return 'import('+q+new URL(spec, baseUrl).href+q+')';}catch(e){return m;}
      });
    }
    return out;
  },
  rewriteCss(cssText,cssBaseUrl){
    if(!cssText)return cssText;
    let out=cssText.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?/gi,(m,q,raw)=>{
      const trimmed=(raw||'').trim();
      if(!trimmed||/^(data:|blob:|#|https?:)/i.test(trimmed))return m;
      try{
        const abs=new URL(trimmed,cssBaseUrl).href;
        return '@import "'+abs+'"';
      }catch(e){return m;}
    });
    return out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,(m,q,raw)=>{
      const trimmed=(raw||'').trim();
      if(!trimmed||/^(data:|blob:|#|https?:)/i.test(trimmed))return m;
      try{
        const abs=new URL(trimmed,cssBaseUrl).href;
        return `url("${abs}")`;
      }catch(e){return m;}
    });
  },
  rewriteHtmlChunk(html,baseUrl){
    if(!html)return html;
    let out=html;
    out=out.replace(/<meta[^>]*http-equiv=["']?(content-security-policy|x-frame-options)["']?[^>]*>/gi,'');
    out=out.replace(/<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["']?\s*\d+\s*;\s*url=([^"'>\s]+)["']?[^>]*>/gi,(m,target)=>{
      try{
        const cleanTarget=String(target||'').replace(/&amp;/gi,'&').replace(/^['"]|['"]$/g,'');
        const resolved=new URL(cleanTarget,baseUrl).href;
        return `<script>try{(window.__sjHostPost?window.__sjHostPost({type:'nav',url:${JSON.stringify(resolved)},method:'GET'}):window.parent.postMessage({type:'nav',url:${JSON.stringify(resolved)},method:'GET'},'*'));}catch(e){}<\/script>`;
      }catch(e){return '';}
    });
    // Strip integrity, nonce, and crossorigin attributes on the first pass
    out=out.replace(/\s(integrity|crossorigin)(=["'][^"']*["'])?/gi,'');
    // Resolve protocol-relative URLs (src="//..." or href="//...") against baseUrl protocol on the first pass
    const proto=(()=>{try{return new URL(baseUrl).protocol;}catch(e){return 'https:';}})();
    out=out.replace(/\b(src|href|action|poster)=(["'])\/\/([^"']+)/gi,(m,attr,q,rest)=>`${attr}=${q}${proto}//${rest}`);
    // Rewrite inline style="...url(...)..." attributes on the first pass
    out=out.replace(/\bstyle=(["'])([^"']*url\([^"']*\)[^"']*)\1/gi,(m,q,st)=>`style=${q}${this.rewriteCss(st,baseUrl)}${q}`);
    // Attach immediate Scramjet subresource healer to <link rel="stylesheet">, <script src>, and <img src>
    out=out.replace(/<link\b([^>]*\brel=["']?stylesheet["']?[^>]*?)>/gi,(m,attrs)=>{
      if(/onerror=/i.test(attrs))return m;
      return `<link${attrs} onerror="window.__sjHealResource&&window.__sjHealResource(this)">`;
    });
    out=out.replace(/<img\b([^>]*\bsrc=["'][^"']+["'][^>]*?)>/gi,(m,attrs)=>{
      if(/onerror=/i.test(attrs))return m;
      return `<img${attrs} onerror="window.__sjHealResource&&window.__sjHealResource(this)">`;
    });
    out=out.replace(/<(video|audio|source)\b([^>]*\bsrc=["'][^"']+["'][^>]*?)>/gi,(m,tag,attrs)=>{
      if(/onerror=/i.test(attrs))return m;
      return `<${tag}${attrs} onerror="window.__sjHealResource&&window.__sjHealResource(this)">`;
    });
    out=out.replace(/<script\b([^>]*\bsrc=["'][^"']+["'][^>]*?)>/gi,(m,attrs)=>{
      if(/onerror=/i.test(attrs))return m;
      return `<script${attrs} onerror="window.__sjHealResource&&window.__sjHealResource(this)">`;
    });
    // Rewrite inline <style> blocks so relative url(...) resolve against baseUrl
    out=out.replace(/<style(\b[^>]*)>([\s\S]*?)<\/style>/gi,(m,attrs,css)=>
      `<style${attrs}>${this.rewriteCss(css,baseUrl)}</style>`
    );
    // Rewrite inline <script> blocks so location.href / location.assign / location.replace route through Scramjet
    out=out.replace(/<script(\b(?![^>]*\bsrc=)[^>]*)>([\s\S]*?)<\/script>/gi,(m,attrs,js)=>{
      if(/\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap|speculationrules|text\/template)["']?/i.test(attrs||'')) return m;
      return `<script${attrs}>${this.rewriteJs(js, baseUrl)}<\/script>`;
    });
    // Rewrite relative srcset URLs to absolute URLs
    out=out.replace(/\bsrcset=["']([^"']+)["']/gi,(m,val)=>{
      try{
        const parts=val.split(',').map(part=>{
          const segs=part.trim().split(/\s+/);
          if(!segs[0]||/^(data:|blob:)/i.test(segs[0]))return part;
          segs[0]=new URL(segs[0],baseUrl).href;
          return segs.join(' ');
        });
        return `srcset="${parts.join(', ')}"`;
      }catch(e){return m;}
    });
    return out;
  }
};
window.ScramjetEngine = ScramjetEngine;
