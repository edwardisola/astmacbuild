/* Asterris tool previews: rest the pointer on a button in the left rail for two seconds and a card slides out beside it
   with a short looping animation and a sentence on what the tool does. (The quick one-line label still shows straight away.)
   Once one card has been seen, moving to the next button shows its card after a short pause instead of two seconds. */
(function () {
'use strict';
var HOVER_MS = 2000, WARM_MS = 350, WARM_WINDOW = 800;

/* ---------- little drawing helpers (all animation is CSS, see canvas.css .rt-s) ---------- */
function S(inner) { return '<svg class="rt-s" viewBox="0 0 200 110" aria-hidden="true">' + inner + '</svg>'; }
function d_(d) { return ' style="--d:' + d + 's"'; }
function win(x, y, w, h, d) { return '<g class="a-pop"' + d_(d) + '><rect class="w" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="4"/><path class="hl" d="M' + x + ' ' + (y + 9) + 'h' + w + '"/><circle class="ac" cx="' + (x + 6) + '" cy="' + (y + 4.5) + '" r="1.6"/></g>'; }
function ls(x, y, ws, d, cls) { return ws.map(function (w, i) { return '<rect class="' + (cls || 'l') + ' a-gx" x="' + x + '" y="' + (y + i * 8) + '" width="' + w + '" height="3.5" rx="1.75"' + d_((d + i * 0.22).toFixed(2)) + '/>'; }).join(''); }
function link(path, len, d) { return '<path class="ln a-dash" d="' + path + '" style="--len:' + len + ';stroke-dasharray:' + len + ';--d:' + d + 's"/>'; }

var SCENES = {
  worker: S(win(30, 12, 140, 88, 0) + ls(40, 30, [96, 78, 108, 62, 90], 0.5) + '<rect class="ac a-blink" x="104" y="73" width="5" height="8"/><circle class="ok a-blink" cx="161" cy="17" r="2.4"/>'),
  figure: S(win(36, 10, 128, 92, 0) + '<path class="hl" d="M52 86h98M52 86V28"/>' +
    [[58, 30], [80, 50], [102, 38], [124, 62]].map(function (b, i) { return '<rect class="ac a-gy" x="' + b[0] + '" y="' + (86 - b[1]) + '" width="14" height="' + b[1] + '" rx="2"' + d_((0.4 + i * 0.22).toFixed(2)) + '/>'; }).join('')),
  browser: S(win(22, 10, 156, 92, 0) + '<rect class="w2" x="30" y="23" width="140" height="9" rx="4.5"/><rect class="ac a-gx" x="30" y="34" width="140" height="2" rx="1"' + d_(0.5) + '/>' + ls(32, 46, [110, 96, 120, 70], 1.0)),
  note: S('<g class="a-pop"><rect class="nt" x="58" y="12" width="84" height="86" rx="3"/></g>' + ls(68, 30, [58, 50, 62, 38], 0.4, 'l2')),
  clock: S('<g class="a-pop"><circle class="w" cx="100" cy="56" r="42"/></g>' + link('M100 56V28M100 56l20 12', 52, 0.5) + '<circle class="ac a-pop" cx="100" cy="56" r="4"' + d_(0.4) + '/>'),
  data: S(win(56, 52, 88, 50, 0.9) + ls(64, 68, [60, 48, 64], 1.4) + '<g class="a-drop"><path class="fl" d="M84 4h20l10 10v28H84z"/><path class="hl" d="M104 4v10h10"/><path class="hl" d="M91 26h16M91 32h12"/></g>'),
  folder: S('<g class="a-pop"><path class="fo" d="M12 38h20l5 6h26v34H12z"/></g>' + win(122, 24, 68, 56, 0.4) + ls(130, 42, [48, 38, 44], 1.6) +
    link('M64 62C88 62 98 52 122 52', 70, 0.9) + link('M160 68l4 4 9-9', 24, 2.0).replace('class="ln', 'class="ln okk')),
  group: S('<g class="a-slide" style="--dx:22px"><rect class="gf a-pop" x="10" y="12" width="150" height="88" rx="5"/>' + win(22, 34, 56, 54, 0.5) + ls(29, 52, [38, 30, 36], 1.1) + win(92, 34, 56, 54, 0.8) + ls(99, 52, [38, 30, 36], 1.4) + '</g>'),
  activity: S(win(22, 10, 156, 92, 0) + '<path class="ln a-dash" d="M30 34h26l7-12 10 24 8-12h26l8 0h40" style="--len:190;stroke-dasharray:190;--d:.4s"/>' +
    [0, 1, 2].map(function (i) { return '<circle class="ac a-pop" cx="36" cy="' + (58 + i * 14) + '" r="3"' + d_((1.2 + i * 0.4).toFixed(2)) + '/>' + '<rect class="l a-gx" x="46" y="' + (56 + i * 14) + '" width="' + [100, 80, 108][i] + '" height="3.5" rx="1.75"' + d_((1.3 + i * 0.4).toFixed(2)) + '/>'; }).join('')),
  github: S('<path class="hl" d="M14 38H186"/>' + link('M52 38C62 38 62 76 82 76H128C148 76 148 38 158 38', 190, 0.5) +
    [[30, 38, 'ac'], [52, 38, 'ac'], [82, 76, 'ac'], [128, 76, 'ac'], [158, 38, 'ac'], [180, 38, 'ok']].map(function (p, i) { return '<circle class="' + p[2] + ' a-pop" cx="' + p[0] + '" cy="' + p[1] + '" r="5"' + d_((0.6 + i * 0.35).toFixed(2)) + '/>'; }).join('') +
    '<path class="okk a-dash" d="M175 38l4 4 8-8" style="--len:20;stroke-dasharray:20;--d:2.8s"/>'),
  diff: S(win(18, 10, 164, 92, 0) + ls(28, 26, [110, 84], 0.3) + '<rect class="bd a-gx" x="26" y="44" width="148" height="13" rx="2"' + d_(0.9) + '/><path class="bad" d="M32 50.5h8"/>' + '<rect class="l a-gx" x="48" y="49" width="84" height="3.5" rx="1.75"' + d_(1.0) + '/>' +
    '<rect class="gd a-gx" x="26" y="60" width="148" height="13" rx="2"' + d_(1.5) + '/><path class="okk" d="M32 66.5h8M36 62.5v8"/>' + '<rect class="l a-gx" x="48" y="65" width="104" height="3.5" rx="1.75"' + d_(1.6) + '/>' + ls(28, 80, [92], 2.0)),
  code: S(win(20, 10, 160, 92, 0) + '<rect class="ac a-gx" x="30" y="28" width="34" height="3.5" rx="1.75"' + d_(0.4) + '/><rect class="oks a-gx" x="68" y="28" width="52" height="3.5" rx="1.75"' + d_(0.6) + '/>' +
    '<rect class="wr a-gx" x="38" y="38" width="46" height="3.5" rx="1.75"' + d_(0.9) + '/><rect class="l a-gx" x="88" y="38" width="62" height="3.5" rx="1.75"' + d_(1.1) + '/>' +
    '<rect class="ac a-gx" x="38" y="48" width="30" height="3.5" rx="1.75"' + d_(1.4) + '/><rect class="oks a-gx" x="72" y="48" width="70" height="3.5" rx="1.75"' + d_(1.6) + '/>' +
    '<rect class="l a-gx" x="30" y="58" width="24" height="3.5" rx="1.75"' + d_(1.9) + '/><rect class="ac a-blink" x="58" y="56" width="4" height="8"/>' + '<path class="ln a-flash" d="M158 20h8v8h-8zM160 20v3h4v-3" style="--d:2.4s"/>'),
  instruct: S(win(12, 30, 64, 52, 0) + '' + [0, 1, 2].map(function (i) { return '<circle class="ac a-pop" cx="24" cy="' + (52 + i * 10) + '" r="2.4"' + d_((0.5 + i * 0.25).toFixed(2)) + '/>' + '<rect class="l a-gx" x="32" y="' + (50.3 + i * 10) + '" width="' + [34, 28, 32][i] + '" height="3.5" rx="1.75"' + d_((0.6 + i * 0.25).toFixed(2)) + '/>'; }).join('') + '' + link('M76 56C94 56 100 52 118 52', 50, 0.7) + win(118, 18, 72, 76, 0.4) + ls(126, 38, [50, 40, 54], 1.0) + ls(126, 64, [54, 36], 1.8, 'ac2')),
  canvas: S(win(14, 16, 78, 54, 0) + ls(22, 34, [54, 42, 50], 0.4) + win(108, 38, 78, 54, 0.4) + ls(116, 56, [54, 42, 50], 0.8) + link('M92 44C102 44 100 60 108 62', 40, 1.2)),
  work: S([[14, 12], [106, 12], [14, 62], [106, 62]].map(function (p, i) { return win(p[0], p[1], 80, 40, i * 0.25) + ls(p[0] + 8, p[1] + 17, [54, 40], 0.6 + i * 0.25); }).join('')),
  newboard: S('<rect class="tb" x="14" y="12" width="48" height="12" rx="3"/><rect class="tb" x="66" y="12" width="48" height="12" rx="3"/><g class="a-pop" style="--d:.5s"><rect class="tb on" x="118" y="12" width="48" height="12" rx="3"/><path class="ln" d="M138 18h8M142 14v8"/></g>' +
    '<rect class="gf a-pop" x="14" y="32" width="172" height="68" rx="4" style="--d:1s"/>' + '<text class="st a-pop" x="100" y="72" text-anchor="middle" style="--d:1.3s">+</text>'),
  assistant: S('<g class="a-pop"><rect class="bu" x="82" y="14" width="104" height="22" rx="7"/></g>' + ls(92, 22, [70], 0.3, 'l2') +
    '<g class="a-pop" style="--d:1s"><rect class="w" x="14" y="44" width="124" height="30" rx="7"/></g>' + ls(24, 52, [92, 66], 1.4) + win(122, 76, 64, 28, 2.2)),
  theme: S('<g class="a-spin" style="--sp:7s"><circle class="ln" cx="100" cy="42" r="22"/><path class="fh" d="M100 20a22 22 0 0 1 0 44z"/></g>' +
    [['#2b2a3d', 54], ['#15161a', 84], ['#f1efe9', 114], ['#cdb99c', 144]].map(function (c, i) { return '<rect class="sw a-flash" x="' + (c[1] - 12) + '" y="82" width="24" height="16" rx="3" fill="' + c[0] + '" style="--d:' + (i * 0.5) + 's"/>'; }).join('')),
  settings: S([30, 52, 74].map(function (y, i) { return '<rect class="l" x="30" y="' + (y - 3) + '" width="62" height="5" rx="2.5" opacity=".6"/><rect class="tr" x="128" y="' + (y - 7) + '" width="38" height="14" rx="7"/><circle class="ac a-slide" cx="' + (136) + '" cy="' + y + '" r="5" style="--dx:22px;--d:' + (0.5 + i * 0.5) + 's"/>'; }).join('')),
  keys: S('<g class="a-pop"><circle class="ln" cx="52" cy="40" r="14"/><path class="ln" d="M64 48L110 78M96 69l6-8M104 74l6-8"/></g>' + '<rect class="w2" x="30" y="86" width="140" height="14" rx="4"/>' +
    [0, 1, 2, 3, 4, 5, 6, 7].map(function (i) { return '<circle class="l a-pop" cx="' + (42 + i * 12) + '" cy="93" r="2.6"' + d_((1 + i * 0.18).toFixed(2)) + '/>'; }).join('')),
  account: S('<g class="a-pop"><circle class="w" cx="100" cy="38" r="20"/><circle class="ac" cx="100" cy="33" r="7"/><path class="ac" d="M86 54c3-8 25-8 28 0z"/></g>' +
    '<circle class="ln a-ring" cx="100" cy="38" r="26"/>' + '<rect class="l a-gx" x="64" y="76" width="72" height="4" rx="2" style="--d:.8s"/><rect class="l a-gx" x="76" y="86" width="48" height="4" rx="2" style="--d:1.1s"/>')
};

var INFO = {
  worker: ['New worker', 'Starts a coding agent (Claude Code, Codex and others) in its own window on the canvas. Give it a task and a folder, and link it to other workers.', 'worker'],
  figure: ['Figure', 'A chart you can drop anywhere: bars, lines, pies. Ask a worker or the assistant to fill it with real numbers.', 'figure'],
  browser: ['Browser', 'A live web page on your canvas, for docs, a local preview or a dashboard you want next to your workers.', 'browser'],
  note: ['Note', 'A sticky note for plans, reminders or pasted context. Workers can read and write notes too.', 'note'],
  clock: ['Clock', 'Set a time and connect it to a worker. When time is up, the worker is asked to redo its last task. It can repeat.', 'clock'],
  data: ['Add a file', 'Any file becomes a card on the canvas: images, PDFs, spreadsheets, text. You can also just drop one on the canvas.', 'data'],
  folder: ['Folder', 'Gives workers access to a folder or repo. A worker can only reach folders you connect to it, so drag from its edge onto a worker.', 'folder'],
  group: ['Group', 'A frame around workers that belong together. They can message each other, move as one, and share access to a connected folder.', 'group'],
  activity: ['Activity', 'A live feed of what linked workers are doing and who they are talking to. Link it to a worker or a group.', 'activity'],
  github: ['GitHub', 'Branch, changes, commits, CI runs and pull requests for a connected folder, kept in view while workers code.', 'github'],
  diff: ['Code changes', 'Shows how the code in a connected folder changed, turn by turn, so you can review what a worker did.', 'diff'],
  code: ['Code', 'An editable code window. Save writes the file, or places it in a connected folder.', 'code'],
  instruct: ['Instructions', 'Context and settings for the workers or groups you connect it to: how to code, what to avoid, what to remember.', 'instruct'],
  canvas: ['Canvas', 'Back to the canvas you were working on, where your workers and cards live.', 'canvas'],
  work: ['All canvases', 'Every canvas in one place. Open one, rename it, close a tab or delete it.', 'work'],
  newboard: ['New canvas', 'A fresh, empty canvas in a new tab. Good for keeping each project on its own surface.', 'newboard'],
  assistant: ['Assistant', 'Chat with the canvas assistant. It can add cards, start workers and rearrange things for you. Click to show or hide it.', 'assistant'],
  theme: ['Theme', 'Cycles through the four looks: dusk, dark, light and dust.', 'theme'],
  settings: ['Settings', 'Appearance, agents, sync, hotkeys and everything else you can change.', 'settings'],
  keys: ['API keys', 'Add your own provider keys so workers can use them. Kept on this computer.', 'keys'],
  account: ['Account', 'Sign in for sync across computers, manage your plan, or sign out.', 'account']
};

/* ---------- the card ---------- */
var pop = null, cur = null, timer = 0, lastHide = 0, shownKey = null;
function keyOf(b) { return b.dataset.k || (b.classList.contains('ky-rb') ? 'keys' : b.classList.contains('ag-me') ? 'account' : null); }
function hide() { if (pop) { pop.classList.remove('on'); var p = pop; setTimeout(function () { if (p !== pop || !p.classList.contains('on')) p.style.visibility = 'hidden'; }, 250); } if (shownKey) lastHide = Date.now(); shownKey = null; }
function show(b) {
  var cs = window.AsterisState && AsterisState.settings; if ((cs && cs.showHelp === false) || (window.AsterisTour && AsterisTour.active())) return;
  var k = keyOf(b), i = k && INFO[k]; if (!i || !SCENES[i[2]]) return;
  if (!pop) { pop = document.createElement('div'); pop.className = 'rt-pop'; document.body.appendChild(pop); }
  pop.innerHTML = '<div class="rt-art">' + SCENES[i[2]] + '</div><div class="rt-t"></div><div class="rt-d"></div>';
  pop.querySelector('.rt-t').textContent = i[0]; pop.querySelector('.rt-d').textContent = i[1];
  pop.style.visibility = 'visible'; pop.classList.remove('on');
  var r = b.getBoundingClientRect(), h = pop.offsetHeight, top = Math.max(8, Math.min(innerHeight - h - 8, r.top + r.height / 2 - h / 2));
  pop.style.left = (r.right + 14) + 'px'; pop.style.top = top + 'px'; pop.style.setProperty('--ay', (r.top + r.height / 2 - top) + 'px');
  void pop.offsetWidth; pop.classList.add('on'); shownKey = k;
}
document.addEventListener('mouseover', function (e) {
  var b = e.target.closest && e.target.closest('#rail .rb'); if (!b || b === cur) return;
  clearTimeout(timer); hide(); cur = b;
  timer = setTimeout(function () { if (cur === b) show(b); }, Date.now() - lastHide < WARM_WINDOW ? WARM_MS : HOVER_MS);
});
document.addEventListener('mouseout', function (e) {
  var b = e.target.closest && e.target.closest('#rail .rb'); if (!b || b !== cur) return;
  if (e.relatedTarget && b.contains(e.relatedTarget)) return;
  cur = null; clearTimeout(timer); hide();
});
document.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('#rail .rb')) { clearTimeout(timer); hide(); } }, true);
window.addEventListener('blur', function () { cur = null; clearTimeout(timer); hide(); });
window.AsterisRailTips = { scenes: SCENES, info: INFO };
})();
