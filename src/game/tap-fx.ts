import type { Content } from '../engine/content.ts';
import type { TapFxConfig } from '../engine/types.ts';

/* Tap effect: small diamond outlines burst from wherever the player taps.
   Turned on and tuned by the pack: rules.json → ui.tapFx (see TapFxConfig). The look is in style.css (.tap-fx-p).
   Drawn on a fixed layer over the whole window, so the sizes are screen pixels whatever the stage's scale.
   It only watches pointerdown (capture), so it never changes what a tap does. */

export const TAP_FX_DEFAULTS: TapFxConfig = {
  count: 3, groups: 3, size: 16, stroke: 2.5, distance: 18, duration: 1000, opacity: 0.33,
  sat: 100, light: 78, baseAngle: 90, spread: 130, jitter: 59, randomize: 0.5,
  hueMin: 0, hueMax: 360, spin: 154, glow: 5, highlight: 1,
};

let layer: HTMLElement | null = null;
let cfg: TapFxConfig | null = null;

/** reads rules.json → ui.tapFx and starts (or stops) the effect; safe to call again after the packs change */
export function installTapFx(c: Content) {
  const t = c.rules.ui?.tapFx;
  cfg = t ? { ...TAP_FX_DEFAULTS, ...(typeof t === 'object' ? t : {}) } : null;
  if (!cfg || layer) return;
  layer = document.createElement('div');
  layer.className = 'tap-fx-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  addEventListener('pointerdown', ev => { if (cfg && ev.button <= 0) spawn(cfg, ev.clientX, ev.clientY); }, { capture: true, passive: true });
}

function spawn(c: TapFxConfig, x: number, y: number) {
  if (!layer) return;
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const vary = (v: number) => v * (1 + rnd(-c.randomize, c.randomize));
  const g = Math.max(1, Math.round(c.groups));
  for (let i = 0; i < c.count; i++) {
    // shapes go to the groups in turn; the groups are spread evenly from one edge of `spread` to the other
    const gi = i % g;
    const centre = g === 1 ? c.baseAngle : c.baseAngle - c.spread / 2 + (c.spread * gi) / (g - 1);
    const ang = ((centre + rnd(-c.jitter, c.jitter)) * Math.PI) / 180;
    const dist = vary(c.distance);
    const p = document.createElement('div');
    p.className = 'tap-fx-p';
    const s = p.style;
    s.left = `${x}px`;
    s.top = `${y}px`;
    s.setProperty('--size', `${vary(c.size).toFixed(1)}px`);
    s.setProperty('--stroke', `${c.stroke}px`);
    s.setProperty('--color', `hsl(${Math.floor(rnd(c.hueMin, c.hueMax))},${c.sat}%,${c.light}%)`);
    s.setProperty('--dx', `${(Math.cos(ang) * dist).toFixed(1)}px`);
    s.setProperty('--dy', `${(Math.sin(ang) * dist).toFixed(1)}px`);
    s.setProperty('--spin', `${rnd(-c.spin, c.spin).toFixed(0)}deg`);
    s.setProperty('--glow', `${c.glow}px`);
    s.setProperty('--hl', c.highlight ? '1' : '0');
    s.setProperty('--duration', `${Math.round(vary(c.duration))}ms`);
    s.setProperty('--alpha', String(c.opacity));
    p.addEventListener('animationend', e => { if (e.animationName === 'tap-fx-fade') p.remove(); });
    layer.appendChild(p);
  }
}
