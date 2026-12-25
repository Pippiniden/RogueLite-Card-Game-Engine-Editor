import type { App } from './app.ts';
import { storageKey } from '../engine/content.ts';
import { maxAscension, clampAsc } from '../engine/ascension.ts';

/* ===== Ascension progress: the highest level unlocked per character, kept per game in localStorage.
   Winning at level N unlocks N + 1. The editor's play test (embedded) has every level open. ===== */

type Unlocked = Record<string, number>;
let memory: Unlocked = {};

function read(app: App): Unlocked {
  if (app.embedded) return memory;
  try { const t = localStorage.getItem(storageKey(app.content, 'ascension')); return t ? JSON.parse(t) as Unlocked : {}; } catch { return {}; }
}
function write(app: App, u: Unlocked) {
  if (app.embedded) { memory = u; return; }
  try { localStorage.setItem(storageKey(app.content, 'ascension'), JSON.stringify(u)); } catch { /* storage may be unavailable */ }
}

/** highest level this character may start at */
export function ascUnlocked(app: App, charId: string): number {
  if (app.embedded) return maxAscension(app.content);
  return clampAsc(app.content, read(app)[charId] ?? 0);
}
export const anyAscUnlocked = (app: App) => app.playableCharacters().some(ch => ascUnlocked(app, ch.id) > 0);

/* cleared at the top level: kept apart, since "unlocked" tops out at the max level before it is cleared */
let clearedMemory: Record<string, boolean> = {};
function readCleared(app: App): Record<string, boolean> {
  if (app.embedded) return clearedMemory;
  try { const t = localStorage.getItem(storageKey(app.content, 'ascclear')); return t ? JSON.parse(t) as Record<string, boolean> : {}; } catch { return {}; }
}
/** true once this character has won at the highest ascension level */
export function ascCleared(app: App, charId: string): boolean {
  return maxAscension(app.content) > 0 && !!readCleared(app)[charId];
}

/** call once when a run is won */
export function recordWin(app: App, charId: string, asc: number) {
  const max = maxAscension(app.content); if (!max) return;
  if (clampAsc(app.content, asc) >= max) {
    const c = readCleared(app); c[charId] = true;
    if (app.embedded) clearedMemory = c;
    else { try { localStorage.setItem(storageKey(app.content, 'ascclear'), JSON.stringify(c)); } catch { /* storage may be unavailable */ } }
  }
  const u = read(app);
  const next = Math.min(max, asc + 1);
  if ((u[charId] ?? 0) < next) { u[charId] = next; write(app, u); }
}

/** the level picked on the select screen, kept within what this character has unlocked */
export function selectedAsc(app: App, charId: string): number {
  return Math.min(app.ui.asc ?? 0, ascUnlocked(app, charId));
}
