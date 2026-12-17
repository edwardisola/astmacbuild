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
// settings card (the key button used to live in the left rail; it now lives in Settings)
function settingsCard(root) {
  var card = mk('section', 'st-card'); card.appendChild(mk('h3', null, 'API keys'));
  var row = mk('div', 'st-row'), l = mk('div', 'st-l'), n = 0, K = info();
  Object.keys(K.providers).forEach(function (p) { if (K.providers[p].saved) n++; });
  l.append(mk('b', null, 'Provider keys'), mk('span', 'dim', 'For workers that use an API instead of a subscription. Stored encrypted on this computer only, never uploaded.' + (n ? ' ' + n + ' saved.' : '')));
  var b = mk('button', 'su-btn', 'Manage keys'); b.type = 'button'; b.onclick = function () { open(); };
  row.append(l, b); card.appendChild(row); root.appendChild(card);
}
window.AsterisKeys = { open: open, close: close, settingsCard: settingsCard };
})();
