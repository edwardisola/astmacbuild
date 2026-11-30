(function(){
'use strict';
var io=null,seen={},root,list,think,input,chips,chipBox,toggle,peek,built=false,open=false,lastSig='',agSel,mdSel,pickSig='',
    SUGGEST=['Add a chart for Worker 1','Open a browser','Switch to dusk theme'];
function mk(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;}
function post_(m){try{if(typeof post==='function')post(m);else chrome.webview.postMessage(m);}catch(e){}}
// which agent CLI (and model) answers: the installed agents the user picked in setup that can run one-shot
function fillPick(st){
  var rows=(st.agents&&st.agents.agents)||[],s=st.settings||{},en=s.enabledAgents,A=st.assistant||{},cur=A.agent||'',model=A.model||'';
  var list=rows.filter(function(a){return a.installed&&a.headless&&(!en||en.indexOf(a.id)>=0||a.id===cur);});
  var sig=JSON.stringify([list.map(function(a){return a.id;}),cur,model,rows.length]);if(sig===pickSig)return;pickSig=sig;
  agSel.textContent='';mdSel.textContent='';
  if(!list.length){var o=mk('option',null,rows.length?'No agent installed':'Agent\u2026');o.value='';agSel.appendChild(o);agSel.disabled=true;mdSel.style.display='none';
    agSel.title=rows.length?'Install an agent CLI in Settings \u2192 Agents to use the assistant':'Looking for agent CLIs\u2026';return;}
  agSel.disabled=false;agSel.title='Which agent CLI answers the assistant';
  list.forEach(function(a){var o=mk('option',null,a.label);o.value=a.id;agSel.appendChild(o);});agSel.value=cur;
  var a=list.filter(function(x){return x.id===cur;})[0];
  if(a&&a.models&&a.models.length>1){mdSel.style.display='';a.models.forEach(function(m){var o=mk('option',null,m[0]?m[1]:'default model');o.value=m[0];mdSel.appendChild(o);});
    if(model&&!a.models.some(function(m){return m[0]===model;})){var x=mk('option',null,model);x.value=model;mdSel.appendChild(x);}mdSel.value=model;}
  else mdSel.style.display='none';
}
function send(text){
  text=(text||'').trim();if(!text)return;
  var msg={type:'chatSend',text:text,board:(window.AsterisBoard&&AsterisBoard())||((window.AsterisState||{}).activeBoard)};
  post_(msg);
  // optimistic echo until the host pushes the real history
  var m=mk('div','ch-msg user',text);m.dataset.opt='1';list.insertBefore(m,think);list.scrollTop=list.scrollHeight;
  input.value='';input.style.height='auto';
}
function setOpen(o){
  open=o;root.classList.toggle('open',o);
  try{localStorage.chatOpen=o?'1':'0';}catch(e){}
  if(o)setTimeout(function(){list.scrollTop=list.scrollHeight;},230);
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
  SUGGEST.forEach(function(s){var b=mk('button',null,s);b.onclick=function(){send(s);};chipBox.appendChild(b);});
  sheet.append(head,list,chipBox);
  // input: always visible
  var row=mk('div','ch-in');
  input=mk('textarea');input.placeholder='Ask the assistant\u2026  (@ to reference a chart, figure or note)';
  input.rows=1;input.oninput=function(){input.style.height='auto';input.style.height=Math.min(120,input.scrollHeight)+'px';};
  if(window.AsterisMention)AsterisMention.attach(input,function(){var st=window.AsterisState||{},A=st.activeBoard||'main';
    var ws=(st.workers||[]).filter(function(w){return (w.board||'main')===A;}).map(function(w){return {id:w.id,title:w.name,kind:'worker'};});
    return ws.concat((st.elements||[]).filter(function(e){return (e.boardId||'main')===A;}));});
  input.onkeydown=function(e){e.stopPropagation();
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send(input.value);}
    else if(e.key==='Escape'&&open){setOpen(false);}};
  input.onfocus=function(){root.classList.add('focus');};input.onblur=function(){root.classList.remove('focus');};
  var pick=mk('div','ch-pick');agSel=mk('select','ch-ag');mdSel=mk('select','ch-md');mdSel.title='Model the assistant uses';
  [agSel,mdSel].forEach(function(x){x.onmousedown=function(e){e.stopPropagation();};x.onkeydown=function(e){e.stopPropagation();};x.onwheel=function(e){e.stopPropagation();};});
  agSel.onchange=function(){pickSig='';post_({type:'assistantAgent',agent:agSel.value});};
  mdSel.onchange=function(){pickSig='';post_({type:'assistantAgent',agent:agSel.value,model:mdSel.value});};
  pick.append(agSel,mdSel);pickSig='';
  row.append(pick,input);
  dock.append(peek,sheet,row);root.appendChild(dock);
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
function setVisible(v){try{localStorage.chatHidden=v?'0':'1';}catch(e){} if(root)root.classList.toggle('gone',!v); var b=document.querySelector('.rb[data-k=assistant]'); if(b)b.classList.toggle('on',v); if(v&&input)setTimeout(function(){input.focus();},60);}
window.AsterisChat={visible:vis,setVisible:setVisible,toggle:function(){if(root)setOpen(!open);},render:function(state){
  try{
    if(!built||!root||!root.isConnected)built=build();
    if(!built)return;
    var msgs=(state&&state.chat)||[],busy=!!(state&&state.chatBusy);
    if(state)fillPick(state);
    var sig=JSON.stringify(msgs);
    if(sig!==lastSig){
      lastSig=sig;
      var atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<24;
      Array.prototype.slice.call(list.querySelectorAll('.ch-msg')).forEach(function(n){n.remove();});
      msgs.forEach(function(m,i){var r=(m.role==='user'||m.role==='system')?m.role:'assistant',k=i+'|'+String(m.text).length+'|'+String(m.text).slice(0,24),n=mk('div','ch-msg '+r,m.text);n.dataset.k=k;if(seen[k]||!io||i>=msgs.length-3)n.classList.add('in');else{n.classList.add('pre');io.observe(n);}list.insertBefore(n,think);});
      if(atBottom)list.scrollTop=list.scrollHeight;
    }
    think.style.display=busy?'':'none';
    var lastA=null;for(var i=msgs.length-1;i>=0;i--){if(msgs[i].role!=='user'){lastA=msgs[i];break;}}
    var pk=busy?'thinking\u2026':(lastA?String(lastA.text).replace(/\\s+/g,' ').slice(0,220):'');
    peek.textContent=pk;peek.classList.toggle('busy',busy);peek.style.display=(!open&&pk)?'':'none';
    chipBox.style.display=msgs.length>2?'none':'';
    if(busy&&list.scrollHeight-list.scrollTop-list.clientHeight<40)list.scrollTop=list.scrollHeight;
  }catch(e){if(window.console)console.error('chat',e);}
}};
})();
