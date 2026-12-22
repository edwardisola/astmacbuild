(function(){
'use strict';
var PAL=['var(--accent)','var(--ok)','var(--warn)','var(--bad)','#60a5fa','#c084fc','#2dd4bf','#f472b6'];
var ICON={instruct:'✦',chart:'▓',figure:'▣',browser:'◎',note:'✎',file:'▤',data:'▦',group:'⬚',canvas:'⧉',activity:'◷',github:'⎇',diff:'±',folder:'🗀',notify:'🔔',clock:'⏱'};
var NS='http://www.w3.org/2000/svg';
var cards={};        // id -> {root,body,head,title,bind,sig,bodySig,el}
var local={};        // id -> element (latest known)
var holdUntil={};    // id -> ts; ignore host geometry/data until then
var active=null;     // id being dragged/resized
var pan={x:0,y:0}, zoom=1, zTop=1, built=false, view,world,bar, lastWorkersSig='', workers=[], selId=null;
var lastBounds={}, boundsTimer=0, boundsLast=0;

function post_(m){try{if(typeof post==='function')post(m);else if(window.chrome&&chrome.webview)chrome.webview.postMessage(m);}catch(e){}}
function mk(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function uid(){try{return crypto.randomUUID().replaceAll('-','');}catch(e){return (Date.now().toString(16)+Math.random().toString(16).slice(2)).replace('.','');}}
function clone(o){return JSON.parse(JSON.stringify(o));}

function upsert(el){if(!el.boardId&&window.AsterisBoard)el.boardId=AsterisBoard();local[el.id]=el;holdUntil[el.id]=Date.now()+2500;post_({type:'elementUpsert',element:el});}

/* ---------- build ---------- */
function build(){
  var host=document.getElementById('board');if(!host)return false;
  host.textContent='';
  bar=mk('div','cv-bar');
  [['figure','+ Figure'],['browser','+ Browser'],['note','+ Note']].forEach(function(p){
    var b=mk('button',null,p[1]);b.onclick=function(){addElement(p[0]);};bar.appendChild(b);});
  bar.appendChild(mk('span','cv-hint','drag background to pan'));
  view=mk('div','cv-view');world=mk('div','cv-world');view.appendChild(world);
  host.append(bar,view);
  // Clicking anywhere that isn't a text field drops the caret at once (canvas/header handlers preventDefault, which would otherwise keep focus).
  if(!window._blurOnClick){window._blurOnClick=1;window.addEventListener('mousedown',function(e){
    var a=document.activeElement;if(a&&a!==document.body&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&e.target!==a&&!(e.target.closest&&e.target.closest('input,textarea,select')))a.blur();},true);}
  var ps=null;
  view.addEventListener('mousedown',function(e){
    if(e.target!==view&&e.target!==world)return;
    ps={x:e.clientX,y:e.clientY,px:pan.x,py:pan.y};view.classList.add('panning');selId=null;markSel();e.preventDefault();});
  window.addEventListener('mousemove',function(e){if(!ps)return;pan.x=ps.px+e.clientX-ps.x;pan.y=ps.py+e.clientY-ps.y;applyPan();});
  window.addEventListener('mouseup',function(){if(ps){ps=null;view.classList.remove('panning');}});
  // The wheel zooms the canvas wherever the cursor is, over a worker or card too (capture, so nothing inside takes it first).
  view.addEventListener('wheel',function(e){
    e.preventDefault();e.stopPropagation();
    if(window.AsterisFullscreen&&AsterisFullscreen.isOpen())return;
    var vr=view.getBoundingClientRect(),cx=e.clientX-vr.left,cy=e.clientY-vr.top,mz=maxZoom();
    // the canvas stops zooming at the full-screen level; zooming in past that opens what's nearest the cursor
    if(e.deltaY<0&&zoom>=mz-0.0005&&window.AsterisFullscreen){var id=nearestItem(e.target,(cx-pan.x)/zoom,(cy-pan.y)/zoom);if(id)AsterisFullscreen.open(id);return;}
    var z2=Math.min(mz,Math.max(0.15,zoom*Math.exp(-e.deltaY*0.0015)));
    var wx=(cx-pan.x)/zoom,wy=(cy-pan.y)/zoom;zoom=z2;pan.x=cx-wx*zoom;pan.y=cy-wy*zoom;applyPan();},{passive:false,capture:true});
  // a web page in a browser card swallows the wheel, so it only takes the mouse once you've clicked into that card
  view.addEventListener('mousedown',function(e){
    var card=e.target.closest&&e.target.closest('.cv-card');
    [].forEach.call(view.querySelectorAll('.cv-card.live'),function(n){if(n!==card)n.classList.remove('live');});
    if(card)card.classList.add('live');},true);
  if(window.ResizeObserver)new ResizeObserver(function(){viewW=view.clientWidth;viewH=view.clientHeight;cull();queueBounds();}).observe(view);
  window.addEventListener('resize',queueBounds);
  setInterval(function(){queueBounds(false);settle();},400); // catches tab visibility flips, and blocks that appeared or moved
  return true;
}
// is there a box between the target and the canvas that can scroll (has more content than fits, and overflow auto/scroll)?
function scrollsInside(t){
  for(var n=t;n&&n!==view&&n!==world&&n.nodeType===1;n=n.parentElement){
    var cs=getComputedStyle(n);
    if((n.scrollHeight>n.clientHeight+1&&/(auto|scroll)/.test(cs.overflowY))||(n.scrollWidth>n.clientWidth+1&&/(auto|scroll)/.test(cs.overflowX)))return true;
  }
  return false;
}
var viewTimer=0;function saveView(){clearTimeout(viewTimer);viewTimer=setTimeout(function(){post_({type:'boardView',id:window.AsterisBoard?AsterisBoard():'main',x:Math.round(pan.x),y:Math.round(pan.y),z:Math.round(zoom*1000)/1000});},600);}
/* ---------- zoom performance ---------- */
// While the zoom is changing, the world is its own GPU layer (canvas.css .zooming): its picture is stretched, a little soft,
// instead of being redrawn at every step. It is redrawn crisp once the zoom rests, or on the way when it drifts past 2x.
var lastZ=0,zIdle=0,zRaster=1,zWait=false;
function zoomLayer(){
  if(zoom===lastZ)return;var first=!lastZ;lastZ=zoom;if(first||!view)return;
  if(view.classList.contains('lod-full')){clearTimeout(zIdle);zIdle=0;view.classList.remove('zooming');return;} // solid colour blocks are cheap: redraw them sharp every frame
  var on=view.classList.contains('zooming');
  if(on&&(zoom>zRaster*2||zoom<zRaster/2)){view.classList.remove('zooming');on=false;zWait=true;requestAnimationFrame(function(){requestAnimationFrame(function(){zWait=false;});});}
  if(!on&&!zWait){view.classList.add('zooming');zRaster=zoom;}
  clearTimeout(zIdle);zIdle=setTimeout(function(){zIdle=0;view.classList.remove('zooming');settle();},180);
}
// Colour blocks switch at a threshold and animate on their own clock (canvas.css), rather than being half faded at whatever
// zoom the wheel stops on. lod-on: fading in. lod-full: solid, so the contents underneath stop being drawn.
var blocks=false,solidT=0;
function setBlocks(on){
  if(on===blocks)return;blocks=on;clearTimeout(solidT);view.classList.toggle('lod-on',on);
  if(on)solidT=setTimeout(function(){view.classList.add('lod-full');view.classList.remove('zooming');cull();},260);else view.classList.remove('lod-full');
}
// --iz (1/zoom) keeps block names and corners the same size on screen. It doesn't inherit (canvas.css @property) and is set on
// just the elements that read it: setting it on the whole view restyled every element at every zoom step.
function paintLod(){
  if(!world||!blocks)return;var iz=(1/zoom).toFixed(3);
  [].forEach.call(world.querySelectorAll('.nd,.nd-lod,.nd-lodname,.nd-lodst'),function(n){n.style.setProperty('--iz',iz);});
}
// Blocks well outside the view skip drawing their contents (canvas.css .off). Coming into view they are restored at once;
// leaving it, they are only hidden when the zoom is at rest. The block holding the caret is never hidden.
var viewW=0,viewH=0,cullMore=0;
function cull(){
  if(!view||!world)return;if(!viewW||!viewH){viewW=view.clientWidth;viewH=view.clientHeight;if(!viewW||!viewH)return;}
  var x0=(-viewW*0.5-pan.x)/zoom,x1=(viewW*1.5-pan.x)/zoom,y0=(-viewH*0.5-pan.y)/zoom,y1=(viewH*1.5-pan.y)/zoom,a=document.activeElement,solid=view.classList.contains('lod-full'),back=4; // restoring many at once would stall a frame
  [].forEach.call(world.querySelectorAll('.nd,.cv-card'),function(n){
    var s=n.style,l=parseFloat(s.left)||0,t=parseFloat(s.top)||0,w=parseFloat(s.width),h=parseFloat(s.height);
    var off=w>0&&h>0&&(l>x1||l+w<x0||t>y1||t+h<y0||(solid&&n.classList.contains('nd')&&!n.classList.contains('mini')))&&!n.contains(a);
    if(off===n.classList.contains('off')||(off&&zIdle&&!solid))return;
    if(!off&&--back<0){if(!cullMore)cullMore=requestAnimationFrame(function(){cullMore=0;cull();});return;}
    n.classList.toggle('off',off);
    if(!off&&window.AsterisNodes&&AsterisNodes.wake&&n.classList.contains('nd'))AsterisNodes.wake(n.dataset.id);
  });
}
function settle(){paintLod();cull();}
window.AsterisSettle=settle;
// the most the canvas zooms in; zooming further opens what's nearest the cursor full screen (Settings: fullScreenZoomPct). Never
// below the zoom where workers switch from colour blocks to text (colourBlockZoomPct)
function maxZoom(){var VS=(window.AsterisState&&AsterisState.settings)||{};return Math.max(0.2,(+VS.fullScreenZoomPct||150)/100,(+VS.colourBlockZoomPct||42)/100);}
// the worker whose middle is closest to the middle of the view ('' when there are none)
function centreWorker(){
  if(!world||!view)return '';var cx=(view.clientWidth/2-pan.x)/zoom,cy=(view.clientHeight/2-pan.y)/zoom,best='',bd=1e18;
  [].forEach.call(world.querySelectorAll('.nd'),function(n){
    var w=parseFloat(n.style.width),h=parseFloat(n.style.height);if(!(w>0&&h>0)||!n.dataset.id)return;
    var dx=(parseFloat(n.style.left)||0)+w/2-cx,dy=(parseFloat(n.style.top)||0)+h/2-cy,d=dx*dx+dy*dy;if(d<bd){bd=d;best=n.dataset.id;}});
  return best;
}
// the worker or card under the cursor, else the nearest one to it (world coordinates). Group frames don't count.
function nearestItem(target,wx,wy){
  var on=target&&target.closest&&target.closest('.nd,.cv-card:not(.k-group)');if(on&&on.dataset.id)return on.dataset.id;
  var best='',bd=1e18;
  [].forEach.call(world.querySelectorAll('.nd,.cv-card:not(.k-group)'),function(n){
    var l=parseFloat(n.style.left)||0,t=parseFloat(n.style.top)||0,w=parseFloat(n.style.width),h=parseFloat(n.style.height);if(!(w>0&&h>0)||!n.dataset.id)return;
    var dx=Math.max(l-wx,0,wx-l-w),dy=Math.max(t-wy,0,wy-t-h),d=dx*dx+dy*dy;if(d<bd){bd=d;best=n.dataset.id;}});
  return best;
}
window.AsterisCentreWorker=centreWorker;window.AsterisMaxZoom=maxZoom;
function applyPan(){saveView();
  // zoomed out past legibility (~0.39 and below; back above 0.42): workers become solid colour blocks
  var VS=(window.AsterisState&&AsterisState.settings)||{},lz=(+VS.colourBlockZoomPct||42)/100,pz=(+VS.puckZoomPct||20)/100;
  if(view)setBlocks(VS.colourBlocks!==false&&zoom<(blocks?lz:lz-0.03));
  zoomLayer();
  if(view){paintLod();
    // fully zoomed out: everything collapses into little pucks and links become straight centre-to-centre lines
    var pk=view.classList.contains('puck'),pk2=VS.pucks!==false&&(pk?zoom<pz+0.03:zoom<=pz);
    if(pk2!==pk){view.classList.toggle('puck',pk2);if(window.AsterisNodes&&AsterisNodes.redraw)AsterisNodes.redraw();queueBounds(true);}}
  world.style.transform='translate('+pan.x+'px,'+pan.y+'px) scale('+zoom+')';
  view.style.backgroundPosition=pan.x+'px '+pan.y+'px';var gs=24*zoom;while(gs<20)gs*=2;while(gs>48&&zoom>1)gs/=2; // dot spacing doubles as you zoom out, so the grid never turns into mush
  view.style.backgroundSize=gs+'px '+gs+'px';view.style.backgroundPosition=(pan.x%gs)+'px '+(pan.y%gs)+'px';
  cull();queueBounds();
}
function markSel(){for(var id in cards)cards[id].root.classList.toggle('sel',id===selId);}

var DIMS={code:[600,440,'Untitled'],instruct:[360,300,'Instructions'],chart:[420,280,'Chart'],figure:[360,260,'Figure'],browser:[520,360,'Browser'],note:[260,200,'Note'],data:[480,300,'Data'],group:[820,560,'Group'],activity:[380,460,'Activity'],github:[420,500,'GitHub'],diff:[860,560,'Diff'],folder:[340,180,'Folder'],notify:[380,460,'Notifications'],clock:[300,250,'Clock']};
var placing=null;
function cancelPlace(){if(!placing)return;placing.ghost.remove();window.removeEventListener('mousemove',placing.mv,true);window.removeEventListener('mousedown',placing.md,true);window.removeEventListener('keydown',placing.kd,true);view&&view.classList.remove('placing');placing=null;}
/* Click "+ Kind", then click on the canvas to drop it there (Esc cancels). Nothing appears until the second click. */
function addElement(kind){
  var d=DIMS[kind];if(!d||!view)return;cancelPlace();
  var ghost=mk('div','cv-ghost',d[2]);document.body.appendChild(ghost);view.classList.add('placing');
  function pos(e){var z=zoom;ghost.style.cssText='position:fixed;pointer-events:none;z-index:9999;left:'+e.clientX+'px;top:'+e.clientY+'px;width:'+d[0]*z+'px;height:'+d[1]*z+'px';}
  var mv=function(e){pos(e);};
  var md=function(e){
    e.preventDefault();e.stopPropagation();
    var vr=view.getBoundingClientRect();
    if(e.button===0&&e.clientX>=vr.left&&e.clientX<=vr.right&&e.clientY>=vr.top&&e.clientY<=vr.bottom){
      var x=Math.round((e.clientX-vr.left-pan.x)/zoom),y=Math.round((e.clientY-vr.top-pan.y)/zoom);
      cancelPlace();create(kind,x,y);
    }else cancelPlace();
  };
  var kd=function(e){if(e.key==='Escape'){e.stopPropagation();cancelPlace();}};
  placing={ghost:ghost,mv:mv,md:md,kd:kd};
  window.addEventListener('mousemove',mv,true);window.addEventListener('mousedown',md,true);window.addEventListener('keydown',kd,true);
  ghost.style.cssText='position:fixed;left:-999px;top:-999px';
}
function create(kind,x,y){
  var d=DIMS[kind];
  var el={id:uid(),kind:kind,title:d[2],x:x,y:y,w:d[0],h:d[1],workerId:null,config:{},data:null};
  if(kind==='browser')setTimeout(function(){var c=cards[el.id],i=c&&c.body.querySelector('input');if(i)i.focus();},60); // starts empty: search sites refuse to show inside a card
  if(kind==='note')el.data={text:''};
  if(kind==='activity'||kind==='github'||kind==='diff')el.config={targets:[]};
  if(kind==='folder'){el.config={path:'',targets:[],modes:{}};setTimeout(function(){if(window.AsterisFolder)AsterisFolder.open(function(p){if(p)post_({type:'folderPath',id:el.id,path:p});},{folderOnly:true});},60);}
  if(kind==='instruct')el.config={targets:[],text:'',file:'',params:{}}; // user context + settings for connected workers (ui/instruct.js)
  if(kind==='notify'||kind==='clock')el.config={targets:[]};
  if(kind==='data')el.data={headers:['A','B','C'],rows:[['','',''],['','',''],['','','']]};
  upsert(el);syncCards([el],true);
}

/* ---------- cards ---------- */
function geom(c,el){var s=c.root.style,col=el.kind==='group'&&el.config&&el.config.collapsed;s.left=el.x+'px';s.top=el.y+'px';
  s.width=(col?Math.min(el.w,320):el.w)+'px';s.height=(col?76:el.h)+'px';c.root.classList.toggle('collapsed',!!col);
  c.root.classList.toggle('linked',!!(el.config&&el.config.linkOf));if(el.config&&el.config.linkOf)c.root.title='Linked copy: shows the original figure’s data; move, resize, freeze or delete it freely';else c.root.removeAttribute('title');if(c.gtog)c.gtog.textContent=col?'▸':'▾';}
function makeCard(el){
  var root=mk('div','cv-card k-'+el.kind);root.dataset.id=el.id;var head=mk('div','cv-head'),ico=mk('span','cv-ico',ICON[el.kind]||'?');
  var title=mk('input','cv-title');title.value=el.title||'';
  var bind=mk('select','cv-bind');bind.title='Bind to worker output';
  var del=mk('button','cv-del','×');del.title='Delete';
  var body=mk('div','cv-body'),rs=mk('div','cv-rs');
  head.append(ico,title,bind,del);root.append(head,body,rs);world.appendChild(root);
  var c={root:root,head:head,title:title,bind:bind,body:body,sig:'',bodySig:null,el:el,bindSig:''};
  if(el.kind==='group'){ // collapse / expand: members hide, links into the group snap to the chip
    var gt=mk('button','cv-gtog','▾');gt.title='Collapse / expand group';c.gtog=gt;head.insertBefore(gt,title);
    gt.onmousedown=function(e){e.stopPropagation();};
    gt.onclick=function(){var e=local[el.id];if(!e)return;var v=!(e.config&&e.config.collapsed);e.config=Object.assign({},e.config,{collapsed:v});upsert(e);geom(c,e);c.pnSig='';paintBody(c,e);
      if(window.AsterisNodes&&AsterisNodes.setCollapsed)AsterisNodes.setCollapsed(e.id,v);};}
  var id=el.id;
  if(el.config&&el.config.from)ico.title='Added by '+el.config.from.name+' from another canvas';
  // a canvas node is named after the canvas it shows: renaming the node renames that canvas
  title.onchange=function(){var e=local[id];if(!e)return;if(e.kind==='canvas'){if(title.value.trim())post_({type:'boardRename',id:(e.config||{}).board,name:title.value});return;}e.title=title.value;upsert(e);};
  title.onkeydown=function(e){e.stopPropagation();if(e.key==='Enter')title.blur();};
  bind.onchange=function(){var e=local[id];if(e){e.workerId=bind.value||null;upsert(e);}};
  del.onclick=function(){post_({type:'elementDelete',id:id});delete local[id];holdUntil[id]=0;removeCard(id);};
  root.addEventListener('mousedown',function(){selId=id;if(el.kind!=='group')root.style.zIndex=++zTop;markSel();});
  drag(head,c,'move');drag(rs,c,'size');
  cards[id]=c;return c;
}
function removeCard(id){var c=cards[id];if(!c)return;if(c.el.kind==='browser')post_({type:'browserBounds',id:id,x:0,y:0,w:0,h:0,visible:false});
  c.root.remove();delete cards[id];delete lastBounds[id];}

function drag(handle,c,mode){
  handle.addEventListener('mousedown',function(e){
    if(e.button!==0)return;
    if(mode==='move'&&/^(INPUT|SELECT|BUTTON|OPTION)$/.test(e.target.tagName))return;
    var el=local[c.el.id]||c.el,s={mx:e.clientX,my:e.clientY,x:el.x,y:el.y,w:el.w,h:el.h};
    active=el.id;document.body.classList.add('cv-dragging');e.preventDefault();e.stopPropagation();selId=el.id;if(el.kind!=='group')c.root.style.zIndex=++zTop;markSel();
    var carry=(mode==='move'&&el.kind==='group'&&window.AsterisNodes&&AsterisNodes.inRect)?AsterisNodes.inRect(el):[];
    var carryEls=(mode==='move'&&el.kind==='group')?Object.keys(local).map(function(k){return local[k];}).filter(function(x){return x.id!==el.id&&x.kind!=='group'&&(x.boardId||'main')===(el.boardId||'main')&&x.x+x.w/2>=el.x&&x.x+x.w/2<=el.x+el.w&&x.y+x.h/2>=el.y&&x.y+x.h/2<=el.y+el.h;}).map(function(x){return {e:x,x:x.x,y:x.y};}):[];
    function mv(ev){
      var dx=(ev.clientX-s.mx)/zoom,dy=(ev.clientY-s.my)/zoom;
      if(mode==='move'){el.x=Math.round(s.x+dx);el.y=Math.round(s.y+dy);
        carry.forEach(function(m){AsterisNodes.moveTo(m.id,Math.round(m.x+dx),Math.round(m.y+dy));});
        carryEls.forEach(function(m){m.e.x=Math.round(m.x+dx);m.e.y=Math.round(m.y+dy);if(cards[m.e.id])geom(cards[m.e.id],m.e);});}
      else{el.w=Math.max(160,Math.round(s.w+dx));el.h=Math.max(100,Math.round(s.h+dy));if(el.kind==='figure'||el.kind==='chart'){c.bodySig=null;paintBody(c,el);}}
      geom(c,el);queueBounds();if(window.AsterisNodes&&AsterisNodes.redraw)AsterisNodes.redraw();}
    function up(){window.removeEventListener('mousemove',mv);window.removeEventListener('mouseup',up);active=null;document.body.classList.remove('cv-dragging');upsert(el);
      if(carry.length)AsterisNodes.commit(carry.map(function(m){return m.id;}));carryEls.forEach(function(m){upsert(m.e);});queueBounds(true);}
    window.addEventListener('mousemove',mv);window.addEventListener('mouseup',up);
  });
}

function fillBind(c,el){
  var sig=workers.map(function(w){return w.id+w.name;}).join('|')+'#'+(el.workerId||'');
  if(c.bindSig===sig)return;c.bindSig=sig;
  var b=c.bind;b.textContent='';
  var o=mk('option',null,'(no worker)');o.value='';b.appendChild(o);
  workers.forEach(function(w){var o2=mk('option',null,w.name||w.id);o2.value=w.id;b.appendChild(o2);});
  b.value=el.workerId||'';
}

function syncCards(list,force){
  var seen={};
  list.forEach(function(raw){
    seen[raw.id]=1;
    var el=raw;
    if(!force&&(active===raw.id||(holdUntil[raw.id]||0)>Date.now())&&local[raw.id]){
      // keep local geometry/data while an edit is in flight
      el=local[raw.id];
    }else local[raw.id]=el=clone(raw);
    var c=cards[el.id]||makeCard(el);c.el=el;
    geom(c,el);
    var name=el.kind==='canvas'&&window.AsterisNest?AsterisNest.title(el):el.title||'';
    if(document.activeElement!==c.title&&c.title.value!==name)c.title.value=name;
    fillBind(c,el);
    paintBody(c,el);
  });
  for(var id in cards)if(!seen[id]&&!force&&(holdUntil[id]||0)<Date.now()){removeCard(id);delete local[id];}
}

/* ---- data element: editable table that workers can read/write ---- */
function paintData(c,el){
  var d=el.data&&el.data.headers?el.data:{headers:['A','B','C'],rows:[['','',''],['','',''],['','','']]};
  if(c.body.contains(document.activeElement)&&c.dataBuilt)return; // never clobber an in-progress edit
  var sig=JSON.stringify(d);if(c.dataBuilt&&c.bodySig===sig)return;c.bodySig=sig;c.dataBuilt=true;
  var wrap=mk('div','cv-data'),bar=mk('div','cv-data-bar'),scroll=mk('div','cv-data-scroll'),tb=mk('table'),thead=mk('thead'),tbody=mk('tbody');
  var id=el.id;
  function readOut(){var hs=[].map.call(thead.querySelectorAll('th'),function(t){return t.textContent;}),rs=[].map.call(tbody.querySelectorAll('tr'),function(tr){return [].map.call(tr.querySelectorAll('td'),function(td){return td.textContent;});});return {headers:hs,rows:rs};}
  var timer=0;function changed(){clearTimeout(timer);timer=setTimeout(function(){var e=local[id];if(!e)return;e.data=readOut();c.bodySig=JSON.stringify(e.data);upsert(e);},500);}
  function cell(tag,txt){var x=mk(tag);x.contentEditable='true';x.spellcheck=false;x.textContent=txt;x.oninput=changed;x.onkeydown=function(ev){ev.stopPropagation();if(ev.key==='Enter'){ev.preventDefault();var nx=(x.parentElement.nextElementSibling||{}).children;if(nx)nx[[].indexOf.call(x.parentElement.children,x)].focus();}};
    x.onpaste=function(ev){var tx=(ev.clipboardData||window.clipboardData).getData('text');if(!/[\t\n]/.test(tx)&&tx.indexOf(',')<0)return;ev.preventDefault();pasteGrid(x,tx);};return x;}
  function ensure(cols,rows){var hr=thead.querySelector('tr');while(hr.children.length<cols)hr.appendChild(cell('th','Col '+(hr.children.length+1)));
    while(tbody.children.length<rows)tbody.appendChild(mk('tr'));[].forEach.call(tbody.children,function(tr){while(tr.children.length<hr.children.length)tr.appendChild(cell('td',''));});}
  function pasteGrid(x,tx){var sep=tx.indexOf('\t')>=0?'\t':',',rows=tx.replace(/\r/g,'').replace(/\n$/,'').split('\n').map(function(r){return r.split(sep);});
    var tr0=x.parentElement,r0=[].indexOf.call(tbody.children,tr0),c0=[].indexOf.call(tr0.children,x);if(x.tagName==='TH'){r0=0;c0=[].indexOf.call(x.parentElement.children,x);}
    ensure(c0+Math.max.apply(null,rows.map(function(r){return r.length;})),r0+rows.length);
    rows.forEach(function(r,i){r.forEach(function(v,j){tbody.children[r0+i].children[c0+j].textContent=v.trim();});});changed();}
  var hr=mk('tr');d.headers.forEach(function(h){hr.appendChild(cell('th',h));});thead.appendChild(hr);
  d.rows.forEach(function(r){var tr=mk('tr');d.headers.forEach(function(_,j){tr.appendChild(cell('td',r[j]==null?'':String(r[j])));});tbody.appendChild(tr);});
  var addR=mk('button',null,'+ Row'),addC=mk('button',null,'+ Col'),delR=mk('button',null,'− Row'),delC=mk('button',null,'− Col');
  addR.onclick=function(){ensure(thead.querySelector('tr').children.length,tbody.children.length+1);changed();};
  addC.onclick=function(){ensure(thead.querySelector('tr').children.length+1,tbody.children.length);changed();};
  delR.onclick=function(){if(tbody.lastElementChild){tbody.lastElementChild.remove();changed();}};
  delC.onclick=function(){var h=thead.querySelector('tr');if(h.children.length>1){h.lastElementChild.remove();[].forEach.call(tbody.children,function(tr){if(tr.lastElementChild)tr.lastElementChild.remove();});changed();}};
  [addR,addC,delR,delC].forEach(function(b){b.onmousedown=function(e){e.stopPropagation();};});
  bar.append(addR,addC,delR,delC,mk('span','cv-data-hint','paste CSV/TSV into a cell'));
  tb.append(thead,tbody);scroll.appendChild(tb);wrap.append(bar,scroll);c.body.textContent='';c.body.appendChild(wrap);
}

/* ---- note editor: bullet lists ---- */
var BUL=/^(\s*)([•\-*])\s(.*)$/;
function lineBounds(ta){var v=ta.value,s=ta.selectionStart,a=v.lastIndexOf('\n',s-1)+1,b=v.indexOf('\n',s);if(b<0)b=v.length;return {a:a,b:b,line:v.slice(a,b)};}
function setSel(ta,p){ta.selectionStart=ta.selectionEnd=p;}
function noteAuto(ta){ // "- " or "* " at the start of a line becomes a bullet
  var L=lineBounds(ta),m=/^(\s*)[-*]\s$/.exec(L.line);
  if(m&&ta.selectionStart===L.b){var rep=m[1]+'• ';ta.value=ta.value.slice(0,L.a)+rep+ta.value.slice(L.b);setSel(ta,L.a+rep.length);}
}
function noteKeys(e,ta){
  var L=lineBounds(ta),m=BUL.exec(L.line);
  if(e.key==='Enter'&&!e.shiftKey&&m&&ta.selectionStart===ta.selectionEnd){
    e.preventDefault();
    if(!m[3].trim()){ta.value=ta.value.slice(0,L.a)+ta.value.slice(L.b);setSel(ta,L.a);} // empty bullet ends the list
    else{var ins='\n'+m[1]+'• ',p=ta.selectionStart;ta.value=ta.value.slice(0,p)+ins+ta.value.slice(p);setSel(ta,p+ins.length);}
    ta.dispatchEvent(new Event('input'));return;}
  if(e.key==='Tab'&&m){ // indent / outdent bullets
    e.preventDefault();var d=e.shiftKey?-2:2,s=ta.selectionStart;
    if(d>0){ta.value=ta.value.slice(0,L.a)+'  '+ta.value.slice(L.a);setSel(ta,s+2);}
    else if(/^ {1,2}/.test(L.line)){var n=/^ {2}/.test(L.line)?2:1;ta.value=ta.value.slice(0,L.a)+ta.value.slice(L.a+n);setSel(ta,Math.max(L.a,s-n));}
    ta.dispatchEvent(new Event('input'));return;}
  if(e.key==='Backspace'&&m&&!m[3]&&ta.selectionStart===L.b&&ta.selectionStart===ta.selectionEnd){ // backspace on an empty bullet removes the marker
    e.preventDefault();ta.value=ta.value.slice(0,L.a)+m[1]+ta.value.slice(L.b);setSel(ta,L.a+m[1].length);ta.dispatchEvent(new Event('input'));}
}

function paintBody(c,el){
  if(el.kind==='code'&&window.AsterisCode){window.AsterisCode.paint(c,el);return;} // code editor node (code.js)
  if(el.kind==='file'&&window.AsterisDocs){window.AsterisDocs.paint(c,el);return;}
  if(el.kind==='instruct'&&window.AsterisInstruct){AsterisInstruct.paint(c,el);return;}
  if(el.kind==='clock'&&window.AsterisClock){AsterisClock.paint(c,el);return;} // a countdown that messages workers (clock.js)
  if(window.AsterisPanels&&AsterisPanels.has(el.kind)){AsterisPanels.paint(c,el);return;}
  if(el.kind==='canvas'&&window.AsterisNest){AsterisNest.paint(c,el);return;} // a nested canvas (nest.js)
  var k=el.kind,sig;
  if(k==='browser'){
    if(!c.bodySig){buildBrowser(c,el);c.bodySig='b';}
    var inp=c.body.querySelector('input');
    var url=(el.config&&el.config.url)||(el.data&&el.data.url)||'';
    if(inp&&document.activeElement!==inp&&inp.value!==url)inp.value=url;
    if(c.frame)showFrame(c,url,!!(el.config&&el.config.noEmbed&&el.config.noEmbed===url));
    // an agent asked for a refresh, or a local file it shows changed
    var ra=(el.config&&el.config.reloadAt)||0;
    if(c.frame&&c.reloadAt!==undefined&&ra&&ra!==c.reloadAt&&c.frame.getAttribute('src')){
      var s=c.frame.getAttribute('src');c.frame.src=s;
      c.root.classList.remove('cv-reloaded');void c.root.offsetWidth;c.root.classList.add('cv-reloaded');}
    c.reloadAt=ra;
    return;
  }
  if(k==='data'){paintData(c,el);return;}
  if(k==='note'){
    if(!c.bodySig){var ta=mk('textarea','cv-note');ta.placeholder='Write a note…';c.body.textContent='';c.body.appendChild(ta);c.bodySig='n';
      var t=0;ta.oninput=function(){clearTimeout(t);t=setTimeout(function(){var e=local[el.id];if(!e)return;e.data={text:ta.value};upsert(e);},600);};
      ta.onkeydown=function(e){e.stopPropagation();noteKeys(e,ta);};
      ta.addEventListener('input',function(){noteAuto(ta);});}
    var ta2=c.body.querySelector('textarea'),txt=(el.data&&el.data.text)||'';
    if(document.activeElement!==ta2&&ta2.value!==txt)ta2.value=txt;
    return;
  }
  if((k==='chart'||k==='figure')&&window.AsterisFigures)AsterisFigures.head(c,el); // live/frozen toggle + export
  sig=k+'|'+el.w+'x'+el.h+'|'+JSON.stringify(el.data)+'|'+JSON.stringify(el.config||{});
  if(c.bodySig===sig)return;c.bodySig=sig;
  var d=window.AsterisFigures?AsterisFigures.dataOf(el):el.data; // a frozen figure shows its snapshot
  if(k==='chart'||k==='figure'){ // one Figure tool: the worker's data decides whether it is a chart (labels/series) or an svg/image/text figure
    if(d&&(d.series||d.labels))c.body.innerHTML=chartHTML(d,el.w,el.h-30,(el.config&&el.config.chartType)||d.chartType||'line',el.config);
    else paintFigure(c.body,d);
  }
}

function buildBrowser(c,el){
  var wrap=mk('div','cv-browser'),addr=mk('div','cv-addr'),inp=mk('input'),go=mk('button','cv-del','↵'),ph=mk('div','cv-ph','native browser view');
  inp.spellcheck=false;inp.placeholder='https://…';
  function nav(){var u=inp.value.trim();if(!u)return;
    if(/^[a-z]:[\\/]/i.test(u)||/^\\\\/.test(u))u='file:///'+u.replace(/\\/g,'/');           // a local Windows path
    else if(/^localhost(:\d+)?/i.test(u)||/^127\.0\.0\.1/.test(u))u='http://'+u;
    else if(!/^[a-z][a-z0-9+.-]*:/i.test(u))u='https://'+u;inp.value=u;
    var e=local[el.id];if(e){e.config=Object.assign({},e.config,{url:u});upsert(e);}if(c.frame)showFrame(c,u);post_({type:'browserNav',id:el.id,url:u});}
  inp.onkeydown=function(e){e.stopPropagation();if(e.key==='Enter')nav();};go.onclick=nav;
  var rl=mk('button','cv-del','↻');rl.title='Reload';rl.onclick=function(){if(c.frame&&c.frame.src)c.frame.src=c.frame.src;};
  var ext=mk('button','cv-del','↗');ext.title='Open in a new tab';ext.onclick=function(){var u=(c.frame&&c.frame.getAttribute('src'))||inp.value.trim();if(u)window.open(u,'_blank');};
  addr.append(inp,go,rl,ext);
  // the page itself: an iframe (local files are served by the Asterris server on web, loaded directly in the desktop app)
  var fr=mk('iframe','cv-frame');fr.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-pointer-lock');
  fr.setAttribute('allow','fullscreen; autoplay; gamepad; clipboard-read; clipboard-write');
  ph.textContent='Enter a URL, or connect this browser to a worker and it will choose what to show.';
  wrap.append(addr,fr,ph);c.body.textContent='';c.body.appendChild(wrap);c.ph=ph;c.frame=fr;c.frameUrl=null;
}
function frameSrc(u){
  if(!u)return '';
  if(/^file:/i.test(u)&&location.protocol!=='file:'){var p=u.replace(/^file:\/+/i,'');return '/local/'+p.split('/').map(function(s,i){return i===0&&/^[a-z]:$/i.test(s)?s:encodeURIComponent(decodeURIComponent(s));}).join('/');}
  return u;
}
// Addresses only the computer running the canvas can see: files on its disk, its own servers, machines on its own network.
function hostOnly(u){
  u=String(u||'').trim();
  if(/^file:/i.test(u)||/^[a-z]:[\\/]/i.test(u))return true;
  if(!/^https?:/i.test(u))return false;
  var h;try{h=new URL(u).hostname.toLowerCase().replace(/\.$/,'');}catch(e){return false;}
  if(h.charAt(0)==='[')return /^\[(::1?|f[cd][0-9a-f]{2}:.*|fe80:.*)\]$/.test(h);
  return h.indexOf('.')<0||/\.(localhost|local|internal|lan|home\.arpa)$/.test(h)||/^(0|10|127)\.\d+\.\d+\.\d+$/.test(h)||/^(192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(h);
}
// the computer a canvas runs on, when that isn't this one
function runsOn(el){
  var d=window.AsterisFull,h=d&&d.handoff,bi=h&&h.boards&&h.boards[el.boardId||'main'];
  return bi&&!bi.mine&&!bi.pending?bi.host||'another computer':'';
}
function showFrame(c,url,blocked){
  var away=hostOnly(url)?runsOn(c.el):''; // loading it here would fail, or show something else that happens to run here
  var src=frameSrc(url),key=src+(blocked?'|x':'')+(away?'|away '+away:'');if(c.frameUrl===key)return;c.frameUrl=key;
  var show=!!src&&!blocked&&!away;
  c.frame.style.display=show?'block':'none';c.ph.style.display=show?'none':'';
  if(away){c.ph.textContent='';
    c.ph.appendChild(mk('div',null,'This asset is not visible from this machine. Please view it on your root device.'));
    c.ph.appendChild(mk('div','cv-phsub','It runs on '+away+'.'));}
  else if(blocked){c.ph.textContent='';var host='';try{host=new URL(url).host;}catch(e){}
    c.ph.appendChild(mk('div',null,host+' doesn’t allow being shown inside other apps.'));
    var b=mk('button','cv-openext','Open in a new tab ↗');b.onclick=function(){window.open(url,'_blank');};c.ph.appendChild(b);
    c.ph.appendChild(mk('div','cv-phsub','For a live preview, point this card at a local file or a localhost dev server.'));}
  else if(!src)c.ph.textContent='Enter a URL, or connect this browser to a worker and it will choose what to show.';
  if(show)c.frame.src=src;else c.frame.removeAttribute('src');
}

/* ---------- figure ---------- */
/* Neutral hard-coded colours in figures (white/black/greys) follow the active theme; saturated colours stay. */
function neutralVar(c){
  c=String(c||'').trim().toLowerCase();if(!c||c==='none'||c==='currentcolor'||c.indexOf('var(')===0||c.indexOf('url(')===0)return null;
  var m=/^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c),r,g,b;
  if(m){var h=m[1].length===3?m[1].replace(/./g,'$&$&'):m[1];r=parseInt(h.slice(0,2),16);g=parseInt(h.slice(2,4),16);b=parseInt(h.slice(4,6),16);}
  else if((m=/^rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(c))){r=+m[1];g=+m[2];b=+m[3];}
  else if(c==='white'){r=g=b=255;}else if(c==='black'){r=g=b=0;}else if(c==='gray'||c==='grey'){r=g=b=128;}else return null;
  if(Math.max(r,g,b)-Math.min(r,g,b)>24)return null; // coloured: keep
  var l=(r+g+b)/3;
  return l>=235?'var(--panel)':l>=190?'var(--line)':l>=100?'var(--dim)':'var(--text)';
}
function themeSvg(root){
  [root].concat([].slice.call(root.querySelectorAll('*'))).forEach(function(n){
    ['fill','stroke','stop-color'].forEach(function(a){if(n.hasAttribute&&n.hasAttribute(a)){var v=neutralVar(n.getAttribute(a));if(v)n.setAttribute(a,v);}});
    var st=n.getAttribute&&n.getAttribute('style');
    if(st)n.setAttribute('style',st.replace(/(fill|stroke|stop-color)\s*:\s*([^;]+)/g,function(m0,p,v){var x=neutralVar(v);return x?p+':'+x:m0;}));
  });
}
function sanitizeSvg(src){
  try{
    var doc=new DOMParser().parseFromString(src,'image/svg+xml');
    if(doc.querySelector('parsererror')||!doc.documentElement||doc.documentElement.nodeName.toLowerCase()!=='svg')return null;
    var all=doc.querySelectorAll('*');
    for(var i=all.length-1;i>=0;i--){var n=all[i],nm=n.nodeName.toLowerCase();
      if(nm==='script'||nm==='foreignobject'||nm==='iframe'||nm==='object'||nm==='embed'){n.remove();continue;}
      Array.prototype.slice.call(n.attributes).forEach(function(a){
        var an=a.name.toLowerCase(),v=a.value.replace(/[\s\u0000-\u001f]/g,'').toLowerCase();
        if(an.indexOf('on')===0||((an==='href'||an==='xlink:href'||an==='src')&&/^(javascript|data:text\/html|vbscript)/.test(v))||/javascript:/.test(v))n.removeAttribute(a.name);});}
    themeSvg(doc.documentElement);
    return document.importNode(doc.documentElement,true);
  }catch(e){return null;}
}
function paintFigure(body,d){
  body.textContent='';
  if(!d||!(d.svg||d.image||d.text)){body.appendChild(mk('div','cv-empty','waiting for worker data…'));return;}
  var f=mk('div','cv-fig');
  if(d.svg){var s=sanitizeSvg(d.svg);if(s){s.removeAttribute('width');s.removeAttribute('height');f.appendChild(s);}}
  if(d.image&&!/^\s*javascript:/i.test(d.image)){var im=mk('img');im.src=d.image;im.alt=d.caption||'';f.appendChild(im);}
  if(d.text)f.appendChild(mk('div','txt',d.text));
  if(d.caption)f.appendChild(mk('div','cap',d.caption));
  body.appendChild(f);
}

/* ---------- charts ---------- */
function nice(min,max,n){
  if(min===max){max=min+1;}
  var span=max-min,step=Math.pow(10,Math.floor(Math.log10(span/n))),err=span/n/step;
  step*=err>=7.5?10:err>=3.5?5:err>=1.5?2:1;
  var lo=Math.floor(min/step)*step,hi=Math.ceil(max/step)*step,t=[];
  for(var v=lo;v<=hi+step/2;v+=step)t.push(+v.toFixed(10));
  return {lo:lo,hi:hi,ticks:t};
}
function fmt(v){var a=Math.abs(v);if(a>=1e6)return (v/1e6).toFixed(1)+'M';if(a>=1e4)return (v/1e3).toFixed(0)+'k';return String(+v.toFixed(2));}
var PIEPAL=['#4f8cff','#f59e0b','#22c55e','#ef4444','#a855f7','#14b8a6','#ec4899','#84cc16','#f97316','#06b6d4'];
function okColor(c){if(typeof c!=='string')return null;c=c.trim();if(c.length>64)return null;
  if(/^#[0-9a-f]{3,8}$/i.test(c))return c;
  if(/^(rgb|hsl)a?\(\s*[-\d.%\s,\/]+\)$/i.test(c))return c;
  if(/^var\(--[a-z-]+\)$/i.test(c))return c;
  if(/^[a-z]{3,20}$/i.test(c))return c;return null;}
function chartHTML(d,w,h,type,cfg){
  cfg=cfg||{};
  w=Math.max(80,w);h=Math.max(60,h);
  var ser=d&&d.series&&d.series.filter(function(s){return s&&s.values&&s.values.length;})||[];
  if(!ser.length)return '<div class="cv-empty">waiting for worker data…</div>';
  var user=Array.isArray(cfg.colors)?cfg.colors.map(okColor):[];
  function colOf(i){return user[i]||(type==='pie'?PIEPAL[i%PIEPAL.length]:PAL[i%PAL.length]);}
  var title=typeof cfg.title==='string'?cfg.title.slice(0,80):'',tH=title?18:0;
  var labels=d.labels||[],o='<svg class="cv-svg" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none">';
  if(title)o+='<text class="lg" x="'+(w/2)+'" y="13" text-anchor="middle" font-weight="600">'+esc(title)+'</text>';
  var wantLg=cfg.showLegend!==false;
  if(type==='pie'){
    var vals=ser[0].values.map(function(v){return Math.max(0,+v||0);}),tot=vals.reduce(function(a,b){return a+b;},0)||1;
    var pct=cfg.showPercent!==false,cx=wantLg?w*0.36:w/2,cy=tH+(h-tH)/2,r=Math.max(10,Math.min(wantLg?w*0.32:w*0.45,(h-tH)/2-8)),a0=-Math.PI/2,ri=cfg.donut?r*0.55:0;
    vals.forEach(function(v,i){
      var a1=a0+v/tot*Math.PI*2,big=(a1-a0)>Math.PI?1:0,col=colOf(i);
      var x0=cx+r*Math.cos(a0),y0=cy+r*Math.sin(a0),x1=cx+r*Math.cos(a1),y1=cy+r*Math.sin(a1);
      if(v/tot>0.9999){o+=ri?'<circle cx="'+cx+'" cy="'+cy+'" r="'+((r+ri)/2)+'" fill="none" stroke="'+col+'" stroke-width="'+(r-ri)+'"/>':'<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="'+col+'"/>';}
      else if(v>0){
        var p=ri?'M'+x0+','+y0+' A'+r+','+r+' 0 '+big+' 1 '+x1+','+y1+' L'+(cx+ri*Math.cos(a1))+','+(cy+ri*Math.sin(a1))+' A'+ri+','+ri+' 0 '+big+' 0 '+(cx+ri*Math.cos(a0))+','+(cy+ri*Math.sin(a0))+' Z'
          :'M'+cx+','+cy+' L'+x0+','+y0+' A'+r+','+r+' 0 '+big+' 1 '+x1+','+y1+' Z';
        o+='<path d="'+p+'" fill="'+col+'" stroke="var(--panel)" stroke-width="1.5"/>';}
      a0=a1;
      var ly=tH+14+i*14;if(wantLg&&ly<h-4)o+='<rect x="'+(w*0.72)+'" y="'+(ly-8)+'" width="9" height="9" fill="'+col+'"/><text class="lg" x="'+(w*0.72+13)+'" y="'+ly+'">'+esc((labels[i]!=null?labels[i]:'#'+(i+1))+(pct?' '+Math.round(v/tot*100)+'%':''))+'</text>';
    });
    return o+'</svg>';
  }
  var showLg=wantLg&&ser.length>1,lgH=showLg?16:0;
  var L=40,R=10,T=10+tH,B=24+lgH,pw=w-L-R,ph=h-T-B;
  var n=Math.max.apply(null,ser.map(function(s){return s.values.length;})),xs=null;
  if(type==='scatter'&&labels.length&&labels.every(function(l){return isFinite(parseFloat(l));}))xs=labels.map(parseFloat);
  var stacked=!!cfg.stacked&&(type==='bar'||type==='line')&&ser.length>1,base=[],top=[],acc=[];
  ser.forEach(function(s,si){base[si]=[];top[si]=[];s.values.forEach(function(v,i){v=+v;if(!isFinite(v)){base[si][i]=top[si][i]=NaN;return;}
    var b=stacked?(acc[i]||0):0;base[si][i]=b;top[si][i]=b+v;if(stacked)acc[i]=b+v;});});
  var ymin=Infinity,ymax=-Infinity;
  ser.forEach(function(s,si){top[si].forEach(function(v){if(isFinite(v)){ymin=Math.min(ymin,v);ymax=Math.max(ymax,v);}});});
  if(type==='bar'||stacked){ymin=Math.min(0,ymin);ymax=Math.max(0,ymax);}
  var Y=nice(ymin,ymax,Math.max(2,Math.floor(ph/36)));
  function py(v){return T+ph-(v-Y.lo)/(Y.hi-Y.lo)*ph;}
  var xmin=0,xmax=Math.max(1,n-1),X=null;
  if(xs){X=nice(Math.min.apply(null,xs),Math.max.apply(null,xs),Math.max(2,Math.floor(pw/60)));xmin=X.lo;xmax=X.hi;}
  function px(i){
    if(type==='bar')return L+(i+0.5)/n*pw;
    var v=xs?xs[i]:i;return L+(v-xmin)/((xmax-xmin)||1)*pw;}
  Y.ticks.forEach(function(t){var y=py(t);o+='<line class="gl" x1="'+L+'" x2="'+(w-R)+'" y1="'+y+'" y2="'+y+'"/><text x="'+(L-4)+'" y="'+(y+3)+'" text-anchor="end">'+fmt(t)+'</text>';});
  o+='<line class="ax" x1="'+L+'" x2="'+L+'" y1="'+T+'" y2="'+(T+ph)+'"/><line class="ax" x1="'+L+'" x2="'+(w-R)+'" y1="'+(T+ph)+'" y2="'+(T+ph)+'"/>';
  var every=Math.max(1,Math.ceil(n/Math.max(2,Math.floor(pw/50))));
  if(X)X.ticks.forEach(function(t){var x=L+(t-xmin)/((xmax-xmin)||1)*pw;o+='<text x="'+x+'" y="'+(T+ph+12)+'" text-anchor="middle">'+fmt(t)+'</text>';});
  else{var fit=Math.max(3,Math.floor(pw/Math.ceil(n/every)/5.8)); // characters a label gets before it runs into the next one
    for(var i=0;i<n;i+=every){var lb=String(labels[i]!=null?labels[i]:i+1);if(lb.length>fit)lb=lb.slice(0,fit-1)+'…';
      var lx=px(i),half=lb.length*2.9,an=lx+half>w?'end':lx<half?'start':'middle'; // keep the outermost labels inside the card
      o+='<text x="'+(an==='end'?w-2:an==='start'?2:lx)+'" y="'+(T+ph+12)+'" text-anchor="'+an+'">'+esc(lb)+'</text>';}}
  var bw=type==='bar'?Math.max(2,pw/n/((stacked?1:ser.length)+0.6)):0,zero=py(Math.max(Y.lo,Math.min(0,Y.hi)));
  ser.forEach(function(s,si){
    var col=colOf(si),pts=[];
    s.values.forEach(function(v,i){v=+v;if(!isFinite(v))return;
      if(type==='bar'){var x=stacked?px(i)-bw*0.45:px(i)-bw*ser.length/2+si*bw,yt=py(top[si][i]),yb=stacked?py(base[si][i]):zero;o+='<rect x="'+x+'" y="'+Math.min(yt,yb)+'" width="'+(bw*0.9)+'" height="'+Math.abs(yb-yt)+'" fill="'+col+'" rx="1"/>';}
      else if(type==='scatter')o+='<circle cx="'+px(i)+'" cy="'+py(v)+'" r="3.5" fill="'+col+'" opacity=".85"/>';
      else pts.push([px(i),py(top[si][i])]);});
    if(type==='line'&&pts.length){
      var dd='M'+pts[0][0]+','+pts[0][1];
      if(cfg.smooth&&pts.length>2){for(var k=0;k<pts.length-1;k++){var p0=pts[k-1]||pts[k],p1=pts[k],p2=pts[k+1],p3=pts[k+2]||p2;
        dd+=' C'+(p1[0]+(p2[0]-p0[0])/6)+','+(p1[1]+(p2[1]-p0[1])/6)+' '+(p2[0]-(p3[0]-p1[0])/6)+','+(p2[1]-(p3[1]-p1[1])/6)+' '+p2[0]+','+p2[1];}}
      else for(var k2=1;k2<pts.length;k2++)dd+=' L'+pts[k2][0]+','+pts[k2][1];
      o+='<path fill="none" stroke="'+col+'" stroke-width="2" stroke-linejoin="round" d="'+dd+'"/>';
      if(pts.length<=40)pts.forEach(function(q){o+='<circle cx="'+q[0]+'" cy="'+q[1]+'" r="2.5" fill="'+col+'"/>';});}
  });
  if(showLg){var x=L;ser.forEach(function(s,si){var nm=String(s.name||('series '+(si+1)));
    o+='<rect x="'+x+'" y="'+(h-11)+'" width="9" height="9" fill="'+colOf(si)+'"/><text class="lg" x="'+(x+13)+'" y="'+(h-3)+'">'+esc(nm)+'</text>';x+=22+nm.length*6;});}
  return o+'</svg>';
}

/* ---------- browser bounds ---------- */
function queueBounds(force){
  if(force===true)lastBounds={};
  var now=Date.now(),wait=Math.max(0,30-(now-boundsLast));
  if(boundsTimer)return;
  boundsTimer=setTimeout(function(){boundsTimer=0;boundsLast=Date.now();sendBounds();},wait);
}
function sendBounds(){
  if(!view)return;
  var shown=view.offsetParent!==null&&view.getClientRects().length>0,vr=shown?view.getBoundingClientRect():null;
  for(var id in cards){var c=cards[id];if(c.el.kind!=='browser'||!c.ph)continue;
    var r=c.ph.getBoundingClientRect(),vis=!!shown&&!view.classList.contains('puck')&&r.width>2&&r.height>2&&r.right>vr.left&&r.left<vr.right&&r.bottom>vr.top&&r.top<vr.bottom;
    // clip to the viewport of the board so the native overlay never covers toolbar/chat
    var x=r.left,y=r.top,w=r.width,h=r.height;
    if(vis){var l=Math.max(x,vr.left),t=Math.max(y,vr.top),rr=Math.min(x+w,vr.right),bb=Math.min(y+h,vr.bottom);x=l;y=t;w=rr-l;h=bb-t;}
    if(vis){h=Math.min(h,r.height-18*zoom);vis=h>2;} // leave a strip so the card's resize handle stays reachable
    var m={type:'browserBounds',id:id,x:Math.round(x),y:Math.round(y),w:Math.round(w),h:Math.round(h),visible:vis,zoom:Math.round(zoom*1000)/1000};
    var s=JSON.stringify(m);if(lastBounds[id]===s)continue;lastBounds[id]=s;post_(m);}
}

window.AsterisZoom=function(){return zoom;};
window.AsterisView={get:function(){return {x:pan.x,y:pan.y,z:zoom};},set:function(x,y,z,free){var m=maxZoom();if(!free&&z>m){if(view){var hw=view.clientWidth/2,hh=view.clientHeight/2;x=hw-(hw-x)/z*m;y=hh-(hh-y)/z*m;}z=m;}pan.x=x;pan.y=y;zoom=z;if(world)applyPan();}};
window.AsterisToWorld=function(cx,cy){var r=view.getBoundingClientRect();return {x:(cx-r.left-pan.x)/zoom,y:(cy-r.top-pan.y)/zoom};};
window.AsterisAdd=addElement;
window.AsterisAddAt=function(kind,x,y){cancelPlace();if(DIMS[kind])create(kind,Math.round(x),Math.round(y));}; // the right-click menu already knows where
window.AsterisCanvas={render:function(state){
  try{
    if(!built||!view||!view.isConnected)built=build();
    if(!built)return;
    workers=(state&&state.workers)||[];window.AsterisState=state;
    syncCards((state&&state.elements)||[],false);
    queueBounds();
  }catch(e){if(window.console)console.error('canvas',e);}
}};
})();
