/* Asterris: offers notes another AI tool left in the import folder, as instruction cards. Backend: core/importer.js. */
(function () {
'use strict';
var dlg = null, later = false;
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
// not on top of sign-in, first-run setup or another question
function busy() { return [].some.call(document.querySelectorAll('.ag-back, .su-back, .ho-back'), function (e) { return e !== dlg && e.getClientRects().length > 0; }); }
function close() { if (dlg) dlg.remove(); dlg = null; }
function check() {
  var s = (window.AsterisState || {}).settings; // first run: after the agents are set up
  if (s && s.agentsSetupDone && !dlg && !later && !busy()) post_({ type: 'importCheck' });
}

function offer(d) {
  if (dlg || later || busy()) return;
  dlg = mk('div', 'ag-back im-back'); var box = mk('div', 'ag-box im-box'); dlg.appendChild(box);
  var n = d.items.length;
  box.append(mk('h2', null, 'Bring in your notes?'),
    mk('p', null, 'Another tool saved ' + (n === 1 ? 'a note' : n + ' notes') + ' for Asterris. Added to your canvas, ' + (n === 1 ? 'it becomes an instruction card' : 'they become instruction cards') + '. A worker only reads a card once you connect it. Open each one and check it says what you expect.'));
  var list = mk('div', 'im-list');
  d.items.forEach(function (it) {
    var one = document.createElement('details'), s = document.createElement('summary'); s.textContent = it.title;
    one.append(s, mk('pre', null, it.text)); list.appendChild(one);
  });
  var add = mk('button', 'ag-go', 'Add to my canvas'), row = mk('div', 'im-row'), no = mk('button', 'ag-skip', 'Not now'), bin = mk('button', 'ag-skip', 'Don’t add these');
  add.onclick = function () { close(); var s = window.AsterisState || {}; post_({ type: 'importAdd', board: s.activeBoard }); };
  no.onclick = function () { later = true; close(); }; // asks again next time Asterris starts
  bin.onclick = function () { close(); post_({ type: 'importDiscard' }); };
  row.append(no, bin); box.append(list, add, row); document.body.appendChild(dlg);
}
// bring the new cards into view
function show(d) {
  var tab = document.querySelector('.tab[data-t=canvas]'); if (tab) tab.click();
  setTimeout(function () {
    var v = document.querySelector('.cv-view'); if (!v || !window.AsterisView) return;
    var r = v.getBoundingClientRect(), z = Math.min(1, Math.max(.2, Math.min((r.width - 120) / d.w, (r.height - 200) / d.h))); // the assistant bar covers the bottom
    AsterisView.set((r.width - d.w * z) / 2 - d.x * z, (r.height - 80 - d.h * z) / 2 - d.y * z, z);
    if (window.AsterisToast) AsterisToast('Notes added. Drag from a card to a worker to give it that context.');
  }, 400);
}

window.AsterisImport = { onMsg: function (d) { if (d.type === 'importOffer') offer(d); else show(d); } };
setInterval(check, 5000); window.addEventListener('focus', check);
})();
