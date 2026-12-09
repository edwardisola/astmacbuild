// File explorer inside a folder node (shown when the node is resized large enough). UI-only messages: agents can't reach this,
// and nothing listed here goes into any worker's prompt. Listing is confined to the folder node's own path (after resolving
// symlinks / junctions) and never shows anything under Asterris' own data folder. Read-only: it never changes a folder node's
// path, targets or modes (Core.access() derives worker permissions from those).
// Part of the Asterris desktop app backend (Electron main process).
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const MAX_ENTRIES = 1500;
const inside = (base, p) => { const r = path.relative(base, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };

class Explorer {
  constructor(core) { this.core = core; this.subs = new Map(); } // folder node id -> subfolder its explorer shows (where connected code windows save)
  handle(r) {
    if (r.type === 'folderLs') { this.ls(r); return true; }
    if (r.type === 'explorerFolderNode') { this.folderNode(r); return true; }
    return false;
  }
  // a folder node + a path relative to it -> the real, checked absolute path (or an error string)
  resolve(id, sub) {
    const el = this.core.elements.find((e) => e.id === id && e.kind === 'folder');
    if (!el || !el.config || !el.config.path) return { error: 'No folder chosen' };
    const base = real(path.resolve(el.config.path)); if (!base) return { error: 'Folder not found' };
    if (this.core.unsafeFolder(base)) return { error: 'This folder holds Asterris data and can’t be browsed' };
    const want = path.resolve(base, String(sub || '').replace(/^[\\/]+/, '')), p = real(want);
    if (!p) return { error: 'Not found' };
    if (!inside(base, p)) return { error: 'Outside this folder' };
    if (this.core.unsafeFolder(p)) return { error: 'This folder holds Asterris data and can’t be browsed' };
    return { el, base, p };
  }
  ls(r) {
    const reply = (o) => this.core.emit({ type: 'folderLs', reqId: r.reqId, id: r.id, ...o });
    const t = this.resolve(r.id, r.sub); if (t.error) return reply({ error: t.error, sub: '' });
    const out = [];
    try {
      for (const d of fs.readdirSync(t.p, { withFileTypes: true })) {
        if (out.length >= MAX_ENTRIES) break;
        if (d.name === '.git' || /^(\$|System Volume Information$|desktop\.ini$|Thumbs\.db$)/i.test(d.name)) continue;
        const full = path.join(t.p, d.name); let dir = d.isDirectory(), file = d.isFile(), size = 0, mt = 0;
        if (d.isSymbolicLink()) { const rp = real(full); if (!rp || !inside(t.base, rp)) continue; try { const st = fs.statSync(rp); dir = st.isDirectory(); file = st.isFile(); } catch { continue; } }
        if (!dir && !file) continue;
        if (this.core.unsafeFolder(full)) continue; // Asterris' own data (bus, workspaces, policy)
        if (file) { try { const st = fs.statSync(full); size = st.size; mt = st.mtimeMs; } catch {} }
        out.push({ name: d.name, dir, size, mt: Math.round(mt), hidden: d.name.startsWith('.') });
      }
    } catch (e) { return reply({ error: e.code === 'EPERM' || e.code === 'EACCES' ? 'No permission to open this folder' : e.message, sub: path.relative(t.base, t.p) }); }
    out.sort((a, b) => (b.dir - a.dir) || (a.hidden - b.hidden) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    this.subs.set(r.id, path.relative(t.base, t.p));
    reply({ sub: path.relative(t.base, t.p), abs: t.p, sep: path.sep, entries: out, more: out.length >= MAX_ENTRIES });
  }
  // a subfolder dragged out of the explorer onto the canvas: a new folder node for it, connected to nothing (no access granted)
  folderNode(r) {
    const t = this.resolve(r.id, r.sub); if (t.error) { this.core.toast(t.error); return; }
    try { if (!fs.statSync(t.p).isDirectory()) return; } catch { return; }
    this.core.elements.push({ id: crypto.randomBytes(16).toString('hex'), kind: 'folder', boardId: r.board || this.core.activeBoard, title: path.basename(t.p) || t.p,
      x: Math.round(+r.x || 0), y: Math.round(+r.y || 0), w: 360, h: 220, workerId: null, config: { path: t.p, targets: [], modes: {} }, data: null });
    this.core.save(); this.core.lastJson = ''; this.core.tick();
  }
}
module.exports = { Explorer };
