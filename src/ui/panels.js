/* Asterris panels: Group frames, Activity feed and GitHub/CI cards on the canvas.
   Link an Activity or GitHub card by dragging from its edge onto a worker or a group (drag again to unlink, or click the line). */
(function () {
'use strict';
var KINDS = { group: 1, activity: 1, github: 1, diff: 1, folder: 1, notify: 1 };
var COLORS = ['#d97757', '#0d99ff', '#9747ff', '#14ae5c', '#ffa629', '#f24822', '#00b5ce'];
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function ago(t) { var s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? Math.round(s) + 's' : s < 3600 ? Math.round(s / 60) + 'm' : s < 86400 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + 'd'; }
function S() { return window.AsterisState || {}; }
function workerMap() { var o = {}; (S().workers || []).forEach(function (w) { o[w.id] = w; }); return o; }
function targetsOf(el) { // -> {workers:[...], groups:[...]}
  var W = workerMap(), G = S().groups || {}, els = S().elements || [], ws = {}, gs = [];
  ((el.config && el.config.targets) || []).forEach(function (t) {
    if (W[t]) ws[t] = W[t];
    else if (G[t]) { var g = els.filter(function (e) { return e.id === t; })[0]; gs.push({ id: t, title: (g && g.title) || 'Group', members: G[t] }); G[t].forEach(function (id) { if (W[id]) ws[id] = W[id]; }); }
  });
  return { workers: Object.keys(ws).map(function (k) { return ws[k]; }), groups: gs };
}
function foldersOf(el) { // GitHub / Diff cards: the folder nodes they connect to, each with the workers that folder is given to
  var els = S().elements || [], W = workerMap(), G = S().groups || {};
  return ((el.config && el.config.targets) || []).map(function (t) { return els.filter(function (e) { return e.id === t && e.kind === 'folder'; })[0]; }).filter(Boolean).map(function (f) {
    var ws = {}; ((f.config && f.config.targets) || []).forEach(function (t) { if (W[t]) ws[t] = W[t]; else if (G[t]) G[t].forEach(function (id) { if (W[id]) ws[id] = W[id]; }); });
    return { id: f.id, name: f.title || 'Folder', workers: Object.keys(ws).map(function (k) { return ws[k]; }) };
  });
}
function plain(t) { return String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim(); }
function lastSay(w) { var c = w.chat || []; for (var i = c.length - 1; i >= 0; i--) if (c[i].role === 'assistant') { var p = plain(c[i].text), m = /^(.{15,200}?[.!?])(\s|$)/.exec(p); return m ? m[1] : p.slice(0, 160); } return ''; }
function stateLbl(s) { s = String(s || '').toLowerCase(); return s === 'needsinput' ? 'needs you' : s; }
function empty(body, txt) { body.textContent = ''; body.appendChild(mk('div', 'pn-empty', txt)); }

/* ---------- Group ---------- */
function paintGroup(c, el) {
  var mem = (S().groups || {})[el.id] || [], W = workerMap();
  var col = !!(el.config && el.config.collapsed);
  var sig = 'g|' + col + '|' + mem.join(',') + '|' + mem.map(function (id) { return W[id] ? W[id].state + W[id].name : ''; }).join(',');
  if (c.pnSig === sig) return; c.pnSig = sig; c.body.textContent = '';
  if (col) { // compact chip: one dot per agent, pulsing while it works
    var chip = mk('div', 'pn-gchip'), dots = mk('div', 'pn-gdots');
    mem.forEach(function (id) { var w = W[id]; if (!w) return; var d = mk('i', 'pn-gdot s-' + String(w.state).toLowerCase()); d.style.background = COLORS[(w.color || 0) % 7]; d.title = w.name + ' · ' + stateLbl(w.state); dots.appendChild(d); });
    var busy = mem.filter(function (id) { return W[id] && W[id].state === 'Busy'; }).length, need = mem.filter(function (id) { return W[id] && W[id].state === 'NeedsInput'; }).length;
    chip.append(dots, mk('span', 'pn-gsum', mem.length + ' agent' + (mem.length === 1 ? '' : 's') + (busy ? ' · ' + busy + ' working' : '') + (need ? ' · ' + need + ' need you' : '')));
    c.body.appendChild(chip); return;
  }
  var tag = mk('div', 'pn-gtag');
  tag.textContent = mem.length ? mem.length + ' agent' + (mem.length > 1 ? 's' : '') + ' · ' + mem.map(function (id) { return W[id] ? W[id].name : ''; }).join(', ') : 'Drag workers into this frame to group them';
  c.body.appendChild(tag);
}

/* ---------- Folder: gives the workers/groups it is connected to access to one folder ---------- */
var CONFINE = { sandbox: ['OS sandbox', 'The operating system blocks this agent from writing outside its folders. It asks before anything else.'],
  rules: ['asks outside', 'The agent\'s own permission rules keep it to its folders: it asks you before touching anything else.'],
  none: ['not enforced', 'Asterris tells this agent which folders to use, but this agent CLI has no way for Asterris to enforce it.'] };
function paintFolder(c, el) {
  var cfg = el.config || {}, W = workerMap(), G = S().groups || {}, els = S().elements || [], modes = cfg.modes || {}, tg = cfg.targets || [];
  var sig = 'f|' + (cfg.path || '') + '|' + JSON.stringify(modes) + '|' + tg.map(function (t) { var w = W[t]; return t + (w ? w.name + w.confine : (G[t] || []).length); }).join(',');
  if (c.pnSig === sig) return; c.pnSig = sig; c.body.textContent = '';
  var wrap = mk('div', 'pn-fold'), top = mk('div', 'pn-fpath');
  top.appendChild(mk('span', 'pn-fp', cfg.path || 'No folder chosen'));
  var pick = mk('button', 'pn-fbtn', cfg.path ? 'Change…' : 'Choose folder…');
  pick.onmousedown = function (e) { e.stopPropagation(); };
  pick.onclick = function () { if (window.AsterisFolder) AsterisFolder.open(function (p) { if (p) post_({ type: 'folderPath', id: el.id, path: p }); }, { folderOnly: true, start: cfg.path }); };
  top.appendChild(pick); wrap.appendChild(top);
  if (!tg.length) { wrap.appendChild(mk('div', 'pn-empty sm', 'Drag from this card’s edge onto a worker or group to give it access to this folder. Workers can’t reach folders that aren’t connected to them.')); c.body.appendChild(wrap); return; }
  var list = mk('div', 'pn-flist');
  tg.forEach(function (t) {
    var w = W[t], g = !w && els.filter(function (e) { return e.id === t && e.kind === 'group'; })[0]; if (!w && !g) return;
    var r = mk('div', 'pn-frow'), nm = mk('span', 'pn-fname', w ? w.name : '⬚ ' + (g.title || 'Group') + ' (' + (G[t] || []).length + ')');
    var sel = mk('select', 'pn-fmode'); [['rw', 'Read & write'], ['r', 'Read only']].forEach(function (o) { var op = mk('option', null, o[1]); op.value = o[0]; sel.appendChild(op); });
    sel.value = modes[t] === 'r' ? 'r' : 'rw'; sel.onmousedown = function (e) { e.stopPropagation(); };
    sel.onchange = function () { post_({ type: 'folderMode', id: el.id, target: t, mode: sel.value }); };
    r.append(nm, sel);
    if (w) { var cf = CONFINE[w.confine] || CONFINE.none, b = mk('span', 'pn-fconf c-' + (w.confine || 'none'), cf[0]); b.title = cf[1]; r.appendChild(b); }
    var x = mk('button', 'pn-fx', '×'); x.title = 'Remove access'; x.onmousedown = function (e) { e.stopPropagation(); };
    x.onclick = function () { post_({ type: 'targetToggle', id: el.id, target: t, add: false }); };
    r.appendChild(x); list.appendChild(r);
  });
  wrap.appendChild(list); if (window.AsterisFolderStats) AsterisFolderStats(wrap, el); c.body.appendChild(wrap); // access telemetry (ui/telemetry.js keeps it current)
}

/* ---------- Activity ---------- */
var ICO = { task: '→', done: '✓', needs: '!', busy: '●', exit: '■', msg: '✉', 'msg-fail': '✕', 'msg-blocked': '⛔' };
function paintActivity(c, el) {
  var T = targetsOf(el), ids = {}; T.workers.forEach(function (w) { ids[w.id] = 1; });
  var evs = (S().events || []).filter(function (e) { return ids[e.wid] || (e.toIds || []).some(function (x) { return ids[x]; }); });
  var pending = evs.filter(function (e) { return e.type === 'needs' && !e.resolved; });
  if (c.pnFilter === 'needs') evs = pending;
  else if (c.pnFilter) evs = evs.filter(function (e) { return c.pnFilter === 'msg' ? /^msg/.test(e.type) : !/^msg/.test(e.type); });
  var sig = 'a|' + T.workers.map(function (w) { return w.id + w.state + w.name + lastSay(w); }).join(',') + '|' + (evs.length ? evs[evs.length - 1].t + ':' + evs.length : 0) + '|' + pending.length + '|' + (c.pnFilter || '') + '|' + Math.floor(Date.now() / 30000);
  if (c.pnSig === sig) return; c.pnSig = sig;
  var body = c.body, keep = body.querySelector('.pn-feed'), st = keep ? keep.scrollTop : 0;
  body.textContent = '';
  if (!T.workers.length) { empty(body, 'Drag from this card’s edge onto a group or worker to watch what it’s doing and who it’s talking to.'); return; }
  var wrap = mk('div', 'pn-wrap');
  var scope = mk('div', 'pn-scope'); T.groups.forEach(function (g) { scope.appendChild(mk('span', 'pn-chip', '⬚ ' + g.title)); });
  T.workers.filter(function (w) { return !T.groups.some(function (g) { return g.members.indexOf(w.id) >= 0; }); }).forEach(function (w) { scope.appendChild(mk('span', 'pn-chip', w.name)); });
  wrap.appendChild(scope);
  var now = mk('div', 'pn-now');
  T.workers.forEach(function (w) {
    var r = mk('div', 'pn-agent'), d = mk('i', 'pn-dot'); d.style.background = COLORS[(w.color || 0) % 7];
    var top = mk('div', 'pn-arow'); top.append(d, mk('b', null, w.name), mk('span', 'pn-st s-' + String(w.state).toLowerCase(), stateLbl(w.state)));
    r.appendChild(top); var say = lastSay(w); if (say) r.appendChild(mk('div', 'pn-say', say)); now.appendChild(r);
  });
  wrap.appendChild(now);
  var tabs = mk('div', 'pn-tabs');
  [['', 'All'], ['needs', 'Needs you'], ['act', 'Work'], ['msg', 'Messages']].forEach(function (p) {
    var b = mk('button', ((c.pnFilter || '') === p[0] ? 'on' : '') + (p[0] === 'needs' && pending.length ? ' alert' : ''), p[1] + (p[0] === 'needs' && pending.length ? ' · ' + pending.length : '')); b.onmousedown = function (e) { e.stopPropagation(); };
    b.onclick = function () { c.pnFilter = p[0]; c.pnSig = ''; paintActivity(c, el); }; tabs.appendChild(b);
  });
  wrap.appendChild(tabs);
  var feed = mk('div', 'pn-feed');
  if (!evs.length) feed.appendChild(mk('div', 'pn-empty sm', c.pnFilter === 'needs' ? 'Nothing is waiting on you.' : 'Nothing yet. Tasks, finished turns and messages between these agents show up here.'));
  evs.slice(-120).reverse().forEach(function (e) {
    var row = mk('div', 'pn-ev t-' + e.type + (e.type === 'needs' && e.resolved ? ' resolved' : '')), ic = mk('span', 'pn-ic', ICO[e.type] || '·'), tx = mk('div', 'pn-tx');
    var who = mk('b', null, e.who);
    if (e.type === 'msg') { tx.append(who, document.createTextNode(' → '), mk('b', null, (e.to || []).join(', ')), mk('div', 'pn-body', e.text)); }
    else tx.append(who, mk('span', 'pn-verb', { task: ' got a task', done: ' finished', needs: e.resolved ? ' was waiting · answered' : ' needs you', busy: ' started', exit: ' exited', 'msg-fail': ' message failed', 'msg-blocked': ' message blocked' }[e.type] || ''), e.type === 'busy' || e.type === 'exit' ? '' : mk('div', 'pn-body', e.text));
    row.append(ic, tx, mk('span', 'pn-t', ago(e.t))); row.title = new Date(e.t).toLocaleString(); feed.appendChild(row);
  });
  wrap.appendChild(feed); body.appendChild(wrap); feed.scrollTop = st;
  feed.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
}

/* ---------- GitHub ---------- */
function ciIcon(r) { if (r.status !== 'completed') return ['◌', 'run']; return r.conclusion === 'success' ? ['✓', 'ok'] : r.conclusion === 'failure' ? ['✕', 'bad'] : r.conclusion === 'cancelled' ? ['⊘', 'dim'] : ['•', 'dim']; }
function link(href, txt, cls) { var a = mk('a', cls, txt); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.onmousedown = function (e) { e.stopPropagation(); }; return a; }
function paintGithub(c, el) {
  var F = foldersOf(el), G = S().git || {}, bf = G.byFolder || {}, repos = G.repos || {}, roots = {}, order = [], T = { workers: F };
  F.forEach(function (f) { var r = bf[f.id]; if (!r) return; if (!roots[r]) { roots[r] = []; order.push(r); } f.workers.forEach(function (w) { if (roots[r].indexOf(w) < 0) roots[r].push(w); }); });
  var noRepo = F.filter(function (f) { return !bf[f.id]; });
  var sig = 'gh|' + order.map(function (r) { var i = repos[r] || {}; return r + (i.at || 0) + roots[r].map(function (w) { return w.name; }).join(); }).join(';') + '|' + noRepo.map(function (w) { return w.id; }).join() + '|' + Math.floor(Date.now() / 30000) + '|' + !!(S().settings || {}).githubToken;
  if (c.pnSig === sig) return; c.pnSig = sig;
  var body = c.body, keep = body.querySelector('.pn-feed'), st = keep ? keep.scrollTop : 0; body.textContent = '';
  if (!T.workers.length) { empty(body, 'Drag from this card’s edge onto a folder node. The repo that folder is in shows up here: branch, changes, commits, CI runs and PRs.'); return; }
  var wrap = mk('div', 'pn-wrap'), bar = mk('div', 'pn-ghbar');
  var rf = mk('button', 'pn-btn', '↻ Refresh'); rf.onmousedown = function (e) { e.stopPropagation(); }; rf.onclick = function () { post_({ type: 'gitRefresh', id: el.id }); rf.textContent = 'Refreshing…'; };
  bar.append(mk('span', 'pn-dim', order.length + ' repo' + (order.length === 1 ? '' : 's') + ' · ' + T.workers.length + ' folder' + (T.workers.length === 1 ? '' : 's')), rf);
  wrap.appendChild(bar);
  var feed = mk('div', 'pn-feed');
  if (!order.length && !noRepo.length) feed.appendChild(mk('div', 'pn-empty sm', 'Looking for git repos…'));
  var needTok = false;
  order.forEach(function (root) {
    var i = repos[root], sec = mk('div', 'pn-repo');
    var hd = mk('div', 'pn-rhd'); hd.appendChild(mk('b', null, i && i.slug ? i.slug : (i ? i.name : root.split(/[\\/]/).pop())));
    if (i) hd.appendChild(mk('span', 'pn-br', '⎇ ' + i.branch + (i.ahead ? ' ↑' + i.ahead : '') + (i.behind ? ' ↓' + i.behind : '')));
    sec.appendChild(hd);
    var who = mk('div', 'pn-who'); roots[root].forEach(function (w) { var d = mk('i', 'pn-dot'); d.style.background = COLORS[(w.color || 0) % 7]; var s = mk('span', 'pn-chip'); s.append(d, document.createTextNode(w.name)); who.appendChild(s); }); sec.appendChild(who);
    if (!i) { sec.appendChild(mk('div', 'pn-empty sm', 'Reading repo…')); feed.appendChild(sec); return; }
    // CI
    var ci = mk('div', 'pn-sec'); ci.appendChild(mk('div', 'pn-h', 'CI / CD'));
    if (i.ci && i.ci.length) i.ci.slice(0, 6).forEach(function (r) { var k = ciIcon(r), row = mk('div', 'pn-row'); row.append(mk('span', 'pn-ci ' + k[1], k[0]), link(r.url, r.name + ' · ' + (r.title || ''), 'pn-lnk'), mk('span', 'pn-t', (r.branch || '') + ' ' + ago(Date.parse(r.at)))); ci.appendChild(row); });
    else ci.appendChild(mk('div', 'pn-dim sm', i.apiNote || (i.slug ? 'No workflow runs.' : 'No GitHub remote.')));
    if (/token|private|rate/i.test(i.apiNote || '')) needTok = true;
    sec.appendChild(ci);
    // PRs
    if (i.prs && i.prs.length) { var pr = mk('div', 'pn-sec'); pr.appendChild(mk('div', 'pn-h', 'Pull requests')); i.prs.forEach(function (p) { var row = mk('div', 'pn-row'); row.append(mk('span', 'pn-ci run', '#' + p.n), link(p.url, p.title + (p.draft ? ' (draft)' : ''), 'pn-lnk'), mk('span', 'pn-t', p.branch || '')); pr.appendChild(row); }); sec.appendChild(pr); }
    // changes
    var ch = mk('div', 'pn-sec'); ch.appendChild(mk('div', 'pn-h', 'Changes' + (i.changeCount ? ' · ' + i.changeCount : '')));
    if (i.changeCount) i.changes.slice(0, 10).forEach(function (f) { var row = mk('div', 'pn-row'); row.append(mk('span', 'pn-fs s' + f.s.replace(/[^A-Z?]/g, '').slice(0, 1), f.s), mk('span', 'pn-file', f.f)); ch.appendChild(row); });
    else ch.appendChild(mk('div', 'pn-dim sm', 'Working tree clean.'));
    if (i.changeCount > 10) ch.appendChild(mk('div', 'pn-dim sm', '+' + (i.changeCount - 10) + ' more'));
    sec.appendChild(ch);
    // commits
    var cm = mk('div', 'pn-sec'); cm.appendChild(mk('div', 'pn-h', 'Recent commits'));
    (i.commits || []).slice(0, 5).forEach(function (k) { var row = mk('div', 'pn-row'); row.append(mk('span', 'pn-sha', k.h), mk('span', 'pn-file', k.s), mk('span', 'pn-t', k.t.replace(/ ago$/, ''))); cm.appendChild(row); });
    sec.appendChild(cm);
    feed.appendChild(sec);
  });
  if (noRepo.length) feed.appendChild(mk('div', 'pn-dim sm pn-norepo', 'Not a git repo: ' + noRepo.map(function (w) { return w.name; }).join(', ')));
  if (needTok || (S().settings || {}).githubToken) {
    var tk = mk('div', 'pn-tok'), inp = mk('input'); inp.type = 'password'; inp.placeholder = (S().settings || {}).githubToken ? 'Token saved · paste to replace' : 'GitHub token (for private repos & CI)';
    inp.onmousedown = function (e) { e.stopPropagation(); }; inp.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') save(); };
    var sv = mk('button', 'pn-btn', 'Save'); sv.onmousedown = inp.onmousedown;
    function save() { var v = inp.value.trim(); if (!v) return; post_({ type: 'settings', value: { githubToken: v } }); setTimeout(function () { post_({ type: 'gitRefresh', id: el.id }); }, 300); inp.value = ''; }
    sv.onclick = save; tk.append(inp, sv); feed.appendChild(tk);
  }
  wrap.appendChild(feed); body.appendChild(wrap); feed.scrollTop = st;
  feed.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
}

/* ---------- Diff: how the code changed over time ---------- */
var diffReq = 0, diffPending = {};
function diffAsk(c, el, msg, key) {
  if (c.dcache[key] || c.dwait[key]) return; c.dwait[key] = 1; var id = ++diffReq; diffPending[id] = { c: c, el: el, key: key };
  msg.type = 'diffGet'; msg.reqId = id; post_(msg);
}
function workerColor(name) { var w = (S().workers || []).filter(function (x) { return x.name === name; })[0]; return w ? COLORS[(w.color || 0) % 7] : 'var(--dim)'; }
function patchView(patch) {
  var box = mk('div', 'pn-patch');
  String(patch || '').split('\n').forEach(function (l) {
    if (/^(diff --git|index |--- |\+\+\+ |similarity|rename |new file|deleted file)/.test(l)) return;
    var cls = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l.slice(0, 2) === '@@' ? 'hunk' : 'ctx';
    box.appendChild(mk('div', 'pn-pl ' + cls, l || ' '));
  });
  if (!box.children.length) box.appendChild(mk('div', 'pn-dim sm', 'No text changes (binary or identical).'));
  return box;
}
function paintDiff(c, el) {
  c.dcache = c.dcache || {}; c.dwait = c.dwait || {};
  var F = foldersOf(el), T = { workers: F }, D = S().diffs || {}, bf = (S().git || {}).byFolder || {}, roots = [];
  F.forEach(function (f) { var r = bf[f.id]; if (r && D[r] && roots.indexOf(r) < 0) roots.push(r); });
  if (!c.droot || roots.indexOf(c.droot) < 0) c.droot = roots[0] || '';
  var tl = c.droot ? D[c.droot].points : [], latest = tl[tl.length - 1];
  if (!c.dsel) c.dsel = 'now';
  var selPt = c.dsel === 'now' ? null : tl.filter(function (p) { return p.id === c.dsel; })[0];
  if (c.dsel !== 'now' && !selPt) { c.dsel = 'now'; selPt = null; }
  var base = c.dbase ? tl.filter(function (p) { return p.id === c.dbase; })[0] : null; if (c.dbase && !base) c.dbase = null;
  var from = base ? base.tree : selPt ? selPt.from : (latest ? latest.tree : '4b825dc642cb6eb9a060e54bf8d69288fbee4904'), to = selPt ? selPt.tree : 'now';
  var nowTick = to === 'now' ? Math.floor(Date.now() / 5000) : 0; // "now" is re-read every few seconds
  var key = c.droot + '|' + from + '|' + to + '|' + nowTick, fkey = c.dfile ? key + '|' + c.dfile : '';
  if (c.droot) { diffAsk(c, el, { root: c.droot, from: from, to: to }, key); if (fkey) diffAsk(c, el, { root: c.droot, from: from, to: to, file: c.dfile }, fkey); }
  var data = c.dcache[key] || c.dlast, fdata = fkey ? (c.dcache[fkey] || (c.dlastF && c.dlastF.file === c.dfile ? c.dlastF : null)) : null;
  if (c.dcache[key]) c.dlast = c.dcache[key]; if (fkey && c.dcache[fkey]) c.dlastF = c.dcache[fkey];
  var sig = 'd|' + roots.join() + '|' + c.droot + '|' + tl.length + ':' + (latest ? latest.id + latest.label : '') + '|' + c.dsel + '|' + (c.dbase || '') + '|' + (c.dfile || '') + '|' + JSON.stringify(data && data.files) + '|' + (fdata ? fdata.patch.length : -1) + '|' + Math.floor(Date.now() / 30000);
  if (c.pnSig === sig) return; c.pnSig = sig;
  var body = c.body, oldList = body.querySelector('.pn-dtl'), oldPatch = body.querySelector('.pn-dright'), st1 = oldList ? oldList.scrollTop : 0, st2 = oldPatch ? oldPatch.scrollTop : 0;
  body.textContent = '';
  if (!T.workers.length) { empty(body, 'Drag from this card’s edge onto a folder node. Each time a worker using that folder finishes a turn, the code is snapshotted here so you can see what changed, when, and by whom.'); return; }
  if (!roots.length) { empty(body, 'Looking for a git repo… (the connected folder needs to be inside a git repository)'); return; }
  var wrap = mk('div', 'pn-dwrap'), bar = mk('div', 'pn-ghbar');
  if (roots.length > 1) roots.forEach(function (r) { var b = mk('button', 'pn-rtab' + (r === c.droot ? ' on' : ''), D[r].name); b.onmousedown = function (e) { e.stopPropagation(); }; b.onclick = function () { c.droot = r; c.dsel = 'now'; c.dbase = null; c.dfile = null; c.pnSig = ''; paintDiff(c, el); }; bar.appendChild(b); });
  else bar.appendChild(mk('b', 'pn-dname', D[c.droot].name));
  var snap = mk('button', 'pn-btn', '◉ Snapshot now'); snap.title = 'Add a point to the timeline with the code as it is right now';
  snap.onmousedown = function (e) { e.stopPropagation(); }; snap.onclick = function () { post_({ type: 'diffSnapshot', id: el.id }); };
  bar.appendChild(snap); wrap.appendChild(bar);
  var cols = mk('div', 'pn-dcols'), left = mk('div', 'pn-dtl'), right = mk('div', 'pn-dright');
  // timeline (newest first)
  function item(p, isNow) {
    var id = isNow ? 'now' : p.id, row = mk('div', 'pn-dpt' + (c.dsel === id ? ' on' : '') + (c.dbase === id ? ' base' : ''));
    var dot = mk('i', 'pn-ddot' + (isNow ? ' now' : p.kind === 'commit' ? ' commit' : '')); if (!isNow && p.kind !== 'commit') dot.style.background = workerColor(p.who);
    var tx = mk('div', 'pn-dtx');
    if (isNow) tx.append(mk('b', null, 'Now'), mk('div', 'pn-dsub', 'uncommitted, live'));
    else {
      tx.appendChild(mk('div', 'pn-dlbl', p.label || (p.kind === 'commit' ? 'Commit' : 'Snapshot')));
      tx.appendChild(mk('div', 'pn-dsub', (p.kind === 'commit' ? '⎇ ' + (p.sha || '').slice(0, 7) + ' · ' : '') + (p.who || '') + (p.agentNote && p.agentNote !== p.label ? ' · ' + p.agentNote : '')));
    }
    row.append(dot, tx, mk('span', 'pn-t', isNow ? '' : ago(p.t)));
    row.title = isNow ? 'Changes since the last point' : 'Click: what changed in this step.  Shift+click: compare from here.';
    row.onmousedown = function (e) { e.stopPropagation(); };
    row.onclick = function (e) {
      if (e.shiftKey && !isNow) { c.dbase = c.dbase === id ? null : id; }
      else { c.dsel = id; if (c.dbase && !e.shiftKey) c.dbase = null; }
      c.dfile = null; c.pnSig = ''; paintDiff(c, el);
    };
    left.appendChild(row);
  }
  item(null, true); tl.slice().reverse().forEach(function (p) { item(p, false); });
  // summary + files
  var head = mk('div', 'pn-dhead');
  var fromLbl = base ? (base.label || 'point') : selPt ? 'previous point' : 'last point', toLbl = selPt ? (selPt.label || 'this point') : 'now';
  head.appendChild(mk('div', 'pn-drange', (base ? 'Comparing “' + fromLbl + '” → “' + toLbl + '”' : selPt ? 'What changed in “' + toLbl + '”' : 'Changes since the last point')));
  if (base) { var clr = mk('button', 'pn-btn', 'Clear compare'); clr.onmousedown = function (e) { e.stopPropagation(); }; clr.onclick = function () { c.dbase = null; c.pnSig = ''; paintDiff(c, el); }; head.appendChild(clr); }
  right.appendChild(head);
  if (!data) right.appendChild(mk('div', 'pn-empty sm', 'Reading changes…'));
  else if (data.error) right.appendChild(mk('div', 'pn-empty sm', data.error));
  else if (!data.files.length) right.appendChild(mk('div', 'pn-empty sm', 'No changes.'));
  else {
    var ta = 0, td = 0; data.files.forEach(function (f) { ta += f.add || 0; td += f.del || 0; });
    right.appendChild(mk('div', 'pn-dtot', data.files.length + ' file' + (data.files.length === 1 ? '' : 's') + ' · +' + ta + ' −' + td));
    data.files.forEach(function (f) {
      var row = mk('div', 'pn-dfile' + (c.dfile === f.path ? ' on' : ''));
      var bar2 = mk('span', 'pn-dbar'), tot = (f.add || 0) + (f.del || 0) || 1;
      var g = mk('i', 'a'), r2 = mk('i', 'd'); g.style.width = Math.round(40 * (f.add || 0) / Math.max(tot, 1)) + 'px'; r2.style.width = Math.round(40 * (f.del || 0) / Math.max(tot, 1)) + 'px'; bar2.append(g, r2);
      row.append(mk('span', 'pn-fs s' + f.status, f.status), mk('span', 'pn-file', f.path), mk('span', 'pn-dnum', f.binary ? 'bin' : '+' + f.add + ' −' + f.del), bar2);
      row.onmousedown = function (e) { e.stopPropagation(); };
      row.onclick = function () { c.dfile = c.dfile === f.path ? null : f.path; c.pnSig = ''; paintDiff(c, el); };
      right.appendChild(row);
      if (c.dfile === f.path) right.appendChild(fdata ? patchView(fdata.patch) : mk('div', 'pn-empty sm', 'Loading diff…'));
    });
  }
  cols.append(left, right); wrap.appendChild(cols); body.appendChild(wrap);
  left.scrollTop = st1; right.scrollTop = st2;
  [left, right].forEach(function (x) { x.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true }); });
}

window.AsterisPanels = {
  onDiff: function (d) {
    var p = diffPending[d.reqId]; if (!p) return; delete diffPending[d.reqId];
    p.c.dcache[p.key] = d; delete p.c.dwait[p.key]; p.c.pnSig = ''; try { paintDiff(p.c, p.el); } catch (e) { }
  },
  has: function (k) { return !!KINDS[k]; },
  paint: function (c, el) {
    try { if (el.kind === 'notify') AsterisNotify.paint(c, el); else if (el.kind === 'group') paintGroup(c, el); else if (el.kind === 'folder') { paintFolder(c, el); if (window.AsterisExplorer) AsterisExplorer.attach(c, el); } else if (el.kind === 'activity') paintActivity(c, el); else if (el.kind === 'diff') paintDiff(c, el); else paintGithub(c, el); }
    catch (e) { if (window.console) console.error('panels', e); }
  }
};

// rail buttons (the left tool rail), styled like the built-in tools
var RAIL_ICO = {
  group: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 2"/><rect x="7" y="8" width="5" height="4"/><rect x="12" y="13" width="5" height="4"/>',
  notify: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  diff: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 6.5v7M8.5 10h7M8.5 17h7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13h6"/>',
  github: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-11 7"/>'
};
function ensureRail() {
  var rail = document.getElementById('rail'), first = rail && rail.querySelector('.rg');
  if (!first || !window.AsterisAdd || first.querySelector('.pn-rb')) return;
  [['notify', 'Notifications: connect workers to let them notify you on desktop and phone'], ['folder', 'Folder: connect it to workers to give them access to a folder or repo'], ['group', 'Group: a frame that groups the workers inside it'], ['activity', 'Activity: what linked agents are doing and saying to each other'], ['github', 'GitHub: branch, changes, commits, CI runs and PRs for a connected folder node'], ['diff', 'Code changes: how the code in a connected folder node changed, turn by turn']].forEach(function (p) {
    var b = mk('div', 'rb tool pn-rb'); b.dataset.tip = p[1]; b.dataset.k = p[0];
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + RAIL_ICO[p[0]] + '</svg>';
    b.onclick = function () { var t = document.querySelector('.tab[data-t=canvas]'); if (t) t.click(); setTimeout(function () { AsterisAdd(p[0]); }, 40); };
    first.appendChild(b);
  });
}
setInterval(ensureRail, 1000); ensureRail();
})();
