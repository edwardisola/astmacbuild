/* Asterris start screen: continue locally, or sign in and keep your canvases in the cloud (Supabase).
   Works in the web app and the desktop app. Cloud save stores the layout (canvases, workers' names/positions/folders/agents,
   links, groups, notes and cards); see core/canvassync.js. */
(function () {
'use strict';
var SITE = 'https://www.asterriscode.com';
var SUPABASE_URL = 'https://hkizjlahyyixzwjmtxev.supabase.co';
var SUPABASE_KEY = 'sb_publishable_RF0-htj6j7on8N0MyI9qlw_f7-C-ReL';
var LS = { mode: 'asterris-mode', upsell: 'asterris-upsell-shown' };
function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function toast(t) { if (window.AsterisToast) AsterisToast(t); }
function openSite(path) { try { window.open(SITE + path, '_blank'); } catch (e) { } }

var sb = null, user = null, overlay = null;
// Canvas sync is a paid feature: Standard ($4.99/month, stored as "pro"), Plus, Premium ("advanced") or Premium Max. The database enforces it too.
var PAID = { pro: 1, plus: 1, advanced: 1, premium: 1, premium_max: 1 }, PRO_PRICE = '$4.99/month', plan = null;
var REMOTE = { plus: 1, advanced: 1, premium: 1, premium_max: 1 }; // plans with remote control
// The backend needs the signed-in session for canvas hosts and handoff (handoff.js): sent on sign-in, plan check and token refresh.
var session = null;
function postCloud() {
  var on = sb && user && session && get(LS.mode) === 'cloud';
  post_({ type: 'cloudAuth', cloud: on ? { url: SUPABASE_URL, key: SUPABASE_KEY, token: session.access_token, userId: user.id, paid: !!PAID[plan], plan: plan } : null });
  if (window.AsterisRemote) AsterisRemote.set(on && REMOTE[plan] ? { userId: user.id, token: session.access_token } : null);
}
// Renew the sign-in even while the window is hidden or minimised (by default the library stops then, and this computer
// drops off after an hour). Called once the client has finished starting.
function keepSignedIn() { if (sb && sb.auth.startAutoRefresh) sb.auth.startAutoRefresh(); }
function refreshNow() { if (sb && user && get(LS.mode) === 'cloud') sb.auth.refreshSession().then(function () { postCloud(); }, function () { }); }
// tell the rest of the app which plan this is (the free-plan watermark follows it); null = signed out
function announcePlan(p) { try { window.dispatchEvent(new CustomEvent('asterris-plan', { detail: { plan: p } })); } catch (e) { } }
function loadPlan() {
  if (!sb || !user) return Promise.resolve(null);
  return sb.from('profiles').select('plan').eq('id', user.id).maybeSingle().then(function (r) { plan = r.error ? null : ((r.data && r.data.plan) || 'local'); if (plan) announcePlan(plan); return plan; }, function () { plan = null; return null; });
}

/* ---------- start screen ---------- */
function screen(view, msg) {
  if (overlay) overlay.remove(); overlay = mk('div', 'ag-back'); var box = mk('div', 'ag-box');
  var logo = mk('img', 'ag-logo'); logo.src = 'logo.png'; logo.alt = ''; box.appendChild(logo);
  if (view === 'choose') {
    box.append(mk('h2', null, 'Welcome to Asterris'), mk('p', null, 'Your agents always run on this computer. Choose where your canvas is saved.'));
    var cloud = mk('button', 'ag-opt'); cloud.innerHTML = '<b>Sign in</b><span>Sync your canvas to your account and open it on any computer (Standard, ' + PRO_PRICE + ').</span>';
    cloud.onclick = function () { screen('signin'); };
    var local = mk('button', 'ag-opt'); local.innerHTML = '<b>Continue locally</b><span>Free. Nothing leaves this computer. No account needed.</span>';
    local.onclick = function () { set(LS.mode, 'local'); close(); paintRail(); };
    box.append(cloud, local);
  } else if (view === 'signin') {
    box.append(mk('h2', null, 'Sign in to Asterris'));
    var f = mk('form', 'ag-form'), em = mk('input'), pw = mk('input'), go = mk('button', 'ag-go', 'Sign in'), out = mk('p', 'ag-msg', msg || '');
    em.type = 'email'; em.placeholder = 'Email'; em.required = true; em.autocomplete = 'email';
    pw.type = 'password'; pw.placeholder = 'Password'; pw.required = true; pw.autocomplete = 'current-password';
    [em, pw].forEach(function (i) { i.onkeydown = function (e) { e.stopPropagation(); }; });
    f.append(em, pw, go, out);
    f.onsubmit = function (e) {
      e.preventDefault(); if (!sb) { out.textContent = 'Can’t reach the sign-in service. Check your connection.'; return; }
      go.disabled = true; out.textContent = '';
      sb.auth.signInWithPassword({ email: em.value.trim(), password: pw.value }).then(function (r) {
        go.disabled = false;
        if (r.error) { out.textContent = /confirm/i.test(r.error.message) ? 'Please confirm your email first (check your inbox).' : r.error.message; return; }
        set(LS.mode, 'cloud'); user = r.data.user; close(); paintRail(); startSync(true);
      });
    };
    var links = mk('div', 'ag-links'), up = mk('button', 'ag-skip', 'Create an account'), fg = mk('button', 'ag-skip', 'Forgot password?'), back = mk('button', 'ag-skip', 'Back');
    up.type = fg.type = back.type = 'button';
    up.onclick = function () { openSite('/account.html?mode=signup'); out.textContent = 'Create your account in the browser, confirm your email, then sign in here.'; };
    fg.onclick = function () { openSite('/account.html'); };
    back.onclick = function () { screen('choose'); };
    links.append(up, fg, back); box.append(f, links);
    setTimeout(function () { em.focus(); }, 30);
  } else if (view === 'upgrade') { // signed in on the free plan
    box.append(mk('h2', null, 'Canvas sync is part of Standard'), mk('p', null, 'You’re signed in. Standard (' + PRO_PRICE + ') keeps your canvas in sync with your account, so you can open it on any computer. Without it, everything keeps working on this computer.'));
    var see = mk('button', 'ag-opt'); see.innerHTML = '<b>Upgrade to Standard</b><span>' + PRO_PRICE + ' · opens asterriscode.com</span>';
    see.onclick = function () { openSite('/plans.html'); };
    var again = mk('button', 'ag-opt'); again.innerHTML = '<b>I’ve upgraded</b><span>Check my plan again</span>';
    again.onclick = function () { close(); startSync(true); };
    var stay = mk('button', 'ag-opt'); stay.innerHTML = '<b>Keep working on this computer</b><span>Upgrade any time from the account button in the left bar.</span>';
    stay.onclick = function () { close(); };
    box.append(see, again, stay);
  }
  overlay.appendChild(box); document.body.appendChild(overlay);
}
function close() { if (overlay) overlay.remove(); overlay = null; }

/* ---------- plan check ---------- */
var syncing = false, status = 'idle';
function startSync(justSignedIn) {
  if (!sb || !user || syncing) return; syncing = true;
  loadPlan().then(function (p) {
    postCloud();
    if (p == null) { syncing = false; status = 'error'; paintRail(); return; } // couldn't reach the account: try again next launch
    if (!PAID[p]) { // free plan: stay signed in, keep everything on this computer
      syncing = false; status = 'locked'; paintRail();
      if (justSignedIn || get(LS.upsell) !== user.id) { set(LS.upsell, user.id); screen('upgrade'); }
      return;
    }
    status = 'idle'; syncing = false; paintRail(); // the backend saves and fetches the canvases (core/canvassync.js)
  });
}
/* ---------- account button in the left rail ---------- */
function paintRail() {
  var rail = document.getElementById('rail'); if (!rail) return;
  var b = rail.querySelector('.ag-me'); if (!b) { b = mk('div', 'rb ag-me'); rail.appendChild(b); b.onclick = accountMenu; }
  var mode = get(LS.mode), m = user && (user.user_metadata || {});
  b.textContent = ''; b.classList.toggle('local', mode !== 'cloud');
  if (mode === 'cloud' && user) {
    if (m.avatar_url) { var img = mk('img'); img.src = m.avatar_url; img.referrerPolicy = 'no-referrer'; img.alt = ''; b.appendChild(img); } else b.appendChild(document.createTextNode((user.email || '?')[0].toUpperCase()));
    b.appendChild(mk('i', 'ag-dot s-' + status));
    b.dataset.tip = (m.full_name || user.email) + ' · ' + ({ saving: 'saving to cloud…', saved: 'saved to cloud', error: 'cloud save failed', idle: 'cloud save on', locked: 'canvas sync needs Standard (' + PRO_PRICE + ')' }[status]);
  } else { b.appendChild(document.createTextNode('☁')); b.dataset.tip = 'Working locally · click to sign in and save to the cloud'; }
}
function accountMenu() {
  if (get(LS.mode) !== 'cloud' || !user) { screen('signin'); return; }
  var old = document.querySelector('.ag-menu'); if (old) { old.remove(); return; }
  var menu = mk('div', 'ag-menu'), r = document.querySelector('.ag-me').getBoundingClientRect();
  menu.style.left = (r.right + 8) + 'px'; menu.style.bottom = (window.innerHeight - r.bottom) + 'px';
  menu.appendChild(mk('div', 'ag-mhead', user.email));
  menu.appendChild(mk('div', 'ag-mstat', { saving: 'Saving…', saved: 'All changes saved to your account', error: 'Couldn’t save. Will retry automatically', idle: 'Changes save automatically', locked: 'Canvas sync is part of Standard (' + PRO_PRICE + '). Your canvas stays on this computer.' }[status]));
  (status === 'locked' ? [['Upgrade to Standard', function () { openSite('/plans.html'); }], ['Check my plan again', function () { startSync(true); }]] : []).concat([
   ['Account on the website', function () { openSite('/account.html'); }],
   ['Work locally (stop cloud save)', function () { set(LS.mode, 'local'); paintRail(); postCloud(); toast('Cloud save off: working locally'); }],
   ['Sign out', function () { sb.auth.signOut().then(function () { user = null; plan = null; session = null; announcePlan(null); postCloud(); status = 'idle'; set(LS.mode, null); paintRail(); screen('choose'); }); }]]).forEach(function (it) {
    var d = mk('div', 'ag-mitem', it[0]); d.onclick = function () { menu.remove(); it[1](); }; menu.appendChild(d);
  });
  document.body.appendChild(menu);
  setTimeout(function () { document.addEventListener('mousedown', function h(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', h); } }); }, 0);
}

/* ---------- boot ---------- */
function start() {
  if (window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'asterris-auth' }, realtime: { params: { eventsPerSecond: 20 } } });
  window.AsterrisAccount = { sb: sb, site: SITE, refresh: refreshNow, syncStatus: function (s) { if (get(LS.mode) === 'cloud' && user && status !== 'locked') { status = s; paintRail(); } } };
  if (sb) sb.auth.onAuthStateChange(function (ev, s) { session = s || null; if (s && s.user) user = s.user; if (plan != null || !s) postCloud(); });
  Promise.resolve().then(function () { return sb ? sb.auth.getUser() : { data: {} }; }).then(function (r) {
    user = (r && r.data && r.data.user) || null; var mode = get(LS.mode);
    keepSignedIn();
    var wait = function (fn) { if (window.AsterisState && AsterisState.workers) fn(); else setTimeout(function () { wait(fn); }, 300); };
    wait(function () {
      paintRail();
      if (mode === 'cloud' && user) startSync(false);
      else if (mode === 'local') { /* chose local: no prompt */ }
      else if (mode === 'cloud' && !user) screen('signin', 'Your session expired. Sign in again to keep saving to the cloud.');
      else screen('choose');
    });
  }).catch(function () { paintRail(); if (!get(LS.mode)) screen('choose'); });
}
var s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
s.onload = start; s.onerror = start; document.head.appendChild(s);
})();
