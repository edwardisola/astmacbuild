// Asterris canvas cards that the user makes from the outside world:
//  - files dropped or pasted onto the canvas (screenshots, images, PDFs, documents, data) become "file" cards
//  - figure cards can be frozen (a snapshot is kept in config.frozen; workers keep updating el.data underneath)
// Part of the Asterris desktop app backend (runs in the Electron main process). Only the UI sends these messages:
// workers can't create file cards or freeze figures (pollFigures never reaches this module).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { pathToFileURL } = require('url');

const MAX_FILE = 200 << 20, TEXT_MAX = 2 << 20, TEXT_SHOW = 200000, TABLE_ROWS = 2000;
const VIEWS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'], pdf: ['pdf'], video: ['mp4', 'webm', 'mov', 'm4v'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'], markdown: ['md', 'markdown'], html: ['html', 'htm'], table: ['csv', 'tsv'],
};
const SIZES = { image: [420, 320], pdf: [520, 640], video: [520, 340], audio: [380, 150], markdown: [460, 420], html: [520, 420], table: [520, 360], text: [460, 380], binary: [320, 220] };
const uid = () => crypto.randomBytes(6).toString('hex');

function viewFor(ext, mime, buf) {
  for (const v in VIEWS) if (VIEWS[v].includes(ext)) return v;
  if (/^image\//.test(mime)) return 'image'; if (/^video\//.test(mime)) return 'video'; if (/^audio\//.test(mime)) return 'audio';
  if (buf && buf.length <= TEXT_MAX && !buf.subarray(0, 8192).includes(0)) return 'text'; // looks like text
  return 'binary';
}
function parseTable(text, sep) {
  const rows = [], n = text.length; let row = [], cell = '', q = false;
  for (let i = 0; i < n; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; rows.push(row); row = []; if (rows.length > TABLE_ROWS) break; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const headers = rows.shift() || []; return { headers, rows };
}

class Cards {
  constructor(core, root) { this.core = core; this.dir = path.join(root, 'files'); }
  handle(r) {
    switch (r.type) {
      case 'figureFreeze': {
        const e = this.core.elements.find((x) => x.id === r.id && (x.kind === 'figure' || x.kind === 'chart')); if (!e) return true;
        const cfg = { ...(e.config || {}) };
        if (r.on) cfg.frozen = { data: JSON.parse(JSON.stringify(e.data == null ? null : e.data)), at: Date.now() }; else delete cfg.frozen;
        e.config = cfg; return 'save';
      }
      case 'dropFiles': return this.drop(r);
      case 'pickFile': this.pick(r); return true; // the rail's "Add a file"
      case 'openFile': case 'revealFile': {
        const e = this.core.elements.find((x) => x.id === r.id && x.kind === 'file'), f = e && e.config && (e.config.stored || e.config.originalPath);
        if (f && fs.existsSync(f)) { const { shell } = require('electron'); if (r.type === 'openFile') shell.openPath(f); else shell.showItemInFolder(f); }
        else this.core.emit({ type: 'toast', text: 'That file is no longer on this computer' });
        return true;
      }
    }
    return false;
  }
  // choose files, then add them as if they had been dropped there (which also reaches a canvas on another computer)
  async pick(r, dialog = require('electron').dialog) {
    try {
      const res = await dialog.showOpenDialog({ title: 'Add files to the canvas', properties: ['openFile', 'multiSelections'] });
      if (res.canceled || !res.filePaths.length) return;
      const files = res.filePaths.map((p) => { let size = 0; try { size = fs.statSync(p).size; } catch {} return { name: path.basename(p), path: p, size }; });
      this.core.handle({ type: 'dropFiles', x: r.x, y: r.y, board: r.board, files });
    } catch (e) { this.core.emit({ type: 'toast', text: 'Could not open the file chooser: ' + e.message }); }
  }
  // r.files: [{ name, mime, size, path? (dropped from disk), data? (base64: pasted screenshots, browser images) }]
  drop(r) {
    const files = Array.isArray(r.files) ? r.files.slice(0, 20) : []; if (!files.length) return true;
    fs.mkdirSync(this.dir, { recursive: true });
    let x = +r.x || 0, y = +r.y || 0, made = 0; const fails = [];
    for (const f of files) {
      try {
        let buf = null, src = f.path && fs.existsSync(f.path) ? f.path : '';
        if (src) { const st = fs.statSync(src); if (!st.isFile()) throw new Error('not a file'); if (st.size > MAX_FILE) throw new Error('over 200 MB'); }
        else { buf = Buffer.from(String(f.data || ''), 'base64'); if (!buf.length) throw new Error('empty'); if (buf.length > MAX_FILE) throw new Error('over 200 MB'); }
        const name = path.basename(String(f.name || (src && path.basename(src)) || 'pasted')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-100) || 'file';
        const stored = path.join(this.dir, uid() + '-' + name);
        if (src) fs.copyFileSync(src, stored); else fs.writeFileSync(stored, buf);
        const size = fs.statSync(stored).size, ext = path.extname(name).slice(1).toLowerCase(), mime = String(f.mime || '');
        const head = size <= TEXT_MAX ? fs.readFileSync(stored) : null, view = viewFor(ext, mime, head), data = {};
        if (view === 'text' || view === 'markdown' || view === 'html') { const t = head ? head.toString('utf8') : ''; data.text = t.slice(0, TEXT_SHOW); if (t.length > TEXT_SHOW) data.truncated = true; }
        if (view === 'table' && head) { data.table = parseTable(head.toString('utf8'), ext === 'tsv' ? '\t' : ','); if (data.table.rows.length >= TABLE_ROWS) data.truncated = true; }
        const sz = SIZES[view] || SIZES.binary;
        this.core.elements.push({ id: uid(), kind: 'file', boardId: r.board || this.core.activeBoard, title: name, x: Math.round(x), y: Math.round(y), w: sz[0], h: sz[1],
          config: { name, size, mime, ext, view, url: pathToFileURL(stored).href, stored, originalPath: src || '', pasted: !src }, data });
        x += 30; y += 30; made++;
      } catch (e) { fails.push((f && f.name || 'file') + ' (' + e.message + ')'); }
    }
    if (fails.length) this.core.emit({ type: 'toast', text: 'Could not add ' + fails.join(', ') });
    return made ? 'save' : true;
  }
}
module.exports = { Cards };
