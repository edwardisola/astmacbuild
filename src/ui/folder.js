/* Asterris folder picker: choose a folder for a folder node, or (optionally) for a new worker.
   Browses the machine the workers run on (this computer for local/desktop, the runner for cloud). */
(function () {
'use strict';
var isLocal = false; // browse this computer even while another computer's canvas is open (take over)
var LS = 'asterris-last-folder', reqId = 0, cur = null, dlg = null, onPick = null, filter = '';
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function raw(m) { realPost(m); }
var realPost = function () {};
function last() { try { return localStorage.getItem(LS) || ''; } catch (e) { return ''; } }
function remember(p) { try { localStorage.setItem(LS, p); } catch (e) { } }
function sep(p) { return p.indexOf('\\') >= 0 ? '\\' : '/'; }
function join(a, b) { var s = sep(a); return a.replace(/[\\/]+$/, '') + s + b; }

function list(path) { cur = { want: path, id: ++reqId }; raw({ type: 'listDir', reqId: cur.id, path: path || '', local: isLocal }); if (dlg) dlg.classList.add('loading'); }

function build() {
  dlg = mk('div', 'fp-back');
  var box = mk('div', 'fp-box');
  box.innerHTML =
    '<div class="fp-hd"><b class="fp-title">New worker</b><button class="fp-x" title="Cancel">×</button></div>' +
    '<div class="fp-pathrow"><button class="fp-up" title="Up one folder">↑</button><input class="fp-path" spellcheck="false"><button class="fp-go">Go</button></div>' +
    '<div class="fp-crumbs"></div>' +
    '<div class="fp-main"><div class="fp-side"></div><div class="fp-listwrap"><input class="fp-filter" placeholder="Filter folders…" spellcheck="false"><div class="fp-list"></div></div></div>' +
    '<div class="fp-ft"><span class="fp-sel"></span><label class="fp-agentl">Agent <select class="fp-agent"></select></label><button class="fp-cancel">Cancel</button><button class="fp-skip" title="The worker gets its own empty workspace. Connect folder nodes to it later.">No folder</button><button class="fp-ok">Give access &amp; start</button></div>';
  dlg.appendChild(box); document.body.appendChild(dlg);
  var q = function (s) { return box.querySelector(s); };
  q('.fp-x').onclick = q('.fp-cancel').onclick = close;
  dlg.addEventListener('mousedown', function (e) { if (e.target === dlg) close(); });
  q('.fp-up').onclick = function () { if (dlg.data && dlg.data.parent) list(dlg.data.parent); };
  q('.fp-go').onclick = function () { list(q('.fp-path').value); };
  q('.fp-ok').onclick = function () { if (dlg.data && !dlg.data.error) choose(dlg.data.path); };
  q('.fp-skip').onclick = function () { choose(''); };
  q('.fp-path').onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') { if (dlg.data && q('.fp-path').value === dlg.data.path) choose(dlg.data.path); else list(q('.fp-path').value); } if (e.key === 'Escape') close(); };
  q('.fp-filter').oninput = function () { filter = this.value.toLowerCase(); paint(); };
  q('.fp-filter').onkeydown = function (e) {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key === 'Enter') { var f = box.querySelector('.fp-item'); if (f && filter) f.click(); else if (dlg.data) choose(dlg.data.path); }
    if (e.key === 'Backspace' && !this.value && dlg.data && dlg.data.parent) list(dlg.data.parent);
  };
  return box;
}
function paint() {
  if (!dlg || !dlg.data) return; var d = dlg.data, box = dlg.firstChild, q = function (s) { return box.querySelector(s); };
  dlg.classList.remove('loading');
  var pi = q('.fp-path'); if (document.activeElement !== pi) pi.value = d.path;
  q('.fp-up').disabled = !d.parent;
  // breadcrumbs
  var cr = q('.fp-crumbs'); cr.textContent = ''; var s = sep(d.path), parts = d.path.split(/[\\/]/).filter(Boolean), acc = '';
  parts.forEach(function (p, i) {
    acc = i === 0 ? (/:$/.test(p) ? p + s : s + p) : join(acc, p);
    var b = mk('button', 'fp-crumb', p); var to = acc; b.onclick = function () { list(to); }; cr.appendChild(b);
    if (i < parts.length - 1) cr.appendChild(mk('span', 'fp-sep', '›'));
  });
  // sidebar
  var sd = q('.fp-side'); sd.textContent = '';
  function grp(title, items) { if (!items || !items.length) return; sd.appendChild(mk('div', 'fp-sh', title)); items.forEach(function (it) { var b = mk('button', 'fp-place' + (it.path === d.path ? ' on' : ''), it.name); b.title = it.path; b.onclick = function () { list(it.path); }; sd.appendChild(b); }); }
  grp('Places', d.places);
  var lst = last(); grp('Recent', [].concat(lst ? [lst] : [], d.recent || []).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).slice(0, 6).map(function (p) { return { name: p.split(/[\\/]/).filter(Boolean).pop() || p, path: p }; }));
  grp('Drives', (d.drives || []).map(function (x) { return { name: x, path: x }; }));
  // folders
  var l = q('.fp-list'); l.textContent = '';
  if (d.error) { l.appendChild(mk('div', 'fp-empty', d.error)); }
  else {
    var items = d.dirs.filter(function (x) { return !filter || x.name.toLowerCase().indexOf(filter) >= 0; });
    if (!filter) items = items.filter(function (x) { return !x.hidden || dlg.showHidden; });
    if (!items.length) l.appendChild(mk('div', 'fp-empty', filter ? 'No folders match' : 'No subfolders'));
    items.forEach(function (x) {
      var b = mk('div', 'fp-item' + (x.hidden ? ' hid' : ''));
      b.appendChild(mk('span', 'fp-ico', '📁')); b.appendChild(mk('span', 'fp-name', x.name)); if (x.git) b.appendChild(mk('span', 'fp-git', 'git'));
      var to = join(d.path, x.name);
      b.onclick = function () { filter = ''; q('.fp-filter').value = ''; list(to); };
      b.title = 'Open ' + to + ' (double-click to choose it)';
      b.ondblclick = function (e) { e.preventDefault(); choose(to); };
      l.appendChild(b);
    });
    var hidN = d.dirs.filter(function (x) { return x.hidden; }).length;
    if (hidN && !filter) { var t = mk('button', 'fp-hidtog', (dlg.showHidden ? 'Hide ' : 'Show ') + hidN + ' hidden'); t.onclick = function () { dlg.showHidden = !dlg.showHidden; paint(); }; l.appendChild(t); }
  }
  q('.fp-sel').innerHTML = ''; q('.fp-sel').appendChild(mk('span', null, d.error ? '' : d.path)); if (d.isGit) q('.fp-sel').appendChild(mk('span', 'fp-git', 'git repo'));
  q('.fp-ok').disabled = !!d.error;
}
// opts.folderOnly: just pick a folder (folder nodes); otherwise a new worker: pick its agent and, optionally, a folder it may use
function open(cb, opts) {
  opts = opts || {}; onPick = cb; filter = ''; isLocal = !!opts.local; if (!dlg) build(); var box = dlg.firstChild; box.querySelector('.fp-filter').value = '';
  box.querySelector('.fp-title').textContent = opts.folderOnly ? 'Choose a folder' : 'New worker: give it access to a folder?';
  box.querySelector('.fp-ok').textContent = opts.folderOnly ? 'Use this folder' : 'Give access & start';
  box.querySelector('.fp-skip').style.display = opts.folderOnly ? 'none' : '';
  dlg.style.display = 'flex'; dlg.data = null; fillAgents(); if (opts.folderOnly) box.querySelector('.fp-agentl').style.display = 'none'; list(opts.start || last()); setTimeout(function () { box.querySelector('.fp-filter').focus(); }, 30);
}
// agent choice for the new worker, from the machine scan (installed agents only)
function fillAgents() {
  var sel = dlg && dlg.querySelector('.fp-agent'); if (!sel) return; var st = window.AsterisState || {}, s = st.settings || {}, en = s.enabledAgents;
  var list = ((st.agents && st.agents.agents) || [{ id: 'claude', label: 'Claude Code', installed: true }]).filter(function (a) { return a.installed && (!en || en.indexOf(a.id) >= 0); });
  if (!list.length) list = [{ id: s.defaultAgent || 'claude', label: 'Default agent', installed: true }];
  var keep = sel.value || s.defaultAgent || list[0].id; sel.textContent = '';
  list.forEach(function (a) { var o = document.createElement('option'); o.value = a.id; o.textContent = a.label; sel.appendChild(o); });
  sel.value = list.some(function (a) { return a.id === keep; }) ? keep : list[0].id;
  sel.parentNode.style.display = list.length > 1 ? '' : 'none';
}
function close() { if (dlg) dlg.style.display = 'none'; onPick = null; }
function choose(p) { if (p) remember(p); var cb = onPick, ag = dlg && dlg.querySelector('.fp-agent'); var a = ag ? ag.value : ''; close(); if (cb) cb(p, a); }

window.AsterisFolder = {
  open: open,
  onList: function (d) { if (!cur || d.reqId !== cur.id || !dlg || dlg.style.display === 'none') return; dlg.data = d; paint(); }
};

// New workers start right away in their own private workspace (default agent); folders are given later with folder nodes.
(function hook() {
  var wv = window.chrome && window.chrome.webview; if (!wv || !wv.postMessage) { setTimeout(hook, 50); return; }
  realPost = wv.postMessage.bind(wv);
})();
})();
