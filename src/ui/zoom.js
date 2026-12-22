/* The zoom level of the whole window, with buttons, so the mouse can always get it back (appzoom.js does the zooming).
   It stays while the window is not at 100%, and fades after a moment at 100%. It is drawn at the same size at every level. */
(function () {
'use strict';
var box, pct, out, inn, hide = 0, factor = 1, over = false;
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function button(text, tip, dir) {
  var b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.title = tip; b.setAttribute('aria-label', tip);
  b.onmousedown = function (e) { e.preventDefault(); }; // typing carries on where it was
  b.onclick = function () { post_({ type: 'appZoom', dir: dir }); };
  box.appendChild(b); return b;
}
function build() {
  box = document.createElement('div'); box.className = 'az'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Zoom');
  out = button('\u2212', 'Zoom out (Ctrl -)', -1);
  pct = document.createElement('span'); pct.setAttribute('aria-live', 'polite'); box.appendChild(pct);
  inn = button('+', 'Zoom in (Ctrl +)', 1);
  button('Reset', 'Back to 100% (Ctrl 0)', 0).className = 'az-reset';
  box.onmouseenter = function () { over = true; clearTimeout(hide); };
  box.onmouseleave = function () { over = false; later(); };
  document.body.appendChild(box);
}
function later() { clearTimeout(hide); if (factor === 1 && !over) hide = setTimeout(function () { if (box) box.hidden = true; }, 2000); }
chrome.webview.addEventListener('message', function (e) {
  var d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; if (!d || d.type !== 'appZoom') return;
  factor = d.factor;
  if (!box) { if (factor === 1 && !d.show) return; build(); }
  pct.textContent = Math.round(factor * 100) + '%'; out.disabled = d.min; inn.disabled = d.max;
  box.style.zoom = 1 / factor; box.hidden = false; later();
});
})();
