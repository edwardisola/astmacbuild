(function(){
'use strict';
var shownBoard='main',io=null,seen={},root,list,think,input,chips,chipBox,toggle,peek,built=false,open=false,lastSig='',pickSig='',
    SUGGEST=['Add a chart for Worker 1','Open a browser','Switch to dusk theme'];
var ASK='Ask the assistant\u2026  (paste photos or documents, @ to reference a card)';
function mk(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;}
function post_(m){try{if(typeof post==='function')post(m);else chrome.webview.postMessage(m);}catch(e){}}
// ---- the bar's settings, behind the three dots: which agent CLI answers (the installed agents the user picked in setup that
// can run one-shot; the model is the app's choice), attaching, and the way to the rest in Settings
var agList=[],agCur='',agSeen=0,moreBtn=null,menu=null,chooser=null;
// how available the user is (settings.assistantMode); what each mode makes the assistant do lives in core/assistant.js
var MODES=[['away','Away','Tells you only about decisions, serious failures and risks.'],['busy','Busy','Also tells you when work is blocked or finished.'],['work','Work','Passes on most of what workers tell it.']],mode='busy';
function fillPick(st){
  var rows=(st.agents&&st.agents.agents)||[],s=st.settings||{},en=s.enabledAgents,A=st.assistant||{},cur=A.agent||'';
  var list=rows.filter(function(a){return a.installed&&a.headless&&(!en||en.indexOf(a.id)>=0||a.id===cur);});
  var m=s.assistantMode||'busy',sig=JSON.stringify([list.map(function(a){return a.id;}),cur,rows.length,m]);if(sig===pickSig)return;pickSig=sig;
  agList=list;agCur=cur;agSeen=rows.length;mode=m;
  var now=list.filter(function(a){return a.id===cur;})[0];
  if(moreBtn)moreBtn.title='Assistant settings'+(now?' (answered by '+now.label+')':'');
  if(menu)fillMenu();
}
function menuItem(label,cls,run){
  var b=mk('button',cls||null,label);b.type='button';b.setAttribute('role','menuitem');if(run)b.onclick=run;else b.disabled=true;menu.appendChild(b);return b;
}
function fillMenu(){
  // redrawn when the app answers: the keys stay on the same entry, so Escape and the arrows keep working
  var held=menu.contains(document.activeElement)&&(document.activeElement.dataset.mode||document.activeElement.textContent);
  menu.textContent='';
  menu.appendChild(mk('div','ch-mh','Mode'));
  var seg=menu.appendChild(mk('div','ch-modes'));seg.setAttribute('role','group');seg.setAttribute('aria-label','Assistant mode');
  MODES.forEach(function(x){var on=x[0]===mode,b=mk('button',on?'sel':'',x[1]);b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',on?'true':'false');b.dataset.mode=x[0];if(x[2])b.title=x[2];
    b.onclick=function(){mode=x[0];pickSig='';post_({type:'settings',value:{assistantMode:x[0]}});b.focus();fillMenu();};seg.appendChild(b);});
  var about=MODES.filter(function(x){return x[0]===mode;})[0];if(about&&about[2])menu.appendChild(mk('div','ch-mode-about',about[2]));
  menu.appendChild(mk('div','ch-msep'));
  menu.appendChild(mk('div','ch-mh','Answered by'));
  if(!agList.length)menuItem(agSeen?'No agent installed':'Looking for agent CLIs\u2026');
  agList.forEach(function(a){var on=a.id===agCur,b=menuItem(a.label,on?'on':'',function(){closeMenu(true);if(!on){pickSig='';post_({type:'assistantAgent',agent:a.id});}});
    b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',on?'true':'false');});
  menu.appendChild(mk('div','ch-msep'));
  menuItem('Attach photos or documents\u2026','',function(){closeMenu();chooser.click();}).title='You can also paste them into the box or drop them on it';
  menuItem('Sign-in and more in Settings\u2026','',function(){closeMenu();
    var t=document.querySelector('.tab[data-t=settings]'),m=document.getElementById('m-settings');
    if(t&&!(m&&m.classList.contains('on')))t.click(); // the gear closes Settings if it is already open
    var x=document.querySelector('#st .sf-x');if(x&&!x.hidden)x.click(); // a search could be hiding the Agents card
    setTimeout(function(){var c=document.querySelector('.su-card');if(c)c.scrollIntoView({block:'center'});},300);});
  var back=held&&[].filter.call(menu.querySelectorAll('button:not(:disabled)'),function(b){return (b.dataset.mode||b.textContent)===held;})[0];if(back)back.focus();
}
function outside(e){if(menu&&!menu.contains(e.target)&&e.target!==moreBtn)closeMenu();}
function onSize(){closeMenu();}
function closeMenu(focus){
  if(!menu)return;menu.remove();menu=null;window.removeEventListener('mousedown',outside,true);window.removeEventListener('resize',onSize);
  if(moreBtn){moreBtn.setAttribute('aria-expanded','false');if(focus)moreBtn.focus();}
}
function openMenu(){
  menu=mk('div','ch-menu');menu.setAttribute('role','menu');fillMenu();document.body.appendChild(menu); // on the page: the panel would cut it off
  var r=moreBtn.getBoundingClientRect();menu.style.right=Math.max(8,innerWidth-r.right)+'px';menu.style.bottom=(innerHeight-r.top+6)+'px';
  menu.onkeydown=function(e){
    e.stopPropagation();var all=[].slice.call(menu.querySelectorAll('button:not(:disabled)')),i=all.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();closeMenu(true);}
    else if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&document.activeElement&&document.activeElement.dataset.mode){e.preventDefault();all[(i+(e.key==='ArrowRight'?1:-1)+all.length)%all.length].focus();}
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();all[(i+(e.key==='ArrowDown'?1:-1)+all.length)%all.length].focus();}
    else if(e.key==='Tab')closeMenu();};
  menu.onmousedown=function(e){if(!e.target.closest('button'))e.preventDefault();}; // a click on a heading keeps the keys in the menu
  moreBtn.setAttribute('aria-expanded','true');window.addEventListener('mousedown',outside,true);window.addEventListener('resize',onSize);
  var first=menu.querySelector('.on')||menu.querySelector('button:not(:disabled)');if(first)first.focus();
}
// ---- photos and documents for the assistant: pasted, dropped or picked, shown as chips until the message is sent ----
var files=[],attRow,MAX_FILE=30*1024*1024;
function toast(t){if(window.AsterisToast)AsterisToast(t);}
function readFile(blob){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){var s=String(r.result||'');ok({data:s.slice(s.indexOf(',')+1)});};r.onerror=no;r.readAsDataURL(blob);});}
// large or unusual pictures are redrawn at a size every model takes
function readPicture(f){
  return createImageBitmap(f).then(function(bm){
    var max=2000;if(/^image\/(png|jpeg|gif|webp)$/.test(f.type)&&f.size<=3500000&&bm.width<=max&&bm.height<=max)return readFile(f);
    var k=Math.min(1,max/Math.max(bm.width,bm.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(bm.width*k));c.height=Math.max(1,Math.round(bm.height*k));
    var g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(bm,0,0,c.width,c.height);
    var url=c.toDataURL('image/png'),mime='image/png';if(url.length>4600000){url=c.toDataURL('image/jpeg',0.85);mime='image/jpeg';}
    return {data:url.slice(url.indexOf(',')+1),mime:mime};
  },function(){return readFile(f);}); // not something the browser can draw: the app says what it makes of it
}
function addFiles(list_){
  [].slice.call(list_||[]).forEach(function(f){
    if(files.length>=10){toast('Up to 10 files at a time.');return;}
    if(f.size>MAX_FILE){toast(f.name+' is over 30 MB');return;}
    var img=/^image\//.test(f.type),pdf=f.type==='application/pdf'||/\.pdf$/i.test(f.name||''),
        base=f.name&&f.name!=='image.png'?f.name:(img?'pasted-image.'+((f.type.split('/')[1]||'png').replace(/\W.*/,'')):'pasted-file'),name=base;
    for(var i=2;files.some(function(a){return a.name===name;});i++)name=base.replace(/(\.[^.]*)?$/,function(ext){return ' '+i+ext;});
    var a={name:name,mime:f.type||'',data:'',media:img||pdf,chip:mk('span','ch-chip up')},x=mk('button',null,'\u00d7');
    if(img){var u=URL.createObjectURL(f),pic=mk('img');pic.onload=pic.onerror=function(){URL.revokeObjectURL(u);};pic.src=u;a.chip.appendChild(pic);}
    else a.chip.appendChild(mk('i',null,'\ud83d\udcc4'));
    a.chip.title=name;x.type='button';x.title='Remove';x.onclick=function(){files=files.filter(function(y){return y!==a;});a.chip.remove();input.focus();};
    a.chip.append(mk('span',null,name),x);files.push(a);attRow.appendChild(a.chip);
    (img&&f.type!=='image/svg+xml'?readPicture(f):readFile(f)).then(function(r){a.data=r.data;if(r.mime)a.mime=r.mime;a.chip.classList.remove('up');},
      function(){a.err=true;a.chip.classList.add('bad');a.chip.title='Could not read '+name;});
  });
  input.focus();
}
// answering a worker's notification: the next message goes to that worker, not to the assistant
var replyTo=null,replyRow;
function paintReply(){
  if(!replyRow)return;replyRow.textContent='';replyRow.style.display=replyTo?'':'none';
  if(input)input.placeholder=replyTo?'Reply to '+replyTo.name+'\u2026':ASK;
  if(!replyTo)return;
  var x=mk('button',null,'\u00d7');x.type='button';x.title='Cancel reply';x.onclick=function(){setReply(null);input.focus();};
  replyRow.append(mk('span',null,'Replying to '+replyTo.name),x);
}
function setReply(m){replyTo=m?{wid:m.wid,name:m.name,board:m.board}:null;paintReply();if(replyTo)clearPeek();}
// ---- reading along: what the draft is about, shown round the box, and the worker it could go straight to ----
var over,model=null,local=null,peekT=0,asked='',peekN=0;
var COLOURS={red:'#f24822',orange:'#d97757',yellow:'#ffa629',amber:'#ffa629',green:'#14ae5c',teal:'#00b5ce',blue:'#0d99ff',purple:'#9747ff',pink:'#ff66c4',gray:'#8b8b99',grey:'#8b8b99',white:'#ffffff',black:'#000000'};
var ICONS={worker:'\u25cf',group:'\u2b1a',card:'\u25a4',action:'\u2192',colour:'\u25c9'};
var VERBS=[[/\b(tidy|organi[sz]e|arrange|clean ?up|line up)/,'Tidy the canvas'],[/\bnotif/,'Notifications'],[/\b(chart|graph|figure)\b/,'Chart'],[/\bnote\b/,'Note'],[/\b(browser|website|page)\b/,'Browser'],[/\b(rename|call it)\b/,'Rename'],[/\b(undo|put it back)\b/,'Undo']];
function esc(s){return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function onBoard(){var st=window.AsterisState||{},b=(window.AsterisBoard&&AsterisBoard())||st.activeBoard;
  return {board:b,workers:(st.workers||[]).filter(function(w){return (w.board||'main')===b;}).map(function(w){return {kind:'worker',id:w.id,label:w.name};}),
    others:(st.elements||[]).filter(function(e){return (e.boardId||'main')===b&&e.title;}).map(function(e){return {kind:e.kind==='group'?'group':'card',id:e.id,label:e.title};})};}
// at once, without a model: the names on this canvas that the draft mentions, and plain verbs and colours
function readLocal(text){
  var low=text.toLowerCase(),C=onBoard(),all=C.workers.concat(C.others),words={},out=[],to=null;
  all.forEach(function(x){x.label.toLowerCase().split(/\W+/).forEach(function(w){if(w.length>=5)words[w]=(words[w]||0)+1;});});
  all.forEach(function(x){var n=x.label.toLowerCase();
    var hit=n.length>=2&&new RegExp('(^|\\W)'+esc(n)+'($|\\W)').test(low)||n.split(/\W+/).some(function(w){return w.length>=5&&words[w]===1&&new RegExp('\\b'+w+'\\b').test(low);});
    if(hit)out.push(x);});
  VERBS.forEach(function(v){if(v[0].test(low))out.push({kind:'action',label:v[1]});});
  Object.keys(COLOURS).forEach(function(k){if(new RegExp('\\b'+k+'\\b').test(low))out.push({kind:'colour',label:k});});
  // "ask app developer to ...", "@app developer ...", "app developer, ..."
  C.workers.forEach(function(w){var n=esc(w.label.toLowerCase());if(new RegExp('^(@'+n+'\\b|'+n+'[,:]|(ask|tell|have|get) '+n+'\\b)').test(low))to={id:w.id,name:w.label};});
  return {concepts:out.slice(0,5),sendTo:to};
}
function target(){return (model&&model.sendTo)||(local&&local.sendTo)||null;}
var shownSig='',shownKeys={};
// the section of the bar above the box: what the draft is about, what on the canvas it mentions (in groups), and the send button
var KINDS=[['worker','Worker','Workers'],['group','Group','Groups'],['card','Card','Cards'],['action','Action','Actions'],['colour','Colour','Colours']];
var LOOKS=['#d97757','#0d99ff','#9747ff','#14ae5c','#ffa629','#f24822','#00b5ce'],DOING={busy:'working',needsinput:'needs you',remote:'elsewhere'};
var SEND_KEYS=/Mac/.test(navigator.platform||'')?'\u2318 \u21b5':'Ctrl \u21b5';
// a worker shows as it does on the canvas: its own colour, and what it is doing
function asOnCanvas(c){
  var ws=(window.AsterisState||{}).workers||[],w=ws.filter(function(x){return x.id===c.id;})[0]||ws.filter(function(x){return x.name===c.label;})[0];
  if(!w)return null;var s=String(w.state||'').toLowerCase();
  return {colour:(w.style&&w.style.color)||LOOKS[(w.color||0)%7],state:s,doing:DOING[s]||s};
}
function paintOver(){
  if(!over)return;
  var list=[],seen={},to=target(),intent=(model&&model.intent)||'';
  if(to)list.push({kind:'worker',id:to.id,label:to.name}); // who it would go to is always among them, first
  ((local&&local.concepts)||[]).concat((model&&model.concepts)||[]).forEach(function(c){list.push(c);});
  list=list.filter(function(c){var k=c.kind+'|'+c.label.toLowerCase();if(seen[k])return false;seen[k]=1;return true;}).slice(0,6);
  var looks=list.map(function(c){return c.kind==='worker'?asOnCanvas(c):null;}),show=!!(list.length||to||intent);
  over.style.display=show?'':'none';root.classList.toggle('reading',show);
  var sig=JSON.stringify([intent,list,looks,to]);
  if(sig!==shownSig){ // redrawn only when it says something new, and only what is new slides in
    shownSig=sig;over.textContent='';var keys={},main=mk('div','ch-r-main'),groups=mk('div','ch-r-groups');
    var add=function(box,el,key){keys[key]=1;if(!shownKeys[key])el.classList.add('new');box.appendChild(el);};
    if(intent){var line=mk('div','ch-r-intent',intent);line.title=intent;add(main,line,'i:'+intent);}
    KINDS.forEach(function(kind){
      var at=[];list.forEach(function(c,i){if((c.kind===kind[0])||(kind[0]==='action'&&!KINDS.some(function(k){return k[0]===c.kind;})))at.push(i);});
      if(!at.length)return;
      var g=mk('div','ch-r-g');g.appendChild(mk('span','ch-r-h',at.length>1?kind[2]:kind[1]));
      at.forEach(function(i){
        var c=list[i],w=looks[i],chip=mk('span','ch-c ch-k-'+kind[0]),icon=mk('i',w?'dot':null,w?null:ICONS[kind[0]]||'\u2022');
        if(w){icon.style.background=w.colour;chip.classList.add(w.state||'idle');}
        if(c.kind==='colour'&&COLOURS[c.label.toLowerCase()])icon.style.color=COLOURS[c.label.toLowerCase()];
        chip.append(icon,mk('span',null,c.label));if(w&&w.doing)chip.appendChild(mk('em',null,w.doing));
        chip.title=c.label+(w&&w.doing?' \u00b7 '+w.doing:'');
        if(to&&c.kind==='worker'&&c.label.toLowerCase()===String(to.name).toLowerCase())chip.classList.add('to');
        add(g,chip,'c:'+c.kind+c.label.toLowerCase());
      });
      groups.appendChild(g);
    });
    if(groups.childNodes.length)main.appendChild(groups);
    over.appendChild(main);
    if(to){var b=mk('button','ch-to');b.type='button';b.title=SEND_KEYS+' sends it straight to '+to.name+', without the assistant';
      b.append(mk('span',null,'Send to '+to.name),mk('kbd',null,SEND_KEYS));
      b.onmousedown=function(e){e.preventDefault();};b.onclick=function(){direct(to);};add(over,b,'t:'+to.id);}
    shownKeys=keys;
  }
  fitRead();
}
// at the top of the bar it has no line above it, and leaves room for the three dots
function fitRead(){
  if(!over||!peek)return;var bud=root.querySelector('.ch-budget');
  over.classList.toggle('first',!open&&!replyTo&&peek.style.display==='none'&&(!bud||bud.style.display==='none'));
}
function clearPeek(){clearTimeout(peekT);peekT=0;model=local=null;asked='';paintOver();}
function typing(){
  var t=input.value.trim();clearTimeout(peekT);
  if(!t||replyTo){clearPeek();return;}
  local=readLocal(t);
  if(model&&t.indexOf(model.text.slice(0,Math.max(8,model.text.length-12)))!==0)model=null; // rewritten since it was read
  paintOver();
  var A=(window.AsterisState||{}).assistant||{};
  if(!A.peek||t.length<10||Math.abs(t.length-asked.length)<3&&t.indexOf(asked)===0)return;
  peekT=setTimeout(function(){asked=t;post_({type:'chatPeek',reqId:'peek'+(++peekN),text:t,board:onBoard().board});},800);
}
function onPeek(d){
  if(!input)return;var t=input.value.trim();
  if(!t||replyTo||t.indexOf(d.text)!==0&&d.text.indexOf(t)!==0)return; // about something no longer in the box
  model=d;paintOver();
}
function direct(to){
  var text=input.value.trim();
  if(files.some(function(a){return !a.data&&!a.err;})){toast('Still reading the files\u2026');return;}
  var going=files.filter(function(a){return a.data;});if(!text&&!going.length)return;
  var msg={type:'chatDirect',worker:to.id,text:text,board:onBoard().board};
  if(going.length)msg.files=going.map(function(a){return {name:a.name,mime:a.mime,data:a.data};});
  post_(msg);
  var e=mk('div','ch-msg user','\u2192 '+to.name+': '+text);e.dataset.opt='1';list.insertBefore(e,think);list.scrollTop=list.scrollHeight;
  files=[];attRow.textContent='';input.value='';input.style.height='auto';clearPeek();
}
function hasFiles(e){return !!(e.dataTransfer&&[].indexOf.call(e.dataTransfer.types||[],'Files')>=0);}
function send(text){
  text=(text||'').trim();if(!text&&!files.length)return;
  var st=window.AsterisState||{},A=st.assistant||{};
  if(replyTo){
    if(!text)return;
    if(files.length){toast('A reply to a worker is text only. Remove the files or cancel the reply.');return;}
    post_({type:'notifyReply',worker:replyTo.wid,board:replyTo.board,text:text});
    var e=mk('div','ch-msg user','\u2192 '+replyTo.name+': '+text);e.dataset.opt='1';list.insertBefore(e,think);list.scrollTop=list.scrollHeight;
    setReply(null);input.value='';input.style.height='auto';clearPeek();return;
  }
  if(files.length){ // nothing is thrown away: the chips stay until the message can go
    if(st.chatBusy){toast('Wait for the assistant to finish, then send.');return;}
    if(files.some(function(a){return !a.data&&!a.err;})){toast('Still reading the files\u2026');return;}
    if(A.media===undefined){toast('The computer this canvas runs on needs a newer Asterris to take files.');return;}
    if(A.media===false&&files.some(function(a){return a.media;})){toast((A.label||'This agent')+' can\u2019t look at photos or PDFs yet. Pick Claude Code under the \u22ef button.');return;}
  }
  var going=files.filter(function(a){return a.data;});if(!text&&!going.length)return;
  var msg={type:'chatSend',text:text,board:(window.AsterisBoard&&AsterisBoard())||st.activeBoard};
  if(going.length)msg.files=going.map(function(a){return {name:a.name,mime:a.mime,data:a.data};});
  post_(msg);clearPeek();
  // optimistic echo until the host pushes the real history
  var shown=[text,going.length?'\ud83d\udcce '+going.map(function(a){return a.name;}).join(', '):''].filter(Boolean).join('\n');
  var m=mk('div','ch-msg user',shown);m.dataset.opt='1';list.insertBefore(m,think);list.scrollTop=list.scrollHeight;
  files=[];attRow.textContent='';
  input.value='';input.style.height='auto';
}
function setOpen(o){
  open=o;root.classList.toggle('open',o);
  try{localStorage.chatOpen=o?'1':'0';}catch(e){}
  if(o)setTimeout(function(){list.scrollTop=list.scrollHeight;},230);
  fitRead();
}
function build(){
  root=document.getElementById('chat');if(!root)return false;
  root.textContent='';root.classList.add('cdock');
  var dock=mk('div','ch-dock');
  // peek: one-line preview of the latest reply while collapsed
  peek=mk('div','ch-peek');peek.onclick=function(){setOpen(true);};
  // sheet: the conversation (animated height)
  var sheet=mk('div','ch-sheet'),head=mk('div','ch-head'),title=mk('b',null,'Assistant');
  var clr=mk('span','ch-hint','Create charts, browsers, workers & links \u2014 or edit what is on the canvas');
  head.append(title,clr);
  list=mk('div','ch-list');think=mk('div','ch-think','thinking\u2026');think.style.display='none';list.appendChild(think);
  chipBox=mk('div','ch-chips');
  SUGGEST.forEach(function(s){var b=mk('button',null,s);b.onclick=function(){setReply(null);send(s);};chipBox.appendChild(b);});
  sheet.append(head,list,chipBox);
  // input: always visible
  var row=mk('div','ch-in');
  input=mk('textarea');input.placeholder=ASK;
  input.rows=1;input.oninput=function(){input.style.height='auto';input.style.height=Math.min(120,input.scrollHeight)+'px';typing();};
  if(window.AsterisMention)AsterisMention.attach(input,function(){var st=window.AsterisState||{},A=st.activeBoard||'main';
    var ws=(st.workers||[]).filter(function(w){return (w.board||'main')===A;}).map(function(w){return {id:w.id,title:w.name,kind:'worker'};});
    return ws.concat((st.elements||[]).filter(function(e){return (e.boardId||'main')===A;}));});
  input.onkeydown=function(e){e.stopPropagation();
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();var to=(e.ctrlKey||e.metaKey)&&!replyTo&&target();if(to)direct(to);else send(input.value);}
    else if(e.key==='Escape'&&replyTo){setReply(null);}
    else if(e.key==='Escape'&&open){setOpen(false);}};
  input.onfocus=function(){root.classList.add('focus');};input.onblur=function(){root.classList.remove('focus');};
  // the only control beside the box: its settings
  closeMenu();pickSig='';
  moreBtn=mk('button','ch-more','\u22ef');moreBtn.type='button';moreBtn.title='Assistant settings';moreBtn.setAttribute('aria-label','Assistant settings');
  moreBtn.setAttribute('aria-haspopup','menu');moreBtn.setAttribute('aria-expanded','false');moreBtn.onclick=function(){if(menu)closeMenu();else openMenu();};
  // attachments: chosen from the menu, pasted into the box, or dropped anywhere on the panel
  chooser=mk('input');chooser.type='file';chooser.multiple=true;chooser.style.display='none';
  chooser.onchange=function(){addFiles(chooser.files);chooser.value='';};
  input.onpaste=function(e){
    var cd=e.clipboardData;if(!cd)return;var got=[].slice.call(cd.files||[]);if(!got.length)return;
    var txt=(cd.getData('text/plain')||'').trim();
    // Office and browsers put a picture of the selection next to the text: the text wins then (a copied file's name doesn't count)
    if(txt&&!got.every(function(f){return txt.indexOf(f.name)>=0;}))return;
    e.preventDefault();addFiles(got);
  };
  root.ondragover=function(e){if(!hasFiles(e))return;e.preventDefault();e.stopPropagation();root.classList.add('drop');};
  root.ondragleave=function(e){if(!root.contains(e.relatedTarget))root.classList.remove('drop');};
  root.ondrop=function(e){if(!hasFiles(e))return;e.preventDefault();e.stopPropagation();root.classList.remove('drop');addFiles(e.dataTransfer.files);};
  attRow=mk('div','ch-att');files.forEach(function(a){attRow.appendChild(a.chip);});
  over=mk('div','ch-read');over.style.display='none';shownSig='';shownKeys={};
  row.append(input,chooser);
  // now and then: what's the budget? It sets how hard workers think (core/budget.js)
  var bud=mk('div','ch-chips ch-budget');bud.style.display='none';
  bud.appendChild(mk('span',null,'What\u2019s your budget for agents right now? It sets their effort level; it can\u2019t cap tokens.'));
  [['tight','Tight'],['balanced','Balanced'],['generous','Generous'],['','Not now']].forEach(function(o){
    var b=mk('button',null,o[1]);b.onclick=function(){bud.style.display='none';bud.dataset.done='1';post_({type:'budget',choice:o[0]});};bud.appendChild(b);});
  setInterval(function(){var s=(window.AsterisState||{}).settings;if(!s||bud.dataset.done&&Date.now()-(s.budgetAskedAt||0)<60000)return;
    bud.style.display=Date.now()-(s.budgetAskedAt||0)>=7*24*3600000?'':'none';fitRead();},1000);
  replyRow=mk('div','ch-replying');
  dock.append(peek,sheet,bud,replyRow,over,attRow,row,moreBtn);root.appendChild(dock);paintReply();
  // scroll up over the dock to reveal the conversation; scroll down past the end to tuck it away
  var down=0;
  dock.addEventListener('wheel',function(e){
    if(!open&&e.deltaY<0){setOpen(true);e.preventDefault();return;}
    if(open&&e.deltaY>0&&list.scrollTop+list.clientHeight>=list.scrollHeight-2){down+=e.deltaY;if(down>140){setOpen(false);down=0;}}else down=0;
  },{passive:false});
  // older messages fade/slide in as they scroll into view
  io=window.IntersectionObserver?new IntersectionObserver(function(es){es.forEach(function(en){if(en.isIntersecting){en.target.classList.add('in');seen[en.target.dataset.k]=1;io.unobserve(en.target);}});},{root:list,threshold:0.15}):null;
  var saved=false;try{saved=localStorage.chatOpen==='1';}catch(e){}
  setOpen(saved);lastSig='';root.classList.toggle('gone',!vis());
  return true;
}function vis(){try{return localStorage.chatHidden!=='1';}catch(e){return true;}}
function setVisible(v){if(!v)closeMenu();try{localStorage.chatHidden=v?'0':'1';}catch(e){} if(root)root.classList.toggle('gone',!v); var b=document.querySelector('.rb[data-k=assistant]'); if(b)b.classList.toggle('on',v); if(v&&input)setTimeout(function(){input.focus();},60);}
window.AsterisChat={visible:vis,setVisible:setVisible,toggle:function(){if(root)setOpen(!open);},
  onPeek:onPeek,
  // a message sent straight to a worker on another computer didn't arrive: back in the box, unless something new is being typed
  onDirectFail:function(d){if(input&&!input.value&&d.text){input.value=d.text;input.style.height='auto';input.style.height=Math.min(120,input.scrollHeight)+'px';typing();}},
  reply:function(m){if(!root)return;setVisible(true);setOpen(true);setReply(m);},render:function(state){
  try{
    if(!built||!root||!root.isConnected)built=build();
    if(!built)return;
    var at=(state&&state.activeBoard)||'main',msgs=((state&&state.chat)||[]).filter(function(m){return !m.board||m.board===at;}),busy=!!(state&&state.chatBusy);
    if(at!==shownBoard){ // another canvas: nothing from the last one stays on the bar
      shownBoard=at;lastSig='';clearPeek();if(replyTo&&(replyTo.board||'main')!==at)setReply(null);}
    if(state)fillPick(state);
    var sig=JSON.stringify(msgs);
    if(sig!==lastSig){
      lastSig=sig;
      var atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<24;
      Array.prototype.slice.call(list.querySelectorAll('.ch-msg')).forEach(function(n){n.remove();});
      msgs.forEach(function(m,i){var r=(m.role==='user'||m.role==='system'||m.role==='notify')?m.role:'assistant',k=(m.at||i)+'|'+String(m.text).length+'|'+String(m.text).slice(0,24),n=mk('div','ch-msg '+r,r==='notify'?null:m.text);n.dataset.k=k;
        if(r==='notify'){var re=mk('button','ch-re','Reply');re.type='button';re.onclick=function(){setReply(m);input.focus();};n.append(mk('b',null,m.who),mk('span',null,m.body),re);}if(seen[k]||!io||i>=msgs.length-3)n.classList.add('in');else{n.classList.add('pre');io.observe(n);}list.insertBefore(n,think);});
      if(atBottom)list.scrollTop=list.scrollHeight;
    }
    think.style.display=busy?'':'none';
    var lastA=null;for(var i=msgs.length-1;i>=0;i--){if(msgs[i].role!=='user'){lastA=msgs[i];break;}}
    var pk=busy?'thinking\u2026':(lastA?String(lastA.text).replace(/\\s+/g,' ').slice(0,220):'');
    peek.textContent=pk;peek.classList.toggle('busy',busy);peek.style.display=(!open&&pk)?'':'none';
    chipBox.style.display=msgs.length>2?'none':'';
    if(local||model)paintOver();else fitRead(); // a mentioned worker's state shows as it changes
    if(busy&&list.scrollHeight-list.scrollTop-list.clientHeight<40)list.scrollTop=list.scrollHeight;
  }catch(e){if(window.console)console.error('chat',e);}
}};
})();
