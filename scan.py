"""Vault in-store size match: an installable web app (PWA).

A shelf-tag QR code opens /scan on any phone. The shopper picks a tee they
already own and gets a recommended size for the brand on the tag. It uses
the same /meta, /get_fit and /sync_state endpoints as the Shopify widget
and the Chrome extension, so events land in the same tracking_events table.

URL parameters
  b  target brand, as named in the database (for example Snitch). Optional:
     when missing or unknown the shopper picks it first.
  s  store code, for example the store or mall name. Optional.
  p  product or rack label. Optional.

Routes added: /scan, /manifest.webmanifest, /sw.js and the icon files.

Wire it up in api.py with two lines:
  from scan import router as scan_router
  app.include_router(scan_router)
"""
import os

import time
from collections import defaultdict, deque
from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response

router = APIRouter()
ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scan_assets")

MANIFEST = {
    "name": "Vault Size Match",
    "short_name": "Vault",
    "description": "Find your size in any brand from a tee you already own.",
    "start_url": "/scan?src=pwa",
    "scope": "/",
    "display": "standalone",
    "orientation": "portrait",
    "background_color": "#0b1210",
    "theme_color": "#0b1210",
    "icons": [
        {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"},
        {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png"},
        {"src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}

SW = r"""const V = 'vault-scan-v3';
const SHELL = ['/scan', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname === '/meta') {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(V).then((ch) => ch.put(req, c)); return r; }).catch(() => caches.match(req)));
    return;
  }
  if (SHELL.indexOf(url.pathname) > -1) {
    e.respondWith(fetch(req, { cache: 'no-store' }).then((r) => { const c = r.clone(); caches.open(V).then((ch) => ch.put(req, c)); return r; }).catch(() => caches.match(req, { ignoreSearch: true })));
  }
});
"""

PAGE = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b1210">
<meta name="robots" content="noindex">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>Find your size</title>
<style>
:root{--h:160;--bg:#0b1210;--fg:#e8f0ec;--muted:#8fa399;--line:rgba(255,255,255,.1);--card:rgba(255,255,255,.05);
 --ac:hsl(var(--h) 62% 58%);--ac2:hsl(var(--h) 62% 30%);--acs:hsl(var(--h) 55% 58% / .16);--err:#f0a06a}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;min-height:100%}
body{background:var(--bg);color:var(--fg);font-family:ui-rounded,"SF Pro Rounded",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.45;
 background-image:radial-gradient(120% 60% at 50% -10%,var(--acs),transparent 70%);background-repeat:no-repeat;
 padding:max(18px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(22px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))}
#app{max-width:440px;margin:0 auto;min-height:calc(100vh - 40px);display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:26px}
.mark{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:.14em;font-size:13px}
.mark i{width:26px;height:26px;border:2px solid var(--ac);border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:12px;letter-spacing:0;color:var(--fg)}
.dots{display:flex;gap:6px}.dots b{width:22px;height:4px;background:var(--line);transition:background .3s}.dots b.on{background:var(--ac)}
.eyebrow{margin:0 0 6px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--ac);font-weight:700}
h1{margin:0 0 6px;font-size:30px;line-height:1.1;letter-spacing:-.02em}
.lead{margin:0 0 20px;color:var(--muted);font-size:15px}
.panel{animation:rise .35s ease both;flex:1;display:flex;flex-direction:column}
@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.search{width:100%;font:inherit;font-size:16px;padding:14px 16px;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:14px;margin-bottom:12px}
.search::placeholder{color:var(--muted)}
.search:focus-visible,.chip:focus-visible,.btn:focus-visible,.ghost:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
.chips{display:flex;flex-wrap:wrap;gap:9px;max-height:46vh;overflow:auto;padding:2px 2px 8px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{font:inherit;font-size:15px;font-weight:600;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:11px 17px;cursor:pointer;transition:transform .12s,background .2s,border-color .2s}
.chip:active{transform:scale(.96)}
.chip.sel{background:var(--ac);border-color:var(--ac);color:#06100c}
.chip.big{min-width:62px;text-align:center;padding:14px 18px;font-size:17px}
.lab{margin:18px 0 9px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);font-weight:700}
.back{background:none;border:0;color:var(--muted);font:inherit;font-size:14px;padding:6px 0;margin-bottom:10px;cursor:pointer;align-self:flex-start}
.reveal{text-align:center;margin:8px 0 18px}
.ring{width:210px;height:210px;margin:6px auto 18px;border-radius:50%;display:grid;place-items:center;position:relative;background:radial-gradient(closest-side,var(--ac2),transparent 72%)}
.ring svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.ring circle{fill:none;stroke-width:5;stroke-linecap:round}
.ring .tr{stroke:var(--line)}.ring .pr{stroke:var(--ac);stroke-dasharray:597;stroke-dashoffset:597;animation:draw 1s .1s ease forwards}
@keyframes draw{to{stroke-dashoffset:0}}
.sz{font-size:86px;font-weight:800;letter-spacing:-.03em;line-height:1;animation:pop .5s .45s cubic-bezier(.2,1.4,.4,1) both}
@keyframes pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
.based{color:var(--muted);font-size:14px;margin:0 0 6px}
.reqbox{margin-top:18px;padding-top:14px;border-top:1px solid var(--line);text-align:left}
.reqbox .ghost{margin-top:10px;width:100%}
.note{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:13px 15px;font-size:14px;margin:12px 0 0;text-align:left}
.btn{font:inherit;font-weight:700;font-size:16px;width:100%;padding:16px;border:0;border-radius:14px;background:var(--ac);color:#06100c;cursor:pointer;margin-top:auto}
.ghost{font:inherit;font-weight:600;font-size:15px;width:100%;padding:14px;border-radius:14px;border:1px solid var(--line);background:none;color:var(--fg);cursor:pointer;margin-top:10px}
.spacer{height:16px}
.load{text-align:center;margin:auto 0;color:var(--muted)}
.spin{width:38px;height:38px;border:3px solid var(--line);border-top-color:var(--ac);border-radius:50%;margin:0 auto 16px;animation:sp 1s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}
.err{color:var(--err);font-size:14px;margin-top:12px}
.fine{margin:22px 0 0;font-size:11.5px;color:var(--muted);text-align:center}
[hidden]{display:none!important}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.ring .pr{stroke-dashoffset:0}}
</style>
</head>
<body>
<div id="app">
  <div class="top"><div class="mark"><i>V</i>VAULT</div><div class="dots" id="dots" aria-hidden="true"></div></div>
  <div id="view"></div>
  <p class="fine">We save your first name and the brand, fit and size you pick, and never ask for contact details. We do not share your name with brands. Vault uses this to show your size and improve matches.</p>
</div>
<script>
(function(){
  var q=new URLSearchParams(location.search);
  var wantB=(q.get('b')||'').trim(),STORE=(q.get('s')||'').trim(),PROD=(q.get('p')||'').trim();
  var META=null,TARGET='',REF='',FIT='',SIZE='',STEP=0,steps=[];
  var view=document.getElementById('view'),dots=document.getElementById('dots');
  var uuid;try{uuid=localStorage.getItem('vx_uuid');if(!uuid){uuid='scan-'+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem('vx_uuid',uuid)}}catch(e){uuid='scan-'+Math.random().toString(36).slice(2)}
  function nk(x){return String(x||'').toLowerCase().replace(/^the\s+/,'').replace(/[^a-z0-9]/g,'')}
  if(q.get('reset')){try{localStorage.removeItem('vx_name');localStorage.removeItem('vx_skip');sessionStorage.removeItem('vx_skip')}catch(e){}}
  var VNAME='',SRC=(q.get('ref')||q.get('src')||'').trim().slice(0,60);try{VNAME=localStorage.getItem('vx_name')||''}catch(e){}
  var QSID=null;function qtrack(ev,extra){try{var b=Object.assign({event:ev,visitor_id:uuid,session_id:QSID,brand:TARGET||wantB||null,store_id:STORE||null,product_id:PROD||null,is_pwa:(window.matchMedia&&matchMedia('(display-mode: standalone)').matches)||!!navigator.standalone,user_agent:navigator.userAgent,visitor_name:VNAME||null,src:SRC||null},extra||{});fetch('/qr_event',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b),keepalive:true}).then(function(r){return r.json()}).then(function(d){if(d&&d.session_id)QSID=d.session_id}).catch(function(){})}catch(e){}}
  function track(ev,result){try{if(ev==='size_calculated'){qtrack(ev,{ref_brand:REF,ref_fit:FIT,ref_size:SIZE,recommended_size:(result||'').replace(/^Rec: (\S+).*/,'$1')})}else{qtrack(ev)}}catch(e){}try{fetch('/sync_state',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:ev,product_id:PROD||'store-scan',brand:TARGET||'Unknown Brand',result:result||'N/A',uuid:uuid,price:0,name:PROD||('Store scan'+(STORE?' - '+STORE:'')),url:location.href}),keepalive:true}).catch(function(){})}catch(e){}}
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function hue(name){var h=0;for(var i=0;i<name.length;i++)h=(h*31+name.charCodeAt(i))%360;return h}
  function setAccent(b){document.documentElement.style.setProperty('--h',b?hue(b):160)}
  function paintDots(){dots.innerHTML=steps.map(function(s,i){return '<b class="'+(i<=STEP?'on':'')+'"></b>'}).join('')}

  function loading(msg,sub){view.innerHTML='<div class="panel"><div class="load"><div class="spin"></div><p style="color:var(--fg);font-weight:600;margin:0 0 4px">'+msg+'</p><p style="margin:0;font-size:14px">'+(sub||'')+'</p></div></div>'}

  function loadMeta(attempt){
    attempt=attempt||0;
    var slow=setTimeout(function(){loading('Getting your sizes ready','The sizing engine is waking up. This can take a few seconds.')},1500);
    var ctl=new AbortController(),to=setTimeout(function(){ctl.abort()},20000);
    fetch('/meta',{signal:ctl.signal,cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(m){
      clearTimeout(slow);clearTimeout(to);
      if(!m||!Object.keys(m).length)throw 0;
      META=m;start();
    }).catch(function(){
      clearTimeout(slow);clearTimeout(to);
      if(attempt<3){loading('Getting your sizes ready','Still waking up. Trying again.');setTimeout(function(){loadMeta(attempt+1)},2500)}
      else{view.innerHTML='<div class="panel"><div class="load"><p style="color:var(--fg);font-weight:600">We could not load sizing data</p><p style="font-size:14px">Check your connection, then try again.</p></div><button class="btn" id="retry" type="button">Try again</button></div>';document.getElementById('retry').onclick=function(){loadMeta(0)}}
    });
  }

  function start(){
    var brands=Object.keys(META).sort();
    var hit=brands.filter(function(b){return nk(b)===nk(wantB)})[0];
    steps=hit?['ref','size','result']:['target','ref','size','result'];
    if(hit)TARGET=hit;
    STEP=0;REF=FIT=SIZE='';setAccent(TARGET);
    if(!VNAME){nameScreen(function(){track('store_scan_opened','Scan Opened');render()});return}
    track('store_scan_opened','Scan Opened');
    render();
  }
  function nameScreen(done){
    view.innerHTML='<div class="panel">'+head('Welcome','What should we call you?','Add your first name to start. It keeps your size checks together. We never share it.')+
      '<input class="search" id="nm" type="text" maxlength="40" placeholder="Your first name" autocomplete="given-name" aria-label="Your first name"><button class="btn" id="nmgo" type="button" disabled>Start</button></div>';
    dots.innerHTML='';
    var inp=document.getElementById('nm'),go=document.getElementById('nmgo');
    function ok(){return inp.value.trim().length>=2}
    function submit(){
      if(!ok())return;
      VNAME=inp.value.trim().slice(0,40);
      try{localStorage.setItem('vx_name',VNAME)}catch(e){}
      paintDots();done();
    }
    inp.oninput=function(){go.disabled=!ok()};
    inp.onkeydown=function(e){if(e.key==='Enter')submit()};
    go.onclick=submit;
    setTimeout(function(){try{inp.focus()}catch(e){}},50);
  }

  function head(eyebrow,title,lead){return '<p class="eyebrow">'+eyebrow+'</p><h1>'+title+'</h1><p class="lead">'+lead+'</p>'}
  function backBtn(){return STEP>0&&steps[STEP]!=='result'?'<button class="back" type="button" id="bk">← Back</button>':''}

  function render(){
    paintDots();
    var s=steps[STEP],brands=Object.keys(META).sort(),h='';
    if(s==='target'){
      h='<div class="panel">'+head('Step '+(STEP+1)+' of '+(steps.length-1),'Which brand are you<br>buying?','Pick the brand whose tag you are looking at.')+
        '<input class="search" id="sr" type="search" placeholder="Search brands" autocomplete="off" aria-label="Search brands"><div class="chips" id="ch"></div>'+reqBox()+'</div>';
      view.innerHTML=h;chips(brands,'',function(b){TARGET=b;setAccent(b);STEP++;render()});
    }else if(s==='ref'){
      h='<div class="panel">'+backBtn()+head('Step '+(STEP+1)+' of '+(steps.length-1),'Which brand is the tee<br>you already own?',(TARGET?'Pick a tee that fits you well. We use its size to find your size in '+esc(TARGET)+'.':'Pick a tee that fits you well. We use its size to find your size in the new brand.'))+
        '<input class="search" id="sr" type="search" placeholder="Search brands" autocomplete="off" aria-label="Search brands"><div class="chips" id="ch"></div>'+reqBox()+'</div>';
      view.innerHTML=h;chips(brands.filter(function(b){return b!==TARGET||brands.length<2}),REF,function(b){REF=b;FIT='';SIZE='';var f=Object.keys(META[b]||{});if(f.length===1)FIT=f[0];STEP++;render()});
    }else if(s==='size'){
      var fits=Object.keys(META[REF]||{});
      h='<div class="panel">'+backBtn()+head('Step '+(STEP+1)+' of '+(steps.length-1),'Which '+esc(REF)+' fit<br>and size is it?','Check the label on your '+esc(REF)+' tee, then tap the fit and size printed on it.')+
        (fits.length>1?'<p class="lab">Fit style</p><div class="chips" id="fits"></div>':'')+
        '<p class="lab">Size</p><div class="chips" id="szs"></div><p class="err" id="er" role="alert" hidden></p></div>';
      view.innerHTML=h;
      if(fits.length>1){var fe=document.getElementById('fits');fits.forEach(function(f){var b=btn(f,f===FIT);b.onclick=function(){FIT=f;SIZE='';render()};fe.appendChild(b)})}
      var sizes=FIT?(META[REF][FIT]||[]):[];var se=document.getElementById('szs');
      if(!FIT){se.innerHTML='<span style="color:var(--muted);font-size:14px">Choose a fit first.</span>'}
      else sizes.forEach(function(z){var b=btn(z,z===SIZE);b.classList.add('big');b.onclick=function(){SIZE=z;calc()};se.appendChild(b)});
    }
    var bk=document.getElementById('bk');if(bk)bk.onclick=function(){STEP--;render()};
    bindReq();
    var sr=document.getElementById('sr');
    if(sr){sr.addEventListener('input',function(){var t=sr.value.trim().toLowerCase();var list=Object.keys(META).sort().filter(function(b){return b.toLowerCase().indexOf(t)>-1});chips(list,s==='ref'?REF:'',s==='target'?function(b){TARGET=b;setAccent(b);STEP++;render()}:function(b){REF=b;FIT='';SIZE='';var f=Object.keys(META[b]||{});if(f.length===1)FIT=f[0];STEP++;render()})})}
    if(STEP===0)pendingCard();
  }
  function btn(t,sel){var b=document.createElement('button');b.type='button';b.className='chip'+(sel?' sel':'');b.textContent=t;return b}
  function chips(list,sel,on){var ch=document.getElementById('ch');ch.innerHTML='';if(!list.length){ch.innerHTML='<span style="color:var(--muted);font-size:14px">No match. Try a different spelling, or tell us below.</span>';return}list.forEach(function(b){var e=btn(b,b===sel);e.onclick=function(){on(b)};ch.appendChild(e)})}

  function calc(){
    loading('Matching your size','');
    var url='/get_fit?ref_brand='+encodeURIComponent(REF)+'&ref_fit='+encodeURIComponent(FIT)+'&ref_size='+encodeURIComponent(SIZE)+'&target_brand='+encodeURIComponent(TARGET)+'&target_fit=match';
    fetch(url,{cache:'no-store'}).then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d}})}).then(function(x){
      if(x.ok&&x.d&&x.d.recommended_size){STEP=steps.length-1;paintDots();result(x.d);track('size_calculated','Rec: '+x.d.recommended_size+' (from '+REF+')')}
      else{fail(x.d);track('match_failed',(x.d&&x.d.code)||'error')}
    }).catch(function(){fail(null)});
  }
  function fail(d){
    var msg=d&&typeof d.detail==='string'?d.detail.replace(/^Engine Error:\s*/,''):'We could not match that one.';
    var code=d&&d.code,missing=code==='ref_brand_missing'||code==='target_brand_missing'||code==='ref_size_missing';
    var hint=code==='size_too_small'?'Pick a different tee you own, or ask in store about this brand\'s larger sizes.':(missing?'':'Try another tee you own.');
    view.innerHTML='<div class="panel"><div class="load"><p style="color:var(--fg);font-weight:600">'+esc(msg)+'</p>'+(hint?'<p style="font-size:14px">'+hint+'</p>':'')+'</div>'+(missing?reqBox():'')+'<button class="btn" id="again" type="button">Try another tee</button></div>';
    document.getElementById('again').onclick=function(){STEP=steps.indexOf('ref');SIZE='';render()};
    bindReq();
  }
  var deferred=null;
  window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();deferred=e;var b=document.getElementById('inst');if(b)b.hidden=false});
  function reqBox(){return '<div class="reqbox"><p class="lab">Can\'t find your brand?</p><p style="margin:0 0 10px;color:var(--muted);font-size:14px">Tell us the brand and we will work on adding it.</p><input class="search" id="rq" type="text" maxlength="80" placeholder="Brand name" autocomplete="off" aria-label="Brand you wear"><button class="ghost" id="rqb" type="button">Request this brand</button><p class="note" id="rqm" role="status" hidden></p></div>'}
  function bindReq(){
    var b=document.getElementById('rqb');if(!b)return;
    b.onclick=function(){
      var i=document.getElementById('rq'),m=document.getElementById('rqm'),v=(i.value||'').trim();
      function say(t){m.hidden=false;m.textContent=t}
      if(!v){say('Type the brand name first.');return}
      var hit=Object.keys(META||{}).filter(function(x){return nk(x)===nk(v)})[0];
      if(hit){say(hit+' is already listed. Search for it above.');return}
      b.disabled=true;
      fetch('/brand_request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brand:v,shopping_brand:TARGET||null,fit:FIT||null,size:SIZE||null,uuid:uuid,store:STORE||null,source:'qr'})})
        .then(function(r){if(!r.ok)throw 0;return r.json()})
        .then(function(d){
          if(d&&d.status==='listed'){say((d.brand||v)+' is already listed. Search for it above.');b.disabled=false;return}
          say('Thanks. We have noted '+v+' and will work on adding it.');i.value='';track('brand_requested',v);
        }).catch(function(){say('We could not send that. Please try again.');b.disabled=false});
    };
  }
  var PEND_KEY='vx_pending';
  function pendGet(){try{return JSON.parse(localStorage.getItem(PEND_KEY)||'[]')}catch(e){return []}}
  function pendSet(a){try{localStorage.setItem(PEND_KEY,JSON.stringify(a.slice(-5)))}catch(e){}}
  function pendAdd(d){var a=pendGet().filter(function(r){return !(r.tb===d.target_brand&&r.mf===d.matched_fit&&r.rs===d.recommended_size&&r.rb===REF&&r.rz===SIZE)});a.push({id:Date.now(),tb:d.target_brand,mf:d.matched_fit,rs:d.recommended_size,rb:REF,rf:FIT,rz:SIZE});pendSet(a);return a[a.length-1]}
  function pendDone(id){pendSet(pendGet().filter(function(r){return r.id!==id}))}
  function sendFb(rec,verdict,actual){
    return fetch('/fit_feedback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target_brand:rec.tb,matched_fit:rec.mf,rec_size:rec.rs,verdict:verdict,uuid:uuid,ref_brand:rec.rb,ref_fit:rec.rf,ref_size:rec.rz,actual_size:actual||null,store:STORE||null,source:'qr'})}).then(function(r){if(!r.ok)throw 0;return r.json()});
  }
  function fbHtml(rec,intro){
    return '<div class="reqbox" id="fb"><p class="lab">'+intro+'</p><div class="chips" style="max-height:none;overflow:visible"><button class="chip" data-v="too_small" type="button">Too tight</button><button class="chip" data-v="perfect" type="button">Just right</button><button class="chip" data-v="too_big" type="button">Too loose</button></div></div>';
  }
  function bindFb(rec){
    var box=document.getElementById('fb');if(!box)return;
    var bs=box.querySelectorAll('[data-v]');
    Array.prototype.forEach.call(bs,function(b){b.onclick=function(){
      var v=b.getAttribute('data-v');
      sendFb(rec,v).then(function(){
        pendDone(rec.id);
        if(v==='perfect'){box.innerHTML='<p class="note" role="status">Thanks. That helps the next shopper.</p>';return}
        var sizes=((META[rec.tb]||{})[rec.mf])||[];
        box.innerHTML='<p class="lab">Thanks. Which size fit you instead?</p><div class="chips" style="max-height:none;overflow:visible">'+sizes.map(function(z){return '<button class="chip" data-z="'+esc(z)+'" type="button">'+esc(z)+'</button>'}).join('')+'<button class="chip" data-z="" type="button">Not sure</button></div>';
        Array.prototype.forEach.call(box.querySelectorAll('[data-z]'),function(c){c.onclick=function(){
          var z=c.getAttribute('data-z');
          (z?sendFb(rec,v,z):Promise.resolve()).catch(function(){}).then(function(){box.innerHTML='<p class="note" role="status">Thanks. That helps the next shopper.</p>'});
        }});
      }).catch(function(){var n=document.createElement('p');n.className='note';n.textContent='We could not save that. Please try again.';box.appendChild(n)});
    }});
    var later=document.getElementById('fbl');if(later)later.onclick=function(){box.remove()};
  }
  function pendingCard(){
    var now=Date.now(),a=pendGet().filter(function(r){return now-r.id>600000&&now-r.id<2592000000});
    if(!a.length||document.getElementById('fb'))return;
    var rec=a[a.length-1],when=new Date(rec.id).toLocaleDateString(undefined,{day:'numeric',month:'short'});
    var panel=view.querySelector('.panel');if(!panel)return;
    var d=document.createElement('div');
    d.innerHTML=fbHtml(rec,'On '+when+' we matched you to '+esc(rec.tb)+' '+esc(rec.mf)+' size '+esc(rec.rs)+'. How did it fit?');
    var box=d.firstChild;box.style.marginTop='0';box.style.marginBottom='18px';box.style.paddingTop='0';box.style.borderTop='0';
    panel.insertBefore(box,panel.firstChild);bindFb(rec);
  }
  function otherFits(d){
    var bf=d&&d.by_fit?d.by_fit:null;if(!bf)return '';
    var keys=Object.keys(bf).filter(function(k){return k!==d.matched_fit});
    if(!keys.length)return '';
    return '<p class="lab" style="margin-top:18px">Other cuts from '+esc(TARGET||d.target_brand)+'</p><div class="chips">'+keys.map(function(k){return '<span class="chip">'+esc(k)+' · '+esc(bf[k])+'</span>'}).join('')+'</div>';
  }
  function result(d){
    view.innerHTML='<div class="panel"><div class="reveal">'+
      '<p class="eyebrow">Your size in '+esc(TARGET||'this brand')+'</p>'+
      '<div class="ring"><svg viewBox="0 0 210 210"><circle class="tr" cx="105" cy="105" r="95"/><circle class="pr" cx="105" cy="105" r="95"/></svg><div class="sz">'+esc(d.recommended_size)+'</div></div>'+
      '<p class="based">Based on your '+esc(REF)+' '+esc(FIT)+' size '+esc(SIZE)+'</p>'+
      (d.warning?'<div class="note">'+esc(d.warning)+'</div>':'')+
      otherFits(d)+
      '</div>'+fbHtml(null,'Tried it on? How does it fit?')+'<button class="btn" id="again" type="button">Try another tee</button>'+
      '<button class="ghost" id="inst" type="button"'+(deferred?'':' hidden')+'>Add Vault to your home screen</button></div>';
    document.getElementById('again').onclick=function(){STEP=steps.indexOf('ref');SIZE='';render()};
    var rec=pendAdd(d);bindFb(rec);
    document.getElementById('inst').onclick=function(){if(deferred){deferred.prompt();deferred=null;this.hidden=true}};
  }

  if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}
  loadMeta(0);
})();
</script>
</body>
</html>
"""


@router.get("/scan", response_class=HTMLResponse)
def scan_page():
    return HTMLResponse(PAGE, headers={"Cache-Control": "no-store"})


@router.get("/manifest.webmanifest")
def manifest():
    return JSONResponse(MANIFEST, media_type="application/manifest+json")


@router.get("/sw.js")
def service_worker():
    return Response(
        SW,
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"},
    )


def _icon(name: str):
    return FileResponse(os.path.join(ASSETS, name), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=86400"})


@router.get("/icon-192.png")
def icon_192():
    return _icon("icon-192.png")


@router.get("/icon-512.png")
def icon_512():
    return _icon("icon-512.png")


@router.get("/icon-maskable-512.png")
def icon_maskable():
    return _icon("icon-maskable-512.png")


@router.get("/apple-touch-icon.png")
def apple_icon():
    return _icon("apple-touch-icon.png")


# --- QR interaction logging (separate from tracking_events, which the
# Shopify widget and Chrome extension use) -------------------------------
from typing import Optional
from pydantic import BaseModel

_QR_HITS = defaultdict(deque)
_qr_db = None
try:
    from supabase import create_client
    if os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_KEY"):
        _qr_db = create_client(os.getenv("SUPABASE_URL"), os.getenv("SUPABASE_KEY"))
except Exception:
    _qr_db = None


class QREvent(BaseModel):
    event: str
    visitor_id: Optional[str] = None
    session_id: Optional[str] = None
    brand: Optional[str] = None
    store_id: Optional[str] = None
    product_id: Optional[str] = None
    ref_brand: Optional[str] = None
    ref_size: Optional[str] = None
    ref_fit: Optional[str] = None
    target_fit: Optional[str] = None
    recommended_size: Optional[str] = None
    confidence: Optional[float] = None
    is_pwa: Optional[bool] = False
    user_agent: Optional[str] = None
    payload: Optional[dict] = None
    visitor_name: Optional[str] = None
    src: Optional[str] = None


@router.post("/qr_event")
async def qr_event(e: QREvent, request: Request):
    """Record one QR/PWA interaction. Never raises to the shopper."""
    if not _qr_db:
        return {"status": "skipped"}
    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    now = time.time()
    hits = _QR_HITS[ip]
    while hits and now - hits[0] > 60:
        hits.popleft()
    if len(hits) >= 60:
        return {"status": "rate_limited"}
    hits.append(now)
    if len(_QR_HITS) > 5000:
        _QR_HITS.clear()
    try:
        sid = e.session_id
        if not sid:
            r = _qr_db.table("qr_sessions").insert({
                "visitor_id": e.visitor_id, "brand": e.brand, "store_id": e.store_id,
                "product_id": e.product_id, "is_pwa": bool(e.is_pwa),
                "user_agent": (e.user_agent or "")[:300],
                "visitor_name": (e.visitor_name or "").strip()[:40] or None,
                "source": (e.src or "").strip()[:60] or None}).execute()
            sid = r.data[0]["id"]
        nm = (e.visitor_name or "").strip()[:40]
        if e.session_id and nm and e.visitor_id:
            _qr_db.table("qr_sessions").update({"visitor_name": nm}).eq("id", e.session_id).eq("visitor_id", e.visitor_id).execute()
        _qr_db.table("qr_events").insert({
            "session_id": sid, "event": e.event[:60], "brand": e.brand,
            "store_id": e.store_id, "product_id": e.product_id,
            "ref_brand": e.ref_brand, "ref_size": e.ref_size, "ref_fit": e.ref_fit,
            "target_brand": e.brand, "target_fit": e.target_fit,
            "recommended_size": e.recommended_size, "confidence": e.confidence,
            "payload": e.payload or {}}).execute()
        return {"status": "ok", "session_id": sid}
    except Exception:
        return {"status": "error"}
