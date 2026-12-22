/* Asterris Notifications card (core/notify.js holds the rules): which workers may notify you, their messages, and replies.
   Connect workers to it with the card's link handle, like the Activity card. Also shows the device notification. */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function names() { var o = {}; ((window.AsterisState || {}).workers || []).forEach(function (w) { o[w.id] = w.name; }); return o; }
function quiet(x) { x.onmousedown = function (e) { e.stopPropagation(); }; x.onkeydown = function (e) { e.stopPropagation(); }; }

function build(c) {
  var body = c.root.querySelector('.cv-body'); body.textContent = '';
  var box = mk('div', 'nf'), who = mk('div', 'nf-who'), list = mk('div', 'nf-list'), row = mk('div', 'nf-row'), to = mk('select', 'nf-to'), ta = mk('textarea', 'nf-reply'), go = mk('button', 'nf-send', 'Send');
  ta.placeholder = 'Reply…'; [ta, to].forEach(quiet);
  list.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
  row.append(to, ta, go); box.append(who, list, row); body.appendChild(box);
  c.nf = { who: who, list: list, row: row, to: to, ta: ta };
  function send() { var t = ta.value.trim(); if (!t) return; post_({ type: 'notifyReply', id: c.nfEl.id, worker: to.value, text: t }); ta.value = ''; }
  go.onclick = send;
  ta.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
  box.addEventListener('mousedown', function () { if ((c.nfEl.config || {}).unread) post_({ type: 'notifyRead', id: c.nfEl.id }); });
}
function paint(c, el) {
  c.nfEl = el; if (!c.nf || !c.nf.list.isConnected) { build(c); c.nfSig = ''; }
  var n = c.nf, cf = el.config || {}, nm = names(), targets = cf.targets || [], thread = cf.thread || [];
  var sig = JSON.stringify([targets.map(function (i) { return nm[i]; }), thread.length, thread.length && thread[thread.length - 1].at, (cf.loops || []).length, cf.unread]);
  if (sig === c.nfSig) return; c.nfSig = sig;
  n.who.textContent = targets.length ? 'Connected: ' + targets.map(function (i) { return nm[i] || '?'; }).join(', ') + ((cf.loops || []).length ? ' · ' + cf.loops.length + ' check' + (cf.loops.length > 1 ? 's' : '') + ' running' : '') : 'No workers connected. Drag the link handle onto a worker to let it notify you on desktop and phone.';
  var sel = n.to.value; n.to.textContent = '';
  targets.forEach(function (i) { var o = mk('option', null, nm[i] || '?'); o.value = i; n.to.appendChild(o); });
  var last = thread.filter(function (m) { return m.from === 'worker'; }).pop();
  n.to.value = targets.indexOf(sel) >= 0 ? sel : last && targets.indexOf(last.wid) >= 0 ? last.wid : targets[0] || '';
  n.row.style.display = targets.length ? '' : 'none';
  var stick = n.list.scrollHeight - n.list.scrollTop - n.list.clientHeight < 30; n.list.textContent = '';
  thread.forEach(function (m) {
    var d = mk('div', 'nf-msg nf-' + m.from);
    if (m.from !== 'system') d.appendChild(mk('b', null, m.from === 'user' ? 'You' : nm[m.wid] || 'Worker'));
    d.appendChild(mk('span', null, m.text)); d.title = new Date(m.at).toLocaleString(); n.list.appendChild(d);
  });
  if (stick) n.list.scrollTop = n.list.scrollHeight;
}
if (window.chrome && chrome.webview && chrome.webview.addEventListener) chrome.webview.addEventListener('message', function (e) {
  var d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; if (!d || d.type !== 'ping') return;
  var here = !d.board || !window.AsterisBoard || d.board === AsterisBoard(), cv = !here && ((window.AsterisFull && AsterisFull.boards) || []).filter(function (b) { return b.id === d.board; })[0];
  if (here && window.AsterisToast) AsterisToast(d.title + ': ' + d.body);
  try {
    var x = new Notification(d.title + (cv ? ' \u00b7 ' + cv.name : ''), { body: d.body }); // the other canvas is named
    x.onclick = function () {
      window.focus(); if (window.AsterisFullscreen) AsterisFullscreen.close();
      var t = document.querySelector('.tab[data-t=canvas]'); if (t) t.click();
      if (d.wid && window.AsterisChat) { if (d.board && window.AsterisBoard && d.board !== AsterisBoard()) post_({ type: 'boardSwitch', id: d.board }); AsterisChat.reply({ wid: d.wid, name: d.name, board: d.board }); return; } // the history, ready to answer
      var card = document.querySelector('.cv-card[data-id="' + d.id + '"]'); if (card && window.AsterisHotkeys) AsterisHotkeys.show(card);
    };
  } catch (err) { if (window.console) console.error('notification', err); }
});
window.AsterisNotify = { paint: paint };
})();
