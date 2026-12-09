/* Asterris inbox tabs: messages a worker received from other workers, as small tabs on the worker's LEFT edge
   (shells sit on the right). Colour = type: information request, task request, update / reply. State:
   queued (hollow), being worked on (flashing), waiting for your approval (red, pulsing), done (solid, faded).
   Hover for a summary; click a tab to read the whole message. Data: worker.inbox from core/hub.js. */
(function () {
'use strict';
var layer = null, rails = {}, pop = null, openId = null, openWorker = null, posQ = 0, MAX = 8;
var TYPE = { info: 'Information request', task: 'Task request', update: 'Update / reply' };
var ICON = { info: '?', task: '▶', update: '✓' };
var STAT = { queued: 'waiting to be read', working: 'working on it', needs: 'waiting for your approval', done: 'done' };
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisState || {}; }
function stopEv(e) { if (e.button === 0 && !e.ctrlKey) e.stopPropagation(); }
function ago(t) { var s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : Math.floor(s / 3600) + 'h ago'; }
function itemsOf(wid) { var w = (S().workers || []).filter(function (x) { return x.id === wid; })[0]; return (w && w.inbox) || []; }

function ensure() {
  var world = document.querySelector('.cv-world'); if (!world) return false;
  if (!layer || !layer.isConnected) {
    layer = mk('div', 'ib-layer'); world.appendChild(layer); rails = {}; pop = null;
    var nl = document.querySelector('.nd-layer');
    if (nl && window.MutationObserver) new MutationObserver(queuePos).observe(nl, { attributes: true, attributeFilter: ['style', 'class'], subtree: true, childList: true });
  }
  return true;
}
function queuePos() { if (!posQ) posQ = requestAnimationFrame(function () { posQ = 0; position(); }); }
function railFor(wid) {
  var r = rails[wid];
  if (!r) { r = rails[wid] = { root: mk('div', 'ib-rail'), tabs: {} }; r.root.addEventListener('mousedown', stopEv); layer.appendChild(r.root); }
  return r;
}
function tabFor(r, wid, it) {
  var t = r.tabs[it.id];
  if (!t) { t = r.tabs[it.id] = mk('div', 'ib-tab'); t.onclick = function () { if (openId === it.id) closePop(); else openPop(wid, it.id); }; }
  t.className = 'ib-tab ty-' + it.type + ' st-' + it.status + (openId === it.id ? ' on' : '');
  t.textContent = ICON[it.type] || '•';
  t.title = TYPE[it.type] + ' from ' + it.from + ' · ' + STAT[it.status] + ' · ' + ago(it.at) + '\n' + it.text.slice(0, 180) + (it.text.length > 180 ? '…' : '') + '\nClick to read it';
  return t;
}
function render() {
  if (!ensure()) return;
  var ws = S().workers || [], seen = {};
  ws.forEach(function (w) {
    var list = (w.inbox || []).slice(-MAX); if (!list.length) return;
    seen[w.id] = 1; var r = railFor(w.id), keep = {};
    list.forEach(function (it, i) { var t = tabFor(r, w.id, it); keep[it.id] = 1; if (r.root.children[i] !== t) r.root.insertBefore(t, r.root.children[i] || null); });
    for (var id in r.tabs) if (!keep[id]) { r.tabs[id].remove(); delete r.tabs[id]; }
  });
  for (var wid in rails) if (!seen[wid]) { rails[wid].root.remove(); delete rails[wid]; }
  if (openId) { var it = itemsOf(openWorker).filter(function (x) { return x.id === openId; })[0]; if (it) paintPop(it); else closePop(); }
  position();
}
function paintPop(it) {
  if (!pop) {
    pop = { root: mk('div', 'ib-pop'), top: mk('div', 'ib-top'), ty: mk('span', 'ib-ty'), from: mk('span', 'ib-from'), st: mk('span', 'ib-st'), x: mk('button', 'ib-x', '×'), body: mk('div', 'ib-body') };
    pop.top.append(pop.ty, pop.from, pop.st, pop.x); pop.root.append(pop.top, pop.body);
    pop.root.addEventListener('mousedown', stopEv); pop.root.addEventListener('wheel', function (e) { if (!e.ctrlKey) e.stopPropagation(); });
    pop.x.onclick = closePop; layer.appendChild(pop.root);
  }
  pop.root.className = 'ib-pop ty-' + it.type + ' st-' + it.status;
  pop.ty.textContent = TYPE[it.type]; pop.from.textContent = 'from ' + it.from + ' · ' + ago(it.at); pop.st.textContent = STAT[it.status];
  if (pop.body.textContent !== it.text) pop.body.textContent = it.text;
}
function openPop(wid, id) { var it = itemsOf(wid).filter(function (x) { return x.id === id; })[0]; if (!it) return; openId = id; openWorker = wid; paintPop(it); pop.root.style.display = ''; render(); }
function closePop() { openId = openWorker = null; if (pop) pop.root.style.display = 'none'; render(); }
window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && openId) closePop(); });
window.addEventListener('mousedown', function (e) { if (!openId || e.button !== 0) return; if (e.target.closest && e.target.closest('.ib-pop,.ib-rail')) return; closePop(); });
// placement: a column on the worker's left edge; the open message opens to the left of it
function position() {
  for (var wid in rails) {
    var r = rails[wid], n = document.querySelector('.nd[data-id="' + wid + '"]');
    var vis = n && n.offsetParent !== null && getComputedStyle(n).visibility !== 'hidden';
    r.root.style.display = vis ? '' : 'none'; if (!vis) continue;
    var x = parseFloat(n.style.left) || 0, y = parseFloat(n.style.top) || 0;
    var L = (x - 21) + 'px', T = (y + 44) + 'px'; if (r.root.style.left !== L) r.root.style.left = L; if (r.root.style.top !== T) r.root.style.top = T;
    if (openWorker === wid && pop) { var t = r.tabs[openId], ty = t ? t.offsetTop : 0; pop.root.style.left = (x - 21 - 8 - 300) + 'px'; pop.root.style.top = (y + 44 + Math.max(0, ty - 8)) + 'px'; }
  }
  if (pop && openWorker && (!rails[openWorker] || rails[openWorker].root.style.display === 'none')) pop.root.style.display = 'none';
}
setInterval(render, 500);
window.AsterisInbox = { render: render };
})();
