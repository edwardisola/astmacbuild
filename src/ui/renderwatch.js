/* Asterris render feedback: watches cards a worker made (figure / chart / data) and reports ones that come out blank,
   fail to draw, or never get data, so the backend (core/renderwatch.js) re-prompts that worker to write them again.
   A problem must persist for two checks (~3s) before it's reported; each distinct payload is reported once. */
(function () {
'use strict';
var EVERY = 1500, MISSING_MS = 30000;
var seen = {}, reported = {}, emptySince = {};
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function S() { return window.AsterisState || {}; }
function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function isEmpty(d) { return d == null || d === '' || (typeof d === 'object' && !Array.isArray(d) && !Object.keys(d).length); }
var SHAPES = 'path,rect,circle,line,polyline,polygon,text,ellipse,image,use';

// -> null (fine) or { reason, detail }
function diagnose(el, body, d) {
  if (el.kind === 'data') {
    var hs = d && Array.isArray(d.headers) ? d.headers.length : 0, rs = d && Array.isArray(d.rows) ? d.rows.length : 0;
    if (!hs && !rs) return { reason: 'unreadable', detail: 'expected "headers" and "rows" arrays, got keys: ' + Object.keys(d || {}).join(', ') };
    return null;
  }
  // figure / chart
  if (d.series || d.labels) {
    var ser = Array.isArray(d.series) ? d.series : [];
    var nums = ser.some(function (s) { return s && Array.isArray(s.values) && s.values.some(function (v) { return isFinite(parseFloat(v)); }); });
    if (!nums) return { reason: 'unreadable', detail: ser.length ? 'no series has numeric "values"' : '"series" is missing or empty' };
  }
  if (body.querySelector('.cv-empty')) return { reason: 'unreadable', detail: 'keys present: ' + Object.keys(d).join(', ') };
  if (d.svg && !body.querySelector('svg')) return { reason: 'svg' };
  var imgs = body.querySelectorAll('img'), bad = 0, good = 0;
  [].forEach.call(imgs, function (im) { if (im.complete && !im.naturalWidth) bad++; else if (im.naturalWidth) good++; });
  if (imgs.length && bad === imgs.length) return { reason: 'image', detail: String(d.image || '').slice(0, 120) };
  var drawn = [].some.call(body.querySelectorAll('svg'), function (s) { return s.querySelector(SHAPES); });
  var shown = body.closest('.cv-card.off') ? body.textContent : body.innerText; // innerText is empty while an off-screen card isn't drawn
  if (!drawn && !good && !(shown || '').trim()) return { reason: 'blank' };
  return null;
}

function check() {
  if (document.hidden) return;
  var st = S(), els = st.elements || [], ws = {}, now = Date.now(), live = {};
  (st.workers || []).forEach(function (w) { ws[w.id] = w; });
  els.forEach(function (el) {
    if (!el.workerId || !(el.kind === 'figure' || el.kind === 'chart' || el.kind === 'data')) return;
    if (el.config && el.config.frozen) return;
    var card = document.querySelector('.cv-card[data-id="' + el.id + '"]'), body = card && card.querySelector('.cv-body');
    if (!body || card.offsetParent === null) return;
    live[el.id] = 1;
    var d = el.data, w = ws[el.workerId], prob = null, sig;
    if (isEmpty(d)) { // card exists but its worker never wrote anything into it
      emptySince[el.id] = emptySince[el.id] || now;
      if (w && w.state === 'Idle' && now - emptySince[el.id] > MISSING_MS) prob = { reason: 'missing' };
      sig = 'empty';
    } else {
      delete emptySince[el.id];
      try { prob = diagnose(el, body, d); } catch (e) { prob = { reason: 'error', detail: String(e && e.message || e) }; }
      sig = hash(JSON.stringify(d));
    }
    var key = el.id + '|' + sig + '|' + (prob ? prob.reason : '');
    if (!prob) { delete seen[el.id]; return; }
    if (seen[el.id] !== key) { seen[el.id] = key; return; } // must persist into the next check
    if (reported[key]) return; reported[key] = 1;
    post_({ type: 'renderFail', id: el.id, reason: prob.reason, detail: prob.detail || '', sig: sig });
  });
  for (var id in emptySince) if (!live[id]) delete emptySince[id];
}
setInterval(check, EVERY);
})();
