// Clock cards (kind "clock"): the user sets a time and connects workers; when it is up, each of them is asked to redo its
// last task. Only the computer running the canvas sets it off. The card's state is in its config, so it is saved and synced
// with the canvas:
//   targets  workers connected to it              secs     length of the countdown       repeat  start again each time
//   mode     'times' = at set times of day        times    ['09:00', '17:30'], this computer's time; repeat = every day
//   mode     'manual' = no timer, only the Fire button      message  the user's own words ('' = redo the last task)
//   endsAt   when it goes off (0 = not running)   pending  workers still to be told (they were busy)    fired  when it last went off
// Part of the Asterris desktop app backend (runs in the Electron main process).
const MESSAGE = '[Asterris \u00b7 Clock] Redo the previous task you did. If you have no previous task, ask the Assistant.';
const DEF_SECS = 300, MIN_SECS = 5, MIN_REPEAT = 60, MAX_SECS = 999 * 3600 + 3599; // a repeat is at least a minute apart

const length = (secs) => Math.min(MAX_SECS, Math.max(MIN_SECS, Math.round(+secs) || DEF_SECS));
// what actually counts down: the user's time is kept as typed, and the repeat minimum applies only while repeating
const span = (c) => 1000 * (c.repeat ? Math.max(MIN_REPEAT, c.secs) : c.secs);

// times of day as 'HH:MM', sorted, no doubles
const MAX_TIMES = 24;
const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))].sort().slice(0, MAX_TIMES);
// the first of those times after `now`, today or tomorrow (0 when there are none)
function nextAt(times, now) {
  let best = 0;
  for (const t of times) {
    const [h, m] = t.split(':').map(Number), d = new Date(now); d.setHours(h, m, 0, 0);
    if (d.getTime() <= now) { d.setDate(d.getDate() + 1); d.setHours(h, m, 0, 0); }
    if (!best || d.getTime() < best) best = d.getTime();
  }
  return best;
}

// one line: it is typed into a terminal
const words = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 4000);
const kind = (v) => (v === 'times' || v === 'manual' ? v : 'timer');
const textFor = (c) => (c.message ? '[Asterris \u00b7 Clock] ' + c.message : MESSAGE);

class Clock {
  constructor(core) { this.core = core; }
  cards() { return this.core.elements.filter((e) => e.kind === 'clock'); }
  conf(e) {
    const c = (e.config = e.config || {});
    c.targets = c.targets || []; c.pending = c.pending || []; c.repeat = !!c.repeat; c.secs = length(c.secs); c.endsAt = c.endsAt || 0; c.fired = c.fired || 0; c.mode = kind(c.mode); c.message = words(c.message); c.times = clean(c.times);
    return c;
  }
  changed() { this.core.lastJson = ''; this.core.save(); this.core.canvasSync.soon(); }
  // from the window: {type:'clock', id, op:'start'|'stop'|'fire'|'set', secs, repeat, mode, times, message}
  handle(r) {
    if (r.type !== 'clock') return false;
    const e = this.cards().find((x) => x.id === r.id); if (!e) return true;
    const c = this.conf(e);
    if (r.op === 'set') {
      if (r.repeat !== undefined) c.repeat = !!r.repeat; if (r.secs !== undefined) c.secs = length(r.secs);
      if (r.message !== undefined) c.message = words(r.message);
      if (r.mode !== undefined && kind(r.mode) !== c.mode) { c.mode = kind(r.mode); c.endsAt = 0; c.pending = []; } // another kind starts stopped
      if (r.times !== undefined) { c.times = clean(r.times); if (c.mode === 'times' && c.endsAt) c.endsAt = nextAt(c.times, Date.now()); } // a running clock follows its new times
    }
    else if (r.op === 'fire') { c.fired = Date.now(); this.call(e, c); } // now; a running countdown carries on
    else if (r.op === 'start' && c.mode !== 'manual') { c.endsAt = c.mode === 'times' ? nextAt(c.times, Date.now()) : Date.now() + span(c); c.pending = []; } // also "restart": from the full time
    else if (r.op === 'stop') { c.endsAt = 0; c.pending = []; }
    this.changed(); return true;
  }
  tick(now = Date.now()) {
    const core = this.core; if (!core.booted) return; // not before it is known which canvases this computer runs
    const waiting = new Set();
    for (const e of this.cards()) {
      if (core.elsewhere(e.boardId)) continue; // the computer running that canvas sets it off
      const c = this.conf(e);
      if (c.endsAt && now >= c.endsAt) this.fire(e, c, now);
      if (!c.pending.length) continue;
      c.pending = c.pending.filter((id) => c.targets.includes(id) && core.find(id));
      for (const id of c.pending) {
        const w = core.find(id); waiting.add(e.id + ' ' + id);
        const q = w.queue.find((x) => x.clock === e.id);
        if (q) q.text = textFor(c); // reworded while it waited
        else w.queue.push({ kind: 'clock', clock: e.id, text: textFor(c) }); // typed in once the worker is free
      }
    }
    // a message still waiting for a busy worker goes with its card: deleted, stopped or disconnected means it is never sent
    const keep = (w) => (q) => !q.clock || waiting.has(q.clock + ' ' + w.m.id);
    for (const w of core.workers) if (!w.queue.every(keep(w))) w.queue = w.queue.filter(keep(w));
  }
  fire(e, c, now) {
    // moved on and saved before anything is sent, so it goes off once whatever happens next (a restart, a takeover)
    const daily = c.mode === 'times', next = !c.repeat ? 0 : daily ? nextAt(c.times, now) : c.endsAt + span(c);
    c.endsAt = next && next <= now ? now + span(c) : next; // the app was closed a while: once, not once per missed turn
    c.fired = now; this.call(e, c);
    this.changed();
  }
  // every connected worker is to be told
  call(e, c) {
    c.pending = c.targets.filter((id) => this.core.find(id));
    if (!c.pending.length) this.core.toast(`${e.title || 'Clock'}: time is up, but no worker is connected to it.`);
  }
  // the message has been typed into the worker
  sent(w, q) {
    const e = this.cards().find((x) => x.id === q.clock); if (!e) return;
    const c = this.conf(e); c.pending = c.pending.filter((id) => id !== w.m.id);
    this.core.hub.ev(w, 'task', 'Clock: ' + (c.message ? c.message.slice(0, 120) : 'redo the previous task')); this.changed();
  }
}
module.exports = { Clock, MESSAGE, nextAt };
