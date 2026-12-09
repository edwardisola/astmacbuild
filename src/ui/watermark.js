/* Free-plan watermark: a very faint tiled "asterriscode.com" with the logo behind everything on the canvas.
   Paid plans (Standard and up) can hide it from Settings → Appearance; they start with it hidden.
   authgate.js announces the plan with an "asterris-plan" event and remembers it here, so a paid account that opens
   offline doesn't flash the watermark. Not signed in, or signed in on Free: always shown.
   Built from plain elements (not a canvas image): the app loads from file://, where exporting a canvas is blocked. */
(function () {
'use strict';
var PAID = { pro: 1, plus: 1, advanced: 1, premium: 1, premium_max: 1 };
var KEY_PLAN = 'asterris-plan', KEY_SHOW = 'asterris-watermark-paid'; // KEY_SHOW === '1': a paid user chose to keep it on
var TW = 520, TH = 320; // one tile (keep in step with .cv-wm-t in canvas.css)
var plan = null, layer = null, inner = null, count = 0, ro = null;
function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function paid() { return !!PAID[plan]; }
function visible() { return !paid() || get(KEY_SHOW) === '1'; }
plan = get(KEY_PLAN);

// the layer is twice the view in each direction and tilted, so the rotated grid still covers every corner
function fill() {
  if (!layer || !inner) return;
  var v = layer.parentNode, w = (v && v.clientWidth) || 1600, h = (v && v.clientHeight) || 900;
  var cols = Math.ceil(w * 2 / TW) + 1, rows = Math.ceil(h * 2 / TH) + 1, n = cols * rows;
  inner.style.width = cols * TW + 'px'; inner.style.height = rows * TH + 'px';
  if (n === count) return; count = n; inner.textContent = '';
  var f = document.createDocumentFragment();
  for (var i = 0; i < n; i++) {
    var t = mk('div', 'cv-wm-t'), img = mk('img'); img.src = 'logo.png'; img.alt = ''; img.draggable = false;
    t.append(img, mk('span', null, 'asterriscode.com')); f.appendChild(t);
  }
  inner.appendChild(f);
}
function paint() { if (layer) layer.style.display = visible() ? '' : 'none'; if (visible()) fill(); }

// the layer lives inside the canvas view, behind the world that holds the blocks, so it never gets in the way
function attach() {
  var v = document.querySelector('.cv-view'); if (!v) return;
  if (!layer) {
    layer = mk('div', 'cv-wm'); layer.setAttribute('aria-hidden', 'true'); inner = mk('div', 'cv-wm-in'); layer.appendChild(inner);
    if (window.ResizeObserver) ro = new ResizeObserver(function () { if (visible()) fill(); });
  }
  if (layer.parentNode !== v) { v.insertBefore(layer, v.firstChild); if (ro) { ro.disconnect(); ro.observe(v); } paint(); }
}
new MutationObserver(attach).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', attach); attach();

var rowsUi = [];
window.addEventListener('asterris-plan', function (e) { // { plan: 'local' | 'pro' | ... | null }
  plan = (e.detail && e.detail.plan) || null; set(KEY_PLAN, plan); paint(); rowsUi.forEach(function (r) { r(); });
});

// Settings → Appearance row
function row() {
  var r = mk('div', 'st-row'), l = mk('div', 'st-l'), right = mk('div');
  l.append(mk('b', null, 'Hide the asterriscode.com watermark'), mk('span', 'dim', 'A faint watermark sits behind the canvas on the Free plan. Standard and up can hide it.'));
  r.append(l, right);
  function draw() {
    right.textContent = '';
    if (paid()) {
      var sw = mk('label', 'st-switch'), i = mk('input'); i.type = 'checkbox'; i.checked = !visible();
      i.onchange = function () { set(KEY_SHOW, i.checked ? null : '1'); paint(); };
      sw.append(i, mk('span', 'st-knob')); right.appendChild(sw);
    } else {
      var b = mk('button', 'su-btn', 'Upgrade to hide'); b.type = 'button';
      b.onclick = function () { try { window.open('https://www.asterriscode.com/plans.html', '_blank'); } catch (e) { } };
      right.appendChild(b);
    }
  }
  draw(); rowsUi.push(draw); return r;
}
window.AsterisWatermark = { row: row };
})();
