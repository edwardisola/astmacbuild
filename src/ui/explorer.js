/* Asterris: file explorer inside a folder node. Appears once the node is resized large enough (FX_W x FX_H).
   Browse subfolders (double-click / breadcrumb / ↑), drag a file onto the canvas -> file card, drag a subfolder -> new folder node
   (connected to nothing). Double-click a file to drop it next to the folder node. Display only: never touches the node's access.
   Backend: core/explorer.js ('folderLs', 'explorerFolderNode'). */
(function () {
'use strict';
var FX_W = 420, FX_H = 340, MIME = 'application/x-asterris-entry';
var cards = {}, req = 0, pending = {};
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisState || {}; }
function hsize(n) { n = +n || 0; var u = ['B', 'KB', 'MB', 'GB'], i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i]; }
function ext(n) { var m = /\.([^.]+)$/.exec(n); return m ? m[1].toLowerCase() : ''; }
var GLYPH = { js: 'JS', ts: 'TS', tsx: 'TS', jsx: 'JS', py: 'PY', json: '{}', md: 'MD', html: '<>', css: '#', png: '▣', jpg: '▣', jpeg: '▣', gif: '▣', svg: '▣', pdf: 'PDF', csv: '▦', txt: '≡' };
function stop(e) { e.stopPropagation(); }

function big(c) { var w = parseFloat(c.root.style.width) || c.root.offsetWidth, h = parseFloat(c.root.style.height) || c.root.offsetHeight; return w >= FX_W && h >= FX_H; }

function build(c, el) {
  var x = { el: el, sub: '', data: null, sig: '', open: true };
  x.root = mk('div', 'fx'); x.head = mk('div', 'fx-head');
  x.tog = mk('button', 'fx-tog', '▾ Files'); x.tog.title = 'Show / hide the file explorer';
  x.up = mk('button', 'fx-up', '↑'); x.up.title = 'Up one folder';
  x.crumbs = mk('div', 'fx-crumbs'); x.ref = mk('button', 'fx-ref', '↻'); x.ref.title = 'Refresh';
  x.head.append(x.tog, x.up, x.crumbs, x.ref);
  x.list = mk('div', 'fx-list'); x.root.append(x.head, x.list);
  [x.root].forEach(function (n) { n.addEventListener('mousedown', function (e) { if (e.button === 0 && !e.ctrlKey) e.stopPropagation(); }); n.addEventListener('wheel', function (e) { if (!e.ctrlKey) e.stopPropagation(); }); });
  x.tog.onclick = function () { x.open = !x.open; x.root.classList.toggle('shut', !x.open); x.tog.textContent = (x.open ? '▾' : '▸') + ' Files'; layout(c); };
  x.up.onclick = function () { if (!x.sub) return; var p = x.sub.split(/[\\/]/); p.pop(); go(c, p.join('/')); };
  x.ref.onclick = function () { go(c, x.sub, true); };
  if (window.ResizeObserver) { x.ro = new ResizeObserver(function () { check(c); }); x.ro.observe(c.root); }
  return x;
}
function go(c, sub, force) {
  var x = c.fx; if (!force && x.data && x.sub === sub && !x.data.error) return;
  if (x.loading && x.asked === sub && Date.now() - x.askedAt < 15000) return; // still waiting for this one
  x.sub = sub; x.asked = sub; x.askedAt = Date.now(); var id = ++req; pending[id] = c; x.loading = id; x.root.classList.add('loading');
  post_({ type: 'folderLs', id: x.el.id, sub: sub, reqId: id });
}
function paint(c) {
  var x = c.fx, d = x.data; if (!d) return;
  var fs = S().folderStats && S().folderStats[x.el.id], last = fs && fs.lastPath ? String(fs.lastPath).replace(/\\/g, '/').toLowerCase() : '';
  // files open in code windows connected to this folder node: marked in the list (click the mark to jump to the window)
  var opened = {}; (S().elements || []).forEach(function (e) { if (e.kind === 'code' && e.config && e.config.path && (e.config.targets || []).indexOf(x.el.id) >= 0) opened[String(e.config.path).replace(/\\/g, '/').toLowerCase()] = e.id; });
  var sig = JSON.stringify([d.sub, d.error, (d.entries || []).length, d.abs, last, opened]) + (d.entries || []).map(function (e) { return e.name + e.size + e.mt; }).join();
  if (sig === x.sig) return; x.sig = sig;
  // breadcrumb: folder name / sub / dirs
  x.crumbs.textContent = ''; var parts = d.sub ? d.sub.split(/[\\/]/) : [];
  var root = mk('span', 'fx-crumb', x.el.title || 'Folder'); root.onclick = function () { go(c, ''); }; x.crumbs.appendChild(root);
  parts.forEach(function (p, i) { x.crumbs.appendChild(mk('span', 'fx-sep', '/')); var b = mk('span', 'fx-crumb', p); b.onclick = function () { go(c, parts.slice(0, i + 1).join('/')); }; x.crumbs.appendChild(b); });
  x.up.disabled = !d.sub;
  x.list.textContent = '';
  if (d.error) { x.list.appendChild(mk('div', 'fx-empty', d.error)); return; }
  if (!d.entries.length) { x.list.appendChild(mk('div', 'fx-empty', 'Empty folder')); return; }
  d.entries.forEach(function (e) {
    var r = mk('div', 'fx-row' + (e.dir ? ' dir' : '') + (e.hidden ? ' hid' : '')), rel = (d.sub ? d.sub.replace(/\\/g, '/') + '/' : '') + e.name;
    var abs = d.abs + d.sep + e.name;
    if (last && abs.replace(/\\/g, '/').toLowerCase() === last) { r.classList.add('touched'); r.title = 'Last file an agent touched in this folder'; }
    var ic = e.dir ? mk('span', 'fx-ic', '▸') : window.AsterisCode ? AsterisCode.badge(AsterisCode.lang(e.name), 'fx-ic fx-lang') : mk('span', 'fx-ic', GLYPH[ext(e.name)] || '·');
    r.append(ic, mk('span', 'fx-nm', e.name));
    var oid = !e.dir && opened[abs.replace(/\\/g, '/').toLowerCase()];
    if (oid) { r.classList.add('opened'); var ob = mk('span', 'fx-open', '● open'); ob.title = 'Open in a code window on the canvas: click to jump to it'; ob.onclick = function (ev) { ev.stopPropagation(); if (window.AsterisCode) AsterisCode.onMsg({ type: 'codeFocus', id: oid }); }; ob.ondblclick = function (ev) { ev.stopPropagation(); }; r.appendChild(ob); }
    r.appendChild(mk('span', 'fx-sz', e.dir ? '' : hsize(e.size)));
    r.draggable = true;
    r.addEventListener('dragstart', function (ev) {
      ev.dataTransfer.setData(MIME, JSON.stringify({ folder: x.el.id, sub: rel, dir: e.dir, name: e.name, path: abs, size: e.size }));
      ev.dataTransfer.setData('text/plain', abs); ev.dataTransfer.effectAllowed = 'copy'; document.body.classList.add('fx-dragging');
    });
    r.addEventListener('dragend', function () { document.body.classList.remove('fx-dragging'); });
    r.ondblclick = function () {
      if (e.dir) return go(c, rel);
      var el = x.el; dropAt({ folder: el.id, sub: rel, dir: false, name: e.name, path: abs, size: e.size }, el.x + (parseFloat(c.root.style.width) || el.w) + 40, el.y);
    };
    x.list.appendChild(r);
  });
  if (d.more) x.list.appendChild(mk('div', 'fx-empty', 'Showing the first 1500 items'));
}
// size the explorer to fill whatever the card body has left under the folder's own content
function layout(c) { /* sizing is CSS: the explorer flexes to fill what's left of the folder card's column (min 200px, then the column scrolls) */ }
function check(c) {
  var x = c.fx; if (!x) return; var on = big(c) && !!(x.el.config && x.el.config.path);
  x.root.style.display = on ? '' : 'none';
  if (on) {
    if (x.path !== x.el.config.path) { x.path = x.el.config.path; x.data = null; x.sub = ''; x.loading = 0; }
    if (!x.data) go(c, x.sub, true); // runs on every redraw: go() asks once and then waits
    layout(c);
  }
}
function attach(c, el) {
  if (!c.fx) { c.fx = build(c, el); cards[el.id] = c; }
  var x = c.fx; x.el = el;
  var host = c.body.querySelector('.pn-fold') || c.body; // last section inside the folder card's own (full-height, scrolling) column
  if (x.root.parentNode !== host || x.root.nextSibling) host.appendChild(x.root); // paintFolder rebuilt the body: put the explorer back
  check(c); paint(c);
}
function onLs(d) {
  var c = pending[d.reqId]; delete pending[d.reqId]; if (!c || !c.fx || c.fx.loading !== d.reqId) return;
  var x = c.fx; x.loading = 0; x.root.classList.remove('loading'); x.data = d; x.sub = d.sub || ''; x.sig = ''; paint(c); layout(c);
}
// refresh open explorers every few seconds so new / changed files show up
setInterval(function () { for (var id in cards) { var c = cards[id]; if (!c.root.isConnected) { delete cards[id]; continue; } if (c.fx.root.style.display !== 'none' && c.fx.open && !document.hidden) go(c, c.fx.sub, true); } }, 4000);

/* dropping an explorer entry onto the canvas */
function dropAt(o, wx, wy) {
  var board = window.AsterisBoard ? AsterisBoard() : 'main';
  if (o.dir) post_({ type: 'explorerFolderNode', id: o.folder, sub: o.sub, x: Math.round(wx), y: Math.round(wy), board: board });
  else post_({ type: 'codeOpen', folder: o.folder, sub: o.sub, x: Math.round(wx), y: Math.round(wy), board: board }); // text files open as a code window on the real file; others become file cards
}
function hasMine(e) { var t = e.dataTransfer && e.dataTransfer.types; if (!t) return false; for (var i = 0; i < t.length; i++) if (t[i] === MIME) return true; return false; }
window.addEventListener('dragover', function (e) {
  if (!hasMine(e)) return; var v = document.querySelector('.cv-view'); if (!v || !v.contains(e.target)) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
}, true);
window.addEventListener('drop', function (e) {
  if (!hasMine(e)) return; var v = document.querySelector('.cv-view'); if (!v || !v.contains(e.target)) return;
  e.preventDefault(); e.stopPropagation(); document.body.classList.remove('fx-dragging');
  var o; try { o = JSON.parse(e.dataTransfer.getData(MIME)); } catch (x) { return; }
  var own = e.target.closest && e.target.closest('.cv-card'); if (own && own.dataset.id === o.folder) return; // dropped back on its own folder node
  var w = window.AsterisToWorld ? AsterisToWorld(e.clientX, e.clientY) : { x: 0, y: 0 }; dropAt(o, w.x, w.y);
}, true);

window.AsterisExplorer = { attach: attach, onLs: onLs };
})();
