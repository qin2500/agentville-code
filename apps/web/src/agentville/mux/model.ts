// Split layout of the terminal view: leaves are agents, inner nodes split their area in two.
// Pure (no DOM). Functions never mutate their input; an agent appears at most once.
// `row` puts a left of b, `column` puts a above b; `ratio` is a's share; null is empty.

export interface MuxLeaf {
  readonly id: string;
}
export interface MuxSplit {
  readonly dir: "row" | "column";
  readonly ratio: number;
  readonly a: MuxNode;
  readonly b: MuxNode;
}
export type MuxNode = MuxLeaf | MuxSplit;
export type MuxTree = MuxNode | null;
export type DropSide = "left" | "right" | "top" | "bottom";
export type MuxDirection = "left" | "right" | "up" | "down";
export interface UnitRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const MIN_RATIO = 0.08;
export const MAX_RATIO = 0.92;
export const MAX_DEPTH = 24;

const SIDES: Record<DropSide, { readonly dir: MuxSplit["dir"]; readonly first: boolean }> = {
  left: { dir: "row", first: true },
  right: { dir: "row", first: false },
  top: { dir: "column", first: true },
  bottom: { dir: "column", first: false },
};

const SIDE_RECTS: Record<DropSide, UnitRect> = {
  left: { x: 0, y: 0, w: 0.5, h: 1 },
  right: { x: 0.5, y: 0, w: 0.5, h: 1 },
  top: { x: 0, y: 0, w: 1, h: 0.5 },
  bottom: { x: 0, y: 0.5, w: 1, h: 0.5 },
};

const clampRatio = (r: number) =>
  Math.min(MAX_RATIO, Math.max(MIN_RATIO, Number.isFinite(r) ? r : 0.5));

export function isLeaf(n: MuxTree | undefined): n is MuxLeaf {
  return !!n && "id" in n && typeof n.id === "string";
}

export function leaf(id: string): MuxLeaf {
  return { id };
}

function collect(n: MuxTree, out: string[]): string[] {
  if (!n) return out;
  if (isLeaf(n)) out.push(n.id);
  else {
    collect(n.a, out);
    collect(n.b, out);
  }
  return out;
}

/** Agent ids in reading order (depth first, a before b). */
export function leaves(tree: MuxTree): string[] {
  return collect(tree, []);
}

export function has(tree: MuxTree, id: string): boolean {
  return leaves(tree).includes(id);
}

export function count(tree: MuxTree): number {
  return leaves(tree).length;
}

function mapLeaves(n: MuxNode, fn: (leafNode: MuxLeaf) => MuxNode): MuxNode {
  if (isLeaf(n)) return fn(n);
  return { ...n, a: mapLeaves(n.a, fn), b: mapLeaves(n.b, fn) };
}

/** Put `id` on `side` of the pane showing `target`; the two share its area equally. */
export function insert(tree: MuxTree, target: string, id: string, side: DropSide): MuxTree {
  if (!Object.hasOwn(SIDES, side)) throw new Error(`Unknown side: ${side}`);
  const { dir, first } = SIDES[side];
  if (!tree) return leaf(id);
  if (target === id) return tree;
  // An agent already shown moves: it leaves its old place first.
  const base = has(tree, id) ? remove(tree, id) : tree;
  if (!base) return leaf(id);
  if (!has(base, target)) return base;
  return mapLeaves(base, (n) => {
    if (n.id !== target) return n;
    const fresh = leaf(id);
    return { dir, ratio: 0.5, a: first ? fresh : n, b: first ? n : fresh };
  });
}

/** Take a pane out: its sibling takes the whole of their split's area. */
export function remove(tree: MuxTree, id: string): MuxTree {
  if (!tree) return null;
  if (isLeaf(tree)) return tree.id === id ? null : tree;
  const a = remove(tree.a, id);
  const b = remove(tree.b, id);
  if (!a) return b;
  if (!b) return a;
  return a === tree.a && b === tree.b ? tree : { ...tree, a, b };
}

function exchange(tree: MuxNode, x: string, y: string): MuxNode {
  return mapLeaves(tree, (n) => (n.id === x ? leaf(y) : n.id === y ? leaf(x) : n));
}

/** Show `next` in `prev`'s pane. If `next` is already shown, the two swap places. */
export function replace(tree: MuxTree, prev: string, next: string): MuxTree {
  if (!tree || prev === next || !has(tree, prev)) return tree;
  if (has(tree, next)) return exchange(tree, prev, next);
  return mapLeaves(tree, (n) => (n.id === prev ? leaf(next) : n));
}

/** The panes showing `a` and `b` trade places; shape and ratios stay. */
export function swap(tree: MuxTree, a: string, b: string): MuxTree {
  if (!tree || a === b || !has(tree, a) || !has(tree, b)) return tree;
  return exchange(tree, a, b);
}

/** The node at `path` ('' is the root; 'a'/'b' steps down), or null. */
export function at(tree: MuxTree, path: string): MuxNode | null {
  let n = tree;
  for (const step of path) {
    if (!n || isLeaf(n) || (step !== "a" && step !== "b")) return null;
    n = n[step];
  }
  return n;
}

/** Set the ratio of the split at `path`, clamped so no pane collapses. */
export function resize(tree: MuxTree, path: string, ratio: number): MuxTree {
  const target = at(tree, path);
  if (!tree || !target || isLeaf(target)) return tree;
  const rec = (m: MuxNode, i: number): MuxNode => {
    // `at` proved every node along the path is a split.
    const split = m as MuxSplit;
    if (i === path.length) return { ...split, ratio: clampRatio(ratio) };
    const step = path[i] as "a" | "b";
    return { ...split, [step]: rec(split[step], i + 1) };
  };
  return rec(tree, 0);
}

/** The 'a'/'b' steps from the root down to the pane showing `id`, or null. */
export function pathTo(tree: MuxTree, id: string): string | null {
  if (!tree) return null;
  if (isLeaf(tree)) return tree.id === id ? "" : null;
  const a = pathTo(tree.a, id);
  if (a !== null) return `a${a}`;
  const b = pathTo(tree.b, id);
  return b === null ? null : `b${b}`;
}

/** The path to the split nearest above `id` that runs along `dir`, or null. */
function splitAbove(tree: MuxTree, id: string, dir: MuxSplit["dir"]): string | null {
  const route = pathTo(tree, id);
  if (route === null) return null;
  for (let i = route.length - 1; i >= 0; i--) {
    const path = route.slice(0, i);
    if ((at(tree, path) as MuxSplit).dir === dir) return path;
  }
  return null;
}

/** Move the nearest divider along the direction's axis. */
export function nudge(tree: MuxTree, id: string, direction: MuxDirection, delta = 0.05): MuxTree {
  const dir = direction === "left" || direction === "right" ? "row" : "column";
  const path = splitAbove(tree, id, dir);
  if (path === null) return tree;
  const sign = direction === "right" || direction === "down" ? 1 : -1;
  return resize(tree, path, (at(tree, path) as MuxSplit).ratio + sign * delta);
}

// Panes a subtree occupies along `dir`; a split across it counts as one.
function weight(n: MuxNode, dir: MuxSplit["dir"]): number {
  if (isLeaf(n) || n.dir !== dir) return 1;
  return weight(n.a, dir) + weight(n.b, dir);
}

function equalizeNode(n: MuxNode): MuxNode {
  if (isLeaf(n)) return n;
  const a = weight(n.a, n.dir);
  const b = weight(n.b, n.dir);
  return { ...n, ratio: clampRatio(a / (a + b)), a: equalizeNode(n.a), b: equalizeNode(n.b) };
}

/** Every pane along an axis gets the same size. */
export function equalize(tree: MuxTree): MuxTree {
  return tree && equalizeNode(tree);
}

function place(n: MuxNode, box: UnitRect, out: Map<string, UnitRect>): void {
  if (isLeaf(n)) {
    out.set(n.id, box);
  } else if (n.dir === "row") {
    const w = box.w * n.ratio;
    place(n.a, { x: box.x, y: box.y, w, h: box.h }, out);
    place(n.b, { x: box.x + w, y: box.y, w: box.w - w, h: box.h }, out);
  } else {
    const h = box.h * n.ratio;
    place(n.a, { x: box.x, y: box.y, w: box.w, h }, out);
    place(n.b, { x: box.x, y: box.y + h, w: box.w, h: box.h - h }, out);
  }
}

/** Each pane's rectangle in the unit square. */
export function rects(tree: MuxTree): Map<string, UnitRect> {
  const out = new Map<string, UnitRect>();
  if (tree) place(tree, { x: 0, y: 0, w: 1, h: 1 }, out);
  return out;
}

const GAPS: Record<MuxDirection, (me: UnitRect, r: UnitRect) => number> = {
  left: (me, r) => me.x - (r.x + r.w),
  right: (me, r) => r.x - (me.x + me.w),
  up: (me, r) => me.y - (r.y + r.h),
  down: (me, r) => r.y - (me.y + me.h),
};

/** Of the panes beyond that edge that overlap `id` across: the nearest, then the most in line. */
export function neighbor(tree: MuxTree, id: string, direction: MuxDirection): string | null {
  const all = rects(tree);
  const me = all.get(id);
  if (!me) return null;
  const eps = 1e-9;
  const horiz = direction === "left" || direction === "right";
  let best: string | null = null;
  let bestGap = Infinity;
  let bestOff = Infinity;
  for (const [other, r] of all) {
    if (other === id) continue;
    const gap = GAPS[direction](me, r);
    if (gap < -eps) continue;
    const overlap = horiz
      ? Math.min(me.y + me.h, r.y + r.h) - Math.max(me.y, r.y)
      : Math.min(me.x + me.w, r.x + r.w) - Math.max(me.x, r.x);
    if (overlap <= eps) continue;
    const off = horiz
      ? Math.abs(r.y + r.h / 2 - (me.y + me.h / 2))
      : Math.abs(r.x + r.w / 2 - (me.x + me.w / 2));
    if (best === null || gap < bestGap - eps || (Math.abs(gap - bestGap) <= eps && off < bestOff)) {
      best = other;
      bestGap = gap;
      bestOff = off;
    }
  }
  return best;
}

/** The pane before / after `id` in reading order, wrapping around. */
export function cycle(tree: MuxTree, id: string, step: 1 | -1): string | null {
  const ids = leaves(tree);
  const i = ids.indexOf(id);
  if (i < 0 || ids.length < 2) return null;
  return ids[(i + step + ids.length) % ids.length] ?? null;
}

/** The nearest edge to a point of a pane, given as fractions of its width and height. */
export function dropSide(x: number, y: number): DropSide {
  const distance: Record<DropSide, number> = { left: x, right: 1 - x, top: y, bottom: 1 - y };
  return (["right", "top", "bottom"] as const).reduce<DropSide>(
    (best, side) => (distance[side] < distance[best] ? side : best),
    "left",
  );
}

/** The half of a pane a drop on `side` would give the new terminal. */
export function sideRect(side: DropSide): UnitRect {
  return { ...SIDE_RECTS[side] };
}

/** A layout from untrusted JSON (storage, a message), checked; null if it is not one. */
export function parse(raw: unknown, { maxPanes = 64 }: { maxPanes?: number } = {}): MuxTree {
  const seen = new Set<string>();
  const rec = (value: unknown, depth: number): MuxNode => {
    if (!value || typeof value !== "object" || depth > MAX_DEPTH) throw new Error("bad");
    const n = value as Record<string, unknown>;
    if (typeof n.id === "string") {
      if (!n.id || n.id.length > 200 || seen.has(n.id)) throw new Error("bad");
      seen.add(n.id);
      if (seen.size > maxPanes) throw new Error("bad");
      return leaf(n.id);
    }
    if (n.dir !== "row" && n.dir !== "column") throw new Error("bad");
    return {
      dir: n.dir,
      ratio: clampRatio(Number(n.ratio)),
      a: rec(n.a, depth + 1),
      b: rec(n.b, depth + 1),
    };
  };
  try {
    return rec(raw, 0);
  } catch {
    return null;
  }
}

/** What takes the focus when `id` closes: the first leaf across the split directly above it. */
export function sibling(tree: MuxTree, id: string): string | null {
  const path = pathTo(tree, id);
  if (!path) return null;
  const parent = at(tree, path.slice(0, -1)) as MuxSplit;
  return leaves(path.endsWith("a") ? parent.b : parent.a)[0] ?? null;
}
