/* Settings search: filters the settings already on the page, in place. Rows that don't match are hidden, sections keep their
   headings, matches are highlighted. Nothing is saved, moved or rebuilt, so every control keeps working as it did; clearing
   the box puts the panel back where it was. It stands on its own (this file and setsearch.css). */
(function () {
  'use strict';
  var st = document.getElementById('st'), main = document.getElementById('m-settings');
  if (!st || !main) return;
  var pad = main.querySelector('.pad'), wrap, input, x, none, saved = null, later = null;

  // other words people use for a setting, by the name on its row (and, for a few, by its section's heading)
  var SECTION = {
    'Account': 'profile', 'Appearance': 'look display style', 'Agents': 'cli model ai', 'Help': 'support guide', 'Terminal': 'console command line',
    'Startup': 'launch boot open', 'Canvas view': 'board', 'Orchestration': 'workers team', 'Self-review': 'routines automation', 'Handoff between computers': 'sync devices', 'Safety': 'limits security'
  };
  var ALSO = [
    [/^Not signed in$|@/, 'sign in log in login logout log out account email password plan subscription upgrade billing cloud sync'],
    [/^This computer:/, 'device name plan remote phone mobile'], [/ runs on /, 'remote device other computer'], [/^Asterris \d/, 'version update upgrade release about latest'],
    [/^Theme$/, 'colour color dark light dusk dust mode night appearance skin background'], [/watermark/i, 'logo brand background mark upgrade plan'],
    [/^Coding agents$/, 'claude codex gemini cli install setup wizard default add remove'], [/^Canvas assistant$/, 'chat bar ai model sign in api key subscription login which agent'],
    [/^Provider keys$/, 'api key token secret openai anthropic google openrouter credentials billing'],
    [/^Show help$/, 'tour tutorial popups tooltips hints tips onboarding previews animations guide'], [/^Replay the tour$/, 'tutorial onboarding walkthrough intro getting started guide again'],
    [/^Shell$/, 'powershell pwsh cmd bash zsh terminal'], [/^Default folder$/, 'directory path location picker working'], [/^Columns$/, 'width size cols'], [/^Rows$/, 'height size lines'],
    [/^Restore last canvas$/, 'resume reopen previous session remember'], [/^Start a worker on empty canvas$/, 'auto launch agent new automatically'], [/^Auto-trust folders$/, 'permission prompt confirm yes security allow'],
    [/^Full screen opens/, 'fullscreen maximise maximize zoom scroll'], [/^Colour blocks when/, 'color zoom overview'], [/^Colour blocks start/, 'color zoom threshold'],
    [/^Pucks at max/, 'tiles dots overview minimal zoom'], [/^Pucks at zoom/, 'threshold tiles'], [/^Canvas tab size/, 'font text bigger larger smaller scale names'],
    [/^Title size/, 'font text bigger larger smaller scale names headings'], [/^Minimise button size/, 'minimize full screen bigger larger scale'],
    [/^Re-prompt blank cards/, 'retry figure chart empty redraw fix'], [/^Read along/, 'typing preview suggestions intent peek'], [/^Low effort/, 'tokens cost usage budget thinking cheap save'],
    [/^Send intro prompt/, 'introduction setup message role instructions'], [/^Run introductions/, 'intro goodbye silent automatic permission'], [/^Only connected workers/, 'messaging messages permissions linked grouped security restrict privacy'],
    [/^Auto self-review/, 'transcripts analyse analyze repeat automatic'], [/^Review every/, 'frequency interval how often'],
    [/^Allow remote control/, 'remote access phone mobile other devices security plus'], [/^Save conversations/, 'history transcripts cloud privacy upload'], [/^AI summary/, 'summarise summarize recap notes'],
    [/^Summary every/, 'frequency interval how often summarise'], [/^Hand off when asked/, 'handoff auto release takeover take over transfer'], [/^Projects folder/, 'directory path repos repositories clone location git'],
    [/^Automated prompts/, 'rate limit cap budget throttle runaway loop tokens cost']
  ];
  var AGENT_ROW = 'command path executable binary arguments args flags cli parameters custom install wrapper';
  // British and American spellings find each other
  var SPELL = [['colour', 'color'], ['minimise', 'minimize'], ['maximise', 'maximize'], ['organise', 'organize'], ['summarise', 'summarize'], ['analyse', 'analyze']];

  function mk(t, cls, text) { var e = document.createElement(t); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function plain(s) { return String(s || '').toLowerCase().replace(/[‘’]/g, "'"); } // same length as s, so positions still fit
  function forms(word) {
    var out = [word];
    SPELL.forEach(function (p) { if (word.indexOf(p[0]) >= 0) out.push(word.replace(p[0], p[1])); else if (word.indexOf(p[1]) >= 0) out.push(word.replace(p[1], p[0])); });
    return out;
  }
  function nameOf(row) { var b = row.querySelector('.st-l b'); return b ? b.textContent : ''; }
  function chips(row) { var n = row.nextElementSibling; return n && n.classList.contains('su-mini') ? n : null; } // the agent chips belong to the row above
  function words(row, section) {
    var name = nameOf(row), extra = chips(row);
    var also = ALSO.filter(function (a) { return a[0].test(name); }).map(function (a) { return a[1]; }).join(' ');
    return plain([row.textContent, extra ? extra.textContent : '', also, row.closest('.su-adv') ? AGENT_ROW : '', section, SECTION[section] || ''].join(' '));
  }

  function apply() {
    var q = plain(input.value).trim(), terms = q ? q.split(/\s+/).map(forms) : [], hits = 0;
    Array.prototype.forEach.call(st.querySelectorAll(':scope > .st-card'), function (card) {
      var h = card.querySelector('h3'), section = h ? h.textContent : '', seen = 0, last = null;
      Array.prototype.forEach.call(card.querySelectorAll('.st-row'), function (row) {
        var hay = terms.length ? words(row, section) : '', ok = terms.every(function (f) { return f.some(function (w) { return hay.indexOf(w) >= 0; }); }), extra = chips(row);
        row.classList.toggle('sf-hide', !ok); row.classList.remove('sf-last'); if (extra) extra.classList.toggle('sf-hide', !ok);
        if (ok) { seen++; last = row; }
      });
      card.classList.toggle('sf-hide', !!terms.length && !seen);
      if (terms.length && last) last.classList.add('sf-last'); // no double line at the foot of a section
      hits += seen;
    });
    none.classList.toggle('sf-hide', !terms.length || hits > 0);
    x.hidden = !input.value;
    highlight(terms);
  }
  // marks the typed words where they show, without changing the page's own text
  function highlight(terms) {
    if (!window.Highlight || !window.CSS || !CSS.highlights) return;
    CSS.highlights.delete('set-find'); if (!terms.length) return;
    var all = [].concat.apply([], terms), hl = new Highlight(), n = 0;
    Array.prototype.forEach.call(st.querySelectorAll('.st-card:not(.sf-hide) > h3, .st-card:not(.sf-hide) .st-row:not(.sf-hide), .st-card:not(.sf-hide) .su-mini:not(.sf-hide)'), function (box) {
      var walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), t;
      while ((t = walk.nextNode())) {
        if (t.parentNode.nodeName === 'OPTION') continue;
        var low = plain(t.data);
        all.forEach(function (w) {
          for (var i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) { var r = new Range(); r.setStart(t, i); r.setEnd(t, i + w.length); hl.add(r); n++; }
        });
      }
    });
    if (n) CSS.highlights.set('set-find', hl);
  }

  // where you were is remembered while you search, and put back when the box is empty again
  function remember() { if (saved === null && !input.value) saved = pad.scrollTop; }
  function changed() {
    var q = input.value.trim();
    apply();
    if (q) pad.scrollTop = 0; else if (saved !== null) { pad.scrollTop = saved; saved = null; }
  }
  function clear() { input.value = ''; changed(); }
  function leave() { var t = document.querySelector('.tab[data-t=settings]'); if (t) t.click(); } // the gear again = back where you were

  function mount() {
    var head = st.querySelector(':scope > .st-head'); if (!head || (wrap && wrap.parentNode === st)) return;
    wrap = mk('div', 'sf'); wrap.setAttribute('role', 'search');
    input = mk('input'); input.type = 'text'; input.placeholder = 'Search settings'; input.spellcheck = false; input.setAttribute('aria-label', 'Search settings');
    x = mk('button', 'sf-x', '×'); x.type = 'button'; x.title = 'Clear search'; x.setAttribute('aria-label', 'Clear search'); x.hidden = true;
    x.onclick = function () { clear(); input.focus({ preventScroll: true }); };
    input.addEventListener('beforeinput', remember);
    input.addEventListener('input', changed);
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); if (input.value) clear(); else leave(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); input.select(); }
    });
    wrap.append(input, x);
    none = mk('div', 'sf-none sf-hide'); none.setAttribute('role', 'status');
    var again = mk('button', null, 'Clear search'); again.type = 'button'; again.onclick = function () { clear(); input.focus({ preventScroll: true }); };
    none.append(mk('span', null, 'No settings found'), again);
    head.after(wrap, none);
  }

  // is something open on top of the panel? Then Esc is its business
  function covered() {
    if (window.AsterisTour && AsterisTour.active && AsterisTour.active()) return true;
    if (document.body.classList.contains('fs-open')) return true;
    var pop = Array.prototype.some.call(document.querySelectorAll('.ib-pop,.sh-pop,.nd-menu,.ch-menu,.lk-pop,.ag-menu'), function (e) { var c = getComputedStyle(e); return e.getClientRects().length && c.visibility !== 'hidden' && +c.opacity > 0; });
    if (pop) return true;
    var r = main.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 3);
    return !!at && !main.contains(at);
  }
  window.addEventListener('keydown', function (e) {
    if (!input || !main.classList.contains('on')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { if (covered()) return; e.preventDefault(); input.focus({ preventScroll: true }); input.select(); return; }
    if (e.key !== 'Escape' || e.defaultPrevented || covered()) return;
    e.preventDefault(); if (input.value) clear(); else leave();
  });

  // the cards redraw themselves now and then (account, agents): keep them filtered
  new MutationObserver(function () { mount(); if (input && input.value) apply(); }).observe(st, { childList: true, subtree: true, characterData: true });
  // Settings always opens whole: leaving it empties the box
  new MutationObserver(function () {
    if (main.classList.contains('on')) { if (later !== null) { pad.scrollTop = later; later = null; } }
    else if (input && input.value) { input.value = ''; apply(); later = saved; saved = null; }
  }).observe(main, { attributes: true, attributeFilter: ['class'] });
  mount();
})();
