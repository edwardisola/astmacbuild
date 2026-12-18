/* Asterris figures: export (PNG / SVG / CSV / JSON) and a per-card Live / Frozen toggle.
   Live: the card shows whatever its worker last wrote. Frozen: the card keeps a snapshot (el.config.frozen = {data, at})
   while the worker's updates keep landing in el.data, so going live again jumps to the latest. */
(function () {
'use strict';
function post(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function toast(t) { if (window.AsterisToast) AsterisToast(t); }
function frozenOf(el) { return el.config && el.config.frozen; }
function dataOf(el) { var f = frozenOf(el); return f ? f.data : el.data; }
function baseName(el) { return (String(el.title || 'figure').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').trim().slice(0, 60) || 'figure'); }
function stop(e) { e.stopPropagation(); }

/* ---------- header controls ---------- */
function head(c, el) {
  c.figEl = el;
  if (!c.figBar) {
    var bar = mk('span', 'fg-bar'), lv = mk('button', 'fg-live'), ex = mk('button', 'fg-exp', '⤓');
    ex.title = 'Export this figure (PNG, SVG, CSV, JSON)';
    lv.onmousedown = stop; ex.onmousedown = stop;
    lv.onclick = function () { var e = c.figEl; post({ type: 'figureFreeze', id: e.id, on: !frozenOf(e) }); };
    ex.onclick = function () { menu(c, ex); };
    bar.append(lv, ex); c.head.insertBefore(bar, c.bind || null); c.figBar = bar; c.figLive = lv;
  }
  var fr = frozenOf(el), newer = !!fr && JSON.stringify(fr.data) !== JSON.stringify(el.data), sig = (fr ? fr.at : 'live') + '|' + newer;
  if (c.figSig === sig) return; c.figSig = sig;
  var lvb = c.figLive;
  lvb.textContent = fr ? '❚❚ Frozen' : '● Live';
  lvb.classList.toggle('on', !fr); lvb.classList.toggle('newer', newer);
  lvb.title = fr ? 'Frozen at ' + new Date(fr.at).toLocaleString() + (newer ? '. The worker has sent newer data since.' : '.') + ' Click to follow live updates again.'
    : 'Live: updates whenever the worker sends new data. Click to freeze the figure as it is now.';
}

/* ---------- export menu ---------- */
var open = null;
function closeMenu() { if (open) { open.remove(); open = null; } }
window.addEventListener('mousedown', function (e) { if (open && !open.contains(e.target)) closeMenu(); }, true);
window.addEventListener('keydown', function (e) { if (open && e.key === 'Escape') closeMenu(); });
function menu(c, btn) {
  if (open) { closeMenu(); return; }
  var el = c.figEl, d = dataOf(el) || {}, svg = c.body.querySelector('svg'), chart = !!(d.series || d.labels);
  var m = mk('div', 'fg-menu'), items = [['PNG image', function () { png(c); }]];
  if (svg) items.push(['SVG (vector)', function () { saveText(baseName(el) + '.svg', svgText(c, svg), 'svg'); }]);
  if (chart) items.push(['CSV data', function () { saveText(baseName(el) + '.csv', csv(d), 'csv'); }]);
  if (d && Object.keys(d).length) items.push(['JSON data', function () { saveText(baseName(el) + '.json', JSON.stringify(d, null, 2), 'json'); }]);
  items.forEach(function (it) { var b = mk('button', null, it[0]); b.onmousedown = stop; b.onclick = function () { closeMenu(); it[1](); }; m.appendChild(b); });
  if (frozenOf(el)) m.appendChild(mk('div', 'fg-note', 'Exports the frozen snapshot'));
  document.body.appendChild(m); open = m;
  var r = btn.getBoundingClientRect(); m.style.left = Math.min(r.left, window.innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = (r.bottom + 4) + 'px';
}

/* ---------- formats ---------- */
function saveText(name, text, kind) { post({ type: 'saveExport', name: name, text: text, kind: kind }); }
function csv(d) {
  var q = function (v) { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  var ser = (d.series || []).filter(function (s) { return s && s.values; }), labels = d.labels || [], n = Math.max(labels.length, ser.reduce(function (a, s) { return Math.max(a, s.values.length); }, 0));
  var rows = [['label'].concat(ser.map(function (s, i) { return s.name || 'series ' + (i + 1); })).map(q).join(',')];
  for (var i = 0; i < n; i++) rows.push([q(labels[i] != null ? labels[i] : i + 1)].concat(ser.map(function (s) { return q(s.values[i]); })).join(','));
  return rows.join('\r\n') + '\r\n';
}
// A standalone SVG: theme variables and stylesheet rules resolved to the colours on screen, with the card's background behind it.
var PROPS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'visibility'];
function svgText(c, svg) {
  var cl = svg.cloneNode(true), a = [svg].concat([].slice.call(svg.querySelectorAll('*'))), b = [cl].concat([].slice.call(cl.querySelectorAll('*')));
  a.forEach(function (n, i) {
    var cs = getComputedStyle(n), st = PROPS.map(function (p) { var v = cs.getPropertyValue(p); return v ? p + ':' + v : ''; }).filter(Boolean).join(';');
    if (st) b[i].setAttribute('style', st); b[i].removeAttribute('class');
  });
  var r = svg.getBoundingClientRect(), z = window.AsterisZoom ? AsterisZoom() : 1, w = Math.round(r.width / z) || 400, h = Math.round(r.height / z) || 300;
  cl.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); cl.setAttribute('width', w); cl.setAttribute('height', h);
  if (!cl.getAttribute('viewBox')) cl.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  var bg = getComputedStyle(c.body).backgroundColor; if (!bg || bg === 'rgba(0, 0, 0, 0)') bg = getComputedStyle(c.root).backgroundColor;
  if (bg && bg !== 'rgba(0, 0, 0, 0)') { var vb = (cl.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), rc = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rc.setAttribute('x', vb[0] || 0); rc.setAttribute('y', vb[1] || 0); rc.setAttribute('width', vb[2] || w); rc.setAttribute('height', vb[3] || h); rc.setAttribute('fill', bg); cl.insertBefore(rc, cl.firstChild); }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(cl);
}
// PNG: vector figures are rendered at 2x from their SVG; anything else (images, text) is captured from the screen.
function png(c) {
  var el = c.figEl, svg = c.body.querySelector('svg'), only = svg && !c.body.querySelector('img,.txt');
  if (only) {
    var txt = svgText(c, svg), w = +(/width="(\d+)/.exec(txt) || [0, 400])[1], h = +(/height="(\d+)/.exec(txt) || [0, 300])[1], im = new Image();
    im.onload = function () {
      var cv = document.createElement('canvas'); cv.width = w * 2; cv.height = h * 2; var g = cv.getContext('2d'); g.scale(2, 2); g.drawImage(im, 0, 0, w, h);
      try { post({ type: 'saveExport', name: baseName(el) + '.png', base64: cv.toDataURL('image/png').split(',')[1], kind: 'png' }); } catch (e) { capture(c); }
    };
    im.onerror = function () { capture(c); };
    im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(txt); return;
  }
  capture(c);
}
function capture(c) {
  var vw = document.querySelector('.cv-view'); if (!vw || !window.AsterisView) { toast('Could not capture this figure'); return; }
  var V = AsterisView.get(), L = parseFloat(c.root.style.left) || 0, T = parseFloat(c.root.style.top) || 0, W = c.root.offsetWidth, H = c.root.offsetHeight;
  var vr = vw.getBoundingClientRect(), z = Math.max(0.3, Math.min(2, (vr.width - 40) / W, (vr.height - 40) / H));
  AsterisView.set(vr.width / 2 - (L + W / 2) * z, vr.height / 2 - (T + H / 2) * z, z, true); // bring it fully into view, as large as fits
  setTimeout(function () {
    var q = c.body.getBoundingClientRect();
    post({ type: 'captureExport', name: baseName(c.figEl) + '.png', x: Math.round(q.left), y: Math.round(q.top), w: Math.round(q.width), h: Math.round(q.height) });
    setTimeout(function () { AsterisView.set(V.x, V.y, V.z); }, 400);
  }, 300);
}

window.AsterisFigures = { head: head, dataOf: dataOf };
})();
