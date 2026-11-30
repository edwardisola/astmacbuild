/* Worker nodes + links on the canvas world (shares .cv-world with canvas.js so they pan together). */
(function () {
  'use strict';
  var NW = 360, NH = 270, sz = {};
  var COLORS = ['#d97757', '#0d99ff', '#9747ff', '#14ae5c', '#ffa629', '#f24822', '#00b5ce'];
  var menu = null, sel = {}, lastS = null, marq = null, layer, svg, nodes = {}, pos = {}, hold = {}, links = [], seen = {}, placed = {}, drag = null, conn = null, built = false;
  function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
  function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  var NS = 'http://www.w3.org/2000/svg';
  function sv(t, a) { var e = document.createElementNS(NS, t); for (var k in a) e.setAttribute(k, a[k]); return e; }

  function build() {
    var world = document.querySelector('.cv-world'); if (!world) return false;
    var bar = document.querySelector('.cv-bar');
    if (bar && !bar.querySelector('.nd-add')) { var ab = mk('button', 'nd-add', '+ Worker'); ab.onclick = function () { post_({ type: 'newWorker' }); }; bar.insertBefore(ab, bar.firstChild); }
    layer = mk('div', 'nd-layer'); svg = sv('svg', { class: 'nd-links' });
    layer.appendChild(svg); world.insertBefore(layer, world.firstChild);
    window.addEventListener('mousemove', function (e) {
      var z = window.AsterisZoom ? AsterisZoom() : 1;
      if (drag) {
        var p = pos[drag.id]; p.x = Math.round(drag.x + (e.clientX - drag.mx) / z); p.y = Math.round(drag.y + (e.clientY - drag.my) / z);
        place(drag.id); drawLinks();
      } else if (conn) { conn.cx = e.clientX; conn.cy = e.clientY; drawLinks(); }
    });
    window.addEventListener('mouseup', function (e) {
      document.body.classList.remove('linking'); document.body.classList.remove('cv-dragging');
      if (drag) { var p = pos[drag.id]; hold[drag.id] = Date.now() + 2500; post_({ type: 'moveWorker', id: drag.id, x: p.x, y: p.y }); drag = null; }
      if (conn) {
        var t = document.elementFromPoint(e.clientX, e.clientY), n = t && t.closest && t.closest('.nd'), cd = t && t.closest && t.closest('.cv-card');
        var from = conn.id, kind = conn.kind; conn = null;
        var kOf = function (id) { var x = lastS && (lastS.elements || []).filter(function (q) { return q.id === id; })[0]; return x ? x.kind : ''; };
        var multi = function (id) { var k = kOf(id); return k === 'activity' || k === 'github' || k === 'diff'; };
        if (kind === 'e' && multi(from)) { if (n) toggleTarget(from, n.dataset.id); else if (cd && cd.dataset.id !== from && kOf(cd.dataset.id) === 'group') toggleTarget(from, cd.dataset.id); }
        else if (kind === 'e' && kOf(from) === 'group') { if (cd && multi(cd.dataset.id)) toggleTarget(cd.dataset.id, from); }
        else if (kind === 'e') { if (n) bind(from, n.dataset.id); }
        else if (cd && multi(cd.dataset.id)) toggleTarget(cd.dataset.id, from);
        else if (cd && kOf(cd.dataset.id) === 'group') { /* workers join a group by being dragged inside it */ }
        else if (cd) bind(cd.dataset.id, from);
        else if (n && n.dataset.id !== from) {
          post_({ type: 'link', from: from, to: n.dataset.id, auto: true }); // A -> B: B is A's slave; drag back B -> A to make them colleagues
        }
        drawLinks();
      }
    });
    var view = document.querySelector('.cv-view');
    window.addEventListener('mousedown', function (e) { if (menu && !menu.contains(e.target)) closeMenu(); });
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeMenu(); sel = {}; paintSel(); }
      var tg = e.target, typing = tg && (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) || tg.isContentEditable);
      if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && view.offsetParent !== null) { e.preventDefault(); delSel(); }
    });
    window.addEventListener('mousedown', function (e) {
      if (!e.shiftKey || e.button !== 0 || !view.contains(e.target) || (e.target.closest && e.target.closest('.nd,.cv-card,.nd-hit'))) return;
      e.stopPropagation(); e.preventDefault();
      var x0 = e.clientX, y0 = e.clientY, box = mk('div', 'nd-marq'); document.body.appendChild(box);
      function mv(ev) {
        var l = Math.min(x0, ev.clientX), t = Math.min(y0, ev.clientY);
        box.style.cssText = 'left:' + l + 'px;top:' + t + 'px;width:' + Math.abs(ev.clientX - x0) + 'px;height:' + Math.abs(ev.clientY - y0) + 'px';
      }
      function up(ev) {
        window.removeEventListener('mousemove', mv, true); window.removeEventListener('mouseup', up, true); box.remove();
        var R = { l: Math.min(x0, ev.clientX), r: Math.max(x0, ev.clientX), t: Math.min(y0, ev.clientY), b: Math.max(y0, ev.clientY) };
        sel = {};
        document.querySelectorAll('.nd,.cv-card').forEach(function (n) {
          var q = n.getBoundingClientRect();
          if (q.left < R.r && q.right > R.l && q.top < R.b && q.bottom > R.t) sel[(n.classList.contains('nd') ? 'w:' : 'e:') + n.dataset.id] = 1;
        });
        paintSel();
      }
      window.addEventListener('mousemove', mv, true); window.addEventListener('mouseup', up, true);
    }, true);
    window.addEventListener('mousedown', function (e) {
      var h = e.target.closest && e.target.closest('.nd,.cv-card');
      if (h && e.button === 0 && view.contains(h) && !(menu && menu.contains(e.target))) { var k = (h.classList.contains('nd') ? 'w:' : 'e:') + h.dataset.id; if (e.shiftKey) { if (sel[k]) delete sel[k]; else sel[k] = 1; } else if (!sel[k]) { sel = {}; sel[k] = 1; } paintSel(); }
    });
    window.addEventListener('mousedown', function (e) { if (!e.shiftKey && !(menu && menu.contains(e.target)) && !(e.target.closest && e.target.closest('.nd,.cv-card')) && view.contains(e.target) && e.button === 0) { sel = {}; paintSel(); } });
    view.addEventListener('contextmenu', function (e) {
      e.preventDefault(); closeMenu();
      var hit = e.target.closest && e.target.closest('.nd,.cv-card'), hk = hit && ((hit.classList.contains('nd') ? 'w:' : 'e:') + hit.dataset.id);
      if (hk && !sel[hk]) { sel = {}; sel[hk] = 1; paintSel(); }
      if (Object.keys(sel).length > 1 || hk) return selMenu(e);
      var w = AsterisToWorld(e.clientX, e.clientY), onNode = e.target.closest && e.target.closest('.nd');
      menu = mk('div', 'nd-menu'); menu.style.left = e.clientX + 'px'; menu.style.top = e.clientY + 'px';
      function item(label, fn) { var b = mk('div', 'nd-mi', label); b.onclick = function () { closeMenu(); fn(); }; menu.appendChild(b); }
      item('＋ New worker here', function () { post_({ type: 'newWorker', x: Math.round(w.x - 180), y: Math.round(w.y - 20) }); });
      item('＋ Figure', function () { AsterisAdd('figure'); });
      item('＋ Browser', function () { AsterisAdd('browser'); });
      item('＋ Note', function () { AsterisAdd('note'); });
      if (onNode) item('✕ Close this worker', function () { post_({ type: 'closeWorker', id: onNode.dataset.id }); });
      document.body.appendChild(menu);
    });
    return true;
  }

  var SW = ['#d97757', '#0d99ff', '#9747ff', '#14ae5c', '#ffa629', '#f24822', '#00b5ce'];
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function delSel() {
    var keys = Object.keys(sel); if (!keys.length) return;
    keys.forEach(function (k) { post_(k[0] === 'w' ? { type: 'closeWorker', id: k.slice(2) } : { type: 'elementDelete', id: k.slice(2) }); });
    sel = {}; paintSel();
  }
  var selT = 0;
  function postSel() { clearTimeout(selT); selT = setTimeout(function () { post_({ type: 'selection', ids: Object.keys(sel) }); }, 150); }
  function paintSel() {
    postSel();
    document.querySelectorAll('.nd').forEach(function (n) { n.classList.toggle('multi', !!sel['w:' + n.dataset.id]); });
    document.querySelectorAll('.cv-card').forEach(function (n) { n.classList.toggle('multi', !!sel['e:' + n.dataset.id]); });
  }
  function selMenu(e) {
    var keys = Object.keys(sel), ws = keys.filter(function (k) { return k[0] === 'w'; }).map(function (k) { return k.slice(2); }),
        es = keys.filter(function (k) { return k[0] === 'e'; }).map(function (k) { return k.slice(2); });
    var m = mk('div', 'nd-menu'); m.style.left = e.clientX + 'px'; m.style.top = e.clientY + 'px';
    m.appendChild(mk('div', 'nd-mh', keys.length + ' selected (' + ws.length + ' workers, ' + es.length + ' elements)'));
    var row = mk('div', 'nd-sw'); row.appendChild(mk('span', 'nd-mlabel', 'Colour'));
    SW.forEach(function (c, i) {
      var s = mk('span', 'nd-swatch'); s.style.background = c; s.title = 'Set colour';
      s.onclick = function () {
        ws.forEach(function (id) { post_({ type: 'setColor', id: id, color: String(i) }); });
        es.forEach(function (id) {
          var el = lastS && (lastS.elements || []).filter(function (x) { return x.id === id; })[0]; if (!el) return;
          el.config = Object.assign({}, el.config, { color: c }); post_({ type: 'elementUpsert', element: el });
        });
        closeMenu();
      };
      row.appendChild(s);
    });
    m.appendChild(row);
    function item(label, fn) { var b = mk('div', 'nd-mi', label); b.onclick = function () { closeMenu(); fn(); }; m.appendChild(b); }
    if (ws.length > 1) {
      item('⇄ Link workers as colleagues', function () { for (var i = 1; i < ws.length; i++) post_({ type: 'link', from: ws[0], to: ws[i], kind: 'colleague' }); });
      item('⇉ First as master of the rest', function () { for (var i = 1; i < ws.length; i++) post_({ type: 'link', from: ws[0], to: ws[i], kind: 'slave' }); });
    }
    ((lastS && lastS.boards) || []).filter(function (b) { return b.id !== lastS.activeBoard; }).forEach(function (b) {
      item('↦ Move to board: ' + b.name, function () { post_({ type: 'moveToBoard', ids: keys, board: b.id }); sel = {}; paintSel(); });
      delSel(); return;
      ws.forEach(function (id) { post_({ type: 'closeWorker', id: id }); });
      es.forEach(function (id) { post_({ type: 'elementDelete', id: id }); });
      sel = {};
    });
    item('Clear selection', function () { sel = {}; paintSel(); });
    menu = m; document.body.appendChild(m);
  }

  function place(id) { var n = nodes[id] && nodes[id].root, p = pos[id]; if (n && p) { n.style.left = p.x + 'px'; n.style.top = p.y + 'px'; } }

  function escH(t) { return String(t).replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; }); }
  function inl(t) {
    t = escH(t).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    return t.split('\n').map(function (l) { return l.replace(/^(\s*)[-*] /, '$1\u2022 '); }).join('\n');
  }
  function md(t) {
    var parts = String(t).split('```'), o = '';
    parts.forEach(function (p, i) {
      if (i % 2) { var nl = p.indexOf('\n'); o += '<pre class="nc-code">' + escH(nl >= 0 && nl < 20 ? p.slice(nl + 1) : p).replace(/\n$/, '') + '</pre>'; }
      else if (p) o += inl(p.replace(/^\n+|\n+$/g, ''));
    });
    return o;
  }
  function entriesOf(n, w) {
    var out = [], run = null, chat = w.chat || [];
    chat.forEach(function (m) {
      if (m.role === 'tool') { if (!run) { run = { k: 'tools', items: [] }; out.push(run); } run.items.push(String(m.text || '')); }
      else { run = null; out.push({ k: m.role === 'user' ? 'user' : 'asst', text: String(m.text || '') }); }
    });
    var pend = n.pending = (n.pending || []).filter(function (p) {
      var cnt = chat.filter(function (m) { return m.role === 'user' && String(m.text).trim() === p.text; }).length;
      return cnt <= p.base && Date.now() - p.t < 90000;
    });
    pend.forEach(function (p) { out.push({ k: 'user', text: p.text, sending: true }); });
    if (String(w.state).toLowerCase() === 'busy') out.push({ k: 'think' });
    return out;
  }
  function entryEl(e) {
    var d;
    if (e.k === 'user' && /^\s*(<pasted_content[^>]*>\s*)?\[Asterris[ \]]/.test(e.text)) { d = mk('div', 'nc-auto', '\u2699 ' + autoNote(e.text)); d.title = e.text.slice(0, 1500); }
    else if (e.k === 'user') {
      d = mk('div', 'nc-msg nc-user');
      var mcut = e.text.indexOf('\n\n[Asterris] Workers mentioned:'); if (mcut >= 0) e = { k: e.k, text: e.text.slice(0, mcut), sending: e.sending };
      var cut = e.text.indexOf('[Canvas elements referenced above]'), shown = cut >= 0 ? e.text.slice(0, cut).trim() : e.text;
      d.innerHTML = md(shown).replace(/(@(?:&quot;.+?&quot;|"[^"<]+"|[\w\-.]+))/g, '<span class="mn-done">$1</span>');
      if (cut >= 0) { var refs = mk('div', 'nc-refs'), rx = /^- @(.+?): canvas (\w+)/gm, mm; while ((mm = rx.exec(e.text.slice(cut)))) refs.appendChild(mk('span', 'nc-ref', '\u29C9 ' + mm[1] + ' (' + mm[2] + ')')); if (refs.children.length) d.appendChild(refs); } if (e.sending) d.appendChild(mk('div', 'nc-sending', 'sending\u2026')); }
    else if (e.k === 'asst') { d = mk('div', 'nc-msg nc-asst'); d.innerHTML = md(e.text); }
    else if (e.k === 'think') { d = mk('div', 'nc-think'); d.innerHTML = '<i></i><i></i><i></i> thinking\u2026'; }
    else {
      d = mk('div', 'nc-tools'); var open = false, hd = mk('div', 'nc-toolhd'), bd = mk('div', 'nc-toolbd');
      var many = e.items.length > 1;
      var draw = function () { hd.textContent = many ? (open ? '\u25BE ' : '\u25B8 ') + e.items.length + ' tool calls' : '\uD83D\uDD27 ' + e.items[0]; bd.style.display = many && open ? '' : 'none'; };
      if (many) { e.items.forEach(function (t) { bd.appendChild(mk('div', 'nc-chip', '\uD83D\uDD27 ' + t)); }); hd.style.cursor = 'pointer'; hd.onclick = function () { open = !open; draw(); }; }
      d.append(hd, bd); draw();
    }
    return d;
  }
  // Per-window response view: light (one line per turn), medium (first paragraph), full (everything).
  function applyView(nd, v) {
    if (nd.view === v && nd.vwSet) return;
    nd.view = v; nd.vwSet = true;
    [].forEach.call(nd.vw.children, function (b) { b.classList.toggle('on', b.dataset.v === v); });
    nd.root.classList.remove('v-light', 'v-medium', 'v-full'); nd.root.classList.add('v-' + v);
    nd.chat.textContent = ''; nd.ents = []; nd.fresh = true;
  }
  function plain(t) { return String(t || '').replace(/```[\s\S]*?```/g, ' [code] ').replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim(); }
  function clip(t, n) { return t.length > n ? t.slice(0, n - 1) + '…' : t; }
  function firstSentence(t) { var p = plain(t), m = /^(.{20,200}?[.!?])(\s|$)/.exec(p); return m ? m[1] : clip(p, 160); }
  function firstPara(t) {
    var paras = String(t || '').split(/\n\s*\n/).filter(function (x) { return x.trim(); });
    if (!paras.length) return '';
    var s = clip(paras[0], 600);
    return paras.length > 1 ? s + '\n\n_…_' : s;
  }
  function viewEntries(ents, v) {
    if (v === 'medium') return ents.map(function (e) { return e.k === 'asst' ? { k: 'asst', text: firstPara(e.text) } : e; });
    if (v !== 'light') return ents;
    var out = [], lastA = -1;
    ents.forEach(function (e) {
      if (e.k === 'tools') return;
      if (e.k === 'user' && /^\s*(<pasted_content[^>]*>\s*)?\[Asterris[ \]]/.test(e.text)) return;
      if (e.k === 'asst') { // keep only the latest reply of each turn, as one sentence
        var x = { k: 'asst', text: firstSentence(e.text) };
        if (lastA >= 0 && lastA === out.length - 1) out[lastA] = x; else { out.push(x); lastA = out.length - 1; }
        return;
      }
      if (e.k === 'user') out.push({ k: 'user', text: clip(plain(e.text), 140), sending: e.sending });
      else out.push(e);
    });
    return out;
  }
  // agent dropdown (installed agents from the machine scan) + that agent's models; effort/ultracode only for Claude Code
  var AG_FALLBACK = [{ id: 'claude', label: 'Claude Code', installed: true, models: [['', 'default'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']], efforts: true }];
  function fillAgent(n, w, scan) {
    var all = (scan && scan.agents) || AG_FALLBACK, cur = w.agent || 'claude', a = all.filter(function (x) { return x.id === cur; })[0] || AG_FALLBACK[0];
    var en = window.AsterisState && AsterisState.settings && AsterisState.settings.enabledAgents; // agents picked in setup (Settings > Agents)
    var list = all.filter(function (x) { return x.id === cur || (x.installed && (!en || en.indexOf(x.id) >= 0)); });
    var keys = (window.AsterisState && AsterisState.apiKeys && AsterisState.apiKeys.providers) || {};
    var sig = list.map(function (x) { return x.id + x.installed; }).join() + '|' + cur + '|' + (a.models || []).length + '|' + (w.auth || '') + '|' + Object.keys(keys).map(function (k) { return k + keys[k].saved; }).join();
    if (n.agentSig === sig) return; n.agentSig = sig;
    n.agt.textContent = ''; list.forEach(function (x) { var op = mk('option', null, x.label + (x.installed ? '' : ' (not installed)')); op.value = x.id; op.disabled = !x.installed && x.id !== cur; n.agt.appendChild(op); });
    n.agt.value = cur; n.mdl.textContent = '';
    (a.models || []).forEach(function (o) { var op = mk('option', null, o[0] ? o[1] : 'model'); op.value = o[0]; n.mdl.appendChild(op); });
    n.eff.style.display = n.ult.style.display = a.efforts ? '' : 'none';
    n.au.textContent = ''; (a.auths || [['subscription', 'Subscription', '']]).forEach(function (o) {
      var missing = o[2] && !(keys[o[2]] && keys[o[2]].saved), op = mk('option', null, o[1] + (missing ? ' (add key…)' : ''));
      op.value = o[0]; if (missing) { op.dataset.missing = '1'; op.dataset.provider = o[2]; } n.au.appendChild(op);
    });
    n.au.value = w.auth || 'subscription';
    n.root.classList.toggle('agent-other', cur !== 'claude');
  }
  function esig(e) { return e.k + '|' + (e.text || '') + '|' + (e.sending ? 1 : 0) + '|' + (e.items ? e.items.join('\n') : ''); }
  function renderChat(n, w) {
    var c = n.chat, ents = viewEntries(entriesOf(n, w), n.view || 'full'), bottom = c.scrollTop + c.clientHeight >= c.scrollHeight - 30, old = n.ents || [], i = 0;
    while (i < ents.length && i < old.length && old[i] === esig(ents[i])) i++;
    if (i === ents.length && i === old.length) return;
    while (c.childNodes.length > i) c.removeChild(c.lastChild);
    n.ents = old.slice(0, i);
    for (; i < ents.length; i++) { c.appendChild(entryEl(ents[i])); n.ents.push(esig(ents[i])); }
    if (bottom || n.fresh) { c.scrollTop = c.scrollHeight; n.fresh = false; }
  }
  function renderDialog(n, w) {
    var d = w.dialog, sig = d ? JSON.stringify(d) : '';
    if (n.dsig === sig) return; n.dsig = sig; var p = n.dlg; p.textContent = '';
    n.root.classList.toggle('dlgon', !!d);
    if (!d) { p.style.display = 'none'; return; }
    p.style.display = ''; p.className = 'nd-dlg k-' + (d.kind || 'menu');
    p.appendChild(mk('div', 'dlg-title', d.title || 'Claude needs a choice'));
    if (d.body) p.appendChild(mk('div', 'dlg-body', d.body));
    var ol = mk('div', 'dlg-opts');
    (d.options || []).forEach(function (o, i) {
      var b = mk('button', 'dlg-opt' + (o.selected ? ' sel' : ''), (i + 1) + '. ' + o.label);
      b.onmousedown = function (e) { e.stopPropagation(); };
      b.onclick = function () { post_({ type: 'choose', id: w.id, index: String(i) }); };
      ol.appendChild(b);
    });
    p.appendChild(ol);
    var es = mk('button', 'dlg-esc', 'Esc \u00B7 cancel'); es.onmousedown = function (e) { e.stopPropagation(); };
    es.onclick = function () { post_({ type: 'input', id: w.id, data: '\x1b' }); }; p.appendChild(es);
  }
  function setMode(n, m) { n.mode = m; n.tg.classList.toggle('on', m === 'raw'); }

  // @-mention autocomplete for message boxes: type @ then Tab/Enter to insert a reference to a canvas element.
  // While typing the mention is rainbow and the candidate element gets an animated outline; once completed it turns blue.
  window.AsterisMention = {
    attach: function (ta, getList) {
      var pop = null, items = [], idx = 0, start = -1, wrap = null, back = null, lastVal = null;
      function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
      function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
      function ensureWrap() {
        if (wrap || !ta.parentNode) return;
        var cs = getComputedStyle(ta), fg = cs.color, hadFocus = document.activeElement === ta, selS = ta.selectionStart, selE = ta.selectionEnd;
        wrap = mk('div', 'mn-wrap'); back = mk('div', 'mn-back');
        ta.parentNode.insertBefore(wrap, ta); wrap.appendChild(back); wrap.appendChild(ta);
        // colours come from theme variables (not a one-off snapshot) so switching theme recolours typed text
        wrap.style.flex = '1'; wrap.style.minWidth = '0'; wrap.style.background = 'var(--term)'; wrap.style.border = cs.borderTopWidth + ' ' + cs.borderTopStyle + ' var(--line)';
        ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].forEach(function (k) { back.style[k] = cs[k]; });
        back.style.color = 'var(--text)';
        ta.style.background = 'transparent'; ta.style.border = '0'; ta.style.color = 'transparent'; ta.style.caretColor = 'var(--text)'; ta.style.width = '100%'; ta.style.position = 'relative';
        ta.addEventListener('scroll', function () { back.scrollTop = ta.scrollTop; });
        setInterval(function () { if (ta.value !== lastVal) paint(); }, 250);
        paint();
        if (hadFocus) { ta.focus(); try { ta.setSelectionRange(selS, selE); } catch (e) { } } // moving the textarea into the wrapper drops focus
      }
      function clearHl() { document.querySelectorAll('.mn-sel,.mn-ref').forEach(function (n) { n.classList.remove('mn-sel', 'mn-ref'); }); }
      function cardOf(e) { return e && document.querySelector('.cv-card[data-id="' + e.id + '"]'); }
      function paint() {
        ensureWrap(); if (!back) return;
        var v = ta.value; lastVal = v; var list = getList() || [], c = pop ? ctx() : null, html = '', last = 0, m, rx = /@"[^"]+"|@[^\s"@]+/g, refs = {};
        while ((m = rx.exec(v))) {
          var tok = m[0], name = norm(tok.replace(/^@"?/, '').replace(/"$/, '')), hit = list.filter(function (e) { return norm(e.title || e.kind) === name; })[0];
          html += esc(v.slice(last, m.index));
          if (c && m.index === c.i) html += '<span class="mn-active">' + esc(tok) + '</span>';
          else if (hit) { html += '<span class="mn-done">' + esc(tok) + '</span>'; refs[hit.id] = hit; }
          else html += esc(tok);
          last = m.index + tok.length;
        }
        html += esc(v.slice(last)) + '\n'; back.innerHTML = html; back.scrollTop = ta.scrollTop;
        clearHl(); Object.keys(refs).forEach(function (k) { var cd = cardOf(refs[k]); if (cd) cd.classList.add('mn-ref'); });
        if (pop && items[idx]) { var cd2 = cardOf(items[idx]); if (cd2) { cd2.classList.remove('mn-ref'); cd2.classList.add('mn-sel'); } }
      }
      function close() { if (pop) { pop.remove(); pop = null; } items = []; start = -1; paint(); }
      function ctx() {
        var v = ta.value, p = ta.selectionStart, i = v.lastIndexOf('@', p - 1);
        if (i < 0 || (i > 0 && !/\s/.test(v[i - 1]))) return null;
        var q = v.slice(i + 1, p); if (/[\n"]/.test(q) || q.length > 40) return null;
        return { i: i, q: q.toLowerCase() };
      }
      function show() {
        var c = ctx(); if (!c) return close();
        var all = (getList() || []);
        items = all.filter(function (e) { return (e.title || e.kind).toLowerCase().indexOf(c.q) >= 0; }).slice(0, 8);
        if (!items.length) return close();
        start = c.i; idx = Math.min(idx, items.length - 1);
        if (!pop) { pop = mk('div', 'nd-mention'); document.body.appendChild(pop); }
        pop.textContent = '';
        var ic = { chart: '\u25A6', figure: '\u25A3', note: '\u270E', browser: '\u25CE', worker: '\u2328', group: '\u2B1A', activity: '\u25F7', github: '\u2387', data: '\u25A6', file: '\u25A4' };
        items.forEach(function (e, n) {
          var r = mk('div', 'nd-mi' + (n === idx ? ' on' : ''));
          r.appendChild(mk('span', 'nd-mk', (ic[e.kind] || '?') + ' ')); r.appendChild(mk('span', null, e.title || e.kind)); r.appendChild(mk('span', 'nd-mkd', ' ' + e.kind));
          r.onmousedown = function (ev) { ev.preventDefault(); pick(n); };
          pop.appendChild(r);
        });
        var q = (wrap || ta).getBoundingClientRect(); pop.style.left = q.left + 'px'; pop.style.width = Math.max(200, q.width) + 'px';
        pop.style.bottom = (window.innerHeight - q.top + 4) + 'px';
        paint();
      }
      function pick(n) {
        var e = items[n]; if (!e) return; var t = e.title || e.kind, ins = '@' + (/\s/.test(t) ? '"' + t + '"' : t) + ' ';
        ta.value = ta.value.slice(0, start) + ins + ta.value.slice(ta.selectionStart);
        ta.selectionStart = ta.selectionEnd = start + ins.length; close(); ta.dispatchEvent(new Event('input'));
      }
      ta.addEventListener('focus', ensureWrap);
      var wt = setInterval(function () { if (wrap) clearInterval(wt); else if (ta.parentNode && ta.isConnected) ensureWrap(); }, 200);
      ta.addEventListener('keydown', function (e) {
        if (!pop) return;
        if (e.key === 'ArrowDown') { idx = (idx + 1) % items.length; show(); }
        else if (e.key === 'ArrowUp') { idx = (idx + items.length - 1) % items.length; show(); }
        else if (e.key === 'Tab' || e.key === 'Enter') { pick(idx); }
        else if (e.key === 'Escape') { close(); }
        else return;
        e.preventDefault(); e.stopImmediatePropagation();
      }, true);
      ta.addEventListener('input', function () { idx = 0; show(); paint(); });
      ta.addEventListener('blur', function () { setTimeout(function () { close(); }, 120); });
    }
  };
  function makeNode(w) {
    var n = mk('div', 'nd'); n.dataset.id = w.id;
    var head = mk('div', 'nd-head'), dot = mk('span', 'nd-dot'), name = mk('input', 'nd-name'), st = mk('span', 'nd-st'), keys = mk('span', 'nd-keys');
    var id = w.id; name.spellcheck = false; name.title = 'Rename';
    name.onmousedown = function (e) { e.stopPropagation(); post_({ type: 'select', id: id }); };
    name.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') name.blur(); if (e.key === 'Escape') { name.value = name.dataset.cur || ''; name.blur(); } };
    name.onchange = function () { var v = name.value.trim(); if (v) post_({ type: 'rename', id: id, name: v }); else name.value = name.dataset.cur || ''; };
    [['⟳', 'RESTART'], ['↵', '\r'], ['Esc', '\x1b'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['^C', '\x03']].forEach(function (k) {
      var b = mk('button', null, k[0]); b.title = 'Send key to terminal'; b.onmousedown = function (e) { e.stopPropagation(); };
      b.onclick = function () { if (k[1] === 'RESTART') post_({ type: 'restart', id: id }); else post_({ type: 'input', id: id, data: k[1] }); }; keys.appendChild(b);
    });
    var tg = mk('button', 'nd-tg', '\u2328'); tg.title = 'Toggle chat / raw terminal'; tg.onmousedown = function (e) { e.stopPropagation(); };
    var agt = mk('select', 'nd-sel nd-agent'), mdl = mk('select', 'nd-sel'), eff = mk('select', 'nd-sel'), ult = mk('button', 'nd-ult', 'ultracode');
    agt.title = 'Which coding agent runs in this window. Switching starts a fresh conversation in that tool.';
    agt.onmousedown = function (e) { e.stopPropagation(); };
    agt.onchange = function () { var nd = nodes[id]; if (nd) { nd.agentHold = Date.now() + 4000; nd.agentSig = ''; } post_({ type: 'setAgent', id: id, agent: agt.value }); };
    var au = mk('select', 'nd-sel nd-auth'); au.title = 'Sign-in for this worker: the agent’s own subscription, or an API key saved in Asterris';
    au.onmousedown = function (e) { e.stopPropagation(); };
    au.onchange = function () {
      var nd = nodes[id], opt = au.options[au.selectedIndex];
      if (opt && opt.dataset.missing) { var p = opt.dataset.provider; au.value = (nd && nd.w && nd.w.auth) || 'subscription'; if (window.AsterisKeys) AsterisKeys.open(p); return; }
      if (nd) { nd.agentHold = Date.now() + 4000; nd.agentSig = ''; } post_({ type: 'setAgent', id: id, auth: au.value });
    };
    [['', 'effort'], ['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max']].forEach(function (o) { var op = mk('option', null, o[1]); op.value = o[0]; eff.appendChild(op); });
    ult.title = 'Toggle ultracode for this worker'; mdl.title = 'Model (restarts the session, keeps the conversation)'; eff.title = 'Effort (restarts the session, keeps the conversation)';
    [mdl, eff, ult].forEach(function (c) { c.onmousedown = function (e) { e.stopPropagation(); post_({ type: 'select', id: id }); }; });
    function pushAgent(u) { var nd = nodes[id]; if (nd) nd.agentHold = Date.now() + 3000; post_({ type: 'setAgent', id: id, model: mdl.value, effort: eff.value, ultracode: u }); }
    mdl.onchange = function () { pushAgent(ult.classList.contains('on')); }; eff.onchange = mdl.onchange;
    ult.onclick = function () { var on = !ult.classList.contains('on'); ult.classList.toggle('on', on); pushAgent(on); };
    var vw = mk('span', 'nd-view'); vw.title = 'How much of each response to show';
    [['light', 'L', 'Light: one line per turn'], ['medium', 'M', 'Medium: first paragraph of each reply'], ['full', 'F', 'Full: everything']].forEach(function (o) {
      var b = mk('button', null, o[1]); b.dataset.v = o[0]; b.title = o[2];
      b.onmousedown = function (e) { e.stopPropagation(); };
      b.onclick = function () { var nd = nodes[id]; if (!nd) return; nd.viewHold = Date.now() + 3000; applyView(nd, o[0]); post_({ type: 'setView', id: id, view: o[0] }); if (nd.w) renderChat(nd, nd.w); };
      vw.appendChild(b);
    });
    head.append(dot, name, agt, mdl, au, eff, ult, vw, st); // raw/chat toggle and key buttons intentionally not shown
    var out = mk('pre', 'nd-out'), chat = mk('div', 'nd-chat'), dlg = mk('div', 'nd-dlg'), inRow = mk('div', 'nd-in'), ta = mk('textarea'), go = mk('button', null, '➤');
    ta.rows = 1; ta.placeholder = 'Message ' + (w.name || 'worker') + '…'; ta.spellcheck = false;
    function sendIt() { var v = ta.value.trim(); if (!v) return; var nd = nodes[id]; if (nd) { var base = (nd.lastChat || []).filter(function (m) { return m.role === 'user' && String(m.text).trim() === v; }).length; (nd.pending = nd.pending || []).push({ text: v, base: base, t: Date.now() }); nd.fresh = true; if (nd.w) renderChat(nd, nd.w); } post_({ type: 'send', id: id, text: v }); ta.value = ''; ta.style.height = 'auto'; }
    AsterisMention.attach(ta, function () {
      var ws = ((lastS && lastS.workers) || []).filter(function (w) { return w.id !== id; }).map(function (w) { return { id: w.id, title: w.name, kind: 'worker' }; });
      return ws.concat(((lastS && lastS.elements) || []).filter(function (e) { return e.workerId === id; }));
    });
    ta.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendIt(); } };
    ta.oninput = function () { ta.style.height = 'auto'; ta.style.height = Math.min(90, ta.scrollHeight) + 'px'; };
    go.onclick = sendIt; inRow.append(ta, go);
    var h = mk('div', 'nd-hidden-handle');
    var rs = mk('div', 'nd-rs'); rs.title = 'Resize';
    var lod = mk('div', 'nd-lod'), lodn = mk('div', 'nd-lodname'), lods = mk('div', 'nd-lodst'); lod.append(lodn, lods);
    dlg.style.display = 'none'; n.append(head, chat, out, dlg, inRow, h, rs, lod); layer.appendChild(n); addSites(n, 'w', w.id);
    n.addEventListener('mousedown', function () { post_({ type: 'select', id: id }); });
    head.onmousedown = function (e) {
      if (e.button !== 0) return; e.preventDefault();
      post_({ type: 'select', id: id }); var p = pos[id];
      drag = { id: id, mx: e.clientX, my: e.clientY, x: p.x, y: p.y }; document.body.classList.add('cv-dragging');
    };
    rs.onmousedown = function (e) {
      if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
      var z = window.AsterisZoom ? AsterisZoom() : 1, s0 = sz[id] || { w: NW, h: NH }, x0 = e.clientX, y0 = e.clientY; document.body.classList.add('cv-dragging');
      function mv(ev) { sz[id] = { w: Math.max(240, Math.round(s0.w + (ev.clientX - x0) / z)), h: Math.max(150, Math.round(s0.h + (ev.clientY - y0) / z)) }; fit(id); drawLinks(); }
      function up() {
        window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
        hold[id] = Date.now() + 2500; var p = pos[id]; post_({ type: 'moveWorker', id: id, x: p.x, y: p.y, w: sz[id].w, h: sz[id].h });
      }
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    };
    h.onmousedown = function (e) { e.preventDefault(); e.stopPropagation(); conn = { id: id, kind: 'w', cx: e.clientX, cy: e.clientY }; };
    var nd = (nodes[id] = { au: au, agt: agt, lodn: lodn, lods: lods, vw: vw, view: 'full', mdl: mdl, eff: eff, ult: ult, root: n, dot: dot, name: name, st: st, out: out, chat: chat, dlg: dlg, tg: tg, mode: 'chat', ta: ta, stick: true });
    tg.onclick = function () { setMode(nd, nd.mode === 'chat' ? 'raw' : 'chat'); if (nd.w) { n.classList.toggle('rawview', nd.mode === 'raw'); } if (nd.mode === 'raw') nd.out.scrollTop = nd.out.scrollHeight; else nd.chat.scrollTop = nd.chat.scrollHeight; };
    return nd;
  }
  function fit(id) { var n = nodes[id] && nodes[id].root, s = sz[id]; if (n && s) { n.style.width = s.w + 'px'; n.style.height = s.h + 'px'; } }
  // Turn an Asterris-injected prompt into a one-line explanation of what happened.
  function autoNote(txt) {
    var shot = /A screenshot of your connected canvas (\w+) "([^"]*)"/.exec(txt);
    if (shot) return 'Screenshot of canvas ' + shot[1] + ' \u201c' + shot[2] + '\u201d sent \u2014 the worker was asked to look at it and improve it.';
    var body = txt.replace(/\[Asterris[^\]]*\]/, '').replace(/<\/?pasted_content[^>]*>/g, '').trim(), m;
    if ((m = /connected your output to a canvas (\w+) titled "([^"]*)"/.exec(body))) return 'You connected this worker to the canvas ' + m[1] + ' \u201c' + m[2] + '\u201d \u2014 it was asked to feed it data.';
    if ((m = /What changed:\s*([^\n]+)/.exec(body))) {
      var c = m[1].trim().replace(/\.$/, ''), r;
      if ((r = /renamed from "([^"]*)" to "([^"]*)"/.exec(c))) return 'Renamed from \u201c' + r[1] + '\u201d to \u201c' + r[2] + '\u201d.';
      return 'Connections changed: ' + c.slice(0, 160) + (c.length > 160 ? '\u2026' : '') + '.';
    }
    if (/You are worker "/.test(body)) return 'Asterris introduced this worker to the canvas: its role, connections and how to message others.';
    if (/self-review|propos(al|e)/i.test(body.slice(0, 600))) return 'Asterris asked this worker to review its own work for repeatable tasks that could become fixed code.';
    if (/APPROVED|approved and is now live/i.test(body)) return 'A routine proposed by this worker was approved.';
    if (/TO:|from .* \(/.test(body.slice(0, 120)) || /message from/i.test(body.slice(0, 200))) return 'A message from another worker was delivered.';
    var first = (body.split('\n').filter(function (l) { return l.trim(); })[0] || 'automated message').trim();
    return 'Asterris: ' + first.slice(0, 140) + (first.length > 140 ? '\u2026' : '');
  }

  function toggleTarget(elId, target) {
    var el = lastS && (lastS.elements || []).filter(function (x) { return x.id === elId; })[0]; if (!el) return;
    el.config = el.config || {}; var t = el.config.targets = el.config.targets || [], i = t.indexOf(target); if (i >= 0) t.splice(i, 1); else t.push(target);
    post_({ type: 'targetToggle', id: elId, target: target, add: i < 0 }); drawLinks();
  }
  function bind(elId, workerId) {
    var el = lastS && (lastS.elements || []).filter(function (x) { return x.id === elId; })[0]; if (!el) return;
    el.workerId = workerId; post_({ type: 'elementUpsert', element: el });
    (lastS.elements || []).forEach(function (x) { if (x.id === elId) x.workerId = workerId; });
  }
  function cardBox(id) {
    if (hid[id] && hid[id] !== id) id = hid[id];
    var c = document.querySelector('.cv-card[data-id="' + id + '"]'); if (!c) return null;
    var l = parseFloat(c.style.left) || 0, t = parseFloat(c.style.top) || 0, w = parseFloat(c.style.width) || c.offsetWidth, h = parseFloat(c.style.height) || c.offsetHeight;
    return { x: l + w / 2, y: t + h / 2, hw: w / 2, hh: h / 2 };
  }
  function snap(id, note) {
    var c = document.querySelector('.cv-card[data-id="' + id + '"]'), vw = document.querySelector('.cv-view'); if (!c || !vw) return;
    // bring the card fully into view first (pan to centre it; zoom out only if it doesn't fit), so the screenshot shows all of it
    var V = AsterisView.get(), L = parseFloat(c.style.left) || 0, T = parseFloat(c.style.top) || 0, W = parseFloat(c.style.width) || c.offsetWidth, H = parseFloat(c.style.height) || c.offsetHeight;
    var vr = vw.getBoundingClientRect(), z = Math.min(1, (vr.width - 40) / W, (vr.height - 40) / H, Math.max(V.z, 0.3)); z = Math.max(z, 0.3);
    AsterisView.set(vr.width / 2 - (L + W / 2) * z, vr.height / 2 - (T + H / 2) * z, z);
    setTimeout(function () {
      var q = c.getBoundingClientRect(), r = vw.getBoundingClientRect();
      var x = Math.max(q.left, r.left), y = Math.max(q.top, r.top), x2 = Math.min(q.right, r.right), y2 = Math.min(q.bottom, r.bottom);
      post_({ type: 'snapshot', id: id, note: note || '', x: x, y: y, w: x2 - x, h: y2 - y, vw: window.innerWidth });
      setTimeout(function () { AsterisView.set(V.x, V.y, V.z); }, 400); // put the camera back
    }, 250);
  }  window.AsterisSnap = snap;
  // Connection sites: one per side, drawn only where a link is attached (all four appear on hover or while dragging a new link).
  function addSites(block, kind, id) {
    ['t', 'r', 'b', 'l'].forEach(function (s) {
      var d = mk('div', 'nd-site s-' + s); d.dataset.s = s; d.title = 'Drag to another block to connect';
      d.onmousedown = function (e) { e.preventDefault(); e.stopPropagation(); document.body.classList.add('linking'); conn = { id: id, kind: kind, cx: e.clientX, cy: e.clientY }; };
      block.appendChild(d);
    });
  }
  function applyUsed(used) {
    document.querySelectorAll('.nd-site.used').forEach(function (n) { n.classList.remove('used'); });
    Object.keys(used).forEach(function (k) {
      var blk = document.querySelector((k[0] === 'w' ? '.nd' : '.cv-card') + '[data-id="' + k.slice(2) + '"]'); if (!blk) return;
      Object.keys(used[k]).forEach(function (s) { var d = blk.querySelector(':scope > .nd-site[data-s="' + s + '"]'); if (d) d.classList.add('used'); });
    });
  }
  function ensureHandles() {
    document.querySelectorAll('.nd-snap').forEach(function (b) { b.remove(); });
    document.querySelectorAll('.cv-card').forEach(function (c) {
      if (c.querySelector('.nd-site')) return;
      addSites(c, 'e', c.dataset.id);
    });
  }

  function center(id) { if (hid[id] && hid[id] !== id) return cardBox(hid[id]); var p = pos[id], s = sz[id] || { w: NW, h: NH }; return p ? { x: p.x + s.w / 2, y: p.y + s.h / 2, hw: s.w / 2, hh: s.h / 2 } : null; }
  // ---- collapsed groups: id (worker or card) -> group id hiding it ----
  var hid = {};
  function computeCollapse() {
    hid = {}; var els = (lastS && lastS.elements) || [], G = (lastS && lastS.groups) || {};
    els.forEach(function (g) {
      if (g.kind !== 'group' || !(g.config && g.config.collapsed)) return;
      (G[g.id] || []).forEach(function (id) { hid[id] = g.id; });
      els.forEach(function (e) { if (e.id === g.id || e.kind === 'group' || (e.boardId || 'main') !== (g.boardId || 'main')) return;
        var cx = e.x + e.w / 2, cy = e.y + e.h / 2; if (cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h) hid[e.id] = g.id; });
    });
  }
  function applyCollapse() {
    computeCollapse();
    for (var id in nodes) nodes[id].root.style.display = hid[id] ? 'none' : '';
    document.querySelectorAll('.cv-card').forEach(function (c) { c.style.display = hid[c.dataset.id] ? 'none' : ''; });
  }
  function edge(a, b) { // point on a's box edge toward b
    var hw = a.hw || NW / 2, hh = a.hh || NH / 2;
    var dx = b.x - a.x, dy = b.y - a.y, sx = hw / (Math.abs(dx) || 1e-6), sy = hh / (Math.abs(dy) || 1e-6), s = Math.min(sx, sy, 1e9);
    return { x: a.x + dx * s, y: a.y + dy * s };
  }
  // Two-point cubic spline: leaves each box at the middle of the facing side, perpendicular to that side.
  function side(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(dx) * a.hh > Math.abs(dy) * a.hw) return dx > 0 ? { x: a.x + a.hw, y: a.y, nx: 1, ny: 0, n: 'r' } : { x: a.x - a.hw, y: a.y, nx: -1, ny: 0, n: 'l' };
    return dy > 0 ? { x: a.x, y: a.y + a.hh, nx: 0, ny: 1, n: 'b' } : { x: a.x, y: a.y - a.hh, nx: 0, ny: -1, n: 't' };
  }
  function route(a, b) {
    a.hw = a.hw || 1; a.hh = a.hh || 1;
    var s = side(a, b), e = side(b, a), dist = Math.hypot(e.x - s.x, e.y - s.y), k = Math.max(40, dist * 0.42);
    var c1 = { x: s.x + s.nx * k, y: s.y + s.ny * k }, c2 = { x: e.x + e.nx * k, y: e.y + e.ny * k };
    return { d: 'M' + s.x + ' ' + s.y + ' C' + c1.x + ' ' + c1.y + ' ' + c2.x + ' ' + c2.y + ' ' + e.x + ' ' + e.y, p1: s, p2: e, sa: s.n, sb: e.n };
  }
  var tip = null;
  function showTip(e, text) {
    if (!tip) { tip = mk('div', 'nd-tip'); document.body.appendChild(tip); }
    tip.textContent = text; tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; tip.style.display = 'block';
  }
  function hideTip() { if (tip) tip.style.display = 'none'; }
  function addLink(line, d, onDelete, what) {
    var g = sv('g', { class: 'nd-grp' }), hit = sv('path', { d: d, class: 'nd-hit' });
    g.append(line, hit);
    function tipText(e) { return e.shiftKey ? 'Click to delete ' + what : what + ' — Shift+click to delete'; }
    hit.addEventListener('mouseenter', function (e) { svg.classList.toggle('shift', e.shiftKey); showTip(e, tipText(e)); });
    hit.addEventListener('mousemove', function (e) { svg.classList.toggle('shift', e.shiftKey); showTip(e, tipText(e)); });
    hit.addEventListener('mouseleave', hideTip);
    hit.addEventListener('mousedown', function (e) { if (e.shiftKey && e.button === 0) { e.preventDefault(); e.stopPropagation(); hideTip(); onDelete(); } });
    svg.appendChild(g);
  }
  window.addEventListener('keydown', function (e) { if (e.key === 'Shift' && svg) svg.classList.add('shift'); });
  window.addEventListener('keyup', function (e) { if (e.key === 'Shift' && svg) svg.classList.remove('shift'); });

  function drawLinks() {
    if (!svg) return; svg.textContent = '';
    var defs = sv('defs', {}), mkr = sv('marker', { id: 'nd-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    mkr.appendChild(sv('path', { d: 'M0 0L10 5L0 10z', fill: 'var(--accent)' })); defs.appendChild(mkr); svg.appendChild(defs);
    var used = {};
    function mark(key, sd) { (used[key] = used[key] || {})[sd] = 1; }
    links.forEach(function (l) {
      var a = center(l.from), b = center(l.to); if (!a || !b || (a.x === b.x && a.y === b.y)) return;
      var rt = route(a, b); mark('w:' + l.from, rt.sa); mark('w:' + l.to, rt.sb);
      var line = sv('path', { d: rt.d, class: 'nd-link ' + l.kind });
      if (l.kind === 'slave') line.setAttribute('marker-end', 'url(#nd-arrow)'); // arrow points master -> slave
      addLink(line, rt.d, function () { post_({ type: 'unlink', id: l.id }); }, l.kind === 'slave' ? 'master → slave' : 'colleagues');
    });
    ((lastS && lastS.elements) || []).forEach(function (el) {
      if (!el.workerId) return;
      var a = center(el.workerId), b = cardBox(el.id); if (!a || !b) return;
      var rt = route(a, b); mark('w:' + el.workerId, rt.sa); mark('e:' + el.id, rt.sb);
      var line = sv('path', { d: rt.d, class: 'nd-link bind' });
      addLink(line, rt.d, function () { el.workerId = null; post_({ type: 'elementUpsert', element: el }); drawLinks(); }, 'feeds ' + (el.title || el.kind));
    });
    ((lastS && lastS.elements) || []).forEach(function (el) {
      ((el.config && el.config.targets) || []).forEach(function (tid) {
        var isW = !!pos[tid], a = isW ? center(tid) : cardBox(tid), b = cardBox(el.id); if (!a || !b) return;
        var rt = route(a, b); mark((isW ? 'w:' : 'e:') + tid, rt.sa); mark('e:' + el.id, rt.sb);
        var line = sv('path', { d: rt.d, class: 'nd-link watch k-' + el.kind });
        addLink(line, rt.d, function () { toggleTarget(el.id, tid); }, (el.kind === 'github' ? 'GitHub watches ' : el.kind === 'diff' ? 'Diff watches ' : 'Activity watches ') + (isW ? 'worker' : 'group'));
      });
    });
    applyUsed(used);
    var origin = conn && (conn.kind === 'e' ? cardBox(conn.id) : pos[conn.id] && center(conn.id));
    if (conn && origin) {
      var a2 = origin, r = svg.getBoundingClientRect(), sc = layer.getBoundingClientRect();
      var zz = window.AsterisZoom ? AsterisZoom() : 1, cur = { x: (conn.cx - sc.left) / zz, y: (conn.cy - sc.top) / zz, hw: 1, hh: 1 };
      svg.appendChild(sv('path', { d: route(a2, cur).d, class: 'nd-link tmp' }));
    }
  }

  window.AsterisNodes = {
    redraw: function () { drawLinks(); },
    setCollapsed: function (gid, v) { var g = lastS && (lastS.elements || []).filter(function (e) { return e.id === gid; })[0]; if (g) { g.config = g.config || {}; g.config.collapsed = v; } applyCollapse(); drawLinks(); },
    // workers whose centre is inside a canvas rect (used by group frames)
    inRect: function (r) { var out = []; for (var id in pos) { var s = sz[id] || { w: NW, h: NH }, p = pos[id], w = lastS && (lastS.workers || []).filter(function (x) { return x.id === id; })[0];
      if (w && (w.board || 'main') !== (r.boardId || 'main')) continue;
      if (p.x + s.w / 2 >= r.x && p.x + s.w / 2 <= r.x + r.w && p.y + s.h / 2 >= r.y && p.y + s.h / 2 <= r.y + r.h) out.push({ id: id, x: p.x, y: p.y }); } return out; },
    moveTo: function (id, x, y) { if (!pos[id]) return; pos[id].x = x; pos[id].y = y; hold[id] = Date.now() + 2500; place(id); },
    commit: function (ids) { ids.forEach(function (id) { var p = pos[id]; if (p) { hold[id] = Date.now() + 2500; post_({ type: 'moveWorker', id: id, x: p.x, y: p.y }); } }); drawLinks(); },
    render: function (s) {
      try {
        if (!built || !layer || !layer.isConnected) { built = build(); nodes = {}; }
        if (!built) return;
        lastS = s; var ws = s.workers || [], ids = {}, idx = 0;
        ws.forEach(function (w, i) {
          ids[w.id] = 1;
          var n = nodes[w.id] || makeNode(w);
          if (!pos[w.id] || !(drag && drag.id === w.id) && (hold[w.id] || 0) < Date.now()) pos[w.id] = { x: w.x, y: w.y };
          if (!placed[w.id] && w.x === 0 && w.y === 0) { // fresh worker: lay out on a grid
            pos[w.id] = { x: 60 + (i % 3) * 420, y: 60 + Math.floor(i / 3) * 330 }; hold[w.id] = Date.now() + 2500;
            post_({ type: 'moveWorker', id: w.id, x: pos[w.id].x, y: pos[w.id].y });
          }
          if (!(hold[w.id] > Date.now())) sz[w.id] = { w: w.w || NW, h: w.h || NH };
          placed[w.id] = 1; place(w.id); fit(w.id);
          n.name.dataset.cur = w.name; if (document.activeElement !== n.name) n.name.value = w.name; n.st.textContent = w.state.toLowerCase().replace('needsinput', 'needs you');
          fillAgent(n, w, s.agents);
          if (!(n.agentHold > Date.now())) { n.au.value = w.auth || 'subscription'; n.agt.value = w.agent || 'claude'; n.mdl.value = w.model || ''; n.eff.value = w.effort || ''; n.ult.classList.toggle('on', !!w.ultracode); }
          n.st.className = 'nd-st s-' + w.state.toLowerCase(); n.dot.style.background = COLORS[(w.color || 0) % 7];
          n.root.style.setProperty('--wc', COLORS[(w.color || 0) % 7]); n.lodn.textContent = w.name; n.lods.textContent = w.state.toLowerCase().replace('needsinput', 'needs you');
          n.root.classList.toggle('w-busy', w.state === 'Busy'); n.root.classList.toggle('w-needs', w.state === 'NeedsInput');
          var txt = (w.id === s.selected && s.detail > 0 && s.summary) ? s.summary : (w.out || '…');
          if (n.txt !== txt) { var o = n.out, bottom = o.scrollTop + o.clientHeight >= o.scrollHeight - 24; o.textContent = txt; n.txt = txt; if (bottom) o.scrollTop = o.scrollHeight; }
          n.w = w; n.lastChat = w.chat || []; if (!(n.viewHold > Date.now())) applyView(n, w.view || 'full');
          var useRaw = n.mode === 'raw' || w.noChat || w.state === 'NoSource' || w.state === 'Cloning' || (!(w.chat && w.chat.length) && String(w.state).toLowerCase() === 'starting'); n.root.classList.toggle('rawview', useRaw);
          if (!useRaw) renderChat(n, w); renderDialog(n, w);
          n.ta.placeholder = 'Message ' + w.name + '…'; n.root.classList.toggle('on', w.id === s.selected);
        });
        for (var id in nodes) if (!ids[id]) { nodes[id].root.remove(); delete nodes[id]; delete pos[id]; }
        links = s.links || []; if (!drag) drawLinks();
        (s.elements || []).forEach(function (el) { var c = document.querySelector('.cv-card[data-id="' + el.id + '"]'); if (c) c.style.borderTop = el.config && el.config.color ? '3px solid ' + el.config.color : ''; });
        applyCollapse(); ensureHandles(); paintSel();
      } catch (e) { if (window.console) console.error('nodes', e); }
    }
  };
})();
