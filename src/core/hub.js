// Asterris hub: groups, agent-to-agent messaging, the activity feed and git/GitHub status for canvas nodes.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), path = require('path'), https = require('https');
const { execFile } = require('child_process');
const { Diffs } = require('./diffs');

const MULTI = ['activity', 'github', 'diff', 'folder', 'instruct', 'code', 'notify', 'canvas', 'clock']; // element kinds that link to many groups/workers
const MAX_EVENTS = 400;

function plain(t) { return String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim(); }
function sentence(t) { const p = plain(t), m = /^(.{15,220}?[.!?])(\s|$)/.exec(p); return m ? m[1] : (p.length > 180 ? p.slice(0, 179) + '…' : p); }
function git(cwd, args) {
  return new Promise((res) => execFile('git', args, { cwd, timeout: 8000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out) => res(e ? null : String(out))));
}
function ghApi(url, token) {
  return new Promise((res) => {
    const headers = { 'user-agent': 'asterris-canvas', accept: 'application/vnd.github+json' };
    if (token) headers.authorization = 'Bearer ' + token;
    const rq = https.get(url, { headers, timeout: 10000 }, (r) => {
      let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} res({ status: r.statusCode, body: j }); });
    });
    rq.on('error', () => res({ status: 0, body: null })); rq.on('timeout', () => rq.destroy());
  });
}
function parseRemote(u) { const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(u || '').trim()); return m ? m[1] + '/' + m[2] : ''; }

class Hub {
  constructor(core) {
    this.core = core; this.events = []; this.inbox = new Map(); this.prev = new Map(); this.roots = new Map(); this.repos = {}; this.busy = new Set(); this.lastGit = 0; this.diffs = new Diffs(this, process.env.ASTERRIS_HOME);
  }
  // ---------- events ----------
  ev(w, type, text, extra) {
    this.events.push({ t: Date.now(), type, wid: w ? w.m.id : '', who: w ? w.m.name : '', text: String(text || '').slice(0, 600), ...(extra || {}) });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }
  onSent(w, q) { // a queued prompt was typed into a worker
    if (q.kind === 'user') this.ev(w, 'task', q.display || q.text);
    else if (q.kind === 'msg') {} // logged when routed
    // inbox: whatever it was working on before is finished; a message from a worker is now being worked on
    const box = this.inbox.get(w.m.id) || [];
    for (const it of box) if (it.status === 'working' || it.status === 'needs') { it.status = 'done'; it.doneAt = Date.now(); }
    const it = q.mid && box.find((x) => x.id === q.mid); if (it) { it.status = 'working'; it.sentAt = Date.now(); }
  }
  // ---------- inbox: messages a worker got from other workers, classified, with their progress ----------
  // type: "info" (a question / information request), "task" (asks it to do something), "update" (a report or reply)
  classify(text) {
    const t = String(text || '').trim(), l = t.toLowerCase();
    if (/^(done|finished|completed|fixed|update|status|fyi|heads[- ]up|thanks|thank you|ok\b|okay|got it|noted|here (is|are)|i('ve| have) (finished|done|completed|pushed|deployed|fixed|added|updated))/.test(l) || /^(re:|reply:)/.test(l)) return 'update';
    const verb = '(implement|fix|create|add|build|write|run|update|refactor|deploy|test|review|change|remove|delete|make|set ?up|investigate|look into|handle|take over|start|finish|merge|push|commit|generate|draft|prepare|migrate|rename|move|install|configure|debug|optimi[sz]e|clean ?up|document|check (out|in)|send)';
    if (new RegExp('^(please |pls |can you |could you |would you |go ahead and |next,? |now,? )?' + verb + '\\b').test(l) || new RegExp('\\b(please|pls)\\b[^.?!]{0,40}\\b' + verb + '\\b').test(l)) return 'task';
    if (/\?\s*$/.test(t) || /^(what|which|where|when|who|why|how|is|are|does|do|did|can you (tell|share|confirm|check|explain)|could you (tell|confirm|explain)|any idea|let me know|tell me|what's|whats)\b/.test(l)) return 'info';
    return /\?/.test(t) ? 'info' : 'task';
  }
  inboxAdd(r, from, text) {
    const box = this.inbox.get(r.m.id) || []; this.inbox.set(r.m.id, box);
    const it = { id: Math.random().toString(36).slice(2, 10), from: from.m.name, fromId: from.m.id, text: text.slice(0, 2000), type: this.classify(text), at: Date.now(), status: 'queued' };
    box.push(it); if (box.length > 30) box.splice(0, box.length - 30); return it;
  }
  inboxTick() { // progress follows the receiving worker: working -> needs your approval -> done
    const now = Date.now();
    for (const w of this.core.workers) for (const it of this.inbox.get(w.m.id) || []) {
      if (it.status !== 'working' && it.status !== 'needs') continue;
      if (w.state === 'NeedsInput') it.status = 'needs';
      else if (w.state === 'Busy') it.status = 'working';
      else if ((w.state === 'Idle' || w.state === 'Exited' || w.state === 'Shell') && now - (it.sentAt || 0) > 2500) { it.status = 'done'; it.doneAt = now; }
    }
  }
  inboxOf(w) { return (this.inbox.get(w.m.id) || []).slice(-12); }
  afterTick() { // detect state transitions
    this.inboxTick();
    const now0 = Date.now();
    for (const w of this.core.workers) {
      const id = w.m.id, was = this.prev.get(id), now = w.state;
      // "needs you": only once it has really been waiting a few seconds, and never for prompts Asterris answers itself
      if (now === 'NeedsInput') {
        if (!this.needSince) this.needSince = new Map();
        if (!this.needSince.has(id)) this.needSince.set(id, now0);
        const scr = w.screenText(), auto = this.core.settings.autoTrustFolders && /trust this folder|Do you trust the files|Adding a new directory|a directory you created or one you trust/i.test(scr);
        if (!auto && now0 - this.needSince.get(id) > 4000 && now0 - (w.startedAt || 0) > 8000 && !this.events.some((e) => e.wid === id && e.type === 'needs' && !e.resolved)) {
          const d = this.core.dialog(scr, false); this.ev(w, 'needs', d ? d.title : 'Waiting for your answer in the terminal');
        }
      } else if (this.needSince && this.needSince.has(id)) {
        this.needSince.delete(id);
        for (const e of this.events) if (e.wid === id && e.type === 'needs' && !e.resolved) { e.resolved = now0; this.core.lastJson = ''; }
      }
      this.prev.set(id, now);
      if (!was || was === now) continue;
      if (now === 'Idle' && was === 'Busy') {
        const turns = this.core.chat(w), last = [...turns].reverse().find((t) => t.role === 'assistant');
        this.ev(w, 'done', last ? sentence(last.text) : 'Finished a turn.'); this.diffs.onTurnDone(w, last ? sentence(last.text) : '');
      } else if (now === 'Busy' && was === 'Idle') this.ev(w, 'busy', 'Started working');
      else if (now === 'Exited') this.ev(w, 'exit', 'Session exited');
    }
  }
  // ---------- groups ----------
  members(g) {
    const b = g.boardId || 'main';
    return this.core.workers.filter((w) => (w.m.boardId || 'main') === b && w.m.x + w.m.w / 2 >= g.x && w.m.x + w.m.w / 2 <= g.x + g.w && w.m.y + w.m.h / 2 >= g.y && w.m.y + w.m.h / 2 <= g.y + g.h);
  }
  groups() { const o = {}; for (const e of this.core.elements) if (e.kind === 'group') o[e.id] = this.members(e).map((w) => w.m.id); return o; }
  groupOf(w) { return this.core.elements.filter((e) => e.kind === 'group' && this.members(e).includes(w)); }
  // GitHub and Diff cards connect to folder nodes only: the repos they show are the ones those folders are in
  folders(el) { return ((el.config && el.config.targets) || []).map((id) => this.core.elements.find((e) => e.id === id && e.kind === 'folder' && e.config && e.config.path && !this.core.unsafeFolder(path.resolve(e.config.path)))).filter(Boolean); } // never folders holding Asterris' own data
  repoRoots(el) { return this.folders(el).map((f) => this.roots.get(path.resolve(f.config.path))).filter(Boolean); }
  targets(el) { // workers an activity/github element covers
    const out = new Set();
    for (const id of (el.config && el.config.targets) || []) {
      const w = this.core.find(id); if (w) { out.add(w); continue; }
      const g = this.core.elements.find((e) => e.id === id && e.kind === 'group'); if (g) this.members(g).forEach((m) => out.add(m));
    }
    return [...out];
  }
  // ---------- messaging: worker writes busDir/outbox/*.json {"to":"Name","text":"..."} ----------
  peersOf(w) {
    const s = new Set();
    this.core.links.forEach((l) => { if (l.from === w.m.id) s.add(l.to); if (l.to === w.m.id) s.add(l.from); });
    this.groupOf(w).forEach((g) => this.members(g).forEach((m) => s.add(m.m.id)));
    s.delete(w.m.id); return [...s].map((id) => this.core.find(id)).filter(Boolean);
  }
  // a worker changing how something looks: outbox {"style":{...},"target":"me"|"<worker>"|"<group box>"}. It may restyle itself,
  // workers it is connected to and the group boxes it is in (anything, when "only connected workers can message" is off).
  restyle(w, o) {
    const open = this.core.settings.connectedOnlyMessages === false, peers = this.peersOf(w), mine = this.groupOf(w);
    const k = String(o.target || 'me').trim().toLowerCase(), board = w.m.boardId || 'main';
    const worker = ['me', 'self', w.m.name.toLowerCase(), w.m.id].includes(k) ? w : this.core.workers.find((x) => (x.m.boardId || 'main') === board && (x.m.name.toLowerCase() === k || x.m.id === k));
    const group = !worker && this.core.elements.find((e) => e.kind === 'group' && (e.boardId || 'main') === board && (e.id === k || String(e.title || '').toLowerCase() === k));
    const allowed = worker ? worker === w || open || peers.includes(worker) : group && (open || mine.includes(group));
    const tell = (text) => w.queue.push({ kind: 'note', text: '[Asterris] ' + text });
    if (!allowed) return tell(`Nothing was restyled: you can change your own look, workers you're connected to and group boxes you're in, not "${String(o.target).slice(0, 60)}".`);
    const bad = this.core.setStyle(worker ? worker.m.id : group.id, o.style);
    this.core.save(); this.ev(w, 'task', 'Changed the look of ' + (worker ? (worker === w ? 'itself' : worker.m.name) : group.title || 'a group'));
    if (bad.length) tell('Part of your style change was not understood: ' + bad.join(', ') + '. Colours are #rrggbb or a basic colour name.');
  }
  pollOutbox() {
    for (const w of this.core.workers) {
      const dir = path.join(w.busDir, 'outbox'); let files; try { files = fs.readdirSync(dir); } catch { try { fs.mkdirSync(dir, { recursive: true }); } catch {} continue; }
      for (const f of files) {
        if (!f.endsWith('.json')) continue; const fp = path.join(dir, f); let o;
        try { o = JSON.parse(fs.readFileSync(fp, 'utf8')); fs.unlinkSync(fp); } catch { continue; }
        if (this.core.notify.handle(w, o)) { this.core.save(); if (!(o.text || o.message)) continue; }
        if (o.style) { this.restyle(w, o); continue; }
        const text = String(o.text || o.message || '').trim(); if (!text) continue;
        let names = [].concat(o.to || []).map((x) => String(x).trim().toLowerCase());
        // {"to":"Assistant"}: ask the canvas assistant; its answer is queued back to this worker. A worker of that name wins.
        if (names.includes('assistant') && !this.core.workers.some((x) => x !== w && x.m.name.toLowerCase() === 'assistant')) {
          names = names.filter((n) => n !== 'assistant');
          if (this.core.assistant.escalate) { this.ev(w, 'msg', text, { to: ['Assistant'], toIds: [] }); this.core.assistant.escalate(w, text); }
          else w.queue.push({ kind: 'note', text: '[Asterris] Your message to the Assistant was not delivered: it cannot take questions from workers in this version.' });
          if (!names.length) continue;
        }
        // Guardrail: a worker can only message workers it is linked to or grouped with (or one the user @mentioned to it recently),
        // those on a canvas nested on its own that it is linked to, and whoever wrote to it through such a link (canvases.js).
        const peers = this.peersOf(w), open = this.core.settings.connectedOnlyMessages === false, cv = this.core.canvases;
        const ok = (x) => open || peers.includes(x) || ((w.mentionOk && w.mentionOk.get(x.m.id)) || 0) > Date.now() || cv.mayMessage(w, x);
        const on = (x) => x.m.boardId || 'main', here = (x) => on(x) === on(w), same = (a, b) => a.m.name.toLowerCase() === b.m.name.toLowerCase();
        const is = (x) => names.includes(x.m.name.toLowerCase()) || names.includes(x.m.id), all = names.includes('all') || names.includes('group');
        let named;
        if (o.canvas) { // {"canvas":"name"}: workers of that canvas
          const ids = cv.ids(o.canvas);
          named = this.core.workers.filter((x) => x !== w && ids.has(on(x)) && (all ? ok(x) : is(x)));
          if (!named.length) { w.queue.push({ kind: 'note', text: `[Asterris] Your message was not delivered: ${ids.size ? `there is no worker called ${names.join(', ')} on "${o.canvas}" that you can message` : `there is no canvas called "${o.canvas}"`}.` }); this.ev(w, 'msg-fail', `Couldn't deliver to ${names.join(', ') || '(nobody)'} on ${o.canvas}: ${text}`); continue; }
        } else {
          named = all ? peers : this.core.workers.filter((x) => x !== w && is(x));
          // names repeat between canvases: one you can reach on this canvas is the one meant
          // (an unconnected one here is reported as blocked, not quietly swapped for its namesake on a linked canvas)
          if (!all) { const near = named.filter(here); named = named.filter((x) => here(x) || names.includes(x.m.id) || !near.some((n) => same(n, x) && (ok(n) || cv.mayMessage(w, x)))); }
        }
        let to = named.filter(ok);
        const blocked = named.filter((x) => !ok(x) && !to.some((t) => same(t, x))); // a namesake that did get it isn't "blocked"
        // a canvas that runs on another computer (or nowhere right now) can't be reached from here: say so rather than hold the message
        const gone = to.filter((x) => !here(x) && cv.away(on(x)));
        if (gone.length) {
          to = to.filter((x) => !gone.includes(x));
          for (const x of gone) w.queue.push({ kind: 'note', text: `[Asterris] Your message to ${x.m.name} on "${cv.nameOf(on(x))}" was not delivered. ${cv.away(on(x))}` });
          this.ev(w, 'msg-fail', `Couldn't deliver to ${gone.map((x) => x.m.name).join(', ')}: that canvas doesn't run on this computer`);
        }
        if (blocked.length) {
          const who = blocked.map((x) => x.m.name).join(', ');
          this.ev(w, 'msg-blocked', `Blocked a message to ${who}: they aren't connected. Link them on the canvas to allow it.`, { toIds: blocked.map((x) => x.m.id) });
          this.core.toast(`Blocked: ${w.m.name} tried to message ${who}, but they aren't connected. Link them on the canvas to allow it.`);
          const far = this.core.workers.filter((x) => !here(x) && blocked.some((b) => same(b, x)) && cv.mayMessage(w, x)); // a namesake on a linked canvas needs "canvas" to be named
          const hint = far.map((x) => ` To reach the ${x.m.name} on "${cv.nameOf(on(x))}", add "canvas":${JSON.stringify(cv.nameOf(on(x)))} to the message.`).join('');
          w.queue.push({ kind: 'note', text: `[Asterris] Your message to ${who} was not delivered: you are not connected to ${blocked.length > 1 ? 'them' : 'that worker'} on the canvas. Only the user can connect workers. ${peers.length ? 'You can message: ' + peers.map((p) => p.m.name).join(', ') + '.' : 'You are not connected to any workers.'}${hint}` });
        }
        if (!to.length) { if (!blocked.length && !gone.length) this.ev(w, 'msg-fail', `Couldn't deliver to ${names.join(', ') || '(nobody)'}: ${text}`); continue; }
        const intro = (w.introUntil || 0) > Date.now() || to.some((r) => (r.introUntil || 0) > Date.now()); // a hello between workers introduced together
        for (const r of to) {
          const from = here(r) ? '' : cv.nameOf(on(w)); if (from) cv.heard(r, w); // across canvases the answer says which one
          r.queue.push({ kind: 'msg', intro, mid: intro ? undefined : this.inboxAdd(r, w, text).id, text: `[Asterris] Message from "${w.m.name}"${from ? ` on canvas "${from}"` : ''}: ${text}\n(Reply by writing {"to":${JSON.stringify(w.m.name)},${from ? `"canvas":${JSON.stringify(from)},` : ''}"text":"..."} to ${path.join(r.busDir, 'outbox')}/<any>.json)` });
        }
        this.ev(w, 'msg', text, { to: to.map((r) => r.m.name), toIds: to.map((r) => r.m.id) });
      }
    }
  }
  // A browser URL from an agent: keep http(s); turn local paths (absolute, relative to the worker, or file://) into file:// URLs.
  toUrl(u, w) {
    u = String(u || '').trim(); if (!u) return u;
    if (/^https?:\/\//i.test(u) || /^about:/i.test(u)) return u;
    if (/^localhost(:\d+)?(\/|$)/i.test(u) || /^127\.0\.0\.1/.test(u)) return 'http://' + u;
    let p = u.replace(/^file:\/+/i, '');
    if (/^file:/i.test(u) && !/^[a-z]:/i.test(p)) p = '/' + p;
    p = decodeURI(p);
    if (!path.isAbsolute(p) && w) p = path.join(w.m.cwd, p);
    try { if (fs.statSync(p).isDirectory()) p = path.join(p, 'index.html'); } catch {}
    return 'file:///' + p.replace(/\\/g, '/').replace(/^\/+/, '');
  }
  // Live reload: a browser card showing a local file reloads whenever anything in that file's folder changes.
  pollWatches() {
    if (!this.watches) this.watches = new Map(); // element id -> { dir, watcher }
    const want = new Map();
    for (const e of this.core.elements) {
      const u = e.kind === 'browser' && e.config && e.config.url; if (!u || !/^file:/i.test(u)) continue;
      let p = decodeURI(u.replace(/^file:\/+/i, '')); if (!/^[a-z]:/i.test(p)) p = '/' + p;
      want.set(e.id, path.dirname(path.resolve(p)));
    }
    for (const [id, w] of this.watches) if (want.get(id) !== w.dir) { try { w.watcher.close(); } catch {} this.watches.delete(id); }
    for (const [id, dir] of want) {
      if (this.watches.has(id)) continue; let t = 0, watcher;
      try {
        watcher = fs.watch(dir, { recursive: true }, (ev, file) => {
          if (file && /(^|[\\/])(\.git|node_modules)([\\/]|$)|~$|\.swp$|\.tmp$/.test(file)) return;
          clearTimeout(t); t = setTimeout(() => { const e = this.core.elements.find((x) => x.id === id); if (e) { e.config = { ...(e.config || {}), reloadAt: Date.now() }; this.core.lastJson = ''; } }, 350);
        });
        watcher.on('error', () => {});
      } catch { continue; }
      this.watches.set(id, { dir, watcher });
    }
  }
  // Many sites (GitHub, Google...) refuse to be shown inside another page. Check the headers once per URL so the card can say so.
  pollEmbeds() {
    for (const e of this.core.elements) {
      const u = e.kind === 'browser' && e.config && e.config.url; if (!u || !/^https?:/i.test(u) || /^https?:\/\/(localhost|127\.)/i.test(u)) continue;
      if (e.config.embedChecked === u) continue; e.config.embedChecked = u;
      this.embeddable(u).then((ok) => { if (e.config.url !== u) return; if (ok) delete e.config.noEmbed; else e.config.noEmbed = u; this.core.lastJson = ''; this.core.save(); });
    }
  }
  embeddable(u, hops) {
    return new Promise((res) => {
      let mod; try { mod = u.startsWith('https') ? https : require('http'); } catch { return res(true); }
      const rq = mod.get(u, { headers: { 'user-agent': 'Mozilla/5.0 asterris-canvas' }, timeout: 8000 }, (r) => {
        r.resume();
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && (hops || 0) < 4) return res(this.embeddable(new URL(r.headers.location, u).href, (hops || 0) + 1));
        const xfo = String(r.headers['x-frame-options'] || '').toLowerCase(), csp = String(r.headers['content-security-policy'] || '').toLowerCase();
        const fa = /frame-ancestors([^;]*)/.exec(csp);
        res(!(/deny|sameorigin/.test(xfo) || (fa && !/\*|localhost/.test(fa[1]))));
      });
      rq.on('error', () => res(true)); rq.on('timeout', () => { rq.destroy(); res(true); });
    });
  }
  // the user connected a card to a worker: tell it, and for a browser ask what it should show
  onBind(e) {
    const w = this.core.find(e.workerId); if (!w) return;
    const file = path.join(w.busDir, 'figures', e.id + '.json');
    const head = `[Asterris] The user connected your output to a canvas ${e.kind} titled "${e.title || e.kind}" (id ${e.id}).`;
    let ask;
    if (e.kind === 'browser') ask = ` It is a small web browser on the canvas${e.config && e.config.url ? ', currently showing ' + e.config.url : ''}. Think about what would be most useful to show there for your current work: the site or app you are building (a local file path such as an index.html works, or a localhost dev server URL), a preview, docs, or a dashboard. Prefer a local file path or a local dev server: many websites (github.com, google.com...) refuse to be shown inside the canvas. If it is clear, set it now by writing {"url":"<url or local file path>","title":"<short name for the card>"} to ${file}. Use forward slashes or escaped backslashes so the file is valid JSON. Whenever you rebuild or change what it shows (after editing files, rebuilding, restarting a dev server), refresh it by writing {"reload":true} to the same file; local files also reload by themselves when they change. If it is not clear, ask the user in one short question what they would like shown. Keep your reply brief.`;
    else if (e.kind === 'note') ask = ` You can write {"text":"..."} to ${file} to put notes there. If it is not obvious what belongs in it, ask the user briefly.`;
    else if (e.kind === 'data') ask = ` It is a table. Write {"headers":[..],"rows":[[..]]} to ${file} to fill it. If it is not obvious what data belongs there, ask the user briefly.`;
    else ask = ` Show something useful in it by writing JSON to ${file} (a chart {"chartType":"bar|line|pie|scatter","labels":[..],"series":[{"name":"..","values":[..]}]}, {"svg":"<svg>"}, {"image":"url"} or {"text":"..."}). If it is not obvious what to show, ask the user briefly.`;
    w.queue.push({ kind: 'bind', text: head + ask });
    this.ev(w, 'task', `Connected to ${e.kind} "${e.title || e.kind}"`);
  }
  // "@Worker 2" or @"Worker 2" in a prompt: tell the receiving agent who that is and how to reach them
  withMentions(w, text) {
    const hits = this.core.workers.filter((x) => x !== w && new RegExp('@"?' + x.m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"?(?![\\w-])', 'i').test(text));
    if (!hits.length) return text;
    // the user named these workers in a prompt to w: allow w to message them for the next 30 minutes even if they aren't linked
    w.mentionOk = w.mentionOk || new Map(); hits.forEach((x) => w.mentionOk.set(x.m.id, Date.now() + 30 * 60000));
    return text + '\n\n[Asterris] Workers mentioned: ' + hits.map((x) => `"${x.m.name}" (${x.state.toLowerCase()}, working in ${x.m.cwd})`).join('; ') +
      `. To message them, write {"to":"<name>","text":"..."} as a .json file into ${path.join(w.busDir, 'outbox')}.`;
  }
  introExtra(w) {
    const peers = this.peersOf(w).map((p) => p.m.name), grp = this.groupOf(w).map((g) => g.title || 'Group');
    return `\nIf a browser card is linked to you (kind "browser" in index.json), write {"url":"..."} to <its id>.json to change what it shows, and {"reload":true} to refresh it after you rebuild or change anything it displays.` +
      `\nTo message another worker, write a JSON file into ${path.join(w.busDir, 'outbox')}: {"to":"<worker name>" (or "all" for everyone you're connected to),"text":"..."}. You can only message workers the user has connected you to; messages to anyone else are blocked. Write these files with your file-writing tool, not shell commands. Don't send greetings or introductions; message other workers only when you have something for them. Messages to you arrive as prompts starting with [Asterris] Message from.` +
      `\nThe canvas Assistant is always reachable, connected or not: write {"to":"Assistant","text":"..."} to the outbox when you are stuck or need something outside your task or access. Say what you need and what you already tried; its answer arrives as a prompt.` +
      `\nA prompt starting with [Asterris · Clock] is from a clock the user set up: do what it says. If it asks you to redo your previous task and you have none, ask the Assistant what to do.` +
      `\nOnly when the user asks you to change how something looks: write {"target":"me","style":{"color":"blue","fill":"#334455","border":"dashed"}} to the outbox (target: "me", a connected worker's name or your group's name; also "text", "borderWidth", and {"reset":true}).` +
      (grp.length ? ` You are in group: ${grp.join(', ')}.` : '') + (peers.length ? ` You can message: ${peers.join(', ')}.` : '');
  }
  // ---------- git / GitHub ----------
  // cwd -> repo root. Re-checked every 30s so a folder that becomes a repo (git init / clone) is picked up.
  async rootOf(cwd, force) {
    const hit = this.rootAt && this.rootAt.get(cwd);
    if (!force && this.roots.has(cwd) && hit && Date.now() - hit < 30000) return this.roots.get(cwd);
    (this.rootAt = this.rootAt || new Map()).set(cwd, Date.now());
    const r = await git(cwd, ['rev-parse', '--show-toplevel']); const root = r ? path.normalize(r.trim()) : '';
    if (this.roots.get(cwd) !== root) this.core.lastJson = '';
    this.roots.set(cwd, root); return root;
  }
  pollGit() {
    const now = Date.now(); if (now - this.lastGit < 5000) return; this.lastGit = now; this.diffs.poll();
    const wanted = new Set();
    for (const el of this.core.elements) if ((el.kind === 'github' || el.kind === 'diff') && !this.core.elsewhere(el.boardId)) {
      const t = (el.config && el.config.targets) || [], keep = t.filter((id) => this.core.elements.some((e) => e.id === id && e.kind === 'folder'));
      if (keep.length !== t.length) { el.config.targets = keep; this.core.lastJson = ''; this.core.save(); } // older cards linked workers/groups directly
      if (el.kind === 'github') this.folders(el).forEach((f) => wanted.add(path.resolve(f.config.path)));
    }
    for (const p of wanted) this.rootOf(p).then((root) => { if (root) this.refreshRepo(root); }).catch(() => {});
  }
  async refreshRepo(root, force) {
    if (this.busy.has(root)) return; const cur = this.repos[root] || {};
    if (!force && Date.now() - (cur.at || 0) < 8000) return; this.busy.add(root);
    try {
      const [st, log, remote] = await Promise.all([git(root, ['status', '--porcelain=v1', '-b']), git(root, ['log', '-8', '--pretty=format:%h%x1f%s%x1f%an%x1f%cr']), git(root, ['remote', 'get-url', 'origin'])]);
      const lines = (st || '').split('\n').filter(Boolean), head = lines.shift() || '';
      const hm = /^## (?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(?:ahead (\d+))?(?:, )?(?:behind (\d+))?\])?/.exec(head) || [];
      const info = {
        root, name: path.basename(root), slug: parseRemote(remote), branch: hm[1] || '?', upstream: hm[2] || '', ahead: +(hm[3] || 0), behind: +(hm[4] || 0),
        changes: lines.map((l) => ({ s: l.slice(0, 2).trim() || '?', f: l.slice(3) })).slice(0, 60), changeCount: lines.length,
        commits: (log || '').split('\n').filter(Boolean).map((l) => { const [h, s, a, t] = l.split('\x1f'); return { h, s, a, t }; }),
        ci: cur.ci || null, prs: cur.prs || null, apiNote: cur.apiNote || '', apiAt: cur.apiAt || 0, at: Date.now(),
      };
      if (info.slug && (force || Date.now() - info.apiAt > 60000)) {
        const tok = this.core.settings.githubToken || process.env.GITHUB_TOKEN || '';
        const [runs, prs] = await Promise.all([
          ghApi(`https://api.github.com/repos/${info.slug}/actions/runs?per_page=8`, tok),
          ghApi(`https://api.github.com/repos/${info.slug}/pulls?state=open&per_page=6`, tok),
        ]);
        info.apiAt = Date.now();
        if (runs.status === 200 && runs.body) {
          info.ci = (runs.body.workflow_runs || []).map((r) => ({ name: r.name, title: r.display_title, branch: r.head_branch, status: r.status, conclusion: r.conclusion, url: r.html_url, at: r.updated_at, event: r.event }));
          info.apiNote = '';
        } else info.apiNote = runs.status === 404 ? 'Repo not found or private: add a GitHub token to see CI.' : runs.status === 401 ? 'GitHub token was rejected.' : runs.status === 403 ? 'GitHub rate limit hit: add a token for more requests.' : 'Could not reach GitHub.';
        if (prs.status === 200 && Array.isArray(prs.body)) info.prs = prs.body.map((p) => ({ n: p.number, title: p.title, branch: p.head && p.head.ref, url: p.html_url, draft: p.draft, user: p.user && p.user.login }));
      } else if (!info.slug) info.apiNote = 'No GitHub remote (origin) on this repo.';
      this.repos[root] = info; this.core.lastJson = '';
    } finally { this.busy.delete(root); }
  }
  gitState() {
    const byWorker = {};
    for (const w of this.core.workers) { const r = this.roots.get(w.m.cwd); if (r) byWorker[w.m.id] = r; }
    const byFolder = {};
    for (const e of this.core.elements) if (e.kind === 'folder' && e.config && e.config.path) { const r = this.roots.get(path.resolve(e.config.path)); if (r) byFolder[e.id] = r; }
    return { byWorker, byFolder, repos: this.repos };
  }
  // folder browser for the "new worker" picker; replies only to the request id
  listDir(r) {
    const os = require('os'), home = os.homedir(); let p = String(r.path || '').trim() || this.core.settings.defaultFolder || home;
    if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(home, p.slice(1));
    p = path.resolve(p); const out = { type: 'dirList', reqId: r.reqId, path: p, parent: path.dirname(p) === p ? '' : path.dirname(p), dirs: [], home, error: '' };
    try {
      out.dirs = fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory() && !/^(\$|System Volume Information$)/.test(d.name))
        .map((d) => { let git = false; try { git = fs.existsSync(path.join(p, d.name, '.git')); } catch {} return { name: d.name, git, hidden: d.name.startsWith('.') }; })
        .sort((a, b) => (a.hidden - b.hidden) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })).slice(0, 2000);
      out.isGit = fs.existsSync(path.join(p, '.git'));
    } catch (e) { out.error = e.code === 'ENOENT' ? 'Folder not found' : e.code === 'EPERM' || e.code === 'EACCES' ? 'No permission to open this folder' : e.message; }
    if (process.platform === 'win32') out.drives = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => l + ':\\').filter((d) => { try { return fs.existsSync(d); } catch { return false; } });
    out.places = [{ name: 'Home', path: home }, { name: 'Desktop', path: path.join(home, 'Desktop') }, { name: 'Documents', path: path.join(home, 'Documents') }].filter((x) => fs.existsSync(x.path));
    out.recent = [...new Set(this.core.workers.map((w) => w.m.cwd))].slice(-8);
    this.core.listeners.forEach((cb) => cb(out));
  }
  handle(r) {
    if (r.type === 'targetToggle') {
      const el = this.core.elements.find((e) => e.id === r.id); if (!el || !MULTI.includes(el.kind) || !r.target || r.target === el.id) return true;
      if ((el.kind === 'github' || el.kind === 'diff' || el.kind === 'code') && !this.core.elements.some((e) => e.id === r.target && e.kind === 'folder')) { this.core.toast((el.kind === 'github' ? 'GitHub cards' : el.kind === 'code' ? 'Code windows' : 'Code changes cards') + ' connect to folder nodes only'); return true; }
      if (el.kind === 'code' && r.add !== false && !(el.config.targets || []).includes(r.target)) el.config.targets = []; // a code window saves into one folder: the newest link replaces the old
      el.config = el.config || {}; const t = el.config.targets = el.config.targets || [];
      if (el.kind === 'notify' && r.add !== false && !t.includes(r.target) && !this.core.find(r.target)) { this.core.toast('Notifications connect to workers only.'); return true; }
      if (el.kind === 'clock' && r.add !== false && !t.includes(r.target) && !this.core.find(r.target)) { this.core.toast('A clock connects to workers only.'); return true; }
      if (el.kind === 'canvas' && r.add !== false && !t.includes(r.target) && !this.core.find(r.target) && !this.core.elements.some((e) => e.id === r.target && e.kind === 'group')) { this.core.toast('A canvas node connects to workers and group boxes.'); return true; }
      const i = t.indexOf(r.target); if (i >= 0 && !r.add) t.splice(i, 1); else if (i < 0) t.push(r.target);
      if (el.kind === 'folder') { const md = el.config.modes = el.config.modes || {}; if (t.includes(r.target)) md[r.target] = md[r.target] || 'rw'; else delete md[r.target]; }
      if (el.kind === 'notify') { const w = this.core.find(r.target); if (t.includes(r.target) && i < 0 && w) this.core.notify.connected(el, w); else if (!t.includes(r.target)) this.core.notify.disconnected(el, r.target); }
      if (el.kind === 'code' && this.core.code) this.core.code.linked(el, r.target, t.includes(r.target)); // connect = save into that folder, disconnect = becomes a copy
      return true;
    }
    if (r.type === 'folderMode') { // read & write <-> read only for one worker/group connected to a folder node
      const el = this.core.elements.find((e) => e.id === r.id && e.kind === 'folder'); if (!el || !(el.config.targets || []).includes(r.target)) return true;
      el.config.modes = { ...(el.config.modes || {}), [r.target]: r.mode === 'r' ? 'r' : 'rw' }; return true;
    }
    if (r.type === 'folderPath') { // the user picked the folder a folder node points at
      const el = this.core.elements.find((e) => e.id === r.id && e.kind === 'folder'); if (!el || !r.path) return true;
      const p = path.resolve(String(r.path)); if (this.core.unsafeFolder(p)) { this.core.toast(`Can't use ${p}: it contains Asterris' own data. Pick a project folder inside it.`); return true; }
      el.config = { ...(el.config || {}), path: p }; if (!el.title || el.title === 'Folder') el.title = path.basename(p) || p; return true;
    }
    if (r.type === 'listDir') { this.listDir(r); return 'noSave'; }
    if (r.type === 'diffGet') { this.diffs.get(r); return 'noSave'; }
    if (r.type === 'diffSnapshot') { const el = this.core.elements.find((e) => e.id === r.id); if (el) new Set(this.repoRoots(el)).forEach((root) => this.diffs.checkpoint(root, 'Snapshot', 'you', 'manual')); return 'noSave'; }
    if (r.type === 'gitRefresh') { const el = this.core.elements.find((e) => e.id === r.id); if (el) this.folders(el).forEach((f) => this.rootOf(path.resolve(f.config.path), true).then((root) => root && this.refreshRepo(root, true))); return true; }
    return false;
  }
}
module.exports = { Hub, MULTI };
