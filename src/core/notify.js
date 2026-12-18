// Asterris Notifications: connecting a worker to the Notifications card (kind "notify") lets it notify the user on desktop
// and phone. Every message and reply also shows in the assistant's history. Loops are asked for by workers but owned by
// Asterris, so every one of them has an end: the overseer (sweep) stops loops that have expired, run too often, or whose
// worker is gone or no longer connected.
const MIN_EVERY = 5, MAX_EVERY = 240, MAX_RUNS = 96, MAX_HOURS = 24;
const MAX_THREAD = 100, GAP_MS = 30000; // one ping per worker per 30 s at most

const os = require('os');
const clamp = (v, lo, hi, d) => (Number.isFinite(+v) && +v > 0 ? Math.min(hi, Math.max(lo, +v)) : d);

class Notify {
  // core: the app core. ping(title, body, elementId): shows the device notification.
  constructor(core, ping) { this.core = core; this.ping = ping; this.last = new Map(); this.sweptAt = 0; }
  cards() { return this.core.elements.filter((e) => e.kind === 'notify'); }
  // the notification cards this worker is connected to
  cardsOf(w) { return this.cards().filter((e) => ((e.config && e.config.targets) || []).includes(w.m.id)); }
  conf(e) { e.config = e.config || {}; e.config.targets = e.config.targets || []; e.config.thread = e.config.thread || []; e.config.loops = e.config.loops || []; return e.config; }
  add(c, from, text, wid) { c.thread.push({ from, text: String(text).slice(0, 2000), wid, at: Date.now() }); if (c.thread.length > MAX_THREAD) c.thread.splice(0, c.thread.length - MAX_THREAD); this.core.lastJson = ''; }
  howTo(w) {
    return `To notify the user, write {"notify":"<short message>"} as a .json file into your outbox folder. ` +
      `If you need to check something repeatedly, do not build your own loop or scheduled task: write {"loop":{"check":"<what to check>","everyMinutes":15,"forHours":8}} there and Asterris will prompt you on that schedule (at least every ${MIN_EVERY} minutes, at most ${MAX_HOURS} hours); ` +
      `write {"stopLoop":true} as soon as it is no longer needed. Also notify the user on your own, without being asked, when something is going badly wrong, you are stuck, you need their help or a decision, or long work they are waiting for is finished.`;
  }
  // the user connected a worker: from now on it may notify them
  connected(e, w) {
    this.conf(e);
    w.queue.push({ kind: 'bind', text: `[Asterris] The user connected you to notifications: you can now reach them on their desktop and phone.\n${this.howTo(w)}\nSet up a loop now only if something you were asked to watch needs repeated checking. Reply briefly to confirm.` });
  }
  // one line of the assistant's history: who (worker and computer) and what
  record(role, w, body) {
    const a = this.core.assistant, h = this.core.handoff;
    if (a && a.note) a.note({ role, wid: w.m.id, name: w.m.name, board: w.m.boardId || 'main', machine: (h && h.device && h.device.name) || os.hostname(), body: String(body).slice(0, 2000) });
  }
  disconnected(e, wid) { const c = this.conf(e); c.loops = c.loops.filter((l) => l.wid !== wid); }
  // one outbox file from a worker; true when it was for notifications
  handle(w, o) {
    if (o.notify === undefined && !o.loop && !o.stopLoop) return false;
    const card = this.cardsOf(w)[0];
    if (!card) { w.queue.push({ kind: 'note', text: '[Asterris] Not sent: you are not connected to notifications. Only the user can connect you, on the canvas.' }); return true; }
    const c = this.conf(card);
    if (o.stopLoop) c.loops = c.loops.filter((l) => l.wid !== w.m.id);
    if (o.loop && String(o.loop.check || '').trim()) {
      const every = clamp(o.loop.everyMinutes, MIN_EVERY, MAX_EVERY, 15), hours = clamp(o.loop.forHours, 0.25, MAX_HOURS, 8), now = Date.now();
      c.loops = c.loops.filter((l) => l.wid !== w.m.id); // one loop per worker
      c.loops.push({ wid: w.m.id, check: String(o.loop.check).slice(0, 500), every, next: now + every * 60000, until: now + hours * 3600000, runs: 0 });
      this.add(c, 'system', `${w.m.name} checks every ${every} min for up to ${hours} h: ${String(o.loop.check).slice(0, 200)}`, w.m.id);
    }
    const text = String(o.notify || '').trim();
    if (text) {
      if (Date.now() - (this.last.get(w.m.id) || 0) < GAP_MS) { w.queue.push({ kind: 'note', text: '[Asterris] Not sent: you notified the user less than 30 seconds ago. Combine your messages.' }); return true; }
      this.last.set(w.m.id, Date.now()); this.add(c, 'worker', text, w.m.id); c.unread = (c.unread || 0) + 1;
      this.record('notify', w, text);
      if (this.core.cloudNotify) this.core.cloudNotify.add(w, card.id, text); // to the phone, when signed in
      this.ping(w.m.name, text.slice(0, 240), card.id, { wid: w.m.id, name: w.m.name, board: w.m.boardId || 'main' });
    }
    return true;
  }
  // the user's reply (from the card or the assistant's history) goes to that worker as an ordinary chat message
  reply(id, wid, text) {
    const t = String(text || '').trim(); if (!t) return;
    const e = this.cards().find((x) => x.id === id) || this.cards().find((x) => wid && ((x.config && x.config.targets) || []).includes(wid));
    const c = e && this.conf(e), last = c && [...c.thread].reverse().find((m) => m.from === 'worker');
    const w = this.core.find(wid || (last && last.wid) || (c && c.targets[0]));
    if (!w) { this.core.toast(wid ? 'That worker is no longer on the canvas.' : 'Connect a worker to reply.'); return; }
    if (c) { this.add(c, 'user', t, w.m.id); c.unread = 0; }
    this.record('user', w, t);
    w.queue.push({ kind: 'user', display: t, text: `[Asterris] The user replied from notifications: ${t}` + (this.cardsOf(w)[0] ? '\n(Answer them with {"notify":"..."} in your outbox.)' : '') });
  }
  // called every tick: runs due loops, and every minute the overseer looks for loops that should end
  tick(now = Date.now()) {
    const oversee = now - this.sweptAt >= 60000; if (oversee) this.sweptAt = now;
    for (const e of this.cards()) {
      const c = this.conf(e);
      if (oversee) c.targets = c.targets.filter((id) => this.core.find(id));
      c.loops = c.loops.filter((l) => {
        const w = this.core.find(l.wid);
        if (!w || !c.targets.includes(l.wid)) return false;
        if (now >= l.until || l.runs >= MAX_RUNS) { this.add(c, 'system', `Stopped ${w.m.name}'s check (${now >= l.until ? 'time is up' : 'run limit reached'}): ${l.check.slice(0, 200)}`, l.wid); return false; }
        return true;
      });
      for (const l of c.loops) {
        if (now < l.next) continue;
        const w = this.core.find(l.wid);
        if (w.state !== 'Idle' || w.queue.length) continue; // never stack checks on a busy worker
        l.runs++; l.next = now + l.every * 60000;
        w.queue.push({ kind: 'loop', text: `[Asterris] Scheduled check: ${l.check}\nNotify the user only if there is something to report, with {"notify":"..."}; write {"stopLoop":true} if this check is finished.` });
      }
    }
  }
}
module.exports = { Notify, MIN_EVERY, MAX_HOURS, MAX_RUNS };
