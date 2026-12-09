// Asterris diff timeline: snapshots of a repo's working tree each time a connected agent finishes a turn,
// merged with recent commits, so a Diff card can show how the code changed over time.
// Snapshots are plain git tree objects written through a temporary index: the user's branch, index and files are never touched.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { execFile } = require('child_process');

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_POINTS = 200, MAX_PATCH = 400000;

function git(cwd, args, env) {
  return new Promise((res) => execFile('git', args, { cwd, timeout: 20000, windowsHide: true, maxBuffer: 32 << 20, env: env ? { ...process.env, ...env } : process.env },
    (e, out, err) => res(e ? { ok: false, out: String(out || ''), err: String(err || e.message) } : { ok: true, out: String(out) })));
}
const okRef = (s) => s === 'now' || /^[0-9a-f]{7,40}(\^)?$/i.test(String(s || ''));

class Diffs {
  constructor(hub, home) {
    this.hub = hub; this.core = hub.core; this.file = path.join(home || os.tmpdir(), 'diff-checkpoints.json'); this.busy = new Map();
    try { this.points = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch { this.points = {}; }
    this.logs = {}; // root -> { at, commits }
  }
  save() { try { fs.writeFileSync(this.file, JSON.stringify(this.points)); } catch {} }

  // tree object for the current working tree (tracked + untracked, honouring .gitignore), via a throwaway index
  async nowTree(root) {
    const idx = path.join(os.tmpdir(), 'asterris-idx-' + crypto.createHash('sha1').update(root).digest('hex').slice(0, 12));
    const real = await git(root, ['rev-parse', '--git-path', 'index']);
    try { if (real.ok) fs.copyFileSync(path.resolve(root, real.out.trim()), idx); } catch { try { fs.unlinkSync(idx); } catch {} }
    const env = { GIT_INDEX_FILE: idx };
    const add = await git(root, ['add', '-A'], env); if (!add.ok) return null;
    const t = await git(root, ['write-tree'], env); return t.ok ? t.out.trim() : null;
  }

  // record a point on the timeline (deduped against the previous one)
  async checkpoint(root, label, who, kind) {
    if (this.busy.get(root)) return; this.busy.set(root, true);
    try {
      const tree = await this.nowTree(root); if (!tree) return;
      const list = this.points[root] = this.points[root] || [], last = list[list.length - 1];
      if (last && last.tree === tree) { if (kind === 'turn' && last.kind !== 'turn') { last.label = label; last.who = who; last.kind = kind; this.save(); } return; }
      list.push({ tree, t: Date.now(), label: String(label || '').slice(0, 200), who: who || '', kind: kind || 'turn' });
      if (list.length > MAX_POINTS) list.splice(0, list.length - MAX_POINTS);
      this.save(); this.core.lastJson = '';
    } finally { this.busy.delete(root); }
  }

  async refreshLog(root) {
    const cur = this.logs[root]; if (cur && Date.now() - cur.at < 10000) return;
    this.logs[root] = { at: Date.now(), commits: cur ? cur.commits : [] };
    const r = await git(root, ['log', '-30', '--pretty=format:%H%x1f%T%x1f%P%x1f%s%x1f%an%x1f%ct']);
    if (!r.ok) return;
    this.logs[root].commits = r.out.split('\n').filter(Boolean).map((l) => { const [h, tree, p, s, a, ct] = l.split('\x1f'); return { h, tree, parent: (p || '').split(' ')[0] || '', s, a, t: +ct * 1000 }; });
    this.core.lastJson = '';
  }

  // merged, deduped timeline (oldest first); each point knows what to diff against
  timeline(root) {
    const pts = (this.points[root] || []).map((p) => ({ id: p.tree, tree: p.tree, t: p.t, label: p.label, who: p.who, kind: p.kind }));
    const cms = ((this.logs[root] || {}).commits || []).map((c) => ({ id: c.h, tree: c.tree, t: c.t, label: c.s, who: c.a, kind: 'commit', sha: c.h, parent: c.parent }));
    const all = pts.concat(cms).sort((a, b) => a.t - b.t), out = [];
    for (const p of all) {
      const prev = out[out.length - 1];
      if (prev && prev.tree === p.tree) { // same code: one point, keeping the commit and the agent who did the work
        const cm = prev.kind === 'commit' ? prev : p.kind === 'commit' ? p : null, turn = prev.kind === 'turn' ? prev : p.kind === 'turn' ? p : null;
        if (cm) { prev.kind = 'commit'; prev.sha = cm.sha; prev.parent = cm.parent; prev.label = cm.label; prev.t = Math.max(prev.t, p.t); prev.who = turn ? turn.who : cm.who; if (turn) prev.agentNote = turn.label; }
        continue;
      }
      out.push(p);
    }
    out.forEach((p, i) => { p.from = i > 0 ? out[i - 1].tree : (p.parent || EMPTY_TREE); });
    return out.slice(-80);
  }

  roots() { // repos of the folder nodes diff cards connect to -> the workers given those folders (they get the turn checkpoints)
    const map = {};
    for (const el of this.core.elements) if (el.kind === 'diff' && !this.core.elsewhere(el.boardId)) for (const f of this.hub.folders(el)) {
      const r = this.hub.roots.get(path.resolve(f.config.path)); if (!r) continue; const set = (map[r] = map[r] || new Set());
      this.hub.targets(f).forEach((w) => set.add(w));
    }
    return map;
  }
  poll() {
    const map = this.roots();
    for (const el of this.core.elements) if (el.kind === 'diff' && !this.core.elsewhere(el.boardId)) for (const f of this.hub.folders(el)) this.hub.rootOf(path.resolve(f.config.path)).catch(() => {});
    for (const root of Object.keys(map)) { this.refreshLog(root); if (!(this.points[root] || []).length) this.checkpoint(root, 'Connected', '', 'base'); }
  }
  onTurnDone(w, summary) {
    const map = this.roots(), mine = this.hub.roots.get(w.m.cwd);
    for (const root of Object.keys(map)) if (map[root].has(w) || root === mine) this.checkpoint(root, summary || 'Finished a turn', w.m.name, 'turn');
  }
  state() {
    const map = this.roots(), out = {};
    for (const root of Object.keys(map)) out[root] = { name: path.basename(root), workers: [...map[root]].map((w) => w.m.id), points: this.timeline(root) };
    return out;
  }

  // ---- requests from a Diff card ----
  async get(r) {
    const reply = (o) => this.core.listeners.forEach((cb) => cb({ type: 'diffData', reqId: r.reqId, ...o }));
    const root = String(r.root || ''); if (!Object.keys(this.roots()).includes(root)) return reply({ error: 'Unknown repo' });
    if (!okRef(r.from) || !okRef(r.to)) return reply({ error: 'Bad range' });
    const ref = async (x) => (x === 'now' ? await this.nowTree(root) : x);
    const a = (await ref(r.from)) || EMPTY_TREE, b = await ref(r.to); if (!b) return reply({ error: 'Could not read the working tree' });
    if (r.file) {
      const p = await git(root, ['diff', '--no-color', '--no-ext-diff', '-M', '-U3', a, b, '--', r.file]);
      let patch = p.ok ? p.out : p.err; const cut = patch.length > MAX_PATCH; if (cut) patch = patch.slice(0, MAX_PATCH);
      return reply({ file: r.file, patch, truncated: cut });
    }
    const [ns, st] = await Promise.all([git(root, ['diff', '--numstat', '-M', a, b]), git(root, ['diff', '--name-status', '-M', a, b])]);
    if (!ns.ok) return reply({ error: ns.err.slice(0, 300) });
    const status = {}; st.out.split('\n').filter(Boolean).forEach((l) => { const f = l.split('\t'); status[f[f.length - 1]] = f[0][0]; });
    const files = ns.out.split('\n').filter(Boolean).map((l) => {
      const [ad, de, ...rest] = l.split('\t'); let p = rest.join('\t');
      const m = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(p); if (m) p = m[1] + m[3] + m[4]; else if (p.includes(' => ')) p = p.split(' => ')[1];
      return { path: p, add: ad === '-' ? null : +ad, del: de === '-' ? null : +de, status: status[p] || 'M', binary: ad === '-' };
    });
    reply({ files, from: a, to: b });
  }
}
module.exports = { Diffs };
