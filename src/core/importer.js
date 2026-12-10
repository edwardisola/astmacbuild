// Notes brought over from another AI tool (see asterriscode.com/setup-prompt.txt): markdown files in <data>/import.
// Nothing is added until the user has seen them and said yes: agents can write files, and an instruction card must only
// ever come from the user. Cards arrive unconnected, so no worker reads one until the user connects it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const MAX_FILES = 20, MAX_BYTES = 100 * 1024, MAX_CHARS = 20000; // same text limit as a card typed by hand

class Importer {
  constructor(core, root) { this.core = core; this.dir = path.join(root, 'import'); this.offered = []; }
  read() {
    let names; try { names = fs.readdirSync(this.dir); } catch { return []; }
    const out = [];
    for (const name of names.filter((n) => /\.(md|txt)$/i.test(n)).sort()) {
      if (out.length >= MAX_FILES) break;
      try {
        const p = path.join(this.dir, name), st = fs.lstatSync(p);
        if (!st.isFile() || st.size > MAX_BYTES) continue; // a link could point anywhere
        const buf = fs.readFileSync(p); if (buf.includes(0)) continue;
        let text = buf.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
        const head = /^#+[ \t]+(.+)(\n|$)/.exec(text);
        const title = (head ? head[1] : name.replace(/\.(md|txt)$/i, '').replace(/^\d+[-_ ]*/, '').replace(/[-_]+/g, ' ')).trim().slice(0, 60) || 'Notes';
        if (head) text = text.slice(head[0].length).trim();
        if (text) out.push({ name, title, text: text.slice(0, MAX_CHARS) });
      } catch {}
    }
    return out;
  }
  // exactly what was shown is what gets added, even if a file changed meanwhile
  add(board) {
    const core = this.core, items = this.offered; if (!items.length) return;
    const mine = (b) => !core.handoff.hosts[b] || core.handoff.isMine(b); // not a canvas that runs on another computer
    const ids = core.boards.map((b) => b.id), b = [board, core.activeBoard, ...ids].find((x) => ids.includes(x) && mine(x)) || core.activeBoard;
    // columns of three, to the left of whatever is already on the canvas
    const on = [...core.workers.map((w) => w.m), ...core.elements].filter((e) => (e.boardId || 'main') === b);
    const left = (on.length ? Math.min(...on.map((e) => e.x || 0)) : 460) - 400, top = on.length ? Math.min(...on.map((e) => e.y || 0)) : 60;
    core.history.before({ type: 'importNotes' });
    const cards = items.map((it, i) => ({ id: crypto.randomBytes(16).toString('hex'), kind: 'instruct', boardId: b, title: it.title,
      x: left - Math.floor(i / 3) * 380, y: top + (i % 3) * 320, w: 360, h: 300, workerId: null,
      config: { targets: [], text: it.text, file: '', params: {} }, data: null }));
    core.elements.push(...cards);
    this.put(items, 'added'); this.offered = [];
    core.emit({ type: 'importDone', board: b, ids: cards.map((c) => c.id), x: Math.min(...cards.map((c) => c.x)), y: top, w: Math.ceil(cards.length / 3) * 380 - 20, h: Math.min(cards.length, 3) * 320 - 20 });
  }
  put(items, where) {
    const to = path.join(this.dir, where);
    for (const it of items) {
      try { fs.mkdirSync(to, { recursive: true }); fs.renameSync(path.join(this.dir, it.name), path.join(to, Date.now() + '-' + it.name)); } catch {}
    }
  }
  handle(r) {
    if (r.type === 'importCheck') { this.offered = this.read(); if (this.offered.length) this.core.emit({ type: 'importOffer', items: this.offered, folder: this.dir }); return true; }
    if (r.type === 'importAdd') { this.add(r.board); return 'save'; }
    if (r.type === 'importDiscard') { this.put(this.offered, 'skipped'); this.offered = []; return true; }
    return false;
  }
}
module.exports = { Importer };
