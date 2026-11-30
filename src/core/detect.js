// Asterris: finding agent CLIs on this computer, the same way a terminal would, on Windows and macOS.
// Part of the Asterris desktop app backend (runs in the Electron main process).
//
// Why this exists: a desktop app doesn't get the PATH you see in a terminal.
//  - macOS apps opened from the Dock/Finder get a minimal PATH (no Homebrew, nvm, ~/.local/bin, ...), so we ask the
//    user's own shell (interactive login, so ~/.zshrc and nvm/fnm/volta/asdf setups count) once and adopt its PATH.
//  - On Windows, a tool installed after Asterris started isn't on the PATH Asterris inherited, so we re-read the
//    user + machine PATH from the registry before each scan.
// Commands are then resolved in-process (no shell per tool), and only tools that exist get a `--version` call.
const fs = require('fs'), os = require('os'), path = require('path');
const { execFile, spawn } = require('child_process');

const isWin = process.platform === 'win32';
const home = os.homedir();
const userShell = () => { if (isWin) return 'powershell.exe'; try { const s = os.userInfo().shell; if (s && fs.existsSync(s)) return s; } catch {} return process.env.SHELL || '/bin/zsh'; };
const stripAnsi = (s) => String(s || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[()][A-Z0-9]/g, '');

// install locations agent CLIs commonly use, in case they aren't on PATH at all
function extraDirs() {
  const L = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), R = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const common = [path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.cargo', 'bin'), path.join(home, '.opencode', 'bin'), path.join(home, '.volta', 'bin'), path.join(home, '.deno', 'bin'), path.join(home, 'go', 'bin')];
  return isWin
    ? [path.join(R, 'npm'), path.join(L, 'Microsoft', 'WinGet', 'Links'), path.join(home, 'scoop', 'shims'), path.join(L, 'pnpm'), path.join(L, 'Programs', 'Python', 'Launcher'), ...common]
    : ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin'), path.join(home, 'Library', 'pnpm'), '/opt/local/bin', ...common];
}

function run(file, args, opts) {
  return new Promise((res) => execFile(file, args, { timeout: 15000, windowsHide: true, maxBuffer: 4 << 20, ...opts }, (e, out, err) => res({ ok: !e, out: String(out || ''), err: String(err || ''), code: e ? e.code : 0 })));
}
function mergePath(more) {
  const sep = path.delimiter, cur = (process.env.PATH || '').split(sep).filter(Boolean), seen = new Set(cur.map((d) => (isWin ? d.toLowerCase() : d)));
  for (const d of more) { const k = isWin ? d.toLowerCase() : d; if (d && !seen.has(k)) { seen.add(k); cur.push(d); } }
  process.env.PATH = cur.join(sep);
}

let shellPathDone = false, inflight = null;
// Make process.env.PATH match what the user's terminal sees. Cheap after the first call on macOS; concurrent calls share one run.
function refreshPath() { if (!inflight) inflight = doRefresh().catch(() => {}).finally(() => { inflight = null; }); return inflight; }
async function doRefresh() {
  if (isWin) {
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetEnvironmentVariable('Path','User'); '|||'; [Environment]::GetEnvironmentVariable('Path','Machine')"]);
    if (r.ok) mergePath(r.out.replace(/\r?\n/g, '').split(/[;|]/).map((d) => d.trim().replace(/%([^%]+)%/g, (m, v) => process.env[v] || m)).filter(Boolean));
  } else if (!shellPathDone) {
    // -i: zsh/bash read ~/.zshrc / ~/.bashrc only in interactive shells, and that's where nvm & co. usually live
    const sh = userShell(), fish = /fish$/.test(sh);
    const r = await run(sh, ['-ilc', fish ? 'printf "\\n__ASTERRIS_PATH__%s__ASTERRIS_PATH__\\n" (string join : $PATH)' : 'printf "\\n__ASTERRIS_PATH__%s__ASTERRIS_PATH__\\n" "$PATH"'], { timeout: 12000 });
    const m = /__ASTERRIS_PATH__(.*?)__ASTERRIS_PATH__/.exec(r.out);
    if (m) { mergePath(m[1].split(':')); shellPathDone = true; }
  }
  mergePath(extraDirs().filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }));
}

const EXTS = isWin ? ['.exe', '.cmd', '.bat', '.ps1', '.com'] : [''];
function isExe(p) {
  try { const st = fs.statSync(p); if (!st.isFile()) return false; if (!isWin) fs.accessSync(p, fs.constants.X_OK); return true; }
  catch { try { fs.lstatSync(p); return isWin; } catch { return false; } } // Windows app-execution aliases (WindowsApps) exist but can't be stat'ed
}
// full path of a command, like `which` / `where`, or '' when it isn't installed
function resolve(cmd) {
  cmd = String(cmd || '').trim().replace(/^"(.*)"$/, '$1'); if (!cmd) return '';
  const tryFile = (base) => { if (isWin && path.extname(base) && isExe(base)) return base; for (const e of EXTS) if (isExe(base + e)) return base + e; return ''; };
  if (/[\\/]/.test(cmd)) return tryFile(cmd.replace(/^~(?=[\\/])/, home));
  for (const d of (process.env.PATH || '').split(path.delimiter)) { if (!d) continue; const f = tryFile(path.join(d.replace(/^"(.*)"$/, '$1'), cmd)); if (f) return f; }
  return '';
}

// Stop a process and everything it started (a .cmd shim or a shell would otherwise leave the real program running)
function killTree(p) {
  if (!p) return;
  try {
    if (isWin && p.pid) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
    else if (p.pid && p.detachedGroup) process.kill(-p.pid, 'SIGKILL');
    else p.kill('SIGKILL');
  } catch { try { p.kill(); } catch {} }
}
// Run a CLI without a terminal and collect its output (stdin closed unless input is given). Never rejects.
function execCli(full, args, opts) {
  opts = opts || {};
  return new Promise((res) => {
    let p, out = '', err = '', done = false;
    const fin = (r) => { if (!done) { done = true; clearTimeout(t); res(r); } };
    try { p = spawnCli(full, args, { cwd: opts.cwd, env: opts.env || process.env, windowsHide: true }); } catch (e) { return res({ ok: false, code: -1, out: '', err: String(e.message) }); }
    const t = setTimeout(() => { killTree(p); fin({ ok: false, code: -1, out, err: err + '\ntimed out' }); }, opts.timeout || 15000);
    p.stdout.on('data', (d) => { if (out.length < 1e6) out += d; }); p.stderr.on('data', (d) => { if (err.length < 1e6) err += d; });
    p.on('error', (e) => fin({ ok: false, code: -1, out, err: err + String(e.message) }));
    p.on('close', (code) => fin({ ok: code === 0, code, out, err }));
    p.stdin.on('error', () => {}); p.stdin.end(opts.input || '');
  });
}

// first line of `<cmd> --version` that looks like a version
async function version(full, arg) {
  const r = await execCli(full, (arg || '--version').split(' '), { timeout: 15000 });
  const lines = stripAnsi(r.out + '\n' + r.err).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const v = lines.find((l) => /\d+\.\d+/.test(l) && !/warn|deprecat|error/i.test(l)) || (r.ok ? lines[0] : '');
  return (v || '').slice(0, 80);
}

// Run an install command the way the user would in their terminal; streams output to onData. Resolves true on success.
function runInstall(command, onData) {
  return new Promise((res) => {
    let p;
    try {
      p = isWin ? spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { windowsHide: true, env: process.env })
        : spawn(userShell(), ['-ilc', command], { env: process.env, detached: true }); // its own process group, so a timeout stops all of it
      if (!isWin) p.detachedGroup = true;
    } catch (e) { onData(String(e.message) + '\n'); return res(false); }
    const t = setTimeout(() => { killTree(p); onData('\nTimed out after 10 minutes.\n'); }, 600000);
    p.stdout.on('data', (d) => onData(stripAnsi(d))); p.stderr.on('data', (d) => onData(stripAnsi(d)));
    p.on('error', (e) => { onData(String(e.message) + '\n'); });
    p.on('close', (code) => { clearTimeout(t); res(code === 0); });
  });
}

// Start a CLI without a terminal (one-shot calls such as the canvas assistant). On Windows, npm installs commands as
// .cmd shims, which can't be spawned directly: those go through cmd.exe, so their arguments must be single-line.
function spawnCli(full, args, opts) {
  if (isWin && /\.(cmd|bat)$/i.test(full)) {
    if (args.some((a) => /[\r\n%]/.test(String(a)))) throw new Error('argument not allowed for a .cmd command');
    const qa = (a) => (/^[\w.:\\/=@+,-]+$/.test(a) ? a : '"' + String(a).replace(/"/g, '""') + '"');
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + ['"' + full + '"', ...args.map(qa)].join(' ') + '"'], { ...opts, windowsVerbatimArguments: true });
  }
  if (isWin && /\.ps1$/i.test(full)) return spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', full, ...args], opts);
  return spawn(full, args, opts);
}
const simpleArgsOnly = (full) => isWin && /\.(cmd|bat|ps1)$/i.test(full || '');

module.exports = { refreshPath, resolve, version, execCli, runInstall, spawnCli, killTree, simpleArgsOnly, userShell, isWin, home, stripAnsi };
