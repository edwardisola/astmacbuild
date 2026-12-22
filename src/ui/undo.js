/* Asterris undo / redo: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z on the canvas (Cmd on macOS).
   Text boxes keep their own undo; the canvas history lives on the server so web and desktop behave the same. */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function typing(t) { return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); }
window.addEventListener('keydown', function (e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || typing(e.target)) return;
  var k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); post_({ type: 'undo' }); }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); post_({ type: 'redo' }); }
}, true);

var box = null, timer = 0;
window.AsterisToast = function (text) {
  if (!box) { box = document.createElement('div'); box.className = 'as-toast'; document.body.appendChild(box); }
  box.textContent = text; box.classList.add('on'); clearTimeout(timer);
  timer = setTimeout(function () { box.classList.remove('on'); }, Math.min(7000, 1600 + 45 * String(text).length)); // longer messages stay up long enough to read
};
})();
