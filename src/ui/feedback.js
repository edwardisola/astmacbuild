/* Asterris feedback: a small circle in the bottom-right corner that opens a "report a bug / share an idea" box.
   Reports go to the send-feedback edge function (table public.feedback in Supabase).
   Only what the person sees in the box is sent: their text, optional email (when signed out), and, if the box is ticked,
   the diagnostics shown in the preview (app version, system, plan, the last few app errors). Never files, paths or canvas content. */
(function () {
'use strict';
var URL_ = 'https://hkizjlahyyixzwjmtxev.supabase.co/functions/v1/send-feedback', KEY = 'sb_publishable_RF0-htj6j7on8N0MyI9qlw_f7-C-ReL';
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }

/* ---------- a small rolling log of this session's errors (kept in memory only) ---------- */
var errs = [];
function note(s) { s = String(s == null ? '' : s).replace(/[A-Za-z]:\\[^\s'")]+/g, '<path>').replace(/\/(?:Users|home)\/[^\s'")]+/g, '<path>').slice(0, 300); errs.push(new Date().toISOString().slice(11, 19) + ' ' + s); if (errs.length > 15) errs.shift(); }
window.addEventListener('error', function (e) { note((e.message || 'error') + (e.filename ? ' @' + String(e.filename).split(/[\\/]/).pop() + ':' + e.lineno : '')); });
window.addEventListener('unhandledrejection', function (e) { note('unhandled: ' + (e.reason && e.reason.message || e.reason)); });
var ce = console.error; console.error = function () { try { note('console.error: ' + Array.prototype.slice.call(arguments).map(function (a) { return a && a.message || (typeof a === 'object' ? '[object]' : a); }).join(' ')); } catch (e) { } return ce.apply(console, arguments); };

function os() { var u = navigator.userAgent, m; if ((m = /Windows NT ([\d.]+)/.exec(u))) return 'Windows ' + m[1]; if ((m = /Mac OS X ([\d_.]+)/.exec(u))) return 'macOS ' + m[1].replace(/_/g, '.'); if (/Linux/.test(u)) return 'Linux'; return navigator.platform || 'unknown'; }
function plan() { try { return localStorage.getItem('asterris-plan') || 'local'; } catch (e) { return 'local'; } }
function diag() {
  return ['App version: ' + (window.AsterisVersion || 'unknown'), 'System: ' + os(), 'Plan: ' + plan(), 'Window: ' + innerWidth + 'x' + innerHeight,
    errs.length ? 'Recent errors:\n' + errs.join('\n') : 'Recent errors: none'].filter(Boolean).join('\n');
}

/* ---------- the circle ---------- */
var BUG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7.5a3 3 0 0 1 6 0V9H9z"/><path d="M7.5 9h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M12 12v6M4 11h3.5M16.5 11H20M5 18l2.7-1.5M19 18l-2.7-1.5M5.5 5.5 8.5 7.5M18.5 5.5l-3 2"/></svg>';
var btn = null, dlg = null, kind = 'bug', sending = false;
function mount() {
  if (btn || !document.body) return;
  btn = mk('button', 'fb-btn'); btn.innerHTML = BUG; btn.title = 'Report a bug or share an idea'; btn.setAttribute('aria-label', 'Send feedback');
  btn.onclick = function () { dlg ? close() : open(); }; document.body.appendChild(btn);
}
function signedIn() { try { return !!(window.AsterrisAccount && AsterrisAccount.sb && localStorage.getItem('asterris-mode') === 'cloud'); } catch (e) { return false; } }
function token() {
  try { var sb = window.AsterrisAccount && AsterrisAccount.sb; if (!sb) return Promise.resolve(null); return sb.auth.getSession().then(function (r) { return r && r.data && r.data.session && r.data.session.access_token || null; }, function () { return null; }); }
  catch (e) { return Promise.resolve(null); }
}

/* ---------- the box ---------- */
function open() {
  close(); sending = false;
  dlg = mk('div', 'fb-back'); var box = mk('div', 'fb-box'); dlg.appendChild(box); document.body.appendChild(dlg);
  dlg.addEventListener('mousedown', function (e) { if (e.target === dlg && !sending) close(); });
  var hd = mk('div', 'fb-hd'); hd.appendChild(mk('b', null, 'Send feedback')); var x = mk('button', 'fb-x', '×'); x.onclick = close; hd.appendChild(x); box.appendChild(hd);
  var tg = mk('div', 'fb-tg'), kb = mk('button', 'on', 'Something’s broken'), ki = mk('button', null, 'An idea');
  function pick(k) { kind = k; kb.className = k === 'bug' ? 'on' : ''; ki.className = k === 'idea' ? 'on' : ''; ta.placeholder = k === 'bug' ? 'What happened? What did you expect instead? Steps to reproduce help a lot.' : 'What would make Asterris better for you?'; }
  kb.onclick = function () { pick('bug'); }; ki.onclick = function () { pick('idea'); }; tg.append(kb, ki); box.appendChild(tg);
  var ta = mk('textarea', 'fb-ta'); ta.maxLength = 4000; ta.rows = 6; box.appendChild(ta);
  var em = null;
  if (!signedIn()) { em = mk('input', 'fb-em'); em.type = 'email'; em.placeholder = 'Your email (optional, only if you’d like a reply)'; em.maxLength = 200; box.appendChild(em); }
  var dl = mk('label', 'fb-dg'), cb = mk('input'); cb.type = 'checkbox'; cb.checked = true; dl.append(cb, mk('span', null, 'Include diagnostics (version, system, recent errors)'));
  var pv = mk('pre', 'fb-pv', diag()); box.append(dl, pv);
  cb.onchange = function () { pv.style.display = cb.checked ? '' : 'none'; };
  box.appendChild(mk('div', 'fb-note', 'Nothing else is sent: no files, folder paths, conversations or canvas content.'));
  var ft = mk('div', 'fb-ft'), msg = mk('span', 'fb-msg'), go = mk('button', 'fb-go', 'Send'); ft.append(msg, go); box.appendChild(ft);
  pick('bug'); setTimeout(function () { ta.focus(); }, 30);
  box.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape' && !sending) close(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go.click(); });
  go.onclick = function () {
    var text = ta.value.trim(); if (!text) { msg.textContent = 'Please write a few words first.'; msg.className = 'fb-msg bad'; ta.focus(); return; }
    sending = true; go.disabled = true; msg.className = 'fb-msg'; msg.textContent = 'Sending…';
    token().then(function (tk) {
      return fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + (tk || KEY) },
        body: JSON.stringify({ kind: kind, message: text, email: em ? em.value.trim() : '', version: window.AsterisVersion || '', os: os(), plan: plan(), diagnostics: cb.checked ? diag() : '' }) });
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || 'Couldn’t send that. Please try again.'); }); })
      .then(function () { thanks(box); }, function (e) { sending = false; go.disabled = false; msg.className = 'fb-msg bad'; msg.textContent = (e && e.message) || 'Couldn’t send that. Please try again.'; });
  };
}
function thanks(box) {
  box.textContent = ''; var hd = mk('div', 'fb-hd'); hd.appendChild(mk('b', null, 'Thank you')); var x = mk('button', 'fb-x', '×'); x.onclick = close; hd.appendChild(x); box.appendChild(hd);
  box.appendChild(mk('p', 'fb-p', 'Got it. Every report is read, and it really does shape what gets fixed next.'));
  var ft = mk('div', 'fb-ft'), ok = mk('button', 'fb-go', 'Close'); ok.onclick = close; ft.append(mk('span', 'fb-msg'), ok); box.appendChild(ft); sending = false; setTimeout(function () { if (dlg) close(); }, 5500);
}
function close() { if (dlg) dlg.remove(); dlg = null; }
window.AsterisFeedback = { open: open, note: note };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
