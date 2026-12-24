import type { VfxPresets, VfxStep } from '../engine/types.ts';
import { speed } from './settings.ts';

/* Effect presets from vfx.json, played with the Web Animations API.
   New "fx" kinds are added in FX below; the data decides which preset each moment uses. */

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

type FxFn = (el: HTMLElement, s: VfxStep, stage: HTMLElement) => Animation | void;

const FX: Record<string, FxFn> = {
  flash: (el, s) => el.animate([{ filter: 'brightness(2.6) saturate(0)' }, { filter: 'none' }], { duration: Number(s.ms ?? 90) }),
  shake: (el, s) => {
    const px = Number(s.px ?? 6);
    return el.animate([0, -px, px, -px * 0.6, px * 0.4, 0].map(x => ({ translate: `${x}px 0` })), { duration: Number(s.ms ?? 220) });
  },
  lunge: (el, s) => el.animate([{ scale: '1' }, { scale: String(s.scale ?? 1.12), offset: 0.4 }, { scale: '1' }], { duration: Number(s.ms ?? 280), easing: 'ease-out' }),
  glow: (el, s) => el.animate([{ filter: `drop-shadow(0 0 0 ${s.color ?? '#fc6'})` }, { filter: `drop-shadow(0 0 18px ${s.color ?? '#fc6'})` }, { filter: 'none' }], { duration: Number(s.ms ?? 400) }),
  dissolve: (el, s) => {
    // the sink is added on top of the element's own translate (enemies are centred with translate: -50% -100%);
    // replacing it made a dying enemy jump down and to the right
    const ms = Number(s.ms ?? 600);
    rated(el.animate([{ translate: '0 0' }, { translate: '0 12px' }], { duration: ms, fill: 'forwards', composite: 'add' }));
    return el.animate([{ opacity: 1, filter: 'none' }, { opacity: 0, filter: 'blur(6px) brightness(1.8)' }], { duration: ms, fill: 'forwards' });
  },
  /** digital break-up: the sprite tears into colour-split slices, collapses into a scan line and scatters pixels */
  glitch: (el, s, stage) => {
    const ms = Number(s.ms ?? 750), c = String(s.color ?? '#3ce3ff'), m = 'rgba(255,40,140,.85)';
    if (reduce()) return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
    rated(el.animate([0, 7, -9, 6, -4, 2, 0].map(x => ({ translate: `${x}px 0` })), { duration: ms * 0.5, composite: 'add' }));
    const split = (x: number) => `drop-shadow(${-x}px 0 0 ${m}) drop-shadow(${x}px 0 0 ${c})`;
    const a = el.animate([
      { opacity: 1, filter: 'none', clipPath: 'inset(0 0 0 0)', scale: '1 1' },
      { filter: `brightness(1.7) ${split(6)}`, clipPath: 'inset(0 0 58% 0)', offset: 0.1 },
      { filter: `brightness(1.3) hue-rotate(80deg) ${split(-6)}`, clipPath: 'inset(42% 0 0 0)', offset: 0.2 },
      { filter: `brightness(2) ${split(4)}`, clipPath: 'inset(18% 0 34% 0)', offset: 0.3 },
      { filter: `brightness(1.5) ${split(-3)}`, clipPath: 'inset(0 0 0 0)', scale: '1 1', offset: 0.42 },
      { opacity: 1, filter: `brightness(3.5) saturate(0) drop-shadow(0 0 10px ${c})`, scale: '1.12 0.04', offset: 0.66 },
      { opacity: 0, filter: `brightness(4) drop-shadow(0 0 16px ${c})`, clipPath: 'inset(0 0 0 0)', scale: '0 0.02' },
    ], { duration: ms, fill: 'forwards', easing: 'ease-in' });
    // the scan line and the pixels fly on the stage, so they are not clipped or scaled with the sprite
    const { x, y, w } = centre(el, stage);
    const line = document.createElement('div');
    line.className = 'fx-scanline'; line.style.setProperty('--fc', c);
    line.style.left = `${x}px`; line.style.top = `${y}px`;
    stage.appendChild(line);
    rated(line.animate([{ width: '0px', opacity: 0 }, { width: `${w * 1.3}px`, opacity: 1, offset: 0.5 }, { width: `${w * 1.6}px`, opacity: 0 }], { duration: ms * 0.6, delay: ms * 0.45, fill: 'backwards' })).onfinish = () => line.remove();
    for (let i = 0; i < 14; i++) {
      const px = document.createElement('div');
      px.className = 'fx-pixel'; px.style.setProperty('--fc', i % 3 ? c : m);
      const size = 3 + Math.random() * 5;
      px.style.width = px.style.height = `${size}px`;
      px.style.left = `${x + (Math.random() - 0.5) * w * 0.8}px`; px.style.top = `${y + (Math.random() - 0.5) * 30}px`;
      stage.appendChild(px);
      const dx = (Math.random() - 0.5) * w * 1.4, dy = -20 - Math.random() * 90;
      rated(px.animate([{ translate: '0 0', opacity: 0 }, { translate: '0 0', opacity: 1, offset: 0.05 }, { translate: `${dx}px ${dy}px`, opacity: 0 }],
        { duration: ms * (0.6 + Math.random() * 0.5), delay: ms * (0.4 + Math.random() * 0.25), easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' })).onfinish = () => px.remove();
    }
    return a;
  },
  /** the sprite warms to a glow and fades while light motes drift up from it and melt away (boss deaths) */
  motes: (el, s, stage) => {
    const ms = Number(s.ms ?? 1600), c = String(s.color ?? '#ffd45a'), c2 = String(s.color2 ?? '#fff2b8'), n = Number(s.count ?? 55);
    if (reduce()) return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
    const { x, w, top, bottom } = centre(el, stage), h = bottom - top;
    for (let i = 0; i < n; i++) {
      const p = document.createElement('div');
      p.className = 'fx-mote'; p.style.setProperty('--fc', i % 4 ? c : c2);
      const size = 3 + Math.random() * 4;
      p.style.width = p.style.height = `${size}px`;
      p.style.left = `${x + (Math.random() - 0.5) * w * 0.7}px`; p.style.top = `${top + h * (0.1 + Math.random() * 0.8)}px`;
      stage.appendChild(p);
      const dx = (Math.random() - 0.5) * 90, dy = -(50 + Math.random() * 70);
      rated(p.animate([{ translate: '0 0', opacity: 0, scale: '1' }, { translate: '0 0', opacity: 1, scale: '1', offset: 0.12 }, { translate: `${dx}px ${dy}px`, opacity: 0, scale: '.3' }],
        { duration: ms * (0.9 + Math.random() * 0.6), delay: ms * (0.12 + Math.random() * 0.65), easing: 'ease-in-out', fill: 'backwards' })).onfinish = () => p.remove();
    }
    return el.animate([
      { opacity: 1, filter: 'none' },
      { opacity: 1, filter: `brightness(1.5) sepia(1) drop-shadow(0 0 12px ${c})`, offset: 0.4 },
      { opacity: 0, filter: `brightness(2) sepia(1) drop-shadow(0 0 18px ${c})` },
    ], { duration: ms, easing: 'ease-in', fill: 'forwards' });
  },
  screenShake: (_el, s, stage) => {
    const px = Number(s.px ?? 8);
    return stage.animate([0, px, -px, px * 0.5, -px * 0.3, 0].map((x, i) => ({ translate: `${x}px ${i % 2 ? -x / 2 : x / 3}px` })), { duration: Number(s.ms ?? 250), composite: 'add' });
  },
  vignette: (_el, s, stage) => {
    const v = document.createElement('div');
    v.className = 'fx-vignette';
    v.style.setProperty('--vc', String(s.color ?? 'rgba(200,30,30,.5)'));
    stage.appendChild(v);
    const a = v.animate([{ opacity: 1 }, { opacity: 0 }], { duration: Number(s.ms ?? 350) });
    a.onfinish = () => v.remove();
    return a;
  },
  fly: (el, s) => el.animate([{ translate: '0 0', scale: '1', opacity: 1 }, { translate: '0 -120px', scale: '0.8', opacity: 0 }], { duration: Number(s.ms ?? 240), fill: 'forwards' }),
};

/** extra animations started inside an fx follow the game speed too (play() only rates the one returned) */
function rated(a: Animation): Animation { if (speed() !== 1) a.playbackRate = speed(); return a; }

/** centre of an element in stage coordinates (the stage may be scaled to fit the window) */
function centre(el: HTMLElement, stage: HTMLElement) {
  const r = el.getBoundingClientRect(), sr = stage.getBoundingClientRect();
  const k = sr.width / stage.offsetWidth || 1;
  return { x: (r.left + r.width / 2 - sr.left) / k, y: (r.top + r.height / 2 - sr.top) / k, w: r.width / k, h: r.height / k, top: (r.top - sr.top) / k, bottom: (r.bottom - sr.top) / k };
}

interface Tally { total: number; hits: number; node: HTMLElement | null; timer: number }

export function registerFx(name: string, fn: FxFn) { FX[name] = fn; }

export class Vfx {
  presets: VfxPresets;
  stage: HTMLElement;
  constructor(presets: VfxPresets, stage: HTMLElement) { this.presets = presets; this.stage = stage; }
  play(name: string | undefined, el: HTMLElement | null): void {
    if (!name || !el) return;
    const steps = this.presets[name];
    if (!steps) return;
    for (const s of steps) {
      if (reduce() && s.fx !== 'dissolve' && s.fx !== 'glitch' && s.fx !== 'motes' && s.fx !== 'vignette') continue;
      const a = FX[s.fx]?.(el, s, this.stage);
      if (a && speed() !== 1) a.playbackRate = speed();
    }
  }
  /** when each floating number started, per spot: numbers fired close together are spread sideways instead of piling up */
  private recent = new Map<string, number[]>();
  /** running damage total per target (multi-hit cards, several poison-like ticks in a row) */
  private tallies = new Map<string, Tally>();

  /** floating number / word over an element */
  float(el: HTMLElement | null, text: string, kind: string) {
    if (!el) return;
    const p = centre(el, this.stage);
    const spot = `${Math.round(p.x)},${Math.round(p.top)}`, now = performance.now();
    const list = (this.recent.get(spot) ?? []).filter(t => now - t < 520 / speed());
    const i = list.length; list.push(now); this.recent.set(spot, list);
    // 0, right, left, further right, further left… and each one a little higher
    const dx = i ? (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 26 : 0, dy = -Math.min(i, 4) * 8;
    const f = document.createElement('div');
    f.className = `fx-float fx-${kind}`;
    f.textContent = text;
    f.style.left = `${p.x + dx}px`;
    f.style.top = `${p.top + p.h * 0.35 + dy}px`;
    this.stage.appendChild(f);
    const a = f.animate([{ translate: '-50% 0', opacity: 0, scale: '0.6' }, { translate: '-50% -18px', opacity: 1, scale: '1.15', offset: 0.2 }, { translate: '-50% -54px', opacity: 0, scale: '1' }], { duration: 900 / speed(), easing: 'ease-out' });
    a.onfinish = () => f.remove();
  }

  /** add a hit to the target's running total; from the second hit on, a "total" badge shows under it and counts up.
      below: true puts it under the element (the player's HP bar), otherwise over the lower part of the sprite. */
  tally(key: string, el: HTMLElement | null, amount: number, label: (total: number, hits: number) => string, below = false) {
    if (!el || amount <= 0) return;
    const t = this.tallies.get(key) ?? { total: 0, hits: 0, node: null, timer: 0 };
    this.tallies.set(key, t);
    t.total += amount; t.hits++;
    clearTimeout(t.timer);
    t.timer = window.setTimeout(() => this.endTally(key), 1500 / speed());
    if (t.hits < 2) return;
    const p = centre(el, this.stage);
    if (!t.node) {
      t.node = document.createElement('div');
      t.node.className = below ? 'fx-total' : 'fx-total mid';
      this.stage.appendChild(t.node);
      t.node.animate([{ opacity: 0, scale: '0.6' }, { opacity: 1, scale: '1' }], { duration: 160 / speed() });
    } else {
      t.node.animate([{ scale: '1.25' }, { scale: '1' }], { duration: 180 / speed(), easing: 'ease-out' });
    }
    t.node.innerHTML = label(t.total, t.hits);
    t.node.style.left = `${p.x}px`;
    // over the lower half of the sprite: the numbers rise from above it, and the HP bar under it stays visible
    t.node.style.top = `${below ? p.bottom + 22 : p.top + p.h * 0.62}px`;
  }

  /** close running totals (all of them, or one): a new card or a new turn starts a fresh count */
  endTally(key?: string) {
    for (const [k, t] of this.tallies) {
      if (key !== undefined && k !== key) continue;
      clearTimeout(t.timer);
      this.tallies.delete(k);
      const n = t.node; if (!n) continue;
      const a = n.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -10px' }], { duration: 420 / speed(), delay: key === undefined ? 350 / speed() : 0, fill: 'forwards', composite: 'add' });
      a.onfinish = () => n.remove();
    }
  }
}
