// Asterris canvas handoff: every canvas is run ("hosted") by one computer at a time.
//  - Leases: with a paid account, each canvas has a host device in the cloud (table canvas_hosts). The host sends a heartbeat;
//    other computers show its workers as running elsewhere and never start them. A host that stops sending heartbeats for
//    3 minutes (crash, laptop closed) can be taken over.
//  - Handoff notes: for every worker this computer runs, a note is kept up to date all the time (recent requests, the agent's
//    latest reply, its recent actions, the git state of its folders, and optionally a short AI summary). It is written to
//    ~/.asterris-desktop/handoff/<worker>.md and, with a paid account, uploaded, so even a crash leaves a usable note.
//  - Transcripts: Claude Code and Codex conversations are uploaded (gzipped, private to the account) so another computer can
//    resume the same conversation. Other agents (or a failed transfer) fall back to the note.
//  - Takeover: the other computer checks every folder node (found here / will clone / needs access / needs a folder), clones
//    git repos, installs transcripts, and restarts the workers with a message about what changed.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { promisify } = require('util');
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);

const STALE_MS = 3 * 60 * 1000; // a host without a heartbeat for this long is offline (matches claim_canvas in the database)
const SYNC_MS = 30000, NOTE_MS = 15000, NOTE_UPLOAD_MS = 60000, TX_MIN_MS = 90000, TX_BUSY_MS = 5 * 60000;
const TX_MAX = 45 << 20; // compressed transcript limit (the storage bucket takes 50 MB per file)
const TRANSFER = { claude: 1, codex: 1 }; // agents whose conversations can be moved to another computer
const sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
const short = (s, n) => { s = String(s || '').replace(/\s+\n/g, '\n').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

// "git@github.com:me/app.git", "https://github.com/me/app" and "ssh://git@github.com/me/app.git" are the same repo
function canonRemote(u) {
  let s = String(u || '').trim().toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '');
  s = s.replace(/^[a-z+]+:\/\//, '').replace(/^[^@/]+@/, '').replace(/^([^/:]+):(?!\d)/, '$1/');
  return s;
}
function remoteHost(u) { const c = canonRemote(u); return c.split(/[/:]/)[0] || ''; }
const isSsh = (u) => /^(ssh:\/\/|[^/@]+@[^:]+:)/i.test(String(u || '').trim());

// what to tell the user when this computer can't reach a repo, with a page that explains the fix
function accessHelp(remote, err) {
  const host = remoteHost(remote), e = String(err || '');
  if (/ENOENT|not recognized|not found: git|spawn git/i.test(e)) return { status: 'error', hint: 'Git isn’t installed on this computer.', link: 'https://git-scm.com/downloads', linkText: 'Install Git' };
  if (/Could not resolve host|unable to access.*(resolve|connect)|timed out|Connection (refused|reset)|Network is unreachable/i.test(e)) return { status: 'error', hint: 'Couldn’t reach ' + (host || 'the git server') + '. Check your internet connection.' };
  const gh = /github\.com$/.test(host), gl = /gitlab/.test(host), bb = /bitbucket/.test(host);
  if (isSsh(remote)) {
    const link = gh ? 'https://docs.github.com/en/authentication/connecting-to-github-with-ssh' : gl ? 'https://docs.gitlab.com/ee/user/ssh.html' : bb ? 'https://support.atlassian.com/bitbucket-cloud/docs/set-up-an-ssh-key/' : 'https://git-scm.com/book/en/v2/Git-on-the-Server-Generating-Your-SSH-Public-Key';
    return { status: 'access', hint: 'This computer has no SSH key that ' + (host || 'the git server') + ' accepts for this repo. Add this computer’s SSH key to your account, then check again.', link, linkText: 'How to set up an SSH key' };
  }
  if (gh) return { status: 'access', hint: 'This computer isn’t signed in to GitHub (or the account can’t see this repo). Sign in with the GitHub CLI: run gh auth login, then check again.', link: 'https://cli.github.com/', linkText: 'Get the GitHub CLI' };
  return { status: 'access', hint: 'This computer isn’t signed in to ' + (host || 'the git server') + '. Sign in with Git Credential Manager (it asks the first time you clone), then check again.', link: 'https://github.com/git-ecosystem/git-credential-manager', linkText: 'Git Credential Manager' };
}

class Handoff {
  constructor(core, root) {
    this.core = core; this.root = root; this.dir = path.join(root, 'handoff'); try { fs.mkdirSync(this.dir, { recursive: true }); } catch {}
    this.device = this.loadDevice(); this.cloud = null; this.rows = {}; this.syncing = false; this.syncedAt = 0; this.lastSync = 0;
    this.notes = new Map(); this.tx = new Map(); this.txBusy = false; this.noteAt = 0; this.releasing = {}; this.plans = {}; this.busy = {};
    this.hostsFile = path.join(root, 'hosts.json'); this.hosts = {}; this.wasActive = false;
    try { const d = JSON.parse(fs.readFileSync(this.hostsFile, 'utf8')); this.hosts = d.hosts || {}; this.wasActive = !!d.active; }
    catch { for (const b of core.boards) this.hosts[b.id] = this.mine(); } // first run with handoff: every canvas already here runs here
    for (const b of core.boards) if (!this.hosts[b.id] && !this.wasActive) this.hosts[b.id] = this.mine();
    this.saveHosts();
    let ok; this.readyP = new Promise((r) => (ok = r)); this.readyOk = ok;
    if (!this.wasActive) ok(); else setTimeout(ok, 15000); // last session had leases: wait for the first check before starting workers
  }
  loadDevice() {
    const f = path.join(this.root, 'device.json');
    try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (d.id) return { id: d.id, name: d.name || os.hostname() }; } catch {}
    const d = { id: crypto.randomUUID(), name: os.hostname() }; try { fs.writeFileSync(f, JSON.stringify(d)); } catch {} return d;
  }
  mine() { return { device: this.device.id, name: this.device.name }; }
  saveHosts() { try { fs.writeFileSync(this.hostsFile, JSON.stringify({ hosts: this.hosts, active: this.active() || this.wasActive }, null, 1)); } catch {} }
  ready() { return this.readyP; }
  active() { return !!(this.cloud && this.cloud.token && this.cloud.paid); }
  board(x) { return x || 'main'; }
  isMine(b) { const h = this.hosts[this.board(b)]; return !!h && h.device === this.device.id; }
  // May this computer run the workers of canvas b? Unknown canvases (just loaded from the cloud) wait for the lease check.
  mayRun(b) { b = this.board(b); const h = this.hosts[b]; if (h) return h.device === this.device.id; if (!this.active()) { this.hosts[b] = this.mine(); this.saveHosts(); return true; } return false; }
  remoteText(b) {
    b = this.board(b); const h = this.hosts[b], r = this.rows[b];
    if (!h) return 'Checking which computer runs this canvas…';
    if (h.released) return `This canvas was handed off from ${h.name || 'another computer'}.
Use “Take over” at the top of the canvas to run its workers here.`;
    const st = this.active() && r ? (this.online(r) ? ' (online)' : ' (offline right now)') : '';
    return `This canvas runs on ${h.name || 'another computer'}${st}.
Its workers run there, not here.
Use “Take over” at the top of the canvas to move them to this computer.`;
  }

  /* ---------- cloud (Supabase REST with the signed-in user's token, sent by the window) ---------- */
  setCloud(c) {
    const was = this.active();
    this.cloud = c && c.token ? { url: String(c.url), key: String(c.key), token: String(c.token), userId: String(c.userId || ''), paid: !!c.paid, plan: String(c.plan || '') } : null;
    if (this.core.cloudNotify) this.core.cloudNotify.signedIn(this.cloud);
    if (this.active() && !was) { this.wasActive = true; this.saveHosts(); this.sync(); }
    if (!this.active()) this.readyOk();
    this.core.lastJson = '';
  }
  async api(method, p, body, headers) {
    const c = this.cloud; if (!c) throw new Error('not signed in');
    const bin = Buffer.isBuffer(body), h = { apikey: c.key, Authorization: 'Bearer ' + c.token, ...(body != null && !bin ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) };
    const res = await fetch(c.url + p, { method, headers: h, body: body == null ? undefined : bin ? body : JSON.stringify(body), signal: AbortSignal.timeout(bin ? 300000 : 30000) });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      // an expired sign-in (storage reports it as 400): ask the window for a fresh one
      if ((res.status === 401 || /"exp"|jwt expired/i.test(t)) && Date.now() - (this.staleAt || 0) > 30000) { this.staleAt = Date.now(); this.core.emit({ type: 'authStale' }); }
      throw new Error(res.status + ' ' + t.slice(0, 200));
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) { const t = await res.text(); return t ? JSON.parse(t) : null; }
    return Buffer.from(await res.arrayBuffer());
  }
  online(r) { return !!r && !r.released_at && Date.now() - Date.parse(r.heartbeat_at) < STALE_MS; }
  async claim(b) {
    const rows = await this.api('POST', '/rest/v1/rpc/claim_canvas', { p_board: b, p_device: this.device.id, p_name: this.device.name });
    const r = Array.isArray(rows) ? rows[0] : rows; if (r) this.rows[b] = r; return !!r && r.device_id === this.device.id && !r.released_at;
  }
  // Every 30 s: read who hosts each canvas, keep ours alive, notice canvases another computer took, claim canvases nobody runs.
  async sync() {
    if (!this.active() || this.syncing) return; this.syncing = true; this.lastSync = Date.now();
    try {
      const list = await this.api('GET', '/rest/v1/canvas_hosts?select=*'); const rows = {}; for (const r of list || []) rows[r.board_id] = r; this.rows = rows;
      const me = this.device.id, keep = [];
      for (const b of this.core.boards.map((x) => x.id)) {
        const r = rows[b], h = this.hosts[b];
        if (h && h.device === me) {
          if (!r || (r.device_id !== me && r.released_at)) { if (!(await this.claim(b))) this.lost(b); }
          else if (r.device_id === me && !r.released_at) keep.push(b);
          else if (r.device_id === me && r.released_at) { this.hosts[b] = { device: null, released: true, name: this.device.name }; this.park(b); }
          else this.lost(b); // another computer took it over while this one was away
        } else if (!h) { // a canvas this computer doesn't know the host of (just loaded from the cloud)
          if (!r) { if (await this.claim(b)) this.gain(b); else this.lost(b); }
          else if (r.device_id === me && !r.released_at) this.gain(b);
          else this.hosts[b] = r.released_at ? { device: null, released: true, name: r.device_name } : { device: r.device_id, name: r.device_name };
        } else { // run by another computer (or handed off)
          if (r && r.device_id === me && !r.released_at) this.gain(b);
          else if (r) this.hosts[b] = r.released_at ? { device: null, released: true, name: r.device_name } : { device: r.device_id, name: r.device_name };
        }
        if (this.hosts[b] && !this.isMine(b)) this.park(b); // keep what its parked workers say up to date
      }
      if (keep.length) await this.api('PATCH', `/rest/v1/canvas_hosts?device_id=eq.${encodeURIComponent(me)}&released_at=is.null&board_id=in.(${keep.map((b) => '"' + b.replace(/"/g, '') + '"').join(',')})`, { heartbeat_at: new Date().toISOString() });
      // another computer asked for one of ours
      for (const b of keep) { const r = rows[b]; if (r && r.release_requested_at && !this.releasing[b] && this.core.settings.handoffAutoRelease !== false) { this.core.toast(`${r.release_requested_name || 'Another computer'} asked to take over “${this.boardName(b)}”. Handing it off when its workers finish their turn.`); this.release(b, { by: r.release_requested_name }); } }
      this.syncedAt = Date.now(); this.saveHosts();
    } catch (e) { this.core.addLog('Canvas host check failed: ' + e.message); }
    finally { this.syncing = false; this.readyOk(); this.core.lastJson = ''; }
  }
  boardName(b) { const x = this.core.boards.find((y) => y.id === b); return x ? x.name : 'canvas'; }
  workersOn(b) { return this.core.workers.filter((w) => this.board(w.m.boardId) === b); }
  gain(b) { this.hosts[b] = this.mine(); this.saveHosts(); for (const w of this.workersOn(b)) if (!w.pty && (w.state === 'Remote' || w.state === 'Queued')) w.start(); }
  lost(b) {
    const r = this.rows[b], was = this.isMine(b);
    this.hosts[b] = r ? (r.released_at ? { device: null, released: true, name: r.device_name } : { device: r.device_id, name: r.device_name }) : { device: null, released: true, name: '' };
    this.saveHosts(); this.park(b);
    if (was) this.core.toast(`“${this.boardName(b)}” is now run by ${(r && r.device_name) || 'another computer'}, so its workers stopped here.`);
  }
  park(b) { const text = this.remoteText(b); for (const w of this.workersOn(b)) if (w.pty || w.state !== 'Remote' || w.parkText !== text) w.park(text); }
  onBoardCreate(b) { this.hosts[b] = this.mine(); this.saveHosts(); if (this.active()) this.claim(b).catch(() => {}); }
  onBoardDelete(b) { const mine = this.isMine(b); delete this.hosts[b]; this.saveHosts(); if (mine && this.active()) this.api('DELETE', `/rest/v1/canvas_hosts?board_id=eq.${encodeURIComponent(b)}&device_id=eq.${encodeURIComponent(this.device.id)}`).catch(() => {}); }

  /* ---------- handoff notes (always kept up to date, so a crash still leaves one) ---------- */
  gitOf(w) {
    const acc = this.core.access(w), out = [];
    for (const f of acc.folders) { const el = this.core.elements.find((e) => e.id === f.id), r = el && el.config && el.config.repo; out.push({ id: f.id, title: f.title, path: f.path, mode: f.mode, remote: r ? r.remote : '', branch: r ? r.branch : '', head: r ? r.head : '', dirty: r ? r.dirty || [] : [], dirtyN: r ? r.dirtyN || 0 : 0 }); }
    return out;
  }
  buildNote(w, summary) {
    const m = w.m, chat = this.core.chat(w), git = this.gitOf(w), L = [];
    L.push(`# Handoff note: ${m.name}`, `Agent: ${m.agent || 'claude'}${m.model ? ' (' + m.model + ')' : ''} · on ${this.device.name} · updated ${new Date().toISOString()}`);
    if (summary) L.push('', '## Summary', summary.trim());
    if (chat.length) {
      const asks = chat.filter((t) => t.role === 'user').slice(-5), last = chat.filter((t) => t.role === 'assistant').slice(-1)[0], tools = chat.filter((t) => t.role === 'tool').slice(-12);
      if (asks.length) L.push('', '## Recent requests', ...asks.map((t) => '- ' + short(t.text, 400).replace(/\n/g, '\n  ')));
      if (last) L.push('', '## Latest reply from the agent', short(last.text, 2000));
      if (tools.length) L.push('', '## Recent actions', ...tools.map((t) => '- ' + t.text));
    } else {
      const scr = this.core.clean(w.screenText(120), 60); if (scr.trim()) L.push('', '## Latest screen', '```', short(scr, 3000), '```');
    }
    if (git.length) {
      L.push('', '## Folders');
      for (const g of git) L.push(`- ${g.title}: ${g.path} (${g.mode === 'rw' ? 'read & write' : 'read only'})` + (g.remote ? `\n  git ${g.remote}${g.branch ? ' · branch ' + g.branch : ''}${g.head ? ' · commit ' + g.head.slice(0, 10) : ''}` : '') + (g.dirtyN ? `\n  ${g.dirtyN} uncommitted file(s): ${g.dirty.slice(0, 15).join(', ')}${g.dirtyN > 15 ? ', …' : ''}` : ''));
    }
    return L.join('\n');
  }
  noteFile(id) { return path.join(this.dir, id + '.md'); }
  // every 15 s: rebuild notes that changed; upload changed notes (once a minute) and transcripts (when the worker is idle)
  tick() {
    const now = Date.now();
    if (this.active() && now - this.lastSync > SYNC_MS) this.sync();
    if (now - this.noteAt < NOTE_MS) return; this.noteAt = now;
    for (const w of this.core.workers) {
      if (!w.m.agentStarted || !this.isMine(w.m.boardId) || !w.pty) continue;
      const n = this.notes.get(w.m.id) || { sig: '', text: '', up: '', upAt: 0, turnsAt: 0, summary: '', summarizing: false };
      const chat = this.core.chat(w), lastTurn = chat.length ? chat[chat.length - 1].i : 0, git = this.gitOf(w);
      const sig = sha(JSON.stringify([lastTurn, chat.length ? 0 : sha(w.screenText(60)), git, n.summary, w.m.name]));
      if (sig !== n.sig) { n.sig = sig; n.text = this.buildNote(w, n.summary); try { fs.writeFileSync(this.noteFile(w.m.id), n.text); } catch {} }
      this.notes.set(w.m.id, n);
      this.maybeSummarize(w, n, chat);
      if (this.active() && n.up !== n.sig && now - n.upAt > NOTE_UPLOAD_MS) { n.upAt = now; this.pushNote(w, n).then(() => { n.up = sig; }).catch((e) => this.core.addLog('Handoff note upload failed: ' + e.message)); }
      if (this.active() && this.core.settings.handoffTranscripts !== false) this.maybeUploadTranscript(w, false);
    }
  }
  // A short AI summary every N user turns, made while the worker is idle with the canvas assistant's agent (Settings → Handoff).
  maybeSummarize(w, n, chat) {
    const s = this.core.settings, every = Math.max(3, +s.handoffSummaryEveryTurns || 10);
    if (s.handoffAiSummary === false || n.summarizing || w.state !== 'Idle' || !chat.length) return;
    const users = chat.filter((t) => t.role === 'user').length; if (users - n.turnsAt < every && n.summary) return; if (users < 2) return;
    if (Date.now() - (n.sumFail || 0) < 30 * 60000) return;
    n.summarizing = true; n.turnsAt = users;
    const convo = chat.slice(-40).map((t) => (t.role === 'user' ? 'USER: ' : t.role === 'tool' ? 'ACTION: ' : 'AGENT: ') + short(t.text, 1500)).join('\n\n').slice(-30000);
    const sys = 'You write handoff notes for a coding agent session. Another session will continue this work on another computer and will only see your note. Plain text, at most 200 words: the goal, what is done, what is in progress, decisions made, and the next steps. No preamble.';
    this.core.assistant.run(`Write the handoff note for this conversation:\n\n${convo}`, { system: sys, text: true })
      .then((t) => { n.summary = short(t, 2500); n.sig = ''; })
      .catch((e) => { n.sumFail = Date.now(); this.core.addLog(`${w.m.name}: handoff summary skipped (${e.message})`); })
      .finally(() => { n.summarizing = false; });
  }
  async pushNote(w, n) {
    const t = this.tx.get(w.m.id) || {};
    const row = { user_id: this.cloud.userId, worker_id: w.m.id, board_id: this.board(w.m.boardId), device_id: this.device.id, device_name: this.device.name, agent: w.m.agent || 'claude', session_id: w.m.sessionId, agent_session_id: w.m.agentSessionId || null, note: n.text, git: this.gitOf(w), updated_at: new Date().toISOString() };
    if (t.path) Object.assign(row, { transcript_path: t.path, transcript_rel: t.rel, transcript_bytes: t.bytes, transcript_at: t.at });
    await this.api('POST', '/rest/v1/worker_handoffs?on_conflict=user_id,worker_id', row, { Prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  codexHome() { return process.env.CODEX_HOME || path.join(os.homedir(), '.codex'); }
  // the worker's own conversation file and where it lives relative to its agent's session folder
  transcriptOf(w) {
    const a = w.m.agent || 'claude';
    if (a === 'claude') { const p = this.core.sessionPath(w.m.sessionId); return p ? { file: p, rel: path.basename(p) } : null; }
    if (a === 'codex' && w.m.agentSessionId && w.m.auth !== 'api') {
      const base = path.join(this.codexHome(), 'sessions'), id = w.m.agentSessionId, ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
      const t = this.tx.get(w.m.id); if (t && t.file && fs.existsSync(t.file) && t.file.endsWith(id + '.jsonl')) return { file: t.file, rel: path.relative(base, t.file).replace(/\\/g, '/') };
      for (const y of ls(base).reverse()) for (const mo of ls(path.join(base, y)).reverse()) for (const d of ls(path.join(base, y, mo)).reverse())
        for (const f of ls(path.join(base, y, mo, d))) if (f.endsWith(id + '.jsonl')) { const file = path.join(base, y, mo, d, f); return { file, rel: path.relative(base, file).replace(/\\/g, '/') }; }
    }
    return null;
  }
  maybeUploadTranscript(w, force) {
    if (!TRANSFER[w.m.agent || 'claude']) return Promise.resolve(false);
    const t = this.tx.get(w.m.id) || {}; this.tx.set(w.m.id, t); const now = Date.now();
    if (!force && (this.txBusy || now - (t.tried || 0) < TX_MIN_MS)) return Promise.resolve(false);
    if (!force && w.state !== 'Idle' && now - (t.tried || 0) < TX_BUSY_MS) return Promise.resolve(false);
    const src = this.transcriptOf(w); if (!src) return Promise.resolve(false);
    let st; try { st = fs.statSync(src.file); } catch { return Promise.resolve(false); }
    if (t.size === st.size && t.mtime === st.mtimeMs && t.path) return Promise.resolve(true);
    t.tried = now; t.file = src.file; this.txBusy = true;
    return (async () => {
      const gz = await gzip(fs.readFileSync(src.file));
      if (gz.length > TX_MAX) { if (!t.tooBig) this.core.addLog(`${w.m.name}: conversation too large to upload for handoff (${Math.round(gz.length / 1048576)} MB); its note is used instead`); t.tooBig = true; return false; }
      const key = `${this.cloud.userId}/${w.m.id}/${w.m.agent || 'claude'}.jsonl.gz`;
      await this.api('POST', '/storage/v1/object/handoff/' + key, gz, { 'Content-Type': 'application/gzip', 'x-upsert': 'true' });
      Object.assign(t, { size: st.size, mtime: st.mtimeMs, path: key, rel: src.rel, bytes: gz.length, at: new Date().toISOString(), tooBig: false });
      const n = this.notes.get(w.m.id); if (n) n.up = ''; // the row carries the transcript's place: send it with the next note
      return true;
    })().catch((e) => { this.core.addLog(`${w.m.name}: conversation upload failed (${e.message})`); return false; }).finally(() => { this.txBusy = false; });
  }

  /* ---------- handing a canvas off (the host) ---------- */
  async release(b, opts) {
    b = this.board(b); opts = opts || {};
    if (!this.isMine(b) || this.releasing[b]) return; if (!this.active()) { this.core.toast('Handing off needs a signed-in account with canvas sync.'); return; }
    this.releasing[b] = { at: Date.now(), by: opts.by || '' }; this.core.lastJson = '';
    try {
      const ws = this.workersOn(b), t0 = Date.now();
      while (ws.some((w) => w.pty && ['Busy', 'Starting', 'Cloning'].includes(w.state)) && Date.now() - t0 < 10 * 60000) { await new Promise((r) => setTimeout(r, 2000)); if (!this.isMine(b)) return; }
      this.releasing[b].saving = true; this.core.lastJson = '';
      for (const w of ws) {
        if (!w.m.agentStarted) continue;
        const n = this.notes.get(w.m.id) || { summary: '' }; n.text = this.buildNote(w, n.summary); n.sig = ''; this.notes.set(w.m.id, n);
        try { fs.writeFileSync(this.noteFile(w.m.id), n.text); } catch {}
        if (this.core.settings.handoffTranscripts !== false) { while (this.txBusy) await new Promise((r) => setTimeout(r, 500)); await this.maybeUploadTranscript(w, true); }
        try { await this.pushNote(w, n); } catch (e) { this.core.toast(`Couldn’t save ${w.m.name}’s handoff note: ${e.message}`); throw e; }
      }
      await this.core.canvasSync.now(); // the canvas as it is now, for whoever takes it over
      await this.api('PATCH', `/rest/v1/canvas_hosts?board_id=eq.${encodeURIComponent(b)}&device_id=eq.${encodeURIComponent(this.device.id)}`, { released_at: new Date().toISOString(), release_requested_at: null, release_requested_by: null, release_requested_name: null });
      this.hosts[b] = { device: null, released: true, name: this.device.name }; this.saveHosts(); this.park(b);
      this.core.addLog(`Handed off “${this.boardName(b)}”`); this.core.toast(`Handed off “${this.boardName(b)}”${opts.by ? ' to ' + opts.by : ''}. Its workers stopped here.`);
    } catch (e) { this.core.toast('Handoff failed: ' + e.message); }
    finally { delete this.releasing[b]; this.core.lastJson = ''; }
  }

  /* ---------- taking a canvas over (another computer) ---------- */
  projects() { return this.core.settings.projectsFolder || this.core.settings.defaultFolder || os.homedir(); }
  folderEls(b) { return this.core.elements.filter((e) => e.kind === 'folder' && this.board(e.boardId) === b && e.config && (e.config.path || e.config.repo)); }
  async remoteOf(dir) { const r = await this.core.git(dir, ['remote', '-v']); return r.ok ? r.out.split('\n').map((l) => canonRemote((l.split(/\s+/)[1]) || '')).filter(Boolean) : []; }
  // a copy of this repo already on this computer: likely places first, then one level inside the projects folder
  async findClone(repo) {
    const want = canonRemote(repo.remote), name = (repo.name || want.split('/').pop() || '').replace(/[^\w.-]/g, '_'), H = os.homedir(), seen = new Set();
    const cands = [this.projects(), this.core.settings.defaultFolder, H, path.join(H, 'Desktop'), path.join(H, 'Documents'), path.join(H, 'source', 'repos'), path.join(H, 'Projects'), path.join(H, 'code'), path.join(H, 'dev')].filter(Boolean).map((d) => path.join(d, name));
    for (const e of this.core.elements) if (e.kind === 'folder' && e.config && e.config.path && fs.existsSync(e.config.path)) cands.push(path.join(path.dirname(e.config.path), name));
    const check = async (d) => { const k = d.toLowerCase(); if (seen.has(k)) return null; seen.add(k); if (!fs.existsSync(path.join(d, '.git'))) return null; return (await this.remoteOf(d)).includes(want) ? d : null; };
    for (const d of cands) { const hit = await check(d); if (hit) return hit; }
    let n = 0; try { for (const x of fs.readdirSync(this.projects(), { withFileTypes: true })) { if (!x.isDirectory() || ++n > 400) continue; const hit = await check(path.join(this.projects(), x.name)); if (hit) return hit; } } catch {}
    return null;
  }
  withRel(dir, repo) { const d = repo && repo.rel ? path.join(dir, repo.rel) : dir; return d; }
  // where a folder node can point on this computer, and what the user must do if it can't
  async evalFolder(el, choice) {
    const c = el.config || {}, repo = c.repo && c.repo.remote ? c.repo : null, me = this.device.id, title = el.title || path.basename(c.path || '') || 'Folder';
    const base = { id: el.id, title, from: c.path || '', remote: repo ? repo.remote : '', branch: repo ? repo.branch : '', head: repo ? repo.head : '', dirtyN: c.repo ? c.repo.dirtyN || 0 : 0 };
    if (choice && choice.skip) return { ...base, status: 'skip' };
    if (choice && choice.path) {
      if (!fs.existsSync(choice.path)) return { ...base, status: 'map', hint: 'That folder doesn’t exist.' };
      if (this.core.unsafeFolder(choice.path)) return { ...base, status: 'map', hint: 'That folder contains Asterris’ own data. Pick a project folder inside it.' };
      if (repo && !(await this.remoteOf(choice.path)).includes(canonRemote(repo.remote))) return { ...base, status: 'here', path: choice.path, warn: 'This folder isn’t a git copy of ' + repo.remote + '.' };
      return { ...base, status: 'here', path: choice.path, picked: true };
    }
    for (const p of [c.paths && c.paths[me], c.path].filter(Boolean)) {
      if (!fs.existsSync(p)) continue;
      if (!repo) return { ...base, status: 'here', path: p };
      const top = await this.core.git(p, ['rev-parse', '--show-toplevel']);
      if (top.ok && (await this.remoteOf(p)).includes(canonRemote(repo.remote))) return { ...base, status: 'here', path: p };
    }
    if (!repo) return { ...base, status: 'map', hint: c.repo ? 'A local git repo with no remote, so it can’t be downloaded. Choose where it is on this computer.' : 'Not a git repo, so it can’t be downloaded. Choose where it is on this computer, or skip it.' };
    const found = await this.findClone(repo); if (found) return { ...base, status: 'found', path: this.withRel(found, repo), root: found };
    const ls = await this.core.git(os.homedir(), ['ls-remote', '--heads', '--', repo.remote]); // (run from a folder that exists: a missing cwd fails like a missing git)
    const name = (repo.name || canonRemote(repo.remote).split('/').pop() || 'project').replace(/[^\w.-]/g, '_');
    let target = path.join(this.projects(), name); if (fs.existsSync(target)) target = path.join(this.projects(), name + '-asterris');
    if (ls.ok) return { ...base, status: 'clone', path: this.withRel(target, repo), root: target };
    return { ...base, ...accessHelp(repo.remote, ls.err) };
  }
  async plan(b, choices) {
    b = this.board(b); choices = choices || (this.plans[b] && this.plans[b].choices) || {};
    if (this.active()) await this.sync();
    const r = this.rows[b], h = this.hosts[b] || {};
    let rows = []; if (this.active()) { try { rows = (await this.api('GET', `/rest/v1/worker_handoffs?select=worker_id,agent,session_id,agent_session_id,note,transcript_path,transcript_rel,transcript_at,updated_at,device_name&board_id=eq.${encodeURIComponent(b)}`)) || []; } catch (e) { this.core.addLog('Couldn’t read handoff notes: ' + e.message); } }
    const byW = new Map(rows.map((x) => [x.worker_id, x]));
    const workers = this.workersOn(b).map((w) => { const x = byW.get(w.m.id); return { id: w.m.id, name: w.m.name, agent: w.m.agent || 'claude', transcript: !!(x && x.transcript_path && TRANSFER[x.agent || 'claude']), note: !!(x && x.note), at: x ? x.updated_at : null }; });
    const folders = []; for (const el of this.folderEls(b)) folders.push(await this.evalFolder(el, choices[el.id]));
    const host = { name: (r && r.device_name) || h.name || '', online: this.online(r) && r.device_id !== this.device.id, released: !!(r && r.released_at) || !!h.released, since: r ? r.heartbeat_at : null, requested: !!(r && r.release_requested_by === this.device.id), mine: this.isMine(b) };
    const p = { type: 'handoffPlan', board: b, boardName: this.boardName(b), host, workers, folders, projects: this.projects(), cloud: this.active(), device: this.device.name };
    this.plans[b] = { choices, folders, rows: byW }; this.core.emit(p); return p;
  }
  async request(b) {
    b = this.board(b); if (!this.active()) return;
    try { await this.api('PATCH', `/rest/v1/canvas_hosts?board_id=eq.${encodeURIComponent(b)}`, { release_requested_by: this.device.id, release_requested_name: this.device.name, release_requested_at: new Date().toISOString() }); this.core.toast('Asked the other computer to hand off. It does so once its workers finish their turn.'); }
    catch (e) { this.core.toast('Couldn’t ask for the handoff: ' + e.message); }
    this.plan(b);
  }
  progress(b, text) { this.core.emit({ type: 'handoffProgress', board: b, text }); }
  async installTranscript(w, x) {
    const a = x.agent || 'claude'; if (!TRANSFER[a] || !x.transcript_path) return false;
    const gz = await this.api('GET', '/storage/v1/object/authenticated/handoff/' + x.transcript_path.split('/').map(encodeURIComponent).join('/'));
    const buf = await gunzip(gz); let dest;
    if (a === 'claude') {
      const old = this.core.sessionPath(w.m.sessionId), cwd = this.core.access(w).cwd;
      dest = old || path.join(this.core.claudeDir(), path.resolve(cwd).replace(/[^A-Za-z0-9]/g, '-'), w.m.sessionId + '.jsonl');
    } else {
      if (w.m.auth === 'api' || !x.transcript_rel || /(^|[\\/])\.\.([\\/]|$)/.test(x.transcript_rel)) return false;
      dest = path.join(this.codexHome(), 'sessions', x.transcript_rel); w.m.agentSessionId = x.agent_session_id || w.m.agentSessionId;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) { try { fs.copyFileSync(dest, dest + '.before-handoff'); } catch {} }
    fs.writeFileSync(dest, buf); return true;
  }
  async takeover(b, opts) {
    b = this.board(b); opts = opts || {}; if (this.busy[b]) return; this.busy[b] = true;
    const notes = [], cloned = [], problems = [], prev = (this.rows[b] && this.rows[b].device_name) || (this.hosts[b] && this.hosts[b].name) || 'another computer';
    try {
      if (opts.projects && opts.projects !== this.projects()) { this.core.settings.projectsFolder = String(opts.projects); this.core.save(); }
      const choices = opts.choices || {};
      await this.core.canvasSync.now(); // the host's latest copy of the canvas
      // 1. become the host
      if (this.active()) {
        this.progress(b, 'Claiming the canvas…');
        if (!(await this.claim(b))) { const r = this.rows[b]; this.core.emit({ type: 'handoffDone', board: b, ok: false, error: `${(r && r.device_name) || 'Another computer'} is still running this canvas. Ask it to hand off first.` }); return; }
      }
      // 2. folders: point every folder node at its copy on this computer, cloning what's missing
      const moved = [];
      for (const el of this.folderEls(b)) {
        const f = await this.evalFolder(el, choices[el.id]), c = el.config, repo = c.repo && c.repo.remote ? c.repo : null;
        if (f.status === 'skip') { problems.push(`${f.title}: skipped (not connected on this computer)`); continue; }
        if (f.status === 'clone') {
          this.progress(b, `Cloning ${repo.remote}…`); try { fs.mkdirSync(this.projects(), { recursive: true }); } catch {}
          let res = await this.core.git(this.projects(), ['clone', ...(repo.branch ? ['--branch', repo.branch] : []), '--', repo.remote, f.root]);
          if (!res.ok && repo.branch) res = await this.core.git(this.projects(), ['clone', '--', repo.remote, f.root]);
          if (!res.ok) { problems.push(`${f.title}: clone failed (${res.err.split('\n').filter(Boolean).slice(-1)[0] || 'error'})`); continue; }
          cloned.push(f.root); f.status = 'here';
        }
        if (f.status === 'found' && repo && repo.branch) { const cur = await this.core.git(f.root, ['branch', '--show-current']); if (cur.ok && cur.out !== repo.branch) notes.push(`${f.title}: the copy at ${f.root} is on branch ${cur.out}, the other computer used ${repo.branch}.`); }
        if (!f.path || !['here', 'found'].includes(f.status)) { problems.push(`${f.title}: ${f.hint || 'no folder on this computer'}`); continue; }
        if (repo) { // git state: what the other computer had vs. what is here now
          const head = await this.core.git(f.path, ['rev-parse', 'HEAD']);
          if (repo.head && head.ok && head.out !== repo.head) {
            const has = await this.core.git(f.path, ['cat-file', '-e', repo.head + '^{commit}']);
            notes.push(`${f.title}: this copy is at commit ${head.out.slice(0, 10)}, the other computer was at ${repo.head.slice(0, 10)}${has.ok ? '' : ' (that commit was never pushed, so it isn’t here)'}.`);
          }
          if (repo.dirtyN) notes.push(`${f.title}: the other computer had ${repo.dirtyN} uncommitted file(s) (${(repo.dirty || []).slice(0, 10).join(', ')}${repo.dirtyN > 10 ? ', …' : ''}). Those changes are not on this computer.`);
        }
        if (path.resolve(f.path) !== path.resolve(c.path || '')) moved.push([c.path, f.path]);
        c.path = f.path; c.paths = { ...(c.paths || {}), [this.device.id]: f.path };
      }
      // 3. this computer runs it now
      this.hosts[b] = this.mine(); this.saveHosts(); this.core.save();
      // 4. workers: bring their conversations over (or start fresh from the note) and tell them what changed
      const rows = this.plans[b] && this.plans[b].rows ? this.plans[b].rows : new Map();
      if (this.active() && !rows.size) { try { for (const x of (await this.api('GET', `/rest/v1/worker_handoffs?select=*&board_id=eq.${encodeURIComponent(b)}`)) || []) rows.set(x.worker_id, x); } catch {} }
      let restored = 0;
      for (const w of this.workersOn(b)) {
        const x = rows.get(w.m.id); let ok = false;
        if (x && x.transcript_path && this.active() && x.agent === (w.m.agent || 'claude')) { this.progress(b, `Moving ${w.m.name}’s conversation…`); try { ok = await this.installTranscript(w, { ...x }); } catch (e) { this.core.addLog(`${w.m.name}: couldn’t move its conversation (${e.message})`); } }
        if (ok) { restored++; w.m.agentStarted = true; }
        else { w.m.agentStarted = false; w.m.agentSessionId = ''; w.m.introSig = ''; w.m.introEver = false; this.core.chatTurns.delete(w.m.id); }
        const from = (x && x.device_name) || prev;
        const where = moved.length ? `\nFolder paths on this computer: ${moved.map(([a, z]) => `${a || '(new)'} → ${z}`).join('; ')}.` : '';
        const gitTxt = notes.length ? '\nDifferences to check:\n' + notes.map((s) => '- ' + s).join('\n') : '';
        const miss = problems.length ? '\nNot available here: ' + problems.join('; ') + '.' : '';
        let text;
        if (ok) text = `[Asterris · Handed off] This canvas moved from ${from} to this computer (${this.device.name}). Your conversation continues here.${where}${gitTxt}${miss}\nBefore continuing, re-check the files you were working on (paths and their state may differ), then reply briefly and wait for the user's next instruction.`;
        else if (x && x.note) text = `[Asterris · Handed off] You are continuing work that this worker started on ${from}. Its conversation couldn't be moved to this computer, so here is its handoff note:\n\n${x.note}\n${where}${gitTxt}${miss}\nRead the note, check the current state of the files, then reply briefly with what you understand the task to be and wait for the user's next instruction.`;
        else if (where || gitTxt || miss) text = `[Asterris · Handed off] This canvas moved from ${from} to this computer (${this.device.name}). No handoff note was saved for you.${where}${gitTxt}${miss}`;
        if (text) w.queue.push({ kind: 'note', text, display: 'Handed off to ' + this.device.name });
        w.start();
      }
      this.core.addLog(`Took over “${this.boardName(b)}”`); this.core.lastJson = '';
      this.core.emit({ type: 'handoffDone', board: b, ok: true, restored, workers: this.workersOn(b).length, cloned, notes, problems });
    } catch (e) { this.core.emit({ type: 'handoffDone', board: b, ok: false, error: e.message }); }
    finally { delete this.busy[b]; this.core.lastJson = ''; }
  }

  /* ---------- window messages / state ---------- */
  handle(r) {
    switch (r.type) {
      case 'cloudAuth': this.setCloud(r.cloud); return true;
      case 'handoffPlan': this.plan(r.board, r.choices).catch((e) => this.core.emit({ type: 'handoffDone', board: r.board, ok: false, error: e.message })); return true;
      case 'handoffRequest': this.request(r.board); return true;
      case 'handoffGo': this.takeover(r.board, { choices: r.choices, projects: r.projects }); return true;
      case 'handoffRelease': this.release(r.board); return true;
      case 'handoffNote': { const p = this.noteFile(String(r.id || '').replace(/[^\w-]/g, '')); if (fs.existsSync(p)) require('electron').shell.openPath(p); else this.core.toast('No handoff note yet: it is written once the worker has done something.'); return true; }
      default: return false;
    }
  }
  state() {
    const boards = {};
    for (const b of this.core.boards) {
      const h = this.hosts[b.id], r = this.rows[b.id];
      boards[b.id] = { mine: this.isMine(b.id), host: h ? h.name || '' : '', released: !!(h && h.released), pending: !h, online: this.online(r), since: r ? r.heartbeat_at : null, releasing: !!this.releasing[b.id], saving: !!(this.releasing[b.id] && this.releasing[b.id].saving), requested: !!(r && r.release_requested_at) };
    }
    return { handoff: { active: this.active(), device: this.device.name, synced: this.syncedAt, boards } };
  }
  shutdown() { for (const w of this.core.workers) { if (!w.m.agentStarted || !this.isMine(w.m.boardId)) continue; const n = this.notes.get(w.m.id); try { fs.writeFileSync(this.noteFile(w.m.id), this.buildNote(w, n && n.summary)); } catch {} } }
}
module.exports = { Handoff, canonRemote, accessHelp };
