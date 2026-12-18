// Moving and arranging things on a canvas without breaking it (used by the canvas assistant). A group box holds whatever
// has its centre inside it (hub.js), so moving anything can silently change who is in a group. Everything here notes who is
// in which box BEFORE a change and keeps it that way: members stay inside their box, everything else stays out, and what
// was moved ends up on top of nothing. "Things" are the live objects (a worker's `m`, a card or a box), moved in place.
const GAP = 60, INNER = 40, SIDE = 40, TOP = 70, MARGIN = 20; // between blocks; inside a box: between things, sides, under the title

const rect = (o) => ({ x: +o.x || 0, y: +o.y || 0, w: +o.w || 360, h: +o.h || 270 });
const overlaps = (a, b, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
const holds = (f, o) => { const r = rect(o), g = rect(f), x = r.x + r.w / 2, y = r.y + r.h / 2; return x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h; };
const union = (rs) => { const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y)); return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }; };
const at = (o, x, y) => { o.x = Math.round(x); o.y = Math.round(y); };
const reading = (a, b) => (Math.abs(a.y - b.y) > 120 ? a.y - b.y : a.x - b.x); // left to right, row by row

// a block is what moves as one piece: a box with what's in it (boxes that overlap or nest stay together), or one thing
const bounds = (b) => union([...b.frames.map(rect), ...b.things.map((t) => rect(t.o))]);
function moveBlock(b, x, y) {
  const r = bounds(b), dx = x - r.x, dy = y - r.y;
  for (const o of [...b.frames, ...b.things.map((t) => t.o)]) at(o, (+o.x || 0) + dx, (+o.y || 0) + dy);
}
// the free position nearest to r: where it is, or flush against something that is in the way
function freeSpot(r, taken) {
  const clear = (x, y) => !taken.some((o) => overlaps({ x, y, w: r.w, h: r.h }, o, MARGIN));
  if (clear(r.x, r.y)) return { x: r.x, y: r.y };
  const xs = [r.x], ys = [r.y];
  for (const o of taken) { xs.push(o.x, o.x + o.w + GAP, o.x - r.w - GAP); ys.push(o.y, o.y + o.h + GAP, o.y - r.h - GAP); }
  let best = { x: r.x, y: r.y }, d = Infinity;
  for (const x of xs) for (const y of ys) { const q = (x - r.x) ** 2 + (y - r.y) ** 2; if (q < d && clear(x, y)) { best = { x, y }; d = q; } }
  return best;
}
// lay [{r, move(x, y)}] out as a grid, a row or a column from (ox, oy), in the order given
function flow(list, ox, oy, gap, mode) {
  if (!list.length) return { right: ox, bottom: oy };
  const cols = mode === 'row' ? list.length : mode === 'column' ? 1 : list.length === 4 ? 2 : Math.max(1, Math.ceil(Math.sqrt(list.length * 1.2)));
  const colW = [], rowH = [];
  list.forEach((u, i) => { const c = i % cols, r = Math.floor(i / cols); colW[c] = Math.max(colW[c] || 0, u.r.w); rowH[r] = Math.max(rowH[r] || 0, u.r.h); });
  const cx = [ox]; for (let i = 1; i < colW.length; i++) cx[i] = cx[i - 1] + colW[i - 1] + gap;
  const ry = [oy]; for (let i = 1; i < rowH.length; i++) ry[i] = ry[i - 1] + rowH[i - 1] + gap;
  list.forEach((u, i) => u.move(cx[i % cols], ry[Math.floor(i / cols)]));
  return { right: cx[cx.length - 1] + colW[colW.length - 1], bottom: ry[ry.length - 1] + rowH[rowH.length - 1] };
}

// One canvas. things: [{ o, name, worker }] (workers and cards), frames: the group box elements.
class Board {
  constructor(things, frames) { this.things = []; this.frames = []; this.sync(things, frames); this.remember(); }
  // the canvas's current lists (things get added and closed while a request runs); what is already known is kept
  sync(things, frames) {
    this.things = things; this.frames = frames;
    if (!this.home) return;
    for (const t of things) { // new things, and things whose box has since been deleted
      const was = this.home.get(t.o);
      if (was === undefined || (was && !frames.includes(was))) this.home.set(t.o, this.boxAt(t.o));
    }
    for (const f of frames) if (!this.cluster.has(f)) this.cluster.set(f, this.next++);
  }
  // who is in which box, and which boxes overlap or nest (those travel together), as things stand now
  remember() {
    this.home = new Map(); this.cluster = new Map(); this.moved = new Set(); this.next = 0;
    for (const t of this.things) this.home.set(t.o, this.boxAt(t.o));
    for (const f of this.frames) {
      const near = new Set(this.frames.filter((g) => this.cluster.has(g) && overlaps(rect(g), rect(f))).map((g) => this.cluster.get(g)));
      const id = near.size ? [...near][0] : this.next++;
      for (const [g, k] of this.cluster) if (near.has(k)) this.cluster.set(g, id);
      this.cluster.set(f, id);
    }
  }
  // the box something lies in (the smallest, if boxes are nested)
  boxAt(o) { return this.frames.filter((f) => f !== o && holds(f, o)).sort((a, b) => rect(a).w * rect(a).h - rect(b).w * rect(b).h)[0] || null; }
  // something that was deliberately moved belongs to whatever box it now lies in; the rest stay where they belonged
  frameOf(o) { return this.moved.has(o) ? this.boxAt(o) : this.home.get(o) || null; }
  inBox(f) { return this.things.filter((t) => this.frameOf(t.o) === f); }
  // a box is about to move by (dx, dy): take along what's in it, the boxes nested inside it and what's in those
  carry(f, dx, dy) {
    const area = (x) => rect(x).w * rect(x).h, nested = this.frames.filter((x) => x !== f && holds(f, x) && area(x) < area(f));
    for (const o of [...this.things.filter((t) => { const b = this.frameOf(t.o); return b === f || nested.includes(b); }).map((t) => t.o), ...nested]) at(o, o.x + dx, o.y + dy);
  }
  alone(f) { return this.frames.filter((g) => this.cluster.get(g) === this.cluster.get(f)).length === 1; }
  blocks() {
    const by = new Map(), out = [];
    for (const f of this.frames) { const k = this.cluster.get(f); if (!by.has(k)) { by.set(k, { frames: [], things: [] }); out.push(by.get(k)); } by.get(k).frames.push(f); }
    for (const t of this.things) { const f = this.frameOf(t.o); if (f) by.get(this.cluster.get(f)).things.push(t); else out.push({ frames: [], things: [t] }); }
    return out;
  }
  blockOf(f) { return this.blocks().find((b) => b.frames.includes(f)); }

  // lay a box's contents out in a grid (in the order given) and size the box round them
  fitBox(f, list) {
    if (!list.length || (f.config && f.config.collapsed) || !this.alone(f)) return false;
    const end = flow(list.map((t) => ({ r: rect(t.o), move: (x, y) => at(t.o, x, y) })), (+f.x || 0) + SIDE, (+f.y || 0) + TOP, INNER, 'grid');
    f.w = Math.round(Math.max(320, end.right - f.x + SIDE)); f.h = Math.round(Math.max(200, end.bottom - f.y + SIDE));
    return true;
  }
  // stretch a box only as far as something sticking out of it needs
  grow(f, list) {
    const g = rect(f), out = list.map((t) => rect(t.o)).filter((r) => r.x < g.x || r.y < g.y || r.x + r.w > g.x + g.w || r.y + r.h > g.y + g.h);
    if (!out.length) return false;
    const c = union(out), n = union([g, { x: c.x - SIDE, y: c.y - TOP, w: c.w + 2 * SIDE, h: c.h + TOP + SIDE }]);
    at(f, n.x, n.y); f.w = Math.round(n.w); f.h = Math.round(n.h); return true;
  }
  // push whatever now lies under `stay` out of its way
  makeRoom(stay) {
    const rest = this.blocks().filter((b) => !b.frames.some((f) => stay.frames.includes(f)) && !b.things.some((t) => stay.things.some((s) => s.o === t.o)));
    const here = bounds(stay), hit = rest.filter((b) => overlaps(bounds(b), here, MARGIN)), taken = [here, ...rest.filter((b) => !hit.includes(b)).map(bounds)];
    for (const b of hit) { const s = freeSpot(bounds(b), taken); moveBlock(b, s.x, s.y); taken.push(bounds(b)); }
  }
  // after things were moved by hand: members stay inside, a moved thing sits on nothing, a box never swallows a bystander
  settle() {
    const moved = this.moved;
    if (!moved.size) return;
    for (const t of this.things) if (moved.has(t.o)) this.home.set(t.o, this.boxAt(t.o)); // which box each is now in: decided once,
    this.moved = new Set(); //                                                              before any box changes size
    const grown = new Set();
    for (const f of this.frames) {
      const mine = this.inBox(f), shifted = mine.filter((t) => moved.has(t.o));
      if (!shifted.length && !moved.has(f)) continue;
      const taken = mine.filter((t) => !moved.has(t.o)).map((t) => rect(t.o));
      for (const t of shifted) { const s = freeSpot(rect(t.o), taken); at(t.o, s.x, s.y); taken.push(rect(t.o)); }
      if (this.grow(f, mine)) grown.add(f);
    }
    const blocks = this.blocks(), stirred = (b) => (b.frames.length ? b.frames.some((f) => moved.has(f)) : moved.has(b.things[0].o));
    const taken = blocks.filter((b) => !stirred(b)).map(bounds);
    for (const b of blocks.filter(stirred)) { const s = freeSpot(bounds(b), taken); moveBlock(b, s.x, s.y); taken.push(bounds(b)); }
    for (const f of grown) if (!moved.has(f)) this.makeRoom(this.blockOf(f));
    this.remember();
  }

  // put things into a box: it is re-gridded round old and new, anything now in the way moves aside, boxes they left close up
  add(f, joiners) {
    this.settle();
    const mine = this.inBox(f).filter((t) => !joiners.some((j) => j.o === t.o)).sort((a, b) => reading(a.o, b.o));
    const left = new Set();
    for (const t of joiners) { const was = this.frameOf(t.o); if (was && was !== f) left.add(was); this.home.set(t.o, f); }
    for (const g of left) this.fitBox(g, this.inBox(g).sort((a, b) => reading(a.o, b.o)));
    if (!this.fitBox(f, [...mine, ...joiners])) { // a collapsed or nested box keeps its size: stack the newcomers inside it
      joiners.forEach((t, i) => at(t.o, (+f.x || 0) + SIDE + i * INNER, (+f.y || 0) + TOP + i * INNER)); this.grow(f, joiners);
    }
    this.makeRoom(this.blockOf(f)); this.remember();
  }
  // take things out of their boxes: each goes to free space beside its box, and the box closes up
  remove(things) {
    this.settle();
    const left = new Set();
    for (const t of things) {
      const f = this.frameOf(t.o); if (!f) continue;
      left.add(f); this.home.set(t.o, null);
      const taken = this.blocks().filter((b) => !b.things.some((x) => x.o === t.o)).map(bounds), r = rect(t.o);
      const s = freeSpot({ ...r, x: f.x + f.w + GAP }, taken); at(t.o, s.x, s.y);
    }
    for (const f of left) this.fitBox(f, this.inBox(f).sort((a, b) => reading(a.o, b.o)));
    this.remember(); return left.size;
  }
  // a new box round some things: where they are if that catches nothing else, otherwise gathered into a grid in free space
  surround(f, members) {
    this.settle();
    f.x = f.x || 0; f.y = f.y || 0;
    const rs = members.map((t) => rect(t.o)), r = union(rs), box = { x: r.x - SIDE, y: r.y - TOP, w: r.w + 2 * SIDE, h: r.h + TOP + SIDE };
    const mine = (b) => !b.frames.length && members.some((m) => m.o === b.things[0].o);
    const clean = !rs.some((a, i) => rs.some((b, j) => j > i && overlaps(a, b))) && !this.blocks().some((b) => !mine(b) && overlaps(bounds(b), box));
    const list = [...members].sort((a, b) => reading(a.o, b.o)), left = new Set();
    Object.assign(f, box); this.sync(this.things, this.frames.filter((g) => g !== f).concat(f));
    for (const t of members) { const was = this.frameOf(t.o); if (was && was !== f) left.add(was); this.home.set(t.o, f); }
    if (!clean) {
      this.fitBox(f, list);
      for (const g of left) this.fitBox(g, this.inBox(g).sort((a, b) => reading(a.o, b.o)));
      const own = this.blockOf(f), s = freeSpot(bounds(own), this.blocks().filter((b) => !b.frames.includes(f)).map(bounds));
      moveBlock(own, s.x, s.y);
    }
    this.remember();
  }
  // Organise. group: only inside that box. Otherwise every box is tidied inside and the blocks are laid out:
  // 'tidy' = workers (and boxes of workers) in a grid with the cards beneath; grid / row / column = one flow.
  arrange({ layout, what, order, gap, group } = {}) {
    this.settle(); this.remember();
    const names = [].concat(order || []).map((n) => String(n).toLowerCase());
    const rank = (name) => { const i = names.indexOf(String(name || '').toLowerCase()); return i < 0 ? 1e6 : i; };
    const inside = (a, b) => rank(a.name) - rank(b.name) || b.worker - a.worker || reading(a.o, b.o);
    if (group) {
      if (!this.fitBox(group, this.inBox(group).sort(inside))) throw new Error('that group box is empty, collapsed or overlaps another');
      this.makeRoom(this.blockOf(group)); this.remember(); return;
    }
    gap = Math.max(20, Math.min(300, +gap || GAP));
    layout = ['tidy', 'grid', 'row', 'column'].includes(layout) ? layout : 'tidy';
    what = ['workers', 'cards'].includes(what) ? what : 'all';
    const blocks = this.blocks();
    if (what !== 'cards') for (const b of blocks) if (b.frames.length === 1) this.fitBox(b.frames[0], [...b.things].sort(inside));
    const working = (b) => b.things.some((t) => t.worker);
    const pick = blocks.filter((b) => what === 'all' || (what === 'workers') === working(b));
    if (!pick.length) throw new Error('nothing to arrange');
    const first = (b) => Math.min(...b.frames.map((f) => rank(f.title)), ...b.things.map((t) => rank(t.name)));
    const units = pick.map((b) => ({ b, r: bounds(b), move: (x, y) => moveBlock(b, x, y) })).sort((a, b) => first(a.b) - first(b.b) || reading(a.r, b.r));
    const x0 = Math.min(...units.map((u) => u.r.x)), y0 = Math.min(...units.map((u) => u.r.y));
    const mode = layout === 'tidy' ? 'grid' : layout;
    if (layout === 'tidy' && what === 'all') {
      const end = flow(units.filter((u) => working(u.b)), x0, y0, gap, mode);
      flow(units.filter((u) => !working(u.b)), x0, units.some((u) => working(u.b)) ? end.bottom + gap * 1.5 : y0, gap, mode);
    } else flow(units, x0, y0, gap, mode);
    if (pick.length < blocks.length) { // what was left where it is must not end up underneath
      const all = union(pick.map(bounds)), s = freeSpot(all, blocks.filter((b) => !pick.includes(b)).map(bounds));
      for (const b of pick) { const r = bounds(b); moveBlock(b, r.x + s.x - all.x, r.y + s.y - all.y); }
    }
    this.remember();
  }
}
module.exports = { Board, freeSpot, overlaps, holds, rect, GAP, SIDE, TOP };
