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
var GOOGLE_LOGO = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.5 13.7 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.800 7.200l7.700 6c4.5-4.200 7.2-10.4 7.2-17.600z"/><path fill="#FBBC05" d="M10.500 28.600c-.5-1.500-.8-3-.8-4.600s.3-3.1.8-4.6l-8-6.2C.9 16.500 0 20.100 0 24s.9 7.500 2.6 10.800z"/><path fill="#34A853" d="M24 48c6.5 0 11.900-2.100 15.900-5.800l-7.700-6c-2.2 1.500-4.900 2.300-8.200 2.300-6.200 0-11.5-4.200-13.5-9.9l-8 6.2C6.5 42.600 14.600 48 24 48z"/></svg>';
var OFFLINE = 'Can’t reach the sign-in service. Check your connection.';
// Canvas sync is a paid feature: Standard (4.99 a month, stored as "pro"), Plus, Enterprise ("advanced") or Enterprise Max. The database enforces it too.
var PAID = { pro: 1, plus: 1, advanced: 1, premium: 1, premium_max: 1 }, plan = null;
// The same numbers in dollars, pounds or euros: show the sign the website will charge in.
var SIGNS = { usd: '$', gbp: '£', eur: '€' }, currency = get('asterris-currency'), PRO_PRICE, PLUS_PRICE;
function prices() { var s = SIGNS[currency] || '$'; PRO_PRICE = s + '4.99/month'; PLUS_PRICE = s + '8.99/month'; }
prices();
function askCurrency() {
  fetch(SITE + '/api/where').then(function (r) { return r.json(); }).then(function (d) {
    if (d && SIGNS[d.currency] && d.currency !== currency) { currency = d.currency; set('asterris-currency', currency); prices(); paintRail(); }
  }).catch(function () { });
}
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
  if (overlay) overlay.remove(); overlay = mk('div', 'ag-back'); overlay.dataset.view = view; var box = mk('div', 'ag-box');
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
    var gg = mk('button', 'ag-google'), or = mk('div', 'ag-or', 'or'), terms = mk('div', 'ag-terms');
    gg.type = 'button'; gg.innerHTML = GOOGLE_LOGO + '<span>Continue with Google</span>';
    gg.onclick = function () { // the main process opens the browser and brings the answer back (google.js)
      if (!sb) { out.textContent = OFFLINE; return; }
      out.textContent = 'Finish signing in in your browser, then come back here.'; post_({ type: 'googleSignIn' });
    };
    var tl = mk('button', null, 'Terms'), pl = mk('button', null, 'Privacy Policy'); tl.type = pl.type = 'button';
    tl.onclick = function () { openSite('/terms.html'); }; pl.onclick = function () { openSite('/privacy.html'); };
    terms.append('By continuing you agree to the ', tl, ' and ', pl, '.');
    em.type = 'email'; em.placeholder = 'Email'; em.required = true; em.autocomplete = 'email';
    pw.type = 'password'; pw.placeholder = 'Password'; pw.required = true; pw.autocomplete = 'current-password';
    [em, pw].forEach(function (i) { i.onkeydown = function (e) { e.stopPropagation(); }; });
    f.append(em, pw, go, out);
    f.onsubmit = function (e) {
      e.preventDefault(); if (!sb) { out.textContent = 'Can’t reach the sign-in service. Check your connection.'; return; }
      go.disabled = true; out.textContent = ''; post_({ type: 'googleCancel' });
      sb.auth.signInWithPassword({ email: em.value.trim(), password: pw.value }).then(function (r) {
        go.disabled = false;
        if (r.error) { out.textContent = /confirm/i.test(r.error.message) ? 'Please confirm your email first (check your inbox).' : /invalid login/i.test(r.error.message) ? 'That email and password don’t match. If you signed up with Google, use “Continue with Google”. Otherwise press “Forgot password?”.' : r.error.message; return; }
        set(LS.mode, 'cloud'); user = r.data.user; close(); paintRail(); startSync(true);
      }, function () { go.disabled = false; out.textContent = 'Can’t reach the sign-in service. Check your connection.'; });
    };
    var links = mk('div', 'ag-links'), up = mk('button', 'ag-skip', 'Create an account'), fg = mk('button', 'ag-skip', 'Forgot password?'), back = mk('button', 'ag-skip', 'Back');
    up.type = fg.type = back.type = 'button';
    up.onclick = function () { openSite('/account.html?mode=signup'); out.textContent = 'Create your account in the browser, confirm your email, then sign in here.'; };
    fg.onclick = function () { // sent from here: the website would show whoever is signed in to the browser instead
      var to = em.value.trim();
      if (!to || !em.checkValidity()) { out.textContent = 'Type your email above, then press “Forgot password?”.'; em.focus(); return; }
      if (!sb) { out.textContent = 'Can’t reach the sign-in service. Check your connection.'; return; }
      fg.disabled = true; out.textContent = 'Sending…';
      sb.auth.resetPasswordForEmail(to, { redirectTo: SITE + '/account.html' }).then(function (r) {
        fg.disabled = false; out.textContent = r.error ? r.error.message : 'If that email has an account, a link to set a new password is on its way. Then sign in here.';
      }, function () { fg.disabled = false; out.textContent = 'Can’t reach the sign-in service. Check your connection.'; });
    };
    back.onclick = function () { post_({ type: 'googleCancel' }); screen('choose'); };
    links.append(up, fg, back); box.append(gg, or, f, links, terms);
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
// the browser's answer to "Continue with Google"
function googleResult(d) {
  var out = overlay && overlay.dataset.view === 'signin' && overlay.querySelector('.ag-msg');
  var say = function (t) { if (out) out.textContent = t; else toast(t); }, failed = 'Sign-in didn’t finish. Please try again.';
  if (d.error || !sb) { say(d.error === 'offline' || !sb ? OFFLINE : d.error === 'timeout' ? 'Sign-in timed out. Press “Continue with Google” to try again.' : d.error === 'port' ? 'Another program is in the way of Google sign-in. Restart your computer, or sign in with email.' : failed); return; }
  say('Signing you in…');
  sb.auth.setSession(d.session).then(function (r) {
    if (r.error || !r.data.user) { say(failed); return; }
    set(LS.mode, 'cloud'); user = r.data.user; session = r.data.session; close(); paintRail(); startSync(true);
  }, function () { say(OFFLINE); });
}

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
// Plans are bought in the browser, so look again when you come back to the window (and now and then).
var checking = false, checkedAt = 0;
function recheckPlan(asked) {
  if (!sb || !user || get(LS.mode) !== 'cloud' || checking || syncing || (!asked && Date.now() - checkedAt < 20000)) return;
  checking = true; checkedAt = Date.now();
  var was = plan, who = user.id;
  loadPlan().then(function (p) {
    checking = false;
    if (!user || user.id !== who) return;
    if (p == null) { plan = was; if (asked) toast('Couldn’t check your plan. Check your connection.'); return; }
    if (p === was) { if (asked) toast('You’re on ' + (PLAN_NAMES[p] || p) + '.'); return; }
    status = PAID[p] ? 'idle' : 'locked'; postCloud(); paintRail();
    if (PAID[p] && overlay && overlay.dataset.view === 'upgrade') close();
    if (was != null) toast('You’re now on ' + (PLAN_NAMES[p] || p) + '.');
  });
}
window.addEventListener('focus', function () { recheckPlan(false); });
setInterval(function () { recheckPlan(false); }, 10 * 60 * 1000);
/* ---------- signing out ---------- */
var leaving = false;
function forget() { user = null; plan = null; session = null; syncing = false; status = 'idle'; announcePlan(null); postCloud(); }
// only this computer (the library's default signs out every computer on the account), and it works even if the server can't be reached
function signOut() {
  if (!sb || leaving) return; leaving = true;
  var done = false, finish = function () {
    if (done) return; done = true; leaving = false;
    set('asterris-auth', null);
    forget(); set(LS.mode, null); paintRail(); screen('choose'); toast('Signed out on this computer');
  };
  sb.auth.signOut({ scope: 'local' }).then(finish, finish); setTimeout(finish, 6000);
}
// the sign-in ended on its own (revoked, or too old to renew): show it, instead of still looking signed in
function signedOutElsewhere() {
  if (!user) return; var was = get(LS.mode);
  forget(); paintRail();
  if (was === 'cloud') screen('signin', 'This computer was signed out. Sign in again to keep syncing.');
}
function cloudOn() { set(LS.mode, 'cloud'); paintRail(); startSync(true); }
function cloudOff() { set(LS.mode, 'local'); paintRail(); postCloud(); toast('Cloud save off: working locally'); }

/* ---------- account section in Settings ---------- */
var PLAN_NAMES = { local: 'Free', pro: 'Standard', plus: 'Plus', advanced: 'Enterprise', premium: 'Enterprise', premium_max: 'Enterprise Max' };
var acct = null, acctSig = '';
function acctRow(title, desc, buttons) {
  var r = mk('div', 'st-row'), l = mk('div', 'st-l'); l.append(mk('b', null, title), mk('span', 'dim', desc)); r.appendChild(l);
  if (buttons && buttons.length) { var a = mk('div', 'ag-acts'); buttons.forEach(function (b) { var x = mk('button', 'ag-act', b[0]); x.onclick = b[1]; a.appendChild(x); }); r.appendChild(a); }
  return r;
}
function paintAccount() {
  if (!acct || !acct.isConnected) return;
  var d = window.AsterisFull || window.AsterisState || {}, h = d.handoff || {}, mode = get(LS.mode), rows = [];
  if (!user) rows.push(['Not signed in', 'Sign in to sync your canvases and use your other computers.', ['Sign in']]);
  else if (mode !== 'cloud') rows.push([user.email, 'Working locally: cloud save is off.', ['Turn cloud save on', 'Sign out']]);
  else rows.push([user.email, (plan ? (PLAN_NAMES[plan] || plan) + ' plan. ' : '') + 'Signing out affects only this computer.', ['Account on the website', 'Sign out']]);
  if (user && mode === 'cloud' && plan) {
    rows.push(['This computer: ' + (h.device || 'unnamed'), !REMOTE[plan] ? 'Using canvases from your other computers or phone needs Plus (' + PLUS_PRICE + ').'
      : (d.settings && d.settings.remoteControl) ? 'Your other devices can use its canvases.'
        : 'Your other devices can’t use its canvases. To allow it, turn on “Allow remote control” under Handoff between computers.', REMOTE[plan] ? [] : ['Get Plus', 'Check my plan again']]);
    (d.boards || []).forEach(function (b) {
      var bi = h.boards && h.boards[b.id], rs = d.remoteStatus; if (!bi || bi.mine || bi.pending || bi.released) return;
      rows.push([b.name + ' runs on ' + (bi.host || 'another computer'),
        rs && rs.board === b.id ? (rs.live ? 'Connected.' : rs.note) : bi.online ? 'That computer is online. Open this canvas to connect.' : 'That computer is offline.', []]);
    });
  }
  var u = window.AsterisUpdate && AsterisUpdate.status && AsterisUpdate.status();
  if (u && u.current) rows.push(['Asterris ' + u.current, u.state === 'downloading' ? 'Downloading ' + u.version + '…' : u.state === 'ready' || u.state === 'manualAvailable' ? u.version + ' is available: use the Update button, bottom left.'
    : u.state === 'latest' ? 'This is the latest version.' : u.state === 'error' ? 'Couldn’t check for updates. Check your connection.' : 'Checks for new versions by itself.', ['Check for updates']]);
  var sig = JSON.stringify(rows); if (sig === acctSig && acct.childNodes.length > 1) return; acctSig = sig;
  var ACT = { 'Get Plus': function () { openSite('/plans.html'); }, 'Check my plan again': function () { recheckPlan(true); }, 'Check for updates': function () { post_({ type: 'checkUpdate' }); toast('Checking for updates…'); }, 'Sign in': function () { screen('signin'); }, 'Sign out': signOut, 'Turn cloud save on': cloudOn, 'Account on the website': function () { openSite('/account.html'); } };
  acct.textContent = ''; acct.appendChild(mk('h3', null, 'Account'));
  rows.forEach(function (r) { acct.appendChild(acctRow(r[0], r[1], r[2].map(function (n) { return [n, ACT[n]]; }))); });
}
window.AsterisAccountCard = function (root) { acct = mk('section', 'st-card'); acctSig = ''; root.appendChild(acct); paintAccount(); };
setInterval(function () { if (acct && acct.offsetParent) paintAccount(); }, 1000);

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
  } else { b.appendChild(document.createTextNode('☁')); b.dataset.tip = user ? 'Working locally · signed in as ' + user.email : 'Working locally · click to sign in and save to the cloud'; }
  paintAccount();
}
function accountMenu() {
  if (!user) { screen('signin'); return; }
  var old = document.querySelector('.ag-menu'); if (old) { old.remove(); return; }
  var menu = mk('div', 'ag-menu'), r = document.querySelector('.ag-me').getBoundingClientRect(), on = get(LS.mode) === 'cloud';
  menu.style.left = (r.right + 8) + 'px'; menu.style.bottom = (window.innerHeight - r.bottom) + 'px';
  menu.appendChild(mk('div', 'ag-mhead', user.email));
  menu.appendChild(mk('div', 'ag-mstat', !on ? 'Working locally: cloud save is off' : { saving: 'Saving…', saved: 'All changes saved to your account', error: 'Couldn’t save. Will retry automatically', idle: 'Changes save automatically', locked: 'Canvas sync is part of Standard (' + PRO_PRICE + '). Your canvas stays on this computer.' }[status]));
  (!on ? [['Turn cloud save on', cloudOn]] : status === 'locked' ? [['Upgrade to Standard', function () { openSite('/plans.html'); }], ['Check my plan again', function () { startSync(true); }]] : []).concat([
   ['Account on the website', function () { openSite('/account.html'); }]]).concat(on ? [['Work locally (stop cloud save)', cloudOff]] : []).concat([
   ['Sign out', signOut]]).forEach(function (it) {
    var d = mk('div', 'ag-mitem', it[0]); d.onclick = function () { menu.remove(); it[1](); }; menu.appendChild(d);
  });
  document.body.appendChild(menu);
  setTimeout(function () { document.addEventListener('mousedown', function h(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', h); } }); }, 0);
}

/* ---------- boot ---------- */
function start() {
  askCurrency();
  if (window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'asterris-auth' }, realtime: { params: { eventsPerSecond: 20 } } });
  window.AsterrisAccount = { sb: sb, site: SITE, refresh: refreshNow, google: googleResult, syncStatus: function (s) { if (get(LS.mode) === 'cloud' && user && status !== 'locked') { status = s; paintRail(); } } };
  if (sb) sb.auth.onAuthStateChange(function (ev, s) {
    session = s || null; if (s && s.user) user = s.user;
    if (ev === 'SIGNED_OUT' && !leaving) { setTimeout(signedOutElsewhere, 0); return; }
    if (plan != null || !s) postCloud();
  });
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
