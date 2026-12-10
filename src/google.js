// "Continue with Google": signs in through the user's own browser and catches the answer on this computer.
// PKCE: only whoever holds the verifier (this process) can turn the returned code into a session, so another
// program or web page calling the local address can't sign this app in to anything.
const http = require('http'), crypto = require('crypto');

const SUPABASE_URL = 'https://hkizjlahyyixzwjmtxev.supabase.co';
const SUPABASE_KEY = 'sb_publishable_RF0-htj6j7on8N0MyI9qlw_f7-C-ReL';
const PORT = 47821, PATH = '/auth-callback'; // must be in Supabase's allowed redirect URLs
const REDIRECT = `http://127.0.0.1:${PORT}${PATH}`;

function page(res, ok) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Asterris</title><body style="font-family:system-ui,sans-serif;background:#110c0a;color:#fff1e6;display:grid;place-items:center;height:90vh;text-align:center"><div><h2>${ok ? 'You’re signed in' : 'Sign-in didn’t finish'}</h2><p>${ok ? 'You can close this tab and go back to Asterris.' : 'Go back to Asterris and try again.'}</p></div>`);
}

// open(url) shows the browser; done({ session } or { error }) reports back, once
function createGoogleSignIn({ open, done, fetch = globalThis.fetch, wait = 5 * 60 * 1000 }) {
  let pending = null;
  const stop = () => { if (!pending) return; clearTimeout(pending.timer); pending.server.close(); pending = null; };
  const finish = (result) => { stop(); done(result); };

  async function exchange(code, verifier) {
    try {
      const r = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=pkce', { method: 'POST', headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ auth_code: code, code_verifier: verifier }), signal: AbortSignal.timeout(20000) });
      const d = await r.json();
      if (!r.ok || !d.access_token || !d.refresh_token) return { error: 'failed' };
      return { session: { access_token: d.access_token, refresh_token: d.refresh_token } };
    } catch { return { error: 'offline' }; }
  }

  async function answer(me, req, res) {
    const u = new URL(req.url, REDIRECT), code = u.searchParams.get('code'), refused = u.searchParams.get('error');
    if (pending !== me || me.busy || u.pathname !== PATH || (!code && !refused)) { res.writeHead(404, { connection: 'close' }); res.end(); return; }
    me.busy = true;
    const result = code ? await exchange(code, me.verifier) : { error: 'failed' };
    page(res, !result.error);
    if (pending === me) finish(result); // not if it was cancelled meanwhile
  }

  function start() {
    if (pending) { open(pending.url); return; } // pressed again: same attempt, so either tab works
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const url = SUPABASE_URL + '/auth/v1/authorize?' + new URLSearchParams({ provider: 'google', redirect_to: REDIRECT, code_challenge: challenge, code_challenge_method: 's256', prompt: 'select_account' });
    const me = pending = { verifier, url, busy: false };
    me.server = http.createServer((req, res) => answer(me, req, res));
    me.server.on('error', () => { if (pending === me) finish({ error: 'port' }); });
    me.timer = setTimeout(() => { if (pending === me) finish({ error: 'timeout' }); }, wait);
    me.server.listen(PORT, '127.0.0.1', () => { if (pending === me) open(url); });
  }

  return { start, cancel: stop };
}
module.exports = { createGoogleSignIn, REDIRECT };
