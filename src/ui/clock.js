/* Asterris clock cards: set a countdown or times of day, and connect workers (drag from the card's edge onto them). When it is up, each worker is
   asked to redo its last task. The timer itself runs in the backend (core/clock.js); this card shows it and drives it. */
(function () {
'use strict';
function post(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisState || {}; }
function stop(e) { e.stopPropagation(); }
var shown = {}; // id -> the card's parts, for the once-a-second countdown

function conf(id, el) { // the newest state of the card (the canvas holds on to its own copy for a moment after a move)
  var live = (S().elements || []).filter(function (x) { return x.id === id; })[0], c = (live || el || {}).config || {};
  var own = c.secs || 300, repeat = !!c.repeat; // a repeat is at least a minute apart (core/clock.js)
  return { mode: c.mode === 'times' || c.mode === 'manual' ? c.mode : 'timer', message: c.message || '', times: c.times || [], targets: c.targets || [], pending: c.pending || [], own: own, secs: repeat ? Math.max(60, own) : own, repeat: repeat, endsAt: c.endsAt || 0, fired: c.fired || 0 };
}
function pad(n) { return (n < 10 ? '0' : '') + n; }
function left(ms) { var s = Math.ceil(Math.max(0, ms) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s % 60); }
function at(t) { var d = new Date(t); return (d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString() + ' ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function names(ids) { var ws = S().workers || []; return ids.map(function (id) { var w = ws.filter(function (x) { return x.id === id; })[0]; return w && w.name; }).filter(Boolean).join(', '); }

function build(c, el) {
  var id = el.id, p = { box: mk('div', 'ck'), time: mk('div', 'ck-time'), status: mk('div', 'ck-status'), to: mk('div', 'ck-to'), body: c.body };
  var row = mk('div', 'ck-set'), btns = mk('div', 'ck-btns'), rep = mk('label', 'ck-rep');
  function secs() { return p.inputs.reduce(function (t, n) { return t * 60 + Math.max(0, Math.floor(+n.value || 0)); }, 0); }
  p.mode = mk('div', 'ck-mode');
  p.modes = [['timer', 'Timer'], ['times', 'At times'], ['manual', 'Button']].map(function (m) {
    var b = mk('button', null, m[1]); b.type = 'button'; b.dataset.mode = m[0]; b.onclick = function () { post({ type: 'clock', id: id, op: 'set', mode: m[0] }); };
    p.mode.appendChild(b); return b;
  });
  p.list = mk('div', 'ck-times'); p.add = mk('div', 'ck-add'); p.at = mk('input'); p.at.type = 'time'; p.at.setAttribute('aria-label', 'Time of day');
  var addBtn = mk('button', null, 'Add time'); addBtn.type = 'button';
  function addTime() { var v = p.at.value; if (!v) { p.at.focus(); return; } post({ type: 'clock', id: id, op: 'set', times: conf(id, el).times.concat(v) }); p.at.value = ''; }
  addBtn.onclick = addTime; p.at.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') addTime(); };
  p.add.append(p.at, addBtn);
  p.msg = mk('input', 'ck-msg'); p.msg.type = 'text'; p.msg.maxLength = 4000; p.msg.placeholder = 'Your message (blank: redo last task)'; p.msg.setAttribute('aria-label', 'Message to send');
  function say() { if (p.msg.value !== conf(id, el).message) post({ type: 'clock', id: id, op: 'set', message: p.msg.value }); }
  p.msg.onchange = say; p.msg.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') p.msg.blur(); };
  p.fire = mk('button', 'ck-fire', 'Fire now'); p.fire.type = 'button'; p.fire.title = 'Send it to the connected workers now';
  p.fire.onclick = function () { post({ type: 'clock', id: id, op: 'set', message: p.msg.value }); post({ type: 'clock', id: id, op: 'fire' }); };
  function set() { if (secs() > 0) post({ type: 'clock', id: id, op: 'set', secs: secs() }); } // all zero: still typing
  function start() { set(); post({ type: 'clock', id: id, op: 'start' }); }
  p.inputs = ['h', 'm', 's'].map(function (unit, i) {
    var l = mk('label'), n = mk('input'); n.type = 'number'; n.min = 0; n.max = i ? 59 : 999; n.setAttribute('aria-label', ['Hours', 'Minutes', 'Seconds'][i]);
    n.onchange = set; n.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') { n.blur(); start(); } };
    l.append(n, mk('span', null, unit)); row.appendChild(l); return n;
  });
  p.go = mk('button', 'ck-go', 'Start'); p.stop = mk('button', 'ck-stop', 'Stop'); p.go.type = p.stop.type = 'button';
  p.go.onclick = function () { if (conf(id, el).endsAt) post({ type: 'clock', id: id, op: 'start' }); else start(); };
  p.stop.onclick = function () { post({ type: 'clock', id: id, op: 'stop' }); };
  p.rep = mk('input'); p.rep.type = 'checkbox'; p.rep.onchange = function () { post({ type: 'clock', id: id, op: 'set', repeat: p.rep.checked }); };
  p.repText = mk('span', null, 'Repeat'); rep.append(p.rep, p.repText); p.repBox = rep; btns.append(p.go, p.stop, p.fire, rep);
  p.row = row;
  [p.mode, row, p.list, p.add, p.msg, btns].forEach(function (n) { n.onmousedown = stop; n.ondblclick = stop; });
  p.box.append(p.mode, p.time, p.status, row, p.list, p.add, p.msg, btns, p.to); c.body.textContent = ''; c.body.appendChild(p.box);
  shown[id] = p; c.clock = p;
  return p;
}
// the next of the set times, as the clock will read it while stopped
function upcoming(times) { var d = new Date(), now = pad(d.getHours()) + ':' + pad(d.getMinutes()); return times.filter(function (t) { return t > now; })[0] || times[0] || '--:--'; }
function count(p, c) { var t = c.endsAt ? left(c.endsAt - Date.now()) : c.mode === 'times' ? upcoming(c.times) : left(c.secs * 1000); if (p.time.textContent !== t) p.time.textContent = t; }
function paint(card, el) {
  var p = card.clock && card.body.contains(card.clock.box) ? card.clock : build(card, el), c = conf(el.id, el), run = !!c.endsAt, waiting = names(c.pending), to = names(c.targets);
  p.el = el; count(p, c); p.box.classList.toggle('run', run); p.box.classList.toggle('daily', c.mode === 'times');
  [Math.floor(c.secs / 3600), Math.floor(c.secs / 60) % 60, c.secs % 60].forEach(function (v, i) {
    var n = p.inputs[i]; n.disabled = run; if ((run || p.inputs.indexOf(document.activeElement) < 0) && n.value !== String(v)) n.value = v;
  });
  p.go.textContent = run ? 'Restart' : 'Start'; p.stop.style.display = run || waiting ? '' : 'none'; p.rep.checked = c.repeat;
  var daily = c.mode === 'times', manual = c.mode === 'manual';
  if (document.activeElement !== p.msg && p.msg.value !== c.message) p.msg.value = c.message;
  p.time.style.display = manual || daily ? 'none' : ''; // the chips and "Goes off at" already say when; no room for both
  p.go.style.display = p.repBox.style.display = manual ? 'none' : ''; p.fire.classList.toggle('main', manual);
  p.modes.forEach(function (b) { b.classList.toggle('sel', b.dataset.mode === c.mode); });
  p.row.style.display = daily || manual ? 'none' : ''; p.list.style.display = p.add.style.display = daily ? '' : 'none';
  p.repText.textContent = daily ? 'Every day' : 'Repeat'; p.go.disabled = daily && !c.times.length;
  var sig = c.times.join(' ');
  if (p.sig !== sig) {
    p.sig = sig; p.list.textContent = '';
    c.times.forEach(function (t) {
      var chip = mk('span', 'ck-chip', t), x = mk('button', null, '\u00d7'); x.type = 'button'; x.title = 'Remove ' + t; x.setAttribute('aria-label', x.title);
      x.onclick = function () { post({ type: 'clock', id: el.id, op: 'set', times: conf(el.id, el).times.filter(function (v) { return v !== t; }) }); };
      chip.appendChild(x); p.list.appendChild(chip);
    });
  }
  p.status.textContent = waiting ? 'Time is up. Waiting for ' + waiting + ' to be free' : run ? 'Goes off at ' + at(c.endsAt) : manual ? (c.fired ? 'Fired at ' + at(c.fired) : 'Press Fire now to send it') : daily && !c.times.length ? 'Add a time of day' : !daily && c.secs > c.own ? 'A repeat is at least 1 minute' : c.fired ? 'Went off at ' + at(c.fired) : 'Not started';
  p.status.classList.toggle('wait', !!waiting);
  p.to.textContent = to ? (c.message ? 'Sends your message to ' + to : 'Tells ' + to + ' to redo its last task') : 'Drag from this card’s edge onto a worker';
  p.to.title = p.to.textContent;
}
setInterval(function () {
  for (var id in shown) { var p = shown[id]; if (!p.body.contains(p.box) || !p.box.isConnected) { if (!p.box.isConnected) delete shown[id]; continue; } var c = conf(id, p.el); if (c.endsAt) count(p, c); }
}, 250);
window.AsterisClock = { paint: paint };
})();
