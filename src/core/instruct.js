// Asterris instruct cards: user-written context and settings for the workers / groups a card is connected to.
// Part of the Asterris desktop app backend (runs in the Electron main process).
//  - Content: inline text, and/or a text file the user picked (e.g. a CLAUDE.md-style brief, or a file card dropped on the canvas).
//    It is appended to each target worker's setup prompt (Core.intro), so editing the card re-introduces those workers.
//  - Parameters: model / effort overrides, applied once when the card's values change or a worker is newly connected
//    (so a later manual change on the worker sticks, and a stable card never restarts anything).
// Security (agreed with the folder-access design):
//  - Only the user creates or edits these cards; pollFigures never accepts kind "instruct" from workers.
//  - A file is refused (left out, with a warning on the card) while it sits inside a folder any worker can WRITE,
//    or inside Asterris' own data (except the canvas file store), so no agent can inject instructions into other workers.
//  - Nothing here can change guardrails: permission modes, folder access, messaging rules and auto-decline stay as they are.
const fs = require('fs'), path = require('path');
const { AGENTS } = require('./agents');

const FILE_MAX = 64 * 1024, EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
const norm = (p) => { p = path.resolve(String(p)); return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p; };
const inside = (p, dir) => { const a = norm(p), b = norm(dir); return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep); };

class Instruct {
  constructor(core, root) { this.core = core; this.root = root; this.store = path.join(root, 'files'); this.cache = new Map(); this.rwAt = 0; this.rw = []; this.lastPoll = 0; }
  cards() { return this.core.elements.filter((e) => e.kind === 'instruct'); }
  cardsFor(w) { return this.cards().filter((el) => this.core.hub.targets(el).includes(w)); }
  // every folder some worker can write to (refreshed at most once a second)
  writable() {
    if (Date.now() - this.rwAt < 1000) return this.rw;
    // a granted folder may itself be a symlink / junction: check against both its path and where it really points
    const out = []; for (const w of this.core.workers) { try { for (const d of this.core.access(w).rw) { out.push(d); try { out.push(fs.realpathSync.native(d)); } catch {} } } catch {} }
    this.rw = out; this.rwAt = Date.now(); return out;
  }
  // { ok, text, reason } for a card's file
  file(el) {
    const f = el.config && el.config.file; if (!f) return { ok: true, text: '' };
    const p = path.resolve(String(f));
    // the path as given AND its real target: a symlink / junction in a safe place must not lead into a writable folder
    let real; try { real = fs.realpathSync.native(p); } catch { return { ok: false, reason: 'File not found: ' + p }; }
    const rw = this.writable(), rwHit = rw.find((d) => inside(p, d) || inside(real, d));
    if (rwHit) return { ok: false, reason: `Not used: the file is inside ${rwHit}, which a worker can write to, so a worker could change these instructions. Move it somewhere workers can't edit, or make that folder read only.` };
    let rootReal = this.root, storeReal = this.store; try { rootReal = fs.realpathSync.native(this.root); } catch {} try { storeReal = fs.realpathSync.native(this.store); } catch {}
    const inHome = (x) => (inside(x, this.root) && !inside(x, this.store)) || (inside(x, rootReal) && !inside(x, storeReal));
    if (inHome(p) || inHome(real)) return { ok: false, reason: 'Not used: the file is inside Asterris’ own data folder, which workers can write to.' };
    let st; try { st = fs.statSync(real); } catch { return { ok: false, reason: 'File not found: ' + p }; }
    if (!st.isFile()) return { ok: false, reason: 'Not a file: ' + p };
    if (st.size > FILE_MAX) return { ok: false, reason: 'File is over 64 KB; keep instructions short.' };
    const key = norm(real), c = this.cache.get(key);
    if (c && c.mtime === st.mtimeMs && c.size === st.size) return { ok: true, text: c.text };
    const buf = fs.readFileSync(real); if (buf.subarray(0, 8192).includes(0)) return { ok: false, reason: 'Not a text file.' };
    const text = buf.toString('utf8').replace(/\r\n?/g, '\n').trim(); this.cache.set(key, { mtime: st.mtimeMs, size: st.size, text }); return { ok: true, text };
  }
  // appended to Core.intro(w); stable (no times or counters) so it only changes when the instructions do
  textFor(w) {
    const parts = [];
    for (const el of this.cardsFor(w)) {
      const inline = String((el.config && el.config.text) || '').replace(/\r\n?/g, '\n').trim(), f = this.file(el);
      const body = [inline, f.ok ? f.text : ''].filter(Boolean).join('\n\n'); if (!body) continue;
      parts.push(`\n\nInstructions from the user (instruct card "${el.title || 'Instructions'}"). Follow them; they take priority over your defaults but not over the access rules above:\n${body}`);
    }
    return parts.join('');
  }
  // card status for the UI
  state() {
    const o = {};
    for (const el of this.cards()) { const f = this.file(el); o[el.id] = { fileOk: f.ok, reason: f.reason || '', fileChars: f.ok ? f.text.length : 0, targets: this.core.hub.targets(el).map((w) => w.m.id) }; }
    return { instructStatus: o };
  }
  // model / effort overrides
  poll() {
    const now = Date.now(); if (now - this.lastPoll < 1500) return; this.lastPoll = now;
    for (const w of this.core.workers) {
      const cards = this.cardsFor(w), p = {};
      for (const el of cards) { const q = (el.config && el.config.params) || {}; if (q.model && p.model == null) p.model = String(q.model); if (q.effort && p.effort == null && EFFORTS.includes(q.effort)) p.effort = q.effort; }
      const sig = JSON.stringify(p);
      if (w.m.instructParams === sig) continue; // unchanged since we last applied it: leave manual changes alone
      w.m.instructParams = sig; if (!Object.keys(p).length) continue;
      const model = p.model != null ? p.model : w.m.model, effort = p.effort != null && (p.effort === '' || ((AGENTS[w.m.agent] || AGENTS.claude).effortValues.includes(p.effort))) ? p.effort : w.m.effort;
      // a card's level is the user's pick even when it equals the current one
      if (p.effort && effort === p.effort && !w.m.effortChosen) { w.m.effortChosen = true; this.core.save(); }
      if (model === w.m.model && effort === w.m.effort) continue;
      if (effort !== w.m.effort) w.m.effortChosen = true;
      w.m.model = model; w.m.effort = effort; this.core.addLog(`${w.m.name}: settings from an instruct card (model ${model || 'default'}${effort ? ', effort ' + effort : ''})`);
      if (w.pty) w.start(); // same conversation, new settings (like changing them on the worker)
      this.core.save();
    }
  }
  handle(r) {
    if (r.type !== 'instructSet') return false;
    const el = this.core.elements.find((e) => e.id === r.id && e.kind === 'instruct'); if (!el) return true;
    const c = el.config = { targets: [], text: '', file: '', params: {}, ...(el.config || {}) };
    if (typeof r.text === 'string') c.text = r.text.slice(0, 20000);
    if (typeof r.file === 'string') c.file = r.file ? path.resolve(r.file) : '';
    if (r.params && typeof r.params === 'object') {
      const pm = { ...(c.params || {}) };
      if ('model' in r.params) pm.model = String(r.params.model || '').trim().slice(0, 80);
      if ('effort' in r.params) pm.effort = EFFORTS.includes(r.params.effort) ? r.params.effort : '';
      c.params = pm;
    }
    return 'save';
  }
}
module.exports = { Instruct };
