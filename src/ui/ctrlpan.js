/* Asterris global panning: Ctrl + drag (Cmd + drag on macOS) pans the canvas from anywhere,
   even on top of workers, cards, terminals or groups. Runs in the capture phase so nothing underneath sees the mouse. */
(function () {
'use strict';
var MAC = /Mac/.test(navigator.platform || '');
function mod(e) { return e.ctrlKey || (MAC && e.metaKey); }
function view() { var v = document.querySelector('.cv-view'); return v && v.offsetParent !== null ? v : null; }
var p = null;

window.addEventListener('mousedown', function (e) {
  if (e.button !== 0 || !mod(e) || !window.AsterisView) return;
  var v = view(); if (!v || !v.contains(e.target)) return;
  if (e.target.closest && e.target.closest('.nd-menu,.hk-dlg,.hk-drawer')) return; // popups keep their clicks
  e.preventDefault(); e.stopPropagation();
  var a = document.activeElement; if (a && a !== document.body && a.blur) a.blur();
  var s = AsterisView.get(); p = { x: e.clientX, y: e.clientY, px: s.x, py: s.y, z: s.z };
  document.body.classList.add('ctrl-panning');
}, true);
window.addEventListener('mousemove', function (e) {
  if (!p) return; e.preventDefault(); e.stopPropagation();
  AsterisView.set(p.px + e.clientX - p.x, p.py + e.clientY - p.y, p.z);
}, true);
function end(e) {
  if (!p) return; p = null; document.body.classList.remove('ctrl-panning');
  if (e) { e.preventDefault(); e.stopPropagation(); }
  if (window.AsterisNodes && AsterisNodes.redraw) AsterisNodes.redraw();
}
window.addEventListener('mouseup', end, true);
window.addEventListener('blur', function () { end(); document.body.classList.remove('ctrl-held'); });
// grab cursor everywhere on the canvas while the modifier is held
window.addEventListener('keydown', function (e) { if (e.key === 'Control' || (MAC && e.key === 'Meta')) document.body.classList.add('ctrl-held'); }, true);
window.addEventListener('keyup', function (e) { if (e.key === 'Control' || (MAC && e.key === 'Meta')) document.body.classList.remove('ctrl-held'); }, true);
// Ctrl + scroll zooms around the cursor from anywhere on the canvas, even over notes, figures, chat or a terminal
// (they normally keep the wheel for their own scrolling). Also covers trackpad pinch, which arrives as Ctrl + wheel.
window.addEventListener('wheel', function (e) {
  if (!e.ctrlKey || !window.AsterisView) return; // Ctrl only (not Cmd): Cmd + scroll is not a zoom gesture on macOS
  var v = view(); if (!v || !v.contains(e.target)) return;
  if (e.target.closest && e.target.closest('.nd-menu,.hk-dlg,.hk-drawer')) return;
  e.preventDefault(); e.stopPropagation(); // also stops Chromium's own page zoom
  var s = AsterisView.get(), r = v.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
  var dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * r.height : e.deltaY;
  var z = Math.min(3, Math.max(0.15, s.z * Math.exp(-dy * 0.0015)));
  var wx = (cx - s.x) / s.z, wy = (cy - s.y) / s.z;
  AsterisView.set(cx - wx * z, cy - wy * z, z);
}, { capture: true, passive: false });
// Hold Ctrl (on its own, ~0.2s) on the canvas: a drawer bottom-left lists the Ctrl controls (same look as the Shift hotkey drawer)
var MOD = MAC ? '⌘' : 'Ctrl', CTRL_HELP = [
  [[MOD, 'drag'], 'Pan the canvas from anywhere'],
  [['Ctrl', 'scroll'], 'Zoom around the cursor'],
  [[MOD, 'Z'], 'Undo'],
  [[MOD, 'Y'], 'Redo (also ' + MOD + '+Shift+Z)'],
  [['Ctrl', 'C'], 'Copy terminal selection'],
  [['Ctrl', 'Shift', 'C'], 'Always copy in a terminal']
];
var help = null, helpTimer = 0, helpDirty = false;
function typing(t) { return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); }
function showHelp() {
  if (!help) {
    help = document.createElement('div'); help.className = 'hk-drawer ck-drawer';
    var hd = document.createElement('div'); hd.className = 'hk-hd'; hd.innerHTML = '<span>Controls</span><span class="hk-sub">hold ' + MOD + '</span>'; help.appendChild(hd);
    CTRL_HELP.forEach(function (row, i) {
      var r = document.createElement('div'); r.className = 'hk-it'; r.style.transitionDelay = (i * 18) + 'ms';
      var keys = document.createElement('span'); keys.className = 'ck-keys';
      row[0].forEach(function (k, j) { if (j) keys.appendChild(document.createTextNode('+')); var b = document.createElement('kbd'); b.textContent = k; keys.appendChild(b); });
      var nm = document.createElement('span'); nm.className = 'hk-nm'; nm.textContent = row[1];
      r.append(keys, nm); help.appendChild(r);
    });
    document.body.appendChild(help);
  }
  void help.offsetWidth; help.classList.add('on');
}
function hideHelp() { clearTimeout(helpTimer); if (help) help.classList.remove('on'); }
window.addEventListener('keydown', function (e) {
  var isMod = e.key === 'Control' || (MAC && e.key === 'Meta');
  if (!isMod) { helpDirty = true; hideHelp(); return; } // Ctrl+<key> is a shortcut, not a request for help
  if (e.repeat || e.shiftKey || e.altKey || typing(e.target) || !view()) return;
  helpDirty = false; clearTimeout(helpTimer);
  helpTimer = setTimeout(function () { if (!helpDirty) showHelp(); }, 220);
}, true);
window.addEventListener('keyup', function (e) { if (e.key === 'Control' || (MAC && e.key === 'Meta')) hideHelp(); }, true);
window.addEventListener('blur', hideHelp);
// a suppressed mousedown can still produce a click on the element underneath; swallow that one
window.addEventListener('click', function (e) { if (mod(e) && e.button === 0 && view() && view().contains(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
})();
