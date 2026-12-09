// Code nodes: an editable code window on the canvas. Opened from the folder explorer (edits the real file in place) or made empty
// from the tool rail. Save writes back to the file; a new node saves into the folder node it's connected to (asks a file name),
// otherwise a Save dialog asks where. Files changed on disk (e.g. by an agent) are reported so the editor can reload.
// UI-only messages: agents can't reach these. Never writes inside Asterris' own data folder.
// Part of the Asterris desktop app backend (Electron main process).
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const MAX_TEXT = 2 << 20;
const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }; // same as ui/code.js
const isText = (buf) => !buf.subarray(0, 8192).includes(0);

class Code {
  constructor(core) { this.core = core; this.timer = setInterval(() => this.poll(), 2000); }
  handle(r) {
    switch (r.type) {
      case 'codeOpen': this.open(r); return true;
      case 'codeSave': this.save(r); return true;
      case 'codeReload': this.reload(r); return true;
      case 'codeText': { const el = this.el(r.id); if (el && typeof r.text === 'string' && r.text.length <= MAX_TEXT) { el.data = { text: r.text }; this.core.save(); } return true; } // typing: only the text, never title/path
    }
    return false;
  }
  reply(o) { this.core.emit(o); }
  el(id) { return this.core.elements.find((e) => e.id === id && e.kind === 'code'); }
  folderOf(el) { // the folder node a code node is connected to (its save location)
    const t = (el.config && el.config.targets) || [];
    for (const id of t) { const f = this.core.elements.find((e) => e.id === id && e.kind === 'folder' && e.config && e.config.path); if (f && !this.core.unsafeFolder(path.resolve(f.config.path))) return f; }
    return null;
  }
  // from the explorer: a text file opens as a code node on the real file; anything else becomes a file card as before
  open(r) {
    const t = this.core.explorer.resolve(r.folder, r.sub); if (t.error) { this.core.toast(t.error); return; }
    let st; try { st = fs.statSync(t.p); } catch { return; } if (!st.isFile()) return;
    const asCard = () => this.core.cards.drop({ files: [{ name: path.basename(t.p), path: t.p, size: st.size, mime: '' }], x: r.x, y: r.y, board: r.board });
    if (st.size > MAX_TEXT) { this.core.toast('Over 2 MB: added as a file card instead of a code window'); asCard(); this.core.save(); this.core.lastJson = ''; this.core.tick(); return; }
    const buf = fs.readFileSync(t.p); if (!isText(buf)) { asCard(); this.core.save(); this.core.lastJson = ''; this.core.tick(); return; }
    const open = this.core.elements.find((e) => e.kind === 'code' && e.config && e.config.path && path.resolve(e.config.path) === t.p && (e.boardId || 'main') === (r.board || this.core.activeBoard));
    if (open) { this.reply({ type: 'codeFocus', id: open.id }); return; } // already open on this canvas: jump to it
    const text = buf.toString('utf8');
    this.core.elements.push({ id: crypto.randomBytes(16).toString('hex'), kind: 'code', boardId: r.board || this.core.activeBoard, title: path.basename(t.p),
      x: Math.round(+r.x || 0), y: Math.round(+r.y || 0), w: 600, h: 440, workerId: null, config: { path: t.p, savedHash: hash(text), mtime: st.mtimeMs, targets: [r.folder] }, data: { text } }); // starts connected to the folder it came from
    this.core.save(); this.core.lastJson = ''; this.core.tick();
  }
  async save(r) {
    const el = this.el(r.id); if (!el) return;
    const text = String(r.text == null ? (el.data && el.data.text) || '' : r.text); if (text.length > MAX_TEXT) return this.reply({ type: 'codeSaved', id: el.id, error: 'Over 2 MB' });
    let target = !r.as && el.config && el.config.path ? el.config.path : '';
    if (!target) {
      const f = !r.as && this.folderOf(el);
      if (f) { // connected to a folder node: save there under the name the user typed
        const name = String(r.name || '').trim(); if (!name) return this.reply({ type: 'codeSaved', id: el.id, needName: true, folder: f.title || path.basename(f.config.path) });
        const base = path.resolve(f.config.path), p = path.resolve(base, name), rel = path.relative(base, p);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return this.reply({ type: 'codeSaved', id: el.id, error: 'The file name must stay inside ' + (f.title || base) });
        target = p;
      } else { // ask where
        const { dialog, BrowserWindow } = require('electron'), win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
        const def = el.config && el.config.path ? el.config.path : path.join(this.core.settings.defaultFolder || require('os').homedir(), el.title && el.title !== 'Untitled' ? el.title : 'untitled.txt');
        const res = await dialog.showSaveDialog(win, { title: 'Save code', defaultPath: def });
        if (res.canceled || !res.filePath) return this.reply({ type: 'codeSaved', id: el.id, canceled: true });
        target = res.filePath;
      }
    }
    target = path.resolve(target);
    if (this.core.unsafeFolder(target)) return this.reply({ type: 'codeSaved', id: el.id, error: 'Can’t save inside Asterris’ own data folder' });
    try {
      if (r.name) fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, text);
      const st = fs.statSync(target), cur = this.el(r.id); if (!cur) return;
      cur.data = { text }; cur.config = { ...(cur.config || {}), path: target, savedHash: hash(text), mtime: st.mtimeMs }; cur.title = path.basename(target);
      this.core.save(); this.core.lastJson = ''; this.core.tick();
      this.reply({ type: 'codeSaved', id: el.id, ok: true, path: target });
    } catch (e) { this.reply({ type: 'codeSaved', id: el.id, error: e.code === 'EPERM' || e.code === 'EACCES' ? 'No permission to write ' + target : e.message }); }
  }
  // the user connected / disconnected this code window and a folder node
  //  - disconnect: it lets go of the file and becomes "<name> copy<ext>" (unsaved, nothing on disk changes)
  //  - connect: it is saved into that folder, in the subfolder its explorer is showing right now
  linked(el, folderId, on) {
    const cfg = el.config = el.config || {};
    if (!on) {
      if (!cfg.path) return;
      const ext = path.extname(el.title || cfg.path), stem = path.basename(el.title || cfg.path, ext);
      el.title = (/ copy$/.test(stem) ? stem : stem + ' copy') + ext;
      el.config = { ...cfg, path: '', savedHash: '', mtime: 0, diskAt: 0, missing: false };
      this.core.toast(`Disconnected: "${el.title}" is now a copy (connect it to a folder node to save it there)`); return;
    }
    const f = this.core.elements.find((e) => e.id === folderId && e.kind === 'folder' && e.config && e.config.path); if (!f) return;
    const t = this.core.explorer.resolve(f.id, this.core.explorer.subs.get(f.id) || ''), dir = t.error ? null : t.p;
    if (!dir) { this.core.toast(t.error || 'That folder isn’t available'); return; }
    if (cfg.path && path.dirname(path.resolve(cfg.path)) === dir) return; // already a file in that folder
    let name = path.basename((el.title && el.title !== 'Untitled' ? el.title : 'untitled.txt').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')); if (!name || /^\.+$/.test(name)) name = 'untitled.txt'; // a plain file name: no folders, no '..'
    const ext = path.extname(name), stem = path.basename(name, ext); let p = path.join(dir, name), n = 2;
    while (fs.existsSync(p)) p = path.join(dir, `${stem} (${n++})${ext}`); // never overwrite another file
    const text = String((el.data && el.data.text) || '');
    try {
      fs.writeFileSync(p, text); const st = fs.statSync(p);
      el.title = path.basename(p); el.config = { ...el.config, path: p, savedHash: hash(text), mtime: st.mtimeMs, diskAt: 0, missing: false };
      this.core.toast('Saved to ' + p);
    } catch (e) { this.core.toast('Couldn’t save into ' + dir + ': ' + e.message); }
  }
  reload(r) {
    const el = this.el(r.id); if (!el || !el.config || !el.config.path) return;
    try {
      const st = fs.statSync(el.config.path); if (st.size > MAX_TEXT) return this.core.toast('File grew over 2 MB; not reloaded');
      const text = fs.readFileSync(el.config.path, 'utf8');
      el.data = { text }; el.config = { ...el.config, savedHash: hash(text), mtime: st.mtimeMs, missing: false };
    } catch { el.config = { ...el.config, missing: true }; }
    this.core.save(); this.core.lastJson = ''; this.core.tick();
  }
  // a file open in a code node changed on disk (an agent edited it, git checkout...): tell the UI, which reloads it unless it has unsaved edits
  poll() {
    for (const el of this.core.elements) {
      if (el.kind !== 'code' || !el.config || !el.config.path || this.core.elsewhere(el.boardId)) continue;
      let m = 0; try { m = fs.statSync(el.config.path).mtimeMs; } catch { if (!el.config.missing) { el.config = { ...el.config, missing: true }; this.core.lastJson = ''; } continue; }
      if (el.config.missing) { el.config = { ...el.config, missing: false }; this.core.lastJson = ''; }
      if (m && el.config.mtime && Math.abs(m - el.config.mtime) > 1 && el.config.diskAt !== m) { el.config = { ...el.config, diskAt: m }; this.reply({ type: 'codeDisk', id: el.id, mtime: m }); this.core.lastJson = ''; }
    }
  }
}
module.exports = { Code, hash };
