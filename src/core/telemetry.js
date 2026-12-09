// Asterris folder access telemetry: how often AI workers read and write inside each folder card, and how much.
// Part of the Asterris desktop app backend (runs in the Electron main process). Display only: nothing here grants,
// limits or changes access. Core.access(w) stays the single source of truth for which folders a worker has.
//  - Claude Code: tool calls in the worker's transcript (Read/Grep/Glob = reads, Write/Edit/MultiEdit/NotebookEdit = writes).
//  - Other agents: fs.watch on their granted folders; a change counts as a write by a worker only when exactly one
//    connected non-Claude worker is busy, otherwise it is "unattributed".
//  - Reads/writes outside every folder a worker was given are counted per worker (outsideAccess): a security signal.
// Paths inside Asterris' own data (bus, figures, workspaces...) are ignored. Stats live in telemetry.json, never in the
// setup prompt, so they can't trigger re-introductions.
const fs = require('fs'), path = require('path'), os = require('os');

const READ = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead']), WRITE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const HOUR = 3600000, KEEP_H = 24, SCAN_MS = 3000, TAIL_MAX = 8 << 20;
const norm = (p) => { p = path.resolve(String(p)); return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p; };
const inside = (p, dir) => { const a = norm(p), b = norm(dir); return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep); };
const blank = () => ({ reads: 0, writes: 0, bytesRead: 0, bytesWritten: 0, last: 0, lastPath: '', byWorker: {}, hours: {}, unattributed: 0 });

class Telemetry {
  constructor(core, root) {
    this.core = core; this.root = root; this.file = path.join(root, 'telemetry.json');
    this.folders = {}; this.outside = {}; this.offsets = {}; this.lastScan = 0; this.dirty = false; this.savedAt = 0; this.watchers = new Map(); this.recent = new Map();
    try { const d = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.folders = d.folders || {}; this.outside = d.outside || {}; this.offsets = d.offsets || {}; } catch {}
  }
  state() { return { folderStats: this.folders, outsideAccess: this.outside }; }
  // Claude Code's own scratch files for this worker's session: background-shell output (<temp>/claude/<hash>/<sessionId>/tasks/*.output).
  // Reading its OWN task output is not outside access; another worker's session folder still counts.
  ownScratch(w, abs) {
    const sid = String(w.m.sessionId || '').toLowerCase(); if (!sid) return false;
    if (!this.tmpRoots) { const t = path.join(os.tmpdir(), 'claude'); this.tmpRoots = [t]; try { this.tmpRoots.push(path.join(fs.realpathSync.native(os.tmpdir()), 'claude')); } catch {} } // os.tmpdir() can be an 8.3 short path
    const a = norm(abs); return a.split(/[\\/]/).includes(sid) && this.tmpRoots.some((r) => inside(abs, r));
  }
  // drop recorded outside accesses that were all a worker's own scratch files (recorded before ownScratch existed)
  cleanOutside() {
    for (const id of Object.keys(this.outside)) {
      const o = this.outside[id], w = this.core.find(id); if (!w) continue;
      const keep = (o.paths || []).filter((p) => !this.ownScratch(w, p)), dropped = (o.paths || []).length - keep.length; if (!dropped) continue;
      if (!keep.length && (o.reads || 0) + (o.writes || 0) <= dropped) delete this.outside[id]; else o.paths = keep;
      this.dirty = true;
    }
  }
  resetOutside(id) { if (this.outside[id]) { delete this.outside[id]; this.dirty = true; this.save(); } }
  poll() {
    const now = Date.now(); if (now - this.lastScan < SCAN_MS) return; this.lastScan = now;
    if (!this.cleaned && this.core.workers.length) { this.cleaned = true; try { this.cleanOutside(); } catch {} }
    for (const w of this.core.workers) { try { if ((w.m.agent || 'claude') === 'claude') this.scanClaude(w); } catch {} }
    try { this.syncWatchers(); } catch {}
    // forget stats of folder cards that were deleted
    const ids = new Set(this.core.elements.filter((e) => e.kind === 'folder').map((e) => e.id));
    for (const id of Object.keys(this.folders)) if (!ids.has(id)) { delete this.folders[id]; this.dirty = true; }
    if (this.dirty && now - this.savedAt > 5000) this.save();
  }
  save() { this.dirty = false; this.savedAt = Date.now(); try { fs.writeFileSync(this.file, JSON.stringify({ folders: this.folders, outside: this.outside, offsets: this.offsets })); } catch {} }
  reset(id) { if (this.folders[id]) { this.folders[id] = blank(); this.dirty = true; this.save(); } }

  // one access by worker w to file p (kind 'r' | 'w', size in bytes)
  record(w, acc, p, kind, size, t) {
    if (!p) return; let abs; try { abs = path.isAbsolute(p) ? p : path.resolve(acc.cwd || '', p); } catch { return; }
    if (inside(abs, this.root)) return; // Asterris' own files: messages, cards, private workspaces
    let best = null; for (const f of acc.folders) if (inside(abs, f.path) && (!best || f.path.length > best.path.length)) best = f;
    t = t || Date.now(); size = Math.max(0, size | 0);
    if (!best) {
      if (this.ownScratch(w, abs)) return;
      const o = this.outside[w.m.id] = this.outside[w.m.id] || { name: '', reads: 0, writes: 0, last: 0, paths: [] };
      o.name = w.m.name; if (kind === 'w') o.writes++; else o.reads++; o.last = Math.max(o.last, t);
      o.paths = [abs].concat(o.paths.filter((x) => x !== abs)).slice(0, 8); this.dirty = true; return;
    }
    const s = this.folders[best.id] = this.folders[best.id] || blank(), bw = s.byWorker[w.m.id] = s.byWorker[w.m.id] || { name: '', r: 0, w: 0 };
    bw.name = w.m.name;
    if (kind === 'w') { s.writes++; s.bytesWritten += size; bw.w++; } else { s.reads++; s.bytesRead += size; bw.r++; }
    if (t >= s.last) { s.last = t; s.lastPath = abs; }
    const h = Math.floor(t / HOUR), min = Math.floor(Date.now() / HOUR) - KEEP_H; s.hours[h] = (s.hours[h] || 0) + 1;
    for (const k of Object.keys(s.hours)) if (+k < min) delete s.hours[k];
    this.dirty = true;
  }

  // Claude Code transcripts (jsonl): read only what was appended since last time
  scanClaude(w) {
    const sid = w.m.sessionId, p = sid && this.core.sessionPath(sid); if (!p) return;
    let st; try { st = fs.statSync(p); } catch { return; }
    let off = this.offsets[sid] || 0; if (st.size < off) off = 0; if (st.size === off) return;
    if (st.size - off > TAIL_MAX) off = st.size - TAIL_MAX; // huge backlog: only the recent part
    const len = st.size - off, buf = Buffer.alloc(len), fd = fs.openSync(p, 'r'); try { fs.readSync(fd, buf, 0, len, off); } finally { fs.closeSync(fd); }
    const text = buf.toString('utf8'), cut = text.lastIndexOf('\n'); if (cut < 0) return; // wait for a complete line
    this.offsets[sid] = off + Buffer.byteLength(text.slice(0, cut + 1)); this.dirty = true;
    let acc; try { acc = this.core.access(w); } catch { return; }
    for (const ln of text.slice(0, cut).split('\n')) {
      if (ln[0] !== '{' || ln.indexOf('"tool_use"') < 0) continue; let r; try { r = JSON.parse(ln); } catch { continue; }
      if (r.type !== 'assistant' || !Array.isArray(r.message && r.message.content)) continue;
      const t = Date.parse(r.timestamp) || Date.now();
      for (const b of r.message.content) {
        if (b.type !== 'tool_use' || !b.input) continue; const n = b.name, i = b.input;
        if (READ.has(n)) {
          const fp = i.file_path || i.notebook_path || i.path || ''; if (!fp && n !== 'Grep' && n !== 'Glob') continue;
          let size = 0; if (n === 'Read' || n === 'NotebookRead') { try { size = fs.statSync(fp).size; } catch {} }
          this.record(w, acc, fp || acc.cwd, 'r', size, t);
        } else if (WRITE.has(n)) {
          const fp = i.file_path || i.notebook_path || ''; if (!fp) continue;
          const size = n === 'Write' ? Buffer.byteLength(String(i.content || '')) : n === 'Edit' ? Buffer.byteLength(String(i.new_string || ''))
            : n === 'MultiEdit' ? (i.edits || []).reduce((a, e) => a + Buffer.byteLength(String((e && e.new_string) || '')), 0) : Buffer.byteLength(String(i.new_source || ''));
          this.record(w, acc, fp, 'w', size, t);
        }
      }
    }
  }

  // non-Claude agents: watch the folders they were given
  syncWatchers() {
    const want = new Map(); // folder path -> [workers]
    for (const w of this.core.workers) {
      if ((w.m.agent || 'claude') === 'claude' || this.core.elsewhere(w.m.boardId)) continue; let acc; try { acc = this.core.access(w); } catch { continue; }
      for (const f of acc.folders) { const k = norm(f.path); if (!want.has(k)) want.set(k, { path: f.path, workers: [] }); want.get(k).workers.push(w.m.id); }
    }
    for (const [k, h] of this.watchers) if (!want.has(k)) { try { h.close(); } catch {} this.watchers.delete(k); }
    for (const [k, v] of want) {
      if (this.watchers.has(k)) { this.watchers.get(k).ids = v.workers; continue; }
      try {
        const h = fs.watch(v.path, { recursive: true }, (_ev, name) => { if (name) this.onChange(h, path.join(v.path, String(name))); });
        h.ids = v.workers; h.on('error', () => { try { h.close(); } catch {} this.watchers.delete(k); }); this.watchers.set(k, h);
      } catch {}
    }
  }
  onChange(h, abs) {
    if (/[\\/](\.git|node_modules|__pycache__|\.venv)([\\/]|$)/.test(abs)) return;
    const now = Date.now(), k = norm(abs); if (now - (this.recent.get(k) || 0) < 1500) return; this.recent.set(k, now); // one save = many events
    if (this.recent.size > 2000) this.recent.clear();
    let size = 0; try { const st = fs.statSync(abs); if (!st.isFile()) return; size = st.size; } catch {} // deleted / renamed: still a write
    const busy = (h.ids || []).map((id) => this.core.find(id)).filter((w) => w && w.state === 'Busy');
    if (busy.length === 1) { let acc; try { acc = this.core.access(busy[0]); } catch { return; } this.record(busy[0], acc, abs, 'w', size, now); return; }
    if (busy.length > 1) { // several agents working in the same folder: we can't tell who did it
      const w0 = busy[0]; let acc; try { acc = this.core.access(w0); } catch { return; }
      let best = null; for (const f of acc.folders) if (inside(abs, f.path) && (!best || f.path.length > best.path.length)) best = f;
      if (best) { const s = this.folders[best.id] = this.folders[best.id] || blank(); s.unattributed++; s.last = now; s.lastPath = abs; this.dirty = true; }
    } // nobody busy: the user (or another program) changed it, not an AI
  }
  shutdown() { for (const h of this.watchers.values()) { try { h.close(); } catch {} } this.watchers.clear(); if (this.dirty) this.save(); }
}
module.exports = { Telemetry };
