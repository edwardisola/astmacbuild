/* Nested canvases, window side: the canvas node's preview, going into it and back, and "Insert canvas". The rules (no loops,
   who may use what) are the app's: core/canvases.js. A preview is plain blocks only, so nothing nested is ever drawn in it. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var COLORS = ['#d97757', '#0d99ff', '#9747ff', '#14ae5c', '#ffa629', '#f24822', '#00b5ce'];
  var STATE = { idle: 'var(--ok)', busy: 'var(--warn)', needsinput: 'var(--bad)', starting: 'var(--accent)' };
  var trail = [], going = null, bar = null; // the way back: [{from, to}] for the canvases opened through nodes

  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function sv(tag, attrs) { var e = document.createElementNS(NS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
  function toast(t) { if (window.AsterisToast) AsterisToast(t); }
  function full() { return window.AsterisFull || {}; }
  function on(x) { return x || 'main'; }
  function current() { return on(full().activeBoard); }
  function boardOf(id) { return (full().boards || []).filter(function (b) { return b.id === id; })[0] || null; }
  function nameOf(id) { var b = boardOf(id); return b ? b.name : 'canvas'; }
  function targetOf(el) { return (el && el.config && el.config.board) || ''; }
  function title(el) { var b = boardOf(targetOf(el)); return b ? b.name : el.title || 'Canvas'; }

  function thumb(ws, es) {
    var rects = es.map(function (e) { return { x: e.x, y: e.y, w: e.w, h: e.h, cls: e.kind === 'group' ? 'g' : e.kind === 'canvas' ? 'c' : 'e' }; })
      .concat(ws.map(function (w) { return { x: w.x, y: w.y, w: w.w || 360, h: w.h || 270, cls: 'w', col: (w.style && w.style.color) || COLORS[(w.color || 0) % 7], edge: STATE[String(w.state).toLowerCase()] }; }));
    if (!rects.length) return mk('div', 'nest-empty', 'Empty canvas. Open it to add things.');
    var x0 = Math.min.apply(null, rects.map(function (r) { return r.x; })), y0 = Math.min.apply(null, rects.map(function (r) { return r.y; }));
    var x1 = Math.max.apply(null, rects.map(function (r) { return r.x + r.w; })), y1 = Math.max.apply(null, rects.map(function (r) { return r.y + r.h; }));
    var svg = sv('svg', { viewBox: (x0 - 40) + ' ' + (y0 - 40) + ' ' + (x1 - x0 + 80) + ' ' + (y1 - y0 + 80), preserveAspectRatio: 'xMidYMid meet' });
    rects.forEach(function (r) {
      var q = sv('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 16, class: 'nest-r ' + r.cls });
      if (r.col) { q.style.fill = r.col; q.style.stroke = r.edge || r.col; }
      svg.appendChild(q);
    });
    return svg;
  }

  function paint(c, el) {
    if (!c.nestHook) {
      c.nestHook = 1;
      var dbl = function (e) { if (e.target.closest && e.target.closest('input,select,button')) return; e.preventDefault(); e.stopPropagation(); open(c.el.id); };
      c.root.addEventListener('dblclick', dbl); c.body.addEventListener('dblclick', dbl); // the body is what goes full screen
    }
    var d = full(), t = targetOf(el), b = boardOf(t), info = (d.nest || {})[el.id] || {};
    var ws = b ? (d.workers || []).filter(function (w) { return on(w.board) === t; }) : [], es = b ? (d.elements || []).filter(function (e) { return on(e.boardId) === t; }) : [];
    var note = !b ? 'That canvas isn’t available: it was deleted, or hasn’t reached this computer yet.'
      : info.loop ? 'These canvases are inside each other. Remove one of the canvas nodes.' : info.away ? info.away + ' Showing its last saved copy.' : '';
    var sig = JSON.stringify([note, b && b.name, ws.map(function (w) { return [w.name, w.state, w.x, w.y, w.w, w.h, w.color, w.style && w.style.color]; }), es.map(function (e) { return [e.kind, e.x, e.y, e.w, e.h]; })]);
    if (c.bodySig === sig) return; c.bodySig = sig;
    var box = mk('div', 'nest');
    if (note) box.appendChild(mk('div', 'nest-note' + (!b || info.loop ? ' bad' : ''), note));
    if (b) {
      var pic = mk('div', 'nest-pic'), foot = mk('div', 'nest-foot'), who = mk('div', 'nest-who'), go = mk('button', 'nest-open', 'Open');
      pic.appendChild(thumb(ws, es));
      ws.forEach(function (w) {
        var chip = mk('span', 'nest-chip'), dot = mk('i'); dot.style.background = STATE[String(w.state).toLowerCase()] || 'var(--dim)';
        chip.title = w.name + ' · ' + String(w.state).toLowerCase().replace('needsinput', 'needs you').replace('remote', 'on another computer'); chip.append(dot, mk('span', null, w.name)); who.appendChild(chip);
      });
      var cards = es.filter(function (e) { return e.kind !== 'group'; }).length;
      if (!ws.length) who.appendChild(mk('span', 'nest-dim', 'No workers'));
      go.title = 'Open this canvas (or double-click the node)';
      go.onmousedown = function (e) { e.stopPropagation(); };
      go.onclick = function (e) { e.stopPropagation(); open(el.id); };
      foot.append(who, mk('span', 'nest-dim', cards + (cards === 1 ? ' card' : ' cards')), go);
      box.append(pic, foot);
    }
    c.body.textContent = ''; c.body.appendChild(box);
  }

  function open(id) {
    var el = (full().elements || []).filter(function (e) { return e.id === id; })[0]; if (!el) return;
    var t = targetOf(el); if (!boardOf(t)) { toast('That canvas isn’t available here.'); return; }
    if (window.AsterisFullscreen && AsterisFullscreen.isOpen()) AsterisFullscreen.close();
    trail.push({ from: current(), to: t }); going = { to: t, at: Date.now() };
    post_({ type: 'boardSwitch', id: t });
  }
  function back() {
    var s = trail.pop(); if (!s) return;
    going = { to: s.from, at: Date.now() };
    post_({ type: 'boardSwitch', id: s.from });
  }
  function render(d) {
    var a = on(d.activeBoard), has = function (id) { return (d.boards || []).some(function (b) { return b.id === id; }); };
    if (going && (a === going.to || Date.now() - going.at > 3000)) going = null;
    // left by a tab or "All canvases": keep only as much of the way back as leads to where we are
    if (!going) while (trail.length && trail[trail.length - 1].to !== a) trail.pop();
    trail = trail.filter(function (s) { return has(s.from) && has(s.to); });
    // at the left of the canvas tabs, where it never covers anything on the canvas
    var tabs = document.getElementById('boards'), s = trail[trail.length - 1];
    if (!tabs || !s || s.to !== a) { if (bar) { bar.remove(); bar = null; } return; }
    if (!bar) { bar = mk('button', 'nest-back'); bar.type = 'button'; bar.onclick = back; }
    if (tabs.firstChild !== bar) tabs.insertBefore(bar, tabs.firstChild); // the tabs are rebuilt now and then
    var label = '‹ Back to ' + nameOf(s.from), path = trail.map(function (x) { return nameOf(x.from); }).concat(nameOf(a)).join('  ›  ') + '  (Alt+Left)';
    if (bar.textContent !== label) bar.textContent = label;
    if (bar.title !== path) bar.title = path;
  }
  window.addEventListener('keydown', function (e) {
    var t = e.target; if (e.key !== 'ArrowLeft' || !e.altKey || (window.AsterisFullscreen && AsterisFullscreen.isOpen()) || !bar || !bar.offsetParent || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
    e.preventDefault(); back();
  });

  // does canvas `from` already show `to`, itself or through others? (the app refuses the same: this greys it out)
  function shows(els, from, to) {
    var seen = {}, todo = [from];
    while (todo.length) {
      var b = todo.pop(); if (seen[b]) continue; seen[b] = 1;
      for (var i = 0; i < els.length; i++) { var e = els[i], t = e.kind === 'canvas' && on(e.boardId) === b && targetOf(e); if (!t) continue; if (t === to) return true; todo.push(t); }
    }
    return false;
  }
  // at = the spot on the canvas that was right-clicked
  function insertMenu(cx, cy, at) {
    var d = full(), here = current(), m = mk('div', 'nd-menu nest-menu');
    m.style.left = cx + 'px'; m.style.top = cy + 'px';
    m.appendChild(mk('div', 'nd-mh', 'Insert canvas'));
    function item(label, canvas, why) {
      var b = mk('div', 'nd-mi' + (why ? ' off' : ''), label);
      if (why) b.title = why;
      else b.onclick = function () { m.remove(); post_({ type: 'canvasInsert', board: here, canvas: canvas, x: Math.round(at.x - 210), y: Math.round(at.y - 30) }); };
      m.appendChild(b);
    }
    item('＋ New canvas', '');
    (d.boards || []).filter(function (b) { return b.id !== here; }).forEach(function (b) { item(b.name, b.id, shows(d.elements || [], b.id, here) ? 'It already contains this canvas' : ''); });
    document.body.appendChild(m);
    var r = m.getBoundingClientRect();
    if (r.right > innerWidth) m.style.left = Math.max(4, innerWidth - r.width - 4) + 'px';
    if (r.bottom > innerHeight) m.style.top = Math.max(4, innerHeight - r.height - 4) + 'px';
    return m;
  }

  window.AsterisNest = { paint: paint, title: title, open: open, back: back, render: render, insertMenu: insertMenu };
})();
