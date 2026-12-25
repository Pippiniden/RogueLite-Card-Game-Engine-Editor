import type { Content } from '../engine/content.ts';
import { backgroundFor } from './skins.ts';

/* Start-up sequence: the pack's splash screens (author logo, notice …) → the loading screen (#boot) → the title.
   Set by the pack: rules.json → ui.splash (see SplashRules). A tap moves on to the next screen at once.
   index.html starts #boot hidden while the packs are read (.boot-hold) so that the loading screen does not flash before the logo;
   a pack without splash screens shows it as soon as the packs are read. ?nosplash skips the screens. */

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const FADE = 400;

function preload(url: string, limit: number) {
  const img = new Image();
  img.src = url;
  return Promise.race([img.decode().catch(() => undefined), wait(limit)]).then(() => img);
}

/** plays the splash screens, then shows the loading screen. Resolves when the loading screen is in front */
export async function playSplash(c: Content): Promise<void> {
  const boot = document.getElementById('boot');
  const screens = (c.rules.ui?.splash?.screens ?? []).filter(s => c.assets.has(s.image));
  if (!screens.length || new URLSearchParams(location.search).has('nosplash')) { boot?.classList.remove('boot-hold'); return; }

  const box = document.createElement('div');
  box.id = 'splash';
  document.body.appendChild(box);
  boot?.classList.remove('boot-hold'); // now under the splash: it shows when the splash fades away
  let skip: (() => void) | null = null;
  box.addEventListener('pointerdown', () => skip?.());

  const fade = reduce() ? 0 : FADE;
  for (const s of screens) {
    const img = await preload(c.assets.get(s.image)!, 1500);
    img.alt = '';
    img.draggable = false;
    // the new background fades in over the old one (white → dark would otherwise flash)
    const bg = document.createElement('div');
    bg.className = 'splash-bg';
    bg.style.background = s.background ?? '#000';
    box.querySelector('img')?.remove();
    box.append(bg, img);
    const old = [...box.querySelectorAll('.splash-bg')].slice(0, -1);
    if (old.length) void bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade }).finished.then(() => old.forEach(o => o.remove()), () => undefined);
    const tapped = new Promise<void>(r => { skip = r; });
    // fade in (a tap cuts it short), stay, fade out
    const fin = img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade, fill: 'forwards' });
    await Promise.race([fin.finished.catch(() => undefined), tapped]);
    await Promise.race([wait(Math.max(0, (s.ms ?? 2500) - fade)), tapped]);
    const from = getComputedStyle(img).opacity; // a tap during the fade-in fades out from where it got to
    fin.cancel();
    await img.animate([{ opacity: from }, { opacity: 0 }], { duration: fade, fill: 'forwards' }).finished.catch(() => undefined);
  }
  skip = null;
  await box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, fill: 'forwards' }).finished.catch(() => undefined);
  box.remove();
}

/** keeps the loading screen up for rules.json → ui.splash.loadingMs while the title's pictures load, then fades it out */
export async function endLoading(c: Content, shownAt: number) {
  const boot = document.getElementById('boot');
  if (!boot) return;
  const sp = c.rules.ui?.splash;
  if (sp) {
    const urls = [backgroundFor(c, 'TITLE'), c.assets.get('ui.title_logo')].filter((u): u is string => !!u);
    await Promise.all([wait(Math.max(0, (sp.loadingMs ?? 0) - (performance.now() - shownAt))), ...urls.map(u => preload(u, 4000))]);
  }
  boot.classList.add('boot-out');
  setTimeout(() => boot.remove(), reduce() ? 0 : 500);
}
