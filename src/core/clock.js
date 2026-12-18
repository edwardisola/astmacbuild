// Clock cards (kind "clock"): the user sets a time and connects workers; when it is up, each of them is asked to redo its
// last task. Only the computer running the canvas sets it off. The card's state is in its config, so it is saved and synced
// with the canvas:
//   targets  workers connected to it              secs     length of the countdown       repeat  start again each time
//   endsAt   when it goes off (0 = not running)   pending  workers still to be told (they were busy)    fired  when it last went off
// Part of the Asterris desktop app backend (runs in the Electron main process).
const MESSAGE = '[Asterris \u00b7 Clock] Redo the previous task you did. If you have no previous task, ask the Assistant.';
const DEF_SECS = 300, MIN_SECS = 5, MIN_REPEAT = 60, MAX_SECS = 999 * 3600 + 3599; // a repeat is at least a minute apart

const length = (secs) => Math.min(MAX_SECS, Math.max(MIN_SECS, Math.round(+secs) || DEF_SECS));
// what actually counts down: the user's time is kept as typed, and the repeat minimum applies only while repeating
const span = (c) => 1000 * (c.repeat ? Math.max(MIN_REPEAT, c.secs) : c.secs);

class Clock {
  constructor(core) { this.core = core; }
  cards() { return this.core.elements.filter((e) => e.kind === 'clock'); }
  conf(e) {
    const c = (e.config = e.config || {});
    c.targets = c.targets || []; c.pending = c.pending || []; c.repeat = !!c.repeat; c.secs = length(c.secs); c.endsAt = c.endsAt || 0; c.fired = c.fired || 0;
    return c;
  }
  changed() { this.core.lastJson = ''; this.core.save(); this.core.canvasSync.soon(); }
  // from the window: {type:'clock', id, op:'start'|'stop'|'set', secs, repeat}
  handle(r) {
    if (r.type !== 'clock') return false;
    const e = this.cards().find((x) => x.id === r.id); if (!e) return true;
    const c = this.conf(e);
    if (r.op === 'set') { if (r.repeat !== undefined) c.repeat = !!r.repeat; if (r.secs !== undefined) c.secs = length(r.secs); }
    else if (r.op === 'start') { c.endsAt = Date.now() + span(c); c.pending = []; } // also "restart": from the full time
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
        if (!w.queue.some((q) => q.clock === e.id)) w.queue.push({ kind: 'clock', clock: e.id, text: MESSAGE }); // typed in once the worker is free
      }
    }
    // a message still waiting for a busy worker goes with its card: deleted, stopped or disconnected means it is never sent
    const keep = (w) => (q) => !q.clock || waiting.has(q.clock + ' ' + w.m.id);
    for (const w of core.workers) if (!w.queue.every(keep(w))) w.queue = w.queue.filter(keep(w));
  }
  fire(e, c, now) {
    // moved on and saved before anything is sent, so it goes off once whatever happens next (a restart, a takeover)
    const next = c.repeat ? c.endsAt + span(c) : 0;
    c.endsAt = next && next <= now ? now + span(c) : next; // the app was closed a while: once, not once per missed turn
    c.fired = now; c.pending = c.targets.filter((id) => this.core.find(id));
    this.changed();
    if (!c.pending.length) this.core.toast(`${e.title || 'Clock'}: time is up, but no worker is connected to it.`);
  }
  // the message has been typed into the worker
  sent(w, q) {
    const e = this.cards().find((x) => x.id === q.clock); if (!e) return;
    const c = this.conf(e); c.pending = c.pending.filter((id) => id !== w.m.id);
    this.core.hub.ev(w, 'task', 'Clock: redo the previous task'); this.changed();
  }
}
module.exports = { Clock, MESSAGE };
