import { buildTree } from './qlayout-core.js';
import type { BuiltScreen, Layout, QEl, QScreen } from './layout.ts';

/* ===== Fitting a screen to the window =====
   A layout is drawn for one phone size (390×844) including the strips under the clock and the home bar (safe).
   In a phone's browser the address bar takes ~20% of the height, so scaling the whole drawing down leaves wide
   margins at both sides. Instead:
   1. only the part inside the safe strips has to fit; the strips are given exactly what the device needs
   2. on a phone, height is taken out of the places that can spare it ("squeeze") until the screen is as wide as the window:
      empty gaps, scroll="y" boxes, and elements with shrink="N" (may lose up to N px; shrink="0" = never)
   Dialogs move with the shorter screen and only get shorter when they would not fit. */

export interface Insets { t: number; b: number }
export interface Box { y: number; h: number }
export interface Fit {
  /** scale of the stage */ s: number;
  /** height taken out of the screen */ squeeze: number;
  /** where the layout's y=0 is on the stage */ oy: number;
  /** height of the visible area in layout units */ view: number;
  /** device insets in layout units */ safeT: number; safeB: number;
}

/** empty bands keep this much */
const MIN_GAP = 8;
/** a dialog keeps this much of its outer margin (top + bottom) */
const MIN_MARGIN = 16;
/** air under the last element (CSS px) where the device has no home bar strip */
const MIN_BOTTOM = 6;
/** a scroll box without shrink= may lose this share of its height */
const SCROLL_SHARE = 0.5;
/** wider windows (tablet, PC) are never squeezed: there the height is the limit anyway */
const PHONE_RATIO = 0.75;

const shrinkOf = (e: QEl): number => {
  if (e.attrs.shrink !== undefined) return Math.max(0, Math.min(e.h, Number(e.attrs.shrink) || 0));
  return e.attrs.scroll === 'y' ? e.h * SCROLL_SHARE : 0;
};

interface Seg { a: number; b: number; cap: number }

/** cut [from, to] at every edge and work out how much each piece can lose */
function segments(els: QEl[], from: number, to: number, screenH: number, gaps: boolean, kids: Map<string, QEl[]>): Seg[] {
  const holdsShrinker = (e: QEl): boolean => (kids.get(e.uid) ?? []).some(k => shrinkOf(k) > 0 || holdsShrinker(k));
  const parts = els.filter(e => e.h < screenH * 0.9); // full-screen pictures are backgrounds
  const cuts = new Set([from, to]);
  for (const e of parts) for (const y of [e.y, e.y + e.h]) if (y > from && y < to) cuts.add(y);
  const ys = [...cuts].sort((x, y) => x - y);
  const over = (e: QEl, a: number, b: number) => e.y < b && e.y + e.h > a;
  const shrinkers = parts.filter(e => shrinkOf(e) > 0);
  const solid = parts.filter(e => shrinkOf(e) <= 0 && !holdsShrinker(e));
  const segs: Seg[] = ys.slice(1).map((b, i) => ({ a: ys[i], b, cap: 0 }));
  const free = segs.filter(g => !solid.some(e => over(e, g.a, g.b)));
  for (const e of shrinkers) {
    const mine = free.filter(g => over(e, g.a, g.b));
    const len = mine.reduce((n, g) => n + g.b - g.a, 0);
    if (!len) continue;
    const share = Math.min(1, shrinkOf(e) / len);
    for (const g of mine) g.cap = Math.max(g.cap, (g.b - g.a) * share);
  }
  if (gaps) for (const g of free) if (!parts.some(e => over(e, g.a, g.b))) g.cap = Math.max(0, g.b - g.a - MIN_GAP);
  return segs;
}
const total = (segs: Seg[]) => segs.reduce((n, g) => n + g.cap, 0);

/** y → y after taking `take` px out of the segments, in proportion to what each can lose */
function squash(segs: Seg[], take: number): (y: number) => number {
  const cap = total(segs), k = cap > 0 ? Math.min(1, take / cap) : 0;
  return y => {
    let cut = 0;
    for (const g of segs) {
      if (y <= g.a) break;
      cut += g.cap * k * Math.min(1, (y - g.a) / (g.b - g.a));
    }
    return y - cut;
  };
}

interface Plan { main: QEl[]; dialogs: { root: QEl; inner: QEl[]; segs: Seg[] }[]; segs: Seg[]; cap: number }
const plans = new WeakMap<QScreen, Plan>();

function planOf(s: QScreen, safe: Insets): Plan {
  const known = plans.get(s); if (known) return known;
  const { kids, parent } = buildTree(s.els) as { kids: Map<string, QEl[]>; parent: Map<string, string | null> };
  const byUid = new Map(s.els.map(e => [e.uid, e]));
  const overlay = (e: QEl): QEl | null => {
    for (let x: QEl | undefined = e; x; x = byUid.get(parent.get(x.uid) ?? '')) if (x.attrs.layer === 'overlay') return x;
    return null;
  };
  const top = safe.t, bottom = s.h - safe.b, core = bottom - top;
  const main = s.els.filter(e => !overlay(e));
  const segs = segments(main, top, bottom, s.h, true, kids);
  const dialogs = s.els.filter(e => e.attrs.layer === 'overlay').map(root => {
    const inner = s.els.filter(e => e !== root && overlay(e) === root);
    return { root, inner, segs: segments(inner, root.y, root.y + root.h, s.h, false, kids) };
  });
  // a dialog that cannot get short enough limits the whole screen
  const room = dialogs.map(d => { const m = core - d.root.h; return m - Math.min(m, MIN_MARGIN) + total(d.segs); });
  const plan = { main, dialogs, segs, cap: Math.max(0, Math.floor(Math.min(total(segs), ...room))) };
  plans.set(s, plan);
  return plan;
}

/** scale and offsets for a window of W×H px whose clock / home bar take `inset` px */
export function computeFit(s: QScreen, layout: Layout, W: number, H: number, inset: Insets): Fit {
  const { t, b } = layout.safe, core = s.h - t - b;
  const bottom = b ? Math.max(inset.b, MIN_BOTTOM) : inset.b;
  const avail = Math.max(1, H - inset.t - bottom);
  const wide = W / s.w;
  const squeeze = W / H < PHONE_RATIO ? Math.min(Math.max(0, Math.ceil(core - avail / wide)), planOf(s, layout.safe).cap) : 0;
  const scale = Math.min(wide, avail / (core - squeeze));
  const slack = Math.max(0, avail / scale - (core - squeeze));
  const safeT = inset.t / scale, safeB = bottom / scale;
  return { s: scale, squeeze, oy: safeT + slack * (t + b ? t / (t + b) : 0.5) - t, view: H / scale, safeT, safeB };
}

/** where every element goes when `squeeze` px are taken out of the screen */
export function squeezedBoxes(s: QScreen, safe: Insets, squeeze: number): Map<string, Box> {
  const plan = planOf(s, safe), out = new Map<string, Box>();
  const put = (e: QEl, f: (y: number) => number) => { const y = Math.round(f(e.y)); out.set(e.uid, { y, h: Math.round(f(e.y + e.h)) - y }); };
  const f = squash(plan.segs, squeeze);
  for (const e of plan.main) put(e, f);
  const core = s.h - safe.t - safe.b;
  for (const { root, inner, segs } of plan.dialogs) {
    const m = core - root.h, left = Math.max(Math.min(m, MIN_MARGIN), m - squeeze);
    const g = squash(segs, squeeze - (m - left));
    const move = (m > 0 ? safe.t + (root.y - safe.t) * left / m : root.y) - root.y;
    for (const e of [root, ...inner]) put(e, y => g(y) + move);
  }
  return out;
}

/** move the built screen's boxes; widgets read the new size from node.spec */
export function applySqueeze(built: BuiltScreen, safe: Insets, squeeze: number) {
  const boxes = squeezedBoxes(built.source, safe, squeeze);
  for (const n of built.nodes) {
    const b = boxes.get(n.spec.uid); if (!b) continue;
    n.spec.y = b.y; n.spec.h = b.h;
    // nodes come parent-first
    n.el.style.top = `${b.y - (n.parent?.spec.y ?? 0)}px`;
    n.el.style.height = `${b.h}px`;
    // a square picture (a round portrait) stays square: it gets narrower too, around its centre
    if (n.spec.type === 'image' && n.spec.w === n.fullH) {
      n.el.style.width = `${b.h}px`;
      n.el.style.left = `${n.spec.x + (n.spec.w - b.h) / 2 - (n.parent?.spec.x ?? 0)}px`;
    }
  }
  built.body.style.height = `${built.source.h - squeeze}px`;
}

/** the strips taken by the clock / notch and the home bar, in CSS px (style.css: --sat / --sab) */
export function deviceInsets(): Insets {
  const cs = getComputedStyle(document.documentElement);
  return { t: parseFloat(cs.getPropertyValue('--sat')) || 0, b: parseFloat(cs.getPropertyValue('--sab')) || 0 };
}
