import type { App } from './app.ts';
import { actDef, actName, actPrologue, actRegion } from '../engine/run.ts';
import { backgroundFor } from './skins.ts';

/* The narration shown when an act begins (rules.json → acts[].prologues): the lines come up one after another over
   the whole stage, then the act's name. The first tap shows everything at once, the next one closes it.
   It only covers the screen that is already open under it, so the run itself does not wait for it.
   The same cover plays once before the title (rules.json → ui.splash.prologue); there the first tap already closes it,
   and it goes away by itself after the last line. */

const FADE = 450;
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** covers the stage with the current act's narration. Does nothing when the act has none */
export function playPrologue(app: App): void {
  const run = app.run;
  const lines = run ? actPrologue(app.content, run) : [];
  if (!run || !lines.length) return;
  const bg = backgroundFor(app.content, 'PROLOGUE', actRegion(app.content, run)?.backgrounds?.PROLOGUE ?? actDef(app.content, run.act ?? 0).backgrounds?.PROLOGUE);
  narrate(app, { lines, name: actName(app.content, run), bg })();
}

/** covers the title with the pack's opening lines. Returns the function that starts them (call it when the loading screen goes), or null */
export function openingPrologue(app: App): (() => void) | null {
  const lines = app.content.rules.ui?.splash?.prologue ?? [];
  return lines.length ? narrate(app, { lines, bg: backgroundFor(app.content, 'TITLE'), opening: true }) : null;
}

function narrate(app: App, o: { lines: string[]; name?: string; bg: string | null; opening?: boolean }): () => void {
  app.stage.querySelector('.prologue')?.remove();

  const box = document.createElement('div');
  box.className = `prologue${o.opening ? ' opening' : ''}`;
  box.tabIndex = -1;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', o.name ?? app.t('game.title'));
  if (o.bg) box.style.setProperty('--prologue-bg', `url("${o.bg}")`);
  const add = (cls: string, text: string, parent: HTMLElement) => {
    const el = document.createElement('p'); el.className = cls; el.textContent = text; parent.appendChild(el); return el;
  };
  const body = document.createElement('div'); body.className = 'prologue-body'; box.appendChild(body);
  const steps = [...o.lines.map(l => add('prologue-line', l, body)), ...(o.name ? [add('prologue-name', o.name, body)] : [])];
  const hint = add('prologue-hint', app.t('prologue.skip'), box);

  let next = 0, timer = 0, closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    box.classList.add('out');
    setTimeout(() => box.remove(), reduce() ? 0 : FADE);
  };
  const done = () => {
    hint.textContent = app.t('prologue.next'); box.classList.add('done');
    if (o.opening) timer = window.setTimeout(close, 3500);
  };
  const step = () => {
    steps[next++].classList.add('on');
    if (next >= steps.length) { done(); return; }
    // longer lines stay alone longer, so each can be read before the next one comes
    timer = window.setTimeout(step, 900 + steps[next - 1].textContent!.length * 55);
  };
  const showAll = () => {
    clearTimeout(timer);
    next = steps.length;
    box.classList.add('fast');
    steps.forEach(s => s.classList.add('on'));
    done();
  };
  const advance = () => { if (o.opening || next >= steps.length) close(); else showAll(); };
  // on click, not pointerdown: the cover must still be there when the click lands, or it would press the button below
  box.addEventListener('click', ev => { ev.stopPropagation(); advance(); });
  box.addEventListener('keydown', ev => {
    ev.stopPropagation();
    ev.preventDefault();
    if (!ev.repeat && ['Enter', ' ', 'Escape'].includes(ev.key)) advance();
  });
  app.stage.appendChild(box);
  box.focus({ preventScroll: true });
  return () => { if (closing) return; if (reduce()) showAll(); else timer = window.setTimeout(step, 500); };
}
