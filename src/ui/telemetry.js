/* Asterris access telemetry (display only): on folder cards, how often AI workers read / write there and how much;
   on worker cards, a warning badge when a worker touched files outside every folder it was given.
   Data comes from state.folderStats / state.outsideAccess (core/telemetry.js). Updated in place once a second,
   so the folder card itself (its selects, buttons) is never rebuilt just because a counter changed. */
(function () {
'use strict';
function post(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisFull || window.AsterisState || {}; }
function size(n) { n = +n || 0; var u = ['B', 'KB', 'MB', 'GB'], i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i]; }
function ago(t) { if (!t) return 'never'; var s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; }
function base(p) { return String(p || '').split(/[\\/]/).pop(); }

// called by panels.js paintFolder: add the stats block (filled now, refreshed by tick())
function attach(wrap, el) { var box = mk('div', 'tl-box'); box.dataset.id = el.id; wrap.appendChild(box); fill(box); }
function fill(box) {
  var st = (S().folderStats || {})[box.dataset.id], sig = st ? [st.reads, st.writes, st.unattributed, st.last, Math.floor(Date.now() / 60000)].join('|') : 'none';
  if (box.tlSig === sig) return; box.tlSig = sig; box.textContent = '';
  var head = mk('div', 'tl-head'); head.appendChild(mk('span', 'tl-title', 'AI access'));
  if (!st || !(st.reads || st.writes || st.unattributed)) { head.appendChild(mk('span', 'tl-dim', 'no reads or writes yet')); box.appendChild(head); return; }
  head.appendChild(mk('span', 'tl-dim', 'last ' + ago(st.last)));
  var rs = mk('button', 'tl-reset', 'Reset'); rs.title = 'Clear these counters'; rs.onmousedown = function (e) { e.stopPropagation(); };
  rs.onclick = function () { post({ type: 'folderStatsReset', id: box.dataset.id }); }; head.appendChild(rs); box.appendChild(head);
  var nums = mk('div', 'tl-nums');
  nums.append(stat('Reads', st.reads, size(st.bytesRead) + ' read'), stat('Writes', st.writes, size(st.bytesWritten) + ' written'));
  if (st.unattributed) nums.appendChild(stat('Unattributed', st.unattributed, 'changed while several agents were busy here'));
  box.appendChild(nums);
  // last 24 hours, one bar per hour
  var sp = mk('div', 'tl-spark'), h0 = Math.floor(Date.now() / 3600000) - 23, hs = st.hours || {}, mx = 1, i;
  for (i = 0; i < 24; i++) mx = Math.max(mx, hs[h0 + i] || 0);
  for (i = 0; i < 24; i++) { var n = hs[h0 + i] || 0, b = mk('i'); b.style.height = (n ? Math.max(8, Math.round(100 * n / mx)) : 0) + '%'; b.title = n + ' access' + (n === 1 ? '' : 'es') + ', ' + (23 - i ? (23 - i) + 'h ago' : 'this hour'); sp.appendChild(b); }
  sp.title = 'Accesses per hour, last 24 hours'; box.appendChild(sp);
  var ws = st.byWorker || {}, ids = Object.keys(ws);
  if (ids.length) { var wl = mk('div', 'tl-workers'); ids.sort(function (a, b) { return (ws[b].r + ws[b].w) - (ws[a].r + ws[a].w); }).slice(0, 6).forEach(function (id) {
    var x = ws[id]; wl.appendChild(mk('div', 'tl-w', (x.name || 'Worker') + ': ' + x.r + ' read' + (x.r === 1 ? '' : 's') + ' · ' + x.w + ' write' + (x.w === 1 ? '' : 's'))); }); box.appendChild(wl); }
  if (st.lastPath) { var lp = mk('div', 'tl-last', 'Last: ' + base(st.lastPath)); lp.title = st.lastPath; box.appendChild(lp); }
}
function stat(label, n, sub) { var d = mk('div', 'tl-stat'); d.append(mk('b', null, String(n || 0)), mk('span', null, label)); d.title = sub; return d; }

// worker cards: files touched outside the folders the worker was given
function badges() {
  var out = S().outsideAccess || {};
  document.querySelectorAll('.nd[data-id]').forEach(function (n) {
    var o = out[n.dataset.id], head = n.querySelector('.nd-head'), b = head && head.querySelector('.tl-out'); if (!head) return;
    var cnt = o ? (o.reads || 0) + (o.writes || 0) : 0;
    if (!cnt) { if (b) b.remove(); return; }
    if (!b) { b = mk('span', 'tl-out'); b.onmousedown = function (e) { e.stopPropagation(); };
      b.onclick = function (e) { e.stopPropagation(); if (confirm('Clear the outside-access warning for this worker?\n\n' + b.title)) post({ type: 'outsideReset', id: n.dataset.id }); }; var st = head.querySelector('.nd-st'); head.insertBefore(b, st || null); }
    var sig = cnt + '|' + o.last; if (b.tlSig === sig) return; b.tlSig = sig;
    b.textContent = '⚠ ' + cnt + ' outside';
    b.title = 'This worker read ' + (o.reads || 0) + ' and wrote ' + (o.writes || 0) + ' file' + (cnt === 1 ? '' : 's') + ' outside the folders connected to it (last ' + ago(o.last) + '):\n' + (o.paths || []).join('\n') + '\n\nClick to clear.';
  });
}
var SHOW_OUTSIDE_BADGE = false; // the user asked for the "⚠ N outside" worker badge to be removed entirely
function tick() { try { document.querySelectorAll('.tl-box[data-id]').forEach(fill); if (SHOW_OUTSIDE_BADGE) badges(); else document.querySelectorAll('.tl-out').forEach(function (b) { b.remove(); }); } catch (e) { } }
setInterval(tick, 1000);
window.AsterisFolderStats = attach;
})();
