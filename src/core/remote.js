// Asterris remote canvases: a canvas lives on the computer it runs on (the host), and your other computers are windows
// onto it. The host streams everything on that canvas; every action taken on another computer is carried out on the host.
// Nothing about the canvas is decided or saved on the viewing computer. Only where you look (pan, zoom, open tabs, theme)
// stays local. The window carries the messages (ui/remote.js): directly between the two computers when it can, else over
// a private Supabase Realtime channel.
//  - Host: only sends while someone is watching, only accepts actions when "Allow remote control" is on.
//  - Viewer: its window gets the host's data in place of its own copy; actions must be acknowledged by the host.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { pathToFileURL } = require('url');
const VERSION = require('../../package.json').version;
// versions before 0.2.8 send no version at all, so '' counts as older
const older = (v) => { if (!v) return true; const c = require('../version').cmp(v, VERSION); return c === null ? true : c < 0; };

const PLANS = { plus: 1, advanced: 1, premium: 1, premium_max: 1 }; // plans with remote control (the database enforces it too)
const WATCH_RETRY = 2500, WATCH_EVERY = 8000, WATCH_TTL = 25000, ALIVE_MS = 4000, STALE_MS = 15000;
const CMD_RETRY = 3000, CMD_TIMEOUT = 10000, RETRY_MAX = 200000;
const CHUNK = 60000; // characters per message (Realtime limits one to 256 KB, and one character can take 4 bytes)
const PARTS_MAX = 2000, FIRST_TURNS = 60, KEEP_TURNS = 120;
const UPLOAD_DIRECT = 40e6, UPLOAD_RELAYED = 4e6; // base64 characters: files sent to the host
const FILE_DIRECT = 25 << 20, FILE_RELAYED = 3 << 20; // bytes: files fetched from the host for file cards

const set = (s) => Object.fromEntries(s.split(' ').map((k) => [k, 1]));
// what another computer may do to a canvas. Never settings, API keys, sign-in, installs or anything else about the host.
const FORWARD = set('send choose input restart sendNow chatOlder attach setTermView termAttach termResize setAgent closeWorker rename newWorker setColor setStyle moveWorker link unlink setView elementUpsert elementDelete targetToggle folderMode folderPath listDir folderLs explorerFolderNode codeOpen codeSave codeReload codeText diffGet diffSnapshot gitRefresh instructSet figureFreeze dropFiles chatSend undo redo boardRename boardDelete folderStatsReset outsideReset moveToBoard notifyReply notifyRead chatPeek chatDirect canvasInsert clock assistantMode');
const NO_ACK = set('chatPeek input termResize termAttach codeText folderStatsReset outsideReset'); // frequent, and harmless to lose
const REPLIES = set('chatPeek toast chatOlder attached dirList folderLs diffData codeSaved codeDisk codeFocus term termSnap'); // what a host may send back to a window

const pick = (o, keys) => { const out = {}; for (const k of keys) if (o && o[k] !== undefined) out[k] = o[k]; return out; };

class Remote {
  constructor(core, root) {
    this.core = core; this.cache = path.join(root, 'remote-files'); this.connected = false; this.direct = new Set(); this.ctx = null;
    this.watchers = new Map(); // host: board -> Map(viewer device -> expiry)
    this.sent = new Map(); // host: board -> { seq, at, keys: Map(key -> text), chats: Map }
    this.done = new Map(); // host: command id -> the acknowledgement already sent (a retried command runs once)
    this.tokens = new Map(); this.token = 0; // host: our request id -> { to, reqId } for answers that arrive later
    this.terms = new Map(); this.termTimer = 0; // host: terminal output waiting to be sent
    this.mirror = new Map(); // viewer: board -> { seq, at, host, keys: Map, chats: Map }
    this.asked = new Map(); // viewer: board -> { first, last }
    this.refused = new Map(); // viewer: board -> why the host said no
    this.pending = new Map(); // viewer: command id -> { msg, to, at, tried, r, wait }
    this.wanted = new Map(); // viewer: file card id -> when it was last asked for
    this.parts = new Map(); this.toldAt = 0;
    this.versions = new Map(); // other computer -> the Asterris version it sends
  }
  me() { return this.core.handoff.device.id; }
  bid(x) { return this.core.handoff.board(x); }
  available() { const h = this.core.handoff; return !!(h.active() && PLANS[h.cloud.plan]); }
  allowed() { return this.available() && !!this.core.settings.remoteControl; }
  hostOf(b) { const h = this.core.handoff.hosts[b]; return h && !h.released && h.device && h.device !== this.me() ? h : null; }
  fresh(b) { const m = this.mirror.get(b), h = this.hostOf(b); return m && h && m.host === h.device && Date.now() - m.at < STALE_MS ? m : null; }

  /* ---------- transport ---------- */
  send(to, msg) {
    if (!this.connected) return;
    const full = { ...msg, from: this.me(), to: [].concat(to), v: VERSION }, json = JSON.stringify(full);
    if (json.length <= CHUNK) { this.core.emit({ type: 'remoteOut', msg: full }); return; }
    const id = crypto.randomUUID(), n = Math.ceil(json.length / CHUNK);
    for (let i = 0; i < n; i++) this.core.emit({ type: 'remoteOut', msg: { from: full.from, to: full.to, part: { id, i, n, d: json.slice(i * CHUNK, (i + 1) * CHUNK) } } });
  }
  setConnected(on) {
    this.connected = !!on; this.core.lastJson = ''; this.asked.clear();
    if (!on) { this.mirror.clear(); this.sent.clear(); this.watchers.clear(); this.parts.clear(); this.direct.clear(); this.terms.clear(); this.versions.clear(); }
    else this.core.emit({ type: 'remoteSelf', id: this.me() });
  }
  setDirect(ids) { this.direct = new Set([].concat(ids || [])); this.core.lastJson = ''; }
  receive(msg) {
    if (!msg || !Array.isArray(msg.to) || !(msg.to.includes(this.me()) || msg.to.includes('*')) || msg.from === this.me()) return;
    if (msg.part) {
      const p = msg.part; if (!(p.n > 0 && p.n <= PARTS_MAX && p.i >= 0 && p.i < p.n)) return;
      for (const [k, v] of this.parts) if (Date.now() - v.at > 30000) this.parts.delete(k);
      const e = this.parts.get(p.id) || { got: 0, d: new Array(p.n) }; this.parts.set(p.id, e); e.at = Date.now();
      if (e.d[p.i] == null) { e.d[p.i] = String(p.d); e.got++; }
      if (e.got < e.d.length) return; this.parts.delete(p.id);
      try { msg = JSON.parse(e.d.join('')); } catch { return; }
    }
    this.versions.set(msg.from, String(msg.v || ''));
    const fromHost = () => { const h = this.hostOf(msg.board); return !!h && h.device === msg.from; };
    switch (msg.t) {
      case 'watch': this.onWatch(msg); break;
      case 'state': this.onState(msg); break;
      case 'refused': if (fromHost()) { this.refused.set(msg.board, msg.reason); this.mirror.delete(msg.board); this.core.lastJson = ''; } break;
      case 'cmd': this.onCommand(msg); break;
      case 'ack': this.onAck(msg); break;
      case 'ev': if (msg.ev && REPLIES[msg.ev.type] && this.isHost(msg.from)) this.core.emit(msg.ev); break;
      case 'fetch': this.onFetch(msg); break;
      case 'file': if (fromHost()) this.onFile(msg); break;
      case 'canvas': this.core.canvasSync.soon(); break; // another computer saved canvas changes: fetch them now
    }
  }
  isHost(device) { return Object.keys(this.core.handoff.hosts).some((b) => { const h = this.hostOf(b); return h && h.device === device; }); }

  /* ---------- host: stream the canvas ---------- */
  onWatch(msg) {
    const b = String(msg.board || '');
    if (!this.core.handoff.isMine(b)) return;
    if (!this.allowed()) { this.send(msg.from, { t: 'refused', board: b, reason: 'off' }); return; }
    const m = this.watchers.get(b) || new Map(); this.watchers.set(b, m);
    if (msg.full || !m.has(msg.from)) this.sent.delete(b); // a new or out-of-step viewer: send everything again
    m.set(msg.from, Date.now() + WATCH_TTL); this.core.lastJson = '';
  }
  // canvas b as this computer's window shows it, split into pieces so only what changed is sent
  canvas(s, b) {
    const c = this.core, on = (x) => this.bid(x) === b, keys = {}, chats = {};
    const ws = s.workers.filter((w) => on(w.board)), els = s.elements.filter((e) => on(e.boardId));
    const wids = ws.map((w) => w.id), eids = els.map((e) => e.id), mine = new Set(wids), all = wids.concat(eids);
    for (const w of ws) {
      const { chat, last, out, ...rest } = w;
      keys['w:' + w.id] = { ...rest, out: w.noChat || !(chat && chat.length) ? out : '' }; // the screen as text is only shown without a chat
      chats[w.id] = { sid: w.sessionId, turns: chat || [] };
    }
    for (const e of els) keys['e:' + e.id] = e;
    const board = c.boards.find((x) => x.id === b), git = s.git || {}, byWorker = pick(git.byWorker, wids), byFolder = pick(git.byFolder, eids);
    const roots = [...new Set([...Object.values(byWorker), ...Object.values(byFolder)])];
    keys.name = board ? board.name : '';
    keys.order = { workers: wids, elements: eids };
    keys.links = s.links.filter((l) => mine.has(l.from) && mine.has(l.to));
    keys.groups = pick(s.groups, eids);
    keys.events = (s.events || []).filter((e) => mine.has(e.wid)).slice(-150);
    keys.git = { byWorker, byFolder, repos: pick(git.repos, roots) };
    keys.diffs = pick(s.diffs, roots);
    keys.folderStats = pick(s.folderStats, all); keys.outsideAccess = pick(s.outsideAccess, all); keys.instructStatus = pick(s.instructStatus, eids);
    const prev = c.activeBoard; c.activeBoard = b; keys.assistant = c.assistant.state(); c.activeBoard = prev; // its conversation about this canvas
    keys.machine = { history: s.history, agents: s.agents, agentInstalls: s.agentInstalls, apiKeys: s.apiKeys, assistantMode: c.settings.assistantMode || 'busy' }; // what the menus offer
    return { keys, chats };
  }
  // called on every core tick with the state the window is about to get
  publish(s) {
    const now = Date.now();
    for (const [b, viewers] of this.watchers) {
      for (const [d, until] of viewers) if (until < now) viewers.delete(d);
      const stop = !this.core.handoff.isMine(b) ? 'moved' : !this.allowed() ? 'off' : '';
      if (stop && viewers.size) this.send([...viewers.keys()], { t: 'refused', board: b, reason: stop });
      if (stop || !viewers.size) { this.watchers.delete(b); this.sent.delete(b); continue; }
      let st = this.sent.get(b); const full = !st; if (!st) { st = { seq: 0, at: 0, keys: new Map(), chats: new Map() }; this.sent.set(b, st); }
      const { keys, chats } = this.canvas(s, b), put = {}, add = {}, del = []; let n = 0;
      for (const [k, v] of Object.entries(keys)) { const text = JSON.stringify(v) || 'null'; if (st.keys.get(k) !== text) { st.keys.set(k, text); put[k] = v === undefined ? null : v; n++; } }
      for (const k of [...st.keys.keys()]) if (!(k in keys)) { st.keys.delete(k); del.push(k); n++; }
      for (const [id, ch] of Object.entries(chats)) {
        const last = ch.turns.length ? ch.turns[ch.turns.length - 1].i : -1, p = st.chats.get(id), again = !p || p.sid !== ch.sid || last < p.last;
        if (!again && last === p.last) continue;
        add[id] = { full: again, turns: again ? ch.turns.slice(-FIRST_TURNS) : ch.turns.filter((t) => t.i > p.last) }; n++;
        st.chats.set(id, { sid: ch.sid, last });
      }
      if (!full && !n && now - st.at < ALIVE_MS) continue;
      st.at = now; this.send([...viewers.keys()], { t: 'state', board: b, seq: ++st.seq, full, put, del, chats: add });
    }
  }
  // which canvas a worker or card is on: as the host shows it, else as this computer knows it
  idBoard(id) {
    if (!id) return '';
    for (const [b, m] of this.mirror) if (m.keys.has('w:' + id) || m.keys.has('e:' + id)) return b;
    const w = this.core.find(id); if (w) return this.bid(w.m.boardId);
    const e = this.core.elements.find((x) => x.id === id); return e ? this.bid(e.boardId) : '';
  }
  viewersOf(id) { const v = this.watchers.get(this.idBoard(id)); return v ? [...v.keys()] : []; }
  // Every message the backend sends its own window passes here. Returns true when it belongs to another computer instead.
  intercept(m) {
    const t = m.type;
    if (t === 'term' || t === 'termSnap') { this.relayTerm(m); return false; }
    if (!REPLIES[t]) return false;
    if (m.reqId != null && this.tokens.has(m.reqId)) { const k = this.tokens.get(m.reqId); this.tokens.delete(m.reqId); this.send(k.to, { t: 'ev', ev: { ...m, reqId: k.reqId } }); return true; }
    if (this.ctx) { this.send(this.ctx.to, { t: 'ev', ev: m }); return true; } // the answer to something another computer did
    if (t === 'codeSaved' || t === 'codeDisk') { const v = this.viewersOf(m.id); if (v.length) this.send(v, { t: 'ev', ev: m }); }
    return false;
  }
  relayTerm(m) {
    const v = this.viewersOf(m.id); if (!v.length) return;
    if (m.type === 'termSnap') { this.terms.delete(m.id); this.send(v, { t: 'ev', ev: m }); return; }
    this.terms.set(m.id, (this.terms.get(m.id) || '') + m.d);
    if (!this.termTimer) this.termTimer = setTimeout(() => {
      this.termTimer = 0; const all = [...this.terms]; this.terms.clear();
      for (const [id, d] of all) { const to = this.viewersOf(id); if (to.length) this.send(to, { t: 'ev', ev: { type: 'term', id, d } }); }
    }, v.every((d) => this.direct.has(d)) ? 40 : 250);
  }

  /* ---------- host: carry out another computer's actions ---------- */
  onCommand(msg) {
    if (this.done.has(msg.id)) { this.send(msg.from, this.done.get(msg.id)); return; }
    let error = '';
    try { error = this.run(msg) || ''; } catch (e) { error = e.message; }
    const ack = { t: 'ack', id: msg.id, ok: !error, error };
    this.done.set(msg.id, ack); if (this.done.size > 500) this.done.delete(this.done.keys().next().value);
    this.send(msg.from, ack);
  }
  // returns why it couldn't, or nothing
  run(msg) {
    const c = this.core, here = c.handoff.device.name, b = String(msg.board || ''), r = msg.msg && { ...msg.msg };
    if (!this.allowed()) return `Remote control is off on ${here}.`;
    if (!c.handoff.isMine(b) || !c.boards.some((x) => x.id === b)) return `${here} isn’t running that canvas any more.`;
    if (!r || !FORWARD[r.type]) return 'This computer doesn’t know that action. Update Asterris on it.';
    // everything it names must be on that canvas
    const ids = [r.from, r.to, r.target, r.folder, r.element && r.element.id, r.type === 'boardRename' || r.type === 'boardDelete' ? '' : r.id].concat((r.ids || []).map((k) => String(k).slice(2)));
    for (const id of ids) { const x = id && this.idBoard(id); if (x && x !== b) return 'That is on a different canvas.'; }
    if (r.type === 'boardRename' || r.type === 'boardDelete') r.id = b;
    if (r.board !== undefined && r.type !== 'moveToBoard') r.board = b;
    if (r.type === 'moveToBoard' && !c.handoff.isMine(r.board)) return `Both canvases have to be on ${here}.`;
    if (r.type === 'elementUpsert') {
      if (!r.element || !r.element.id) return 'Nothing to save.';
      const cur = c.elements.find((e) => e.id === r.element.id), el = { ...r.element, boardId: b };
      if (el.kind === 'file') el.config = { ...(el.config || {}), ...pick((cur && cur.config) || {}, ['url', 'stored', 'originalPath']) }; // where the file is, is ours to say
      r.element = el;
    }
    if (r.type === 'dropFiles') r.files = (Array.isArray(r.files) ? r.files : []).map((f) => ({ name: f.name, mime: f.mime, size: f.size, data: f.data }));
    const w = r.id ? c.find(r.id) : null, name = String(msg.name || 'another computer').slice(0, 60);
    if (r.type === 'assistantMode') { // the one setting another device may change: the rest of the settings stay closed to it
      if (!['away', 'busy', 'work'].includes(r.mode)) return 'That is not a mode.';
      r.type = 'settings'; r.value = { assistantMode: r.mode };
    }
    if (r.type === 'send') {
      if (!w || !w.pty) return `${w ? w.m.name : 'That worker'} isn’t running on ${here}.`;
      c.addLog(`${w.m.name}: message from ${name}`);
    }
    if (r.type === 'chatDirect') {
      const to = c.find(r.worker);
      if (!to || this.bid(to.m.boardId) !== b) return 'That worker is no longer on this canvas.';
      if (!to.pty) return `${to.m.name} isn’t running on ${here}.`;
      c.addLog(`${to.m.name}: message from ${name}`);
    }
    if (r.type === 'choose') {
      const d = w && w.pty && c.dialog(w.screenText(), false), o = d && d.options[+r.index];
      if (!o || o.label !== msg.label) return 'That question changed before your answer arrived.';
      c.addLog(`${w.m.name}: answered from ${name}`);
    }
    if (r.type === 'codeSave') { // saving without a place would open a file dialog on this computer's screen
      const el = c.code.el(r.id);
      if (el && (r.as || !(el.config && el.config.path)) && !(!r.as && c.code.folderOf(el))) { this.send(msg.from, { t: 'ev', ev: { type: 'codeSaved', id: el.id, error: 'Connect this code window to a folder node first, then save.' } }); return; }
    }
    if (r.reqId != null) { const mine = 'rv' + ++this.token; this.tokens.set(mine, { to: msg.from, reqId: r.reqId }); r.reqId = mine; if (this.tokens.size > 300) this.tokens.delete(this.tokens.keys().next().value); }
    // do it as if that canvas were the one open here, without changing what this computer's own window shows
    if (r.type === 'newWorker') r.keepDefault = true; // choosing an agent from elsewhere doesn't change this computer's default
    const board = c.activeBoard, selected = c.selected;
    this.ctx = { to: msg.from }; c.activeBoard = b;
    try { c.handle(r); }
    finally {
      if (c.boards.some((x) => x.id === board)) c.activeBoard = board;
      c.selected = selected; this.ctx = null; c.lastJson = '';
      if (!NO_ACK[r.type] || r.type === 'codeText') c.save();
      c.tick();
    }
  }
  onFetch(msg) {
    const b = String(msg.board || '');
    if (!this.allowed() || !this.core.handoff.isMine(b)) return;
    const e = this.core.elements.find((x) => x.id === msg.id && x.kind === 'file' && this.bid(x.boardId) === b), f = e && e.config && e.config.stored;
    try {
      if (!f || fs.statSync(f).size > (this.direct.has(msg.from) ? FILE_DIRECT : FILE_RELAYED)) return;
      this.send(msg.from, { t: 'file', board: b, id: e.id, data: fs.readFileSync(f).toString('base64') });
    } catch {}
  }

  /* ---------- viewer ---------- */
  // why there is no live view of canvas b ('' when it is live)
  note(b) {
    const h = this.hostOf(b), x = this.core.handoff;
    if (this.fresh(b)) return '';
    if (!h) return 'It isn’t running anywhere right now. Take it over to use it.';
    const name = h.name || 'the other computer';
    if (!x.active()) return 'Sign in with canvas sync to use it from here.';
    if (!this.available()) return 'Using it from here is part of Plus.';
    if (x.syncedAt && !x.rows[b]) return `Your account doesn’t list ${name} as running this canvas. Check both computers are signed in to the same account.`;
    if (this.refused.get(b) === 'off') return `Remote control is off on ${name}. Turn it on there: Settings → Handoff between computers → Allow remote control.`;
    if (x.rows[b] && !x.online(x.rows[b])) return `${name} is offline.`;
    if (!this.connected) return 'Connecting to your account…';
    const a = this.asked.get(b);
    if (a && Date.now() - a.first > STALE_MS) return `${name} isn’t responding. Check that Asterris is open and up to date there.`;
    return `Connecting to ${name}…`;
  }
  onState(msg) {
    const b = msg.board, h = this.hostOf(b); if (!h || h.device !== msg.from) return;
    let m = this.mirror.get(b);
    if (msg.full) { m = { keys: new Map(), chats: new Map() }; this.mirror.set(b, m); }
    else if (!m || m.host !== msg.from || msg.seq !== m.seq + 1) { // missed one: ask for everything again
      this.mirror.delete(b); const a = this.asked.get(b);
      if (!a || Date.now() - a.last > 1000) this.watch(b, h, true);
      return;
    }
    m.seq = msg.seq; m.at = Date.now(); m.host = msg.from; this.refused.delete(b);
    for (const [k, v] of Object.entries(msg.put || {})) m.keys.set(k, v);
    for (const k of msg.del || []) m.keys.delete(k);
    for (const [id, ch] of Object.entries(msg.chats || {})) {
      const old = m.chats.get(id), add = ch.turns || [];
      m.chats.set(id, ch.full || !old ? add : add.length ? old.filter((t) => t.i < add[0].i).concat(add).slice(-KEEP_TURNS) : old);
    }
    const a = this.asked.get(b); if (a) a.first = Date.now();
    this.core.lastJson = '';
  }
  watch(b, h, full) {
    const now = Date.now(), a = this.asked.get(b) || { first: now };
    a.last = now; this.asked.set(b, a); this.send(h.device, { t: 'watch', board: b, full: !!full });
  }
  // the open canvas runs on a computer that needs updating: it sends an older version, or it is online but never answers
  outdated() {
    const b = this.bid(this.core.activeBoard), h = this.hostOf(b), x = this.core.handoff;
    if (!h || x.isMine(b) || !this.connected || !this.available() || this.refused.get(b) === 'off' && !this.versions.has(h.device)) return null;
    const v = this.versions.get(h.device), a = this.asked.get(b), out = { device: h.device, name: h.name || 'the other computer', version: v || '' };
    if (v !== undefined) return older(v) ? { ...out, silent: false } : null;
    return a && Date.now() - a.first > STALE_MS && x.online(x.rows[b]) ? { ...out, silent: true } : null;
  }
  // put the host's canvas into the state this computer's window is about to get
  overlay(s) {
    const x = this.core.handoff, old = this.outdated(); if (old) s.outdatedHost = old;
    for (const board of this.core.boards) {
      const b = board.id; if (x.isMine(b) || !x.hosts[b]) continue;
      const host = x.hosts[b].name || 'another computer', m = this.fresh(b), on = (id) => this.bid(id) === b;
      if (this.bid(s.activeBoard) === b) s.remoteStatus = { board: b, host, live: !!m, note: m ? '' : this.note(b) }; // said on screen, not only in tooltips
      if (!m) { const note = this.note(b); for (const w of s.workers) if (on(w.board)) w.remote = { host, live: false, note }; continue; }
      const k = (key, other) => (m.keys.has(key) ? m.keys.get(key) : other), order = k('order', { workers: [], elements: [] });
      const local = new Set(s.workers.filter((w) => on(w.board)).map((w) => w.id));
      const workers = order.workers.map((id) => { const w = m.keys.get('w:' + id); return w && { ...w, chat: m.chats.get(id) || [], last: '', remote: { host, live: true, note: '' } }; }).filter(Boolean);
      const elements = order.elements.map((id) => { const e = m.keys.get('e:' + id); return e && this.localFile(b, e); }).filter(Boolean);
      const ids = new Set(order.workers);
      s.workers = s.workers.filter((w) => !on(w.board)).concat(workers);
      s.elements = s.elements.filter((e) => !on(e.boardId)).concat(elements);
      s.links = s.links.filter((l) => !local.has(l.from) && !ids.has(l.from)).concat(k('links', []));
      s.groups = { ...s.groups, ...k('groups', {}) };
      s.events = (s.events || []).filter((e) => !local.has(e.wid) && !ids.has(e.wid)).concat(k('events', []));
      const git = k('git', {}), own = s.git || {};
      s.git = { byWorker: { ...own.byWorker, ...git.byWorker }, byFolder: { ...own.byFolder, ...git.byFolder }, repos: { ...own.repos, ...git.repos } };
      s.diffs = { ...s.diffs, ...k('diffs', {}) };
      for (const key of ['folderStats', 'outsideAccess', 'instructStatus']) s[key] = { ...s[key], ...k(key, {}) };
      s.boards = s.boards.map((y) => (y.id === b && k('name', '') ? { ...y, name: k('name', '') } : y));
      if (this.bid(s.activeBoard) === b) Object.assign(s, k('assistant', {}), k('machine', {}));
    }
  }
  // file cards show a file on the host's disk: fetch a copy to show here
  localFile(b, e) {
    const cfg = e.config; if (e.kind !== 'file' || !cfg || !cfg.stored) return e;
    const f = this.cachePath(e);
    try { if (fs.statSync(f).size === cfg.size) return { ...e, config: { ...cfg, url: pathToFileURL(f).href } }; } catch {}
    const h = this.hostOf(b), at = this.wanted.get(e.id) || 0;
    if (h && cfg.size <= (this.direct.has(h.device) ? FILE_DIRECT : FILE_RELAYED) && Date.now() - at > 60000) { this.wanted.set(e.id, Date.now()); this.send(h.device, { t: 'fetch', board: b, id: e.id }); }
    return { ...e, config: { ...cfg, url: '' } };
  }
  cachePath(e) { return path.join(this.cache, String(e.id).replace(/[^\w-]/g, '') + String(path.extname(String((e.config && e.config.name) || ''))).replace(/[^\w.]/g, '').slice(0, 12)); }
  onFile(msg) {
    const m = this.mirror.get(msg.board), e = m && m.keys.get('e:' + msg.id); if (!e || e.kind !== 'file') return;
    try { fs.mkdirSync(this.cache, { recursive: true }); fs.writeFileSync(this.cachePath(e), Buffer.from(String(msg.data || ''), 'base64')); this.core.lastJson = ''; } catch {}
  }
  tick() {
    const now = Date.now(), b = this.bid(this.core.activeBoard), h = this.hostOf(b);
    for (const k of this.asked.keys()) if (k !== b) this.asked.delete(k);
    if (h && this.connected && this.available()) {
      const a = this.asked.get(b), live = !!this.fresh(b); if (!a || now - a.last > (live ? WATCH_EVERY : WATCH_RETRY)) this.watch(b, h, !live);
    }
    for (const [id, p] of this.pending) {
      if (now - p.at > p.wait) { this.pending.delete(id); this.fail(p.r, `${p.name} didn’t confirm it, so it may not have arrived.`); }
      else if (p.retry && now - p.tried > CMD_RETRY) { p.tried = now; this.send(p.to, p.msg); }
    }
  }
  fail(r, error) {
    // a folder card waits for its answer, so it always gets one; without it the card asked again on every redraw and froze the window
    if (r.type === 'folderLs') { this.core.emit({ type: 'folderLs', reqId: r.reqId, id: r.id, sub: r.sub || '', error, entries: [] }); return; }
    if (r.type === 'send') this.core.emit({ type: 'remoteSend', id: r.id, ref: r.ref, ok: false, error, text: r.text });
    else if (r.type === 'chatDirect') { this.core.emit({ type: 'directFailed', text: r.text }); this.core.toast(error); }
    else if (r.type === 'attach') this.core.emit({ type: 'attached', id: r.id, ref: r.ref, error });
    else if (r.type !== 'chatOlder' && Date.now() - this.toldAt > 3000) { this.toldAt = Date.now(); this.core.toast(error); }
    this.core.lastJson = '';
  }
  onAck(msg) {
    const p = this.pending.get(msg.id); if (!p || p.to !== msg.from) return; this.pending.delete(msg.id);
    if (!msg.ok) this.fail(p.r, msg.error);
    else if (p.r.type === 'send') this.core.emit({ type: 'remoteSend', id: p.r.id, ref: p.r.ref, ok: true });
  }
  // which canvas a window message is about
  target(r) {
    const active = this.bid(this.core.activeBoard);
    if (r.type === 'boardRename' || r.type === 'boardDelete') return r.id;
    if (r.type === 'elementUpsert') return (r.element && (r.element.boardId || this.idBoard(r.element.id))) || active;
    if (r.type === 'moveToBoard') return this.idBoard(String((r.ids || [])[0] || '').slice(2)) || active;
    if (r.type === 'chatSend' || r.type === 'chatPeek' || r.type === 'chatDirect' || r.type === 'notifyReply' && r.board || r.type === 'dropFiles' || r.type === 'codeOpen' || r.type === 'explorerFolderNode' || r.type === 'canvasInsert') return r.board || active;
    if (r.type === 'newWorker' || r.type === 'undo' || r.type === 'redo' || r.type === 'listDir') return active;
    return this.idBoard(r.id || r.from || r.folder) || active;
  }
  // A message from this computer's window. Returns false when it is for this computer; otherwise it has been sent to the
  // host, or the person has been told why it couldn't be.
  route(r) {
    if (this.ctx || !r) return false;
    const x = this.core.handoff;
    if (r.type === 'openFile' || r.type === 'revealFile' || r.type === 'renderFail') {
      const b = this.idBoard(r.id), m = this.fresh(b); if (!b || x.isMine(b) || !x.hosts[b]) return false;
      const e = m && m.keys.get('e:' + r.id);
      if (r.type !== 'renderFail') {
        const f = e && this.cachePath(e);
        if (f && fs.existsSync(f)) { const { shell } = require('electron'); if (r.type === 'openFile') shell.openPath(f); else shell.showItemInFolder(f); }
        else this.core.toast('That file is on the other computer and hasn’t been copied here.');
      }
      return true;
    }
    if (!FORWARD[r.type] || (r.type === 'listDir' && r.local)) return false;
    const b = this.target(r);
    if (r.type === 'moveToBoard' && r.board !== b && (!x.isMine(b) || !x.isMine(r.board)) && (x.hosts[b] || x.hosts[r.board])) {
      const a = this.hostOf(b), z = this.hostOf(r.board);
      if (!(a && z && a.device === z.device)) { this.core.toast('Both canvases have to be on the same computer.'); this.core.lastJson = ''; return true; }
    }
    if (x.isMine(b) || !x.hosts[b]) return false;
    const h = this.hostOf(b), name = (h && h.name) || 'the other computer';
    if (!h || !this.connected || !this.available() || (x.rows[b] && !x.online(x.rows[b])) || this.refused.get(b) === 'off') {
      if (r.type !== 'termAttach' && r.type !== 'termResize') this.fail(r, this.note(b) || 'It can’t be reached right now.');
      return true;
    }
    const msg = { ...r };
    let label;
    if (r.type === 'choose') {
      const m = this.fresh(b), w = m && m.keys.get('w:' + r.id), o = w && w.dialog && w.dialog.options[+r.index];
      if (!o) return true; label = o.label;
    }
    if (r.type === 'dropFiles') { // files dropped here travel as their contents: the host can't see this disk
      msg.files = [];
      for (const f of (Array.isArray(r.files) ? r.files : []).slice(0, 20)) {
        let data = f.data;
        try { if (f.path) { if (fs.statSync(f.path).size > UPLOAD_DIRECT * 0.75) throw new Error('too big'); data = fs.readFileSync(f.path).toString('base64'); } }
        catch { this.core.toast(`Couldn’t send ${f.name}.`); continue; }
        msg.files.push({ name: f.name, mime: f.mime, size: f.size, data });
      }
      if (!msg.files.length) return true;
    }
    const size = r.type === 'attach' ? String(r.data || '').length : (r.type === 'chatSend' || r.type === 'chatDirect') && Array.isArray(r.files) ? r.files.reduce((n, f) => n + String((f && f.data) || '').length, 0) : r.type === 'dropFiles' ? msg.files.reduce((n, f) => n + String(f.data || '').length, 0) : String(r.text || '').length;
    const limit = this.direct.has(h.device) ? UPLOAD_DIRECT : UPLOAD_RELAYED;
    if (size > limit) { this.fail(r, `Too large to send to ${name}${this.direct.has(h.device) ? '' : ' while there is no direct connection'}.`); return true; }
    const id = crypto.randomUUID(), cmd = { t: 'cmd', id, board: b, msg, label, name: x.device.name };
    if (!NO_ACK[r.type]) {
      this.pending.set(id, { msg: cmd, to: h.device, at: Date.now(), tried: Date.now(), name, retry: size < RETRY_MAX, wait: CMD_TIMEOUT + size / 200, r: { type: r.type, id: r.id, ref: r.ref, reqId: r.reqId, sub: r.sub, text: r.type === 'send' || r.type === 'chatDirect' ? r.text : undefined } });
    }
    this.send(h.device, cmd); return true;
  }
}
module.exports = { Remote, PLANS };
