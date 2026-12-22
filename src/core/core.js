// Asterris core (Node port of the C# backend). Speaks the same message protocol as the UI (Web/*.js).
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const pty = require('node-pty');
const { Terminal } = require('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { Hub } = require('./hub');
const { Assistant } = require('./assistant');
const { History } = require('./history');
const { Shells } = require('./shells');
const { Explorer } = require('./explorer');
const { RenderWatch } = require('./renderwatch');
const { Code } = require('./code');
const { AGENTS, newEffort, newAutoMode, scan: scanAgents, authEnv, install: installAgent, commandFor, q } = require('./agents');
const D = require('./detect');
const { Keys } = require('./keys');
const { Cards } = require('./cards'); // dropped / pasted files, frozen figures
const { Telemetry } = require('./telemetry'); // folder access stats (display only)
const budget = require('./budget'); // the user's budget -> each worker's effort level
const { CloudNotify } = require('./cloudnotify'); // notifications on the phone, and replies from it, through the user's account
const { Notify } = require('./notify'); // the Notifications card: who may ping the user, and the checks they run
const { mergeStyle } = require('./style');
const { Instruct } = require('./instruct'); // user instruct cards: context + model/effort for connected workers
const { Clock } = require('./clock'); // clock cards: after a set time, connected workers redo their last task
const { Analytics } = require('./analytics'); // anonymous usage counts; off switch in Settings
const { Importer } = require('./importer');
const agychat = require('./agychat'); // Antigravity CLI transcripts, for the chat view
const { Handoff } = require('./handoff'); // which computer runs each canvas; handoff notes, transcripts and takeover
const { Remote } = require('./remote'); // watching and steering workers that run on another computer
const { CanvasSync } = require('./canvassync'); // canvases saved to the account, one by one
const { Canvases } = require('./canvases'); // nested canvases: a node that shows another canvas, and what linked workers may do there

const ROOT = process.env.ASTERRIS_HOME || path.join(os.homedir(), '.asterris-main');
const BUS = path.join(ROOT, 'bus'), STATE = path.join(ROOT, 'state.json');
// all or nothing: a crash mid-write must not leave half a file
function writeWhole(file, text) {
  const tmp = file + '.tmp'; fs.writeFileSync(tmp, text);
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, text); } // Windows can refuse the swap while another program has the file open
}
// Text pasted from web pages, Word/Docs, PDFs or terminals carries characters a terminal reads as keystrokes or odd line breaks:
// ANSI escapes (a stray ESC[201~ ends the bracketed paste early and the rest is typed as keys), lone CRs, Unicode line
// separators, non-breaking / zero-width spaces and control characters. Normalise to plain text before it reaches the agent.
function cleanPaste(t) {
  return String(t || '')
    .replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)?/g, '') // CSI / OSC sequences
    .replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\u200b\u2060\ufeff]/g, '')
    .replace(/[\x00-\x08\x0e-\x1f\x7f]/g, '') // keeps \t and \n
    .replace(/[ \t]+$/gm, '').trim();
}
const ATTACH_MAX = 30 << 20; // pasted images / documents, per file
const WS = path.join(ROOT, 'workspaces'), POLICY = path.join(ROOT, 'policy'); // each worker's private workspace / its agent permission file
fs.mkdirSync(BUS, { recursive: true });
const uid = () => crypto.randomUUID();
// ---- folder access: a worker only gets the folders connected to it on the canvas (folder nodes) ----
const isWin = process.platform === 'win32';
const normP = (p) => { const r = path.resolve(String(p || '')); return isWin ? r.toLowerCase() : r; };
const inside = (child, parent) => { const c = normP(child), p = normP(parent).replace(/[\\/]+$/, ''); return c === p || c.startsWith(p + path.sep); };
// folders that may never be granted: ones that contain Asterris' own data (home folder, drive roots...), so a worker can't reach other workers' mailboxes
const unsafeFolder = (p) => inside(ROOT, p);
// a path as Claude Code permission rules want it: //c/Users/x on Windows, //Users/x on macOS
const rulePath = (p) => '/' + path.resolve(p).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());
const DEF_SETTINGS = { shareUsage: true, assistantMode: 'busy', assistantReadAlong: true, tabSizePct: 100, titleSizePct: 100, minimiseSizePct: 100, claudeCommand: 'claude', extraClaudeArgs: '', shell: process.platform === 'win32' ? 'powershell.exe' : D.userShell(),
  defaultFolder: os.homedir(), defaultCols: 110, defaultRows: 34, sendIntroPrompt: true, autoReprompt: true, autoTrustFolders: true, restoreLastCanvas: true, autoStartWorker: true, theme: 'dark', showHelp: true, tourDone: false, lowEffortMessages: false, lowEffortOffApplied: true,
  autoSelfReview: false, selfReviewEveryTurns: 6, maxAutoPromptsPerHour: 30,
  enabledAgents: null, agentsSetupDone: false,
  // canvas view (read by the UI) and worker behaviour; all editable in Settings
  
  colourBlocks: true, colourBlockZoomPct: 42, fullScreenZoomPct: 150, pucks: true, puckZoomPct: 20, autoIntro: true, connectedOnlyMessages: true, // enabledAgents: ids picked in the setup wizard (null = every installed agent)
  // handoff between computers (signed-in accounts with canvas sync): see handoff.js
  handoffTranscripts: true, handoffAiSummary: true, handoffSummaryEveryTurns: 10, handoffAutoRelease: true, projectsFolder: '', remoteControl: false };
const CHAT_LIVE = 120, CHAT_KEEP = 6000, CHAT_READ_MAX = 48 << 20, CHAT_TEXT_MAX = 12000; // conversation history: turns in the state / kept in memory / bytes read / chars per turn
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    this.term = new Terminal({ cols: m.cols, rows: m.rows, scrollback: 5000, allowProposedApi: true }); // deep scrollback: the raw / terminal views can scroll back a long way
    this.ser = new SerializeAddon(); this.term.loadAddon(this.ser); this.tap = ''; this.tapTimer = 0; this.snapping = 0;
    // OSC 7501 program status (ESC ] 7501 ; state=working|blocked|idle|done|error|clear [:kind=...] :app=... BEL)
    try { this.term.parser.registerOscHandler(7501, (d) => { const o = {}; String(d).split(':').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1); }); this.prog = o.state && o.state !== 'clear' ? { ...o, at: Date.now() } : null; return true; }); } catch {}
  }
  get busDir() { return path.join(BUS, this.m.id); }
  get workspace() { return path.join(WS, this.m.id); }
  // the bottom of the screen (state detection, dialogs) by default; n lines of history for the raw text view
  screenText(n) {
    const b = this.term.buffer.active, want = n || this.m.rows * 2, out = [];
    for (let i = Math.max(0, b.length - want - this.m.rows); i < b.length; i++) { const l = b.getLine(i); if (l) out.push(l.translateToString(true)); }
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out.slice(-want).join('\n');
  }
  lastLine() { // the bottom non-empty line of the screen with its wrapped parts joined back together
    const b = this.term.buffer.active; let i = b.length - 1, s = '';
    for (; i >= 0; i--) { const l = b.getLine(i); if (l && l.translateToString(true).trim()) break; }
    for (; i >= 0; i--) { const l = b.getLine(i); if (!l) break; s = l.translateToString(true) + s; if (!l.isWrapped) break; }
    return s.trim();
  }
  // opts.safe: plain arguments (the CLI rejected newer flags); opts.fresh: new conversation (nothing to resume); opts.retry: automatic retry
  start(opts) {
    this.sysLow = null; this.effortBusy = false; // a fresh session is at its own effort again
    opts = opts || {}; this.stop(); if (!opts.retry) this.retried = false;
    // another computer runs this canvas (or it's still being checked): never start its agent here too
    if (this.core.handoff && !this.core.handoff.mayRun(this.m.boardId)) { this.park(this.core.handoff.remoteText(this.m.boardId)); return; }
    const s = this.core.settings; fs.mkdirSync(path.join(this.busDir, 'figures'), { recursive: true });
    // What this worker may use comes only from the folder nodes connected to it on the canvas. Without any it works in
    // its own private workspace. It starts in its first read & write folder, else in that workspace.
    let acc = this.core.access(this);
    // Its project folder is missing on this computer (e.g. a canvas opened from the cloud): try to fetch it from its git remote first.
    const srcRepo = acc.missing.length ? ((acc.missing[0].config && acc.missing[0].config.repo && acc.missing[0].config.repo.remote) ? acc.missing[0].config.repo : this.m.repo) : null;
    if (srcRepo && srcRepo.remote) {
      if (this.cloning) return; this.cloning = true; this.state = 'Cloning'; this.m.noSource = false; this.term.reset(); this.snap();
      this.out(`\x1b[36mProject folder not found on this computer. Getting ${srcRepo.remote} …\x1b[0m\r\n`);
      const el = acc.missing[0];
      this.core.ensureSource(this, srcRepo).then((dir) => { this.cloning = false; if (dir) { const dev = this.core.handoff.device.id; el.config = { ...(el.config || {}), path: dir, paths: { ...((el.config && el.config.paths) || {}), [dev]: dir } }; this.core.save(); this.start(); } else this.noSource(srcRepo); });
      return;
    }
    fs.mkdirSync(this.workspace, { recursive: true });
    const cwd = acc.cwd; this.m.cwd = cwd; this.accessSig = acc.sig; this.accessWait = false;
    const policy = this.core.policyFile(this, acc);
    // which agent CLI this worker runs (Claude Code, Codex, Gemini CLI...); see agents.js
    const agentId = AGENTS[this.m.agent] ? this.m.agent : 'claude', A = AGENTS[agentId]; this.m.agent = agentId;
    const resumed = !opts.fresh && (A.hasSession ? !!A.hasSession(this.m, this.core) : !!this.m.agentStarted); this.resumed = resumed;
    if (!resumed) { this.m.agentSessionId = ''; this.m.agentStartedAt = Date.now(); } // a new conversation
    else if (A.findSession && !this.m.agentSessionId) { // agents without a session id up front: find the conversation this worker started
      try { const claimed = new Set(this.core.workers.filter((w) => w !== this).map((w) => w.m.agentSessionId).filter(Boolean)); this.m.agentSessionId = A.findSession(this.m, claimed, { home: ROOT }) || ''; } catch {}
    }
    let args = A.args(this.m, { resumed, busDir: this.busDir, cwd, safe: !!(opts.safe || this.m.safeArgs), auto: !!this.m.autoMode && !!A.autoMode, autoTrust: !!s.autoTrustFolders, home: ROOT,
      rw: acc.rw.filter((p) => normP(p) !== normP(cwd)), ro: acc.ro, policy });
    this.launchedEffort = (/(?:--effort[ =]|--thinking |--reasoning-effort |model_reasoning_effort=)([a-z]+)/.exec(args) || [])[1] || '';
    const extra = agentId === 'claude' ? s.extraClaudeArgs : s[agentId + 'ExtraArgs']; if (extra && extra.trim()) args += ' ' + extra.trim();
    const command = this.core.commandPath(agentId);
    const env = { ...process.env }; for (const k of Object.keys(env)) if (/^CLAUDECODE|^CLAUDE_CODE_/.test(k)) delete env[k];
    if (A.launchEnv) Object.assign(env, A.launchEnv);
    const au = authEnv(agentId, this.m, this.core.keys, ROOT, command); au.unset.forEach((k) => delete env[k]); Object.assign(env, au.env); // subscription vs API key
    const win = process.platform === 'win32', cmd = au.pre + (win ? '& ' : '') + q(command) + ' ' + args;
    this.term.reset(); this.term.resize(this.m.cols, this.m.rows); this.prog = null; this.snap(); // fresh screen: an open terminal view starts over too
    try {
      this.pty = pty.spawn(s.shell, win ? ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', cmd] : ['-lc', cmd],
        { name: 'xterm-256color', cols: this.m.cols, rows: this.m.rows, cwd, env });
      const me = this.pty;
      me.onData((d) => { this.term.write(d); this.lastOutput = Date.now(); this.feed(d); });
      me.onExit(() => { if (this.pty === me) { this.pty = null; this.state = 'Exited'; this.maybeRetry(); } });
      this.state = 'Starting'; this.startedAt = Date.now(); this.introSent = false; this.m.agentStarted = true;
      if (this.m.ultracode && agentId === 'claude') this.queue.unshift({ kind: 'ultracode', text: '/ultracode on' });
    } catch (e) { this.state = 'Exited'; this.out(`\x1b[31mFailed to start: ${e.message}\x1b[0m\r\n`); }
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
  // shown instead of the agent while another computer runs this worker's canvas
  park(text) {
    // a message still waiting here would be typed in much later, if this computer took the canvas over: drop it and say so
    const unsent = this.queue.filter((q) => q.kind === 'user').length;
    if (unsent) { this.queue = this.queue.filter((q) => q.kind !== 'user'); this.core.toast(`${this.m.name}: ${unsent} message${unsent === 1 ? ' was' : 's were'} not sent, because it no longer runs on this computer.`); }
    this.stop(); this.cloning = false; const was = this.state; this.state = 'Remote';
    if (was !== 'Remote' || this.parkText !== text) { this.parkText = text; this.term.reset(); this.out(String(text).split('\n').map((l) => `\x1b[36m${l}\x1b[0m\r\n`).join('')); this.snap(); }
    this.core.lastJson = '';
  }
  noSource(repo) {
    repo = repo || this.m.repo || {}; this.m.noSource = true; this.state = 'NoSource';
    this.out(`\r\n\x1b[33m⚠ No source code available right now.\x1b[0m\r\nThis worker's project (${repo.remote}${repo.branch ? ', branch ' + repo.branch : ''}) isn't on this computer and couldn't be downloaded.\r\n` +
      `Sign in to GitHub on this computer (or clone the repo yourself), then press Restart on this worker.\r\n`);
    this.core.hub.ev(this, 'needs', 'No source code available on this computer'); this.core.lastJson = '';
  }
  stop() { const p = this.pty; this.pty = null; try { p?.kill(); } catch {} }
  input(d) { this.lastUser = Date.now(); this.pty?.write(d); }
  sendPrompt(text) {
    const p = this.pty; if (!p) return; text = cleanPaste(text); if (!text) return;
    this.lastSent = text; // helps find this worker's conversation (agychat.js)
    // big pastes go in pieces (one huge write to ConPTY can drop input), never splitting a surrogate pair; Enter only after the last piece
    const body = '\x1b[200~' + text.replace(/\n/g, '\r') + '\x1b[201~', parts = [];
    for (let i = 0; i < body.length;) { let j = Math.min(body.length, i + 2048); if (j < body.length && /[\ud800-\udbff]/.test(body[j - 1])) j--; parts.push(body.slice(i, j)); i = j; }
    let k = 0; const next = () => {
      if (this.pty !== p) return;
      if (k < parts.length) { p.write(parts[k++]); if (k < parts.length) return void setTimeout(next, 10); }
      setTimeout(() => { if (this.pty === p) p.write('\r'); }, Math.min(2500, 150 + text.length / 8));
    };
    next();
  }
  // a pasted image / document: saved in this worker's bus folder (every agent is given access to it), referenced in the next message
  attach(name, b64) {
    const buf = Buffer.from(String(b64 || ''), 'base64'); if (!buf.length) throw new Error('empty file'); if (buf.length > ATTACH_MAX) throw new Error('file is over 30 MB');
    const dir = path.join(this.busDir, 'attachments'); fs.mkdirSync(dir, { recursive: true });
    const safe = path.basename(String(name || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-80) || 'file';
    const f = path.join(dir, new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '-' + safe); fs.writeFileSync(f, buf); return f;
  }
  updateState() {
    if (!this.pty) return; const now = Date.now(), t = this.screenText(), last = (t.trimEnd().split('\n').pop() || '').trim(), quiet = now - this.lastOutput > 700;
    const A = AGENTS[this.m.agent] || AGENTS.claude, lines = t.split('\n'), tail = lines.slice(-14).join('\n'); // prompts/footers live at the bottom of the screen
    // Where things are matters, not just whether they're on screen: menu / question text ABOVE the agent's ready prompt is
    // history (an answered menu, or a reply that says "Do you want to proceed?"), not an open question. Treating it as one
    // kept workers in "needs you" forever, so queued messages were never sent.
    const lastAt = (re, from) => { for (let i = lines.length - 1; i >= from; i--) if (re.test(lines[i])) return i; return -1; };
    const idleAt = lastAt(A.idle, Math.max(0, lines.length - 14)), needsAt = lastAt(A.needs, (this.m.agent || 'claude') === 'claude' ? 0 : Math.max(0, lines.length - 14));
    const needsOpen = needsAt >= 0 && !(idleAt > needsAt);
    // A "busy" hint only counts while the screen keeps changing (agents tick a timer / spinner while they work); one left
    // behind on a quiet screen is stale.
    const busyLive = A.busy.test(tail) && now - this.lastOutput < 6000;
    // the agent quit and its shell prompt shows; a long folder path (or a narrow terminal view) wraps the prompt over lines
    if (SHELL.test(last) || SHELL.test(this.lastLine())) { this.state = 'Shell'; if (this.maybeRetry()) return; }
    else if (quiet && trustPrompt(t)) { this.state = 'NeedsInput'; this.autoTrust(t, now); }
    else if (this.prog && this.prog.at >= this.startedAt) { // the agent reports its own state: trust it over screen text
      const ps = this.prog.state;
      if (ps === 'working') this.state = 'Busy';
      else if (ps === 'blocked') this.state = 'NeedsInput';
      else if (quiet && now - this.startedAt > 2000) this.state = 'Idle'; // idle / done / error
    }
    else if (A.needsFirst && needsOpen && A.needs.test(tail)) { this.state = 'NeedsInput'; } // e.g. Copilot shows "Esc to cancel" in both
    else if (busyLive) this.state = 'Busy';
    else if (needsOpen) { this.state = 'NeedsInput'; if (quiet) this.autoTrust(t, now); }
    else if (A.idle.test(tail)) { if (quiet && now - this.startedAt > 2000) this.state = 'Idle'; }
    else if (this.m.agent && this.m.agent !== 'claude' && now - this.startedAt > 4000) { this.state = quiet && now - this.lastOutput > 2500 ? 'Idle' : 'Busy'; } // unknown screen: go by activity
    else if (this.state === 'Idle' && !quiet) this.state = 'Busy';
    // (Re)send the setup message whenever this conversation hasn't seen its current version: at start, and as soon as the
    // user connects/disconnects workers or folders while it is idle (so connecting a node introduces the workers right then).
    if (this.state === 'Idle' && this.core.settings.sendIntroPrompt && (!this.introSent || now - (this.introCheck || 0) > 1000)) {
      const first = !this.introSent; this.introSent = true; this.introCheck = now;
      const text = this.core.intro(this), sig = crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
      const peers = this.core.hub.peersOf(this).map((p) => p.m.name), was = this.m.introPeers || [];
      if (first && this.resumed && !this.m.introSig) { this.m.introSig = sig; this.m.introPeers = peers; this.m.introEver = true; this.core.save(); } // existing conversation: already introduced
      else if (this.m.introSig !== sig) {
        // what the little task line in its chat says: new connections are introductions, removed ones a goodbye
        const added = peers.filter((p) => !was.includes(p)), gone = was.filter((p) => !peers.includes(p));
        const label = !this.m.introEver || added.length ? 'Introducing workers…' : gone.length ? 'Bye bye, ' + gone.join(', ') : 'Updating its setup…';
        // the tag stays in the chat history as a record of the moment: "Introduced workers: Worker 2", "Bye bye, Worker 3"...
        const done = !this.m.introEver ? (added.length ? 'Introduced to ' + added.join(', ') : 'Joined the canvas') : added.length ? 'Introduced workers: ' + added.join(', ') : gone.length ? 'Bye bye, ' + gone.join(', ') : 'Updated its setup';
        this.m.introSig = sig; this.m.introPeers = peers; this.introLabel = label;
        this.queue.unshift({ kind: 'intro', text: '[Asterris \u00b7 ' + done + '] ' + (this.m.introEver ? 'Your canvas setup changed. Updated instructions:\n' : '') + text }); this.m.introEver = true; this.core.save();
      }
    }
    // Asterris's own housekeeping messages run at low effort (session only, see lowEffort); real work and the user's messages never do
    this.effortTick(now);
    if (this.state === 'Idle' && this.queue.length && now - (this.lastUser || 0) > 1500 && !(this.voiceUntil > now) && !this.effortBusy && !(this.sysLow && !this.isSystem(this.queue[0]))) {
      const head = this.queue[0]; // lowering is tried once per message: whatever comes of it, the message is then sent
      if (!head.lowTried && this.wantLow(head)) { head.lowTried = true; this.lowEffort('low'); return; }
      const q = this.queue.shift(); this.sendPrompt(q.text); this.core.hub.onSent(this, q); if (q.clock) this.core.clock.sent(this, q); this.state = 'Busy';
      if ((q.kind === 'intro' || q.intro) && this.core.settings.autoIntro !== false) { this.introducing = now; if (q.kind === 'intro') this.introUntil = now + 120000; } // introductions run by themselves (UI shows an overlay)
    }
    this.introTick(now, t);
  }
  // ---- low effort for Asterris's own messages (Claude Code only) ----
  // Setup / introduction messages, hellos between workers just introduced and Asterris notices are bookkeeping: answering them at
  // a high effort wastes time and money. Claude Code can change effort for this session only through the /effort slider
  // ("s to use this session only"); typing "/effort low" instead would overwrite the user's saved default for every Claude session.
  isSystem(q) { return !!q && (q.kind === 'intro' || q.kind === 'note' || (q.kind === 'msg' && q.intro)); }
  wantLow(q) {
    return this.core.settings.lowEffortMessages === true && (this.m.agent || 'claude') === 'claude' && this.isSystem(q) && !this.sysLow
      && this.m.effort !== 'low' && Date.now() - (this.lowFailed || 0) > 120000;
  }
  // back to the level it was on once the housekeeping turn is over (and the user isn't typing)
  effortTick(now) {
    if (!this.sysLow || this.effortBusy || now < (this.effortWait || 0) || this.state !== 'Idle' || this.isSystem(this.queue[0])) return;
    if (now - (this.lastUser || 0) < 3000 || now - this.lastOutput < 1500) return;
    this.lowEffort(this.sysLow.orig);
  }
  // 'low' remembers the current level and lowers it; any other level restores it
  async lowEffort(to) {
    const p = this.pty; if (!p || this.effortBusy) return; this.effortBusy = true;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), open = () => /to use this session only/.test(this.screenText());
    const LV = ['low', 'medium', 'high', 'xhigh', 'max'];
    // where the slider is now: the label the marker sits over
    const read = () => {
      const ls = this.screenText().split('\n'), mi = ls.findIndex((l) => l.includes('\u25b2')), li = ls.findIndex((l) => /\blow\b/.test(l) && /\bmedium\b/.test(l));
      if (mi < 0 || li < 0) return null;
      const col = ls[mi].indexOf('\u25b2'), labels = []; let m; const re = /\b(low|medium|high|xhigh|max)\b/g;
      while ((m = re.exec(ls[li]))) labels.push({ name: m[1], c: m.index + m[1].length / 2 });
      if (!labels.length) return null;
      const cur = labels.reduce((b, x) => (Math.abs(x.c - col) < Math.abs(b.c - col) ? x : b));
      return { labels: labels.map((x) => x.name), cur: cur.name };
    };
    let ok = false;
    try {
      p.write('/effort'); await wait(500); p.write('\r');
      for (let i = 0; i < 25 && !open(); i++) await wait(200);
      if (this.pty === p && open()) {
        const st = read(), want = to === 'low' ? 'low' : to;
        if (st && st.labels.includes(want)) {
          const d = st.labels.indexOf(want) - st.labels.indexOf(st.cur);
          for (let i = 0; i < Math.abs(d); i++) { p.write(d < 0 ? '\x1b[D' : '\x1b[C'); await wait(90); }
          p.write('s');
          for (let i = 0; i < 20 && open(); i++) await wait(150);
          ok = !open();
          if (ok) { if (to === 'low') { if (st.cur !== 'low') this.sysLow = { orig: st.cur }; else this.lowFailed = Date.now(); /* already low: nothing to lower or put back */ } else this.sysLow = null; this.core.addLog(`${this.m.name}: effort ${st.cur} \u2192 ${want} (session only)`); }
        }
        if (!ok && open()) p.write('\x1b'); // not sure of the slider: leave it as it was
      } else if (this.pty === p) p.write('\x1b');
    } catch { /* fall through to "failed" */ }
    if (ok) this.restoreTries = 0;
    else if (to === 'low') this.lowFailed = Date.now(); // couldn't lower it (older Claude Code?): send as before, don't try again for a while
    else if (++this.restoreTries >= 3) { this.sysLow = null; this.restoreTries = 0; this.core.toast(`${this.m.name} stayed on low effort and couldn't be put back. Restart it, or set its effort from its menu.`); }
    this.effortBusy = false; this.lastOutput = Date.now(); this.effortWait = ok ? 0 : Date.now() + 8000; // after a failed try, wait before the next
  }
  // While a worker handles its setup message (or a hello from a worker introduced at the same time) it runs on its own:
  // the UI hides the choice menu, and any permission request in that turn is declined (Esc), never approved.
  introTick(now, t) {
    if (!this.introducing) return;
    const pending = this.queue.some((x) => x.kind === 'intro' || x.intro);
    if ((this.state === 'Idle' && !pending && now - this.introducing > 3000) || now - this.introducing > 180000 || !this.pty) { this.introducing = 0; this.core.lastJson = ''; return; }
    if (this.state === 'NeedsInput' && now - this.lastOutput > 700 && !trustPrompt(t) && now - (this.introEsc || 0) > 3000) {
      this.introEsc = now; this.pty.write('\x1b'); this.core.hub.ev(this, 'task', 'Declined a permission request during introductions');
    }
  }
  // Answer "do you trust this folder?" prompts (Claude Code, Codex, Gemini CLI, Qwen Code, Cursor, Copilot... ask on first run in a folder).
  // Only picks an option that trusts exactly this folder: never parent folders, sandbox/admin setup or anything else.
  autoTrust(t, now) {
    if (!this.core.settings.autoTrustFolders || now - this.lastTrust < 4000) return;
    const tp = trustPrompt(t); if (!tp) return;
    this.lastTrust = now; const downs = tp.cur < tp.yes ? tp.yes - tp.cur : 0, p = this.pty;
    (async () => { for (let i = 0; i < downs; i++) { p.write('\x1b[B'); await new Promise((r) => setTimeout(r, 200)); } setTimeout(() => p.write('\r'), 200); })();
  }
  // Classic terminal view: the raw pty stream goes to the window (batched), after a snapshot of the current screen + scrollback.
  out(d) { this.term.write(d); this.feed(d); }
  feed(d) { if (!this.m.termView) return; this.tap += d; if (!this.tapTimer && !this.snapping) this.tapTimer = setTimeout(() => this.flush(), 16); }
  flush() { this.tapTimer = 0; if (this.snapping || !this.tap) return; const d = this.tap; this.tap = ''; this.core.emit({ type: 'term', id: this.m.id, d }); }
  snap() { // everything already fed is in the snapshot; output arriving meanwhile is held and sent right after it
    if (!this.m.termView) return; this.snapping++; this.tap = ''; clearTimeout(this.tapTimer); this.tapTimer = 0;
    this.term.write('', () => { if (--this.snapping) return; let d = ''; try { d = this.ser.serialize({ scrollback: 5000 }); } catch {}
      this.core.emit({ type: 'termSnap', id: this.m.id, d, cols: this.m.cols, rows: this.m.rows }); this.flush(); });
  }
  resize(c, r) { c = Math.min(400, Math.max(40, c)); r = Math.min(200, Math.max(10, r)); if (c === this.m.cols && r === this.m.rows) return; this.m.cols = c; this.m.rows = r; this.term.resize(c, r); try { this.pty?.resize(c, r); } catch {} }
}

class Core {
  constructor() {
    this.settings = { ...DEF_SETTINGS }; this.workers = []; this.links = []; this.elements = []; const first = uid().slice(0, 8); this.boards = [{ id: first, name: 'Canvas 1', x: 0, y: 0, z: 1 }];
    this.analytics = new Analytics(this, ROOT); this.keys = new Keys(ROOT); this.cards = new Cards(this, ROOT); this.telemetry = new Telemetry(this, ROOT); this.instruct = new Instruct(this, ROOT); this.clock = new Clock(this); this.notify = new Notify(this, (title, body, id, from) => this.emit({ type: 'ping', title, body, id, ...from })); this.cloudNotify = new CloudNotify(this, ROOT); this.importer = new Importer(this, ROOT); this.hub = new Hub(this); this.history = new History(this); this.shells = new Shells(this); this.explorer = new Explorer(this); this.renderWatch = new RenderWatch(this); this.code = new Code(this); this.assistant = new Assistant(this, ROOT); this.canvases = new Canvases(this); this.activeBoard = first; this.selected = ''; this.detail = 0; this.log = []; this.listeners = new Set(); this.lastJson = ''; this.chatTurns = new Map();
    this.load(); this.handoff = new Handoff(this, ROOT); this.remote = new Remote(this, ROOT); this.canvasSync = new CanvasSync(this, ROOT); this.rescanAgents();
    // Start workers once PATH matches the user's terminal (apps opened from the macOS Dock don't get it); never wait more than a few seconds.
    const go = () => {
      if (this.booted) return; this.booted = true;
      if (!this.workers.length && this.settings.autoStartWorker && this.settings.agentsSetupDone) this.addWorker(60, 60); // first run: the setup wizard starts it
      this.workers.forEach((w) => { if (!w.pty && w.state === 'Queued') w.start(); });
    };
    // ...and, when the last session had a signed-in account, once it is known which canvases this computer runs (see handoff.js)
    Promise.race([D.refreshPath(), new Promise((r) => setTimeout(r, 6000))]).catch(() => {}).then(() => this.handoff.ready()).then(go);
    this.timer = setInterval(() => this.tick(), 400);
  }
  emit(m) { this.listeners.forEach((cb) => cb(m)); }
  onState(cb) {
    this.offState(cb); const wrapped = (m) => { if (m.type !== undefined && this.remote.intercept(m)) return; cb(m); }; // some answers belong to another computer
    (this.wrapped = this.wrapped || new Map()).set(cb, wrapped); this.listeners.add(wrapped); this.lastJson = '';
  }
  offState(cb) { const w = this.wrapped && this.wrapped.get(cb); if (w) { this.listeners.delete(w); this.wrapped.delete(cb); } }
  addLog(s) { this.log.push(new Date().toLocaleTimeString() + '  ' + s); if (this.log.length > 200) this.log.shift(); }
  // state.json, or the copy from the last good start when it is damaged (the damaged one is kept as .corrupt)
  readState() {
    const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
    try { const d = read(STATE); try { fs.copyFileSync(STATE, STATE + '.bak'); } catch {} return d; }
    catch (e) {
      if (e.code !== 'ENOENT') { try { fs.copyFileSync(STATE, STATE + '.corrupt'); } catch {} this.addLog('state.json could not be read: using the backup'); }
      else return null; // a first start, or a deliberate reset
      return read(STATE + '.bak');
    }
  }
  load() {
    try {
      const d = this.readState(); if (!d) throw new Error('no saved state');
      Object.assign(this.settings, d.settings || {}); this.boards = d.boards?.length ? d.boards : this.boards; this.activeBoard = d.activeBoard || this.boards[0].id;
      // full screen used to start at the colour-block zoom. A level you chose there stays your full-screen level; the old default (42) doesn't
      const was = d.settings || {}; if (was.fullScreenZoomPct === undefined && +was.colourBlockZoomPct > 0 && +was.colourBlockZoomPct !== 42) this.settings.fullScreenZoomPct = +was.colourBlockZoomPct;
      // installs saved with low effort on (the old default) get it turned off, once: it types /effort into the terminal
      if (!(d.settings || {}).lowEffortOffApplied) this.settings.lowEffortMessages = false;
      this.links = (d.links || []).map((l) => ({ ...l, kind: 'colleague' })); this.elements = d.elements || []; // every link is between colleagues (older canvases had master/subordinate links)
      if (this.settings.restoreLastCanvas) this.workers = (d.workers || []).map((m) => new Worker(m, this));
    } catch {}
    this.migrateAccess();
  }
  save() { try { writeWhole(STATE, JSON.stringify({ settings: this.settings, boards: this.boards, activeBoard: this.activeBoard, links: this.links, elements: this.elements, workers: this.workers.map((w) => w.m) }, null, 1)); } catch {} }
  find(id) { return this.workers.find((w) => w.m.id === id); }
  // ---- folder access ----
  // The folders a worker may use: folder nodes connected to it (or to a group it is in), each read & write ("rw") or read only ("r").
  access(w) {
    const rw = [], ro = [], folders = [], missing = [], blocked = [];
    for (const el of this.elements) {
      if (el.kind !== 'folder' || !el.config || !el.config.path) continue;
      const modes = el.config.modes || {}; let mode = null;
      for (const t of el.config.targets || []) {
        const hit = t === w.m.id || (() => { const g = this.elements.find((e) => e.id === t && e.kind === 'group'); return !!g && this.hub.members(g).includes(w); })();
        if (hit) mode = mode === 'rw' || modes[t] !== 'r' ? 'rw' : 'r';
      }
      if (!mode) continue;
      const p = path.resolve(el.config.path);
      if (unsafeFolder(p)) { blocked.push(p); continue; }
      if (!fs.existsSync(p)) { if (mode === 'rw') missing.push(el); continue; }
      (mode === 'rw' ? rw : ro).push(p); folders.push({ id: el.id, title: el.title || path.basename(p), path: p, mode });
    }
    const roOnly = ro.filter((p) => !rw.some((x) => normP(x) === normP(p)));
    const keep = rw.find((p) => normP(p) === normP(w.m.startFolder || '')), cwd = keep || rw[0] || w.workspace; // keep its start folder while it is still granted
    w.m.startFolder = keep || rw[0] || '';
    return { cwd, rw, ro: roOnly, folders, missing: rw.length ? [] : missing, blocked, sig: JSON.stringify([normP(cwd), rw.map(normP).sort(), roOnly.map(normP).sort()]) };
  }
  // Claude Code: deny edits inside read-only folders (rules use //c/... paths). Kept outside every folder a worker can reach.
  policyFile(w, acc) {
    if ((w.m.agent || 'claude') !== 'claude') return '';
    const f = path.join(POLICY, w.m.id + '.json');
    const perms = { deny: acc.ro.map((p) => 'Edit(' + rulePath(p) + '/**)') };
    try { fs.mkdirSync(POLICY, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ permissions: perms }, null, 1)); return f; } catch { return ''; }
  }
  // connect a worker to a folder node for this path (reusing one already on its canvas)
  grantFolder(w, p, mode) {
    if (!p) return null; p = path.resolve(p);
    if (unsafeFolder(p)) { this.toast(`Can't give access to ${p}: it contains Asterris' own data. Pick a project folder inside it.`); return null; }
    const b = w.m.boardId || 'main';
    let el = this.elements.find((e) => e.kind === 'folder' && (e.boardId || 'main') === b && e.config && e.config.path && normP(e.config.path) === normP(p));
    if (!el) {
      const n = this.elements.filter((e) => e.kind === 'folder' && (e.boardId || 'main') === b && Math.abs(e.x - (w.m.x - 400)) < 50).length;
      el = { id: uid().replace(/-/g, ''), kind: 'folder', boardId: b, title: path.basename(p) || p, x: w.m.x - 400, y: w.m.y + n * 200, w: 340, h: 180, workerId: null, config: { path: p, targets: [], modes: {} }, data: null };
      this.elements.push(el);
    }
    el.config.targets = el.config.targets || []; el.config.modes = el.config.modes || {};
    if (!el.config.targets.includes(w.m.id)) el.config.targets.push(w.m.id);
    el.config.modes[w.m.id] = mode === 'r' ? 'r' : 'rw';
    return el;
  }
  // canvases from before folder nodes: each worker's folder becomes a folder node connected to it (never the home folder or a drive root)
  migrateAccess() {
    let n = 0;
    for (const w of this.workers) {
      if (w.m.access) continue; w.m.access = 1; const p = w.m.cwd;
      if (p && !inside(p, WS) && !unsafeFolder(p) && (fs.existsSync(p) || (w.m.repo && w.m.repo.remote))) { this.grantFolder(w, p, 'rw'); n++; }
    }
    if (n) this.addLog(`Gave ${n} worker(s) folder nodes for the folders they were using`);
  }
  // connected folders changed: restart the worker (same conversation) so its agent gets exactly the new folders
  checkAccess() {
    for (const w of this.workers) {
      if (!w.pty || w.cloning || w.accessSig == null) continue;
      if (this.access(w).sig === w.accessSig) continue;
      if (w.state === 'Busy' || w.state === 'Starting') { if (!w.accessWait) { w.accessWait = true; this.hub.ev(w, 'task', 'Folder access changed: it restarts with the new folders when this turn ends'); } continue; }
      this.addLog(`${w.m.name}: folder access changed, restarting`); this.hub.ev(w, 'task', 'Folder access changed: restarted with the new folders'); w.start();
    }
  }
  // the look of one worker or card / group box (style.js). Returns what couldn't be understood.
  setStyle(id, patch, reset) {
    const w = this.find(id), el = !w && this.elements.find((e) => e.id === id); if (!w && !el) return [];
    const r = mergeStyle(w ? w.m.style : el.config && el.config.style, patch, reset);
    if (w) { if (r.style) w.m.style = r.style; else delete w.m.style; }
    else {
      const config = { ...(el.config || {}) };
      if (r.style) config.style = r.style; else delete config.style;
      if (reset || (patch && ('color' in patch || patch.reset))) delete config.color; // the older single card colour
      el.config = config;
    }
    this.lastJson = ''; return r.rejected;
  }
  toast(text) { this.listeners.forEach((cb) => cb({ type: 'toast', text })); }
  unsafeFolder(p) { return unsafeFolder(p); }
  addWorker(x, y, cwd, agent) {
    const n = this.workers.length + 1, m = { id: uid(), name: 'Worker ' + n, x, y, cols: this.settings.defaultCols, rows: this.settings.defaultRows, cwd: '', access: 1, sessionId: uid(),
      colorIndex: this.workers.length ? Math.max(...this.workers.map((w) => w.m.colorIndex)) + 1 : 0, agent: AGENTS[agent] ? agent : (AGENTS[this.settings.defaultAgent] ? this.settings.defaultAgent : 'claude'), boardId: this.activeBoard, w: 720, h: 540, model: '', effort: '', ultracode: false, mission: '', view: 'full' };
    m.effort = newEffort(m.agent); m.effortAuto = true; m.autoMode = newAutoMode(m.agent);
    m.colorIndex %= COLORS; const w = new Worker(m, this); this.workers.push(w);
    if (cwd) this.grantFolder(w, cwd, 'rw'); // a folder picked for the new worker becomes a folder node connected to it
    w.start(); this.addLog(`Created ${m.name}`); return w;
  }
  // Effort set by Asterris itself (the budget logic). Only on workers still at an effort Asterris gave them: a level the user
  // picked, and workers from before that was recorded, are left alone. -> { ok: accepted, applied: in effect now, reason }
  setEffort(w, level, opts) {
    const no = (reason) => ({ ok: false, applied: false, reason });
    if (!w || !this.workers.includes(w)) return no('no such worker');
    const A = AGENTS[w.m.agent] || AGENTS.claude;
    if (!A.effortValues.includes(level)) return no(A.effortValues.length ? `${A.label} has no "${level}" effort level` : `${A.label} has no effort setting`);
    if (w.m.effortChosen || !w.m.effortAuto) return no('the user chose this worker\u2019s effort');
    if (w.m.effort === level && w.pty && w.launchedEffort === level) return { ok: true, applied: true, reason: 'already set' };
    w.m.effort = level; this.save(); this.addLog(`${w.m.name}: effort ${level} (${(opts && opts.by) || 'Asterris'})`);
    // some launches can't carry a level: don't restart for nothing
    const id = w.m.agent || 'claude';
    if (w.m.safeArgs || ((id === 'amp' || id === 'junie') && !w.m.model) || ((id === 'amp' || id === 'vibe') && w.m.agentStarted)) return { ok: true, applied: false, reason: `saved, but ${A.label} can\u2019t be given an effort level for this session` };
    // restarting would cut off a running turn, so a working worker gets it the next time it starts
    if (!w.pty || w.state !== 'Idle' || w.queue.length) return { ok: true, applied: false, reason: 'applies when the worker next starts' };
    w.start(); return { ok: true, applied: true, reason: 'restarted with the new effort' };
  }
  reviveWorker(m) { // undo of close, or a worker from a cloud-saved canvas (new session on this machine)
    m = { cols: this.settings.defaultCols, rows: this.settings.defaultRows, sessionId: uid(), w: 720, h: 540, model: '', effort: '', ultracode: false, mission: '', view: 'full', agent: 'claude', colorIndex: 0, boardId: this.activeBoard, ...m };
    const w = new Worker(m, this); this.workers.push(w); this.migrateAccess(); // a worker from an older cloud save gets a folder node for its folder
    w.start(); this.addLog(`Restored ${m.name}`); return w; } // undo of close: the session resumes
  // ---- source code: remember each worker's git repo so a canvas opened on another computer can fetch it ----
  git(cwd, args) { return new Promise((res) => require('child_process').execFile('git', args, { cwd, timeout: 600000, windowsHide: true, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }, (e, out, err) => res(e ? { ok: false, err: String(err || e.message) } : { ok: true, out: String(out).trim() }))); }
  cleanRemote(u) { return String(u || '').trim().replace(/^(https?:\/\/)[^@/]+@/i, '$1'); } // never store tokens embedded in remote URLs
  refreshRepos() {
    if (Date.now() - (this.repoAt || 0) < 60000) return; this.repoAt = Date.now();
    for (const w of this.workers) {
      const cwd = w.m.cwd; if (!cwd || !fs.existsSync(cwd) || w.state === 'Remote') continue; // another computer's worker: it knows its repo
      (async () => {
        const top = await this.git(cwd, ['rev-parse', '--show-toplevel']); if (!top.ok) { if (w.m.repo) { delete w.m.repo; this.lastJson = ''; } return; }
        const [rem, br] = await Promise.all([this.git(cwd, ['remote', 'get-url', 'origin']), this.git(cwd, ['branch', '--show-current'])]);
        const root = path.normalize(top.out), rel = path.relative(root, path.normalize(cwd)).replace(/\\/g, '/');
        const repo = rem.ok ? { remote: this.cleanRemote(rem.out), branch: br.ok ? br.out : '', rel, name: path.basename(root) } : null;
        if (JSON.stringify(repo) !== JSON.stringify(w.m.repo || null)) { if (repo) w.m.repo = repo; else delete w.m.repo; this.lastJson = ''; this.save(); }
      })().catch(() => {});
    }
    this.refreshFolderRepos();
  }
  // Folder nodes remember their git repo (remote, branch, commit, uncommitted files) and their path on each computer, so a
  // canvas taken over on another computer can clone or find each folder (handoff.js). Only the computer running the canvas updates them.
  // a canvas that lives on another computer: this one never reads its own disk on that canvas's behalf
  elsewhere(b) { return !!this.handoff.hosts[this.handoff.board(b)] && !this.handoff.isMine(b); }
  refreshFolderRepos() {
    const dev = this.handoff.device.id;
    for (const el of this.elements) {
      if (el.kind !== 'folder' || !el.config || !el.config.path) continue;
      if (this.elsewhere(el.boardId)) continue;
      const p = el.config.path; if (!fs.existsSync(p)) continue;
      (async () => {
        const repo = await this.repoInfo(p), c = el.config; let ch = false;
        if (repo && JSON.stringify(repo) !== JSON.stringify(c.repo || null)) { c.repo = repo; ch = true; }
        else if (!repo && c.repo) { delete c.repo; ch = true; }
        if (!c.paths || c.paths[dev] !== p) { c.paths = { ...(c.paths || {}), [dev]: p }; ch = true; }
        if (ch) { this.lastJson = ''; this.save(); }
      })().catch(() => {});
    }
  }
  async repoInfo(dir) {
    const top = await this.git(dir, ['rev-parse', '--show-toplevel']); if (!top.ok) return null;
    const up = await this.git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']), name = up.ok && up.out.includes('/') ? up.out.split('/')[0] : 'origin';
    let rem = await this.git(dir, ['remote', 'get-url', name]); if (!rem.ok && name !== 'origin') rem = await this.git(dir, ['remote', 'get-url', 'origin']);
    const [br, head, st] = await Promise.all([this.git(dir, ['branch', '--show-current']), this.git(dir, ['rev-parse', 'HEAD']), this.git(dir, ['status', '--porcelain'])]);
    const root = path.normalize(top.out), dirty = st.ok && st.out ? st.out.split('\n').filter(Boolean).map((l) => l.slice(3).trim()) : [];
    return { remote: rem.ok ? this.cleanRemote(rem.out) : '', branch: br.ok ? br.out : '', rel: path.relative(root, path.normalize(dir)).replace(/\\/g, '/'), name: path.basename(root), head: head.ok ? head.out : '', dirty: dirty.slice(0, 30), dirtyN: dirty.length };
  }
  async ensureSource(w, repo) {
    const r = repo || w.m.repo, base = this.settings.projectsFolder || this.settings.defaultFolder || os.homedir(); if (!r || !r.remote) return null;
    const name = (r.name || r.remote.split('/').pop() || 'project').replace(/\.git$/, '').replace(/[^\w.-]/g, '_');
    const sub = (dir) => { const d = r.rel ? path.join(dir, r.rel) : dir; return fs.existsSync(d) ? d : dir; };
    let target = path.join(base, name);
    if (fs.existsSync(target)) { // already cloned here (same remote)? use it
      const rem = await this.git(target, ['remote', 'get-url', 'origin']);
      if (rem.ok && this.cleanRemote(rem.out).replace(/\.git$/, '') === r.remote.replace(/\.git$/, '')) { w.term.write('\x1b[32mFound an existing copy at ' + target + '\x1b[0m\r\n'); return sub(target); }
      target = path.join(base, name + '-asterris');
      if (fs.existsSync(target)) return null;
    }
    w.term.write('Cloning into ' + target + ' …\r\n'); try { fs.mkdirSync(base, { recursive: true }); } catch {}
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
    return `You are "${w.m.name}", a worker on an Asterris canvas.${peers.length ? ' Connected to: ' + peers.join(', ') + '.' : ''}\nTo show something on the canvas write JSON files into ${path.join(w.busDir, 'figures')}. First read index.json there (elements linked to you). <elementId>.json updates an element; new-<anything>.json creates one, e.g. {"kind":"figure","title":"Result","data":{...}}. A figure's data can be a chart {"chartType":"bar|line|pie|scatter","labels":[..],"series":[{"name":"n","values":[..]}]}, or {"svg":"<svg>"}, {"image":"url"}, or {"text":"...","caption":"..."}. Write files atomically, using your file-writing tool rather than shell commands (shell commands need the user's approval).` + this.accessText(w) + this.hub.introExtra(w) + this.canvases.introExtra(w) + this.instruct.textFor(w) + (this.notify.cardsOf(w).length ? '\n' + this.notify.howTo(w) + ' The user wants to hear about: ' + this.notify.cardsOf(w).map((e) => '"' + (e.config.want || '') + '"').join(', ') + '.' : '') + ` Reply briefly to confirm you understand.`;
  }
  accessText(w) { // what this worker may touch; part of the setup message, so it is re-sent whenever its folders change
    const a = this.access(w), list = a.folders.map((f) => `${f.path} (${f.mode === 'rw' ? 'read & write' : 'read only'})`);
    return `
Folder access is set by the user on the canvas. ${list.length ? 'You may use these folders: ' + list.join('; ') + '.' : 'No project folders are connected to you yet.'}` +
      ` Your own private workspace is ${w.workspace}. Do not read or change anything outside these folders (and the canvas folder above); if you need another folder, ask the user to connect it to you on the canvas instead of working around it.`;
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
  // A worker's whole conversation (Claude Code transcript), parsed incrementally: only the bytes added since last time are read,
  // and every turn is kept (numbered by `i`), so the chat can scroll back to the start. The state carries the latest CHAT_LIVE
  // turns; the UI asks for older ones ('chatOlder') as you scroll up.
  chatLog(w) {
    const agy = w.m.agent === 'agy';
    if (w.m.agent && w.m.agent !== 'claude' && !agy) return null; // Claude Code and agy keep a readable transcript; others show their terminal
    let e = this.chatTurns.get(w.m.id);
    if (!e || e.sid !== w.m.sessionId) { e = { sid: w.m.sessionId, turns: [], base: 0, off: 0, rest: null, path: '' }; this.chatTurns.set(w.m.id, e); }
    if (Date.now() - (e.checked || 0) < 500) return e;
    e.checked = Date.now();
    const p = agy ? agychat.locate(w, e.memo || (e.memo = {})) : this.sessionPath(w.m.sessionId); if (!p) return e;
    try {
      const st = fs.statSync(p);
      // a different / rewritten file: start over (agy may move to a new conversation: its turns keep counting up)
      if (p !== e.path || st.size < e.off) { e.base = agy && p !== e.path ? e.base + e.turns.length : 0; e.turns = []; e.off = 0; e.rest = null; e.path = p; }
      if (st.size === e.off) return e;
      let skip = false;
      if (!e.off && st.size > CHAT_READ_MAX) { e.off = st.size - CHAT_READ_MAX; skip = true; } // a huge transcript: read its last 48 MB
      const fd = fs.openSync(p, 'r');
      try {
        while (e.off < st.size) {
          const len = Math.min(8 << 20, st.size - e.off), chunk = Buffer.alloc(len); fs.readSync(fd, chunk, 0, len, e.off); e.off += len;
          let buf = e.rest ? Buffer.concat([e.rest, chunk]) : chunk, start = 0;
          if (skip) { const nl = buf.indexOf(10); if (nl < 0) { e.rest = buf; continue; } start = nl + 1; skip = false; } // drop the partial first line
          const end = buf.lastIndexOf(10); if (end < start) { e.rest = buf.subarray(start); continue; }
          for (const ln of buf.subarray(start, end).toString('utf8').split('\n')) agy ? this.agyLine(e, ln) : this.chatLine(e, ln);
          e.rest = end + 1 < buf.length ? Buffer.from(buf.subarray(end + 1)) : null; // a line still being written
        }
      } finally { fs.closeSync(fd); }
      if (e.turns.length > CHAT_KEEP) { const k = e.turns.length - CHAT_KEEP; e.turns.splice(0, k); e.base += k; }
    } catch {}
    return e;
  }
  agyLine(e, ln) {
    for (const [role, t] of agychat.turns(ln)) e.turns.push({ i: e.base + e.turns.length, role, text: t.length > CHAT_TEXT_MAX ? t.slice(0, CHAT_TEXT_MAX) + '…' : t });
  }
  chatLine(e, ln) {
    if (ln[0] !== '{') return; let r; try { r = JSON.parse(ln); } catch { return; }
    if (r.isMeta || r.isSidechain || (r.type !== 'user' && r.type !== 'assistant')) return;
    const c = r.message?.content, push = (role, text) => e.turns.push({ i: e.base + e.turns.length, role, text });
    const add = (t) => { t = (t || '').trim(); if (r.type === 'user') t = t.replace(/<\/?pasted_content[^>]*>/g, '').trim(); if (!t || /^<(command-|system-reminder|local-command)|^Caveat:|^\[Request interrupted/.test(t)) return; push(r.type, t.length > CHAT_TEXT_MAX ? t.slice(0, CHAT_TEXT_MAX) + '…' : t); };
    if (typeof c === 'string') add(c);
    else if (Array.isArray(c)) for (const b of c) {
      if (b.type === 'text') add(b.text);
      else if (b.type === 'tool_use' && r.type === 'assistant') push('tool', (/^(Bash|PowerShell)$/.test(b.name) ? 'Ran ' + b.name + ': ' + String(b.input?.command || '').split('\n')[0] : (b.name + ' ' + path.basename(b.input?.file_path || '')).trim()).slice(0, 160));
    }
  }
  chat(w) { const e = this.chatLog(w); return e ? e.turns.slice(-CHAT_LIVE) : []; } // the latest turns (state, hub, assistant)
  clean(s, n) {
    const o = [];
    for (const raw of s.split('\n')) { const l = raw.trimEnd().replace(/^[│|╭╮╰╯]+|[│|╭╮╰╯]+$/g, '').trimEnd(); if (l && /^[─━═ ]+$/.test(l)) continue; if (!l.trim() && (!o.length || !o[o.length - 1])) { if (o.length) o.push(''); continue; } o.push(l); }
    while (o.length && !o[o.length - 1]) o.pop(); return o.slice(-n).join('\n');
  }
  // phases that run by themselves (start-up, auto-answered folder trust, introductions): the UI shows this status text instead of a choice menu
  prep(w, scr) {
    if (this.settings.autoIntro !== false && (w.introducing || w.queue.some((q) => q.kind === 'intro'))) return w.introLabel || 'Introducing workers…';
    // a start-up menu nothing answers automatically (sign-in method, theme picker...) is a real question: once the screen settles, show it
    if (w.state === 'Starting' && Date.now() - w.lastOutput > 1500 && !trustPrompt(scr) && this.dialog(scr, false)) return '';
    // still "starting" after 30s on a quiet screen: the agent is showing something we don't recognise (a sign-in, an update
    // notice...); stop saying "getting ready" so its own screen is what you see
    if (w.state === 'Starting' && Date.now() - w.startedAt > 30000 && Date.now() - w.lastOutput > 5000) return '';
    if (['Queued', 'Cloning', 'Starting'].includes(w.state)) return 'Getting worker ready…';
    if (this.settings.autoTrustFolders && w.state !== 'Shell' && trustPrompt(scr)) return 'Getting worker ready…';
    return '';
  }
  dialog(scr, shell) {
    if (shell || !scr.trim()) return null;
    const lines = scr.split('\n').map((l) => l.replace(/[│─╭╮╰╯┃━┌┐└┘|]/g, ' ').trimEnd()); while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const re = /^\s*([❯>›●▶→]\s*)?(\d{1,2})[.)]\s+(.+)$/;
    let fi = lines.map((l) => DIALOG_FOOT.test(l)).lastIndexOf(true);
    // an open menu's footer is at the bottom of the screen: one with more output below it was answered already
    if (fi >= 0 && lines.slice(fi + 1).filter((l) => l.trim()).length > 3) return null;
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
  // Pick option i in the worker's open menu: move the highlight one step at a time, checking the screen after each step, then
  // Enter. With `text`: the option is a free-text one ("Type something."), so type the text into it before Enter.
  pick(w, i, text) {
    const d0 = !w.choosing && this.dialog(w.screenText(), false); if (!d0 || !d0.options[i]) return false;
    const want = d0.options[i].label; w.choosing = true;
    const done = async () => { await sleep(80); if (text) { w.input(text); await sleep(250 + Math.min(1500, text.length * 3)); } w.input('\r'); };
    (async () => {
      try {
        let sent = 0, stuck = 0, prev = d0.selectedIndex;
        for (let step = 0; step < 40; step++) {
          const d = this.dialog(w.screenText(), false); if (!d) return; // the menu closed meanwhile
          let t = d.options.findIndex((o) => o.label === want); if (t < 0) t = Math.min(i, d.options.length - 1);
          if (t === d.selectedIndex) return await done();
          if (d.selectedIndex !== prev) stuck = 0;
          else if (step && ++stuck >= 2) { // the highlight can't be read from the screen: count the steps instead
            const left = Math.abs(i - d0.selectedIndex) - sent; for (let k = 0; k < left; k++) { w.input(i > d0.selectedIndex ? '\x1b[B' : '\x1b[A'); await sleep(120); }
            return await done();
          }
          prev = d.selectedIndex; w.input(t > d.selectedIndex ? '\x1b[B' : '\x1b[A'); sent++; await sleep(150);
        }
      } finally { w.choosing = false; }
    })();
    return true;
  }
  pollFigures() {
    for (const w of this.workers) {
      const dir = path.join(w.busDir, 'figures'); let files; try { files = fs.readdirSync(dir); } catch { continue; }
      const mine = this.elements.filter((e) => e.workerId === w.m.id);
      const index = path.join(dir, 'index.json'), text = JSON.stringify(mine.map((e) => ({ id: e.id, kind: e.kind, title: e.title, config: e.config, data: e.data })), null, 1);
      if (text !== w.indexText || !files.includes('index.json')) { try { writeWhole(index, text); w.indexText = text; } catch {} } // only when it changed: this runs on every tick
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
        if (this.canvases.cardFile(w, f, o)) { this.save(); continue; } // about a canvas nested on its own
        if (f.startsWith('new-')) {
          const kind = o.kind === 'chart' ? 'figure' : (o.kind || 'figure');
          if (!['figure', 'note', 'data', 'browser'].includes(kind)) { w.queue.push({ kind: 'note', text: `[Asterris] Workers can only create figure, note, data and browser cards; ${f} (kind "${kind}") was ignored.` }); this.hub.ev(w, 'msg-fail', `Card file ${f} ignored: workers can't create "${kind}" cards`); continue; }
          const ex = mine.find((e) => e.kind === kind), data = o.data ?? o;
          const url = kind === 'browser' ? (o.url || (o.data && o.data.url) || '') : '';
          if (ex) { if (kind === 'browser') { if (url) ex.config = { ...(ex.config || {}), url: this.hub.toUrl(url, w) }; } else ex.data = data; if (o.title) ex.title = o.title; }
          else this.elements.push({ id: uid(), kind, boardId: w.m.boardId, title: o.title || f.slice(4, -5), x: w.m.x + w.m.w + 40, y: w.m.y, w: kind === 'browser' ? 760 : 360, h: kind === 'browser' ? 520 : 300, workerId: w.m.id, config: url ? { url: this.hub.toUrl(url, w) } : {}, data: kind === 'browser' ? null : data });
        } else {
          let e = this.elements.find((x) => x.id === f.slice(0, -5) && x.workerId === w.m.id); // only cards connected to this worker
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
  // Linked copies (Ctrl+C / Ctrl+V of a figure): a card of its own (place, size, title, live/frozen, chart options) that keeps
  // showing the original's latest data. It has no connections of its own; deleting either one leaves the other.
  syncLinked() {
    let changed = false;
    for (const e of this.elements) {
      const src = e.config && e.config.linkOf; if (!src) continue;
      const o = this.elements.find((x) => x.id === src); if (!o) continue; // original deleted: the copy keeps the last data it had
      if (JSON.stringify(o.data) !== JSON.stringify(e.data)) { e.data = o.data == null ? null : JSON.parse(JSON.stringify(o.data)); changed = true; }
    }
    if (changed) this.save();
  }
  tick() {
    if (this.remote.ctx) return; // in the middle of another computer's action: send state once it is done
    // A short burst is fine, but never a stream: a loop between window and backend is held to 10 canvases a second.
    const now = Date.now(); this.budget = Math.min(8, (this.budgetAt ? this.budget : 8) + (now - (this.budgetAt || now)) / 100); this.budgetAt = now;
    if (this.budget < 1) { if (!this.later) this.later = setTimeout(() => { this.later = null; this.tick(); }, 100); return; }
    this.syncLinked();
    this.workers.forEach((w) => w.updateState()); this.checkAccess(); this.pollFigures(); this.canvases.poll(); this.telemetry.poll(); this.instruct.poll(); this.clock.tick(); this.notify.tick(); this.assistant.tick(); this.cloudNotify.tick(); this.hub.afterTick(); this.hub.pollOutbox(); this.hub.pollGit(); this.hub.pollEmbeds(); this.hub.pollWatches(); this.refreshRepos(); this.handoff.tick(); this.canvasSync.tick(); this.remote.tick();
    const sel = this.find(this.selected) || this.workers[0]; if (sel) this.selected = sel.m.id;
    const screen = sel ? sel.screenText() : '';
    const s = { detail: this.detail, summary: '', summarizing: false, selected: this.selected, boards: this.boards, activeBoard: this.activeBoard, theme: this.settings.theme, savedCalls: 0,
      workers: this.workers.map((w) => {
        const scr = w.screenText(), m = w.m, log = this.chatLog(w), chat = log ? log.turns.slice(-CHAT_LIVE) : [];
        // workers without a readable transcript show their screen as text: give that view a long history to scroll back through
        // agy gets the chat view once its conversation is found; its questions are only on its own screen, so that shows while one is open
        const noChat = !!(m.agent && m.agent !== 'claude' && !(m.agent === 'agy' && chat.length && w.state !== 'NeedsInput' && w.state !== 'Shell'));
        const raw = !chat.length || noChat;
        return { repo: m.repo || null, noSource: !!m.noSource, sessionId: m.sessionId, agentStarted: !!m.agentStarted, auth: m.auth || 'subscription', agent: w.m.agent || 'claude', noChat, chat, chatFrom: log ? log.base : 0, inbox: this.hub.inboxOf(w), shells: this.shells.of(w), dialog: this.dialog(scr, w.state === 'Shell'), id: m.id, model: m.model, effort: m.effort, ultracode: m.ultracode, autoMode: !!m.autoMode, view: m.view || 'full', termView: !!m.termView, name: m.name, cwd: m.cwd, state: w.state, introducing: !!w.introducing, prep: this.prep(w, scr), confine: (AGENTS[w.m.agent] || AGENTS.claude).confine || 'none', private: !m.startFolder, queue: w.queue.length,
          board: m.boardId, x: m.x, y: m.y, w: m.w, h: m.h, color: m.colorIndex, style: m.style || null, out: raw ? this.clean(w.screenText(800), 800) : this.clean(scr, 40),
          last: scr.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && ![...l].every((c) => '─━│|╭╮╰╯ '.includes(c))).pop() || '' };
      }),
      events: this.hub.events.slice(-300), groups: this.hub.groups(), agents: this.agentScan || null, agentInstalls: this.installs || {}, apiKeys: this.keys.state(), git: this.hub.gitState(), diffs: this.hub.diffs.state(), links: this.links, elements: this.elements, ...this.assistant.state(), ...this.telemetry.state(), ...this.instruct.state(), ...this.handoff.state(), history: this.history.state(), screen: this.detail === 0 ? screen : '', title: '', routines: [], proposals: [], log: this.log.slice(-200), settings: this.settings };
    this.remote.publish(s); this.remote.overlay(s); // send ours to whoever is watching; show other computers' workers live
    s.nest = this.canvases.state(s.elements); // nested canvas nodes: what this computer knows about the canvas each shows
    const j = JSON.stringify(s); if (j === this.lastJson) return; this.lastJson = j; this.budget -= 1; this.listeners.forEach((cb) => cb(s));
  }
  handle(r) {
    if (r.type === 'remoteIn') { this.remote.receive(r.msg); return; }
    if (r.type === 'remoteStatus') { this.remote.setConnected(r.connected); return; }
    if (r.type === 'remoteDirect') { this.remote.setDirect(r.ids); return; }
    if (this.remote.route(r)) { this.tick(); return; } // about a canvas that lives on another computer
    const W = () => this.find(r.id); this.lastJson = '';
    if (r.type === 'importLayout' && r.layout && Array.isArray(r.layout.workers)) { // load a cloud-saved canvas (undoable)
      this.history.before({ type: 'importLayout' }); this.history.restore(r.layout); this.addLog('Loaded canvas from cloud');
      this.listeners.forEach((cb) => cb({ type: 'toast', text: 'Loaded your canvas from the cloud' })); this.save(); this.tick(); return;
    }
    if (r.type === 'undo' || r.type === 'redo') { const msg = this.history[r.type](); this.listeners.forEach((cb) => cb({ type: 'toast', text: msg })); this.save(); this.tick(); return; }
    if (r.type === 'folderStatsReset') { this.telemetry.reset(r.id); this.lastJson = ''; this.tick(); return; }
    if (r.type === 'outsideReset') { this.telemetry.resetOutside(r.id); this.lastJson = ''; this.tick(); return; }
    if (this.handoff.handle(r)) return; // signed-in account, canvas hosts, handoff / takeover
    if (this.explorer.handle(r)) return; // folder-node file explorer (UI only)
    if (this.renderWatch.handle(r)) return; // a worker's card rendered blank: re-prompt that worker
    if (this.code.handle(r)) return; // code editor nodes: open / save / reload
    { const mr = this.importer.handle(r); if (mr) { if (mr === 'save') { this.save(); this.tick(); } return; } } // notes from another tool (UI only)
    if (this.clock.handle(r)) { if (r.op === 'start') this.analytics.used('clock_set'); this.tick(); return; } // a clock card's start / stop / time (UI only)
    { const ir = this.instruct.handle(r); if (ir) { if (ir === 'save') { this.save(); this.tick(); } return; } } // instruct card edits (UI only)
    { const cr = this.cards.handle(r); if (cr) { if (cr === 'save') { this.save(); this.tick(); } return; } } // file drops, figure freeze, open/reveal
    if (r.type === 'chatOlder') { // the chat was scrolled to the top: send the turns before `before` (UI only)
      const w = this.find(r.id), e = w && this.chatLog(w); if (!e) return;
      const before = +r.before || 0, n = Math.max(1, Math.min(300, +r.n || 150)), end = Math.max(0, Math.min(e.turns.length, before - e.base));
      this.emit({ type: 'chatOlder', id: r.id, sid: e.sid, from: e.base, turns: e.turns.slice(Math.max(0, end - n), end) }); return;
    }
    if (r.type === 'termAttach') { this.find(r.id)?.snap(); return; } // a terminal view (re)opened: send it the current screen
    if (r.type === 'termResize') { const w = this.find(r.id); if (w && w.m.termView) { w.resize(+r.cols || w.m.cols, +r.rows || w.m.rows); this.save(); } return; }
    this.history.before(r);
    { const hr = this.hub.handle(r); if (hr === 'noSave') return; if (hr) { this.save(); this.tick(); return; } }
    if (this.canvases.handle(r)) { this.save(); this.tick(); return; }
    switch (r.type) {
      case 'select': if (W()) this.selected = r.id; break;
      case 'newWorker': { if (r.agent && AGENTS[r.agent] && !r.keepDefault) this.settings.defaultAgent = r.agent; const w = this.addWorker(r.x ?? 0, r.y ?? 0, r.cwd || undefined, r.agent); this.selected = w.m.id; budget.apply(this, [w]); this.analytics.used('worker_added'); break; }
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
      case 'closeWorker': { const w = W(); if (w) { w.stop(); this.workers = this.workers.filter((x) => x !== w); this.links = this.links.filter((l) => l.from !== r.id && l.to !== r.id); } break; } // folder nodes keep the id so undo restores the access
      case 'rename': if (W() && String(r.name || '').trim()) W().m.name = r.name.trim(); break;
      case 'input': W()?.input(r.data); return; // a keystroke changes nothing to save; the terminal's own stream echoes it
      case 'voice': { // voice typing in the CLI itself (agents.js `voice`): it records and writes into its own prompt; hold queued messages back meanwhile, so none lands mid-sentence
        const w = W(), vc = w && AGENTS[w.m.agent] && AGENTS[w.m.agent].voice; if (!vc) break;
        w.voiceUntil = r.hold ? Date.now() + 5 * 60000 : 0;
        if (r.toggle) {
          const p0 = w.pty; let wait = 0;
          if (vc.setup && w.voiceSetupFor !== p0) { w.voiceSetupFor = p0; w.input(vc.setup); wait = 1200; } // e.g. Claude Code's /voice tap, once per run
          if (wait) setTimeout(() => { if (w.pty === p0) w.input(vc.toggle); }, wait); else w.input(vc.toggle);
        }
        if (r.send) { const p = w.pty; w.lastUser = Date.now() + 1200; setTimeout(() => { if (w.pty === p) w.input('\r'); }, r.toggle ? 1200 : 0); } // let it finish writing
        break;
      }
      case 'send': {
        const w = W(), files = (Array.isArray(r.files) ? r.files : []).filter((f) => typeof f === 'string' && f.startsWith(BUS + path.sep) && fs.existsSync(f));
        let t = cleanPaste(r.text); if (!w || (!t && !files.length)) break;
        // The worker is waiting on a question with a free-text answer (Claude's "Type something.", "Other"...): the message is that
        // answer, typed into the question right away. Queued instead, it would wait for an idle that never comes while the question is open.
        const d = !files.length && w.pty && this.dialog(w.screenText(), false), ti = d ? d.options.findIndex((o) => /^(Type something|Other\b|Something else)/i.test(o.label)) : -1;
        if (ti >= 0) { this.pick(w, ti, t.replace(/\s*\n\s*/g, ' ')); this.hub.ev(w, 'task', 'Answered its question: ' + t.slice(0, 120)); break; }
        if (files.length) t = (t || 'Have a look at the attached file' + (files.length > 1 ? 's.' : '.')) + '\n\n[Asterris] Attached files (open them with your file-reading tools; images can be viewed directly):\n' + files.map((f) => '- ' + f).join('\n');
        w.queue.push({ kind: 'user', text: this.hub.withMentions(w, t), display: t }); break;
      }
      case 'attach': { // a file pasted into a worker's message box
        const w = W(); if (!w) return;
        try { const f = w.attach(r.name, r.data); this.emit({ type: 'attached', id: r.id, ref: r.ref, path: f, name: path.basename(f) }); }
        catch (e) { this.emit({ type: 'attached', id: r.id, ref: r.ref, error: String(e.message || e) }); }
        return;
      }
      case 'restart': if (W()) { W().m.safeArgs = false; W().start(); } break; // a manual restart tries the full options again
      case 'setColor': if (W()) { W().m.colorIndex = +r.color || 0; this.setStyle(r.id, { color: null }); } break; // a picked palette colour replaces a custom one
      case 'setStyle': this.setStyle(r.id, r.style, r.reset); break;
      case 'moveWorker': { const w = W(); if (w) { w.m.x = r.x; w.m.y = r.y; if (typeof r.w === 'number') w.m.w = r.w; if (typeof r.h === 'number') w.m.h = r.h; } break; }
      case 'setAgent': {
        const w = W();
        if (w) {
          // switching to a different agent CLI starts a fresh conversation in that tool
          if (r.agent && AGENTS[r.agent] && r.agent !== (w.m.agent || 'claude')) { w.m.agent = r.agent; w.m.agentStarted = false; w.m.sessionId = uid(); w.m.model = ''; if (!(w.m.effortChosen && (w.m.effort === '' || AGENTS[r.agent].effortValues.includes(w.m.effort)))) { w.m.effort = newEffort(r.agent); w.m.effortAuto = true; w.m.effortChosen = false; } w.m.autoMode = newAutoMode(r.agent) && w.m.autoPick !== false; w.m.introSig = ''; w.m.introEver = false; this.chatTurns.delete(w.m.id); this.settings.defaultAgent = r.agent; w.start(); break; }
          if (r.auth && r.auth !== (w.m.auth || 'subscription')) { w.m.auth = r.auth; w.start(); break; }
          if (typeof r.autoMode === 'boolean') { w.m.autoPick = r.autoMode; if (r.autoMode !== !!w.m.autoMode) { w.m.autoMode = r.autoMode; w.start(); } break; } // auto mode: restart with the new permission flags, same conversation // switch subscription / API key: restart, same conversation
          const re = (r.model || '') !== w.m.model || (r.effort || '') !== w.m.effort, uc = !!r.ultracode !== w.m.ultracode;
          if ((r.effort || '') !== w.m.effort) w.m.effortChosen = true; w.m.model = r.model || ''; w.m.effort = r.effort || ''; w.m.ultracode = !!r.ultracode;
          if (re) w.start(); else if (uc && (w.m.agent || 'claude') === 'claude') w.queue.unshift({ kind: 'ultracode', text: '/ultracode ' + (w.m.ultracode ? 'on' : 'off') });
        }
        break;
      }
      case 'choose': if (W()) this.pick(W(), +r.index); break;
      case 'sendNow': { // the user's queued message is waiting for the worker to look idle: type it in right now anyway
        const w = W(), i = w ? w.queue.findIndex((q) => q.kind === 'user') : -1; if (!w) break;
        // never fail silently: say why nothing was typed
        if (!w.pty) { this.toast(`${w.m.name} isn't running on this computer, so the message can't be sent from here.`); break; }
        if (i < 0) { this.toast(`Nothing of yours is waiting for ${w.m.name}: it was already sent (the chat catches up in a moment).`); break; }
        // Enter on an open menu would accept its highlighted answer, and at a shell prompt the text would run as commands
        if (w.state === 'Shell' || this.dialog(w.screenText(), false)) { this.toast(w.state === 'Shell' ? `${w.m.name}'s agent isn't running, so the message stays queued.` : `${w.m.name} has a question open. Answer it first; your message stays queued.`); break; }
        const q = w.queue.splice(i, 1)[0]; w.sendPrompt(q.text); this.hub.onSent(w, q); w.state = 'Busy'; this.addLog(`${w.m.name}: sent a queued message on request`); break;
      }
      case 'link': if (r.from !== r.to && this.find(r.from) && this.find(r.to)) { // linked workers are colleagues: no direction, no hierarchy
        const ex = this.links.find((l) => (l.from === r.from && l.to === r.to) || (l.from === r.to && l.to === r.from));
        if (!ex) this.links.push({ id: uid(), from: r.from, to: r.to, kind: 'colleague' });
      } break;
      case 'unlink': this.links = this.links.filter((l) => l.id !== r.id); break;
      case 'setTermView': { // classic terminal view on demand (per worker, remembered)
        const w = W(); if (!w) break; const on = !!r.on;
        // the terminal view fits the agent's terminal to its box (often small); leaving it puts the agent back at its normal
        // size, otherwise the agent kept a cramped, wrapped screen that menus and status were read from
        if (on && !w.m.termView) w.m.chatSize = [w.m.cols, w.m.rows];
        if (!on && w.m.termView) { const s = w.m.chatSize || [this.settings.defaultCols, this.settings.defaultRows]; w.resize(s[0], s[1]); delete w.m.chatSize; }
        w.m.termView = on; if (on) w.snap(); break;
      }
      case 'setView': if (W() && ['light', 'medium', 'full'].includes(r.view)) { W().m.view = r.view; this.save(); } break;
      case 'chatPeek': this.assistant.peek(r.text, this.boards.some((b) => b.id === r.board) ? r.board : this.activeBoard, r.reqId); return; // nothing changes: no save
      case 'chatDirect': this.assistant.direct(r.worker, r.text, this.boards.some((b) => b.id === r.board) ? r.board : this.activeBoard, r.files); break;
      case 'chatSend': this.analytics.used('assistant_used'); this.assistant.send(r.text, this.boards.some((b) => b.id === r.board) ? r.board : this.activeBoard, r.files); break;
      case 'detail': this.detail = Math.min(3, Math.max(0, +r.level || 0)); break;
      case 'boardSwitch': { const b = this.boards.find((x) => x.id === r.id); if (b) { delete b.closed; this.activeBoard = r.id; } break; } // opening a closed canvas puts its tab back
      case 'boardClose': { // closing a tab only hides it from the tab bar; the canvas stays in "All canvases"
        const b = this.boards.find((x) => x.id === r.id), open = this.boards.filter((x) => !x.closed);
        if (b && !b.closed && open.length > 1) { b.closed = true; if (this.activeBoard === r.id) this.activeBoard = (open[open.indexOf(b) + 1] || open[open.indexOf(b) - 1]).id; }
        break;
      }
      case 'boardCreate': { const b = { id: uid().slice(0, 8), name: r.name || 'Canvas ' + (this.boards.length + 1), x: 0, y: 0, z: 1 }; this.boards.push(b); this.activeBoard = b.id; this.handoff.onBoardCreate(b.id); break; }
      case 'boardRename': { const b = this.boards.find((x) => x.id === r.id); if (b && String(r.name || '').trim()) { b.name = r.name.trim(); this.canvases.renamed(b); } break; }
      case 'boardView': { const b = this.boards.find((x) => x.id === r.id); if (b) { b.x = r.x; b.y = r.y; b.z = r.z; } break; }
      case 'boardDelete':
        if (this.boards.length > 1) {
          this.workers.filter((w) => w.m.boardId === r.id).forEach((w) => w.stop());
          this.workers = this.workers.filter((w) => w.m.boardId !== r.id); this.elements = this.elements.filter((e) => e.boardId !== r.id);
          this.boards = this.boards.filter((b) => b.id !== r.id); this.handoff.onBoardDelete(r.id); this.canvasSync.onBoardDelete(r.id);
          if (!this.boards.some((b) => !b.closed)) delete this.boards[0].closed; // always keep one tab open
          if (this.activeBoard === r.id) this.activeBoard = (this.boards.find((b) => !b.closed) || this.boards[0]).id;
        }
        break;
      case 'moveToBoard':
        for (const k of r.ids || []) {
          if (k.startsWith('w:')) { const w = this.find(k.slice(2)); if (w) w.m.boardId = r.board; }
          else if (k.startsWith('e:')) {
            const e = this.elements.find((x) => x.id === k.slice(2)); if (!e) continue;
            if (this.canvases.mayMove(e, r.board)) e.boardId = r.board; else this.toast('A canvas can’t end up inside itself, so that node stayed where it was.');
          }
        }
        break;
      case 'elementUpsert': {
        let e = r.element;
        if (e?.id) {
          if (e.kind === 'chart') e.kind = 'figure'; const i = this.elements.findIndex((x) => x.id === e.id), prev = i >= 0 ? this.elements[i] : null;
          if (!(e = this.canvases.upsert(prev, e))) break; // a canvas node that would make a loop
          // a Notifications card's messages, checks and connections belong to the app, not the window
          if (e.kind === 'notify') e.config = prev ? prev.config : { targets: [] };
          if (e.kind === 'clock') e.config = prev ? prev.config : { targets: [] }; // its countdown and connections too
          if (i >= 0) this.elements[i] = e; else this.elements.push(e);
          if (e.workerId && (!prev || prev.workerId !== e.workerId)) this.hub.onBind(e); // tell the worker it now feeds this card
        }
        break;
      }
      case 'budget': { const n = budget.choose(this, r.choice); if (r.choice) this.toast(`Budget set: ${r.choice}. Effort updated on ${n} worker${n === 1 ? '' : 's'}. This guides effort; it is not a token limit.`); break; }
      case 'notifyReply': this.notify.reply(r.id, r.worker, r.text); break;
      case 'notifyRead': { const e = this.elements.find((x) => x.id === r.id && x.kind === 'notify'); if (e && e.config) e.config.unread = 0; break; }
      case 'elementDelete': this.elements = this.elements.filter((e) => e.id !== r.id); this.elements.forEach((e) => { if (e.config && e.config.targets) e.config.targets = e.config.targets.filter((t) => t !== r.id); }); break;
      case 'settings': if (r.value) Object.assign(this.settings, r.value); break;
      default: return; // browserBounds, titlebar, selection, chatSend, snapshot... not needed here
    }
    this.save(); this.tick();
  }
  shutdown() { this.save(); this.telemetry.shutdown(); try { this.handoff.shutdown(); } catch {} this.workers.forEach((w) => w.stop()); clearInterval(this.timer); clearTimeout(this.later); }
}
module.exports = { Core, Worker };
