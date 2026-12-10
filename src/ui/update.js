/* Asterris updates. A notice beside the account button (bottom left) when a newer version exists: one click downloads,
   installs and restarts. And a popup when the open canvas runs on a computer that is on an older version. */
(function () {
'use strict';
var info = null, open = false, wanted = false, seen = '', badge = null, card = null;
var dlg = null, dlgKey = '', closed = {};
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }

/* ---------- a newer version of this computer's Asterris ---------- */
function hide() { if (badge) { badge.remove(); badge = null; } if (card) { card.remove(); card = null; } }
function paint() {
  var rail = document.getElementById('rail'); if (!rail || !info) { hide(); return; }
  if (!badge) { badge = mk('button', 'up-badge', '↑ Update'); badge.onclick = function () { open = true; paint(); }; document.body.appendChild(badge); }
  badge.title = 'Asterris ' + info.version + ' is available';
  // floats beside the account button, bottom left: nothing in the left bar moves
  var me = rail.querySelector('.ag-me'), left = (rail.getBoundingClientRect().right + 8) + 'px', bottom = (me ? Math.max(8, window.innerHeight - me.getBoundingClientRect().bottom) : 10) + 'px';
  badge.style.left = left; badge.style.bottom = bottom; badge.style.display = open ? 'none' : '';
  if (!open) { if (card) { card.remove(); card = null; } return; }
  if (!card) { card = mk('div', 'up-card'); document.body.appendChild(card); }
  var mac = info.state === 'manualAvailable', failed = info.state === 'error', busy = wanted && !failed && !mac;
  var go = mk('button', 'up-go', mac ? 'Download update' : failed ? 'Try again' : !busy ? 'Download and install' : info.state === 'ready' ? 'Restarting…' : 'Downloading' + (info.percent ? ' ' + info.percent + '%' : '') + '…');
  go.disabled = busy;
  go.onclick = function () {
    if (mac) { post_({ type: 'getMacUpdate' }); return; } // downloads the installer for this Mac
    wanted = true;
    if (info.state === 'ready') post_({ type: 'installUpdate' });
    else if (failed) { info.state = 'downloading'; info.percent = 0; post_({ type: 'checkUpdate' }); }
    paint();
  };
  var later = mk('button', 'up-later', 'Later'); later.onclick = function () { open = false; paint(); };
  var acts = mk('div', 'up-acts'); acts.append(go, later);
  card.textContent = '';
  card.append(mk('b', null, 'Update available'), mk('p', null, 'Asterris ' + info.version + ' is out. You have ' + info.current + '.' +
    (mac ? ' Download it, open the file, drag Asterris into Applications to replace this one, then reopen it.' : failed ? ' The download didn’t finish.' : ' Asterris restarts to install it, so let your workers finish first.')), acts);
  card.style.left = left; card.style.bottom = bottom;
}
var last = null; // for the version row in Settings
function status() { return last; }
function show(u) {
  window.AsterisVersion = u.current;
  if (u.state !== 'checking') last = { state: u.state, version: u.version, current: u.current };
  if (u.state === 'checking') return; // keep what is on screen while it looks again
  var has = u.state === 'downloading' || u.state === 'ready' || u.state === 'manualAvailable' || (u.state === 'error' && !!info);
  info = has ? { state: u.state, version: u.version, current: u.current, percent: u.percent } : null;
  if (!info) { hide(); return; }
  if (seen !== u.version) { seen = u.version; open = true; wanted = false; } // pops up by itself once per version
  if (wanted && u.state === 'ready') post_({ type: 'installUpdate' });
  paint();
}

/* ---------- the other computer is on an older version ---------- */
function closeDlg() { if (dlg) { dlg.remove(); dlg = null; dlgKey = ''; } }
function render(d) {
  if (info) paint(); // the account button may have appeared since
  var o = d && d.outdatedHost, key = o ? o.device + '|' + o.version : '';
  if (!o || closed[key]) { closeDlg(); return; }
  if (key === dlgKey) return;
  closeDlg(); dlgKey = key;
  dlg = mk('div', 'ho-back'); var box = mk('div', 'ho-box'); box.style.width = 'min(440px,92vw)';
  var hd = mk('div', 'ho-hd'); hd.appendChild(mk('b', null, 'Update the other computer'));
  var sec = mk('div', 'ho-sec');
  sec.appendChild(mk('p', 'ho-p', o.silent
    ? o.name + ' isn’t responding. It may be on an older version of Asterris.'
    : o.name + ' is on an older version of Asterris' + (o.version ? ' (' + o.version + ')' : '') + '.'));
  sec.appendChild(mk('p', 'ho-p', 'Please update that computer to the latest version, then open this canvas again.'));
  var ft = mk('div', 'ho-ft'), ok = mk('button', 'ho-go', 'OK');
  ft.append(mk('span', 'ho-msg'), ok);
  ok.onclick = function () { closed[key] = 1; closeDlg(); };
  box.append(hd, sec, ft); dlg.appendChild(box);
  dlg.addEventListener('mousedown', function (e) { e.stopPropagation(); if (e.target === dlg) ok.onclick(); });
  document.body.appendChild(dlg);
}
window.addEventListener('resize', function () { if (info) paint(); });
window.AsterisUpdate = { show: show, render: render, status: status };
})();
