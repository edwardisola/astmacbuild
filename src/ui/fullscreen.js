/* Asterris full-screen worker view. Zooming in past the canvas's maximum zoom (canvas.js) opens the worker nearest the middle
   of the view here, laid out like an agentic editor: worker list on the left, the worker's own chat / terminal in the middle.
   The worker's card element is moved in here (so its chat, terminal and message box all keep working) and put back on close.
   Esc closes it (Shift+Esc when a terminal has focus: a terminal needs a plain Esc for its agent). Styles: fullscreen.css. */
(function () {
  var root = null, cur = null, timer = 0;
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var COLORS = ['#d97757', '#0d99ff', '#9747ff', '#14ae5c', '#ffa629', '#f24822', '#00b5ce'];
  function workers() { return ((window.AsterisState || {}).workers || []); }
  function find(id) { var l = workers(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function nodeOf(id) { return document.querySelector('.cv-view .nd[data-id="' + id + '"]'); }
  // cards open the same way: the card's body is moved in (so it keeps updating) and the list shows the cards of that kind
  var NAMES = { figure: 'Figures', browser: 'Browsers', note: 'Notes', data: 'Tables', file: 'Files', code: 'Code', instruct: 'Instructions', notify: 'Notifications', activity: 'Activity', github: 'GitHub', diff: 'Changes', folder: 'Folders', canvas: 'Canvases', clock: 'Clocks' };
  function kindOf(e) { return e.kind === 'chart' ? 'figure' : e.kind; }
  function elements() { return (window.AsterisState || {}).elements || []; }
  function elFind(id) { var l = elements(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function bodyOf(id) { return document.querySelector('.cv-view .cv-card[data-id="' + id + '"] > .cv-body'); }
  function build() {
    root = mk('div', 'fs'); root.id = 'fs-root';
    var bar = mk('header', 'fs-bar'), title = mk('span', 'fs-title'), st = mk('span', 'fs-state'), x = mk('button', 'fs-close', 'Esc');
    x.type = 'button'; x.title = 'Minimise back to the canvas (Esc)'; x.onclick = close;
    bar.append(title, st, x);
    var side = mk('aside', 'fs-side'), main = mk('main', 'fs-main');
    root.append(bar, side, main);
    document.body.appendChild(root);
  }
  function paint() {
    if (!root || !cur) return;
    root.classList.toggle('cards', !!cur.fig);
    if (cur.fig) { paintCard(); return; }
    var w = find(cur.id); if (!w || !cur.n.isConnected) { close(); return; }
    root.querySelector('.fs-title').textContent = w.name || '';
    var stl = String(w.state || '').toLowerCase(), se = root.querySelector('.fs-state');
    se.textContent = stl.replace('needsinput', 'needs you').replace('remote', 'elsewhere'); se.className = 'fs-state s-' + stl; se.dataset.state = stl;
    var side = root.querySelector('.fs-side'), sig = JSON.stringify(workers().map(function (x) { return [x.id, x.name, x.state, x.color, x.style && x.style.color]; })) + cur.id;
    if (side.dataset.sig === sig) return; side.dataset.sig = sig; side.textContent = '';
    workers().forEach(function (x) {
      var xs = String(x.state || '').toLowerCase(), b = mk('button', 'fs-item' + (x.id === cur.id ? ' on' : '') + (xs === 'busy' ? ' busy' : '') + (xs === 'needsinput' ? ' attention' : '')), d = mk('i', 'fs-dot'), s = mk('span', null, x.name || '');
      b.type = 'button'; d.style.background = (x.style && x.style.color) || COLORS[(x.color || 0) % 7]; b.title = (x.name || '') + (xs ? ' · ' + xs : ''); b.append(d, s);
      b.onclick = function () { if (x.id !== cur.id) open(x.id); }; side.appendChild(b);
    });
  }
  function paintCard() {
    var el = elFind(cur.id); if (!el || !cur.n.isConnected) { close(); return; }
    var kind = kindOf(el), list = elements().filter(function (x) { return kindOf(x) === kind; }), label = function (x) { return (x.kind === 'canvas' && window.AsterisNest ? AsterisNest.title(x) : x.title) || (NAMES[kind] || 'Card'); };
    root.querySelector('.fs-title').textContent = label(el);
    var se = root.querySelector('.fs-state'); se.textContent = ''; se.className = 'fs-state'; delete se.dataset.state;
    var side = root.querySelector('.fs-side'), sig = JSON.stringify(list.map(function (x) { return [x.id, label(x)]; })) + cur.id;
    side.dataset.h = NAMES[kind] || 'Cards';
    if (side.dataset.sig === sig) return; side.dataset.sig = sig; side.textContent = '';
    list.forEach(function (x) {
      var b = mk('button', 'fs-item' + (x.id === cur.id ? ' on' : '')), d = mk('i', 'fs-dot'), s = mk('span', null, label(x));
      b.type = 'button'; b.title = label(x); b.append(d, s);
      b.onclick = function () { if (x.id !== cur.id) open(x.id); }; side.appendChild(b);
    });
  }
  function open(id) {
    var n = nodeOf(id), fig = !n, el = fig && elFind(id); if (fig) n = el && bodyOf(id); if (!n) return false;
    if (cur) restore();
    if (!root) build();
    var ph = document.createComment('fs'); n.parentNode.insertBefore(ph, n);
    cur = { id: id, n: n, fig: fig, ph: ph, css: n.style.cssText, off: n.classList.contains('off') };
    var back = scrolls(n, true); n.classList.remove('off'); if (fig) n.classList.add('fs-card', 'k-' + kindOf(el)); else n.classList.add('fs-node');
    if (fig) cur.kind = 'k-' + kindOf(el);
    n.style.cssText = 'position:relative;left:0;top:0;width:100%;height:100%;flex:1;transform:none;border-radius:0;margin:0;max-width:none;max-height:none';
    // shown before the card goes in: a scroll position can't be set on a box that isn't displayed
    root.style.display = ''; root.classList.remove('fs-out'); root.querySelector('.fs-side').dataset.sig = '';
    document.body.classList.add('fs-open');
    root.querySelector('.fs-main').appendChild(n); back();
    paint(); clearInterval(timer); timer = setInterval(paint, 400);
    window.dispatchEvent(new Event('resize')); // the terminal refits to its new size
    if (!fig && window.AsterisNodes && AsterisNodes.wake) AsterisNodes.wake(id);
    // a long draft re-sizes the message box for its new column a frame later: still end on the latest after that
    requestAnimationFrame(function () { requestAnimationFrame(function () { if (cur && cur.n === n) back(); }); });
    return true;
  }
  // moving a card in the page throws away its scroll positions: remember where each scrolled box was (the end stays the end).
  // `latest` (opening full screen): go to the end wherever the card was, so it always opens on the latest
  function scrolls(n, latest) {
    var list = [].map.call(n.querySelectorAll('.nd-chat,.nd-out'), function (b) { return { b: b, end: latest || b.scrollHeight - b.scrollTop - b.clientHeight < 30, top: b.scrollTop }; });
    return function () { list.forEach(function (x) { x.b.scrollTop = x.end ? x.b.scrollHeight : x.top; }); };
  }
  function restore() {
    if (!cur) return; var c = cur; cur = null; var back = scrolls(c.n);
    c.n.classList.remove('fs-node', 'fs-card'); if (c.kind) c.n.classList.remove(c.kind); c.n.style.cssText = c.css;
    if (c.ph.parentNode) { c.ph.parentNode.insertBefore(c.n, c.ph); c.ph.remove(); }
    if (c.off) c.n.classList.add('off');
    // redraw the card and its links right away, and once more when the layout has settled
    var again = function () { if (window.AsterisNodes && AsterisNodes.refresh) AsterisNodes.refresh(c.id); if (window.AsterisSettle) AsterisSettle(); back(); };
    again(); requestAnimationFrame(again);
  }
  function close() {
    if (!cur) return;
    clearInterval(timer); restore(); document.body.classList.remove('fs-open');
    if (root) { var r = root; r.classList.add('fs-out'); setTimeout(function () { if (r.classList.contains('fs-out')) r.style.display = 'none'; }, 170); }
    window.dispatchEvent(new Event('resize'));
    if (window.AsterisSettle) AsterisSettle();
  }
  // capture phase, so it runs before the message box and the canvas hotkeys, which also use Esc
  window.addEventListener('keydown', function (e) {
    if (!cur || e.key !== 'Escape') return;
    var a = document.activeElement;
    if (a && a.closest && a.closest('.xterm') && !e.shiftKey) return; // a terminal keeps its plain Esc
    e.preventDefault(); e.stopPropagation(); close();
  }, true);
  window.AsterisFullscreen = { open: open, close: close, isOpen: function () { return !!cur; }, current: function () { return cur && cur.id; } };
})();
