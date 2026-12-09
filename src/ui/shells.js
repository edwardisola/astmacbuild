/* Asterris: shells spawned by a worker's agent, shown as small solid tabs docked on the worker's right edge
   (colour = state: running pulses, done, failed, stopped). Hover for the summary; click a tab to zoom into that shell:
   a detail panel opens beside the tabs (the agent's summary, live timer, full command, latest output) and the canvas
   glides in on it. Click the tab again, press Esc or click the canvas to close. Data: worker.shells from core/shells.js
   (Claude Code: from its transcript, with the model's own descriptions; any other agent: from its process tree). */
(function () {
'use strict';
var layer = null, rails = {}, pop = null, openId = null, openWorker = null, posQ = 0, MAX_TABS = 10;
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisState || {}; }
function dur(ms) { var s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm'; }
var LBL = { running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' };
function stopEv(e) { if (e.button === 0 && !e.ctrlKey) e.stopPropagation(); }

function ensure() {
  var world = document.querySelector('.cv-world'); if (!world) return false;
  if (!layer || !layer.isConnected) {
    layer = mk('div', 'sh-layer'); world.appendChild(layer); rails = {}; pop = null;
    var nl = document.querySelector('.nd-layer');
    if (nl && window.MutationObserver) new MutationObserver(queuePos).observe(nl, { attributes: true, attributeFilter: ['style', 'class'], subtree: true, childList: true });
  }
  return true;
}
function queuePos() { if (!posQ) posQ = requestAnimationFrame(function () { posQ = 0; position(); }); }
function shellsOf(wid) { var w = (S().workers || []).filter(function (x) { return x.id === wid; })[0]; return (w && w.shells) || []; }

/* ---------- tabs ---------- */
function railFor(wid) {
  var r = rails[wid];
  if (!r) { r = rails[wid] = { root: mk('div', 'sh-rail'), tabs: {}, more: mk('div', 'sh-more') }; r.root.dataset.worker = wid; r.root.addEventListener('mousedown', stopEv); layer.appendChild(r.root); }
  return r;
}
function tabFor(r, wid, s) {
  var t = r.tabs[s.id];
  if (!t) {
    t = r.tabs[s.id] = mk('div', 'sh-tab'); t.dataset.id = s.id;
    t.onclick = function () { if (openId === s.id) closePop(); else openPop(wid, s.id, true); };
  }
  t.className = 'sh-tab st-' + s.status + (s.bg ? ' bg' : '') + (openId === s.id ? ' on' : '');
  t.title = s.desc + ' · ' + (s.bg ? 'background · ' : '') + LBL[s.status] + ' · ' + dur((s.status === 'running' ? Date.now() : s.end || Date.now()) - s.at) + '\nClick to zoom in';
  return t;
}
function render() {
  if (!ensure()) return;
  var ws = S().workers || [], seen = {};
  ws.forEach(function (w) {
    var list = (w.shells || []).slice(-MAX_TABS), extra = (w.shells || []).length - list.length; if (!list.length) return;
    seen[w.id] = 1; var r = railFor(w.id), keep = {};
    list.forEach(function (s, i) { var t = tabFor(r, w.id, s); keep[s.id] = 1; if (r.root.children[i] !== t) r.root.insertBefore(t, r.root.children[i] || null); });
    for (var id in r.tabs) if (!keep[id]) { r.tabs[id].remove(); delete r.tabs[id]; }
    r.more.textContent = extra > 0 ? '+' + extra : ''; if (extra > 0) r.root.appendChild(r.more); else r.more.remove();
  });
  for (var wid in rails) if (!seen[wid]) { rails[wid].root.remove(); delete rails[wid]; }
  if (openId) { var s = shellsOf(openWorker).filter(function (x) { return x.id === openId; })[0]; if (s) paintPop(s); else closePop(); }
  position();
}

/* ---------- the zoomed-in shell ---------- */
function buildPop() {
  pop = { root: mk('div', 'sh-pop'), top: mk('div', 'sh-top'), dot: mk('i', 'sh-dot'), desc: mk('span', 'sh-desc'), tag: mk('span', 'sh-tag'), time: mk('span', 'sh-time'), x: mk('button', 'sh-x', '×'), cmd: mk('pre', 'sh-cmd'), out: mk('pre', 'sh-out'), sig: '' };
  pop.top.append(pop.dot, pop.desc, pop.tag, pop.time, pop.x); pop.root.append(pop.top, pop.cmd, pop.out);
  pop.root.addEventListener('mousedown', stopEv); pop.root.addEventListener('wheel', function (e) { if (!e.ctrlKey) e.stopPropagation(); });
  pop.x.onclick = closePop; layer.appendChild(pop.root);
}
function paintPop(s) {
  if (!pop) buildPop();
  var sig = JSON.stringify([s.status, s.desc, s.cmd, s.out]);
  if (sig !== pop.sig) {
    pop.sig = sig; pop.root.className = 'sh-pop st-' + s.status;
    pop.desc.textContent = s.desc; pop.desc.title = s.auto ? 'Summary derived from the command' : 'The agent’s own description of this action';
    pop.tag.textContent = (s.bg ? 'background · ' : '') + LBL[s.status];
    pop.cmd.textContent = '$ ' + s.cmd;
    pop.out.textContent = (s.out || []).join('\n'); pop.out.style.display = pop.out.textContent ? '' : 'none';
  }
  pop.time.textContent = dur((s.status === 'running' ? Date.now() : s.end || Date.now()) - s.at);
}
function openPop(wid, id, zoomIn) {
  var s = shellsOf(wid).filter(function (x) { return x.id === id; })[0]; if (!s) return;
  openId = id; openWorker = wid; if (!pop) buildPop(); pop.sig = ''; paintPop(s); pop.root.style.display = '';
  render(); position();
  if (zoomIn) requestAnimationFrame(function () { zoomTo(pop.root); });
}
function closePop() { openId = openWorker = null; if (pop) pop.root.style.display = 'none'; render(); }
var anim = 0;
function zoomTo(n) {
  var v = document.querySelector('.cv-view'); if (!v || !window.AsterisView) return;
  var r = v.getBoundingClientRect(), a = AsterisView.get(), x = parseFloat(n.style.left) || 0, y = parseFloat(n.style.top) || 0, w = n.offsetWidth, h = n.offsetHeight;
  var z = Math.min(1.6, Math.max(1.15, a.z), (r.width - 80) / w, (r.height - 80) / h);
  var b = { x: r.width / 2 - (x + w / 2) * z, y: r.height / 2 - (y + h / 2) * z, z: z }, t0 = performance.now();
  cancelAnimationFrame(anim);
  (function step(now) { var t = Math.min(1, (now - t0) / 320), k = 1 - Math.pow(1 - t, 3); AsterisView.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k); if (t < 1) anim = requestAnimationFrame(step); })(t0);
}
window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && openId) closePop(); });
window.addEventListener('mousedown', function (e) { if (!openId || e.button !== 0) return; if (e.target.closest && e.target.closest('.sh-pop,.sh-rail')) return; var v = document.querySelector('.cv-view'); if (v && v.contains(e.target) && !e.ctrlKey) closePop(); });

/* ---------- placement: rail on the worker's right edge, the open shell beside it ---------- */
function position() {
  for (var wid in rails) {
    var r = rails[wid], n = document.querySelector('.nd[data-id="' + wid + '"]');
    var vis = n && n.offsetParent !== null && getComputedStyle(n).visibility !== 'hidden';
    r.root.style.display = vis ? '' : 'none'; if (!vis) continue;
    var x = parseFloat(n.style.left) || 0, y = parseFloat(n.style.top) || 0, w = n.offsetWidth;
    var L = (x + w + 5) + 'px', T = (y + 44) + 'px'; if (r.root.style.left !== L) r.root.style.left = L; if (r.root.style.top !== T) r.root.style.top = T;
    if (openWorker === wid && pop) {
      var t = r.tabs[openId], ty = t ? t.offsetTop : 0;
      var PL = (x + w + 26) + 'px', PT = (y + 44 + Math.max(0, ty - 8)) + 'px'; if (pop.root.style.left !== PL) pop.root.style.left = PL; if (pop.root.style.top !== PT) pop.root.style.top = PT;
    }
  }
  if (pop && openWorker && (!rails[openWorker] || rails[openWorker].root.style.display === 'none')) pop.root.style.display = 'none';
}
setInterval(render, 500);
window.AsterisShells = { render: render, open: function (wid, id) { openPop(wid, id, true); } };
})();
