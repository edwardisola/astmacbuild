// Asterris canvas copies: a canvas belongs to the computer running it. That computer, and only it, saves a copy to the
// account (table canvas_boards, one row per canvas). Your other computers read the copy so they can list the canvas and
// take it over if you ask; they never write to it. (Working on it from another computer goes to the host: remote.js.)
// Where you are looking (pan, zoom, which tabs are open) and terminal sizes stay on each computer.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), path = require('path');

const EVERY = 4000;
const LOCAL_W = ['cols', 'rows', 'termView', 'chatSize', 'safeArgs', 'introSig', 'introPeers', 'introEver', 'replyTo', 'instructParams', 'startFolder', 'agentStartedAt', 'noSource'];
const LOCAL_CFG = ['embedChecked', 'noEmbed', 'reloadAt', 'missing', 'diskAt', 'mtime']; // what one computer saw on its own disk or network
const KINDS = ['workers', 'elements', 'links'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// the same content always gives the same text (the database reorders object keys)
const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : isObj(v) ? '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v));
const clone = (v) => JSON.parse(JSON.stringify(v));

class CanvasSync {
  constructor(core, root) {
    this.core = core; this.file = path.join(root, 'sync.json'); this.backup = path.join(root, 'state.before-sync.json'); this.stateFile = path.join(root, 'state.json');
    this.state = { userId: '', boards: {}, tombstones: [] }; // boards: id -> { rev, sig (what we last saved), deleted }
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch {}
    this.running = null; this.last = 0; this.status = '';
  }
  write() { try { fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.state)); fs.renameSync(this.file + '.tmp', this.file); } catch {} }
  setStatus(s) { this.status = s; this.core.emit({ type: 'syncStatus', status: s }); }
  soon() { this.last = 0; }
  // this computer deleted one of its own canvases
  onBoardDelete(id) { if (this.state.boards[id] && !this.state.tombstones.includes(id)) { this.state.tombstones.push(id); this.write(); } this.soon(); }
  tick() {
    const h = this.core.handoff;
    // hosts must be known first: who runs a canvas decides who may save it
    if (this.running || !h.active() || !h.syncedAt || Date.now() - this.last < EVERY) return;
    this.start();
  }
  start() {
    this.last = Date.now();
    this.running = this.run().catch((e) => { this.core.addLog('Canvas sync failed: ' + e.message); this.setStatus('error'); }).finally(() => { this.running = null; });
    return this.running;
  }
  // bring both directions up to date before a canvas changes hands
  async now() { if (!this.core.handoff.active()) return; if (this.running) await this.running; await this.start(); }

  // this computer's copy of one canvas, in the shape that is saved
  snapshot(id) {
    const c = this.core, b = c.boards.find((x) => x.id === id); if (!b) return null;
    const on = (x) => (x || 'main') === id, out = { name: b.name, workers: {}, elements: {}, links: {} };
    for (const w of c.workers) if (on(w.m.boardId)) { const m = clone(w.m); for (const k of LOCAL_W) delete m[k]; m.boardId = id; out.workers[m.id] = m; }
    for (const e of c.elements) if (on(e.boardId)) { const x = clone(e); if (x.config) for (const k of LOCAL_CFG) delete x.config[k]; out.elements[x.id] = x; }
    for (const l of c.links) if (out.workers[l.from]) out.links[l.id] = clone(l);
    const chat = c.assistant.shared(id); if (chat.length) out.assistant = chat; // the assistant's conversation about this canvas
    return out;
  }

  async run() {
    const c = this.core, h = c.handoff, userId = h.cloud.userId;
    if (this.state.userId !== userId) {
      try { if (fs.existsSync(this.stateFile)) fs.copyFileSync(this.stateFile, this.backup); } catch {}
      this.state = { userId, boards: {}, tombstones: [] }; this.write();
    }
    const heads = (await h.api('GET', '/rest/v1/canvas_boards?select=board_id,rev,deleted')) || [], need = [];
    for (const x of heads) {
      const id = x.board_id, k = this.state.boards[id], here = c.boards.some((b) => b.id === id);
      if (this.state.tombstones.includes(id) || (h.isMine(id) && here)) { // ours: only remember which revision to save over
        if (!k || k.rev !== x.rev) this.state.boards[id] = { rev: x.rev, sig: '', deleted: x.deleted };
      } else if (!k || k.rev !== x.rev || (!here && !x.deleted)) need.push(id);
    }
    if (need.length) {
      const rows = (await h.api('GET', `/rest/v1/canvas_boards?select=board_id,rev,deleted,data&board_id=in.(${need.map((b) => '"' + encodeURIComponent(b.replace(/"/g, '')) + '"').join(',')})`)) || [];
      this.adopt(rows);
    }
    if (!heads.length && !Object.keys(this.state.boards).length && !c.workers.length) await this.importOld();
    const pushed = await this.push(new Set(heads.map((x) => x.board_id)));
    this.write();
    if (pushed) c.remote.send('*', { t: 'canvas' });
    if (pushed || need.length || this.status !== 'saved') this.setStatus('saved');
  }
  // a computer with nothing on it, on an account whose canvas was saved by an older version
  async importOld() {
    const rows = await this.core.handoff.api('GET', '/rest/v1/canvases?select=data'), layout = rows && rows[0] && rows[0].data && rows[0].data.layout;
    if (!layout || !Array.isArray(layout.workers)) return;
    this.core.history.restore(layout); this.core.save(); this.core.lastJson = ''; this.core.handoff.sync();
  }

  async push(inCloud) {
    const h = this.core.handoff, me = h.device.id; let n = 0;
    const patch = (id, rev, body) => h.api('PATCH', `/rest/v1/canvas_boards?board_id=eq.${encodeURIComponent(id)}&rev=eq.${rev}`, { ...body, rev: rev + 1, device_id: me, updated_at: new Date().toISOString() }, { Prefer: 'return=representation' });
    for (const id of [...this.state.tombstones]) {
      const k = this.state.boards[id], back = this.core.boards.some((b) => b.id === id); // undone
      if (!k || back) { this.state.tombstones = this.state.tombstones.filter((x) => x !== id); continue; }
      const res = await patch(id, k.rev, { deleted: true, data: {} });
      if (res && res.length) { this.state.boards[id] = { rev: k.rev + 1, sig: '', deleted: true }; this.state.tombstones = this.state.tombstones.filter((x) => x !== id); n++; }
      else this.soon();
    }
    for (const b of this.core.boards) {
      const id = b.id; if (!h.isMine(id)) continue; // only the computer running a canvas saves it
      const k = this.state.boards[id], data = this.snapshot(id), sig = canon(data);
      // the conversation is extra: if the account refuses the copy with it (too big, a rule on the table), save the canvas without
      const save = async (go) => {
        try { return await go(data); }
        catch (e) {
          if (!data.assistant || !/^4(00|13) /.test(e.message)) throw e;
          if (!this.toldChat) { this.toldChat = true; this.core.addLog('Canvas saved without the assistant conversation, which the account refused: ' + e.message); }
          const { assistant, ...canvas } = data; return go(canvas);
        }
      };
      if (!k) {
        if (inCloud.has(id)) continue;
        if (!KINDS.some((x) => Object.keys(data[x]).length) && this.core.boards.length === 1) continue; // an untouched starter canvas
        try { await save((d) => h.api('POST', '/rest/v1/canvas_boards', { user_id: this.state.userId, board_id: id, data: d, rev: 1, device_id: me }, { Prefer: 'return=minimal' })); }
        catch (e) { if (/^409/.test(e.message)) { this.soon(); continue; } throw e; }
        this.state.boards[id] = { rev: 1, sig, deleted: false }; n++;
      } else if (k.deleted || k.sig !== sig) {
        const res = await save((d) => patch(id, k.rev, { data: d, deleted: false }));
        if (res && res.length) { this.state.boards[id] = { rev: k.rev + 1, sig, deleted: false }; n++; }
        else this.soon(); // the revision moved (e.g. just taken over): read it and save again
      }
    }
    return n;
  }

  // take another computer's copy of its canvases, as it is
  adopt(rows) {
    const c = this.core, h = c.handoff, live = []; let structural = false, added = false;
    for (const row of rows) {
      const id = row.board_id, known = this.state.boards[id];
      this.state.boards[id] = { rev: row.rev, sig: '', deleted: row.deleted };
      if (row.deleted) { if (known && !known.deleted && this.removeBoard(id)) structural = true; continue; }
      live.push({ id, d: { name: 'Canvas', workers: {}, elements: {}, links: {}, ...row.data } });
    }
    // everything is added or updated before anything is removed, so a worker moved between canvases isn't dropped
    for (const x of live) { const r = this.upsert(x.id, x.d); structural = r.structural || structural; added = r.newBoard || added; }
    for (const x of live) structural = this.prune(x.id, x.d) || structural;
    for (const x of live) c.assistant.takeShared(x.id, x.d.assistant);
    if (!live.length && !structural) return;
    if (structural) { c.history.undoStack = []; c.history.redoStack = []; c.history.last = null; } // undo must not touch another computer's canvas
    c.save(); c.lastJson = '';
    if (added) h.sync();
  }
  upsert(id, d) {
    const c = this.core; let structural = false, newBoard = false;
    let board = c.boards.find((b) => b.id === id);
    if (!board) { board = { id, name: d.name, x: 0, y: 0, z: 1 }; c.boards.push(board); newBoard = structural = true; }
    board.name = d.name;
    for (const [eid, src] of Object.entries(d.elements || {})) {
      const i = c.elements.findIndex((e) => e.id === eid), e = clone(src), old = i >= 0 ? c.elements[i] : null;
      e.id = eid; e.boardId = id;
      if (old && old.config) for (const k of LOCAL_CFG) if (old.config[k] !== undefined) (e.config = e.config || {})[k] = old.config[k];
      if (old) c.elements[i] = e; else { c.elements.push(e); structural = true; }
    }
    for (const [lid, l] of Object.entries(d.links || {})) if (!c.links.some((x) => x.id === lid)) { c.links.push({ ...l, id: lid, kind: 'colleague' }); structural = true; }
    for (const [wid, src] of Object.entries(d.workers || {})) {
      const w = c.find(wid), m = clone(src); m.id = wid; m.boardId = id; for (const k of LOCAL_W) delete m[k];
      if (!w) { c.reviveWorker(m); structural = true; continue; } // it is parked unless this computer runs the canvas
      Object.assign(w.m, m);
    }
    return { structural, newBoard };
  }
  prune(id, d) {
    const c = this.core, on = (x) => (x || 'main') === id;
    const gone = c.workers.filter((w) => on(w.m.boardId) && !(d.workers || {})[w.m.id]);
    for (const w of gone) w.stop();
    if (gone.length) c.workers = c.workers.filter((w) => !gone.includes(w));
    const ids = new Set(gone.map((w) => w.m.id)), before = c.elements.length + c.links.length;
    c.elements = c.elements.filter((e) => !on(e.boardId) || (d.elements || {})[e.id]);
    const here = new Set(c.workers.filter((w) => on(w.m.boardId)).map((w) => w.m.id));
    c.links = c.links.filter((l) => !ids.has(l.from) && !ids.has(l.to) && (!here.has(l.from) || (d.links || {})[l.id]));
    return gone.length > 0 || c.elements.length + c.links.length !== before;
  }
  removeBoard(id) {
    const c = this.core; if (c.boards.length < 2 || !c.boards.some((b) => b.id === id)) return false; // there is always one canvas
    const ids = new Set(c.workers.filter((w) => (w.m.boardId || 'main') === id).map((w) => w.m.id));
    for (const w of c.workers) if (ids.has(w.m.id)) w.stop();
    c.workers = c.workers.filter((w) => !ids.has(w.m.id)); c.elements = c.elements.filter((e) => (e.boardId || 'main') !== id);
    c.links = c.links.filter((l) => !ids.has(l.from) && !ids.has(l.to)); c.boards = c.boards.filter((b) => b.id !== id);
    if (!c.boards.some((b) => !b.closed)) delete c.boards[0].closed;
    if (c.activeBoard === id) c.activeBoard = (c.boards.find((b) => !b.closed) || c.boards[0]).id;
    c.handoff.onBoardDelete(id); return true;
  }
}
module.exports = { CanvasSync };
