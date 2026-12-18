// Asterris nested canvases: a "canvas" node on one canvas shows another one (element kind 'canvas', config.board). Nothing is
// moved or copied, the node only points: a canvas may appear in several others, deleting a node removes only the node, and a
// canvas never contains itself, directly or through others. A worker linked to a node (or in a group box linked to it) can see
// that canvas, message its workers and add cards to it: one level down only, and it can never delete anything there.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const KIND = 'canvas', NODE_W = 420, NODE_H = 300, TEXT = 600;
const CARD = { figure: [360, 300], note: [260, 200], data: [480, 300], browser: [760, 520] }; // what a worker may add
const READ = { note: 1, data: 1, figure: 1, chart: 1, file: 1 }; // card contents a linked worker can read
const on = (x) => x || 'main';
const uid = () => crypto.randomUUID().replace(/-/g, '');
const targetOf = (e) => (e && e.kind === KIND && e.config && typeof e.config.board === 'string' ? e.config.board : '');
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };

// does canvas `from` show canvas `to`, itself or through the canvases inside it? (safe on data that already has a loop)
function shows(elements, from, to) {
  const seen = new Set(), todo = [from];
  while (todo.length) {
    const b = todo.pop(); if (seen.has(b)) continue; seen.add(b);
    for (const e of elements) {
      const t = targetOf(e); if (!t || on(e.boardId) !== b) continue;
      if (t === to) return true;
      todo.push(t);
    }
  }
  return false;
}
const canShow = (elements, host, target) => !!target && target !== host && !shows(elements, target, host);

class Canvases {
  constructor(core) { this.core = core; this.written = new Map(); } // worker id -> what its canvases.json says
  board(id) { return this.core.boards.find((b) => b.id === id) || null; }
  nameOf(id) { const b = this.board(on(id)); return b ? b.name : ''; }
  ids(name) { const k = String(name).trim().toLowerCase(); return new Set(this.core.boards.filter((b) => b.id.toLowerCase() === k || String(b.name).toLowerCase() === k).map((b) => b.id)); }
  // a loop can still arrive from outside: two computers can each add one half before they have heard of the other
  looped(e) { return !!targetOf(e) && !canShow(this.core.elements, on(e.boardId), targetOf(e)); }
  // '' when canvas b runs on this computer, else why its workers can't be reached from here
  away(b) {
    const h = this.core.handoff; b = on(b);
    if (!h || h.isMine(b) || (!h.hosts[b] && !h.active())) return '';
    const host = h.hosts[b];
    if (!host) return 'It isn’t known yet which computer runs it.';
    if (host.released) return `It was handed off from ${host.name || 'another computer'} and isn’t running anywhere.`;
    const name = host.name || 'another computer', row = h.rows[b];
    return row && !h.online(row) ? `It runs on ${name}, which is offline.` : `It runs on ${name}.`;
  }

  /* ---------- who may do what ---------- */
  // the canvases worker w can see: those shown by a node on its own canvas that it, or a group box it is in, is linked to
  accessOf(w) {
    const c = this.core, here = on(w.m.boardId), out = new Map(); let groups = null;
    for (const e of c.elements) {
      if (e.kind !== KIND || on(e.boardId) !== here) continue;
      const targets = (e.config && e.config.targets) || []; if (!targets.length) continue;
      groups = groups || c.hub.groupOf(w).map((g) => g.id);
      if (!targets.some((t) => t === w.m.id || groups.includes(t)) || this.looped(e)) continue;
      const board = this.board(targetOf(e)); if (board) out.set(board.id, board);
    }
    return [...out.values()];
  }
  // x wrote to w from a canvas that shows w's (and still does): w may answer, without seeing anything of x's canvas
  mayReply(w, x) { return (w.m.replyTo || []).includes(x.m.id) && this.accessOf(x).some((b) => b.id === on(w.m.boardId)); }
  // may w message x although they aren't linked?
  mayMessage(w, x) {
    const b = on(x.m.boardId); if (b === on(w.m.boardId)) return false;
    return this.accessOf(w).some((y) => y.id === b) || this.mayReply(w, x);
  }
  heard(r, from) {
    const list = r.m.replyTo || []; if (list.includes(from.m.id)) return;
    r.m.replyTo = [...list, from.m.id].slice(-20); this.core.save();
  }

  /* ---------- what a linked worker is told ---------- */
  introExtra(w) {
    const list = this.accessOf(w); if (!list.length) return '';
    const many = list.length > 1, it = many ? 'them' : 'it';
    return `\nThe user linked you to ${many ? 'other canvases' : 'another canvas'} inside yours: ${list.map((b) => `"${b.name}"`).join(', ')}. ` +
      `${path.join(w.busDir, 'canvases.json')} lists what is on ${it} and whether ${many ? 'they run' : 'it runs'} on this computer; read it when you need it. ` +
      `To message a worker there, add "canvas" to the message: {"canvas":"<canvas name>","to":"<worker name>","text":"..."}. ` +
      `To add a card there, write new-<anything>.json into your figures folder with "canvas":"<canvas name>" in it; change a card you added by writing <its id>.json, again with "canvas". ` +
      `You can't delete or change anything else there, and you can't see canvases nested inside ${it}.`;
  }
  view(w, board) {
    const c = this.core, b = board.id, away = this.away(b);
    const reply = (x) => { const t = [...c.chat(x)].reverse().find((y) => y.role === 'assistant'); return t ? clip(t.text, 240) : undefined; };
    const content = (e) => {
      if (e.kind === 'browser') return (e.config && e.config.url) || undefined;
      if (!READ[e.kind] || e.data == null) return undefined;
      return clip(typeof e.data.text === 'string' ? e.data.text : JSON.stringify(e.data), TEXT);
    };
    return {
      canvas: board.name, id: b, runsHere: !away,
      note: away ? away + ' This is the last saved copy here: you can’t message its workers or add cards from this computer.' : undefined,
      workers: c.workers.filter((x) => on(x.m.boardId) === b).map((x) => ({ name: x.m.name, agent: x.m.agent || 'claude', state: away ? 'not visible from here' : x.state, lastReply: away ? undefined : reply(x) })),
      cards: c.elements.filter((e) => on(e.boardId) === b && e.kind !== KIND).map((e) => ({ id: e.id, kind: e.kind, title: e.title, addedByYou: (e.config && e.config.from && e.config.from.worker === w.m.id) || undefined, content: content(e) })),
    };
  }
  // every tick: each linked worker's own file of what it can see (rewritten only when something changed)
  poll() {
    for (const w of this.core.workers) {
      const f = path.join(w.busDir, 'canvases.json'), list = this.accessOf(w);
      const text = list.length ? JSON.stringify(list.map((b) => this.view(w, b)), null, 1) : '';
      if (this.written.get(w.m.id) === text) continue;
      try {
        if (text) { fs.mkdirSync(w.busDir, { recursive: true }); fs.writeFileSync(f, text); } else fs.rmSync(f, { force: true });
        this.written.set(w.m.id, text);
      } catch {}
    }
  }

  /* ---------- cards a worker adds to a canvas it can see ---------- */
  spot(b) { // to the right of everything already there
    const all = [...this.core.workers.filter((w) => on(w.m.boardId) === b).map((w) => w.m), ...this.core.elements.filter((e) => on(e.boardId) === b)];
    return all.length ? { x: Math.round(Math.max(...all.map((o) => (+o.x || 0) + (+o.w || 360))) + 60), y: Math.round(Math.min(...all.map((o) => +o.y || 0))) } : { x: 60, y: 60 };
  }
  // one of the worker's figures files. false = an ordinary one, about the worker's own cards
  cardFile(w, f, o) {
    if (!o || typeof o !== 'object') return false;
    const c = this.core, id = f.slice(0, -5), fresh = f.startsWith('new-'), theirs = (e) => !!(e.config && e.config.from && e.config.from.worker === w.m.id);
    const cur = fresh ? null : c.elements.find((e) => e.id === id && theirs(e));
    if (!cur && o.canvas == null) return false;
    if (cur && on(cur.boardId) === on(w.m.boardId)) return false; // the user has since moved it to the worker's own canvas
    if (!cur && this.ids(o.canvas).has(on(w.m.boardId)) && !this.accessOf(w).some((b) => this.ids(o.canvas).has(b.id))) { delete o.canvas; return false; } // it named its own canvas
    const tell = (text) => { w.queue.push({ kind: 'note', text: '[Asterris] ' + text }); this.core.hub.ev(w, 'msg-fail', text); return true; };
    const list = this.accessOf(w), named = o.canvas != null ? this.ids(o.canvas) : null;
    const board = list.find((b) => (cur ? b.id === on(cur.boardId) : named.has(b.id)));
    if (!board) return tell(`Nothing was ${fresh ? 'added' : 'changed'}: you aren't linked to ${cur ? 'that canvas any more' : `a canvas called "${clip(o.canvas, 60)}"`}.` + (list.length ? ' You can use: ' + list.map((b) => `"${b.name}"`).join(', ') + '.' : ''));
    const away = this.away(board.id); if (away) return tell(`The card was not ${fresh ? 'added to' : 'changed on'} "${board.name}". ${away}`);
    if (!fresh && !cur) return tell(`Card ${clip(id, 60)} is not one you added to "${board.name}" (or it was deleted), so nothing was changed.`);
    const kind = cur ? cur.kind : o.kind === 'chart' ? 'figure' : o.kind || 'figure';
    if (!CARD[kind]) return tell(`You can only add figure, note, data and browser cards; ${f} (kind "${clip(kind, 30)}") was ignored.`);
    const { canvas, ...body } = o, url = kind === 'browser' ? o.url || (o.data && o.data.url) || (o.config && o.config.url) || '' : '';
    // like its own cards: one per kind, so a second new- file of a kind updates the first
    const have = cur || c.elements.find((e) => on(e.boardId) === board.id && e.kind === kind && theirs(e));
    if (have) {
      if (kind === 'browser') { if (url) have.config = { ...have.config, url: c.hub.toUrl(url, w) }; if (o.reload || o.refresh) have.config = { ...have.config, reloadAt: Date.now() }; }
      else have.data = o.data ?? body;
      if (o.title) have.title = String(o.title).slice(0, 200);
      return true;
    }
    const at = this.spot(board.id), config = { from: { worker: w.m.id, name: w.m.name } };
    if (url) config.url = c.hub.toUrl(url, w);
    c.elements.push({ id: uid(), kind, boardId: board.id, title: String(o.title || f.slice(4, -5)).slice(0, 200), x: at.x, y: at.y, w: CARD[kind][0], h: CARD[kind][1], workerId: null, config, data: kind === 'browser' ? null : o.data ?? body });
    c.hub.ev(w, 'task', `Added a ${kind} card to "${board.name}"`);
    return true;
  }

  /* ---------- the user's side ---------- */
  create() {
    const c = this.core; let n = c.boards.length + 1; while (c.boards.some((b) => b.name === 'Canvas ' + n)) n++;
    const b = { id: crypto.randomUUID().slice(0, 8), name: 'Canvas ' + n, x: 0, y: 0, z: 1, closed: true }; // its tab appears when it is opened
    c.boards.push(b); c.handoff.onBoardCreate(b.id); return b;
  }
  handle(r) {
    if (r.type !== 'canvasInsert') return false;
    const c = this.core, host = c.boards.some((b) => b.id === r.board) ? r.board : c.activeBoard, asked = r.canvas ? this.board(r.canvas) : null;
    if (r.canvas && !asked) { c.toast('That canvas isn’t on this computer yet.'); return true; }
    if (asked && !canShow(c.elements, host, asked.id)) { c.toast(asked.id === host ? 'A canvas can’t go inside itself.' : `“${asked.name}” already contains this canvas, so it can’t go inside it.`); return true; }
    c.history.group('Insert canvas', () => {
      const board = asked || this.create();
      c.elements.push({ id: uid(), kind: KIND, boardId: host, title: board.name, x: Math.round(+r.x || 0), y: Math.round(+r.y || 0), w: NODE_W, h: NODE_H, workerId: null, config: { board: board.id, targets: [] }, data: null });
    });
    return true;
  }
  // a card as the window sends it (moved, resized, recoloured): what a node shows and who may use it are the app's to say,
  // and a new node must not make a loop. null = refuse it
  upsert(prev, e) {
    if (e.kind !== KIND && !(prev && prev.kind === KIND)) return e;
    if (prev) { if (prev.kind !== KIND) return null; e.kind = KIND; e.boardId = prev.boardId; e.workerId = null; e.config = { ...(e.config || {}), board: targetOf(prev), targets: (prev.config && prev.config.targets) || [] }; return e; } // a board only changes by moveToBoard, which checks for loops
    e.workerId = null; // a node is linked (config.targets), never fed by a worker
    return canShow(this.core.elements, on(e.boardId), targetOf(e)) ? e : null;
  }
  mayMove(e, board) { return e.kind !== KIND || canShow(this.core.elements.filter((x) => x !== e), board, targetOf(e)); }
  renamed(b) { for (const e of this.core.elements) if (targetOf(e) === b.id && !this.away(e.boardId)) e.title = b.name; }
  // what each canvas node on screen has to say about the canvas it shows
  state(elements) {
    const out = {};
    for (const e of elements) if (e.kind === KIND) { const b = this.board(targetOf(e)); out[e.id] = b ? { loop: this.looped(e), away: this.away(b.id) } : { missing: true }; }
    return out;
  }
}
module.exports = { Canvases, KIND, shows, canShow, targetOf };
