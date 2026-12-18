// Per-worker and per-group looks (accent colour, background tint, text colour, border). Set by the user, the canvas assistant
// or a worker; everything is validated here because it ends up in a stylesheet.
const NAMED = { red: '#e5484d', orange: '#d97757', yellow: '#f5c518', green: '#30a46c', teal: '#00b5ce', blue: '#0d99ff', purple: '#9747ff', pink: '#e93d82', gray: '#8b8d98', grey: '#8b8d98', white: '#ffffff', black: '#111111' };
const COLOR_KEYS = ['color', 'fill', 'text'], BORDERS = ['solid', 'dashed', 'dotted', 'none'];
// '#rgb' / '#rrggbb' / a colour name -> '#rrggbb'; anything else -> ''
function color(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase(); if (Object.hasOwn(NAMED, s)) s = NAMED[s];
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + [...s.slice(1)].map((c) => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(s) ? s : '';
}
const clears = (v) => v === null || v === '' || v === 'default' || v === 'reset';
// The new style for something styled `old` after applying `patch` (or starting over with reset). Keys set to null / ''
// / "default" are removed. Returns { style (undefined when nothing is left), rejected: [values that made no sense] }.
function mergeStyle(old, patch, reset) {
  const out = reset || (patch && patch.reset) ? {} : { ...(old || {}) }, rejected = [], p = patch || {};
  for (const k of COLOR_KEYS) if (k in p) {
    if (clears(p[k]) || p[k] === 'none') delete out[k]; else if (color(p[k])) out[k] = color(p[k]); else rejected.push(k + ' "' + String(p[k]).slice(0, 30) + '"');
  }
  if ('border' in p) { if (clears(p.border)) delete out.border; else if (BORDERS.includes(p.border)) out.border = p.border; else rejected.push('border "' + String(p.border).slice(0, 30) + '"'); }
  if ('borderWidth' in p) { const n = Math.round(+p.borderWidth); if (clears(p.borderWidth)) delete out.borderWidth; else if (n >= 1 && n <= 8) out.borderWidth = n; else rejected.push('borderWidth (1 to 8)'); }
  return { style: Object.keys(out).length ? out : undefined, rejected };
}
module.exports = { mergeStyle, color, NAMED, BORDERS };
