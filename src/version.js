// Version numbers with an optional beta suffix: 0.2.15-beta.2 is newer than 0.2.15-beta.1 and older than 0.2.15.
function parse(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/.exec(String(v || '').trim());
  return m ? { n: [+m[1], +(m[2] || 0), +(m[3] || 0)], pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? +p : p)) : [] } : null;
}
// -1 / 0 / 1, or null when either side isn't a version
function cmp(a, b) {
  const x = parse(a), y = parse(b); if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] > y.n[i] ? 1 : -1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1; // a release beats its betas
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]; if (p === q) continue; if (p === undefined) return -1; if (q === undefined) return 1;
    if (typeof p === typeof q) return p > q ? 1 : -1; return typeof p === 'number' ? -1 : 1;
  }
  return 0;
}
const isBeta = (v) => { const p = parse(v); return !!(p && p.pre.length); };
module.exports = { parse, cmp, isBeta, newer: (v, than) => cmp(v, than) === 1 };
