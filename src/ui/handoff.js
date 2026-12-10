/* Asterris canvas handoff (see core/handoff.js): which computer runs each canvas.
   - Two small icons on each canvas tab: is it synced to the cloud, and does it run on this PC (its "origin").
   - Right-click a canvas tab: "Hand off to another computer" / "Make this PC the origin".
   - The takeover window: who runs the canvas now, every folder node and whether it is here / will be cloned / needs access /
     needs a folder, what happens to each worker's conversation, then "Take over". */
(function () {
'use strict';
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function post(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function ago(iso) {
  if (!iso) return ''; var s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(iso).toLocaleString();
}
var S = null, dlg = null, cur = null, poll = 0;

/* ---------- the two icons on a canvas tab ---------- */
function svg(p) { return '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>'; }
var CLOUD = svg('<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5a4.25 4.25 0 0 1 .5 8.5z"/>'),
    CLOUD_OFF = svg('<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5a4.25 4.25 0 0 1 .5 8.5z"/><path d="M4 4l16 16"/>'),
    PC = svg('<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>'),
    ELSEWHERE = svg('<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/><path d="M8.5 10h6M12.5 7.5l2.5 2.5-2.5 2.5"/>');
// what the two icons say about one canvas (b = a board from the state, d = the whole state)
function info(b, d) {
  var h = d && d.handoff, bi = h && h.boards && h.boards[b.id]; if (!h || !bi) return null;
  var cloud = !!h.active, o = { cls: '', icon: PC, tip: '' };
  if (bi.releasing) { o.cls = 'busy'; o.tip = bi.saving ? 'Handing off: saving notes and conversations…' : 'Handing off: waiting for workers to finish their turn…'; }
  else if (bi.mine) o.tip = 'Origin: this PC. The workers run here.';
  else if (bi.pending) { o.cls = 'busy'; o.icon = ELSEWHERE; o.tip = 'Checking which computer runs this canvas…'; }
  else if (bi.released) { o.icon = ELSEWHERE; o.cls = 'off'; o.tip = 'Handed off from ' + (bi.host || 'another computer') + ', so its workers aren’t running anywhere. Right-click the tab to make this PC the origin.'; }
  else {
    o.icon = ELSEWHERE; o.cls = bi.online || !h.active ? '' : 'off';
    o.tip = 'Origin: ' + (bi.host || 'another computer') + (!h.active ? '' : bi.online ? ' (online)' : bi.since ? ' (offline, last seen ' + ago(bi.since) + ')' : ' (offline)') + '. Its workers run there. Right-click the tab to make this PC the origin.';
  }
  return { cloud: cloud, cloudTip: cloud ? 'Synced to your account' : 'Not synced to the cloud (canvas sync needs Standard and a signed-in account)', o: o };
}
function sig(b, d) { var i = info(b, d); return i ? [i.cloud, i.o.cls, i.o.icon === PC, i.o.tip].join('~') : ''; }
function badges(b, d) {
  var i = info(b, d); if (!i) return null;
  var w = mk('span', 'bic'), c = mk('span', 'bi-cloud' + (i.cloud ? '' : ' off')), o = mk('span', 'bi-origin ' + i.o.cls);
  c.innerHTML = i.cloud ? CLOUD : CLOUD_OFF; c.title = i.cloudTip; o.innerHTML = i.o.icon; o.title = i.o.tip; w.append(c, o); return w;
}
function render(d) { S = d; strip(d); } // the tabs paint the icons (index.html renderBoards)
// the open canvas runs on another computer and there's no live view: say why, once it has had a moment to connect
var bar = null, downKey = '', downAt = 0, later = 0;
function strip(d) {
  var r = d && d.remoteStatus, down = !!r && !r.live, key = down ? r.board : '';
  if (key !== downKey) { downKey = key; downAt = Date.now(); clearTimeout(later); if (down) later = setTimeout(function () { strip(S); }, 3100); }
  if (!down || Date.now() - downAt < 3000) { if (bar) { bar.remove(); bar = null; } return; }
  var host = document.getElementById('m-canvas'); if (!host) return;
  var t = 'Not connected to ' + r.host + '. ' + r.note;
  if (!bar) { bar = mk('div', 'ho-strip'); host.appendChild(bar); }
  if (bar.textContent !== t) bar.textContent = t;
}
// extra items for the canvas tab's right-click menu (index.html boardMenu)
function menu(item, b, d) {
  var h = d.handoff, bi = h && h.boards && h.boards[b.id]; if (!bi) return;
  if (bi.mine && h.active && !bi.releasing) item('Hand off to another computer', function () {
    if (confirm('Hand off “' + b.name + '”?\n\nIts workers finish their current turn, their notes and conversations are saved to your account, and they stop on this computer. Another computer can then take the canvas over.')) post({ type: 'handoffRelease', board: b.id });
  });
  if (!bi.mine) item('Make this PC the origin', function () { open(b.id); });
}

/* ---------- the takeover window ---------- */
function open(board) {
  close(); cur = { board: board, choices: {}, plan: null, busy: false };
  dlg = mk('div', 'ho-back'); var box = mk('div', 'ho-box'); dlg.appendChild(box); document.body.appendChild(dlg);
  dlg.addEventListener('mousedown', function (e) { if (e.target === dlg && !cur.busy) close(); });
  box.appendChild(mk('div', 'ho-load', 'Checking this canvas…'));
  ask();
}
function ask() { if (cur) post({ type: 'handoffPlan', board: cur.board, choices: cur.choices }); }
function close() { clearInterval(poll); poll = 0; if (dlg) dlg.remove(); dlg = null; cur = null; }
var ICON = { here: '✓', found: '✓', clone: '⬇', access: '🔑', error: '⚠', map: '📁', skip: '–' };
var WORD = { here: 'On this computer', found: 'Found a copy on this computer', clone: 'Will be cloned', access: 'Needs access', error: 'Can’t reach it', map: 'Needs a folder', skip: 'Skipped' };
function paint() {
  if (!dlg || !cur || !cur.plan) return; var p = cur.plan, box = dlg.firstChild, host = p.host; box.textContent = '';
  var hd = mk('div', 'ho-hd'); hd.appendChild(mk('b', null, 'Take over “' + p.boardName + '”')); var x = mk('button', 'ho-x', '×'); x.onclick = function () { if (!cur.busy) close(); }; hd.appendChild(x); box.appendChild(hd);
  // who runs it now
  var hs = mk('div', 'ho-sec'), blocked = false;
  if (!p.cloud) hs.appendChild(mk('p', 'ho-p', 'You aren’t signed in with canvas sync, so conversations and handoff notes can’t be brought over. The workers start on this computer with their folders.'));
  else if (host.mine) hs.appendChild(mk('p', 'ho-p', 'This computer already runs this canvas.'));
  else if (host.online && !host.released) {
    blocked = true;
    hs.appendChild(mk('p', 'ho-p', (host.name || 'Another computer') + ' is running this canvas right now. It has to hand it off first, so its workers aren’t running in two places.'));
    if (host.requested) hs.appendChild(mk('p', 'ho-p ho-wait', 'Waiting for ' + (host.name || 'it') + ' to hand off. It does so once its workers finish their current turn…'));
    else { var rq = mk('button', 'ho-go', 'Ask ' + (host.name || 'it') + ' to hand off'); rq.onclick = function () { post({ type: 'handoffRequest', board: cur.board }); rq.disabled = true; }; hs.appendChild(rq); }
    if (!poll) poll = setInterval(ask, 5000);
  } else if (host.released) hs.appendChild(mk('p', 'ho-p', (host.name || 'Another computer') + ' handed this canvas off. Its latest notes and conversations are saved.'));
  else if (host.name) hs.appendChild(mk('p', 'ho-p ho-warnp', (host.name) + ' has been offline since ' + ago(host.since) + '. It didn’t hand off, so its workers may have been in the middle of something. Their notes are kept up to date all the time, so you can continue from the last saved state.'));
  if (!blocked && poll) { clearInterval(poll); poll = 0; }
  box.appendChild(hs);
  // folders
  var fs = mk('div', 'ho-sec'), need = p.folders.filter(function (f) { return f.status !== 'here' && f.status !== 'skip'; });
  fs.appendChild(mk('h4', null, 'Folders'));
  if (!p.folders.length) fs.appendChild(mk('p', 'ho-p dim', 'This canvas has no folder nodes.'));
  else if (need.length) fs.appendChild(mk('p', 'ho-p', 'This canvas uses folders that aren’t all on this computer. Taking over reconnects its folder nodes as shown below. Fix or skip the ones that need you.'));
  p.folders.forEach(function (f) {
    var r = mk('div', 'ho-row s-' + f.status), ic = mk('span', 'ho-ic', ICON[f.status] || '?'), body = mk('div', 'ho-body');
    body.appendChild(mk('b', null, f.title)); body.appendChild(mk('span', 'ho-st', WORD[f.status] || f.status));
    if (f.remote) body.appendChild(mk('div', 'ho-sub', f.remote + (f.branch ? ' · ' + f.branch : '')));
    if (f.path) body.appendChild(mk('div', 'ho-sub', (f.status === 'clone' ? 'Into ' : '') + f.path));
    if (f.hint) body.appendChild(mk('div', 'ho-hint', f.hint));
    if (f.warn) body.appendChild(mk('div', 'ho-hint', f.warn));
    if (f.dirtyN) body.appendChild(mk('div', 'ho-hint', 'The other computer had ' + f.dirtyN + ' uncommitted file' + (f.dirtyN === 1 ? '' : 's') + ' here. Those changes won’t come over unless it commits and pushes them.'));
    var acts = mk('div', 'ho-acts');
    if (f.link) { var a = mk('button', 'ho-link', f.linkText || 'How to fix this'); a.onclick = function () { window.open(f.link, '_blank'); }; acts.appendChild(a); }
    if (f.status === 'access' || f.status === 'error') { var ag = mk('button', null, 'Check again'); ag.onclick = function () { ask(); }; acts.appendChild(ag); }
    var ch = mk('button', null, f.status === 'here' || f.status === 'found' ? 'Use another folder…' : 'Choose folder…');
    ch.onclick = function () { if (window.AsterisFolder) AsterisFolder.open(function (pth) { if (pth) { cur.choices[f.id] = { path: pth }; ask(); } }, { folderOnly: true, local: true, start: f.path || '' }); };
    acts.appendChild(ch);
    if (f.status !== 'skip') { var sk = mk('button', null, 'Skip'); sk.title = 'Leave this folder node disconnected on this computer'; sk.onclick = function () { cur.choices[f.id] = { skip: true }; ask(); }; acts.appendChild(sk); }
    else { var un = mk('button', null, 'Undo skip'); un.onclick = function () { delete cur.choices[f.id]; ask(); }; acts.appendChild(un); }
    body.appendChild(acts); r.append(ic, body); fs.appendChild(r);
  });
  if (p.folders.some(function (f) { return f.status === 'clone'; }) || p.folders.some(function (f) { return f.remote; })) {
    var pr = mk('div', 'ho-proj'); pr.appendChild(mk('span', 'dim', 'New clones go in ')); pr.appendChild(mk('b', null, cur.projects || p.projects));
    var cp = mk('button', null, 'Change'); cp.onclick = function () { if (window.AsterisFolder) AsterisFolder.open(function (pth) { if (pth) { cur.projects = pth; post({ type: 'settings', value: { projectsFolder: pth } }); setTimeout(ask, 150); } }, { folderOnly: true, local: true, start: cur.projects || p.projects }); };
    pr.appendChild(cp); fs.appendChild(pr);
  }
  box.appendChild(fs);
  // workers
  if (p.workers.length) {
    var ws = mk('div', 'ho-sec'); ws.appendChild(mk('h4', null, 'Workers'));
    p.workers.forEach(function (w) {
      var t = !p.cloud ? 'starts here with its own history on this computer' : w.transcript ? 'its conversation moves to this computer' : w.note ? 'starts a new conversation from its handoff note' : 'starts a new conversation (no note was saved)';
      var r = mk('div', 'ho-wrow'); r.appendChild(mk('b', null, w.name)); r.appendChild(mk('span', 'dim', ' · ' + w.agent + ' · ' + t + (w.at ? ' (saved ' + ago(w.at) + ')' : ''))); ws.appendChild(r);
    });
    box.appendChild(ws);
  }
  // go
  var ft = mk('div', 'ho-ft'), msg = mk('span', 'ho-msg', cur.msg || ''), cancel = mk('button', null, 'Cancel'), go = mk('button', 'ho-go', 'Take over');
  var open_ = p.folders.filter(function (f) { return ['access', 'error', 'map'].indexOf(f.status) >= 0; }).length;
  if (open_ && !blocked) msg.textContent = open_ + ' folder' + (open_ === 1 ? '' : 's') + ' will stay disconnected until you fix ' + (open_ === 1 ? 'it' : 'them') + '.';
  go.disabled = blocked || cur.busy || host.mine; cancel.disabled = cur.busy;
  cancel.onclick = close;
  go.onclick = function () { cur.busy = true; cur.msg = 'Starting…'; paint(); post({ type: 'handoffGo', board: cur.board, choices: cur.choices, projects: cur.projects || p.projects }); };
  ft.append(msg, cancel, go); box.appendChild(ft);
}
function done(d) {
  if (!dlg || !cur || d.board !== cur.board) { if (d.ok) window.AsterisToast && AsterisToast('Took over the canvas'); return; }
  cur.busy = false; var box = dlg.firstChild; box.textContent = '';
  var hd = mk('div', 'ho-hd'); hd.appendChild(mk('b', null, d.ok ? 'This computer runs the canvas now' : 'Couldn’t take over')); box.appendChild(hd);
  var sec = mk('div', 'ho-sec');
  if (!d.ok) sec.appendChild(mk('p', 'ho-p ho-warnp', d.error || 'Something went wrong.'));
  else {
    sec.appendChild(mk('p', 'ho-p', d.workers ? (d.restored + ' of ' + d.workers + ' worker conversation' + (d.workers === 1 ? '' : 's') + ' moved over. The workers are starting and each gets a message about what changed.') : 'Done.'));
    if (d.cloned && d.cloned.length) sec.appendChild(mk('p', 'ho-p', 'Cloned: ' + d.cloned.join(', ')));
    (d.notes || []).concat(d.problems || []).forEach(function (n) { sec.appendChild(mk('div', 'ho-hint', n)); });
  }
  box.appendChild(sec);
  var ft = mk('div', 'ho-ft'), ok = mk('button', 'ho-go', 'Close'); ok.onclick = close; ft.append(mk('span', 'ho-msg'), ok); box.appendChild(ft);
}
function onMsg(d) {
  if (d.type === 'handoffPlan') { if (cur && d.board === cur.board && !cur.busy) { cur.plan = d; paint(); } return; }
  if (d.type === 'handoffProgress') { if (cur && d.board === cur.board) { cur.msg = d.text; var m = dlg && dlg.querySelector('.ho-msg'); if (m) m.textContent = d.text; } return; }
  if (d.type === 'handoffDone') { done(d); }
}
window.AsterisHandoff = { render: render, menu: menu, open: open, onMsg: onMsg, badges: badges, sig: sig };
})();
