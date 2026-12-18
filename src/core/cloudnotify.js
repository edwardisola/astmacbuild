// Phone notifications through the user's account (server/notifications/FORMAT.md): each worker notification is queued on
// disk, saved to Supabase and pushed to the phone; replies typed on the phone are polled for, claimed and given to the
// worker. Signed-in only. Offline, the queue waits (for a day at most: an old ping is no use to anyone).
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const KEEP_MS = 24 * 3600000, MAX_QUEUE = 200;

class CloudNotify {
  constructor(core, root) {
    this.core = core; this.file = path.join(root, 'notify-outbox.json'); this.busy = false; this.next = 0; this.nextPoll = 0;
    let d = {}; try { d = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch {}
    this.user = d.user || ''; this.sentAt = d.sentAt || 0; this.queue = Array.isArray(d.queue) ? d.queue : [];
  }
  save() { try { fs.writeFileSync(this.file, JSON.stringify({ user: this.user, sentAt: this.sentAt, queue: this.queue })); } catch {} }
  // the window signed in or out. The account is remembered, so a notification raised before the window has said so is kept
  signedIn(cloud) { this.user = cloud ? cloud.userId : ''; this.next = 0; this.nextPoll = 0; this.save(); }
  add(w, cardId, text) {
    const h = this.core.handoff, user = (h && h.cloud && h.cloud.userId) || this.user; if (!user) return;
    this.queue.push({ user, at: Date.now(), posted: false, row: {
      id: crypto.randomUUID(), board_id: String(w.m.boardId || 'main'), card_id: cardId, worker_id: w.m.id,
      worker_name: String(w.m.name).slice(0, 80), machine_name: String(h.device.name).slice(0, 80), device_id: h.device.id, text: String(text).slice(0, 2000),
    } });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    this.next = 0; this.save();
  }
  drop(q) { this.queue = this.queue.filter((x) => x !== q); this.save(); }
  // nobody to hear from: don't ask the server
  expectsReplies(now) { return now - this.sentAt < KEEP_MS || this.core.elements.some((e) => e.kind === 'notify' && ((e.config || {}).targets || []).length); }
  tick(now = Date.now()) {
    const h = this.core.handoff; if (!h || !h.cloud || this.busy) return null;
    const send = this.queue.length > 0 && now >= this.next, poll = now >= this.nextPoll && this.expectsReplies(now);
    if (!send && !poll) return null;
    this.busy = true;
    return (async () => { if (send) await this.flush(now); if (poll) await this.poll(now); })().catch(() => {}).finally(() => { this.busy = false; });
  }
  async flush(now) {
    const h = this.core.handoff, me = h.cloud.userId;
    this.queue = this.queue.filter((q) => now - q.at < KEEP_MS);
    for (const q of this.queue.filter((x) => x.user === me)) {
      try {
        if (!q.posted) {
          try { await h.api('POST', '/rest/v1/notifications', q.row, { Prefer: 'return=minimal' }); }
          catch (e) { if (!/^409 /.test(e.message)) throw e; } // already there: the last try did arrive
          q.posted = true; this.save();
        }
        await h.api('POST', '/functions/v1/push-notification', { notification_id: q.row.id });
        this.sentAt = now; this.nextPoll = Math.min(this.nextPoll, now + 10000); this.drop(q);
      } catch (e) {
        const m = String(e.message), limit = /limit reached/i.test(m);
        if (!q.posted && !limit && /^400 /.test(m)) { this.drop(q); continue; } // the server will never take this one
        this.next = now + (limit ? 300000 : /^404 /.test(m) ? 600000 : 30000); // 404: the server side isn't set up yet
        return;
      }
    }
    this.next = now + 5000;
  }
  async poll(now) {
    this.nextPoll = now + (now - this.sentAt < 3600000 ? 10000 : 60000);
    const h = this.core.handoff;
    try {
      const rows = await h.api('GET', '/rest/v1/notification_replies?status=eq.pending&order=created_at&select=id,text,created_at,notifications!inner(worker_id,card_id,board_id,device_id)&notifications.device_id=eq.' + encodeURIComponent(h.device.id));
      for (const r of Array.isArray(rows) ? rows : []) {
        // claim it first: only one delivery, however often it is seen
        const got = await h.api('PATCH', `/rest/v1/notification_replies?id=eq.${encodeURIComponent(r.id)}&status=eq.pending`, { status: 'delivered', delivered_at: new Date(now).toISOString() }, { Prefer: 'return=representation' });
        const n = [].concat(r.notifications)[0];
        if (Array.isArray(got) && got.length && n) this.core.notify.reply(n.card_id, n.worker_id, r.text);
      }
    } catch (e) { if (/^404 /.test(e.message)) this.nextPoll = now + 600000; }
  }
}
module.exports = { CloudNotify };
