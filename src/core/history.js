// Asterris undo/redo (Ctrl+Z / Ctrl+Y): snapshots of the canvas layout taken before each user edit.
// Part of the Asterris desktop app backend (runs in the Electron main process).
// Covers workers (create/close/move/resize/rename/colour/view/board), cards, links and canvases.
// Agent-written card contents (figures, charts) are kept as they are now, so undo never throws away an agent's output.

const LABELS = {
  newWorker: 'New worker', closeWorker: 'Close worker', rename: 'Rename', moveWorker: 'Move', setColor: 'Colour', setStyle: 'Look', setView: 'View',
  link: 'Link', unlink: 'Unlink', elementUpsert: 'Edit card', elementDelete: 'Delete card', targetToggle: 'Connect card',
  importLayout: 'Load cloud canvas', importNotes: 'Add notes', boardCreate: 'New canvas', boardRename: 'Rename canvas', boardDelete: 'Delete canvas', boardClose: 'Close canvas tab', folderMode: 'Folder access', folderPath: 'Folder', moveToBoard: 'Move to canvas',
};
const MAX = 100;
const clone = (o) => JSON.parse(JSON.stringify(o));

class History {
  constructor(core) { this.core = core; this.undoStack = []; this.redoStack = []; this.last = null; this.restoring = false; }
  snap() {
    const c = this.core;
    return { elements: clone(c.elements), links: clone(c.links), boards: clone(c.boards), workers: c.workers.map((w) => clone(w.m)) };
  }
  // called before core.handle applies a user message
  before(r) {
    if (this.restoring || this.grouped || !LABELS[r.type]) return;
    // typing in a note / dragging repeatedly sends many edits for one card: keep one undo step per burst
    const key = r.type + ':' + (r.id || (r.element && r.element.id) || ''), now = Date.now();
    if (this.last && now - this.last.t < 300) { this.last.t = now; return; } // one gesture (e.g. dragging a group moves several things) = one step
    if (this.last && this.last.key === key && now - this.last.t < 1500 && (r.type === 'elementUpsert' || r.type === 'moveWorker')) { this.last.t = now; return; }
    this.undoStack.push({ label: LABELS[r.type], state: this.snap() }); if (this.undoStack.length > MAX) this.undoStack.shift();
    this.redoStack = []; this.last = { key, t: now };
  }
  // Everything fn changes becomes ONE undo step (an assistant request can move many things). Nothing changed = no step.
  group(label, fn) {
    const shape = (s) => JSON.stringify([s.elements, s.links, s.boards, s.workers.map((m) => ['id', 'name', 'x', 'y', 'w', 'h', 'boardId', 'colorIndex', 'view', 'style'].map((k) => m[k]))]);
    const state = this.snap(); this.grouped = true;
    try { fn(); } finally { this.grouped = false; }
    if (shape(this.snap()) === shape(state)) return false;
    this.undoStack.push({ label, state }); if (this.undoStack.length > MAX) this.undoStack.shift();
    this.redoStack = []; this.last = null; return true;
  }
  undo() { return this.step(this.undoStack, this.redoStack, 'Undid'); }
  redo() { return this.step(this.redoStack, this.undoStack, 'Redid'); }
  step(from, to, verb) {
    const e = from.pop(); if (!e) return verb === 'Undid' ? 'Nothing to undo' : 'Nothing to redo';
    to.push({ label: e.label, state: this.snap() }); this.last = null;
    const had = this.core.boards.map((b) => b.id);
    this.restore(e.state);
    // a canvas this step takes away (undoing "New canvas" or "Insert canvas") is deleted for the account too, or the next
    // sync would bring it straight back; one it brings back runs on this computer again, so it is saved again
    const h = this.core.handoff;
    if (h) {
      for (const id of had) if (!this.core.boards.some((b) => b.id === id) && h.isMine(id)) { this.core.canvasSync.onBoardDelete(id); h.onBoardDelete(id); }
      for (const b of this.core.boards) if (!had.includes(b.id) && !h.hosts[b.id]) { h.onBoardCreate(b.id); h.gain(b.id); }
    }
    return verb + ': ' + e.label;
  }
  restore(s) {
    const c = this.core; this.restoring = true;
    try {
      // cards: take the snapshot, but keep the newest agent-written contents of cards that still exist
      const now = new Map(c.elements.map((e) => [e.id, e]));
      c.elements = s.elements.map((e) => { const cur = now.get(e.id); if (cur && (e.kind === 'figure' || e.kind === 'chart' || e.kind === 'file')) e.data = cur.data; return e; });
      // a clock's countdown is never undone (that could set it off twice); one brought back by undo comes back stopped
      for (const e of c.elements) if (e.kind === 'clock') { const cur = now.get(e.id), t = (e.config && e.config.targets) || []; e.config = cur ? { ...cur.config, targets: t } : { ...e.config, endsAt: 0, pending: [] }; }
      c.links = (s.links || []).map((l) => ({ ...l, kind: 'colleague' })); c.boards = s.boards.length ? s.boards : c.boards;
      if (!c.boards.some((b) => b.id === c.activeBoard)) c.activeBoard = c.boards[0].id;
      delete c.boards.find((b) => b.id === c.activeBoard).closed; // the canvas on screen keeps its tab
      // workers: close ones that didn't exist, bring back closed ones (their conversation resumes), restore layout of the rest
      const want = new Map(s.workers.map((m) => [m.id, m]));
      for (const w of [...c.workers]) if (!want.has(w.m.id)) { w.stop(); c.workers = c.workers.filter((x) => x !== w); }
      for (const m of s.workers) {
        const w = c.find(m.id);
        if (!w) { c.reviveWorker(m); continue; }
        for (const k of ['name', 'x', 'y', 'w', 'h', 'boardId', 'colorIndex', 'view', 'auth', 'repo']) if (m[k] !== undefined) w.m[k] = m[k];
        if (m.style) w.m.style = clone(m.style); else delete w.m.style; // no style then means none now
      }
      c.workers.sort((a, b) => s.workers.findIndex((m) => m.id === a.m.id) - s.workers.findIndex((m) => m.id === b.m.id));
    } finally { this.restoring = false; }
  }
  state() { return { canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0, undoLabel: (this.undoStack[this.undoStack.length - 1] || {}).label || '', redoLabel: (this.redoStack[this.redoStack.length - 1] || {}).label || '' }; }
}
module.exports = { History };
