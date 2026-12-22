/* Asterris first-run tour: a short guided set of popups for new users. Each popup reuses the looping animation from the
   left-rail hover cards (railtips.js) and, where it can, spotlights the button it talks about.
   Turn it off any time in Settings -> Help (showHelp); "Replay the tour" restarts it. */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function st() { return (window.AsterisState && AsterisState.settings) || null; }
function scene(k) { var R = window.AsterisRailTips; return (R && R.scenes && R.scenes[k]) || ''; }

// k: rail button to spotlight (null = centred card), a: animation from railtips.js
var STEPS = [
  { a: 'canvas', t: 'Welcome to Asterris', d: 'An infinite canvas where AI coding agents, called workers, run side by side. This 30-second tour shows you how to get going. You can leave at any time.' },
  { k: 'worker', a: 'worker', t: 'Start with a worker', d: 'Click here to launch a coding agent (Claude Code, Codex and others) in its own window. Give it a task and watch it work. Start as many as you like.' },
  { a: 'folder', t: 'Link and connect', d: 'Drag from the edge of a worker onto another worker to link them so they can message each other. Drag onto a folder card to give a worker access to that folder, and nothing else.' },
  { k: 'figure', a: 'figure', t: 'Add cards', d: 'Figures, browsers, notes and files all live on the canvas next to your workers. Ask a worker to fill a figure with real numbers, or keep a note for context.' },
  { k: 'data', a: 'data', t: 'Drop in any file', d: 'Images, PDFs, spreadsheets, text: pick a file here, or just drag one onto the canvas and it becomes a card.' },
  { k: 'assistant', a: 'assistant', t: 'Let the assistant do it', d: 'Ask in plain words: add a worker, link two of them, make a chart, or "tidy up the canvas". It can move workers and cards around and organise everything for you.' },
  { k: 'work', a: 'work', t: 'Keep projects apart', d: 'Every project can have its own canvas. This page shows all of them, and the + next to the tabs at the top starts a new one.' },
  { k: 'theme', a: 'theme', t: 'Make it yours', d: 'Cycle through four looks: dusk, dark, light and dust.' },
  { k: 'settings', a: 'settings', t: 'Settings, keys and help', d: 'Your API keys now live here, with sync, agents and hotkeys. You can switch these help popups off under Help, or replay this tour whenever you like.' },
  { a: 'worker', t: 'You are ready', d: 'Click New worker to begin. Hover over any button on the left for two seconds to see what it does.', last: true }
];

var back = null, ring = null, card = null, idx = 0, going = false;
function active() { return going; }
function enabled() { var s = st(); return !s || s.showHelp !== false; }

function clear() { [back, ring, card].forEach(function (n) { if (n) n.remove(); }); back = ring = card = null; document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', place); }
function end(forever, off) {
  var v = {}; if (forever) v.tourDone = true; if (off) v.showHelp = false;
  if (Object.keys(v).length) { post_({ type: 'settings', value: v }); var s = st(); if (s) Object.assign(s, v); }
  going = false; card && card.classList.remove('on'); ring && ring.classList.remove('on'); var c = [back, ring, card]; setTimeout(function () { c.forEach(function (n) { n && n.remove(); }); }, 220);
  back = ring = card = null; document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', place);
}
function onKey(e) {
  if (!going) return; var k = e.key, t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return; // typing in a box (a tab’s name, a message) keeps its keys
  if (k === 'Escape') end(true); else if (k === 'ArrowRight' || k === 'Enter') go(1); else if (k === 'ArrowLeft') go(-1); else return;
  e.preventDefault(); e.stopPropagation();
}
function go(n) { var i = idx + n; if (i < 0) return; if (i >= STEPS.length) { end(true); return; } idx = i; draw(); }
function target() { var s = STEPS[idx]; return s.k ? document.querySelector('#rail .rb[data-k=' + s.k + ']') : null; }

function place() {
  if (!card) return; var t = target(), pad = 8;
  if (!t) { ring.classList.remove('on'); card.classList.add('mid'); card.style.left = card.style.top = ''; card.style.setProperty('--ay', '50%'); back.classList.add('dim'); return; }
  back.classList.remove('dim'); card.classList.remove('mid');
  var r = t.getBoundingClientRect(), h = card.offsetHeight, top = Math.max(12, Math.min(innerHeight - h - 12, r.top + r.height / 2 - h / 2));
  ring.style.left = (r.left - pad) + 'px'; ring.style.top = (r.top - pad) + 'px'; ring.style.width = (r.width + pad * 2) + 'px'; ring.style.height = (r.height + pad * 2) + 'px'; ring.classList.add('on');
  card.style.left = (r.right + pad + 18) + 'px'; card.style.top = top + 'px'; card.style.setProperty('--ay', (r.top + r.height / 2 - top) + 'px');
}
function draw() {
  var s = STEPS[idx], first = !card;
  if (first) {
    back = mk('div', 'tr-back'); ring = mk('div', 'tr-ring'); card = mk('div', 'tr-card');
    document.body.append(back, ring, card); document.addEventListener('keydown', onKey, true); window.addEventListener('resize', place);
    back.onmousedown = function (e) { e.stopPropagation(); };
  }
  card.classList.remove('on'); card.replaceChildren();
  var art = mk('div', 'rt-art tr-art'); art.innerHTML = scene(s.a);
  var dots = mk('div', 'tr-dots'); STEPS.forEach(function (_, i) { dots.append(mk('i', i === idx ? 'on' : i < idx ? 'done' : '')); });
  var skip = mk('button', 'tr-skip', s.last ? '' : 'Skip tour'); skip.type = 'button'; skip.onclick = function () { end(true); }; if (s.last) skip.style.visibility = 'hidden';
  var prev = mk('button', 'tr-btn ghost', 'Back'); prev.type = 'button'; prev.onclick = function () { go(-1); }; if (!idx) prev.style.visibility = 'hidden';
  var next = mk('button', 'tr-btn', s.last ? 'Get started' : idx === 0 ? 'Show me' : 'Next'); next.type = 'button'; next.onclick = function () { go(1); };
  var nav = mk('div', 'tr-nav'); nav.append(skip, mk('span', 'grow'), prev, next);
  var foot = mk('label', 'tr-off'), cb = mk('input'); cb.type = 'checkbox'; cb.onchange = function () { card._off = cb.checked; };
  cb.checked = !!card._off; foot.append(cb, mk('span', null, 'Don’t show help again'));
  var x = mk('button', 'tr-x', '×'); x.type = 'button'; x.title = 'Close tour'; x.onclick = function () { end(true, cb.checked); };
  next.onclick = function () { if (s.last) end(true, cb.checked); else go(1); }; skip.onclick = function () { end(true, cb.checked); };
  card.append(x, art, mk('div', 'tr-step', 'Step ' + (idx + 1) + ' of ' + STEPS.length), mk('div', 'rt-t', s.t), mk('div', 'rt-d', s.d), dots, nav, foot);
  place(); void card.offsetWidth; card.classList.add('on'); next.focus();
}
function start(force) {
  if (going) return; if (!force && !enabled()) return;
  var rt = document.querySelector('.rt-pop'); if (rt) rt.style.visibility = 'hidden';
  going = true; idx = 0; draw();
}
// first run: wait for the state, the sign-in screen and the setup wizard to be out of the way
function covered() {
  return [].some.call(document.body.children, function (n) {
    if (n.classList.contains('tr-back') || n.classList.contains('tr-ring') || n.classList.contains('tr-card') || n.id === 'app') return false;
    var cs = getComputedStyle(n); if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') return false;
    var r = n.getBoundingClientRect(); return r.width > innerWidth * 0.7 && r.height > innerHeight * 0.7;
  });
}
(function boot() {
  var tries = 0;
  (function poll() {
    var s = st(); if (!s) { if (tries++ < 120) setTimeout(poll, 500); return; }
    if (s.showHelp === false || s.tourDone || going) return;
    if (covered() || !document.querySelector('#rail .rb[data-k=worker]')) { if (tries++ < 600) setTimeout(poll, 1500); return; }
    setTimeout(function () { if (!covered() && enabled() && !(st() || {}).tourDone) start(); else if (tries++ < 600) setTimeout(poll, 1500); }, 900);
  })();
})();

// Settings -> Help
function settingsCard(root) {
  var card = mk('section', 'st-card'); card.appendChild(mk('h3', null, 'Help'));
  var r1 = mk('div', 'st-row'), l1 = mk('div', 'st-l'); l1.append(mk('b', null, 'Show help'), mk('span', 'dim', 'The first-run tour and the animated previews that appear when you rest the pointer on a button in the left bar. Off: no popups at all.'));
  var sw = mk('label', 'st-switch'), i = mk('input'); i.type = 'checkbox'; i.checked = enabled();
  setTimeout(function () { i.checked = enabled(); }, 0); // the page is built just before the settings reach the rest of the window
  i.onchange = function () { var v = { showHelp: i.checked }; post_({ type: 'settings', value: v }); var s = st(); if (s) s.showHelp = i.checked; if (!i.checked && going) end(false); };
  sw.append(i, mk('span', 'st-knob')); r1.append(l1, sw); card.appendChild(r1);
  var r2 = mk('div', 'st-row'), l2 = mk('div', 'st-l'); l2.append(mk('b', null, 'Replay the tour'), mk('span', 'dim', 'Walk through the getting-started popups again.'));
  var b = mk('button', 'su-btn', 'Start tour'); b.type = 'button';
  b.onclick = function () { var s = st(); if (s && s.showHelp === false) { post_({ type: 'settings', value: { showHelp: true } }); s.showHelp = true; i.checked = true; } document.querySelector('.tab[data-t=canvas]').click(); setTimeout(function () { start(true); }, 250); };
  r2.append(l2, b); card.appendChild(r2); root.appendChild(card);
}
window.AsterisTour = { start: function () { start(true); }, active: active, settingsCard: settingsCard };
})();
