/* Asterris API keys window. Keys are sent once to the local backend, encrypted with the OS keychain there,
   and never shown again or synced anywhere. This window only ever sees "saved / not saved". */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
var back = null;
function info() { return (window.AsterisState && AsterisState.apiKeys) || { providers: {}, encryption: true }; }
function open(focus) {
  close(); var K = info(); back = mk('div', 'ky-back'); var box = mk('div', 'ky-box');
  var hd = mk('div', 'ky-hd'); hd.append(mk('b', null, 'API keys'), mk('span', 'ky-sub', 'For workers that use an API instead of a subscription. Stored encrypted on this computer only, never uploaded.'));
  var x = mk('button', 'ky-x', '×'); x.onclick = close; hd.appendChild(x); box.appendChild(hd);
  if (!K.encryption) box.appendChild(mk('p', 'ky-warn', 'This computer can’t encrypt secrets right now, so keys can’t be saved.'));
  Object.keys(K.providers).forEach(function (p) {
    var pr = K.providers[p], row = mk('div', 'ky-row'), top = mk('div', 'ky-top');
    top.append(mk('b', null, pr.label), mk('span', 'ky-st' + (pr.saved ? ' ok' : ''), pr.saved ? '✓ saved' : 'not set'));
    var get = mk('a', 'ky-get', 'Get a key ↗'); get.href = pr.url; get.target = '_blank'; get.rel = 'noopener'; top.appendChild(get);
    var line = mk('div', 'ky-line'), inp = mk('input'); inp.type = 'password'; inp.autocomplete = 'off'; inp.spellcheck = false;
    inp.placeholder = pr.saved ? 'Paste a new key to replace' : pr.hint;
    inp.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') close(); };
    var sv = mk('button', 'ky-btn', 'Save'); sv.onclick = save;
    function save() { var v = inp.value.trim(); if (!v) return; post_({ type: 'setApiKey', provider: p, key: v }); inp.value = ''; setTimeout(function () { open(); }, 400); }
    line.append(inp, sv);
    if (pr.saved) { var rm = mk('button', 'ky-btn ghost', 'Remove'); rm.onclick = function () { post_({ type: 'setApiKey', provider: p, key: '' }); setTimeout(function () { open(); }, 400); }; line.appendChild(rm); }
    row.append(top, line); box.appendChild(row);
    if (focus === p) setTimeout(function () { inp.focus(); }, 30);
  });
  box.appendChild(mk('p', 'ky-foot', 'Then choose the key in a worker’s sign-in menu (next to its model). Claude Code asks once to confirm using an API key instead of your subscription.'));
  back.appendChild(box); document.body.appendChild(back);
  back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
}
function close() { if (back) back.remove(); back = null; }
window.AsterisKeys = { open: open, close: close };

// key button in the left rail, above settings
(function addRail() {
  var rail = document.getElementById('rail'); if (!rail) { setTimeout(addRail, 300); return; }
  if (rail.querySelector('.ky-rb')) return;
  var b = mk('div', 'rb ky-rb'); b.dataset.tip = 'API keys';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/></svg>';
  b.onclick = function () { open(); };
  var settings = rail.querySelector('.rb[data-k=settings]'); if (settings && settings.parentNode) settings.parentNode.insertBefore(b, settings); else rail.appendChild(b);
})();
})();
