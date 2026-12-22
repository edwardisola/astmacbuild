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
      } else if (conn) {
        conn.cx = e.clientX; conn.cy = e.clientY; drawLinks();
      }
    });
    window.addEventListener('mouseup', function (e) {
      document.body.classList.remove('linking'); document.body.classList.remove('cv-dragging');
      if (drag) { var p = pos[drag.id]; hold[drag.id] = Date.now() + 2500; post_({ type: 'moveWorker', id: drag.id, x: p.x, y: p.y }); drag = null; }
      if (conn) {
        var t = document.elementFromPoint(e.clientX, e.clientY), n = t && t.closest && t.closest('.nd'), cd = t && t.closest && t.closest('.cv-card');
        var from = conn.id, kind = conn.kind; conn = null;
        var kOf = function (id) { var x = lastS && (lastS.elements || []).filter(function (q) { return q.id === id; })[0]; return x ? x.kind : ''; };
        var multi = function (id) { var k = kOf(id); return k === 'activity' || k === 'github' || k === 'diff' || k === 'folder' || k === 'instruct' || k === 'notify' || k === 'canvas' || k === 'clock'; };
        // GitHub / code-changes (diff) cards connect to folder nodes only
        var folderOnly = function (id) { var k = kOf(id); return k === 'github' || k === 'diff' || k === 'code'; };
        var foTip = function (id) { if (window.AsterisToast) AsterisToast((kOf(id) === 'github' ? 'GitHub cards' : kOf(id) === 'code' ? 'Code windows' : 'Code changes cards') + ' connect to folder nodes only'); };
        if (kind === 'e' && folderOnly(from)) { if (cd && cd.dataset.id !== from && kOf(cd.dataset.id) === 'folder') toggleTarget(from, cd.dataset.id); else if (n || (cd && cd.dataset.id !== from)) foTip(from); }
        else if (kind === 'e' && kOf(from) === 'folder' && cd && folderOnly(cd.dataset.id)) toggleTarget(cd.dataset.id, from);
        else if (kind === 'e' && multi(from)) { if (n) toggleTarget(from, n.dataset.id); else if (cd && cd.dataset.id !== from && kOf(cd.dataset.id) === 'group') toggleTarget(from, cd.dataset.id); }
        else if (kind === 'e' && kOf(from) === 'group') { if (cd && folderOnly(cd.dataset.id)) foTip(cd.dataset.id); else if (cd && multi(cd.dataset.id)) toggleTarget(cd.dataset.id, from); }
        else if (kind === 'e') { if (n) bind(from, n.dataset.id); }
        else if (cd && folderOnly(cd.dataset.id)) foTip(cd.dataset.id);
        else if (cd && multi(cd.dataset.id)) toggleTarget(cd.dataset.id, from);
        else if (cd && kOf(cd.dataset.id) === 'group') { /* workers join a group by being dragged inside it */ }
        else if (cd) bind(cd.dataset.id, from);
        else if (n && n.dataset.id !== from) {
          post_({ type: 'link', from: from, to: n.dataset.id }); // linked workers are colleagues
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
    }, true); // capture: a card's header drag handler stops the click, which used to leave the card unselected
    // ---- Ctrl+C / Ctrl+V on figures: paste a linked copy (its own card showing the original's live data; the original and its
    // connections are untouched, and deleting the copy never deletes the original) ----
    var clip = null, mouseAt = null, LINKABLE = { figure: 1, chart: 1 };
    window.addEventListener('mousemove', function (e) { mouseAt = { x: e.clientX, y: e.clientY }; }, true);
    window.addEventListener('keydown', function (e) {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.key !== 'c' && e.key !== 'C')) return;
      var tg = e.target; if (tg && (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) || tg.isContentEditable || (tg.closest && tg.closest('.nd-term')))) return;
      if (String(window.getSelection ? window.getSelection() : '').trim() || view.offsetParent === null) return; // copying selected text: leave it alone
      var els = (lastS && lastS.elements) || [], picked = Object.keys(sel).filter(function (k) { return k[0] === 'e'; }).map(function (k) { return els.filter(function (x) { return x.id === k.slice(2); })[0]; }).filter(function (x) { return x && LINKABLE[x.kind]; });
      if (!picked.length) return;
      e.preventDefault();
      var marker = 'Asterris figure' + (picked.length > 1 ? 's' : '') + ': ' + picked.map(function (x) { return x.title || 'Figure'; }).join(', ') + ' (paste on the canvas for a linked copy)';
      clip = { marker: marker, items: JSON.parse(JSON.stringify(picked)) };
      post_({ type: 'clipboardWrite', text: marker });
      if (window.AsterisToast) AsterisToast('Copied ' + (picked.length > 1 ? picked.length + ' figures' : '“' + (picked[0].title || 'Figure') + '”') + ' — Ctrl+V pastes a linked copy');
    }, true);
    window.addEventListener('paste', function (e) {
      if (!clip || view.offsetParent === null) return;
      var tg = e.target; if (tg && (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) || tg.isContentEditable)) return;
      var txt = e.clipboardData ? e.clipboardData.getData('text/plain') : ''; if (txt !== clip.marker) return; // something else was copied since
      e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation();
      var items = clip.items, x0 = Math.min.apply(null, items.map(function (x) { return x.x; })), y0 = Math.min.apply(null, items.map(function (x) { return x.y; }));
      var vr = view.getBoundingClientRect(), m = mouseAt && mouseAt.x >= vr.left && mouseAt.x <= vr.right && mouseAt.y >= vr.top && mouseAt.y <= vr.bottom ? AsterisToWorld(mouseAt.x, mouseAt.y) : null;
      var dx = m ? Math.round(m.x - x0) : 40, dy = m ? Math.round(m.y - y0) : 40, board = window.AsterisBoard ? AsterisBoard() : 'main'; sel = {};
      items.forEach(function (o) {
        var cur = ((lastS && lastS.elements) || []).filter(function (x) { return x.id === o.id; })[0] || o, cfg = Object.assign({}, cur.config || {});
        delete cfg.targets; delete cfg.frozen; cfg.linkOf = cfg.linkOf || cur.id; // a copy of a copy follows the same original
        var id = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, '');
        var title = String(cur.title || 'Figure').replace(/ \(linked\)$/, '') + ' (linked)';
        post_({ type: 'elementUpsert', element: { id: id, kind: cur.kind, boardId: board, title: title, x: cur.x + dx, y: cur.y + dy, w: cur.w, h: cur.h, workerId: null, config: cfg, data: cur.data == null ? null : JSON.parse(JSON.stringify(cur.data)) } });
        sel['e:' + id] = 1;
      });
      setTimeout(paintSel, 600);
    }, true);
    window.addEventListener('mousedown', function (e) { if (!e.shiftKey && !(menu && menu.contains(e.target)) && !(e.target.closest && e.target.closest('.nd,.cv-card')) && view.contains(e.target) && e.button === 0) { sel = {}; paintSel(); } });
    view.addEventListener('contextmenu', function (e) {
      e.preventDefault(); closeMenu();
      var hit = e.target.closest && e.target.closest('.nd,.cv-card'), hk = hit && ((hit.classList.contains('nd') ? 'w:' : 'e:') + hit.dataset.id);
      if (hk && !sel[hk]) { sel = {}; sel[hk] = 1; paintSel(); }
      if (Object.keys(sel).length > 1 || hk) return selMenu(e);
      var w = AsterisToWorld(e.clientX, e.clientY);
      menu = mk('div', 'nd-menu'); menu.style.left = e.clientX + 'px'; menu.style.top = e.clientY + 'px';
      function item(label, fn, cls) { var b = mk('div', 'nd-mi' + (cls ? ' ' + cls : '')), m2 = /^(\S) (.*)$/.exec(label); b.append(mk('span', 'nd-ic', m2 ? m2[1] : ''), m2 ? m2[2] : label); b.onclick = function () { closeMenu(); fn(); }; menu.appendChild(b); }
      function sep() { menu.appendChild(mk('div', 'nd-sep')); }
      item('＋ New worker here', function () { post_({ type: 'newWorker', x: Math.round(w.x - 180), y: Math.round(w.y - 20) }); });
      sep();
      // placed where the menu was opened, in one click
      [['figure', 'Figure'], ['browser', 'Browser'], ['note', 'Note'], ['clock', 'Clock'], ['instruct', 'Instructions'], ['folder', 'Folder'], ['group', 'Group']].forEach(function (k) { item('＋ ' + k[1], function () { AsterisAddAt(k[0], w.x, w.y); }); });
      sep();
      item('＋ File…', function () { post_({ type: 'pickFile', x: Math.round(w.x), y: Math.round(w.y), board: window.AsterisBoard() }); });
      var cx = e.clientX, cy = e.clientY;
      item('⧉ Insert canvas…', function () { menu = AsterisNest.insertMenu(cx, cy, w); });
      document.body.appendChild(menu);
      var box = menu.getBoundingClientRect(); // keep a menu opened near an edge inside the window
      menu.style.left = Math.max(4, Math.min(cx, window.innerWidth - box.width - 4)) + 'px'; menu.style.top = Math.max(4, Math.min(cy, window.innerHeight - box.height - 4)) + 'px';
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
  var selT = 0, selSent = '';
  // only when it changes: every message makes the backend send the canvas again, and this runs on every redraw
  function postSel() { clearTimeout(selT); selT = setTimeout(function () { var ids = Object.keys(sel), k = ids.join(); if (k === selSent) return; selSent = k; post_({ type: 'selection', ids: ids }); }, 150); }
  function paintSel() {
    postSel();
    document.querySelectorAll('.nd').forEach(function (n) { n.classList.toggle('multi', !!sel['w:' + n.dataset.id]); });
    document.querySelectorAll('.cv-card').forEach(function (n) { n.classList.toggle('multi', !!sel['e:' + n.dataset.id]); });
  }
  function selMenu(e) {
    var keys = Object.keys(sel), ws = keys.filter(function (k) { return k[0] === 'w'; }).map(function (k) { return k.slice(2); }),
        es = keys.filter(function (k) { return k[0] === 'e'; }).map(function (k) { return k.slice(2); });
    var m = mk('div', 'nd-menu'); m.style.left = e.clientX + 'px'; m.style.top = e.clientY + 'px';
    m.appendChild(mk('div', 'nd-mh', keys.length + ' selected (' + ws.length + (ws.length === 1 ? ' worker, ' : ' workers, ') + es.length + (es.length === 1 ? ' card)' : ' cards)')));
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
    function item(label, fn, cls) { var b = mk('div', 'nd-mi' + (cls ? ' ' + cls : '')), m2 = /^(\S) (.*)$/.exec(label); b.append(mk('span', 'nd-ic', m2 ? m2[1] : ''), m2 ? m2[2] : label); b.onclick = function () { closeMenu(); fn(); }; m.appendChild(b); }
    var at = { x: e.clientX, y: e.clientY };
    // inside a group box the right-click lands on the box: offer to put a canvas there
    var box = es.length === 1 && !ws.length && lastS && (lastS.elements || []).filter(function (x) { return x.id === es[0] && x.kind === 'group'; })[0];
    if (box) { var spot = AsterisToWorld(at.x, at.y); item('⧉ Insert canvas…', function () { menu = AsterisNest.insertMenu(at.x, at.y, spot); }); }
    item('\u25d0 Colours and look\u2026', function () { if (window.AsterisLook) AsterisLook.open(keys.map(function (k) { return { kind: k[0], id: k.slice(2) }; }), at.x, at.y); });
    if (ws.length > 1) {
      item('⇄ Link these workers', function () { for (var i = 0; i < ws.length; i++) for (var j = i + 1; j < ws.length; j++) post_({ type: 'link', from: ws[i], to: ws[j] }); });
    }
    ((lastS && lastS.boards) || []).filter(function (b) { return b.id !== lastS.activeBoard; }).forEach(function (b) {
      item('↦ Move to canvas: ' + b.name, function () { post_({ type: 'moveToBoard', ids: keys, board: b.id }); sel = {}; paintSel(); });
    });
    // deleting only ever happens when this item is clicked (it used to run while the menu was being built)
    item('Clear selection', function () { sel = {}; paintSel(); });
    m.appendChild(mk('div', 'nd-sep'));
    item('✕ Delete ' + (keys.length > 1 ? keys.length + ' selected' : ws.length ? 'worker' : 'card'), function () { delSel(); }, 'danger'); // destructive: last, apart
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
  // ---- pasting into a worker's message box ----
  // Text from web pages / Word / PDFs / terminals: plain text only, normalised line breaks and spaces, no escape codes.
  var CC = String.fromCharCode, RX_ZW = new RegExp('[' + CC(0x200b, 0x2060, 0xfeff) + ']', 'g'), RX_NB = new RegExp('[' + CC(0xa0, 0x2007, 0x202f) + ']', 'g'),
    RX_LB = new RegExp('\\r\\n?|[' + CC(0x2028, 0x2029, 0x85, 0x0b, 0x0c) + ']', 'g'), RX_ESC = new RegExp(CC(27) + '(\\[[0-?]*[ -/]*[@-~]|\\][^' + CC(7, 27) + ']*(' + CC(7) + '|' + CC(27) + '\\\\)?)', 'g'),
    RX_CTL = new RegExp('[' + CC(0) + '-' + CC(8) + CC(14) + '-' + CC(31) + CC(127) + ']', 'g');
  function cleanText(t) { return String(t || '').replace(RX_ESC, '').replace(RX_LB, '\n').replace(RX_NB, ' ').replace(RX_ZW, '').replace(RX_CTL, '').replace(/[ \t]+$/gm, ''); }
  // what a sent message is compared by (the transcript may wrap pastes in <pasted_content> and carries Asterris' appended notes)
  function msgKey(s) { return cleanText(String(s || '').replace(/<\/?pasted_content[^>]*>/g, '')).split('\n\n[Asterris]')[0].replace(/\s+/g, ' ').trim(); }
  function insertText(ta, t) {
    ta.focus(); var ok = false; try { ok = document.execCommand('insertText', false, t); } catch (e) { } // keeps Ctrl+Z working
    if (!ok) { var s = ta.selectionStart, e2 = ta.selectionEnd; ta.setRangeText(t, s, e2, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
  }
  // Images and documents: uploaded into the worker's bus folder (all agents can read it) and named in the message on send.
  var ATT_MAX = 30 * 1024 * 1024;
  function attachFile(nd, f) {
    if (!f) return; if (f.size > ATT_MAX) { if (window.AsterisToast) AsterisToast(f.name + ' is over 30 MB'); return; }
    var ref = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), isImg = /^image\//.test(f.type);
    var name = f.name && f.name !== 'image.png' ? f.name : (isImg ? 'pasted-image.' + ((f.type.split('/')[1] || 'png').replace(/\W.*/, '')) : 'pasted-file');
    var a = { ref: ref, name: name, path: '', chip: mk('span', 'nd-chip up') }, x = mk('button', null, '×');
    a.chip.title = name; a.chip.append(mk('span', 'nd-chip-ic', isImg ? '\u{1F5BC}' : '\u{1F4C4}'), mk('span', 'nd-chip-nm', name), x);
    if (isImg) { var u = URL.createObjectURL(f), im = mk('img'); im.src = u; im.onload = function () { URL.revokeObjectURL(u); }; a.chip.replaceChild(im, a.chip.firstChild); }
    x.title = 'Remove'; x.onmousedown = function (e) { e.stopPropagation(); };
    x.onclick = function () { nd.att = nd.att.filter(function (y) { return y !== a; }); a.chip.remove(); paintAtt(nd); };
    (nd.att = nd.att || []).push(a); nd.attRow.appendChild(a.chip); paintAtt(nd);
    var rd = new FileReader();
    rd.onload = function () { var s = String(rd.result || ''), i = s.indexOf(','); post_({ type: 'attach', id: nd.id, ref: ref, name: name, data: i >= 0 ? s.slice(i + 1) : '' }); };
    rd.onerror = function () { a.err = true; a.chip.classList.add('bad'); a.chip.title = 'Could not read ' + name; };
    rd.readAsDataURL(f);
  }
  function paintAtt(nd) { nd.attRow.style.display = nd.att && nd.att.length ? '' : 'none'; }
  function onPaste(nd, e) {
    var cd = e.clipboardData; if (!cd) return;
    var txt = cd.getData('text/plain'), files = [].slice.call(cd.files || []);
    // Office / browsers put a picture of the selection on the clipboard next to the text: text wins when there is any
    if (files.length && !(txt && txt.trim())) { e.preventDefault(); files.forEach(function (f) { attachFile(nd, f); }); return; }
    if (!txt) { var h = cd.getData('text/html'); if (h) { try { txt = new DOMParser().parseFromString(h, 'text/html').body.textContent; } catch (x) { } } }
    if (!txt) return;
    e.preventDefault(); insertText(nd.ta, cleanText(txt));
  }
  // ---- conversation history: the state carries a worker's latest turns (numbered by i); every turn seen is kept here, and older
  // ones are fetched from the backend as the chat is scrolled to the top, so it scrolls back to the start of the conversation ----
  function cacheChat(n, w) {
    var ch = w.chat || [], sid = (w.sessionId || '') + '|' + (w.agent || 'claude');
    if (!n.hist || n.hist.sid !== sid) n.hist = { sid: sid, list: [], from: 0 };
    var h = n.hist; h.from = Math.max(h.from, w.chatFrom || 0); // the oldest turn the backend still has (or where a fetch found the start)
    if (!ch.length || ch[0].i == null) { if (ch.length || !h.list.length) h.list = ch.slice(); return; }
    var L = h.list, lo = L.length ? L[0].i : 0, hi = L.length ? L[L.length - 1].i : -1;
    if (!L.length || ch[0].i > hi + 1 || ch[ch.length - 1].i < lo) { h.list = ch.slice(); return; } // nothing to join onto
    var cut = Math.max(0, ch[0].i - lo);
    if (cut < L.length && L[cut].text !== ch[0].text) { h.list = ch.slice(); return; } // the transcript was rewritten: start over
    h.list = L.slice(0, cut).concat(ch);
  }
  function moreChat(n) { var h = n.hist; return !!(h && h.list.length && h.list[0].i != null && h.list[0].i > h.from); }
  function loadOlder(n) {
    var h = n.hist; if (!moreChat(n) || h.loading > Date.now()) return;
    h.loading = Date.now() + 4000; post_({ type: 'chatOlder', id: n.id, before: h.list[0].i, n: 150 });
    if (n.w) renderChat(n, n.w);
  }
  function entriesOf(n, w) {
    var out = [], run = null, chat = (n.hist && n.hist.list) || w.chat || [];
    if (chat.length && chat[0].i != null) out.push({ k: 'top', text: moreChat(n) ? (n.hist.loading > Date.now() ? 'Loading earlier messages…' : '↑ Earlier messages') : 'Start of the conversation' });
    chat.forEach(function (m) {
      if (m.role === 'tool') { if (!run) { run = { k: 'tools', items: [] }; out.push(run); } run.items.push(String(m.text || '')); }
      else { run = null; out.push({ k: m.role === 'user' ? 'user' : 'asst', text: String(m.text || '') }); }
    });
    var pend = n.pending = (n.pending || []).filter(function (p) {
      var cnt = chat.filter(function (m) { return m.role === 'user' && msgKey(m.text) === msgKey(p.text); }).length;
      return cnt <= p.base && (Date.now() - p.t < 90000 || w.queue > 0); // kept while it is still queued, however long that takes
    });
    // still queued a few seconds on: say what it's waiting for, and offer to send it right away
    var st = String(w.state || '').toLowerCase(), why = st === 'needsinput' ? 'the worker is waiting on a question' : st === 'busy' ? 'the worker is busy' : 'the worker isn’t ready (' + st + ')';
    pend.forEach(function (p) { out.push({ k: 'user', text: p.text, sending: true, to: p.to, delivered: p.delivered, stuck: w.queue > 0 && Date.now() - p.t > 4000 && st !== 'idle' ? why : '' }); });
    if (String(w.state).toLowerCase() === 'busy') out.push({ k: 'think' });
    return out;
  }
  function entryEl(e, n) {
    var d;
    if (e.k === 'top') { d = mk('div', 'nc-top', e.text); if (/Earlier/.test(e.text) && n) { d.classList.add('more'); d.onclick = function () { loadOlder(n); }; } return d; }
    var tm = e.k === 'user' && /^\s*(?:<pasted_content[^>]*>\s*)?\[Asterris \u00b7 ([^\]]+)\]/.exec(e.text);
    if (tm) { d = mk('div', 'nc-task'); d.appendChild(mk('i', 'nd-spin still')); var said = tm[1] === 'Clock' ? e.text.slice(e.text.indexOf(tm[0]) + tm[0].length).replace(/<\/pasted_content[^>]*>/g, '').replace(/\s+/g, ' ').trim() : ''; d.appendChild(mk('span', null, tm[1] + (said ? ': ' + said.slice(0, 120) : ''))); d.title = e.text.slice(0, 1500); } // a setup moment kept in the history
    else if (e.k === 'user' && /^\s*(<pasted_content[^>]*>\s*)?\[Asterris[ \]]/.test(e.text)) { d = mk('div', 'nc-auto', '\u2699 ' + autoNote(e.text)); d.title = e.text.slice(0, 1500); }
    else if (e.k === 'user') {
      d = mk('div', 'nc-msg nc-user');
      var am = /\n\n\[Asterris\] Attached files[^\n]*\n((?:- [^\n]+\n?)+)/.exec(e.text), atts = am ? am[1].trim().split('\n').map(function (l) { return l.slice(2).split(/[\\/]/).pop().replace(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-/, ''); }) : [];
      var mcut = e.text.indexOf('\n\n[Asterris]'); if (mcut >= 0) e = { k: e.k, text: e.text.slice(0, mcut), sending: e.sending, stuck: e.stuck, to: e.to, delivered: e.delivered };
      var cut = e.text.indexOf('[Canvas elements referenced above]'), shown = cut >= 0 ? e.text.slice(0, cut).trim() : e.text;
      d.innerHTML = md(shown).replace(/(@(?:&quot;.+?&quot;|"[^"<]+"|[\w\-.]+))/g, '<span class="mn-done">$1</span>');
      if (atts.length) { var ar = mk('div', 'nc-refs'); atts.forEach(function (a) { ar.appendChild(mk('span', 'nc-ref', '\u{1F4CE} ' + a)); }); d.appendChild(ar); }
      if (cut >= 0) { var refs = mk('div', 'nc-refs'), rx = /^- @(.+?): canvas (\w+)/gm, mm; while ((mm = rx.exec(e.text.slice(cut)))) refs.appendChild(mk('span', 'nc-ref', '\u29C9 ' + mm[1] + ' (' + mm[2] + ')')); if (refs.children.length) d.appendChild(refs); } if (e.sending) {
        var sd = mk('div', 'nc-sending', e.stuck ? 'queued \u2014 ' + e.stuck + ' ' : e.to ? (e.delivered ? 'delivered to ' + e.to : 'sending to ' + e.to + '\u2026') : 'sending\u2026');
        if (e.stuck && n) { var now = mk('button', 'nc-sendnow', 'Send now'); now.title = 'Type it into the worker right away, without waiting'; now.onmousedown = function (ev) { ev.stopPropagation(); }; now.onclick = function () { post_({ type: 'sendNow', id: n.id }); }; sd.appendChild(now); }
        d.appendChild(sd);
      } }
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
  // Workers always show their full text, whatever the zoom (the old light/medium overviews were removed).
  function VS() { return (lastS && lastS.settings) || {}; } // view settings (Settings > Canvas view)
  function num(v, d) { v = +v; return isFinite(v) && v > 0 ? v : d; }
  function puckVars(el, w, h) { // scale to PW x PH; the corner radius is set before scaling, so it is pre-stretched to stay round
    if (!w || !h) return; var sx = PW / w, sy = PH / h;
    el.style.setProperty('--pkx', sx.toFixed(4)); el.style.setProperty('--pky', sy.toFixed(4));
    el.style.setProperty('--pkr', (PR / sx).toFixed(1) + 'px / ' + (PR / sy).toFixed(1) + 'px');
  }
  function fillTick() {
    var cv = document.querySelector('.cv-view'), vr = cv && cv.getBoundingClientRect(); if (!vr || !vr.width || !vr.height) return;
    // each block's scale to become a puck
    for (var pid in nodes) { var s0 = sz[pid] || { w: NW, h: NH }; puckVars(nodes[pid].root, s0.w, s0.h); }
    document.querySelectorAll('.cv-card').forEach(function (c) { puckVars(c, parseFloat(c.style.width) || c.offsetWidth, parseFloat(c.style.height) || c.offsetHeight); });
  }
  setInterval(fillTick, 200);
  // a queued message's "waiting" note depends on time, and a worker sitting on a question sends no updates: refresh those chats
  setInterval(function () { for (var id in nodes) { var n = nodes[id]; if (n.w && n.pending && n.pending.length && n.chat.offsetParent) renderChat(n, n.w); } }, 2000);

  function applyView(nd, v) {
    if (nd.view === v && nd.vwSet) return;
    var swap = nd.vwSet; nd.view = v; nd.vwSet = true;
    nd.vw.style.setProperty('--lvl', v === 'light' ? 0.34 : v === 'medium' ? 0.67 : 1);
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
      if (e.k === 'user') out.push({ k: 'user', text: clip(plain(e.text), 140), sending: e.sending, stuck: e.stuck, to: e.to, delivered: e.delivered });
      else out.push(e);
    });
    return out;
  }
  // agent dropdown (installed agents from the machine scan) + that agent's models; effort/ultracode only for Claude Code
  var AG_FALLBACK = [{ id: 'claude', label: 'Claude Code', installed: true, models: [['', 'default'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']], efforts: true, effortValues: ['low', 'medium', 'high', 'xhigh', 'max'] }];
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
    n.eff.textContent = ''; [''].concat(a.effortValues || []).forEach(function (v) { var op = mk('option', null, v || 'effort'); op.value = v; n.eff.appendChild(op); });
    n.eff.value = w.effort || '';
    n.effRow.style.display = a.efforts ? '' : 'none';
    n.ultRow.style.display = a.id === 'claude' ? '' : 'none';
    n.autRow.style.display = a.autoMode || a.id === 'claude' ? '' : 'none';
    n.au.textContent = ''; (a.auths || [['subscription', 'Subscription', '']]).forEach(function (o) {
      var missing = o[2] && !(keys[o[2]] && keys[o[2]].saved), op = mk('option', null, o[1] + (missing ? ' (add key…)' : ''));
      op.value = o[0]; if (missing) { op.dataset.missing = '1'; op.dataset.provider = o[2]; } n.au.appendChild(op);
    });
    n.au.value = w.auth || 'subscription';
    n.root.classList.toggle('agent-other', cur !== 'claude');
  }
  function esig(e) { return e.k + '|' + (e.text || '') + '|' + (e.sending ? 1 : 0) + '|' + (e.stuck || '') + '|' + (e.delivered ? 1 : 0) + '|' + (e.items ? e.items.join('\n') : ''); }
  // off screen, a chat has no height to measure (content-visibility): updates wait until it's back (wake)
  function asleep(n) { return n.root.classList.contains('off'); }
  function paintOut(n, txt) { if (n.txt === txt) return; var o = n.out, bottom = o.scrollTop + o.clientHeight >= o.scrollHeight - 24; o.textContent = txt; n.txt = txt; if (bottom) o.scrollTop = o.scrollHeight; }
  function renderChat(n, w) {
    if (asleep(n)) { n.stale = true; return; }
    var c = n.chat, ents = viewEntries(entriesOf(n, w), n.view || 'full'), bottom = c.scrollTop + c.clientHeight >= c.scrollHeight - 30, old = n.ents || [], i = 0;
    while (i < ents.length && i < old.length && old[i] === esig(ents[i])) i++;
    if (i === ents.length && i === old.length) return;
    var keep = n.prepend; n.prepend = null; // older turns were just added above: keep what is on screen where it is
    while (c.childNodes.length > i) c.removeChild(c.lastChild);
    n.ents = old.slice(0, i);
    for (; i < ents.length; i++) { c.appendChild(entryEl(ents[i], n)); n.ents.push(esig(ents[i])); }
    if (keep) c.scrollTop = keep.t + (c.scrollHeight - keep.h);
    else if (bottom || n.fresh) { c.scrollTop = c.scrollHeight; n.fresh = false; }
    if (c.scrollHeight <= c.clientHeight + 4 && moreChat(n)) setTimeout(function () { loadOlder(n); }, 0); // no scrollbar yet: fetch more right away
  }
  function renderDialog(n, w) {
    // introductions run by themselves: no choice menu, just an overlay on the message box
    // start-up, auto-answered trust prompts and introductions also run by themselves: plain status text, never options
    var prep = w.prep || (w.introducing ? 'Introducing workers…' : ''), intro = !!prep; n.root.classList.toggle('introing', intro);
    // shown as a small task line under the chat (a thin spinning ring + the text), not over the message box
    if (intro && !n.prepRow) { n.prepRow = mk('div', 'nd-prep'); n.prepRow.appendChild(mk('i', 'nd-spin')); n.prepRow.appendChild(mk('span', null, prep)); n.chat.after(n.prepRow); }
    if (intro && n.prepRow.lastChild.textContent !== prep) n.prepRow.lastChild.textContent = prep;
    var d = intro ? null : w.dialog, sig = d ? JSON.stringify(d) : '';
    if (n.dsig === sig) return; n.dsig = sig; var p = n.dlg;
    n.root.classList.toggle('dlgon', !!d);
    if (!d) { p.textContent = ''; n.dlgShape = ''; p.style.display = 'none'; return; }
    p.style.display = ''; p.className = 'nd-dlg k-' + (d.kind || 'menu') + (n.picking > Date.now() ? ' picking' : '');
    // The menu is rebuilt only when its question or options change. A moving highlight (or a spinner elsewhere on the screen)
    // just updates classes, so a click is never lost to a rebuild between mouse down and up. Options act on mouse down.
    var labels = (d.options || []).map(function (o) { return o.label; }), shape = JSON.stringify([d.title, d.body, labels]);
    if (n.dlgShape !== shape) {
      n.dlgShape = shape; p.textContent = ''; n.picking = 0; p.classList.remove('picking'); // a new question / the submit screen: clickable straight away
      p.appendChild(mk('div', 'dlg-title', d.title || 'Claude needs a choice'));
      if (d.body) p.appendChild(mk('div', 'dlg-body', d.body));
      var ol = mk('div', 'dlg-opts'); n.dlgBtns = [];
      labels.forEach(function (label, i) {
        var b = mk('button', 'dlg-opt', (i + 1) + '. ' + label);
        b.onmousedown = function (e) {
          e.stopPropagation(); if (e.button !== 0) return; e.preventDefault();
          if (n.picking > Date.now()) return; // already answering this menu
          n.picking = Date.now() + 2500; p.classList.add('picking'); b.classList.add('chosen');
          post_({ type: 'choose', id: n.id, index: String(i) });
        };
        ol.appendChild(b); n.dlgBtns.push(b);
      });
      p.appendChild(ol);
      var es = mk('button', 'dlg-esc', 'Esc \u00B7 cancel');
      es.onmousedown = function (e) { e.stopPropagation(); if (e.button !== 0) return; e.preventDefault(); post_({ type: 'input', id: n.id, data: '\x1b' }); };
      p.appendChild(es);
    }
    (d.options || []).forEach(function (o, i) { var b = n.dlgBtns[i]; if (b) b.classList.toggle('sel', !!o.selected); });
  }
  // Classic terminal view: a real terminal (xterm.js) on the worker's own session. Keystrokes go straight to the agent's pty;
  // the backend streams its raw output here after a snapshot of the current screen + scrollback. Per worker, remembered (w.termView).
  function termTheme(nd) {
    var cs = getComputedStyle(nd.root), g = function (k, d) { return (cs.getPropertyValue(k) || '').trim() || d; };
    return { background: g('--term', '#0a0a0e'), foreground: g('--text', '#e6e6ee'), cursor: g('--accent', '#0d99ff'), cursorAccent: g('--term', '#0a0a0e'), selectionBackground: 'rgba(127,127,127,.4)' };
  }
  function termFit(nd) {
    if (!nd.xt || !nd.box.offsetWidth || !nd.box.offsetHeight) return;
    var d = nd.fa.proposeDimensions(); if (!d || !d.cols || !d.rows) return;
    var c = Math.max(40, Math.min(400, d.cols)), r = Math.max(10, Math.min(200, d.rows)); // same limits as the backend
    if (c !== nd.xt.cols || r !== nd.xt.rows) nd.xt.resize(c, r);
    if (c !== nd.sentC || r !== nd.sentR) { nd.sentC = c; nd.sentR = r; post_({ type: 'termResize', id: nd.id, cols: c, rows: r }); }
  }
  // xterm works out which character the mouse is on from the terminal's unscaled size, so on a zoomed canvas it picks the wrong
  // one. Put the pointer back into the terminal's own scale before it reads it, from the press until the button is let go.
  var termDrag = null;
  ['mousedown', 'mousemove', 'mouseup'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (type === 'mousemove' && !(e.buttons & 1)) termDrag = null;
      var box = e.target.closest && e.target.closest('.nd-term'), s = (type !== 'mousedown' && termDrag) || (box && box.querySelector('.xterm-screen'));
      if (type === 'mousedown') termDrag = e.button === 0 ? s : null;
      if (type === 'mouseup') termDrag = null;
      if (!s || !s.offsetWidth || e.ctrlKey || e.metaKey) return; // Ctrl drags pan the canvas and need the real position
      var r = s.getBoundingClientRect(), f = r.width / s.offsetWidth; if (Math.abs(f - 1) < 0.01) return;
      Object.defineProperty(e, 'clientX', { configurable: true, value: r.left + (e.clientX - r.left) / f });
      Object.defineProperty(e, 'clientY', { configurable: true, value: r.top + (e.clientY - r.top) / f });
    }, true);
  });
  function termOpen(nd) {
    if (nd.xt || !window.Terminal || !window.FitAddon) return; // xterm missing: the plain-text raw view is the fallback
    var box = mk('div', 'nd-term'), id = nd.id; nd.root.insertBefore(box, nd.dlg); nd.box = box;
    var xt = new Terminal({ fontFamily: 'Consolas, "Cascadia Mono", Menlo, monospace', fontSize: 12, scrollback: 10000, cursorBlink: true, theme: termTheme(nd) });
    var fa = new FitAddon.FitAddon(); xt.loadAddon(fa); xt.open(box);
    nd.xt = xt; nd.fa = fa; nd.xtReady = false; nd.thSig = '';
    xt.onData(function (d) { post_({ type: 'input', id: id, data: d }); });
    xt.onBinary(function (d) { post_({ type: 'input', id: id, data: d }); });
    // Ctrl+C copies when text is selected (otherwise it interrupts, as in any terminal); Ctrl+Shift+C always copies
    xt.attachCustomKeyEventHandler(function (e) {
      if (e.type === 'keydown' && e.ctrlKey && (e.key === 'c' || e.key === 'C') && (e.shiftKey || xt.hasSelection())) {
        var s = xt.getSelection(); if (s) { try { navigator.clipboard.writeText(s); } catch (x) { } xt.clearSelection(); } return false;
      }
      return true;
    });
    // keep the canvas from zooming / handling shortcuts while the terminal has them
    box.addEventListener('wheel', function (e) { e.stopPropagation(); });
    box.addEventListener('keydown', function (e) { e.stopPropagation(); });
    box.addEventListener('mousedown', function (e) { if (e.button === 0) e.stopPropagation(); post_({ type: 'select', id: id }); });
    var ft = 0; nd.ro = window.ResizeObserver ? new ResizeObserver(function () { clearTimeout(ft); ft = setTimeout(function () { termFit(nd); }, 60); }) : null;
    if (nd.ro) nd.ro.observe(box);
    post_({ type: 'termAttach', id: id }); setTimeout(function () { termFit(nd); }, 0);
  }
  function termClose(nd) {
    if (!nd.xt) return;
    try { nd.ro && nd.ro.disconnect(); nd.xt.dispose(); } catch (e) { }
    nd.box.remove(); nd.xt = nd.fa = nd.box = nd.ro = null; nd.xtReady = false; nd.sentC = nd.sentR = 0;
  }
  function setMode(n, m) {
    n.mode = m; n.tg.classList.toggle('on', m === 'raw');
    if (m === 'raw') termOpen(n); else termClose(n);
    n.root.classList.toggle('termview', !!n.xt);
  }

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
        back.style.color = 'var(--text)';
        ta.style.background = 'transparent'; ta.style.border = '0'; ta.style.color = 'transparent'; ta.style.caretColor = 'var(--text)'; ta.style.width = '100%'; ta.style.position = 'relative';
        ta.addEventListener('scroll', function () { back.scrollTop = ta.scrollTop; });
        setInterval(function () { if (ta.value !== lastVal) paint(); }, 250);
        // full screen and a narrower window give the box another font, padding or width: follow without waiting to be typed in
        if (window.ResizeObserver) {
          var wide = ta.clientWidth;
          new ResizeObserver(function () { requestAnimationFrame(function () {
            if (!ta.clientWidth) return; // not on screen
            if (wide !== ta.clientWidth) { wide = ta.clientWidth; ta.style.height = ''; if (ta.value) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; } } // lines break elsewhere now
            paint();
          }); }).observe(ta);
        }
        paint();
        if (hadFocus) { ta.focus(); try { ta.setSelectionRange(selS, selE); } catch (e) { } } // moving the textarea into the wrapper drops focus
      }
      function clearHl() { document.querySelectorAll('.mn-sel,.mn-ref').forEach(function (n) { n.classList.remove('mn-sel', 'mn-ref'); }); }
      function cardOf(e) { return e && document.querySelector('.cv-card[data-id="' + e.id + '"]'); }
      // what you read is this copy behind the see-through textarea, so it takes the textarea's measure each time it is drawn
      function fit() {
        var cs = getComputedStyle(ta);
        ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].forEach(function (k) { if (back.style[k] !== cs[k]) back.style[k] = cs[k]; });
      }
      function paint() {
        ensureWrap(); if (!back) return; fit();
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
      ta.addEventListener('focus', function () { paint(); });
      ta.addEventListener('keyup', function () { if (ta.value !== lastVal) paint(); }); // Enter clears the box without an input event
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
    var tg = mk('button', 'nd-tg', '>_'); tg.title = 'Classic terminal view: the worker\u2019s real terminal, type straight into it. Click again for the chat view.'; tg.onmousedown = function (e) { e.stopPropagation(); };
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
    ult.textContent = 'off'; ult.onclick = function () { var on = !ult.classList.contains('on'); ult.classList.toggle('on', on); ult.textContent = on ? 'on' : 'off'; pushAgent(on); };
    // auto mode: the agent runs tools and edits without stopping to ask (restarts the session, keeps the conversation)
    var aut = mk('button', 'nd-ult nd-auto', 'off'); aut.title = 'Auto mode: the worker acts without asking for approval first. Restarts the session, keeps the conversation.';
    aut.onmousedown = function (e) { e.stopPropagation(); };
    aut.onclick = function () { var on = !aut.classList.contains('on'); aut.classList.toggle('on', on); aut.textContent = on ? 'on' : 'off'; var nd = nodes[id]; if (nd) nd.agentHold = Date.now() + 4000; post_({ type: 'setAgent', id: id, autoMode: on }); };
    // all of the worker's settings live behind one ⋯ button, so the header stays clean
    var more = mk('button', 'nd-more', '⋯'); more.title = 'Worker settings';
    var set = mk('div', 'nd-set'); set.style.display = 'none';
    function row(label, ctl) { var r = mk('div', 'nd-set-row'); r.append(mk('span', 'nd-set-lbl', label), ctl); set.appendChild(r); return r; }
    row('Agent', agt); row('Model', mdl); var effRow = row('Effort', eff); row('Sign-in', au); var ultRow = row('Ultracode', ult); var autRow = row('Auto mode', aut);
    var lk = mk('button', 'nd-ult', 'colours\u2026'); lk.onclick = function (e) { closeSet(); if (window.AsterisLook) AsterisLook.open([{ kind: 'w', id: id }], e.clientX - 260, e.clientY); }; row('Look', lk);
    var rs = mk('button', 'nd-ult', 'restart'); rs.title = 'Restart the agent in this worker. The conversation is kept.'; rs.onclick = function () { closeSet(); post_({ type: 'restart', id: id }); }; row('Session', rs);
    set.onmousedown = function (e) { e.stopPropagation(); };
    function closeSet(e) { if (e && (set.contains(e.target) || more.contains(e.target))) return; set.style.display = 'none'; more.classList.remove('on'); document.removeEventListener('mousedown', closeSet, true); }
    more.onmousedown = function (e) { e.stopPropagation(); };
    more.onclick = function () {
      if (set.style.display !== 'none') { closeSet(); return; }
      set.style.display = ''; more.classList.add('on'); document.addEventListener('mousedown', closeSet, true);
    };
    // how much of the screen this worker fills; that decides how much of each reply it shows (zoom in for more)
    var vw = mk('span'); vw.style.display = 'none'; // detail level follows how much of the screen the worker fills
    head.append(dot, name, st, vw, more, tg); // key buttons intentionally not shown (the terminal view takes keys directly)
    var out = mk('pre', 'nd-out'), chat = mk('div', 'nd-chat'), dlg = mk('div', 'nd-dlg'), inRow = mk('div', 'nd-in'), ta = mk('textarea'), go = mk('button', null, '➤');
    ta.rows = 1; ta.placeholder = 'Message ' + (w.name || 'worker') + '…'; ta.spellcheck = false;
    function sendIt() {
      var v = cleanText(ta.value).trim(), nd = nodes[id], att = (nd && nd.att) || [];
      if (att.some(function (a) { return !a.path && !a.err; })) { if (window.AsterisToast) AsterisToast('Still attaching…'); return; }
      var files = att.filter(function (a) { return a.path; }).map(function (a) { return a.path; });
      if (!v && !files.length) return;
      if (!v) v = 'Have a look at the attached file' + (files.length > 1 ? 's.' : '.'); // same default the backend would use
      var rm = nd && nd.w && nd.w.remote, ref = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      if (rm && !rm.live) { if (window.AsterisToast) AsterisToast('Not sent. ' + rm.note); return; } // what was typed stays in the box
      if (nd) {
        var shown = v + (files.length ? '\n\n[Asterris] Attached files:\n' + files.map(function (f) { return '- ' + f; }).join('\n') : '');
        var base = (nd.lastChat || []).filter(function (m) { return m.role === 'user' && msgKey(m.text) === msgKey(shown); }).length;
        (nd.pending = nd.pending || []).push({ text: shown, base: base, t: Date.now(), ref: ref, to: rm ? rm.host : '' }); nd.fresh = true; // (`to` only labels the sending note)
        nd.att = []; nd.attRow.textContent = ''; paintAtt(nd); if (nd.w) renderChat(nd, nd.w);
      }
      post_({ type: 'send', id: id, text: v, files: files, ref: ref }); ta.value = ''; ta.style.height = 'auto';
    }
    // Voice typing (agy workers): agy records and writes what it hears into its own prompt, so its screen shows meanwhile
    var mic = mk('button', 'nd-mic'), vbar = mk('div', 'nd-voice'), vmsg = mk('span'), vsend = mk('button', null, 'Send'), vback = mk('button', 'nd-vback', 'Back to chat');
    mic.type = 'button'; mic.title = 'Voice typing (Antigravity)'; mic.setAttribute('aria-label', 'Voice typing');
    mic.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    vbar.style.display = 'none'; vbar.append(vmsg, vsend, vback);
    function paintVoice(nd) {
      mic.classList.toggle('on', !!nd.listening); vbar.style.display = nd.voice ? '' : 'none';
      vmsg.textContent = nd.listening ? 'Listening… click the mic to stop.' : 'Stopped. Check the text on screen, then send it.';
      vbar.title = nd.voiceAgent === 'claude' ? 'Nothing appearing? Claude Code voice needs a claude.ai sign-in (not an API key) and microphone access. Press Esc in its terminal view to cancel.' : 'Nothing appearing? Antigravity asks for a new permission the first time: type /logout in its terminal view and sign in again.';
      nd.root.classList.toggle('rawview', nd.voice || nd.mode === 'raw' || !!(nd.w && nd.w.noChat));
      if (nd.voice) nd.out.scrollTop = nd.out.scrollHeight; else if (nd.w) renderChat(nd, nd.w);
    }
    // what: 'start' | 'stop' | 'send' | 'close'
    function voice(what) {
      var nd = nodes[id]; if (!nd) return;
      var toggle = what === 'start' ? !nd.listening : !!nd.listening; // F5 starts and stops: only press it when that changes something
      nd.listening = what === 'start'; nd.voice = what === 'start' || what === 'stop';
      post_({ type: 'voice', id: id, toggle: toggle, send: what === 'send', hold: nd.voice });
      paintVoice(nd);
    }
    mic.onclick = function () { var nd = nodes[id]; if (nd) voice(nd.listening ? 'stop' : 'start'); };
    vsend.onclick = function () { voice('send'); }; vback.onclick = function () { voice('close'); };
    AsterisMention.attach(ta, function () {
      var ws = ((lastS && lastS.workers) || []).filter(function (w) { return w.id !== id; }).map(function (w) { return { id: w.id, title: w.name, kind: 'worker' }; });
      return ws.concat(((lastS && lastS.elements) || []).filter(function (e) { return e.workerId === id; }));
    });
    // Enter sends; Enter again on the now-empty box (or Esc) leaves it, so keys go back to the canvas (hotkeys, Delete...)
    ta.onkeydown = function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { ta.blur(); return; }
      if (e.key !== 'Enter' || e.shiftKey) return;
      e.preventDefault(); var nd = nodes[id];
      if (!ta.value.trim() && !(nd && nd.att && nd.att.length)) { if (nd && nd.voice) voice('send'); else ta.blur(); return; }
      sendIt();
    };
    ta.oninput = function () { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }; // CSS max-height caps it (taller in full screen)
    go.onclick = function () { var nd = nodes[id]; if (nd && nd.voice && !ta.value.trim()) voice('send'); else sendIt(); }; inRow.append(ta, mic, go);
    var h = mk('div', 'nd-hidden-handle');
    var rs = mk('div', 'nd-rs'); rs.title = 'Resize';
    var lod = mk('div', 'nd-lod'), lodn = mk('div', 'nd-lodname'), lods = mk('div', 'nd-lodst'); lod.append(lodn, lods);
    var attRow = mk('div', 'nd-att'); attRow.style.display = 'none';
    ta.addEventListener('paste', function (e) { var nd = nodes[id]; if (nd) onPaste(nd, e); });
    dlg.style.display = 'none'; n.append(head, set, chat, out, dlg, attRow, vbar, inRow, h, rs, lod); layer.appendChild(n); addSites(n, 'w', w.id);
    n.addEventListener('mousedown', function () { post_({ type: 'select', id: id }); });
    lod.addEventListener('mousedown', function (e) { var v = n.closest('.cv-view'); if (n.classList.contains('mini') || (v && v.classList.contains('lod-full'))) head.onmousedown(e); }); // a small tile, or a solid colour block: drag from anywhere
    lod.addEventListener('dblclick', function () { if (!n.classList.contains('mini')) return; sz[id] = { w: 720, h: 540 }; fit(id); drawLinks(); hold[id] = Date.now() + 2500; var p = pos[id]; post_({ type: 'moveWorker', id: id, x: p.x, y: p.y, w: 720, h: 540 }); });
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
        if (isMini(sz[id])) { sz[id] = { w: PW, h: PH }; fit(id); drawLinks(); } // snap to puck size
        hold[id] = Date.now() + 2500; var p = pos[id]; post_({ type: 'moveWorker', id: id, x: p.x, y: p.y, w: sz[id].w, h: sz[id].h });
      }
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    };
    h.onmousedown = function (e) { e.preventDefault(); e.stopPropagation(); conn = { id: id, kind: 'w', cx: e.clientX, cy: e.clientY }; };
    var nd = (nodes[id] = { id: id, mic: mic, voiceOff: function () { voice('close'); }, attRow: attRow, att: [], au: au, agt: agt, lodn: lodn, lods: lods, vw: vw, view: 'full', mdl: mdl, eff: eff, ult: ult, aut: aut, effRow: effRow, ultRow: ultRow, autRow: autRow, root: n, dot: dot, name: name, st: st, out: out, chat: chat, dlg: dlg, tg: tg, mode: 'chat', ta: ta, stick: true });
    chat.addEventListener('scroll', function () { if (!asleep(nd) && chat.scrollTop < 80) loadOlder(nd); }); // near the top: fetch earlier turns
    tg.onclick = function () {
      var on = nd.mode !== 'raw'; nd.termHold = Date.now() + 3000;
      post_({ type: 'setTermView', id: id, on: on }); // before termOpen's attach, so the backend is already streaming
      setMode(nd, on ? 'raw' : 'chat');
      if (nd.w) n.classList.toggle('rawview', on || nd.voice || !!nd.w.noChat);
      if (nd.xt) nd.xt.focus(); else if (on) nd.out.scrollTop = nd.out.scrollHeight; else nd.chat.scrollTop = nd.chat.scrollHeight;
    };
    return nd;
  }
  // A worker resized below MINI_W x MINI_H is too small to use: it collapses into a puck-sized tile (name + state).
  // Drag the tile to move it, drag its corner to grow it back, or double-click it to restore the normal size.
  var MINI_W = 420, MINI_H = 280;
  function isMini(s) { return s.w < MINI_W || s.h < MINI_H; }
  function fit(id) { var n = nodes[id] && nodes[id].root, s = sz[id]; if (n && s) { n.style.width = s.w + 'px'; n.style.height = s.h + 'px'; n.classList.toggle('mini', isMini(s)); puckVars(n, s.w, s.h); } }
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
    // name the sender and show how the message starts, so a run of them can be told apart
    if ((m = /^Message from "([^"]+)"(?: on canvas "([^"]+)")?:\s*([\s\S]*)/.exec(body))) {
      var said = m[3].split('\n(Reply by writing')[0].replace(/\s+/g, ' ').trim();
      return 'From ' + m[1] + (m[2] ? ' (canvas ' + m[2] + ')' : '') + ': ' + said.slice(0, 160) + (said.length > 160 ? '\u2026' : '');
    }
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
    AsterisView.set(vr.width / 2 - (L + W / 2) * z, vr.height / 2 - (T + H / 2) * z, z, true);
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
  // Puck mode (max zoom-out): every block becomes the same small rounded rectangle (PW x PH world units, corner radius PR),
  // so the neatest link is a straight line from edge to edge.
  var PW = 260, PH = 170, PR = 28;
  function puckMode() { var v = document.querySelector('.cv-view'); return !!(v && v.classList.contains('puck')); }
  // Going into / out of puck mode the blocks shrink or grow over 0.45s (canvas.css); the links morph along with them instead of
  // jumping: pk runs 0 (normal: curves between side midpoints) -> 1 (pucks: straight edge-to-edge lines) with the same easing,
  // the boxes the links attach to shrink with the blocks, and each curve straightens gradually.
  var PK_MS = 450, pkA = { from: 0, to: 0, t0: 0 }, pkRaf = 0;
  function bez(x1, y1, x2, y2) { // CSS cubic-bezier timing function
    return function (x) {
      var t = x;
      for (var i = 0; i < 8; i++) {
        var fx = 3 * x1 * t * (1 - t) * (1 - t) + 3 * x2 * t * t * (1 - t) + t * t * t - x; if (Math.abs(fx) < 1e-4) break;
        var dx = 3 * x1 * (1 - t) * (1 - t) + 6 * (x2 - x1) * t * (1 - t) + 3 * (1 - x2) * t * t; t = Math.max(0, Math.min(1, t - fx / (dx || 1e-6)));
      }
      return 3 * y1 * t * (1 - t) * (1 - t) + 3 * y2 * t * t * (1 - t) + t * t * t;
    };
  }
  var pkEase = bez(0.5, 0, 0.2, 1); // same curve as the blocks' transform transition
  function pkNow() { var t = Math.min(1, (performance.now() - pkA.t0) / PK_MS); return pkA.from + (pkA.to - pkA.from) * pkEase(t); }
  function pkSync() { // called on every link redraw: start a morph when puck mode flips, and keep redrawing until it ends
    var want = puckMode() ? 1 : 0; if (want === pkA.to) return;
    pkA = pkA.t0 ? { from: pkNow(), to: want, t0: performance.now() } : { from: want, to: want, t0: 1 }; // the very first draw doesn't animate
    if (svg) svg.style.setProperty('--pk', want);
    cancelAnimationFrame(pkRaf);
    (function frame() { drawLinks(); if (performance.now() - pkA.t0 < PK_MS) pkRaf = requestAnimationFrame(frame); })();
  }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function route(a, b) {
    a.hw = a.hw || 1; a.hh = a.hh || 1;
    var k = b.hw > 1 ? pkNow() : 0; // a link being dragged out (b is the mouse) stays a plain curve
    if (k > 0.999) {
      var q1 = edge({ x: a.x, y: a.y, hw: PW / 2 + 6, hh: PH / 2 + 6 }, b), q2 = edge({ x: b.x, y: b.y, hw: PW / 2 + 6, hh: PH / 2 + 6 }, a);
      return { d: 'M' + q1.x + ' ' + q1.y + ' L' + q2.x + ' ' + q2.y, p1: q1, p2: q2, sa: side(a, b).n, sb: side(b, a).n };
    }
    // the boxes as they are at this point of the morph (blocks scale around their centres)
    var A = k ? { x: a.x, y: a.y, hw: lerp(a.hw, PW / 2, k), hh: lerp(a.hh, PH / 2, k) } : a, B = k ? { x: b.x, y: b.y, hw: lerp(b.hw, PW / 2, k), hh: lerp(b.hh, PH / 2, k) } : b;
    var s = side(A, B), e = side(B, A), dist = Math.hypot(e.x - s.x, e.y - s.y), kk = Math.max(40, dist * 0.42);
    var c1 = { x: s.x + s.nx * kk, y: s.y + s.ny * kk }, c2 = { x: e.x + e.nx * kk, y: e.y + e.ny * kk };
    if (k) { // blend the curve into the straight line (a cubic whose control points sit on its ends is straight)
      var p1 = edge({ x: A.x, y: A.y, hw: A.hw + 6 * k, hh: A.hh + 6 * k }, B), p2 = edge({ x: B.x, y: B.y, hw: B.hw + 6 * k, hh: B.hh + 6 * k }, A);
      var L = function (u, v) { return { x: lerp(u.x, v.x, k), y: lerp(u.y, v.y, k) }; };
      var S = L(s, p1), C1 = L(c1, p1), C2 = L(c2, p2), E = L(e, p2);
      return { d: 'M' + S.x + ' ' + S.y + ' C' + C1.x + ' ' + C1.y + ' ' + C2.x + ' ' + C2.y + ' ' + E.x + ' ' + E.y, p1: S, p2: E, sa: s.n, sb: e.n };
    }
    return { d: 'M' + s.x + ' ' + s.y + ' C' + c1.x + ' ' + c1.y + ' ' + c2.x + ' ' + c2.y + ' ' + e.x + ' ' + e.y, p1: s, p2: e, sa: s.n, sb: e.n };
  }
  var tip = null;
  function showTip(e, text) {
    if (!tip) { tip = mk('div', 'nd-tip'); document.body.appendChild(tip); }
    tip.textContent = text; tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; tip.style.display = 'block';
  }
  function hideTip() { if (tip) tip.style.display = 'none'; }
  // Links are redrawn on every canvas update, which deletes the line under the mouse without a "mouseleave": the tooltip
  // used to stay up. Hide it whenever the mouse isn't on a link (checked on move, after each redraw, and on click/scroll).
  var tipAt = null;
  function tipCheck() { if (!tip || tip.style.display === 'none') return; var t = tipAt && document.elementFromPoint(tipAt.x, tipAt.y); if (!t || !t.closest || !t.closest('.nd-hit')) hideTip(); }
  window.addEventListener('mousemove', function (e) { tipAt = { x: e.clientX, y: e.clientY }; if (tip && tip.style.display !== 'none' && !(e.target.closest && e.target.closest('.nd-hit'))) hideTip(); }, true);
  ['mousedown', 'wheel', 'blur', 'keydown'].forEach(function (ev) { window.addEventListener(ev, function (e) { if (ev === 'keydown' && e.key === 'Shift') return; hideTip(); }, true); });
  document.addEventListener('mouseleave', hideTip);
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
    if (!svg) return; pkSync(); svg.textContent = '';
    var defs = sv('defs', {}), mkr = sv('marker', { id: 'nd-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    mkr.appendChild(sv('path', { d: 'M0 0L10 5L0 10z', fill: 'var(--accent)' })); defs.appendChild(mkr); svg.appendChild(defs);
    var used = {};
    function mark(key, sd) { (used[key] = used[key] || {})[sd] = 1; }
    links.forEach(function (l) {
      var a = center(l.from), b = center(l.to); if (!a || !b || (a.x === b.x && a.y === b.y)) return;
      var rt = route(a, b); mark('w:' + l.from, rt.sa); mark('w:' + l.to, rt.sb);
      var line = sv('path', { d: rt.d, class: 'nd-link colleague' });
      addLink(line, rt.d, function () { post_({ type: 'unlink', id: l.id }); }, 'colleagues');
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
        var ro = el.kind === 'folder' && ((el.config.modes || {})[tid] === 'r');
        var line = sv('path', { d: rt.d, class: 'nd-link watch k-' + el.kind + (ro ? ' ro' : '') });
        addLink(line, rt.d, function () { toggleTarget(el.id, tid); }, el.kind === 'folder' ? (ro ? 'can read ' : 'can read & write ') + (el.title || 'this folder') + ' (click to remove access)' : (el.kind === 'canvas' ? 'can see and use ' + (el.title || 'this canvas') + ' (click to remove access)' : el.kind === 'instruct' ? (el.title || 'Instructions') + ' apply to this ' : el.kind === 'clock' ? 'Clock goes off for this ' : el.kind === 'code' ? 'Code window saves into ' : el.kind === 'github' ? 'GitHub watches ' : el.kind === 'diff' ? 'Diff watches ' : 'Activity watches ') + (el.kind === 'canvas' ? '' : isW ? 'worker' : el.kind === 'code' || el.kind === 'github' || el.kind === 'diff' ? 'folder' : 'group'));
      });
    });
    applyUsed(used); tipCheck(); // the line under the mouse may have just been replaced
    var pk = pkNow(); // mid-morph: line thickness eases between its normal width and the puck width (9) too
    if (pk > 0.001 && pk < 0.999) [].forEach.call(svg.querySelectorAll('.nd-link'), function (l) {
      var c = l.getAttribute('class') || '', w0 = /\bbind\b/.test(c) ? 2.5 : /\bk-folder\b/.test(c) ? 2 : /\bwatch\b/.test(c) ? 2.5 : 2;
      l.style.strokeWidth = lerp(w0, 9, pk).toFixed(2);
    });
    var origin = conn && (conn.kind === 'e' ? cardBox(conn.id) : pos[conn.id] && center(conn.id));
    if (conn && origin) {
      var a2 = origin, r = svg.getBoundingClientRect(), sc = layer.getBoundingClientRect();
      var zz = window.AsterisZoom ? AsterisZoom() : 1, cur = { x: (conn.cx - sc.left) / zz, y: (conn.cy - sc.top) / zz, hw: 1, hh: 1 };
      svg.appendChild(sv('path', { d: route(a2, cur).d, class: 'nd-link tmp' }));
    }
  }

  window.AsterisNodes = {
    redraw: function () { drawLinks(); },
    // a worker just changed size or came back from full screen: its box, its chat and the lines, now rather than on the next update
    refresh: function (id) {
      var n = nodes[id]; if (n) { place(id); fit(id); if (n.w && !n.root.classList.contains('rawview')) renderChat(n, n.w); }
      drawLinks();
    },
    // the other computer confirmed a message, or it couldn't be delivered (then it goes back into the box)
    onRemoteSend: function (d) {
      var nd = nodes[d.id]; if (!nd) { if (!d.ok && window.AsterisToast) AsterisToast('Not sent. ' + d.error); return; }
      if (d.ok) (nd.pending || []).forEach(function (p) { if (p.ref === d.ref) p.delivered = true; });
      else {
        nd.pending = (nd.pending || []).filter(function (p) { return p.ref !== d.ref; });
        if (!nd.ta.value) { nd.ta.value = d.text || ''; nd.ta.dispatchEvent(new Event('input')); }
        if (window.AsterisToast) AsterisToast('Not sent. ' + d.error);
      }
      if (nd.w) renderChat(nd, nd.w);
    },
    // classic terminal view stream: termSnap = full screen + scrollback (start over), term = raw output after it
    // a pasted file reached the worker's bus folder (or failed)
    onAttached: function (d) {
      var nd = nodes[d.id], a = nd && (nd.att || []).filter(function (x) { return x.ref === d.ref; })[0]; if (!a) return;
      a.chip.classList.remove('up');
      if (d.error) { a.err = true; a.chip.classList.add('bad'); a.chip.title = a.name + ': ' + d.error; if (window.AsterisToast) AsterisToast('Could not attach ' + a.name + ': ' + d.error); }
      else { a.path = d.path; a.chip.title = d.path; }
    },
    // older conversation turns arrived (see loadOlder): put them in front, keeping the view where it was
    onChatOlder: function (d) {
      var nd = nodes[d.id], h = nd && nd.hist; if (!h || !nd.w || d.sid !== nd.w.sessionId) return;
      h.loading = 0; h.from = Math.max(h.from, d.from || 0);
      var first = h.list.length ? h.list[0].i : Infinity, add = (d.turns || []).filter(function (t) { return t.i < first; });
      if (add.length) {
        h.list = add.concat(h.list);
        if (!nd.chat.offsetParent || asleep(nd)) { renderChat(nd, nd.w); return; }
        nd.prepend = { h: nd.chat.scrollHeight, t: nd.chat.scrollTop };
      } else if (h.list.length) h.from = h.list[0].i; // nothing earlier came back: this is the start
      renderChat(nd, nd.w);
    },
    onTerm: function (d) {
      var nd = nodes[d.id]; if (!nd || !nd.xt) return;
      if (d.type === 'termSnap') { nd.xt.reset(); nd.xt.write(d.d || ''); nd.xtReady = true; }
      else if (nd.xtReady) nd.xt.write(d.d);
    },
    setCollapsed: function (gid, v) { var g = lastS && (lastS.elements || []).filter(function (e) { return e.id === gid; })[0]; if (g) { g.config = g.config || {}; g.config.collapsed = v; } applyCollapse(); drawLinks(); },
    // workers whose centre is inside a canvas rect (used by group frames)
    inRect: function (r) { var out = []; for (var id in pos) { var s = sz[id] || { w: NW, h: NH }, p = pos[id], w = lastS && (lastS.workers || []).filter(function (x) { return x.id === id; })[0];
      if (w && (w.board || 'main') !== (r.boardId || 'main')) continue;
      if (p.x + s.w / 2 >= r.x && p.x + s.w / 2 <= r.x + r.w && p.y + s.h / 2 >= r.y && p.y + s.h / 2 <= r.y + r.h) out.push({ id: id, x: p.x, y: p.y }); } return out; },
    moveTo: function (id, x, y) { if (!pos[id]) return; pos[id].x = x; pos[id].y = y; hold[id] = Date.now() + 2500; place(id); },
    commit: function (ids) { ids.forEach(function (id) { var p = pos[id]; if (p) { hold[id] = Date.now() + 2500; post_({ type: 'moveWorker', id: id, x: p.x, y: p.y }); } }); drawLinks(); },
    wake: function (id) { // back on screen: catch up on what changed meanwhile
      var n = nodes[id]; if (!n || !n.w) return; if (n.nextTxt != null) paintOut(n, n.nextTxt);
      if (n.stale) { n.stale = false; if (!n.root.classList.contains('rawview')) renderChat(n, n.w); }
    },
    render: function (s) {
      try {
        if (!built || !layer || !layer.isConnected) { built = build(); nodes = {}; }
        if (!built) return;
        lastS = s; var ws = s.workers || [], ids = {}, idx = 0;
        var vs = s.settings || {}, tsig = [vs.colourBlocks, vs.colourBlockZoomPct, vs.pucks, vs.puckZoomPct].join('|');
        if (tsig !== window._ndTxtSig) { window._ndTxtSig = tsig; var de = document.documentElement.style;
          if (window.AsterisView) { var V = AsterisView.get(); AsterisView.set(V.x, V.y, V.z); } } // re-apply zoom effects with the new settings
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
          n.name.dataset.cur = w.name; if (document.activeElement !== n.name) n.name.value = w.name; n.st.textContent = w.state.toLowerCase().replace('needsinput', 'needs you').replace('remote', 'on another computer');
          n.st.title = w.remote ? (w.remote.live ? 'Runs on ' + w.remote.host : w.remote.note) : '';
          fillAgent(n, w, s.agents);
          if (!(n.agentHold > Date.now())) { n.au.value = w.auth || 'subscription'; n.agt.value = w.agent || 'claude'; n.mdl.value = w.model || ''; n.eff.value = w.effort || ''; n.ult.classList.toggle('on', !!w.ultracode); n.ult.textContent = w.ultracode ? 'on' : 'off'; n.aut.classList.toggle('on', !!w.autoMode); n.aut.textContent = w.autoMode ? 'on' : 'off'; }
          n.root.classList.toggle('w-auto', !!w.autoMode);
          n.st.className = 'nd-st s-' + w.state.toLowerCase(); n.dot.style.background = COLORS[(w.color || 0) % 7];
          n.root.style.setProperty('--wc', COLORS[(w.color || 0) % 7]); n.lodn.textContent = w.name; n.lods.textContent = w.state.toLowerCase().replace('needsinput', 'needs you').replace('remote', 'elsewhere');
          n.root.classList.toggle('w-busy', w.state === 'Busy'); n.root.classList.toggle('w-needs', w.state === 'NeedsInput');
          var txt = (w.id === s.selected && s.detail > 0 && s.summary) ? s.summary : (w.out || '…');
          n.nextTxt = txt; if (!asleep(n)) paintOut(n, txt);
          cacheChat(n, w); n.w = w; n.lastChat = n.hist.list; if (!n.vwSet) applyView(n, 'full'); // after that, fillTick picks the level from screen fill
          if (!(n.termHold > Date.now()) && (n.mode === 'raw') !== !!w.termView) setMode(n, w.termView ? 'raw' : 'chat');
          if (n.xt) { var th = termTheme(n), sig = th.background + th.foreground + th.cursor; if (n.thSig !== sig) { n.thSig = sig; n.xt.options.theme = th; } }
          var canVoice = (w.agent === 'agy' || w.agent === 'claude') && !w.remote; // the mic is this computer's: not for a worker running elsewhere
          n.mic.classList.toggle('show', canVoice); n.mic.title = w.agent === 'claude' ? 'Voice typing (Claude Code, beta: needs a claude.ai sign-in)' : 'Voice typing (Antigravity)'; n.voiceAgent = w.agent;
          if (n.voice && (!canVoice || w.state === 'Shell')) n.voiceOff();
          var useRaw = n.mode === 'raw' || n.voice || w.noChat || w.state === 'NoSource' || w.state === 'Remote' || w.state === 'Cloning' || (!(w.chat && w.chat.length) && String(w.state).toLowerCase() === 'starting'); n.root.classList.toggle('rawview', useRaw);
          if (!useRaw) renderChat(n, w); renderDialog(n, w);
          n.ta.placeholder = !w.remote || w.remote.live ? 'Message ' + w.name + '…' : 'Can’t send yet: not connected to ' + w.remote.host; n.root.classList.toggle('on', w.id === s.selected);
        });
        for (var id in nodes) if (!ids[id]) { termClose(nodes[id]); nodes[id].root.remove(); delete nodes[id]; delete pos[id]; }
        links = s.links || []; if (!drag) drawLinks();
        (s.elements || []).forEach(function (el) { var c = document.querySelector('.cv-card[data-id="' + el.id + '"]'); if (c) c.style.borderTop = el.config && el.config.color ? '3px solid ' + el.config.color : ''; });
        if (window.AsterisLook) AsterisLook.apply(s); // per-worker and per-group colours
        applyCollapse(); ensureHandles(); paintSel(); if (window.AsterisSettle) AsterisSettle();
      } catch (e) { if (window.console) console.error('nodes', e); }
    }
  };
})();
