// Shells spawned by agents, for the canvas: every Bash call a Claude Code worker makes becomes a child block under it.
// Read incrementally from the worker's transcript (.jsonl). Each shell carries the agent's own one-line description of
// what it is doing (the Bash tool's `description`, written by the model) as its summary; background shells also show
// live output from the file Claude Code streams them to.
// Part of the Asterris desktop app backend (Electron main process).
const fs = require('fs'), path = require('path');

const KEEP_DONE_MS = 25000;   // finished shells stay visible this long
const MAX_SHOWN = 6;          // blocks per worker
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)/g;

function textOf(c) { // tool_result content: a string or [{type:'text',text}]
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((b) => (b && b.type === 'text' ? b.text : '')).join('\n');
  return '';
}
function tailLines(s, n) {
  return String(s || '').replace(ANSI, '').replace(/\r/g, '\n').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-n).map((l) => (l.length > 160 ? l.slice(0, 160) + '…' : l));
}
// no description from the agent: derive a short one from the command itself
function guess(cmd) {
  const c = String(cmd || '').split('\n')[0].replace(/^\s*(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, '').replace(/^([A-Z_]+=\S+\s+)+/, '').trim();
  const w = c.split(/\s+/), a = (w[0] || '').replace(/^.*[\\/]/, ''), b = w[1] || '';
  const T = { npm: 'npm ' + b, npx: 'Run ' + b, pnpm: 'pnpm ' + b, yarn: 'yarn ' + b, git: 'git ' + b, node: 'Run ' + path.basename(b), python: 'Run ' + path.basename(b), python3: 'Run ' + path.basename(b), pytest: 'Run tests', cargo: 'cargo ' + b, go: 'go ' + b, make: 'make ' + b, docker: 'docker ' + b, ls: 'List files', cat: 'Read ' + path.basename(b), grep: 'Search files', rg: 'Search files', curl: 'Fetch URL', mkdir: 'Create folder', rm: 'Delete files', cp: 'Copy files', mv: 'Move files' };
  return (T[a] || (c.length > 48 ? c.slice(0, 48) + '…' : c)).trim() || 'Shell command';
}

class Shells {
  constructor(core) { this.core = core; this.per = new Map(); this.procs = new Map(); this.timer = setInterval(() => this.procScan(), 3000); } // workerId -> { file, off, sid, list: Map(toolUseId -> shell), bg: Map(taskId -> toolUseId) }

  // read whatever was appended to the transcript since last time
  scan(w) {
    let st = this.per.get(w.m.id);
    if (!st || st.sid !== w.m.sessionId) { st = { sid: w.m.sessionId, file: null, off: 0, rest: '', list: new Map(), bg: new Map(), checked: 0 }; this.per.set(w.m.id, st); }
    const now = Date.now(); if (now - st.checked < 400) return st; st.checked = now;
    if (!st.file || !fs.existsSync(st.file)) { st.file = this.core.sessionPath(w.m.sessionId); st.off = 0; st.rest = ''; }
    if (!st.file) return st;
    let size; try { size = fs.statSync(st.file).size; } catch { return st; }
    if (size < st.off) { st.off = 0; st.rest = ''; st.list.clear(); st.bg.clear(); } // rewritten
    if (size === st.off) return st;
    if (st.off === 0 && size > 2000000) st.off = size - 2000000; // only the recent part of a huge session
    try {
      const fd = fs.openSync(st.file, 'r'), len = size - st.off, buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.off); fs.closeSync(fd); st.off = size;
      const lines = (st.rest + buf.toString('utf8')).split('\n'); st.rest = lines.pop();
      for (const ln of lines) this.line(st, ln);
    } catch {}
    return st;
  }
  line(st, ln) {
    if (ln[0] !== '{') return; let r; try { r = JSON.parse(ln); } catch { return; }
    if (r.isSidechain) return;
    const at = Date.parse(r.timestamp) || Date.now(), c = r.message && r.message.content;
    if (r.type === 'assistant' && Array.isArray(c)) {
      for (const b of c) {
        if (!b || b.type !== 'tool_use') continue;
        if (/^(Bash|PowerShell|Shell|Cmd|Zsh)$/.test(b.name)) { // Claude Code's shell tools (Windows uses PowerShell; same fields as Bash)
          const i = b.input || {};
          st.list.set(b.id, { id: b.id, cmd: String(i.command || ''), desc: String(i.description || '').trim(), auto: !i.description, bg: !!i.run_in_background, status: 'running', at, end: 0, out: [], file: '' });
        } else if (/^(KillShell|KillBash|TaskStop)$/.test(b.name)) {
          const t = b.input && (b.input.shell_id || b.input.task_id || b.input.bash_id), s = t && st.list.get(st.bg.get(t));
          if (s && s.status === 'running') { s.status = 'stopped'; s.end = at; }
        }
      }
    }
    if (r.type === 'user' && Array.isArray(c)) {
      for (const b of c) {
        if (!b || b.type !== 'tool_result') continue;
        const s = st.list.get(b.tool_use_id); if (!s) continue;
        const txt = textOf(b.content), m = /running in background with ID:\s*(\w+)/.exec(txt), f = /written to:\s*(.+?\.output)\b/.exec(txt) || /written to:\s*(\S+?)\.?(\s|$)/.exec(txt);
        if (m && s.bg) { st.bg.set(m[1], s.id); s.task = m[1]; if (f) s.file = f[1]; continue; }
        s.status = b.is_error ? (/interrupt|denied|rejected|cancel/i.test(txt) ? 'stopped' : 'failed') : 'done'; s.end = at; s.out = tailLines(txt, 6);
      }
    }
    // background shell finished / failed / killed: Claude Code tells the agent with a <task-notification>
    if (r.type === 'user' || r.type === 'queue-operation' || r.type === 'system') {
      const raw = ln.replace(/\\n/g, '\n'), re = /<task-id>(\w+)<\/task-id>[^]*?<status>(\w+)<\/status>/g; let m;
      while ((m = re.exec(raw))) {
        const s = st.list.get(st.bg.get(m[1])); if (!s || s.status !== 'running') continue;
        s.status = m[2] === 'completed' ? 'done' : m[2] === 'failed' ? 'failed' : m[2] === 'running' ? 'running' : 'stopped'; if (s.status !== 'running') s.end = at;
      }
    }
  }
  liveOut(s) { // background shells: last lines of the file their output streams to
    if (!s.file) return s.out;
    const now = Date.now(); if (s.outAt && now - s.outAt < 900) return s.out; s.outAt = now;
    try {
      const st = fs.statSync(s.file), len = Math.min(st.size, 4096), buf = Buffer.alloc(len), fd = fs.openSync(s.file, 'r');
      fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd); s.out = tailLines(buf.toString('utf8'), 6);
    } catch {}
    return s.out;
  }
  // what the canvas shows under a worker: running shells first, then ones that finished in the last few seconds
  of(w) {
    const claude = !w.m.agent || w.m.agent === 'claude', now = Date.now(), out = [];
    // Claude Code: its transcript (with the model's own descriptions). Any other agent: the shells it spawns, seen as processes.
    const list = claude ? this.scan(w).list.values() : ((this.procs.get(w.m.id) || {}).list || new Map()).values();
    for (const s of list) {
      // a foreground call with no result while the agent sits idle (or has exited) was interrupted
      if (claude && s.status === 'running' && ((!s.bg && w.state === 'Idle' && now - s.at > 4000) || !w.pty)) { s.status = 'stopped'; s.end = now; }
      if (s.status === 'running' || now - s.end < KEEP_DONE_MS) out.push(s);
    }
    out.sort((a, b) => (a.status === 'running') - (b.status === 'running') || a.at - b.at);
    return out.slice(-MAX_SHOWN).map((s) => ({ id: s.id, desc: s.desc || guess(s.cmd), auto: s.auto, cmd: s.cmd.length > 600 ? s.cmd.slice(0, 600) + '…' : s.cmd, bg: s.bg, status: s.status, at: s.at, end: s.end, out: s.bg && s.status === 'running' ? this.liveOut(s) : s.out }));
  }
  forget(id) { this.per.delete(id); this.procs.delete(id); }

  // ---- any agent: shells found in the worker's process tree (pty shell -> agent -> its subshells) ----
  procScan() {
    if (this.scanning) return;
    const ws = this.core.workers.filter((w) => w.pty && w.pty.pid && w.m.agent && w.m.agent !== 'claude');
    for (const id of [...this.procs.keys()]) if (!ws.some((w) => w.m.id === id)) this.procs.delete(id);
    if (!ws.length) return;
    this.scanning = true;
    listProcs((rows) => {
      this.scanning = false; if (!rows) return;
      const kids = new Map(); for (const p of rows) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
      const now = Date.now();
      for (const w of ws) {
        const st = this.procs.get(w.m.id) || { list: new Map() }; this.procs.set(w.m.id, st);
        // the agent = first non-shell process under the pty's shell
        let agent = null, q = [w.pty.pid], seen = new Set();
        const root = rows.find((p) => p.pid === w.pty.pid); if (root && !isShell(root.name)) agent = root;
        while (!agent && q.length) { const pid = q.shift(); if (seen.has(pid)) continue; seen.add(pid); for (const c of kids.get(pid) || []) { if (!isShell(c.name) && !NOISE.test(c.name)) { agent = c; break; } q.push(c.pid); } }
        const live = new Set();
        if (agent) {
          const walk = (pid, depth) => { if (depth > 12) return; for (const c of kids.get(pid) || []) { if (isShell(c.name)) { live.add(c.pid); continue; } walk(c.pid, depth + 1); } }; // top-most shells only
          walk(agent.pid, 0);
        }
        for (const pid of live) {
          const p = rows.find((r) => r.pid === pid), key = 'p' + pid; if (!p || st.list.has(key)) continue;
          const cmd = shellCmd(p.cmd || p.name);
          st.list.set(key, { id: key, cmd, desc: '', auto: true, bg: false, status: 'running', at: p.at || now, end: 0, out: [] });
        }
        for (const s of st.list.values()) if (s.status === 'running' && !live.has(+s.id.slice(1))) { s.status = 'done'; s.end = now; } // exit code isn't visible from outside
        for (const [k, s] of st.list) if (s.status !== 'running' && now - s.end > KEEP_DONE_MS) st.list.delete(k);
      }
      this.core.lastJson = '';
    });
  }
}
const NOISE = /^(conhost|openconsole|wsl(host)?)(\.exe)?$/i;
const isShell = (n) => /^(bash|sh|zsh|fish|dash|ksh|pwsh|powershell|cmd)(\.exe)?$/i.test(String(n || '').replace(/^.*[\\/]/, ''));
// "C:\...\powershell.exe" -NoProfile -Command "npm test"  ->  npm test
function shellCmd(c) {
  const s = String(c || '').trim(), m = /\s-(?:c|command|Command|EncodedCommand)\s+([\s\S]+)$/.exec(s) || /\s\/[cCkK]\s+([\s\S]+)$/.exec(s);
  let r = m ? m[1].trim() : s.replace(/^"[^"]*"\s*|^\S+\s*/, '');
  if (/^"[\s\S]*"$/.test(r) || /^'[\s\S]*'$/.test(r)) r = r.slice(1, -1);
  return r || s;
}
// one snapshot of the process table: [{ pid, ppid, name, cmd, at }]
function listProcs(cb) {
  const { execFile } = require('child_process');
  if (process.platform === 'win32') {
    const ps = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.Name)`t$(if ($_.CreationDate) { [int64](($_.CreationDate.ToUniversalTime() - [datetime]\'1970-01-01\').TotalMilliseconds) } else { 0 })`t$($_.CommandLine)" }';
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, maxBuffer: 32 << 20, timeout: 10000 }, (e, out) => {
      if (e && !out) return cb(null);
      cb(String(out).split(/\r?\n/).map((l) => { const f = l.split('\t'); return f.length >= 4 ? { pid: +f[0], ppid: +f[1], name: f[2], at: +f[3] || 0, cmd: f.slice(4).join('\t') } : null; }).filter(Boolean));
    });
  } else {
    execFile('ps', ['-axo', 'pid=,ppid=,comm=,args='], { maxBuffer: 32 << 20, timeout: 8000 }, (e, out) => {
      if (e && !out) return cb(null);
      cb(String(out).split('\n').map((l) => { const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(l); return m ? { pid: +m[1], ppid: +m[2], name: m[3], at: 0, cmd: m[4] } : null; }).filter(Boolean));
    });
  }
}
module.exports = { Shells, guess };
