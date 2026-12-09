/* Asterris instruct cards: the user's own context and settings for the workers / groups the card is connected to.
   Inline text and/or a text file, plus optional model / effort overrides. Connect it like a folder card: drag from its
   edge onto workers or groups. Backend: core/instruct.js (adds the text to each target's setup message). */
(function () {
'use strict';
function post(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisFull || window.AsterisState || {}; }
function stop(e) { e.stopPropagation(); }
function names(ids) {
  var s = S(), ws = s.workers || [], els = s.elements || [];
  return ids.map(function (id) { var w = ws.filter(function (x) { return x.id === id; })[0]; if (w) return w.name;
    var g = els.filter(function (x) { return x.id === id && x.kind === 'group'; })[0]; return g ? '⬚ ' + (g.title || 'Group') : null; }).filter(Boolean);
}
function modelsFor(targets) { // models offered by the agents the targets run (union), for the datalist
  var s = S(), ag = (s.agents && (s.agents.list || s.agents)) || [], ws = (s.workers || []).filter(function (w) { return targets.indexOf(w.id) >= 0; }), seen = {}, out = [];
  if (!Array.isArray(ag)) return out;
  ws.forEach(function (w) { ag.forEach(function (a) { if (a.id === (w.agent || 'claude')) (a.models || []).forEach(function (m) { if (m[0] && !seen[m[0]]) { seen[m[0]] = 1; out.push(m); } }); }); });
  return out;
}

function paint(c, el) {
  var cfg = el.config || {}, st = (S().instructStatus || {})[el.id] || {}, tg = st.targets || [], prm = cfg.params || {};
  if (!c.ins) build(c, el);
  var u = c.ins; u.el = el;
  if (document.activeElement !== u.ta && u.ta.value !== (cfg.text || '')) u.ta.value = cfg.text || '';
  u.fp.textContent = cfg.file || 'No file'; u.fp.title = cfg.file || ''; u.fx.style.display = cfg.file ? '' : 'none'; u.fb.textContent = cfg.file ? 'Change…' : 'Use a file…';
  u.warn.textContent = cfg.file && st.fileOk === false ? st.reason : ''; u.warn.style.display = u.warn.textContent ? '' : 'none';
  if (document.activeElement !== u.model && u.model.value !== (prm.model || '')) u.model.value = prm.model || '';
  if (u.eff.value !== (prm.effort || '')) u.eff.value = prm.effort || '';
  var ms = modelsFor(tg), msig = ms.map(function (m) { return m[0]; }).join(',');
  if (u.msig !== msig) { u.msig = msig; u.dl.textContent = ''; ms.forEach(function (m) { var o = mk('option'); o.value = m[0]; o.textContent = m[1]; u.dl.appendChild(o); }); }
  var nm = names(cfg.targets || []);
  u.tg.textContent = nm.length ? 'Applies to: ' + nm.join(', ') : 'Not connected yet. Drag from this card’s edge onto workers or groups.';
  u.tg.classList.toggle('none', !nm.length);
}
function build(c, el) {
  var id = el.id, wrap = mk('div', 'in-wrap'), ta = mk('textarea', 'in-text'), u = c.ins = { ta: ta };
  ta.placeholder = 'Instructions for the connected workers: goals, conventions, things to avoid…'; ta.spellcheck = true;
  var t = 0; ta.oninput = function () { clearTimeout(t); t = setTimeout(function () { post({ type: 'instructSet', id: id, text: ta.value }); }, 700); };
  ta.onblur = function () { clearTimeout(t); if (ta.value !== ((u.el.config || {}).text || '')) post({ type: 'instructSet', id: id, text: ta.value }); };
  ta.onkeydown = stop; ta.onmousedown = stop; ta.onwheel = stop;
  var fr = mk('div', 'in-file'), fp = mk('span', 'in-fp'), fb = mk('button', 'in-btn'), fx = mk('button', 'in-x', '×');
  fb.onmousedown = stop; fx.onmousedown = stop; fx.title = 'Stop using this file';
  fb.onclick = function () { if (window.AsterisFolder) AsterisFolder.open(function (p) { if (p) post({ type: 'instructSet', id: id, file: p }); }, { start: (u.el.config || {}).file }); };
  fx.onclick = function () { post({ type: 'instructSet', id: id, file: '' }); };
  fr.append(fp, fb, fx);
  var warn = mk('div', 'in-warn');
  var pr = mk('div', 'in-params'), model = mk('input', 'in-model'), dl = mk('datalist'), eff = mk('select', 'in-eff');
  dl.id = 'in-dl-' + id; model.setAttribute('list', dl.id); model.placeholder = 'model (unchanged)'; model.spellcheck = false;
  model.title = 'Model for connected workers. Applied when you change it here; changing a worker’s model by hand afterwards still works.';
  model.onkeydown = function (e) { stop(e); if (e.key === 'Enter') model.blur(); }; model.onmousedown = stop;
  model.onchange = function () { post({ type: 'instructSet', id: id, params: { model: model.value.trim() } }); };
  [['', 'effort (unchanged)'], ['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max']].forEach(function (o) { var op = mk('option', null, o[1]); op.value = o[0]; eff.appendChild(op); });
  eff.title = 'Effort for connected Claude Code workers'; eff.onmousedown = stop;
  eff.onchange = function () { post({ type: 'instructSet', id: id, params: { effort: eff.value } }); };
  pr.append(model, dl, eff);
  var tg = mk('div', 'in-tg');
  wrap.append(ta, fr, warn, pr, tg); c.body.textContent = ''; c.body.appendChild(wrap);
  u.fp = fp; u.fb = fb; u.fx = fx; u.warn = warn; u.model = model; u.dl = dl; u.eff = eff; u.tg = tg;
}

// a file card can become an instruct card ("Use as instructions" on file cards, see docs.js)
function fromFile(fileEl) {
  var cf = fileEl.config || {}, f = cf.originalPath || cf.stored; if (!f) return;
  var el = { id: Math.random().toString(36).slice(2, 10), kind: 'instruct', boardId: fileEl.boardId, title: 'Instructions: ' + (cf.name || fileEl.title || 'file'),
    x: (fileEl.x || 0) + (fileEl.w || 300) + 40, y: fileEl.y || 0, w: 360, h: 300, workerId: null, config: { targets: [], text: '', file: f, params: {} }, data: null };
  post({ type: 'elementUpsert', element: el });
}

// left tool rail button
var ICO = '<path d="M5 4h10l4 4v12H5z"/><path d="M8 11h8M8 15h5"/><path d="M15 4v4h4"/><circle cx="17.5" cy="17.5" r="3" fill="currentColor" stroke="none"/>';
function ensureRail() {
  var rail = document.getElementById('rail'), first = rail && rail.querySelector('.rg');
  if (!first || !window.AsterisAdd || first.querySelector('.in-rb')) return;
  var b = mk('div', 'rb tool in-rb'); b.dataset.tip = 'Instructions: context and settings for the workers or groups you connect it to'; b.dataset.k = 'instruct';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ICO + '</svg>';
  b.onclick = function () { var t = document.querySelector('.tab[data-t=canvas]'); if (t) t.click(); setTimeout(function () { AsterisAdd('instruct'); }, 40); };
  first.appendChild(b);
}
setInterval(ensureRail, 1000); ensureRail();
window.AsterisInstruct = { paint: paint, fromFile: fromFile };
})();
