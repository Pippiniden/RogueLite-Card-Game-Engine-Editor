import { storageKey, type Content } from '../engine/content.ts';
import type { CodexTab, UiRules } from '../engine/types.ts';

/* ===== Player settings (☰ menu): game speed and volumes, kept per game in localStorage.
   What the menu and the codex offer is the author's choice: rules.json → ui (see UiRules). ===== */

export interface PlayerSettings {
  /** 1 = normal; battle pauses and effects are divided by it */
  speed: number;
  /** 0..1, multiplied with audio.json's volumes */
  bgm: number;
  se: number;
}

const DEFAULTS: PlayerSettings = { speed: 1, bgm: 1, se: 1 };
let current: PlayerSettings = { ...DEFAULTS };
let content: Content | null = null;

export function loadSettings(c: Content): PlayerSettings {
  content = c;
  try {
    const t = localStorage.getItem(storageKey(c, 'settings'));
    if (t) current = { ...DEFAULTS, ...JSON.parse(t) as Partial<PlayerSettings> };
  } catch { /* no storage */ }
  const speeds = uiRules(c).speeds;
  if (!speeds.includes(current.speed)) current.speed = 1;
  return current;
}
export const settings = (): PlayerSettings => current;
export function saveSettings(patch: Partial<PlayerSettings>) {
  current = { ...current, ...patch };
  if (content) try { localStorage.setItem(storageKey(content, 'settings'), JSON.stringify(current)); } catch { /* ignore */ }
}
/** the current game speed (1 when reduced motion is preferred is still the player's choice) */
export const speed = () => (current.speed > 0 ? current.speed : 1);
/** a duration in ms at the current game speed */
export const scaled = (ms: number) => ms / speed();

export const CODEX_TABS: CodexTab[] = ['cards', 'relics', 'potions', 'enemies'];

/** rules.json → ui with every default filled in */
export function uiRules(c: Content) {
  const u: UiRules = c.rules.ui ?? {};
  const cx = u.codex ?? {}, m = u.menu ?? {};
  const tabs = (cx.tabs ?? CODEX_TABS).filter(t => CODEX_TABS.includes(t));
  const codex = cx.enabled !== false && tabs.length > 0;
  return {
    codex,
    codexTabs: tabs,
    discovery: !!cx.discovery,
    codexFromTitle: codex && cx.fromTitle !== false,
    codexFromMenu: codex && cx.fromMenu !== false,
    menu: m.enabled !== false,
    speeds: (m.speeds ?? [1, 1.5, 2, 3]).filter(n => typeof n === 'number' && n > 0),
    volume: m.volume !== false,
    quit: m.quit !== false,
  };
}
