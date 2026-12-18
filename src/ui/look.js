/* Per-worker and per-group looks: accent colour, background tint, text colour and border. The values live on the worker
   (style) or the card (config.style) and are checked by core/style.js. Here they become one stylesheet keyed by id, so they
   survive redraws and follow the card into the full-screen view; plus the small picker (right-click → Colours and look…). */
(function () {
'use strict';
var SW = ['#e5484d', '#d97757', '#ffa629', '#f5c518', '#30a46c', '#00b5ce', '#0d99ff', '#9747ff', '#e93d82', '#8b8d98'];
var HEX = /^#[0-9a-f]{6}$/i, BORDERS = { solid: 1, dashed: 1, dotted: 1, none: 1 };
var sheet = null, last = '', pop = null;
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function state() { return window.AsterisState || window.AsterisFull || {}; }
function styleOf(kind, id) {
  var list = kind === 'w' ? state().workers : state().elements, o = (list || []).filter(function (x) { return x.id === id; })[0];
  return o ? (kind === 'w' ? o.style : o.config && o.config.style) || {} : {};
}
function hex(v) { return HEX.test(v || '') ? v : ''; }
function mix(c, pct, base) { return 'color-mix(in srgb,' + c + ' ' + pct + '%,' + base + ')'; }
function borderCss(sel, s) {
  var out = '', w = Math.round(+s.borderWidth), b = BORDERS[s.border] ? s.border : '';
  if (b === 'none') return sel + '{border-color:transparent!important}';
  if (b) out += sel + '{border-style:' + b + '!important}';
  if (w >= 1 && w <= 8) out += sel + '{border-width:' + w + 'px!important}';
  return out;
}
function workerCss(id, s) {
  var q = '.nd[data-id="' + id + '"]', c = hex(s.color), f = hex(s.fill), t = hex(s.text), out = '';
  if (c) out += q + '{--wc:' + c + '!important;border-color:' + c + '!important}' + q + ' .nd-dot{background:' + c + '!important}' + q + ' .nd-head{box-shadow:inset 0 3px 0 ' + c + '}';
  if (f) out += q + ',' + q + ' .nd-head,' + q + ' .nd-in,' + q + ' .nd-foot{background:' + mix(f, 24, 'var(--panel)') + '!important}' + q + ' .nd-chat,' + q + ' .nd-out{background:' + mix(f, 15, 'var(--term)') + '!important}';
  if (t) out += q + ' .nd-name,' + q + ' .nd-chat,' + q + ' .nc-msg,' + q + ' .nd-out,' + q + ' .nd-in textarea{color:' + t + '!important}';
  out += borderCss(q, s);
  if (out) out += '.cv-view ' + q + '.on{outline:2px solid var(--accent);outline-offset:2px}'; // the selected worker stays recognisable (not in full screen)
  return out;
}
function cardCss(el, s) {
  var q = '.cv-card[data-id="' + el.id + '"]', c = hex(s.color), f = hex(s.fill), t = hex(s.text), group = el.kind === 'group', out = '';
  if (c) out += q + '{border-color:' + c + '!important}' + (group ? q + '{background:' + mix(c, 7, 'transparent') + '}' + q + ' .cv-title,' + q + ' .cv-gtog,' + q + ' .cv-ico,' + q + ' .lk-btn{color:' + c + '!important}' : q + ' .cv-head{box-shadow:inset 0 3px 0 ' + c + '}');
  if (f) out += group ? q + '{background:' + mix(f, 20, 'transparent') + '!important}' : q + ',' + q + ' .cv-head{background:' + mix(f, 22, 'var(--panel)') + '!important}';
  if (t) out += group ? q + ' .cv-title{color:' + t + '!important}' : q + ' .cv-head,' + q + ' .cv-title,' + q + ' .cv-body{color:' + t + '!important}';
  return out + borderCss(q, s);
}
function clean(id) { return String(id).replace(/[^\w-]/g, ''); }
function apply(st) {
  st = st || state();
  var css = '';
  // how large the tabs, the titles and the Minimise button are (Settings > Canvas view, or ask the assistant)
  var set = st.settings || {};
  [['--sz-tabs', set.tabSizePct], ['--sz-titles', set.titleSizePct], ['--sz-min', set.minimiseSizePct]].forEach(function (v) {
    document.documentElement.style.setProperty(v[0], Math.max(80, Math.min(200, +v[1] || 100)) / 100);
  });
  (st.workers || []).forEach(function (w) { if (w.style) css += workerCss(clean(w.id), w.style); });
  (st.elements || []).forEach(function (el) { var s = el.config && el.config.style; if (s) css += cardCss({ id: clean(el.id), kind: el.kind }, s); });
  if (css !== last) { if (!sheet) { sheet = mk('style'); sheet.id = 'lk-styles'; document.head.appendChild(sheet); } sheet.textContent = last = css; }
  // a visible way in on every group box (workers have it in their ⋯ menu; anything has it on right-click)
  [].forEach.call(document.querySelectorAll('.cv-card.k-group>.cv-head'), function (head) {
    if (head.querySelector('.lk-btn')) return;
    var b = mk('button', 'lk-btn', '◐'); b.type = 'button'; b.title = 'Colours and look';
    b.onmousedown = function (e) { e.stopPropagation(); };
    b.onclick = function (e) { e.stopPropagation(); open([{ kind: 'e', id: head.parentNode.dataset.id }], e.clientX, e.clientY); };
    head.appendChild(b);
  });
}

/* ---------- picker ---------- */
function close() { if (pop) { pop.remove(); pop = null; document.removeEventListener('mousedown', away, true); document.removeEventListener('keydown', key, true); } }
function away(e) { if (pop && !pop.contains(e.target)) close(); }
function key(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }
// send a change for every target, and show it at once without waiting for the backend to send the canvas back
function set(targets, patch) {
  targets.forEach(function (t) {
    post_({ type: 'setStyle', id: t.id, style: patch });
    var list = t.kind === 'w' ? state().workers : state().elements, o = (list || []).filter(function (x) { return x.id === t.id; })[0]; if (!o) return;
    var s = patch.reset ? {} : Object.assign({}, t.kind === 'w' ? o.style : o.config && o.config.style);
    Object.keys(patch).forEach(function (k) { if (k === 'reset') return; if (patch[k] === null) delete s[k]; else s[k] = patch[k]; });
    var v = Object.keys(s).length ? s : null;
    if (t.kind === 'w') o.style = v; else { o.config = Object.assign({}, o.config); if (v) o.config.style = v; else delete o.config.style; }
  });
  apply();
}
function open(targets, x, y) {
  close(); if (!targets || !targets.length) return;
  pop = mk('div', 'lk-pop');
  var first = targets[0], o = ((first.kind === 'w' ? state().workers : state().elements) || []).filter(function (e) { return e.id === first.id; })[0];
  var head = mk('div', 'lk-hd'); head.append(mk('b', null, 'Look'), mk('span', 'lk-sub', targets.length > 1 ? targets.length + ' selected' : (o && (o.name || o.title)) || ''));
  var x_ = mk('button', 'lk-x', '×'); x_.type = 'button'; x_.onclick = close; head.appendChild(x_); pop.appendChild(head);
  function mark(row, value) { [].forEach.call(row.querySelectorAll('[data-v]'), function (b) { b.classList.toggle('on', b.dataset.v === String(value || '')); }); }
  function colours(label, field, list) {
    var row = mk('div', 'lk-row'), box = mk('div', 'lk-sws'); row.append(mk('span', 'lk-lbl', label), box);
    function pick(v) { var p = {}; p[field] = v; set(targets, p); mark(row, v); }
    var none = mk('button', 'lk-sw none'); none.type = 'button'; none.title = 'Default'; none.dataset.v = ''; none.onclick = function () { pick(null); }; box.appendChild(none);
    list.forEach(function (c) { var b = mk('button', 'lk-sw'); b.type = 'button'; b.style.background = c; b.title = c; b.dataset.v = c; b.onclick = function () { pick(c); }; box.appendChild(b); });
    var any = mk('input', 'lk-any'); any.type = 'color'; any.title = 'Any colour'; any.value = hex(styleOf(first.kind, first.id)[field]) || '#0d99ff'; any.onchange = function () { pick(any.value); }; box.appendChild(any);
    pop.appendChild(row); mark(row, styleOf(first.kind, first.id)[field]);
  }
  colours('Accent', 'color', SW); colours('Background', 'fill', SW); colours('Text', 'text', ['#ffffff', '#111111'].concat(SW.slice(0, 8)));
  function choices(label, field, list) {
    var row = mk('div', 'lk-row'), box = mk('div', 'lk-sws'); row.append(mk('span', 'lk-lbl', label), box);
    list.forEach(function (c) { var b = mk('button', 'lk-opt', c[1]); b.type = 'button'; b.dataset.v = String(c[0] || ''); b.onclick = function () { var p = {}; p[field] = c[0]; set(targets, p); mark(row, c[0]); }; box.appendChild(b); });
    pop.appendChild(row); mark(row, styleOf(first.kind, first.id)[field]);
  }
  choices('Border', 'border', [[null, 'Default'], ['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['none', 'None']]);
  choices('Thickness', 'borderWidth', [[null, 'Default'], [2, '2'], [3, '3'], [5, '5']]);
  var reset = mk('button', 'lk-reset', 'Reset to default'); reset.type = 'button'; reset.onclick = function () { set(targets, { reset: true }); close(); }; pop.appendChild(reset);
  pop.addEventListener('mousedown', function (e) { e.stopPropagation(); }); pop.addEventListener('wheel', function (e) { e.stopPropagation(); });
  document.body.appendChild(pop);
  var r = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px'; pop.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  document.addEventListener('mousedown', away, true); document.addEventListener('keydown', key, true);
}
window.AsterisLook = { apply: apply, open: open, close: close };
})();
