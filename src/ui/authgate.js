/* Asterris start screen: continue locally, or sign in and keep your canvas layout in the cloud (Supabase).
   Works in the web app and the desktop app. Cloud save stores the layout (canvases, workers' names/positions/folders/agents,
   links, groups, notes and cards). Agent conversations stay on this computer. */
(function () {
'use strict';
var SITE = 'https://www.asterriscode.com';
var SUPABASE_URL = 'https://hkizjlahyyixzwjmtxev.supabase.co';
var SUPABASE_KEY = 'sb_publishable_RF0-htj6j7on8N0MyI9qlw_f7-C-ReL';
var LS = { mode: 'asterris-mode', pushed: 'asterris-cloud-pushed', synced: 'asterris-cloud-user', upsell: 'asterris-upsell-shown' };
function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } }
function mk(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function toast(t) { if (window.AsterisToast) AsterisToast(t); }
function openSite(path) { try { window.open(SITE + path, '_blank'); } catch (e) { } }

var sb = null, user = null, overlay = null;
// Canvas sync is a paid feature: Pro ($4.99/month) or Premium (stored as "advanced"). The database enforces it too.
var PAID = { pro: 1, advanced: 1, premium: 1 }, PRO_PRICE = '$4.99/month', plan = null;
function loadPlan() {
  if (!sb || !user) return Promise.resolve(null);
  return sb.from('profiles').select('plan').eq('id', user.id).maybeSingle().then(function (r) { plan = r.error ? null : ((r.data && r.data.plan) || 'local'); return plan; }, function () { plan = null; return null; });
}

/* ---------- start screen ---------- */
function screen(view, msg) {
  if (overlay) overlay.remove(); overlay = mk('div', 'ag-back'); var box = mk('div', 'ag-box');
  var logo = mk('img', 'ag-logo'); logo.src = 'logo.png'; logo.alt = ''; box.appendChild(logo);
  if (view === 'choose') {
    box.append(mk('h2', null, 'Welcome to Asterris'), mk('p', null, 'Your agents always run on this computer. Choose where your canvas is saved.'));
    var cloud = mk('button', 'ag-opt'); cloud.innerHTML = '<b>Sign in</b><span>Sync your canvas to your account and open it on any computer (Pro, ' + PRO_PRICE + ').</span>';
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
  } else if (view === 'conflict') {
    box.append(mk('h2', null, 'You have a canvas in the cloud'), mk('p', null, msg));
    var load = mk('button', 'ag-opt'); load.innerHTML = '<b>Use my cloud canvas</b><span>Replaces this computer’s layout (you can undo with Ctrl+Z).</span>';
    var keep = mk('button', 'ag-opt'); keep.innerHTML = '<b>Keep this computer’s canvas</b><span>Uploads it to your account, replacing the cloud copy.</span>';
    load.onclick = function () { close(); applyCloud(pendingCloud); };
    keep.onclick = function () { close(); set(LS.synced, user.id); pushNow(true); };
    box.append(load, keep);
  } else if (view === 'upgrade') { // signed in on the free plan
    box.append(mk('h2', null, 'Canvas sync is part of Pro'), mk('p', null, 'You’re signed in. Pro (' + PRO_PRICE + ') keeps your canvas in sync with your account, so you can open it on any computer. Without it, everything keeps working on this computer.'));
    var see = mk('button', 'ag-opt'); see.innerHTML = '<b>See Pro</b><span>' + PRO_PRICE + ' · opens asterriscode.com</span>';
    see.onclick = function () { openSite('/account.html?upgrade=pro'); };
    var again = mk('button', 'ag-opt'); again.innerHTML = '<b>I’ve upgraded</b><span>Check my plan again</span>';
    again.onclick = function () { close(); startSync(true); };
    var stay = mk('button', 'ag-opt'); stay.innerHTML = '<b>Keep working on this computer</b><span>Upgrade any time from the account button in the left bar.</span>';
    stay.onclick = function () { close(); };
    box.append(see, again, stay);
  }
  overlay.appendChild(box); document.body.appendChild(overlay);
}
function close() { if (overlay) overlay.remove(); overlay = null; }

/* ---------- layout <-> cloud ---------- */
function layout() {
  var s = window.AsterisState; if (!s || !s.workers) return null;
  return {
    boards: s.boards || [], elements: s.elements || [], links: s.links || [],
    workers: s.workers.map(function (w) { return { id: w.id, name: w.name, x: w.x, y: w.y, w: w.w, h: w.h, boardId: w.board, colorIndex: w.color, model: w.model, effort: w.effort, ultracode: w.ultracode, view: w.view, agent: w.agent, auth: w.auth, cwd: w.cwd, sessionId: w.sessionId, agentStarted: w.agentStarted, repo: w.repo || undefined }; }),
  };
}
var lastSig = '', pushTimer = 0, syncing = false, pendingCloud = null, status = 'idle';
function pushNow(force) {
  if (!sb || !user || get(LS.mode) !== 'cloud' || !PAID[plan]) return; var l = layout(); if (!l) return;
  var sig = JSON.stringify(l); if (!force && sig === lastSig) return;
  var savedAt = new Date().toISOString(); status = 'saving'; paintRail();
  sb.from('canvases').upsert({ user_id: user.id, data: { layout: l, savedAt: savedAt }, device: navigator.platform || '', updated_at: savedAt }).then(function (r) {
    if (r.error) { status = 'error'; paintRail(); lastSig = ''; return; } // retried on the next change check
    lastSig = sig; set(LS.pushed, savedAt); set(LS.synced, user.id); status = 'saved'; paintRail();
  });
}
function applyCloud(row) {
  if (!row || !row.data || !row.data.layout) return;
  post_({ type: 'importLayout', layout: row.data.layout }); set(LS.pushed, row.data.savedAt); set(LS.synced, user.id);
  lastSig = JSON.stringify(row.data.layout); status = 'saved'; paintRail();
}
function startSync(justSignedIn) {
  if (!sb || !user || syncing) return; syncing = true;
  loadPlan().then(function (p) {
    if (p == null) { syncing = false; status = 'error'; paintRail(); return; } // couldn't reach the account: try again next launch
    if (!PAID[p]) { // free plan: stay signed in, keep everything on this computer
      syncing = false; status = 'locked'; paintRail();
      if (justSignedIn || get(LS.upsell) !== user.id) { set(LS.upsell, user.id); screen('upgrade'); }
      return;
    }
    status = 'idle'; paintRail(); syncCanvas(justSignedIn);
  });
}
function syncCanvas(justSignedIn) {
  sb.from('canvases').select('data, updated_at').eq('user_id', user.id).maybeSingle().then(function (r) {
    var row = r.data, local = layout(), firstHere = get(LS.synced) !== user.id;
    if (!row) { pushNow(true); }
    else if (firstHere && local && local.workers.length) { // this computer already has a canvas: let them choose
      pendingCloud = row; var n = (row.data.layout.workers || []).length;
      screen('conflict', 'Your account has a saved canvas with ' + n + ' worker' + (n === 1 ? '' : 's') + ' (saved ' + new Date(row.data.savedAt).toLocaleString() + '). This computer also has one.');
    } else if (firstHere || (row.data.savedAt && row.data.savedAt > (get(LS.pushed) || ''))) { applyCloud(row); if (justSignedIn) toast('Loaded your canvas from the cloud'); }
    else lastSig = JSON.stringify(local);
    setInterval(function () { clearTimeout(pushTimer); pushTimer = setTimeout(function () { pushNow(false); }, 1500); }, 4000);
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
    b.dataset.tip = (m.full_name || user.email) + ' · ' + ({ saving: 'saving to cloud…', saved: 'saved to cloud', error: 'cloud save failed', idle: 'cloud save on', locked: 'canvas sync needs Pro (' + PRO_PRICE + ')' }[status]);
  } else { b.appendChild(document.createTextNode('☁')); b.dataset.tip = 'Working locally · click to sign in and save to the cloud'; }
}
function accountMenu() {
  if (get(LS.mode) !== 'cloud' || !user) { screen('signin'); return; }
  var old = document.querySelector('.ag-menu'); if (old) { old.remove(); return; }
  var menu = mk('div', 'ag-menu'), r = document.querySelector('.ag-me').getBoundingClientRect();
  menu.style.left = (r.right + 8) + 'px'; menu.style.bottom = (window.innerHeight - r.bottom) + 'px';
  menu.appendChild(mk('div', 'ag-mhead', user.email));
  menu.appendChild(mk('div', 'ag-mstat', { saving: 'Saving…', saved: 'All changes saved to your account', error: 'Couldn’t save. Will retry automatically', idle: 'Changes save automatically', locked: 'Canvas sync is part of Pro (' + PRO_PRICE + '). Your canvas stays on this computer.' }[status]));
  (status === 'locked' ? [['Upgrade to Pro (' + PRO_PRICE + ')', function () { openSite('/account.html?upgrade=pro'); }], ['Check my plan again', function () { startSync(true); }]] : []).concat([
   ['Account on the website', function () { openSite('/account.html'); }],
   ['Work locally (stop cloud save)', function () { set(LS.mode, 'local'); paintRail(); toast('Cloud save off: working locally'); }],
   ['Sign out', function () { sb.auth.signOut().then(function () { user = null; plan = null; status = 'idle'; set(LS.mode, null); set(LS.synced, null); paintRail(); screen('choose'); }); }]]).forEach(function (it) {
    var d = mk('div', 'ag-mitem', it[0]); d.onclick = function () { menu.remove(); it[1](); }; menu.appendChild(d);
  });
  document.body.appendChild(menu);
  setTimeout(function () { document.addEventListener('mousedown', function h(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', h); } }); }, 0);
}

/* ---------- boot ---------- */
function start() {
  if (window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'asterris-auth' } });
  window.AsterrisAccount = { sb: sb, site: SITE };
  Promise.resolve().then(function () { return sb ? sb.auth.getUser() : { data: {} }; }).then(function (r) {
    user = (r && r.data && r.data.user) || null; var mode = get(LS.mode);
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
