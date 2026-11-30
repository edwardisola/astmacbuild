// Asterris core (Node port of the C# backend). Speaks the same message protocol as the UI (Web/*.js).
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const pty = require('node-pty');
const { Terminal } = require('@xterm/headless');
const { Hub } = require('./hub');
const { Assistant } = require('./assistant');
const { History } = require('./history');
const { AGENTS, scan: scanAgents, authEnv, install: installAgent, commandFor, q } = require('./agents');
const D = require('./detect');
const { Keys } = require('./keys');

const ROOT = process.env.ASTERRIS_HOME || path.join(os.homedir(), '.asterris-main');
const BUS = path.join(ROOT, 'bus'), STATE = path.join(ROOT, 'state.json');
fs.mkdirSync(BUS, { recursive: true });
const uid = () => crypto.randomUUID();
const DEF_SETTINGS = { claudeCommand: 'claude', extraClaudeArgs: '', shell: process.platform === 'win32' ? 'powershell.exe' : D.userShell(),
  defaultFolder: os.homedir(), defaultCols: 110, defaultRows: 34, sendIntroPrompt: true, autoTrustFolders: true, restoreLastCanvas: true, autoStartWorker: true, theme: 'dark',
  autoSelfReview: false, selfReviewEveryTurns: 6, autoReportIdleSlaves: true, maxAutoPromptsPerHour: 30,
  enabledAgents: null, agentsSetupDone: false }; // enabledAgents: ids picked in the setup wizard (null = every installed agent)

const SHELL = /^PS [^\r\n>]*>/;
// folder-trust prompts across agent CLIs, and the option that trusts this folder
const TRUST_Q = /trust this folder|Do you trust the (files|contents)|trust the files in this|trust the following (folders|directories)|Adding a new directory|(project|directory|folder|workspace) you created or one you trust|trust this (directory|workspace|project)/i;
const TRUST_YES = /^\s*(?:[>❯›●▶→]\s*)?(?:\d+[.)]\s*)?(Yes\b|Trust (this )?(folder|directory|workspace)\b|Trust\s*$)/i;
// footer hints that mean a selection menu is open (Claude Code, Codex, Gemini CLI, Copilot, Cursor...)
const DIALOG_FOOT = /Enter to confirm|Esc to cancel|to select|Esc to exit|Enter to select|enter select|esc back|↑\/?↓ to (navigate|move)|Use arrow keys/i;
const COLORS = 7;
// A folder-trust menu at the bottom of the screen: the question, then options with one highlighted and a "Yes / Trust" option
// close to it. (A conversation that merely mentions "trust this folder" doesn't count.)
function trustPrompt(t) {
  const lines = t.split('\n').slice(-24).map((l) => l.replace(/[│┃|╭╮╰╯]/g, ' '));
  const qi = lines.findIndex((l) => TRUST_Q.test(l)); if (qi < 0) return null; // the question (options like "Yes, I trust this folder" come after it)
  const cur = lines.findIndex((l, i) => i > qi && /^\s*[>❯›●▶→]\s*\S/.test(l));
  const yes = lines.findIndex((l, i) => i > qi && TRUST_YES.test(l) && !/parent|don.?t|\bnot\b|\bno,|always/i.test(l));
  if (cur < 0 || yes < 0 || Math.abs(yes - cur) > 6) return null;
  return { cur, yes };
}

class Worker {
  constructor(m, core) {
    this.m = m; this.core = core; this.state = 'Queued'; this.queue = []; this.pty = null; this.lastOutput = 0; this.startedAt = 0; this.introSent = false; this.lastTrust = 0;
    this.term = new Terminal({ cols: m.cols, rows: m.rows, scrollback: 400, allowProposedApi: true });
    // OSC 7501 program status (ESC ] 7501 ; state=working|blocked|idle|done|error|clear [:kind=...] :app=... BEL)
    try { this.term.parser.registerOscHandler(7501, (d) => { const o = {}; String(d).split(':').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1); }); this.prog = o.state && o.state !== 'clear' ? { ...o, at: Date.now() } : null; return true; }); } catch {}
  }
  get busDir() { return path.join(BUS, this.m.id); }
  screenText() {
    const b = this.term.buffer.active, out = [];
    for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) out.push(l.translateToString(true)); }
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out.slice(-this.m.rows * 2).join('\n');
  }
  // opts.safe: plain arguments (the CLI rejected newer flags); opts.fresh: new conversation (nothing to resume); opts.retry: automatic retry
  start(opts) {
    opts = opts || {}; this.stop(); if (!opts.retry) this.retried = false;
    const s = this.core.settings; fs.mkdirSync(path.join(this.busDir, 'figures'), { recursive: true });
    // Project folder missing on this computer (e.g. a canvas opened from the cloud): try to fetch it from its git remote first.
    if (!fs.existsSync(this.m.cwd || '') && this.m.repo && this.m.repo.remote) {
      if (this.cloning) return; this.cloning = true; this.state = 'Cloning'; this.m.noSource = false; this.term.reset();
      this.term.write(`\x1b[36mProject folder not found on this computer. Getting ${this.m.repo.remote} …\x1b[0m\r\n`);
      this.core.ensureSource(this).then((dir) => { this.cloning = false; if (dir) { this.m.cwd = dir; this.core.save(); this.start(); } else this.noSource(); });
      return;
    }
    const cwd = fs.existsSync(this.m.cwd) ? this.m.cwd : os.homedir(); this.m.cwd = cwd;
    // which agent CLI this worker runs (Claude Code, Codex, Gemini CLI...); see agents.js
    const agentId = AGENTS[this.m.agent] ? this.m.agent : 'claude', A = AGENTS[agentId]; this.m.agent = agentId;
    const resumed = !opts.fresh && (A.hasSession ? !!A.hasSession(this.m, this.core) : !!this.m.agentStarted); this.resumed = resumed;
    if (!resumed) { this.m.agentSessionId = ''; this.m.agentStartedAt = Date.now(); } // a new conversation
    else if (A.findSession && !this.m.agentSessionId) { // agents without a session id up front: find the conversation this worker started
      try { const claimed = new Set(this.core.workers.filter((w) => w !== this).map((w) => w.m.agentSessionId).filter(Boolean)); this.m.agentSessionId = A.findSession(this.m, claimed, { home: ROOT }) || ''; } catch {}
    }
    let args = A.args(this.m, { resumed, busDir: this.busDir, cwd, safe: !!(opts.safe || this.m.safeArgs), autoTrust: !!s.autoTrustFolders, home: ROOT });
    const extra = agentId === 'claude' ? s.extraClaudeArgs : s[agentId + 'ExtraArgs']; if (extra && extra.trim()) args += ' ' + extra.trim();
    const command = this.core.commandPath(agentId);
    const env = { ...process.env }; for (const k of Object.keys(env)) if (/^CLAUDECODE|^CLAUDE_CODE_/.test(k)) delete env[k];
    if (A.launchEnv) Object.assign(env, A.launchEnv);
    const au = authEnv(agentId, this.m, this.core.keys, ROOT, command); au.unset.forEach((k) => delete env[k]); Object.assign(env, au.env); // subscription vs API key
    const win = process.platform === 'win32', cmd = au.pre + (win ? '& ' : '') + q(command) + ' ' + args;
    this.term.reset(); this.term.resize(this.m.cols, this.m.rows); this.prog = null;
    try {
      this.pty = pty.spawn(s.shell, win ? ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', cmd] : ['-lc', cmd],
        { name: 'xterm-256color', cols: this.m.cols, rows: this.m.rows, cwd, env });
      const me = this.pty;
      me.onData((d) => { this.term.write(d); this.lastOutput = Date.now(); });
      me.onExit(() => { if (this.pty === me) { this.pty = null; this.state = 'Exited'; this.maybeRetry(); } });
      this.state = 'Starting'; this.startedAt = Date.now(); this.introSent = false; this.m.agentStarted = true;
      if (this.m.ultracode && agentId === 'claude') this.queue.unshift({ kind: 'ultracode', text: '/ultracode on' });
    } catch (e) { this.state = 'Exited'; this.term.write(`\x1b[31mFailed to start: ${e.message}\x1b[0m\r\n`); }
  }
  // A CLI that refuses its arguments (an older version) or can't find the conversation to resume quits right away:
  // start it once more with plain arguments / a new conversation instead of leaving a dead worker.
  maybeRetry() {
    const A = AGENTS[this.m.agent] || AGENTS.claude, t = this.screenText(), hit = A.argError && A.argError.exec(t);
    if (this.retried || !hit || Date.now() - this.startedAt > 25000) return false;
    this.retried = true; const session = /session/i.test(hit[0]); if (!session) this.m.safeArgs = true;
    this.core.addLog(`${this.m.name}: ${A.label} ${session ? 'had no conversation to resume, starting a new one' : 'rejected an option, retrying with basic options'}`);
    setTimeout(() => this.start({ safe: !session, fresh: session, retry: true }), 500); return true;
  }
  noSource() {
    this.m.noSource = true; this.state = 'NoSource';
    this.term.write(`\r\n\x1b[33m⚠ No source code available right now.\x1b[0m\r\nThis worker's project (${this.m.repo.remote}${this.m.repo.branch ? ', branch ' + this.m.repo.branch : ''}) isn't on this computer and couldn't be downloaded.\r\n` +
      `Sign in to GitHub on this computer (or clone the repo yourself), then press Restart on this worker.\r\n`);
    this.core.hub.ev(this, 'needs', 'No source code available on this computer'); this.core.lastJson = '';
  }
  stop() { const p = this.pty; this.pty = null; try { p?.kill(); } catch {} }
  input(d) { this.lastUser = Date.now(); this.pty?.write(d); }
  sendPrompt(text) { const p = this.pty; if (!p) return; text = text.replace(/\r\n/g, '\n').trim(); p.write('\x1b[200~' + text.replace(/\n/g, '\r') + '\x1b[201~'); setTimeout(() => p.write('\r'), Math.min(900, 150 + text.length / 8)); }
  updateState() {
    if (!this.pty) return; const now = Date.now(), t = this.screenText(), last = (t.trimEnd().split('\n').pop() || '').trim(), quiet = now - this.lastOutput > 700;
    const A = AGENTS[this.m.agent] || AGENTS.claude, tail = t.split('\n').slice(-14).join('\n'); // prompts/footers live at the bottom of the screen
    if (SHELL.test(last)) { this.state = 'Shell'; if (this.maybeRetry()) return; }
    else if (quiet && trustPrompt(t)) { this.state = 'NeedsInput'; this.autoTrust(t, now); }
    else if (this.prog && this.prog.at >= this.startedAt) { // the agent reports its own state: trust it over screen text
      const ps = this.prog.state;
      if (ps === 'working') this.state = 'Busy';
      else if (ps === 'blocked') this.state = 'NeedsInput';
      else if (quiet && now - this.startedAt > 2000) this.state = 'Idle'; // idle / done / error
    }
    else if (A.needsFirst && A.needs.test(tail)) { this.state = 'NeedsInput'; } // e.g. Copilot shows "Esc to cancel" in both
    else if (A.busy.test(tail)) this.state = 'Busy';
    else if (A.needs.test(this.m.agent === 'claude' || !this.m.agent ? t : tail)) { this.state = 'NeedsInput'; if (quiet) this.autoTrust(t, now); }
    else if (A.idle.test(tail)) { if (quiet && now - this.startedAt > 2000) this.state = 'Idle'; }
    else if (this.m.agent && this.m.agent !== 'claude' && now - this.startedAt > 4000) { this.state = quiet && now - this.lastOutput > 2500 ? 'Idle' : 'Busy'; } // unknown screen: go by activity
    else if (this.state === 'Idle' && !quiet) this.state = 'Busy';
    if (this.state === 'Idle' && !this.introSent && this.core.settings.sendIntroPrompt) {
      // only (re)send the setup message when this conversation hasn't seen this exact version (not on every restart/resume)
      this.introSent = true; const text = this.core.intro(this), sig = crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
      if (this.resumed && !this.m.introSig) { this.m.introSig = sig; this.m.introEver = true; this.core.save(); } // existing conversation: already introduced
      else if (this.m.introSig !== sig) { this.m.introSig = sig; this.queue.unshift({ kind: 'intro', text: (this.m.introEver ? '[Asterris] Your canvas setup changed. Updated instructions:\n' : '') + text }); this.m.introEver = true; this.core.save(); }
    }
    if (this.state === 'Idle' && this.queue.length && now - (this.lastUser || 0) > 1500) { const q = this.queue.shift(); this.sendPrompt(q.text); this.core.hub.onSent(this, q); this.state = 'Busy'; }
  }
  // Answer "do you trust this folder?" prompts (Claude Code, Codex, Gemini CLI, Qwen Code, Cursor, Copilot... ask on first run in a folder).
  // Only picks an option that trusts exactly this folder: never parent folders, sandbox/admin setup or anything else.
  autoTrust(t, now) {
    if (!this.core.settings.autoTrustFolders || now - this.lastTrust < 4000) return;
    const tp = trustPrompt(t); if (!tp) return;
    this.lastTrust = now; const downs = tp.cur < tp.yes ? tp.yes - tp.cur : 0, p = this.pty;
    (async () => { for (let i = 0; i < downs; i++) { p.write('\x1b[B'); await new Promise((r) => setTimeout(r, 200)); } setTimeout(() => p.write('\r'), 200); })();
  }
  resize(c, r) { c = Math.min(400, Math.max(40, c)); r = Math.min(200, Math.max(10, r)); if (c === this.m.cols && r === this.m.rows) return; this.m.cols = c; this.m.rows = r; this.term.resize(c, r); try { this.pty?.resize(c, r); } catch {} }
}

class Core {
  constructor() {
    this.settings = { ...DEF_SETTINGS }; this.workers = []; this.links = []; this.elements = []; this.boards = [{ id: 'main', name: 'Canvas 1', x: 0, y: 0, z: 1 }];
    this.keys = new Keys(ROOT); this.hub = new Hub(this); this.history = new History(this); this.assistant = new Assistant(this, ROOT); this.activeBoard = 'main'; this.selected = ''; this.detail = 0; this.log = []; this.listeners = new Set(); this.lastJson = ''; this.chatTurns = new Map();
    this.load(); this.rescanAgents();
    // Start workers once PATH matches the user's terminal (apps opened from the macOS Dock don't get it); never wait more than a few seconds.
    const go = () => {
      if (this.booted) return; this.booted = true;
      if (!this.workers.length && this.settings.autoStartWorker && this.settings.agentsSetupDone) this.addWorker(60, 60); // first run: the setup wizard starts it
      this.workers.forEach((w) => { if (!w.pty && w.state === 'Queued') w.start(); });
    };
    Promise.race([D.refreshPath(), new Promise((r) => setTimeout(r, 6000))]).catch(() => {}).then(go);
    this.timer = setInterval(() => this.tick(), 400);
  }
  onState(cb) { this.listeners.add(cb); this.lastJson = ''; }
  offState(cb) { this.listeners.delete(cb); }
  addLog(s) { this.log.push(new Date().toLocaleTimeString() + '  ' + s); if (this.log.length > 200) this.log.shift(); }
  load() {
    try {
      const d = JSON.parse(fs.readFileSync(STATE, 'utf8'));
      Object.assign(this.settings, d.settings || {}); this.boards = d.boards?.length ? d.boards : this.boards; this.activeBoard = d.activeBoard || 'main';
      this.links = d.links || []; this.elements = d.elements || [];
      if (this.settings.restoreLastCanvas) this.workers = (d.workers || []).map((m) => new Worker(m, this));
    } catch {}
  }
  save() { try { fs.writeFileSync(STATE, JSON.stringify({ settings: this.settings, boards: this.boards, activeBoard: this.activeBoard, links: this.links, elements: this.elements, workers: this.workers.map((w) => w.m) }, null, 1)); } catch {} }
  find(id) { return this.workers.find((w) => w.m.id === id); }
  addWorker(x, y, cwd, agent) {
    const n = this.workers.length + 1, m = { id: uid(), name: 'Worker ' + n, x, y, cols: this.settings.defaultCols, rows: this.settings.defaultRows, cwd: cwd || this.settings.defaultFolder, sessionId: uid(),
      colorIndex: this.workers.length ? Math.max(...this.workers.map((w) => w.m.colorIndex)) + 1 : 0, agent: AGENTS[agent] ? agent : (AGENTS[this.settings.defaultAgent] ? this.settings.defaultAgent : 'claude'), boardId: this.activeBoard, w: 720, h: 540, model: '', effort: '', ultracode: false, mission: '', view: 'full' };
    m.colorIndex %= COLORS; const w = new Worker(m, this); this.workers.push(w); w.start(); this.addLog(`Created ${m.name}`); return w;
  }
  reviveWorker(m) { // undo of close, or a worker from a cloud-saved canvas (new session on this machine)
    m = { cols: this.settings.defaultCols, rows: this.settings.defaultRows, sessionId: uid(), w: 720, h: 540, model: '', effort: '', ultracode: false, mission: '', view: 'full', agent: 'claude', colorIndex: 0, boardId: this.activeBoard, ...m };
    if ((!m.cwd || !fs.existsSync(m.cwd)) && !(m.repo && m.repo.remote)) m.cwd = this.settings.defaultFolder; // with a repo, start() fetches it
    const w = new Worker(m, this); this.workers.push(w); w.start(); this.addLog(`Restored ${m.name}`); return w; } // undo of close: the session resumes
  // ---- source code: remember each worker's git repo so a canvas opened on another computer can fetch it ----
  git(cwd, args) { return new Promise((res) => require('child_process').execFile('git', args, { cwd, timeout: 600000, windowsHide: true, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }, (e, out, err) => res(e ? { ok: false, err: String(err || e.message) } : { ok: true, out: String(out).trim() }))); }
  cleanRemote(u) { return String(u || '').trim().replace(/^(https?:\/\/)[^@/]+@/i, '$1'); } // never store tokens embedded in remote URLs
  refreshRepos() {
    if (Date.now() - (this.repoAt || 0) < 60000) return; this.repoAt = Date.now();
    for (const w of this.workers) {
      const cwd = w.m.cwd; if (!cwd || !fs.existsSync(cwd)) continue;
      (async () => {
        const top = await this.git(cwd, ['rev-parse', '--show-toplevel']); if (!top.ok) { if (w.m.repo) { delete w.m.repo; this.lastJson = ''; } return; }
        const [rem, br] = await Promise.all([this.git(cwd, ['remote', 'get-url', 'origin']), this.git(cwd, ['branch', '--show-current'])]);
        const root = path.normalize(top.out), rel = path.relative(root, path.normalize(cwd)).replace(/\\/g, '/');
        const repo = rem.ok ? { remote: this.cleanRemote(rem.out), branch: br.ok ? br.out : '', rel, name: path.basename(root) } : null;
        if (JSON.stringify(repo) !== JSON.stringify(w.m.repo || null)) { if (repo) w.m.repo = repo; else delete w.m.repo; this.lastJson = ''; this.save(); }
      })().catch(() => {});
    }
  }
  async ensureSource(w) {
    const r = w.m.repo, base = this.settings.defaultFolder || os.homedir(); if (!r || !r.remote) return null;
    const name = (r.name || r.remote.split('/').pop() || 'project').replace(/\.git$/, '').replace(/[^\w.-]/g, '_');
    const sub = (dir) => { const d = r.rel ? path.join(dir, r.rel) : dir; return fs.existsSync(d) ? d : dir; };
    let target = path.join(base, name);
    if (fs.existsSync(target)) { // already cloned here (same remote)? use it
      const rem = await this.git(target, ['remote', 'get-url', 'origin']);
      if (rem.ok && this.cleanRemote(rem.out).replace(/\.git$/, '') === r.remote.replace(/\.git$/, '')) { w.term.write('\x1b[32mFound an existing copy at ' + target + '\x1b[0m\r\n'); return sub(target); }
      target = path.join(base, name + '-asterris');
      if (fs.existsSync(target)) return null;
    }
    w.term.write('Cloning into ' + target + ' …\r\n');
    let res = await this.git(base, ['clone', ...(r.branch ? ['--branch', r.branch] : []), '--', r.remote, target]);
    if (!res.ok && r.branch) res = await this.git(base, ['clone', '--', r.remote, target]); // branch may not exist on the remote yet
    if (!res.ok) { w.term.write('\x1b[31m' + res.err.split('\n').filter(Boolean).slice(-2).join('\r\n') + '\x1b[0m\r\n'); return null; }
    w.term.write('\x1b[32mDownloaded the project.\x1b[0m\r\n'); this.addLog(`Cloned ${r.remote} for ${w.m.name}`); return sub(target);
  }
  // the executable to launch for an agent: the exact file the last scan found, else whatever the PATH resolves now
  commandPath(id) {
    const cmd = commandFor(id, this.settings), row = this.agentScan && this.agentScan.agents.find((r) => r.id === id);
    if (row && row.path && row.command === cmd && fs.existsSync(row.path)) return row.path;
    return D.resolve(cmd) || cmd;
  }
  claudeDir() { return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'); }
  sessionPath(id) { try { const base = this.claudeDir(); for (const d of fs.readdirSync(base)) { const p = path.join(base, d, id + '.jsonl'); if (fs.existsSync(p)) return p; } } catch {} return null; }
  sessionExists(id) { return !!this.sessionPath(id); }
  intro(w) {
    const peers = this.links.filter((l) => l.from === w.m.id || l.to === w.m.id).map((l) => this.find(l.from === w.m.id ? l.to : l.from)?.m.name).filter(Boolean);
    return `You are "${w.m.name}", a worker on an Asterris canvas.${peers.length ? ' Connected to: ' + peers.join(', ') + '.' : ''}\nTo show something on the canvas write JSON files into ${path.join(w.busDir, 'figures')}. First read index.json there (elements linked to you). <elementId>.json updates an element; new-<anything>.json creates one, e.g. {"kind":"figure","title":"Result","data":{...}}. A figure's data can be a chart {"chartType":"bar|line|pie|scatter","labels":[..],"series":[{"name":"n","values":[..]}]}, or {"svg":"<svg>"}, {"image":"url"}, or {"text":"...","caption":"..."}. Write files atomically.` + this.hub.introExtra(w) + ` Reply briefly to confirm you understand.`;
  }
  rescanAgents() {
    if (this.agentScan) this.agentScan = { ...this.agentScan, scanning: true }; this.lastJson = '';
    const n = (this.scanN = (this.scanN || 0) + 1);
    scanAgents(this.settings).then((r) => { if (n === this.scanN) { this.agentScan = r; this.lastJson = ''; } }).catch(() => { if (this.agentScan) this.agentScan.scanning = false; });
  }
  // run an agent's official install command (from the setup wizard), then rescan
  installAgent(id) {
    this.installs = this.installs || {}; if (!AGENTS[id] || (this.installs[id] && this.installs[id].state === 'running')) return;
    const job = (this.installs[id] = { state: 'running', tail: '', at: Date.now() }); this.addLog(`Installing ${AGENTS[id].label}`);
    installAgent(id, (t) => { job.tail = (job.tail + t).slice(-4000); this.lastJson = ''; }).then((ok) => {
      job.state = ok ? 'done' : 'error'; job.tail = job.tail.split(/\r?\n/).filter((l) => l.trim()).slice(-8).join('\n');
      this.listeners.forEach((cb) => cb({ type: 'toast', text: ok ? `${AGENTS[id].label} installed` : `Couldn't install ${AGENTS[id].label} (details in the setup window)` }));
      this.lastJson = ''; this.rescanAgents();
    });
  }
  chat(w) {
    if (w.m.agent && w.m.agent !== 'claude') return []; // only Claude Code keeps a readable transcript; others show their terminal
    const e = this.chatTurns.get(w.m.id) || {}; if (Date.now() - (e.checked || 0) < 500) return e.turns || [];
    e.checked = Date.now(); const p = this.sessionPath(w.m.sessionId);
    try {
      if (p) {
        const st = fs.statSync(p);
        if (st.size !== e.size) {
          e.size = st.size; const fd = fs.openSync(p, 'r'), len = Math.min(st.size, 600000), buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
          const turns = [];
          for (const ln of buf.toString('utf8').split('\n')) {
            if (ln[0] !== '{') continue; let r; try { r = JSON.parse(ln); } catch { continue; }
            if (r.isMeta || r.isSidechain || (r.type !== 'user' && r.type !== 'assistant')) continue;
            const c = r.message?.content;
            const add = (t) => { t = (t || '').trim(); if (!t || /^<(command-|system-reminder|local-command)|^Caveat:|^\[Request interrupted/.test(t)) return; turns.push({ role: r.type, text: t.length > 4000 ? t.slice(0, 4000) + '…' : t }); };
            if (typeof c === 'string') add(c);
            else if (Array.isArray(c)) for (const b of c) {
              if (b.type === 'text') add(b.text);
              else if (b.type === 'tool_use' && r.type === 'assistant') turns.push({ role: 'tool', text: (b.name === 'Bash' ? 'Ran Bash: ' + String(b.input?.command || '').split('\n')[0] : (b.name + ' ' + path.basename(b.input?.file_path || '')).trim()).slice(0, 160) });
            }
          }
          e.turns = turns.slice(-80);
        }
      }
    } catch {}
    this.chatTurns.set(w.m.id, e); return e.turns || [];
  }
  clean(s, n) {
    const o = [];
    for (const raw of s.split('\n')) { const l = raw.trimEnd().replace(/^[│|╭╮╰╯]+|[│|╭╮╰╯]+$/g, '').trimEnd(); if (l && /^[─━═ ]+$/.test(l)) continue; if (!l.trim() && (!o.length || !o[o.length - 1])) { if (o.length) o.push(''); continue; } o.push(l); }
    while (o.length && !o[o.length - 1]) o.pop(); return o.slice(-n).join('\n');
  }
  dialog(scr, shell) {
    if (shell || !scr.trim()) return null;
    const lines = scr.split('\n').map((l) => l.replace(/[│─╭╮╰╯┃━┌┐└┘|]/g, ' ').trimEnd()); while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const re = /^\s*([❯>›●▶→]\s*)?(\d{1,2})[.)]\s+(.+)$/;
    let fi = lines.map((l) => DIALOG_FOOT.test(l)).lastIndexOf(true);
    if (fi < 0) { // no footer hint (e.g. Gemini CLI's trust prompt): a highlighted numbered option near the bottom still means a choice is open
      const sl = lines.map((l) => /^\s*[❯›●▶→]\s*\d{1,2}[.)]\s+\S/.test(l)).lastIndexOf(true);
      if (sl < 0 || sl < lines.length - 12) return null;
      fi = sl; while (fi < lines.length && (re.test(lines[fi]) || !lines[fi].trim())) fi++;
    }
    const opts = []; let sel = 0, top = Math.max(0, fi - 14), optLines = new Set();
    const hits = []; for (let i = top; i < fi; i++) { const m = re.exec(lines[i]); if (m) hits.push({ i, m }); }
    const groups = []; hits.forEach((h) => { const g = groups[groups.length - 1]; if (g && h.i - g[g.length - 1].i <= 2) g.push(h); else groups.push([h]); });
    const grp = groups.find((g) => g.some((h) => h.m[1])) || groups[groups.length - 1] || [], gi = groups.indexOf(grp);
    if (gi > 0) top = groups[gi - 1][groups[gi - 1].length - 1].i + 1; // the question text starts after any earlier numbered list
    grp.forEach((h) => { if (h.m[1]) sel = opts.length; opts.push({ label: h.m[3].trim(), selected: !!h.m[1] }); optLines.add(h.i); });
    if (!opts.length) { // unnumbered menu (e.g. Claude Code's folder-trust prompt): the run of short lines just above the footer, one highlighted
      let e = fi - 1; while (e >= top && !lines[e].trim()) e--;
      let b = e; while (b - 1 >= top && lines[b - 1].trim() && e - b < 8) b--;
      const hl = /^\s*[❯>›●▶→]\s+(\S.*)$/, block = lines.slice(b, e + 1);
      if (block.length < 2 || block.filter((l) => hl.test(l)).length !== 1 || block.some((l) => l.trim().length > 100)) return null;
      block.forEach((l, i) => { const m = hl.exec(l); if (m) sel = i; opts.push({ label: (m ? m[1] : l).trim(), selected: !!m }); optLines.add(b + i); });
    }
    const body = lines.slice(top, fi).filter((l, i) => !optLines.has(top + i) && l.trim()).join('\n');
    return { title: (body.split('\n')[0] || 'Choose an option').trim(), body, options: opts, kind: 'choice', selectedIndex: sel };
  }
  pollFigures() {
    for (const w of this.workers) {
      const dir = path.join(w.busDir, 'figures'); let files; try { files = fs.readdirSync(dir); } catch { continue; }
      const mine = this.elements.filter((e) => e.workerId === w.m.id);
      try { fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(mine.map((e) => ({ id: e.id, kind: e.kind, title: e.title, config: e.config, data: e.data })), null, 1)); } catch {}
      for (const f of files) {
        if (!f.endsWith('.json') || f === 'index.json' || f.startsWith('.')) continue; const fp = path.join(dir, f); let o, raw;
        try { raw = fs.readFileSync(fp, 'utf8'); } catch { continue; }
        try { o = JSON.parse(raw); } catch {
          // agents often write Windows paths with single backslashes; repair those, otherwise set the file aside and tell the worker
          try { o = JSON.parse(raw.replace(/\\(?!["\\/bfnrtu])/g, '\\\\')); } catch {
            if (Date.now() - (fs.statSync(fp).mtimeMs || 0) < 3000) continue; // may still be mid-write
            try { fs.renameSync(fp, fp + '.bad'); } catch {}
            w.queue.push({ kind: 'note', text: `[Asterris] ${fp} is not valid JSON, so the canvas ignored it (renamed to ${f}.bad). Escape backslashes in paths (or use forward slashes) and write it again.` });
            this.hub.ev(w, 'msg-fail', `Canvas couldn't read ${f} (invalid JSON)`); continue;
          }
        }
        try { fs.unlinkSync(fp); } catch {}
        if (f.startsWith('new-')) {
          const kind = o.kind === 'chart' ? 'figure' : (o.kind || 'figure'), ex = mine.find((e) => e.kind === kind), data = o.data ?? o;
          const url = kind === 'browser' ? (o.url || (o.data && o.data.url) || '') : '';
          if (ex) { if (kind === 'browser') { if (url) ex.config = { ...(ex.config || {}), url: this.hub.toUrl(url, w) }; } else ex.data = data; if (o.title) ex.title = o.title; }
          else this.elements.push({ id: uid(), kind, boardId: w.m.boardId, title: o.title || f.slice(4, -5), x: w.m.x + w.m.w + 40, y: w.m.y, w: kind === 'browser' ? 760 : 360, h: kind === 'browser' ? 520 : 300, workerId: w.m.id, config: url ? { url: this.hub.toUrl(url, w) } : {}, data: kind === 'browser' ? null : data });
        } else {
          let e = this.elements.find((x) => x.id === f.slice(0, -5));
          if (!e) { // stale id (card was deleted/replaced): use this worker's current card of the same kind if there is exactly one
            const kind = o.url || o.path || (o.config && o.config.url) ? 'browser' : o.kind || null;
            const cands = this.elements.filter((x) => x.workerId === w.m.id && (!kind || x.kind === kind));
            if (cands.length === 1) { e = cands[0]; w.queue.push({ kind: 'note', text: `[Asterris] Card ${f.slice(0, -5)} no longer exists; your update was applied to the current ${e.kind} card "${e.title}" (id ${e.id}). Use that id from now on.` }); }
            else { w.queue.push({ kind: 'note', text: `[Asterris] Card ${f.slice(0, -5)} no longer exists, so your update was not shown. Re-read ${path.join(dir, 'index.json')} for the current card ids.` }); this.hub.ev(w, 'msg-fail', `Update for a deleted card was dropped`); }
          }
          if (e && e.kind === 'browser' && o.config && o.config.url && !o.url) o.url = o.config.url;
          if (e && e.kind === 'browser') {
            const u = o.url || o.path || (o.data && o.data.url); if (u) e.config = { ...(e.config || {}), url: this.hub.toUrl(u, w) }; if (o.title) e.title = o.title;
            if (o.reload || o.refresh) { e.config = { ...(e.config || {}), reloadAt: Date.now() }; this.hub.ev(w, 'task', `Refreshed browser "${e.title || 'Browser'}"`); }
          }
          else if (e) e.data = o;
        }
        this.save();
      }
    }
  }
  tick() {
    this.workers.forEach((w) => w.updateState()); this.pollFigures(); this.hub.afterTick(); this.hub.pollOutbox(); this.hub.pollGit(); this.hub.pollEmbeds(); this.hub.pollWatches(); this.refreshRepos();
    const sel = this.find(this.selected) || this.workers[0]; if (sel) this.selected = sel.m.id;
    const screen = sel ? sel.screenText() : '';
    const s = { detail: this.detail, summary: '', summarizing: false, selected: this.selected, boards: this.boards, activeBoard: this.activeBoard, theme: this.settings.theme, savedCalls: 0,
      workers: this.workers.map((w) => {
        const scr = w.screenText(), m = w.m;
        return { repo: m.repo || null, noSource: !!m.noSource, sessionId: m.sessionId, agentStarted: !!m.agentStarted, auth: m.auth || 'subscription', agent: w.m.agent || 'claude', noChat: !!(w.m.agent && w.m.agent !== 'claude'), chat: this.chat(w), dialog: this.dialog(scr, w.state === 'Shell'), id: m.id, model: m.model, effort: m.effort, ultracode: m.ultracode, view: m.view || 'full', name: m.name, cwd: m.cwd, state: w.state, queue: w.queue.length,
          board: m.boardId, x: m.x, y: m.y, w: m.w, h: m.h, color: m.colorIndex, out: this.clean(scr, 40),
          last: scr.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && ![...l].every((c) => '─━│|╭╮╰╯ '.includes(c))).pop() || '' };
      }),
      events: this.hub.events.slice(-300), groups: this.hub.groups(), agents: this.agentScan || null, agentInstalls: this.installs || {}, apiKeys: this.keys.state(), git: this.hub.gitState(), diffs: this.hub.diffs.state(), links: this.links, elements: this.elements, ...this.assistant.state(), history: this.history.state(), screen: this.detail === 0 ? screen : '', title: '', routines: [], proposals: [], log: this.log.slice(-200), settings: this.settings };
    const j = JSON.stringify(s); if (j === this.lastJson) return; this.lastJson = j; this.listeners.forEach((cb) => cb(s));
  }
  handle(r) {
    const W = () => this.find(r.id); this.lastJson = '';
    if (r.type === 'importLayout' && r.layout && Array.isArray(r.layout.workers)) { // load a cloud-saved canvas (undoable)
      this.history.before({ type: 'importLayout' }); this.history.restore(r.layout); this.addLog('Loaded canvas from cloud');
      this.listeners.forEach((cb) => cb({ type: 'toast', text: 'Loaded your canvas from the cloud' })); this.save(); this.tick(); return;
    }
    if (r.type === 'undo' || r.type === 'redo') { const msg = this.history[r.type](); this.listeners.forEach((cb) => cb({ type: 'toast', text: msg })); this.save(); this.tick(); return; }
    this.history.before(r);
    { const hr = this.hub.handle(r); if (hr === 'noSave') return; if (hr) { this.save(); this.tick(); return; } }
    switch (r.type) {
      case 'select': if (W()) this.selected = r.id; break;
      case 'newWorker': { if (r.agent && AGENTS[r.agent] && !r.keepDefault) this.settings.defaultAgent = r.agent; const w = this.addWorker(r.x ?? 0, r.y ?? 0, r.cwd || undefined, r.agent); this.selected = w.m.id; break; }
      case 'rescanAgents': this.rescanAgents(); return;
      case 'installAgent': this.installAgent(r.id); return;
      case 'assistantAgent': { // which agent CLI (and model / sign-in) the canvas assistant uses
        const s = this.settings, prev = this.assistant.pick();
        if (r.agent && AGENTS[r.agent]) { s.assistantAgent = r.agent; if (r.agent !== prev) { if (r.model == null) s.assistantModel = ''; if (r.auth == null) s.assistantAuth = 'subscription'; } }
        if (r.model != null) s.assistantModel = String(r.model);
        if (r.auth != null) s.assistantAuth = String(r.auth);
        break;
      }
      case 'agentsSetup': { // the setup wizard's choices
        this.settings.enabledAgents = (Array.isArray(r.enabled) ? r.enabled : []).filter((id) => AGENTS[id]);
        if (AGENTS[r.defaultAgent]) this.settings.defaultAgent = r.defaultAgent;
        else if (this.settings.enabledAgents.length) this.settings.defaultAgent = this.settings.enabledAgents[0];
        this.settings.agentsSetupDone = true;
        if (!this.workers.length && this.settings.autoStartWorker && this.settings.enabledAgents.length) { const w = this.addWorker(60, 60); this.selected = w.m.id; }
        break;
      }
      case 'setApiKey': { const err = this.keys.set(r.provider, r.key); this.listeners.forEach((cb) => cb({ type: 'toast', text: err || (r.key ? 'API key saved (encrypted on this computer)' : 'API key removed') })); this.lastJson = ''; this.tick(); return; }
      case 'closeWorker': { const w = W(); if (w) { w.stop(); this.workers = this.workers.filter((x) => x !== w); this.links = this.links.filter((l) => l.from !== r.id && l.to !== r.id); } break; }
      case 'rename': if (W() && String(r.name || '').trim()) W().m.name = r.name.trim(); break;
      case 'input': W()?.input(r.data); break;
      case 'send': if (W() && String(r.text || '').trim()) W().queue.push({ kind: 'user', text: this.hub.withMentions(W(), r.text.trim()), display: r.text.trim() }); break;
      case 'restart': if (W()) { W().m.safeArgs = false; W().start(); } break; // a manual restart tries the full options again
      case 'setColor': if (W()) W().m.colorIndex = +r.color || 0; break;
      case 'moveWorker': { const w = W(); if (w) { w.m.x = r.x; w.m.y = r.y; if (typeof r.w === 'number') w.m.w = r.w; if (typeof r.h === 'number') w.m.h = r.h; } break; }
      case 'setAgent': {
        const w = W();
        if (w) {
          // switching to a different agent CLI starts a fresh conversation in that tool
          if (r.agent && AGENTS[r.agent] && r.agent !== (w.m.agent || 'claude')) { w.m.agent = r.agent; w.m.agentStarted = false; w.m.sessionId = uid(); w.m.model = ''; w.m.effort = ''; w.m.introSig = ''; w.m.introEver = false; this.chatTurns.delete(w.m.id); this.settings.defaultAgent = r.agent; w.start(); break; }
          if (r.auth && r.auth !== (w.m.auth || 'subscription')) { w.m.auth = r.auth; w.start(); break; } // switch subscription / API key: restart, same conversation
          const re = (r.model || '') !== w.m.model || (r.effort || '') !== w.m.effort, uc = !!r.ultracode !== w.m.ultracode;
          w.m.model = r.model || ''; w.m.effort = r.effort || ''; w.m.ultracode = !!r.ultracode;
          if (re) w.start(); else if (uc) w.queue.unshift({ kind: 'ultracode', text: '/ultracode ' + (w.m.ultracode ? 'on' : 'off') });
        }
        break;
      }
      case 'choose': {
        const w = W(), d = w && this.dialog(w.screenText(), false);
        if (d) { const i = +r.index; (async () => { const dn = i - d.selectedIndex; for (let k = 0; k < Math.abs(dn); k++) { w.input(dn > 0 ? '\x1b[B' : '\x1b[A'); await new Promise((x) => setTimeout(x, 120)); } setTimeout(() => w.input('\r'), 150); })(); }
        break;
      }
      case 'link': if (r.from !== r.to && this.find(r.from) && this.find(r.to)) {
        const ex = this.links.find((l) => (l.from === r.from && l.to === r.to) || (l.from === r.to && l.to === r.from));
        let kind = r.kind === 'colleague' ? 'colleague' : 'slave';
        if (r.auto) { // drag A -> B: B becomes A's slave; dragging back B -> A makes them colleagues
          if (ex && (ex.kind === 'colleague' || ex.from === r.from)) break; // already linked this way: nothing to do
          kind = ex ? 'colleague' : 'slave';
        }
        this.links = this.links.filter((l) => l !== ex); this.links.push({ id: uid(), from: r.from, to: r.to, kind });
      } break;
      case 'unlink': this.links = this.links.filter((l) => l.id !== r.id); break;
      case 'setView': if (W() && ['light', 'medium', 'full'].includes(r.view)) { W().m.view = r.view; this.save(); } break;
      case 'chatSend': this.assistant.send(r.text, this.boards.some((b) => b.id === r.board) ? r.board : this.activeBoard); break;
      case 'detail': this.detail = Math.min(3, Math.max(0, +r.level || 0)); break;
      case 'boardSwitch': if (this.boards.some((b) => b.id === r.id)) this.activeBoard = r.id; break;
      case 'boardCreate': { const b = { id: uid().slice(0, 8), name: r.name || 'Canvas ' + (this.boards.length + 1), x: 0, y: 0, z: 1 }; this.boards.push(b); this.activeBoard = b.id; break; }
      case 'boardRename': { const b = this.boards.find((x) => x.id === r.id); if (b && String(r.name || '').trim()) b.name = r.name.trim(); break; }
      case 'boardView': { const b = this.boards.find((x) => x.id === r.id); if (b) { b.x = r.x; b.y = r.y; b.z = r.z; } break; }
      case 'boardDelete':
        if (this.boards.length > 1) {
          this.workers.filter((w) => w.m.boardId === r.id).forEach((w) => w.stop());
          this.workers = this.workers.filter((w) => w.m.boardId !== r.id); this.elements = this.elements.filter((e) => e.boardId !== r.id);
          this.boards = this.boards.filter((b) => b.id !== r.id); if (this.activeBoard === r.id) this.activeBoard = this.boards[0].id;
        }
        break;
      case 'moveToBoard':
        for (const k of r.ids || []) {
          if (k.startsWith('w:')) { const w = this.find(k.slice(2)); if (w) w.m.boardId = r.board; }
          else if (k.startsWith('e:')) { const e = this.elements.find((x) => x.id === k.slice(2)); if (e) e.boardId = r.board; }
        }
        break;
      case 'elementUpsert': {
        const e = r.element;
        if (e?.id) {
          if (e.kind === 'chart') e.kind = 'figure'; const i = this.elements.findIndex((x) => x.id === e.id), prev = i >= 0 ? this.elements[i] : null;
          if (i >= 0) this.elements[i] = e; else this.elements.push(e);
          if (e.workerId && (!prev || prev.workerId !== e.workerId)) this.hub.onBind(e); // tell the worker it now feeds this card
        }
        break;
      }
      case 'elementDelete': this.elements = this.elements.filter((e) => e.id !== r.id); this.elements.forEach((e) => { if (e.config && e.config.targets) e.config.targets = e.config.targets.filter((t) => t !== r.id); }); break;
      case 'settings': if (r.value) Object.assign(this.settings, r.value); break;
      default: return; // browserBounds, titlebar, selection, chatSend, snapshot... not needed here
    }
    this.save(); this.tick();
  }
  shutdown() { this.save(); this.workers.forEach((w) => w.stop()); clearInterval(this.timer); }
}
module.exports = { Core, Worker };
