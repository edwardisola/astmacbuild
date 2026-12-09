/* Asterris code window: an editable code node. Syntax colours + a per-language badge, line numbers, Tab / Shift+Tab indent,
   auto-indent on Enter, Ctrl+S save / Ctrl+Shift+S save as. Save writes the file back; a new window saves into the folder node
   it's connected to (asks a name) or asks where with a Save dialog. Reloads when the file changes on disk (unless you have
   unsaved edits: then it asks). Backend: core/code.js. Also exposes AsterisCode.lang(name) for language badges elsewhere. */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function toast(t) { if (window.AsterisToast) AsterisToast(t); }
function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); } // same as core/code.js
function esc(s) { return s.replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; }); }

/* ---------- languages: name, badge text, badge colour, highlighter family ---------- */
var L = {
  js: ['JavaScript', 'JS', '#f1e05a', 'c'], mjs: ['JavaScript', 'JS', '#f1e05a', 'c'], cjs: ['JavaScript', 'JS', '#f1e05a', 'c'], jsx: ['React JSX', 'JSX', '#61dafb', 'c'],
  ts: ['TypeScript', 'TS', '#3178c6', 'c'], tsx: ['React TSX', 'TSX', '#3178c6', 'c'], py: ['Python', 'PY', '#3572a5', 'py'], ipynb: ['Notebook', 'NB', '#da5b0b', 'json'],
  json: ['JSON', '{}', '#cbcb41', 'json'], jsonc: ['JSON', '{}', '#cbcb41', 'c'], md: ['Markdown', 'MD', '#519aba', 'md'], markdown: ['Markdown', 'MD', '#519aba', 'md'],
  html: ['HTML', '<>', '#e34c26', 'ml'], htm: ['HTML', '<>', '#e34c26', 'ml'], xml: ['XML', 'XML', '#0060ac', 'ml'], svg: ['SVG', 'SVG', '#ffb13b', 'ml'], vue: ['Vue', 'VUE', '#41b883', 'ml'], svelte: ['Svelte', 'SV', '#ff3e00', 'ml'],
  css: ['CSS', 'CSS', '#663399', 'css'], scss: ['SCSS', 'SCSS', '#c6538c', 'css'], less: ['Less', 'LESS', '#1d365d', 'css'],
  go: ['Go', 'GO', '#00add8', 'c'], rs: ['Rust', 'RS', '#dea584', 'c'], java: ['Java', 'JAVA', '#b07219', 'c'], kt: ['Kotlin', 'KT', '#a97bff', 'c'], swift: ['Swift', 'SW', '#f05138', 'c'],
  c: ['C', 'C', '#555555', 'c'], h: ['C header', 'H', '#555555', 'c'], cpp: ['C++', 'C++', '#f34b7d', 'c'], cc: ['C++', 'C++', '#f34b7d', 'c'], hpp: ['C++ header', 'H++', '#f34b7d', 'c'],
  cs: ['C#', 'C#', '#178600', 'c'], php: ['PHP', 'PHP', '#4f5d95', 'c'], dart: ['Dart', 'DART', '#00b4ab', 'c'], scala: ['Scala', 'SC', '#c22d40', 'c'],
  rb: ['Ruby', 'RB', '#cc342d', 'py'], sh: ['Shell', '$_', '#89e051', 'py'], bash: ['Shell', '$_', '#89e051', 'py'], zsh: ['Shell', '$_', '#89e051', 'py'],
  ps1: ['PowerShell', 'PS', '#5391fe', 'py'], bat: ['Batch', 'BAT', '#c1f12e', 'py'], cmd: ['Batch', 'BAT', '#c1f12e', 'py'],
  yml: ['YAML', 'YML', '#cb171e', 'py'], yaml: ['YAML', 'YML', '#cb171e', 'py'], toml: ['TOML', 'TOML', '#9c4221', 'py'], ini: ['INI', 'INI', '#d1dbe0', 'py'], env: ['Env', 'ENV', '#ecd53f', 'py'],
  r: ['R', 'R', '#198ce7', 'py'], lua: ['Lua', 'LUA', '#000080', 'c'], sql: ['SQL', 'SQL', '#e38c00', 'sql'], txt: ['Text', 'TXT', '#8a8a8a', ''], log: ['Log', 'LOG', '#8a8a8a', ''], csv: ['CSV', 'CSV', '#237346', '']
};
var NAMES = { dockerfile: ['Dockerfile', 'DKR', '#384d54', 'py'], makefile: ['Makefile', 'MK', '#427819', 'py'], '.gitignore': ['Git ignore', 'GIT', '#f54d27', 'py'], '.env': ['Env', 'ENV', '#ecd53f', 'py'] };
function lang(name) {
  name = String(name || '').toLowerCase(); var base = name.replace(/^.*[\\/]/, '');
  var hit = NAMES[base] || L[(/\.([^.]+)$/.exec(base) || [])[1]];
  return hit ? { name: hit[0], abbr: hit[1], color: hit[2], fam: hit[3] } : { name: 'Plain text', abbr: 'TXT', color: '#8a8a8a', fam: '' };
}
function inkOn(hex) { var m = /^#(..)(..)(..)$/.exec(hex) || [0, '88', '88', '88']; var y = (parseInt(m[1], 16) * 299 + parseInt(m[2], 16) * 587 + parseInt(m[3], 16) * 114) / 1000; return y > 150 ? '#1b1b1b' : '#ffffff'; }
function badge(l, cls) { var b = mk('span', cls || 'cd-badge', l.abbr); b.style.background = l.color; b.style.color = inkOn(l.color); b.title = l.name; return b; }

/* ---------- highlighting ---------- */
var KW = {
  c: 'abstract|as|async|await|break|case|catch|class|const|continue|debugger|default|defer|delete|do|else|enum|export|extends|false|final|finally|fn|for|from|func|function|go|if|impl|implements|import|in|instanceof|interface|let|loop|match|mod|module|mut|namespace|new|nil|null|override|package|private|protected|pub|public|return|self|static|struct|super|switch|this|throw|throws|trait|true|try|type|typeof|undefined|use|using|val|var|void|where|while|with|yield|int|float|double|bool|boolean|char|string|long|short|unsigned|auto|include|define',
  py: 'and|as|assert|async|await|break|class|continue|def|del|elif|else|end|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield|then|fi|do|done|esac|function|local|export|echo|param|begin|rescue|ensure|module|require|unless|until|elsif|self|true|false|null',
  sql: 'select|from|where|and|or|not|insert|into|values|update|set|delete|create|table|drop|alter|index|join|left|right|inner|outer|on|group|by|order|having|limit|as|distinct|null|is|in|like|primary|key|foreign|references|union|all|case|when|then|else|end|exists|count|sum|avg|min|max'
};
var RX = {};
function rx(fam) {
  if (RX[fam]) return RX[fam];
  var str = '"(?:[^"\\\\\\n]|\\\\.)*"|\'(?:[^\'\\\\\\n]|\\\\.)*\'', num = '\\b(?:0x[\\da-f]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b', r;
  if (fam === 'c') r = '(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)|(`(?:[^`\\\\]|\\\\.)*`|' + str + ')|(' + num + ')|\\b(' + KW.c + ')\\b|([A-Za-z_$][\\w$]*)(?=\\s*\\()|(\\b[A-Z][\\w$]*\\b)';
  else if (fam === 'py') r = '(#[^\\n]*)|("""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|' + str + ')|(' + num + ')|\\b(' + KW.py + ')\\b|([A-Za-z_][\\w]*)(?=\\s*\\()|(\\$[\\w{]+\\}?|@\\w+)';
  else if (fam === 'sql') r = '(--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)|(' + str + ')|(' + num + ')|\\b(' + KW.sql + ')\\b|([A-Za-z_][\\w]*)(?=\\s*\\()|((?!))';
  else if (fam === 'json') r = '((?!))|("(?:[^"\\\\\\n]|\\\\.)*"(?=\\s*:))|(-?' + num + ')|\\b(true|false|null)\\b|("(?:[^"\\\\\\n]|\\\\.)*")|((?!))';
  else if (fam === 'css') r = '(\\/\\*[\\s\\S]*?\\*\\/)|(' + str + ')|(#[\\da-fA-F]{3,8}\\b|-?\\d*\\.?\\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\\b)|(@[\\w-]+|!important)|([\\w-]+)(?=\\s*:[^{}]*;)|([.#]?[\\w-]+(?=[^{};]*\\{))';
  else if (fam === 'ml') r = '(<!--[\\s\\S]*?-->)|(' + str + ')|((?!))|(<\\/?[\\w:-]+|\\/?>)|([\\w:-]+)(?==)|((?!))';
  else if (fam === 'md') r = '(^#{1,6} [^\\n]*)|(`[^`\\n]+`|```[\\s\\S]*?```)|(^\\s*(?:[-*+]|\\d+\\.) )|(\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__)|(\\[[^\\]\\n]+\\]\\([^)\\n]+\\))|((?!))';
  else return null;
  return (RX[fam] = new RegExp(r, fam === 'sql' ? 'gim' : 'gm'));
}
var CLS = [null, 'tk-c', 'tk-s', 'tk-n', 'tk-k', 'tk-f', 'tk-t'];
function highlight(text, fam) {
  var re = fam && text.length < 200000 && rx(fam); if (!re) return esc(text) + '\n';
  var out = '', last = 0, m; re.lastIndex = 0;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    var g = 1; while (g < m.length && m[g] === undefined) g++;
    out += esc(text.slice(last, m.index)) + (CLS[g] ? '<span class="' + CLS[g] + '">' + esc(m[0]) + '</span>' : esc(m[0])); last = m.index + m[0].length;
  }
  return out + esc(text.slice(last)) + '\n';
}

/* ---------- editor ---------- */
function build(c) {
  var x = {}; c.cd = x;
  x.root = mk('div', 'cd'); x.bar = mk('div', 'cd-bar');
  x.badge = mk('span', 'cd-badge'); x.path = mk('span', 'cd-path'); x.status = mk('span', 'cd-st');
  x.save = mk('button', 'cd-btn cd-save', 'Save'); x.saveAs = mk('button', 'cd-btn', 'Save as…'); x.reload = mk('button', 'cd-btn', '⟳'); x.reload.title = 'Reload from disk (drops unsaved edits)';
  x.save.title = 'Save (Ctrl+S)'; x.saveAs.title = 'Save to another file (Ctrl+Shift+S)';
  x.bar.append(x.badge, x.path, x.status, x.reload, x.saveAs, x.save);
  x.ask = mk('div', 'cd-ask'); x.askLbl = mk('span'); x.askIn = mk('input'); x.askIn.placeholder = 'file name, e.g. main.py'; x.askIn.spellcheck = false;
  x.askOk = mk('button', 'cd-btn cd-save', 'Save'); x.askNo = mk('button', 'cd-btn', 'Cancel'); x.ask.append(x.askLbl, x.askIn, x.askOk, x.askNo);
  x.banner = mk('div', 'cd-banner'); x.bannerTx = mk('span', null, 'This file changed on disk.'); x.bRe = mk('button', 'cd-btn', 'Load theirs'); x.bKeep = mk('button', 'cd-btn', 'Keep mine');
  x.banner.append(x.bannerTx, x.bRe, x.bKeep);
  x.ed = mk('div', 'cd-ed'); x.gut = mk('div', 'cd-gut'); x.hl = mk('pre', 'cd-hl'); x.ta = mk('textarea', 'cd-ta');
  x.ta.spellcheck = false; x.ta.wrap = 'off'; x.ta.setAttribute('autocapitalize', 'off'); x.ta.setAttribute('autocomplete', 'off');
  x.ed.append(x.gut, x.hl, x.ta); x.root.append(x.bar, x.ask, x.banner, x.ed);
  c.body.textContent = ''; c.body.appendChild(x.root);
  // the canvas keeps its hands off: no pan/drag/zoom/shortcuts from inside the editor
  x.root.addEventListener('mousedown', function (e) { if (e.button === 0 && !e.ctrlKey) e.stopPropagation(); });
  x.root.addEventListener('wheel', function (e) { if (!e.ctrlKey) e.stopPropagation(); });
  [x.save, x.saveAs, x.reload, x.askOk, x.askNo, x.bRe, x.bKeep].forEach(function (b) { b.onmousedown = function (e) { e.stopPropagation(); }; });
  x.save.onclick = function () { save(c, false); }; x.saveAs.onclick = function () { save(c, true); };
  x.reload.onclick = function () { post_({ type: 'codeReload', id: c.cdEl.id }); x.local = null; x.banner.style.display = 'none'; };
  x.askOk.onclick = function () { var n = x.askIn.value.trim(); if (!n) return x.askIn.focus(); x.ask.style.display = 'none'; post_({ type: 'codeSave', id: c.cdEl.id, text: x.ta.value, name: n }); };
  x.askNo.onclick = function () { x.ask.style.display = 'none'; };
  x.askIn.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') x.askOk.onclick(); if (e.key === 'Escape') x.askNo.onclick(); };
  x.bRe.onclick = function () { x.banner.style.display = 'none'; x.local = null; post_({ type: 'codeReload', id: c.cdEl.id }); };
  x.bKeep.onclick = function () { x.banner.style.display = 'none'; };
  x.ta.addEventListener('scroll', function () { x.hl.scrollTop = x.ta.scrollTop; x.hl.scrollLeft = x.ta.scrollLeft; x.gut.scrollTop = x.ta.scrollTop; });
  x.ta.addEventListener('input', function () { x.local = x.ta.value; paintCode(c); status(c); persist(c); });
  x.ta.addEventListener('keydown', function (e) { e.stopPropagation(); keys(c, e); });
  return x;
}
function insert(ta, s) { if (!document.execCommand('insertText', false, s)) { var a = ta.selectionStart; ta.setRangeText(s, a, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); } }
function keys(c, e) {
  var ta = c.cd.ta, v = ta.value, a = ta.selectionStart, b = ta.selectionEnd, mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(c, e.shiftKey); return; }
  if (e.key === 'Tab') {
    e.preventDefault(); var ls = v.lastIndexOf('\n', a - 1) + 1;
    if (a === b && !e.shiftKey) { insert(ta, '  '); return; }
    var le = v.indexOf('\n', b - (b > a && v[b - 1] === '\n' ? 1 : 0)); if (le < 0) le = v.length;
    var block = v.slice(ls, le), nb = e.shiftKey ? block.replace(/^( {1,2}|\t)/gm, '') : block.replace(/^/gm, '  ');
    ta.setSelectionRange(ls, le); insert(ta, nb); ta.setSelectionRange(ls, ls + nb.length); return;
  }
  if (e.key === 'Enter' && !mod) {
    e.preventDefault(); var st = v.lastIndexOf('\n', a - 1) + 1, ind = /^[ \t]*/.exec(v.slice(st, a))[0], prev = v.slice(st, a).trimEnd();
    if (/[{([:]$/.test(prev)) ind += '  '; insert(ta, '\n' + ind); return;
  }
}
function persist(c) { // keep the text in the canvas state (survives restarts), debounced
  clearTimeout(c.cd.pt); c.cd.pt = setTimeout(function () {
    var el = c.cdEl; if (!el) return; post_({ type: 'codeText', id: el.id, text: c.cd.ta.value });
  }, 700);
}
function dirty(c) { var el = c.cdEl, t = c.cd.ta.value, cfg = el.config || {}; return cfg.path || cfg.savedHash ? hash(t) !== cfg.savedHash : t.length > 0; }
function status(c) {
  var x = c.cd, el = c.cdEl, cfg = el.config || {}, d = dirty(c);
  x.status.textContent = cfg.missing ? 'file missing' : d ? '● unsaved' : cfg.path ? 'saved' : 'new';
  x.status.className = 'cd-st' + (d ? ' dirty' : '') + (cfg.missing ? ' bad' : ''); c.root.classList.toggle('cd-dirty', d);
}
function paintCode(c) {
  var x = c.cd, t = x.ta.value, l = c.cdLang;
  x.hl.innerHTML = highlight(t, l.fam);
  var n = t.split('\n').length; if (n !== x.lines) { x.lines = n; var s = ''; for (var i = 1; i <= n; i++) s += i + '\n'; x.gut.textContent = s; }
  x.hl.scrollTop = x.ta.scrollTop; x.hl.scrollLeft = x.ta.scrollLeft;
}
function save(c, as) {
  var x = c.cd, el = c.cdEl; if (!el) return; clearTimeout(x.pt);
  x.saving = true; post_({ type: 'codeSave', id: el.id, text: x.ta.value, as: !!as });
}
function paint(c, el) {
  var x = c.cd || build(c); c.cdEl = el;
  var cfg = el.config || {}, text = (el.data && el.data.text) || '', l = lang(cfg.path || el.title);
  if (!c.cdLang || c.cdLang.abbr !== l.abbr || c.cdLang.color !== l.color) { // badge in the toolbar and as the card's header icon
    c.cdLang = l; var nb = badge(l); x.badge.replaceWith(nb); x.badge = nb;
    var ico = c.root.querySelector('.cv-ico'); if (ico) { ico.textContent = l.abbr; ico.className = 'cv-ico cd-ico'; ico.style.background = l.color; ico.style.color = inkOn(l.color); ico.title = l.name; }
    x.lines = 0; x.paintedFor = null;
  }
  x.path.textContent = cfg.path || 'not saved yet'; x.path.title = cfg.path || '';
  x.reload.style.display = cfg.path ? '' : 'none';
  // the textarea is the source of truth while you type; take the state's text when it's newer (load / reload / save)
  var mine = x.local != null && x.local === x.ta.value;
  if (x.local != null && text === x.local) x.local = null; // the state caught up with what we typed
  if (!mine || x.reloaded) { if (x.ta.value !== text && document.activeElement !== x.ta) { x.ta.value = text; x.paintedFor = null; } x.reloaded = false; }
  else if (x.local == null && x.ta.value !== text) { x.ta.value = text; x.paintedFor = null; }
  if (x.paintedFor !== x.ta.value) { x.paintedFor = x.ta.value; paintCode(c); }
  status(c);
}
function cardOf(id) { var n = document.querySelector('.cv-card[data-id="' + id + '"]'); return n; }
function onMsg(d) {
  var n = cardOf(d.id), c = n && n._cd; // the card object is found through the DOM node
  if (d.type === 'codeFocus') { if (n) { focusCard(n); } return; }
  if (!c) return;
  var x = c.cd;
  if (d.type === 'codeSaved') {
    x.saving = false;
    if (d.needName) { x.askLbl.textContent = 'Save into ' + d.folder + ' as'; x.askIn.value = c.cdEl.title && c.cdEl.title !== 'Untitled' ? c.cdEl.title : ''; x.ask.style.display = 'flex'; x.askIn.focus(); return; }
    if (d.error) { toast('Couldn’t save: ' + d.error); return; }
    if (d.ok) { x.local = null; toast('Saved ' + d.path); }
    return;
  }
  if (d.type === 'codeDisk') {
    if (dirty(c)) { x.banner.style.display = 'flex'; return; } // you have unsaved edits: ask
    x.local = null; x.reloaded = true; post_({ type: 'codeReload', id: d.id });
  }
}
function focusCard(n) {
  var v = document.querySelector('.cv-view'); if (!v || !window.AsterisView) return; var r = v.getBoundingClientRect(), z = Math.max(0.6, AsterisView.get().z);
  var x = parseFloat(n.style.left) || 0, y = parseFloat(n.style.top) || 0; AsterisView.set(r.width / 2 - (x + n.offsetWidth / 2) * z, r.height / 2 - (y + n.offsetHeight / 2) * z, z);
  n.classList.remove('hk-flash'); void n.offsetWidth; n.classList.add('hk-flash'); setTimeout(function () { n.classList.remove('hk-flash'); }, 900);
}

/* rail button: + Code */
function ensureRail() {
  var rail = document.getElementById('rail'), first = rail && rail.querySelector('.rg');
  if (!first || !window.AsterisAdd || first.querySelector('.cd-rb')) return;
  var b = mk('div', 'rb tool cd-rb'); b.dataset.tip = 'Code: an editable code window. Save writes the file, or into a connected folder node'; b.dataset.k = 'code';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"/></svg>';
  b.onclick = function () { var t = document.querySelector('.tab[data-t=canvas]'); if (t) t.click(); setTimeout(function () { AsterisAdd('code'); }, 40); };
  first.appendChild(b);
}
setInterval(ensureRail, 1000); ensureRail();

window.AsterisCode = {
  paint: function (c, el) { try { c.root._cd = c; paint(c, el); } catch (e) { if (window.console) console.error('code', e); } },
  onMsg: onMsg, lang: lang, badge: badge, highlight: highlight
};
})();
