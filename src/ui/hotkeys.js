/* Asterris programmable hotkeys.
   Select a worker / figure / group (any canvas item), press Shift+0..9 to bind that digit to it.
   The digit, with or without Shift, then goes to the item: a worker opens full screen (fullscreen.js; also switches while
   already there), anything else is centred. Right-click a slot in the drawer to clear it.
   Each canvas has its own 0..9: a digit never switches canvas.
   Hold Shift to open the drawer (bottom left) listing this canvas's slots. Bindings live in settings.hotkeys as { boardId: { digit: {k,id} } }. */
(function () {
'use strict';
var ORDER = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
var ICON = { worker: '▶', chart: '▓', figure: '▣', browser: '◎', note: '✎', file: '▤', data: '▦', group: '⬚', activity: '◷', github: '⎇', diff: '±' };
var active = null; // { k: 'w' | 'e', id }
var drawer = null, drawerTimer = 0, shiftDown = false, shiftDirty = false, local = null;

function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisFull || window.AsterisState || {}; } // full state: AsterisState is filtered to the open canvas
function typing(t) { return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); }
function toast(t) { if (window.AsterisToast) AsterisToast(t); }
function board() { return window.AsterisBoard ? AsterisBoard() : 'main'; }
/* all canvases' bindings; the first version stored one flat { digit: {k,id} } map, so file those under each item's own canvas */
function all() {
  if (local) return local;
  var h = (S().settings && S().settings.hotkeys) || {}, out = {};
  for (var key in h) {
    var v = h[key]; if (!v) continue;
    if (v.k && v.id) { var it = find(v); if (it) { out[it.board] = out[it.board] || {}; if (!out[it.board][key]) out[it.board][key] = v; } }
    else out[key] = Object.assign({}, out[key] || {}, v);
  }
  return out;
}
function map() { return all()[board()] || {}; }
function save(m) { var a = Object.assign({}, all()); a[board()] = m; local = a; post_({ type: 'settings', value: { hotkeys: a } }); setTimeout(function () { local = null; }, 3000); paintBadges(); if (drawer && drawer.classList.contains('on')) fillDrawer(); }
function digitOf(e) { var m = /^Digit([0-9])$/.exec(e.code || '') || /^Numpad([0-9])$/.exec(e.code || ''); return m ? m[1] : null; }

/* item lookup: workers come from state.workers, everything else from state.elements */
function find(b) {
  if (!b) return null; var s = S();
  if (b.k === 'w') { var w = (s.workers || []).filter(function (x) { return x.id === b.id; })[0]; return w ? { name: w.name || 'Worker', kind: 'worker', board: w.board || 'main' } : null; }
  var el = (s.elements || []).filter(function (x) { return x.id === b.id; })[0];
  return el ? { name: el.title || el.kind, kind: el.kind, board: el.boardId || 'main' } : null;
}
function domOf(b) { return document.querySelector((b.k === 'w' ? '.nd' : '.cv-card') + '[data-id="' + b.id + '"]'); }
function digitFor(b) { var m = map(); for (var d in m) if (m[d] && m[d].k === b.k && m[d].id === b.id) return d; return null; }
function same(a, b) { return a && b && a.k === b.k && a.id === b.id; }

/* ---------- active item tracking ---------- */
window.addEventListener('mousedown', function (e) {

  if (shiftDown) shiftDirty = true;
  var h = e.target.closest && e.target.closest('.nd,.cv-card');
  if (h && h.dataset.id) active = { k: h.classList.contains('nd') ? 'w' : 'e', id: h.dataset.id };
  else if (e.target.closest && e.target.closest('.cv-view')) active = null;
}, true);

/* ---------- jump ---------- */
/* A worker opens full screen. Anything else is centred; the same digit again shows the whole canvas, and so on. */
var cyc = null; // { d, step, view }
function sameView(a, b) { return a && b && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.z - b.z) < 0.002; }
function fs() { return window.AsterisFullscreen; }
function jump(d) {
  var b = map()[d]; if (!b) { toast('Nothing on ' + d + ' — select an item and press Shift+' + d); return; }
  var it = find(b);
  if (!it || it.board !== board()) { var m = Object.assign({}, map()); delete m[d]; save(m); toast('The item on ' + d + ' is no longer on this canvas — slot cleared'); return; }
  var tb = document.querySelector('.tab[data-t=canvas]'), wasHidden = tb && !tb.classList.contains('on'); if (wasHidden) tb.click();
  if (b.k !== 'w' && fs()) fs().close();
  var again = !wasHidden && cyc && cyc.d === d && cyc.id === b.id && window.AsterisView && sameView(cyc.view, AsterisView.get());
  var step = again ? (cyc.step + 1) % 2 : 0, tries = 0;
  (function go() { // the canvas tab may be just switching in, so wait for the node to be visible
    var n = domOf(b);
    if (!n || n.offsetParent === null) { if (++tries < 40) return setTimeout(go, 50); return; }
    active = { k: b.k, id: b.id };
    if (b.k === 'w' && fs()) { cyc = null; cancelAnimationFrame(anim); if (fs().current() !== b.id) fs().open(b.id); return; }
    var to = (step === 0 ? viewOn(n) : viewAll()) || viewOn(n);
    animate(AsterisView.get(), to); cyc = { d: d, id: b.id, step: step, view: to };
    if (step === 0) { n.classList.remove('hk-flash'); void n.offsetWidth; n.classList.add('hk-flash'); setTimeout(function () { n.classList.remove('hk-flash'); }, 900); }
  })();
}
function viewRect() { var v = document.querySelector('.cv-view'); return v && window.AsterisView ? v.getBoundingClientRect() : null; }
function maxZ() { return window.AsterisMaxZoom ? AsterisMaxZoom() : 1; }
// the item in the middle, at actual size where the canvas zooms that far (less if it wouldn't fit)
function viewOn(n) {
  var r = viewRect(); if (!r) return null;
  var x = parseFloat(n.style.left) || 0, y = parseFloat(n.style.top) || 0, w = n.offsetWidth, h = n.offsetHeight;
  var z = Math.max(0.15, Math.min(1, maxZ(), (r.width - 60) / w, (r.height - 60) / h));
  return { x: r.width / 2 - (x + w / 2) * z, y: r.height / 2 - (y + h / 2) * z, z: z };
}
// everything on this canvas in view (or just the given blocks, filling the screen)
function viewAll(only) {
  var r = viewRect(); if (!r) return null;
  var items = [].filter.call(only || document.querySelectorAll('.nd,.cv-card'), function (n) { return n.offsetParent !== null; }); if (!items.length) return null;
  var bx = items.map(function (n) { return { l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0, w: parseFloat(n.style.width) || n.offsetWidth, h: parseFloat(n.style.height) || n.offsetHeight }; });
  var x0 = Math.min.apply(null, bx.map(function (q) { return q.l; })), y0 = Math.min.apply(null, bx.map(function (q) { return q.t; }));
  var x1 = Math.max.apply(null, bx.map(function (q) { return q.l + q.w; })), y1 = Math.max.apply(null, bx.map(function (q) { return q.t + q.h; }));
  var z = Math.max(0.15, Math.min(1, maxZ(), (r.width - 80) / (x1 - x0), (r.height - 80) / (y1 - y0)));
  return { x: r.width / 2 - ((x0 + x1) / 2) * z, y: r.height / 2 - ((y0 + y1) / 2) * z, z: z };
}
function centerOn(n) { var to = viewOn(n); if (to) animate(AsterisView.get(), to); }
var anim = 0;
function animate(a, b) {
  cancelAnimationFrame(anim); if (document.hidden) { AsterisView.set(b.x, b.y, b.z); return; } var t0 = performance.now(), D = 260;
  (function step(now) {
    var t = Math.min(1, (now - t0) / D), k = 1 - Math.pow(1 - t, 3);
    AsterisView.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
    if (t < 1) anim = requestAnimationFrame(step); else if (window.AsterisNodes && AsterisNodes.redraw) AsterisNodes.redraw();
  })(t0);
}

/* ---------- assign ---------- */
// Shift+digit goes to a slot that is in use; a free slot takes the selected item (the worker on screen, in full screen)
function assign(d) {
  var cur = find(map()[d]); if (cur && cur.board === board()) { jump(d); return; }
  var b = fs() && fs().isOpen() ? { k: 'w', id: fs().current() } : active, it = find(b);
  if (!it || it.board !== board()) { active = null; jump(d); return; }
  var m = Object.assign({}, map()); put(m, d, b); save(m); toast('Press ' + d + ' to go to ' + it.name);
}
function put(m, d, b) { for (var k in m) if (same(m[k], b)) delete m[k]; m[d] = { k: b.k, id: b.id }; } // one digit per item
function unassign(d) { var m = Object.assign({}, map()); delete m[d]; save(m); toast('Slot ' + d + ' cleared'); }

/* ---------- drawer ---------- */
function fillDrawer() {
  var m = map(), cur = board(), bn = (S().boards || []).filter(function (x) { return x.id === cur; })[0];
  drawer.textContent = '';
  var hd = mk('div', 'hk-hd'); hd.append(mk('span', null, 'Hotkeys · ' + (bn ? bn.name : 'Canvas')), mk('span', 'hk-sub', active && find(active) ? 'Shift+N binds a free slot' : 'press N to jump'));
  drawer.append(hd);
  ORDER.forEach(function (d, i) {
    var b = m[d], it = find(b); if (it && it.board !== cur) it = null;
    var r = mk('div', 'hk-it' + (it ? '' : ' empty') + (same(b, active) ? ' cur' : ''));
    r.style.transitionDelay = (i * 18) + 'ms';
    r.append(mk('kbd', null, d), mk('span', 'hk-ic', it ? (ICON[it.kind] || '•') : ''), mk('span', 'hk-nm', it ? it.name : '—'));
    if (it) { r.title = 'Right-click to clear'; r.oncontextmenu = function (e) { e.preventDefault(); e.stopPropagation(); unassign(d); }; r.onmousedown = function (e) { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); hideDrawer(); jump(d); }; }
    drawer.append(r);
  });
}
function showDrawer() {
  if (!drawer) { drawer = mk('div', 'hk-drawer'); document.body.append(drawer); }
  fillDrawer(); void drawer.offsetWidth; drawer.classList.add('on');
}
function hideDrawer() { clearTimeout(drawerTimer); if (drawer) drawer.classList.remove('on'); }

/* little digit badge on each bound item's header: turned off (the user didn't want it); the Shift drawer still lists the slots */
var badgeSig = '', SHOW_BADGES = false;
function paintBadges() {
  if (!SHOW_BADGES) { document.querySelectorAll('.hk-badge').forEach(function (x) { x.remove(); }); return; }
  var m = map(), sig = JSON.stringify(m) + '|' + document.querySelectorAll('.nd,.cv-card').length;
  if (sig === badgeSig && document.querySelectorAll('.hk-badge').length === Object.keys(m).filter(function (d) { return m[d] && domOf(m[d]); }).length) return; badgeSig = sig; // re-add if a header re-rendered
  document.querySelectorAll('.hk-badge').forEach(function (x) { x.remove(); });
  for (var d in m) { var b = m[d]; if (!b) continue; var n = domOf(b), h = n && n.querySelector('.nd-head,.cv-head'); if (h) { var g = mk('span', 'hk-badge', d); g.title = 'Press ' + d + ' to jump here'; h.insertBefore(g, h.firstChild); } }
}
setInterval(paintBadges, 700);

/* ---------- keys ---------- */
window.addEventListener('keydown', function (e) {
  if (e.key === 'Shift') {
    if (!shiftDown && !typing(e.target)) { shiftDown = true; shiftDirty = false; clearTimeout(drawerTimer); drawerTimer = setTimeout(function () { if (shiftDown && !shiftDirty) showDrawer(); }, 220); }
    return;
  }
  // Z: nothing selected = zoom out to the whole canvas; something selected = it fills the screen (several: all of them)
  if (e.code === 'KeyZ' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !typing(e.target)) {
    var v = document.querySelector('.cv-view'); if (!v || v.offsetParent === null || !window.AsterisView) return; if (fs() && fs().isOpen()) return;
    var picked = [].slice.call(document.querySelectorAll('.nd.multi,.cv-card.multi'));
    if (picked.length === 1 && picked[0].classList.contains('nd') && fs()) { e.preventDefault(); e.stopPropagation(); fs().open(picked[0].dataset.id); return; }
    var to = picked.length === 1 ? viewOn(picked[0]) : viewAll(picked.length ? picked : null);
    if (to) { e.preventDefault(); e.stopPropagation(); animate(AsterisView.get(), to); cyc = null; }
    return;
  }
  var d = digitOf(e);
  if (shiftDown && d === null) { shiftDirty = true; hideDrawer(); }
  if (d === null || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
  if (!document.querySelector('.cv-view') || document.querySelector('.cv-view').offsetParent === null) {
    // canvas tab hidden: digits still jump, assignment needs the canvas visible
    if (e.shiftKey) return;
  }
  e.preventDefault(); e.stopPropagation();
  if (e.shiftKey) { assign(d); if (drawer && drawer.classList.contains('on')) fillDrawer(); }
  else jump(d);
}, true);
window.addEventListener('keyup', function (e) { if (e.key === 'Shift') { shiftDown = false; hideDrawer(); } });
window.addEventListener('blur', function () { shiftDown = false; hideDrawer(); });

window.AsterisHotkeys = { jump: jump, map: map, all: all, show: function (n) { centerOn(n); } }; // show: glide to a block (sessions panel)
})();
