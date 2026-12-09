// Render feedback: the canvas reports cards a worker made that came out blank, failed to draw, or never got any data,
// and the worker that owns the card is re-prompted (queued note, sent when it's idle) to write that card again.
// Limits: one re-prompt per distinct bad payload, at most MAX_TRIES per card in WINDOW_MS; off with settings.autoReprompt === false.
// Part of the Asterris desktop app backend (Electron main process). Only the UI sends 'renderFail'.
const path = require('path');

const MAX_TRIES = 3, WINDOW_MS = 10 * 60 * 1000;
const FORMAT = {
  figure: 'a chart {"chartType":"bar|line|pie|scatter","labels":["a","b"],"series":[{"name":"n","values":[1,2]}]} (values must be numbers), ' +
    'or {"svg":"<svg viewBox=...>...</svg>"} (no <script>, <foreignObject> or event handlers), or {"image":"https://... or data:image/png;base64,..."}, or {"text":"..."}',
  data: '{"headers":["A","B"],"rows":[["1","2"],["3","4"]]}',
  note: '{"text":"..."}',
};
const WHY = {
  unreadable: 'the data is not in a shape the card can draw',
  svg: 'the SVG was invalid or empty after unsafe parts were removed',
  image: 'the image did not load (bad URL, unreachable host or broken data URI)',
  blank: 'it rendered blank',
  missing: 'it never received any data',
  error: 'drawing it threw an error',
};

class RenderWatch {
  constructor(core) { this.core = core; this.tries = new Map(); } // elId -> { sigs:Set, at:[timestamps] }
  handle(r) {
    if (r.type !== 'renderFail') return false;
    if (this.core.settings.autoReprompt === false) return true;
    const el = this.core.elements.find((e) => e.id === r.id); if (!el || !el.workerId || !FORMAT[el.kind]) return true;
    if (el.config && el.config.frozen) return true; // the user froze it: what the worker writes isn't shown anyway
    const w = this.core.find(el.workerId); if (!w || !w.pty) return true;
    const now = Date.now(), t = this.tries.get(el.id) || { sigs: new Set(), at: [] }; this.tries.set(el.id, t);
    t.at = t.at.filter((x) => now - x < WINDOW_MS);
    const sig = String(r.sig || '') + '|' + r.reason;
    if (t.sigs.has(sig)) return true;                      // already asked about this exact output
    if (t.at.length >= MAX_TRIES) {                        // stop looping: tell the user once instead
      if (!t.gaveUp) { t.gaveUp = true; this.core.hub.ev(w, 'msg-fail', `Card "${el.title || el.kind}" still doesn't render after ${MAX_TRIES} retries; not asking again for now`); this.core.lastJson = ''; }
      return true;
    }
    if (w.queue.some((q) => q.renderFix === el.id)) return true; // a fix request for this card is already waiting
    t.sigs.add(sig); t.at.push(now); t.gaveUp = false;
    const file = path.join(w.busDir, 'figures', el.id + '.json'), why = WHY[r.reason] || WHY.blank;
    const detail = r.detail ? ` (${String(r.detail).slice(0, 200)})` : '';
    w.queue.push({ kind: 'note', renderFix: el.id, text: `[Asterris] Your ${el.kind} card "${el.title || el.kind}" (id ${el.id}) shows nothing on the canvas: ${why}${detail}. ` +
      `Write it again to ${file} using this format: ${FORMAT[el.kind]}. Attempt ${t.at.length} of ${MAX_TRIES}.` });
    this.core.hub.ev(w, 'task', `Card "${el.title || el.kind}" rendered blank (${why}); asked ${w.m.name} to redo it`);
    this.core.lastJson = '';
    return true;
  }
}
module.exports = { RenderWatch };
