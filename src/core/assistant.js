// Asterris canvas assistant: turns a chat request into canvas actions with one non-interactive call to an agent CLI
// (whichever the user picked: Claude Code `-p`, Codex `exec`, Gemini CLI `-p`, ... see `headless` in agents.js).
// Part of the Asterris desktop app backend (runs in the Electron main process).
const os = require('os'), fs = require('fs'), path = require('path');
const { AGENTS, authEnv, enabledIds, commandFor, jsonIn } = require('./agents');
const D = require('./detect');

// the useful part of a failed CLI call: a JSON error if it printed one (stdout or stderr), else the most relevant line
function failText(r) {
  for (const src of [r.err, r.out]) {
    const j = jsonIn(src), m = j && ((j.error && (j.error.message || (typeof j.error === 'string' && j.error))) || (j.is_error && j.result));
    if (m) return String(m).slice(0, 300);
  }
  const lines = D.stripAnsi(r.err + '\n' + r.out).split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/^(at |[{}\[\]"]|Assertion failed|node:internal|file:\/\/)|^\s*\d+ \|/.test(l));
  const hit = [...lines].reverse().find((l) => /error|invalid|unauthori[sz]ed|denied|not (found|logged|signed)|log ?in|sign ?in|auth|quota|limit|expired|credit|billing/i.test(l));
  return (hit || lines[lines.length - 1] || 'exited with code ' + r.code).slice(0, 300);
}

const SYSTEM = `You are the assistant built into Asterris, an infinite canvas where AI coding agents ("workers") run side by side.
You change the canvas for the user by returning actions. You cannot run tools or read files; you only see the canvas snapshot.

Reply with ONLY a JSON object, no prose around it, no code fences:
{"reply":"<one or two short sentences for the user>","actions":[ ... ]}

Actions (refer to workers by their exact name, and to cards by their title or id):
{"do":"newWorker","name":"Orchestrator","cwd":"C:\\\\path\\\\optional","agent":"<agent id, optional>"}   create a worker (cwd optional: only if the user named a folder; it becomes a folder node giving the worker access to it. Without cwd the worker gets its own empty private workspace. agent defaults to the user's default agent)
{"do":"setAgent","worker":"Worker 3","agent":"<agent id>"}                    switch a worker to another agent CLI (starts a new conversation there)
{"do":"renameWorker","worker":"Worker 3","name":"Orchestrator"}
{"do":"closeWorker","worker":"Worker 2"}
{"do":"restartWorker","worker":"Worker 2"}
{"do":"sendToWorker","worker":"Worker 1","text":"the task or message"}        types a prompt into that worker
{"do":"setModel","worker":"Worker 1","model":"<one of that worker's agent models, or \"\" for its default>","effort":"low|medium|high|xhigh|max| (Claude Code workers only)"}
{"do":"link","from":"Worker 1","to":"Worker 2"}     linked workers are colleagues and can message each other
{"do":"unlink","from":"Worker 1","to":"Worker 2"}
{"do":"addCard","kind":"note|figure|browser|data|group|activity|github","title":"...","data":{...},"url":"https://...","near":"Worker 1","targets":["Group or worker name"]}
     note data: {"text":"..."}; figure data: {"chartType":"bar|line|pie|scatter","labels":[..],"series":[{"name":"n","values":[..]}]} or {"text":"..."};
     data (table) data: {"headers":[..],"rows":[[..],..]}; browser uses "url"; activity uses "targets" (groups or workers to watch); github uses "targets" = folder node titles only;
     group: also give "members":["Worker 1","Worker 2"] to draw the frame around those workers.
{"do":"updateCard","card":"title or id","title":"new title","data":{...}}
{"do":"deleteCard","card":"title or id"}
{"do":"bindCard","card":"title or id","worker":"Worker 1"}                   the worker can then write data into that card
{"do":"theme","theme":"dark|light|dusk|dust"}
{"do":"moveWorker","worker":"Worker 1","x":0,"y":0,"w":360,"h":270}        place a worker at canvas coordinates (w, h optional; x and y are its top-left corner). Or move it relative to another: {"do":"moveWorker","worker":"Worker 1","rightOf":"Worker 2"} (also leftOf, below, above), or by an offset: "dx":200,"dy":0
{"do":"moveCard","card":"title or id","x":0,"y":0,"w":420,"h":300}           same for cards (also rightOf/leftOf/below/above/dx/dy); a group frame moves together with the workers inside it
{"do":"arrange","layout":"tidy|grid|row|column","what":"all|workers|cards","order":["Worker 2","Worker 1"],"gap":60}   organise the canvas: tidy = workers in a grid with the cards in a band beneath; grid/row/column = one flowing layout. "order" is optional (names listed go first, in that order). Group frames stay around their workers, links are kept. Use this when asked to tidy, organise, clean up, line up or spread out.
{"do":"fitView"}   zoom the view so everything is visible (do this after arranging)

Positions: the snapshot gives every worker and card as x, y, w, h in canvas units (x grows right, y grows down). Workers are 360x270 by default. Keep at least 40 units between things so they never overlap.
Rules: only act on what the user asked. If something is ambiguous or a name doesn't exist, ask in "reply" and return no actions.
If the user just asks a question about the canvas, answer it in "reply" with no actions. Keep replies short and plain.
The snapshot lists the agent CLIs installed on this computer (agents) with their model ids; each worker shows which agent it runs.`;

class Assistant {
  constructor(core, home) { this.core = core; this.home = home || os.tmpdir(); this.file = path.join(this.home, 'assistant.json'); this.board = 'main'; this.load(); }
  state() {
    const cv = this.conv(this.core.activeBoard), id = this.pick(), s = this.core.settings;
    return { chat: cv.msgs.slice(-40), chatBusy: cv.busy, assistant: { agent: id || '', label: id ? AGENTS[id].label : '', model: this.model(id), auth: id && s.assistantAgent === id ? s.assistantAuth || 'subscription' : 'subscription' } };
  }
  // which agent CLI answers: the one picked for the assistant, else the default agent, else any installed one that has a one-shot mode
  pick() {
    const s = this.core.settings, scan = this.core.agentScan, rows = (scan && scan.agents) || [];
    const ok = (id) => { const r = rows.find((x) => x.id === id); return !!(r && r.installed && AGENTS[id] && AGENTS[id].headless); };
    if (!rows.length) return AGENTS[s.assistantAgent] && AGENTS[s.assistantAgent].headless ? s.assistantAgent : 'claude'; // first scan still running
    return [s.assistantAgent, s.defaultAgent, ...enabledIds(s, scan), ...rows.map((r) => r.id)].find((id) => id && ok(id)) || null;
  }
  model(id) { const s = this.core.settings; return id && s.assistantAgent === id && s.assistantModel ? s.assistantModel : ''; }

  snapshot(b) {
    const c = this.core;
    const ws = c.workers.filter((w) => (w.m.boardId || 'main') === b).map((w) => {
      const t = c.chat(w), last = [...t].reverse().find((x) => x.role === 'assistant');
      return { name: w.m.name, agent: w.m.agent || 'claude', state: w.state, x: Math.round(w.m.x), y: Math.round(w.m.y), w: Math.round(w.m.w || 360), h: Math.round(w.m.h || 270), folder: w.m.cwd, model: w.m.model || 'default', view: w.m.view || 'full', lastReply: last ? String(last.text).slice(0, 240) : '' };
    });
    const name = (id) => (c.find(id) || {}).m?.name || (c.elements.find((e) => e.id === id) || {}).title || id;
    const groups = c.hub.groups();
    const cards = c.elements.filter((e) => (e.boardId || 'main') === b).map((e) => ({ id: e.id, kind: e.kind, title: e.title, x: Math.round(e.x), y: Math.round(e.y), w: Math.round(e.w), h: Math.round(e.h), boundTo: e.workerId ? name(e.workerId) : undefined,
      watches: e.config && e.config.targets && e.config.targets.length ? e.config.targets.map(name) : undefined, members: e.kind === 'group' ? (groups[e.id] || []).map(name) : undefined }));
    const here = new Set(c.workers.filter((w) => (w.m.boardId || 'main') === b).map((w) => w.m.id));
    const links = c.links.filter((l) => here.has(l.from) && here.has(l.to)).map((l) => ({ from: name(l.from), to: name(l.to), kind: l.kind }));
    const agents = enabledIds(c.settings, c.agentScan).map((id) => ({ id, name: AGENTS[id].label, models: AGENTS[id].models.map((m) => m[0]).filter(Boolean) }));
    return { canvas: (c.boards.find((x) => x.id === b) || {}).name, note: 'You only see and act on this canvas.', theme: c.settings.theme, defaultFolder: c.settings.defaultFolder, defaultAgent: c.settings.defaultAgent || 'claude', agents, workers: ws, links, cards };
  }

  // one conversation per canvas; a request stays tied to the canvas it was asked on
  conv(b) { if (!this.convs[b]) this.convs[b] = { msgs: [], busy: false }; return this.convs[b]; }
  load() { try { this.convs = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; for (const k in this.convs) this.convs[k].busy = false; } catch { this.convs = {}; } }
  persist() { try { fs.writeFileSync(this.file, JSON.stringify(this.convs)); } catch {} }
  send(text, board) {
    text = String(text || '').trim(); if (!text) return;
    const b = board || this.core.activeBoard, cv = this.conv(b);
    cv.msgs.push({ role: 'user', text }); if (cv.msgs.length > 80) cv.msgs.splice(0, cv.msgs.length - 80);
    if (cv.busy) { cv.msgs.push({ role: 'system', text: 'Still working on the last request\u2026' }); return; }
    cv.busy = true; this.core.lastJson = '';
    const history = cv.msgs.slice(-10, -1).map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + m.text).join('\n');
    const prompt = `Canvas snapshot:\n${JSON.stringify(this.snapshot(b), null, 1)}\n\n${history ? 'Recent conversation on this canvas:\n' + history + '\n\n' : ''}User request: ${text}`;
    this.run(prompt).then((out) => {
      let res = null;
      const m = /\{[\s\S]*\}/.exec(String(out)); try { res = m ? JSON.parse(m[0]) : null; } catch {}
      if (!res) { this.say(b, String(out).trim().slice(0, 1500) || 'I could not work that out. Try rephrasing?'); return; }
      const done = this.apply(res.actions || [], b);
      this.say(b, (res.reply || 'Done.') + (done.failed.length ? '\n\nCouldn\u2019t do: ' + done.failed.join('; ') : ''));
    }).catch((e) => this.say(b, 'The assistant could not run: ' + e.message + '\n' + (e.hint || 'Pick another agent at the top of this panel, or check Settings \u2192 Agents.'), 'system'))
      .finally(() => { cv.busy = false; this.core.lastJson = ''; this.persist(); this.core.save(); });
  }
  say(b, text, role) { this.conv(b).msgs.push({ role: role || 'assistant', text }); this.core.lastJson = ''; }

  // One non-interactive call to the chosen agent CLI. It runs in an empty temp folder with tools off / read-only where the CLI allows,
  // so it can only answer. Resolves with the agent's final text.
  // opts.system / opts.text: a different system prompt and a plain-text answer (handoff summaries) instead of the canvas JSON
  async run(prompt, opts) {
    opts = opts || {};
    const id = this.pick(), A = id && AGENTS[id];
    if (!A) { const e = new Error('no agent CLI is installed for it to use.'); e.hint = 'Install one in Settings \u2192 Agents (Claude Code, Codex, Gemini CLI, \u2026).'; throw e; }
    const s = this.core.settings, h = A.headless, full = D.resolve(commandFor(id, s));
    if (!full) { const e = new Error(A.label + ' was not found on this computer.'); e.hint = 'Install it or pick another agent at the top of this panel.'; throw e; }
    // long path: Windows temp folders can be 8.3 short names (C:\Users\NAME~1\...), which agents' file-safety checks reject
    let tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asterris-asst-')); try { tmp = fs.realpathSync.native(tmp); } catch {}
    const o = { model: this.model(id) || h.defaultModel || '' };
    const sys = (opts.system || SYSTEM).replace(/^/, `You are running inside ${A.label}, used only as a text model: do not use tools, read files or run commands.\n`);
    if (h.systemFile) { o.systemFile = path.join(tmp, 'system.md'); fs.writeFileSync(o.systemFile, sys); }
    else prompt = `<instructions>\n${sys}\n</instructions>\n\n${prompt}\n\n` + (opts.text ? 'Reply now with only the text asked for.' : 'Reply now with ONLY the JSON object described in the instructions.');
    if (h.outFile) o.outFile = path.join(tmp, 'answer.txt');
    // How the request reaches the CLI: on stdin (default), as a file (--prompt-file), or as an argument (-p "<prompt>").
    // An argument can't carry a long multi-line text through a Windows .cmd shim, so then the request goes in a file
    // in the (otherwise empty) working folder and the agent is told to read it.
    if (h.promptFile) { o.promptFile = path.join(tmp, 'request.md'); fs.writeFileSync(o.promptFile, prompt); prompt = ''; }
    else if (h.promptArg) {
      if (D.simpleArgsOnly(full) || prompt.length > 24000) { fs.writeFileSync(path.join(tmp, 'request.md'), prompt); o.prompt = 'Read the file request.md in the current folder and do exactly what it says. ' + (opts.text ? 'Reply with only the text it asks for.' : 'Reply with only the JSON object it asks for.'); }
      else o.prompt = prompt;
      prompt = '';
    }
    // sign-in: the assistant uses the CLI's own login unless an API key was picked for it in Settings \u2192 Agents
    const env = { ...process.env }; for (const k of Object.keys(env)) if (/^CLAUDECODE|^CLAUDE_CODE_/.test(k)) delete env[k];
    const au = authEnv(id, { auth: s.assistantAgent === id ? s.assistantAuth || 'subscription' : 'subscription' }, this.core.keys, this.home, full);
    au.unset.forEach((k) => delete env[k]); Object.assign(env, au.env, A.launchEnv || {}, h.env || {});
    if (au.pre && id === 'codex' && env.OPENAI_API_KEY) await this.exec(full, ['login', '--with-api-key'], env, tmp, env.OPENAI_API_KEY, 60000).catch(() => {});
    try {
      let r = await this.exec(full, h.args(o), env, tmp, prompt);
      if (!r.ok && h.safeArgs && A.argError.test(r.err + r.out)) r = await this.exec(full, h.safeArgs(o), env, tmp, prompt); // older CLI version
      let text = '';
      try { text = h.parse(r.out, o.outFile); } catch (e) { throw new Error(A.label + ': ' + e.message); }
      text = String(text || '').trim();
      if (!r.ok && (opts.text ? !text : !/\{[\s\S]*\}/.test(text))) throw new Error(A.label + ': ' + failText(r));
      return text;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  }
  exec(full, args, env, cwd, input, ms) {
    return new Promise((resolve, reject) => {
      let p; try { p = D.spawnCli(full, args, { cwd, env, windowsHide: true }); } catch (e) { return reject(e); }
      let out = '', err = '', done = false; const t = setTimeout(() => { D.killTree(p); if (!done) { done = true; reject(new Error('timed out after ' + Math.round((ms || 180000) / 1000) + 's')); } }, ms || 180000);
      p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
      p.on('error', (e) => { clearTimeout(t); if (!done) { done = true; reject(e); } });
      p.on('close', (code) => { clearTimeout(t); if (!done) { done = true; resolve({ ok: code === 0, code, out, err }); } });
      p.stdin.on('error', () => {}); p.stdin.end(input || '');
    });
  }


  // ---------- positions ----------
  // rect of a worker (m) or card: always numbers
  rect(o) { return { x: +o.x || 0, y: +o.y || 0, w: +o.w || 360, h: +o.h || 270 }; }
  // set o's position from absolute x/y, an offset (dx, dy) or "next to" another worker or card; a group frame drags its workers with it
  place(o, a, dw, dh) {
    const num = (v) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : null), gap = num(a.gap) != null ? num(a.gap) : 60, r0 = this.rect(o);
    let x = r0.x, y = r0.y;
    const ref = [['rightOf'], ['leftOf'], ['below'], ['above']].map(([k]) => [k, a[k]]).find(([, v]) => v);
    if (ref) {
      const t = this.worker(ref[1]) ? this.worker(ref[1]).m : this.card(ref[1]); if (!t) throw new Error(ref[1] + ' not found');
      const r = this.rect(t);
      if (ref[0] === 'rightOf') { x = r.x + r.w + gap; y = num(a.y) != null ? num(a.y) : r.y; }
      else if (ref[0] === 'leftOf') { x = r.x - r0.w - gap; y = num(a.y) != null ? num(a.y) : r.y; }
      else if (ref[0] === 'below') { y = r.y + r.h + gap; x = num(a.x) != null ? num(a.x) : r.x; }
      else { y = r.y - r0.h - gap; x = num(a.x) != null ? num(a.x) : r.x; }
    } else {
      if (num(a.x) != null) x = num(a.x); if (num(a.y) != null) y = num(a.y);
      if (num(a.dx) != null) x += num(a.dx); if (num(a.dy) != null) y += num(a.dy);
    }
    if (!ref && num(a.x) == null && num(a.y) == null && num(a.dx) == null && num(a.dy) == null && num(a.w) == null && num(a.h) == null) throw new Error('no position given');
    const move = (m, ddx, ddy) => { m.x = Math.round(m.x + ddx); m.y = Math.round(m.y + ddy); };
    const ddx = x - r0.x, ddy = y - r0.y;
    if (o.kind === 'group') { for (const id of this.core.hub.groups()[o.id] || []) { const w = this.core.find(id); if (w) move(w.m, ddx, ddy); } }
    o.x = Math.round(x); o.y = Math.round(y);
    if (num(a.w) != null && a.w >= 120) o.w = Math.round(a.w); if (num(a.h) != null && a.h >= 80) o.h = Math.round(a.h);
    void dw; void dh;
  }
  // lay everything on this canvas out without overlaps. A group frame and the workers inside it move as one block.
  arrange(a) {
    const c = this.core, gap = Math.max(20, Math.min(300, +a.gap || 60)), layout = ['tidy', 'grid', 'row', 'column'].includes(a.layout) ? a.layout : 'tidy', what = ['all', 'workers', 'cards'].includes(a.what) ? a.what : 'all';
    const ws = c.workers.filter((w) => this.onBoard(w)), els = c.elements.filter((e) => this.onBoard(e));
    const groups = els.filter((e) => e.kind === 'group'), taken = new Set(), units = [];
    // a group becomes one block (frame + members) so the frame keeps surrounding them
    for (const g of groups) {
      const ids = (c.hub.groups()[g.id] || []).filter((id) => !taken.has(id)), mem = ids.map((id) => ws.find((w) => w.m.id === id)).filter(Boolean);
      mem.forEach((w) => taken.add(w.m.id));
      units.push({ kind: 'group', name: g.title, g, mem, isWorker: mem.length > 0, r: this.rect(g) });
    }
    for (const w of ws) if (!taken.has(w.m.id)) units.push({ kind: 'worker', name: w.m.name, w, isWorker: true, r: this.rect(w.m) });
    for (const e of els) if (e.kind !== 'group') units.push({ kind: 'card', name: e.title, e, isWorker: false, r: this.rect(e) });
    const pick = units.filter((u) => what === 'all' || (what === 'workers' ? u.isWorker : !u.isWorker));
    if (!pick.length) throw new Error('nothing to arrange');
    const rank = (u) => { const i = [].concat(a.order || []).map((n) => String(n).toLowerCase()).indexOf(String(u.name).toLowerCase()); return i < 0 ? 1e6 : i; };
    const reading = (p, q) => (Math.abs(p.r.y - q.r.y) > 120 ? p.r.y - q.r.y : p.r.x - q.r.x); // keep the current reading order unless told otherwise
    const sorter = (p, q) => rank(p) - rank(q) || reading(p, q);
    const x0 = Math.min(...pick.map((u) => u.r.x)), y0 = Math.min(...pick.map((u) => u.r.y));
    // lay a list out as a flowing grid starting at (ox, oy); returns the bottom edge
    const flow = (list, ox, oy, mode) => {
      if (!list.length) return oy;
      list.sort(sorter);
      const cols = mode === 'row' ? list.length : mode === 'column' ? 1 : Math.max(1, Math.ceil(Math.sqrt(list.length * 1.2)));
      const colW = [], rowH = [];
      list.forEach((u, i) => { const ci = i % cols, ri = Math.floor(i / cols); colW[ci] = Math.max(colW[ci] || 0, u.r.w); rowH[ri] = Math.max(rowH[ri] || 0, u.r.h); });
      const cx = [ox]; for (let i = 1; i < colW.length; i++) cx[i] = cx[i - 1] + colW[i - 1] + gap;
      const ry = [oy]; for (let i = 1; i < rowH.length; i++) ry[i] = ry[i - 1] + rowH[i - 1] + gap;
      list.forEach((u, i) => this.shift(u, cx[i % cols], ry[Math.floor(i / cols)]));
      return ry[ry.length - 1] + rowH[rowH.length - 1];
    };
    if (layout === 'tidy' && what === 'all') {
      const bottom = flow(pick.filter((u) => u.isWorker), x0, y0, 'grid');
      flow(pick.filter((u) => !u.isWorker), x0, bottom + gap * 1.5, 'grid');
    } else flow(pick, x0, y0, layout === 'tidy' ? 'grid' : layout);
    c.emit({ type: 'fitView' });
  }
  // move a layout unit so its top-left corner lands on (x, y); a group's workers go with the frame
  shift(u, x, y) {
    const dx = Math.round(x - u.r.x), dy = Math.round(y - u.r.y), mv = (m) => { m.x = Math.round(m.x + dx); m.y = Math.round(m.y + dy); };
    if (u.kind === 'worker') mv(u.w.m); else if (u.kind === 'card') mv(u.e); else { mv(u.g); u.mem.forEach((w) => mv(w.m)); }
  }

  // ---------- actions ----------
  onBoard(x) { return (x.boardId || x.m && x.m.boardId || 'main') === this.board; }
  worker(n) { const c = this.core, k = String(n || '').trim().toLowerCase(); return c.workers.filter((w) => this.onBoard(w)).find((w) => w.m.name.toLowerCase() === k || w.m.id === n) || null; }
  card(n) { const k = String(n || '').trim().toLowerCase(); return this.core.elements.filter((e) => this.onBoard(e)).find((e) => e.id === n || String(e.title || '').toLowerCase() === k) || null; }
  target(n) { const w = this.worker(n); if (w) return w.m.id; const e = this.card(n); return e && e.kind === 'group' ? e.id : null; }
  apply(actions, b) {
    this.board = b || this.core.activeBoard;
    const c = this.core, failed = [], H = (m) => c.handle(m);
    const uid = () => require('crypto').randomUUID().replace(/-/g, '');
    for (const a of [].concat(actions || []).slice(0, 25)) {
      try {
        const need = (x, what) => { if (!x) throw new Error(what + ' not found'); return x; };
        switch (a.do) {
          case 'newWorker': {
            const mine = c.workers.filter((w) => this.onBoard(w)), last = mine[mine.length - 1], x = last ? last.m.x + (last.m.w || 360) + 60 : 60, y = last ? last.m.y : 60;
            H({ type: 'newWorker', x, y, cwd: a.cwd || undefined, agent: AGENTS[a.agent] ? a.agent : undefined, keepDefault: true }); const w = c.workers[c.workers.length - 1];
            if (w) { w.m.boardId = this.board; if (a.name) w.m.name = String(a.name).slice(0, 60); } break;
          }
          case 'renameWorker': H({ type: 'rename', id: need(this.worker(a.worker), a.worker).m.id, name: a.name }); break;
          case 'closeWorker': H({ type: 'closeWorker', id: need(this.worker(a.worker), a.worker).m.id }); break;
          case 'restartWorker': H({ type: 'restart', id: need(this.worker(a.worker), a.worker).m.id }); break;
          case 'sendToWorker': H({ type: 'send', id: need(this.worker(a.worker), a.worker).m.id, text: a.text }); break;
          case 'setModel': { const w = need(this.worker(a.worker), a.worker); H({ type: 'setAgent', id: w.m.id, model: a.model != null ? a.model : w.m.model, effort: a.effort != null ? a.effort : w.m.effort, ultracode: w.m.ultracode }); break; }
          case 'setAgent': { const w = need(this.worker(a.worker), a.worker); if (!AGENTS[a.agent]) throw new Error('unknown agent ' + a.agent); H({ type: 'setAgent', id: w.m.id, agent: a.agent }); break; }
          case 'setView': H({ type: 'setView', id: need(this.worker(a.worker), a.worker).m.id, view: a.view }); break;
          case 'link': H({ type: 'link', from: need(this.worker(a.from), a.from).m.id, to: need(this.worker(a.to), a.to).m.id, kind: 'colleague' }); break;
          case 'unlink': { const f = need(this.worker(a.from), a.from).m.id, t = need(this.worker(a.to), a.to).m.id; c.links = c.links.filter((l) => !((l.from === f && l.to === t) || (l.from === t && l.to === f))); break; }
          case 'addCard': {
            const kind = ['note', 'figure', 'browser', 'data', 'group', 'activity', 'github'].includes(a.kind) ? a.kind : 'note';
            const D = { note: [260, 200], figure: [420, 300], browser: [560, 380], data: [480, 300], group: [820, 560], activity: [380, 460], github: [420, 500] }[kind];
            const near = this.worker(a.near); let x = near ? near.m.x + near.m.w + 40 : 80, y = near ? near.m.y : 80, w = D[0], h = D[1];
            if (kind === 'group' && a.members && a.members.length) {
              const ms = a.members.map((n) => this.worker(n)).filter(Boolean);
              if (ms.length) { x = Math.min(...ms.map((m) => m.m.x)) - 40; y = Math.min(...ms.map((m) => m.m.y)) - 60; w = Math.max(...ms.map((m) => m.m.x + m.m.w)) - x + 40; h = Math.max(...ms.map((m) => m.m.y + m.m.h)) - y + 40; }
            }
            const el = { id: uid(), kind, boardId: this.board, title: a.title || kind[0].toUpperCase() + kind.slice(1), x, y, w, h, workerId: near && !['group', 'activity', 'github'].includes(kind) ? near.m.id : null, config: {}, data: a.data || null };
            if (kind === 'browser') el.config.url = a.url || 'https://www.bing.com';
            if (kind === 'note' && !el.data) el.data = { text: a.text || '' };
            if (kind === 'activity') el.config.targets = [].concat(a.targets || []).map((t) => this.target(t)).filter(Boolean);
            if (kind === 'github') el.config.targets = [].concat(a.targets || []).map((t) => { const e = this.card(t); return e && e.kind === 'folder' ? e.id : null; }).filter(Boolean); // folder nodes only
            H({ type: 'elementUpsert', element: el }); break;
          }
          case 'updateCard': { const e = need(this.card(a.card), a.card); if (a.title) e.title = a.title; if (a.data !== undefined) e.data = a.data; if (a.url) e.config = { ...(e.config || {}), url: a.url }; H({ type: 'elementUpsert', element: e }); break; }
          case 'deleteCard': H({ type: 'elementDelete', id: need(this.card(a.card), a.card).id }); break;
          case 'bindCard': { const e = need(this.card(a.card), a.card); e.workerId = need(this.worker(a.worker), a.worker).m.id; H({ type: 'elementUpsert', element: e }); break; }
          case 'theme': if (['dark', 'light', 'dusk', 'dust'].includes(a.theme)) H({ type: 'settings', value: { theme: a.theme } }); else throw new Error('unknown theme ' + a.theme); break;
          case 'moveWorker': { const w = need(this.worker(a.worker), a.worker); this.place(w.m, a, 360, 270); break; }
          case 'moveCard': { const e = need(this.card(a.card), a.card); this.place(e, a, e.w, e.h); H({ type: 'elementUpsert', element: e }); break; }
          case 'arrange': this.arrange(a); break;
          case 'fitView': c.emit({ type: 'fitView' }); break;
          default: throw new Error('unknown action ' + a.do);
        }
      } catch (e) { failed.push((a && a.do ? a.do + ': ' : '') + e.message); }
    }
    return { failed };
  }
}
module.exports = { Assistant };
