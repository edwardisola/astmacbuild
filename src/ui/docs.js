/* Asteris docs: drop any file onto the canvas -> "file" element; renders previews. */
(function(){
'use strict';
function post(m){try{window.chrome.webview.postMessage(m);}catch(e){}}
function mk(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;}
function hsize(n){n=+n||0;var u=['B','KB','MB','GB'],i=0;while(n>=1024&&i<3){n/=1024;i++;}return (i?n.toFixed(1):n)+' '+u[i];}
function hasFiles(e){var t=e.dataTransfer&&e.dataTransfer.types;if(!t)return false;for(var i=0;i<t.length;i++)if(t[i]==='Files')return true;return false;}

function sendFiles(files,cx,cy){
  if(!files||!files.length)return;
  var w=window.AsterisToWorld?window.AsterisToWorld(cx,cy):{x:0,y:0};
  var msg={type:'dropFiles',x:Math.round(w.x),y:Math.round(w.y),board:window.AsterisBoard?window.AsterisBoard():'main',files:[]};
  // files from disk travel as their path (the backend copies them); pasted screenshots / browser images have none, so send their bytes
  var list=[].slice.call(files,0,20),left=list.length,br=window.chrome&&window.chrome.webview;
  function done(){if(--left===0)post(msg);}
  list.forEach(function(f){
    var p=br&&br.pathFor?br.pathFor(f):'',d={name:f.name||'pasted',mime:f.type||'',size:f.size||0};msg.files.push(d);
    if(p){d.path=p;done();return;}
    if(!d.name||d.name==='image.png')d.name='pasted-'+new Date().toISOString().slice(0,19).replace(/[T:]/g,'-')+'.'+(((f.type||'').split('/')[1]||'png').replace(/\W.*/,''));
    if(f.size>200*1024*1024){d.data='';done();return;}
    var rd=new FileReader();rd.onload=function(){var s=String(rd.result||''),i=s.indexOf(',');d.data=i>=0?s.slice(i+1):'';done();};rd.onerror=done;rd.readAsDataURL(f);
  });
}

function init(){
  var view=document.querySelector('.cv-view');
  if(!view){setTimeout(init,300);return;}
  if(view._docsInit)return;view._docsInit=true;
  var ov=mk('div','cv-dropov','Drop files to add them to this canvas');ov.style.display='none';
  view.appendChild(ov);
  var depth=0;
  function hide(){depth=0;ov.style.display='none';}
  view.addEventListener('dragenter',function(e){if(!hasFiles(e))return;e.preventDefault();depth++;ov.style.display='flex';});
  view.addEventListener('dragover',function(e){if(!hasFiles(e))return;e.preventDefault();e.dataTransfer.dropEffect='copy';ov.style.display='flex';});
  view.addEventListener('dragleave',function(e){if(!hasFiles(e))return;depth=Math.max(0,depth-1);if(!depth)ov.style.display='none';});
  view.addEventListener('drop',function(e){if(!hasFiles(e))return;e.preventDefault();hide();sendFiles(e.dataTransfer.files,e.clientX,e.clientY);});
  window.addEventListener('dragend',hide);
  window.addEventListener('blur',hide);
  var mx=0,my=0;
  view.addEventListener('mousemove',function(e){mx=e.clientX;my=e.clientY;});
  document.addEventListener('paste',function(e){
    var t=e.target;if(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))return;
    var fl=e.clipboardData&&e.clipboardData.files;if(!fl||!fl.length)return;
    var r=view.getBoundingClientRect();
    e.preventDefault();sendFiles(fl,mx||r.left+r.width/2,my||r.top+r.height/2);
  });
}
init();

/* ---------- rendering ---------- */
function mdInline(parent,s){
  var re=/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]*\))/g,last=0,m;
  while((m=re.exec(s))){
    if(m.index>last)parent.appendChild(document.createTextNode(s.slice(last,m.index)));
    var t=m[0],n;
    if(t[0]==='`')n=mk('code',null,t.slice(1,-1));
    else if(t.slice(0,2)==='**')n=mk('b',null,t.slice(2,-2));
    else if(t[0]==='*')n=mk('i',null,t.slice(1,-1));
    else{var lm=/^\[([^\]]+)\]/.exec(t);n=mk('span','md-link',lm?lm[1]:t);}
    parent.appendChild(n);last=m.index+t.length;
  }
  if(last<s.length)parent.appendChild(document.createTextNode(s.slice(last)));
}
function renderMd(root,text){
  var lines=String(text).split(/\r?\n/),i=0,list=null,listT=null;
  function endList(){list=null;listT=null;}
  while(i<lines.length){
    var L=lines[i];
    if(/^```/.test(L)){endList();var buf=[];i++;while(i<lines.length&&!/^```/.test(lines[i]))buf.push(lines[i++]);i++;
      root.appendChild(mk('pre','md-code',buf.join('\n')));continue;}
    var h=/^(#{1,6})\s+(.*)$/.exec(L);
    if(h){endList();var hn=mk('div','md-h md-h'+h[1].length);mdInline(hn,h[2]);root.appendChild(hn);i++;continue;}
    var li=/^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(L);
    if(li){var ot=/\d/.test(li[1]);if(!list||listT!==ot){list=mk(ot?'ol':'ul','md-list');listT=ot;root.appendChild(list);}
      var le=mk('li');mdInline(le,li[2]);list.appendChild(le);i++;continue;}
    if(/^\s*\|.*\|\s*$/.test(L)){endList();var rows=[];
      while(i<lines.length&&/^\s*\|.*\|\s*$/.test(lines[i])){if(!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i]))rows.push(lines[i].trim().replace(/^\||\|$/g,'').split('|'));i++;}
      var tb=mk('table','md-table');rows.forEach(function(r,ri){var tr=mk('tr');r.forEach(function(c){var td=mk(ri?'td':'th');mdInline(td,c.trim());tr.appendChild(td);});tb.appendChild(tr);});
      root.appendChild(tb);continue;}
    endList();
    if(!L.trim()){i++;continue;}
    var p=mk('p');mdInline(p,L);root.appendChild(p);i++;
  }
}
function renderTable(root,tbl,cap){
  var wrap=mk('div','doc-tablewrap'),t=mk('table','doc-table'),hd=mk('thead'),hr=mk('tr');
  (tbl.headers||[]).forEach(function(h){hr.appendChild(mk('th',null,h));});hd.appendChild(hr);t.appendChild(hd);
  var tb=mk('tbody'),rows=tbl.rows||[],n=Math.min(rows.length,cap||500);
  for(var i=0;i<n;i++){var tr=mk('tr');rows[i].forEach(function(c){tr.appendChild(mk('td',null,c));});tb.appendChild(tr);}
  t.appendChild(tb);wrap.appendChild(t);root.appendChild(wrap);
  if(rows.length>n)root.appendChild(mk('div','doc-more',(rows.length-n)+' more rows'));
}
function pre(root,text){root.appendChild(mk('pre','doc-pre',text||''));}

function buildView(c,el,mount){
  var cf=el.config||{},d=el.data||{},v=cf.view,url=cf.url;
  if(v==='text'){pre(mount,d.text);}
  else if(v==='markdown'){var md=mk('div','doc-md');renderMd(md,d.text||'');mount.appendChild(md);}
  else if(v==='table'){if(d.table)renderTable(mount,d.table);else pre(mount,d.text);}
  else if(v==='image'&&url){var im=mk('img','doc-img');im.src=url;im.draggable=false;mount.classList.add('doc-checker');mount.appendChild(im);}
  else if(v==='pdf'&&url){
    var f=mk('iframe','doc-frame');f.src=url;mount.appendChild(f);
    var shield=mk('div','doc-shield');shield.title='Double-click to interact';mount.appendChild(shield);
    shield.addEventListener('dblclick',function(){shield.style.display='none';});
    c.root.addEventListener('mouseleave',function(){shield.style.display='';});
  }
  else if(v==='video'&&url){var vd=mk('video','doc-media');vd.controls=true;vd.src=url;mount.appendChild(vd);}
  else if(v==='audio'&&url){var ad=mk('audio','doc-audio');ad.controls=true;ad.src=url;mount.appendChild(ad);}
  else if(v==='html'){var fr=mk('iframe','doc-frame doc-html');fr.setAttribute('sandbox','');fr.srcdoc=d.text||'';mount.appendChild(fr);}
  else if(v==='office'){
    if(d.pages&&d.pages.length){
      var idx=0,nav=mk('div','doc-nav'),pv=mk('button',null,'Prev'),nx=mk('button',null,'Next'),lb=mk('span','doc-pg'),pg=mk('pre','doc-pre');
      function show(){pg.textContent=d.pages[idx]||'';lb.textContent=(idx+1)+' / '+d.pages.length;}
      pv.onclick=function(){idx=(idx+d.pages.length-1)%d.pages.length;show();};
      nx.onclick=function(){idx=(idx+1)%d.pages.length;show();};
      nav.append(pv,lb,nx);mount.append(nav,pg);show();
    }else if(d.table)renderTable(mount,d.table);
    else pre(mount,d.text||'(no readable text)');
  }
  else{
    var b=mk('div','doc-bin');b.append(mk('div','doc-bin-ico','▤'),mk('div','doc-bin-name',cf.name||el.title||''),
      mk('div','doc-bin-meta',hsize(cf.size)+' · '+(cf.mime||cf.ext||'unknown type')),
      mk('div','doc-bin-note','No preview available for this file type. Use Open to view it.'));
    mount.appendChild(b);
  }
  if(d.truncated)mount.appendChild(mk('div','doc-more','Preview truncated'));
}

function paint(c,el){
  var cf=el.config||{},d=el.data||{};
  var sig=[cf.view,cf.url,cf.size,d.text?d.text.length:0,d.table?(d.table.rows||[]).length:0,d.pages?d.pages.length:0,d.truncated].join('|');
  if(c.bodySig==='doc:'+sig)return;
  c.bodySig='doc:'+sig;
  var body=c.body;body.textContent='';body.classList.add('cv-file');
  var root=mk('div','cv-file-root'),mount=mk('div','doc-mount');
  buildView(c,el,mount);
  var foot=mk('div','doc-foot'),nm=mk('span','doc-name',cf.name||el.title||''),sz=mk('span','doc-size',hsize(cf.size)),
      ob=mk('button',null,'Open'),rb=mk('button',null,'Reveal'),ib=mk('button',null,'Use as instructions');
  nm.title=cf.originalPath||cf.name||'';
  ob.onclick=function(){post({type:'openFile',id:el.id});};
  rb.onclick=function(){post({type:'revealFile',id:el.id});};
  ib.title='Make an instructions card from this file, then connect it to workers or groups';ib.onclick=function(){if(window.AsterisInstruct)AsterisInstruct.fromFile(el);};
  foot.append(nm,sz,ob,rb);if(/^(text|markdown)$/.test(cf.view))foot.appendChild(ib);
  root.append(mount,foot);body.appendChild(root);
}
window.AsterisDocs={paint:paint};
})();
