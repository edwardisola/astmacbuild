/* Asterris clock cards: set a time and connect workers (drag from the card's edge onto them). When it is up, each worker is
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
  return { targets: c.targets || [], pending: c.pending || [], own: own, secs: repeat ? Math.max(60, own) : own, repeat: repeat, endsAt: c.endsAt || 0, fired: c.fired || 0 };
}
function pad(n) { return (n < 10 ? '0' : '') + n; }
function left(ms) { var s = Math.ceil(Math.max(0, ms) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s % 60); }
function at(t) { var d = new Date(t); return (d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString() + ' ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function names(ids) { var ws = S().workers || []; return ids.map(function (id) { var w = ws.filter(function (x) { return x.id === id; })[0]; return w && w.name; }).filter(Boolean).join(', '); }

function build(c, el) {
  var id = el.id, p = { box: mk('div', 'ck'), time: mk('div', 'ck-time'), status: mk('div', 'ck-status'), to: mk('div', 'ck-to'), body: c.body };
  var row = mk('div', 'ck-set'), btns = mk('div', 'ck-btns'), rep = mk('label', 'ck-rep');
  function secs() { return p.inputs.reduce(function (t, n) { return t * 60 + Math.max(0, Math.floor(+n.value || 0)); }, 0); }
  function set() { if (secs() > 0) post({ type: 'clock', id: id, op: 'set', secs: secs() }); else paint(c, el); }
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
  rep.append(p.rep, mk('span', null, 'Repeat')); btns.append(p.go, p.stop, rep);
  [row, btns].forEach(function (n) { n.onmousedown = stop; n.ondblclick = stop; });
  p.box.append(p.time, p.status, row, btns, p.to); c.body.textContent = ''; c.body.appendChild(p.box);
  shown[id] = p; c.clock = p;
  return p;
}
function count(p, c) { var t = left(c.endsAt ? c.endsAt - Date.now() : c.secs * 1000); if (p.time.textContent !== t) p.time.textContent = t; }
function paint(card, el) {
  var p = card.clock && card.body.contains(card.clock.box) ? card.clock : build(card, el), c = conf(el.id, el), run = !!c.endsAt, waiting = names(c.pending), to = names(c.targets);
  p.el = el; count(p, c); p.box.classList.toggle('run', run);
  [Math.floor(c.secs / 3600), Math.floor(c.secs / 60) % 60, c.secs % 60].forEach(function (v, i) {
    var n = p.inputs[i]; n.disabled = run; if (document.activeElement !== n && n.value !== String(v)) n.value = v;
  });
  p.go.textContent = run ? 'Restart' : 'Start'; p.stop.style.display = run || waiting ? '' : 'none'; p.rep.checked = c.repeat;
  p.status.textContent = waiting ? 'Time is up. Waiting for ' + waiting + ' to be free' : run ? 'Goes off at ' + at(c.endsAt) : c.secs > c.own ? 'A repeat is at least 1 minute' : c.fired ? 'Went off at ' + at(c.fired) : 'Not started';
  p.status.classList.toggle('wait', !!waiting);
  p.to.textContent = to ? 'Tells ' + to + ' to redo its last task' : 'Drag from this card’s edge onto a worker';
  p.to.title = p.to.textContent;
}
setInterval(function () {
  for (var id in shown) { var p = shown[id]; if (!p.body.contains(p.box) || !p.box.isConnected) { if (!p.box.isConnected) delete shown[id]; continue; } var c = conf(id, p.el); if (c.endsAt) count(p, c); }
}, 250);
window.AsterisClock = { paint: paint };
})();
