/* Asterris agent setup wizard: finds which coding-agent CLIs are installed on this computer and lets the user pick
   which ones Asterris should use (and which one new workers start with). Opens once after the start screen
   (Continue locally / Sign in), and any time from Settings → Agents → "Run setup again".
   The scan, install and saving happen in the backend (core/agents.js); this file is only the UI. */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function S() { return window.AsterisState || {}; }
function scan() { return S().agents || null; }
function installs() { return S().agentInstalls || {}; }
function modeChosen() { try { return !!localStorage.getItem('asterris-mode'); } catch (e) { return true; } }
var IS_MAC = /Mac/i.test(navigator.platform || '');

var back = null, step = 'pick', chosen = null, def = '', forced = false, sig = '', showAll = false, copied = '', finished = false, seen = {};

function rows() { return (scan() && scan().agents) || []; }
var rows_ = rows;
function initChoice() {
  var s = S().settings || {}, list = rows(), en = s.enabledAgents;
  chosen = {}; seen = {};
  list.forEach(function (a) { if (a.installed) seen[a.id] = 1; if (a.installed && a.supported && (!en || en.indexOf(a.id) >= 0)) chosen[a.id] = true; });
  def = s.defaultAgent && chosen[s.defaultAgent] ? s.defaultAgent : (Object.keys(chosen)[0] || '');
}
// an agent installed while the wizard is open (Install button, or by hand + Rescan) gets ticked
function noticeNew() {
  if (!chosen) return;
  rows().forEach(function (a) { if (a.installed && !seen[a.id]) { seen[a.id] = 1; chosen[a.id] = true; if (!def) def = a.id; } });
}
function open(fromSettings) {
  forced = !!fromSettings; step = 'pick'; chosen = null; sig = ''; showAll = false;
  if (!back) { back = mk('div', 'su-back'); document.body.appendChild(back); }
  post_({ type: 'rescanAgents' }); paint(true);
}
function close() { if (back) back.remove(); back = null; }

function badge(a) {
  if (!a.supported) return mk('span', 'su-tag dim', IS_MAC ? 'Windows only' : 'macOS / Linux only');
  if (!a.installed) return mk('span', 'su-tag dim', 'not installed');
  if (a.signedIn === true) return mk('span', 'su-tag ok', '✓ signed in');
  if (a.signedIn === false) return mk('span', 'su-tag warn', 'sign-in needed');
  return mk('span', 'su-tag dim', 'installed');
}
function copy(text, key) {
  try { navigator.clipboard.writeText(text); } catch (e) { }
  copied = key; sig = ''; paint(true); setTimeout(function () { if (copied === key) { copied = ''; sig = ''; paint(true); } }, 1500);
}

function installedRow(a) {
  var r = mk('label', 'su-row' + (chosen[a.id] ? ' on' : ''));
  var cb = mk('input'); cb.type = 'checkbox'; cb.checked = !!chosen[a.id];
  cb.onchange = function () { if (cb.checked) chosen[a.id] = true; else delete chosen[a.id]; if (!chosen[def]) def = Object.keys(chosen)[0] || ''; sig = ''; paint(true); };
  var mid = mk('div', 'su-mid'), top = mk('div', 'su-top');
  top.append(mk('b', null, a.label), mk('span', 'su-vendor', a.vendor), badge(a));
  mid.append(top, mk('div', 'su-sub', (a.version ? a.version + ' · ' : '') + (a.blurb || '')));
  if (a.note) mid.appendChild(mk('div', 'su-sub su-warn', '⚠ ' + a.note + (a.install ? ' (' + a.install + ')' : '')));
  var star = mk('button', 'su-def' + (def === a.id ? ' on' : ''), def === a.id ? '★ Default' : 'Make default');
  star.type = 'button'; star.disabled = !chosen[a.id];
  star.onclick = function (e) { e.preventDefault(); def = a.id; sig = ''; paint(true); };
  r.append(cb, mid, star); return r;
}
function availableRow(a) {
  var r = mk('div', 'su-row avail' + (a.supported ? '' : ' off')), mid = mk('div', 'su-mid'), top = mk('div', 'su-top');
  top.append(mk('b', null, a.label), mk('span', 'su-vendor', a.vendor), badge(a));
  mid.append(top, mk('div', 'su-sub', a.blurb || ''));
  if (a.installNote) mid.appendChild(mk('div', 'su-sub su-warn', a.installNote));
  var acts = mk('div', 'su-acts'), job = installs()[a.id];
  if (a.supported && a.install) {
    var code = mk('code', 'su-cmd', a.install); code.title = 'Click to copy'; code.onclick = function () { copy(a.install, a.id); };
    mid.appendChild(code);
    if (job && job.state === 'running') acts.appendChild(mk('span', 'su-tag warn', 'Installing…'));
    else {
      var go = mk('button', 'su-btn', job && job.state === 'error' ? 'Retry install' : 'Install'); go.type = 'button';
      go.onclick = function () { post_({ type: 'installAgent', id: a.id }); sig = ''; };
      acts.appendChild(go);
    }
    var cp = mk('button', 'su-btn ghost', copied === a.id ? 'Copied ✓' : 'Copy'); cp.type = 'button'; cp.onclick = function () { copy(a.install, a.id); }; acts.appendChild(cp);
    if (job && job.state !== 'running' && job.tail) mid.appendChild(mk('pre', 'su-log' + (job.state === 'error' ? ' bad' : ''), job.tail));
  }
  if (a.docs) { var d = mk('a', 'su-link', 'Docs ↗'); d.href = a.docs; d.target = '_blank'; d.rel = 'noopener'; acts.appendChild(d); }
  r.append(mid, acts); return r;
}

function paint(force) {
  if (!back) return;
  var sc = scan(), list = rows();
  var s2 = JSON.stringify([step, sc && sc.at, sc && sc.scanning, list.map(function (a) { return [a.id, a.installed, a.version, a.signedIn]; }), installs(), chosen, def, showAll, copied]);
  if (!force && s2 === sig) return; sig = s2;
  if (sc && !sc.scanning && chosen === null) initChoice(); else if (sc && !sc.scanning) noticeNew();
  var box = mk('div', 'su-box'), keep = back.querySelector('.su-list'), st = keep ? keep.scrollTop : 0;
  back.textContent = ''; back.appendChild(box);
  var hd = mk('div', 'su-hd'), logo = mk('img', 'su-logo'); logo.src = 'logo.png'; logo.alt = '';
  var ht = mk('div'); ht.append(mk('h2', null, step === 'pick' ? 'Choose your coding agents' : 'You’re all set'),
    mk('p', null, step === 'pick' ? 'Asterris runs the agent CLIs already on this computer, each signed in with its own account. Pick the ones you want to use.' : 'Here’s how your agents will start.'));
  hd.append(logo, ht);
  if (forced) { var x = mk('button', 'su-x', '×'); x.type = 'button'; x.title = 'Close'; x.onclick = close; hd.appendChild(x); }
  box.appendChild(hd);

  if (step === 'pick') {
    var body = mk('div', 'su-list');
    if (!sc || (sc.scanning && !list.length)) { body.appendChild(mk('div', 'su-scan', 'Looking for agent CLIs on this computer…')); }
    else {
      var inst = list.filter(function (a) { return a.installed; }), avail = list.filter(function (a) { return !a.installed; });
      avail.sort(function (p, q) { return (q.supported ? 1 : 0) - (p.supported ? 1 : 0) || (q.popular ? 1 : 0) - (p.popular ? 1 : 0); });
      body.appendChild(mk('div', 'su-h', 'On this computer' + (inst.length ? ' · ' + inst.length : '') + (sc.scanning ? ' · scanning…' : '')));
      if (!inst.length) body.appendChild(mk('div', 'su-empty', 'No agent CLIs found yet. Install one below (Claude Code, Codex and Gemini CLI are the most common), then press Rescan.'));
      inst.forEach(function (a) { body.appendChild(installedRow(a)); });
      var shown = showAll ? avail : avail.filter(function (a) { return a.supported && a.popular; });
      if (avail.length) body.appendChild(mk('div', 'su-h', 'Available to install'));
      shown.forEach(function (a) { body.appendChild(availableRow(a)); });
      if (shown.length < avail.length) { var more = mk('button', 'su-more', 'Show ' + (avail.length - shown.length) + ' more agents'); more.type = 'button'; more.onclick = function () { showAll = true; sig = ''; paint(true); }; body.appendChild(more); }
    }
    box.appendChild(body); body.scrollTop = st;
    var ft = mk('div', 'su-ft'), re = mk('button', 'su-btn ghost', sc && sc.scanning ? 'Scanning…' : '↻ Rescan'); re.type = 'button';
    re.disabled = !!(sc && sc.scanning); re.onclick = function () { post_({ type: 'rescanAgents' }); };
    var n = chosen ? Object.keys(chosen).length : 0, next = mk('button', 'su-go', n ? 'Continue with ' + n + ' agent' + (n === 1 ? '' : 's') : 'Continue');
    next.type = 'button'; next.disabled = !sc || (sc.scanning && !list.length);
    next.onclick = function () { step = 'done'; sig = ''; paint(true); };
    ft.append(re, mk('span', 'su-grow'), next); box.appendChild(ft);
  } else {
    var ids = Object.keys(chosen || {}), body2 = mk('div', 'su-list');
    if (!ids.length) body2.appendChild(mk('div', 'su-empty', 'No agents selected. You can come back any time from Settings → Agents.'));
    ids.forEach(function (id) {
      var a = list.filter(function (x) { return x.id === id; })[0]; if (!a) return;
      var r = mk('div', 'su-row'), mid = mk('div', 'su-mid'), top = mk('div', 'su-top');
      top.append(mk('b', null, a.label), id === def ? mk('span', 'su-tag ok', '★ default') : mk('span'), badge(a));
      mid.append(top, mk('div', 'su-sub', a.signedIn === true ? 'Ready to go.' : a.signIn || 'It will ask you to sign in the first time a worker starts.'));
      r.appendChild(mid); body2.appendChild(r);
    });
    body2.appendChild(mk('div', 'su-note', 'Each worker on the canvas can still switch agent, model and sign-in from its header. Change this list any time in Settings → Agents.'));
    box.appendChild(body2);
    var ft2 = mk('div', 'su-ft'), bk = mk('button', 'su-btn ghost', '← Back'); bk.type = 'button'; bk.onclick = function () { step = 'pick'; sig = ''; paint(true); };
    var done = mk('button', 'su-go', 'Start using Asterris'); done.type = 'button';
    done.onclick = function () { finished = true; post_({ type: 'agentsSetup', enabled: ids, defaultAgent: def }); close(); };
    ft2.append(bk, mk('span', 'su-grow'), done); box.appendChild(ft2);
  }
}

/* Settings → Agents card (index.html calls this when it builds the settings page) */
function settingsCard(root) {
  var card = mk('section', 'st-card su-card'); card.appendChild(mk('h3', null, 'Agents'));
  var head = mk('div', 'st-row'), l = mk('div', 'st-l');
  l.append(mk('b', null, 'Coding agents'), mk('span', 'dim', 'Which agent CLIs Asterris offers for new workers, and which one is the default.'));
  var b = mk('button', 'su-btn', 'Run setup again'); b.type = 'button'; b.onclick = function () { open(true); };
  head.append(l, b); card.appendChild(head);
  var listEl = mk('div', 'su-mini'); card.appendChild(listEl);
  // which agent CLI answers the canvas assistant (same choice as the picker in the assistant bar)
  var ar = mk('div', 'st-row'), al = mk('div', 'st-l'), asel = mk('div', 'su-advin');
  al.append(mk('b', null, 'Canvas assistant'), mk('span', 'dim', 'Which agent answers the assistant bar, its model, and how it signs in.'));
  var aAg = mk('select', 'st-in'), aMd = mk('select', 'st-in'), aAu = mk('select', 'st-in');
  aAg.onchange = function () { post_({ type: 'assistantAgent', agent: aAg.value }); ar.k = ''; };
  aMd.onchange = function () { post_({ type: 'assistantAgent', agent: aAg.value, model: aMd.value }); };
  aAu.onchange = function () {
    var o = aAu.options[aAu.selectedIndex]; if (o && o.dataset.provider && window.AsterisKeys) { AsterisKeys.open(o.dataset.provider); ar.k = ''; return; }
    post_({ type: 'assistantAgent', agent: aAg.value, auth: aAu.value });
  };
  asel.append(aAg, aMd, aAu); ar.append(al, asel); card.appendChild(ar);
  function refreshAsst() {
    var st = S(), s = st.settings || {}, rows = rows_(), A = st.assistant || {}, keys = (st.apiKeys && st.apiKeys.providers) || {};
    var list = rows.filter(function (a) { return a.installed && a.headless && (!s.enabledAgents || s.enabledAgents.indexOf(a.id) >= 0 || a.id === A.agent); });
    var k = JSON.stringify([list.map(function (a) { return a.id; }), A, Object.keys(keys).map(function (p) { return p + keys[p].saved; })]);
    if (ar.k === k || [aAg, aMd, aAu].indexOf(document.activeElement) >= 0) return; ar.k = k;
    aAg.textContent = ''; aMd.textContent = ''; aAu.textContent = '';
    if (!list.length) { var o = mk('option', null, 'No agent installed'); o.value = ''; aAg.appendChild(o); aAg.disabled = true; aMd.style.display = aAu.style.display = 'none'; return; }
    aAg.disabled = false;
    list.forEach(function (a) { var o = mk('option', null, a.label); o.value = a.id; aAg.appendChild(o); }); aAg.value = A.agent || '';
    var a = list.filter(function (x) { return x.id === A.agent; })[0] || list[0];
    aMd.style.display = a.models && a.models.length > 1 ? '' : 'none';
    (a.models || []).forEach(function (m) { var o = mk('option', null, m[0] ? m[1] : 'default model'); o.value = m[0]; aMd.appendChild(o); }); aMd.value = A.model || '';
    var auths = a.auths || [['subscription', 'Own sign-in', '']]; aAu.style.display = auths.length > 1 ? '' : 'none';
    auths.forEach(function (o2) { var miss = o2[2] && !(keys[o2[2]] && keys[o2[2]].saved), op = mk('option', null, o2[1] + (miss ? ' (add key…)' : '')); op.value = o2[0]; if (miss) op.dataset.provider = o2[2]; aAu.appendChild(op); });
    aAu.value = A.auth || 'subscription';
  }
  var adv = mk('div', 'su-adv'); card.appendChild(adv);
  function refresh() {
    var s = S().settings || {}, list = rows(), en = s.enabledAgents;
    var k = JSON.stringify([list.map(function (a) { return [a.id, a.installed, a.version, a.signedIn]; }), en, s.defaultAgent]);
    if (card.k === k) return; card.k = k; listEl.textContent = ''; adv.textContent = '';
    var use = list.filter(function (a) { return a.installed && (!en || en.indexOf(a.id) >= 0); });
    if (!list.length) listEl.appendChild(mk('span', 'dim', 'Scanning…'));
    else if (!use.length) listEl.appendChild(mk('span', 'dim', 'No agents selected yet.'));
    use.forEach(function (a) {
      var c = mk('span', 'su-chip' + (a.id === s.defaultAgent ? ' def' : ''), (a.id === s.defaultAgent ? '★ ' : '') + a.label);
      c.title = (a.version || '') + (a.signedIn === false ? ' · sign-in needed' : ''); listEl.appendChild(c);
    });
    // per-agent command and extra arguments (for custom installs or wrapper scripts)
    use.forEach(function (a) {
      var key = a.id === 'claude' ? 'claudeCommand' : a.id + 'Command', xkey = a.id === 'claude' ? 'extraClaudeArgs' : a.id + 'ExtraArgs';
      var r = mk('div', 'st-row'), ll = mk('div', 'st-l'); ll.append(mk('b', null, a.label), mk('span', 'dim', 'Command, then extra arguments passed every time it starts.'));
      var box = mk('div', 'su-advin'), c1 = mk('input', 'st-in'), c2 = mk('input', 'st-in');
      c1.value = s[key] || a.command || ''; c1.placeholder = a.cmd || a.id; c2.value = s[xkey] || ''; c2.placeholder = 'extra arguments';
      var save = function () { var v = {}; v[key] = c1.value.trim() || a.cmd || a.id; v[xkey] = c2.value; post_({ type: 'settings', value: v }); };
      [c1, c2].forEach(function (i) { i.onkeydown = function (e) { e.stopPropagation(); }; i.onchange = save; });
      box.append(c1, c2); r.append(ll, box); adv.appendChild(r);
    });
  }
  refresh(); refreshAsst(); setInterval(function () { if (document.body.contains(card)) { refresh(); refreshAsst(); } }, 1000);
  root.insertBefore(card, root.children[2] || null);
}

window.AsterisSetup = { open: open, close: close, settingsCard: settingsCard };

// first run: once the start screen is answered, show the wizard if the agents haven't been set up yet
setInterval(function () {
  var s = S().settings;
  if (back) { paint(false); return; }
  if (!s || s.agentsSetupDone || finished || !modeChosen() || document.querySelector('.ag-back')) return;
  open(false);
}, 400);
})();
