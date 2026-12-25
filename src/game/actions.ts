import type { App } from './app.ts';
import type { ActionName, RunActionName } from './registry-names.ts';
import { newRun, leaveNode, restHeal, takeGold, takePotion } from '../engine/run.ts';
import { beginBattle, endTurn, confirmChoice, useRelic } from './battle.ts';
import { playPrologue } from './prologue.ts';
import { ascUnlocked, anyAscUnlocked, selectedAsc } from './progress.ts';

/* ===== Actions the layout can call with on="tap: name(args) → TARGET".
   Return false to stop the automatic move to TARGET (the action navigates itself).
   Plugins can add more with registerAction(name, fn). ===== */

export type Action = (app: App, args: string[], target: string) => void | false;

export function resumeRun(app: App): void {
  const run = app.run!;
  switch (run.phase) {
    case 'battle': beginBattle(app); return;
    case 'reward': case 'treasure': app.go('REWARD'); return;
    case 'rest': app.ui.restDone = false; app.go('REST'); return;
    case 'shop': app.go('SHOP'); return;
    case 'event': app.go('EVENT'); return;
    case 'won': case 'lost': app.go('RESULT'); return;
    default: app.go('MAP');
  }
}

export function startRunWith(app: App, charId: string, seed?: number, asc = selectedAsc(app, charId)) {
  const origin = app.content.origins.has(app.ui.originId) ? app.ui.originId : undefined;
  app.run = newRun(app.content, charId, seed, asc, origin);
  app.playlog.begin(app.run);
  app.save();
  playPrologue(app); // covers the screen opened below
  resumeRun(app); // the map, or the start event (Neow) when the rules have one
}

/** the character select screen, or straight into the run when there is nothing to pick */
function toCharSelect(app: App): false {
  const chars = app.selectableCharacters();
  if (!chars.some(c => c.id === app.ui.charId)) app.ui.charId = chars[0].id;
  // the select screen also appears for one character once an ascension level is unlocked
  if ((chars.length > 1 || anyAscUnlocked(app)) && app.layout.screens.has('CHARSELECT')) {
    app.ui.asc = ascUnlocked(app, app.ui.charId);
    app.go('CHARSELECT'); return false;
  }
  startRunWith(app, chars[0].id, app.ui.seed ?? undefined, 0);
  return false;
}

const BUILTIN: Record<Exclude<ActionName, 'open' | 'close' | 'openIf' | RunActionName>, Action> = {
  newRun(app) {
    // origins are picked first, on their own screen
    const origins = app.playableOrigins();
    if (origins.length && app.layout.screens.has('ORIGINSELECT')) {
      if (!origins.some(o => o.id === app.ui.originId)) app.ui.originId = origins[0].id;
      app.go('ORIGINSELECT'); return false;
    }
    app.ui.originId = '';
    return toCharSelect(app);
  },
  pickOrigin(app) { return toCharSelect(app); },
  startRun(app) { startRunWith(app, app.ui.charId || app.selectableCharacters()[0].id, app.ui.seed ?? undefined); return false; },
  continueRun(app) {
    const r = app.loadSave(); if (!r) return false;
    app.run = r;
    app.playlog.resume(r, app.loadLog());
    app.save();
    resumeRun(app);
    return false;
  },
  abandonRun(app) { app.clearSave(); app.run = null; app.refresh(); },
  toTitle(app) { app.run = null; },
  showPile(app, args) { app.ui.pile = (args[0] as 'draw' | 'discard' | 'exhaust' | 'hand') || 'draw'; },
  endTurn(app) { endTurn(app); },
  confirmChoice(app) { confirmChoice(app); },
  useRelic(app) {
    const id = app.ui.relicUse, option = app.ui.relicOption;
    if (id && option === null && app.content.relics.get(id)?.use?.options?.length) return false; // nothing picked yet
    app.ui.relicUse = null; app.refresh();
    if (id) useRelic(app, id, option ?? undefined);
    return false;
  },
  closeRelicUse(app) { app.ui.relicUse = null; app.refresh(); return false; },
  leaveNode(app) {
    if (!app.run) return;
    const p = app.run.pending;
    if (p) {
      // the button reads "skip the card": leftovers that cost nothing are picked up on the way out
      if (p.gold && !p.goldTaken) { takeGold(app.run); app.sound.se('coin'); }
      if (p.potion && !p.potionTaken) takePotion(app.run); // stays behind only when the belt is full
      // a relic can ask for choices when taken, so it is never taken silently: warn once, a second press leaves it
      const relicLeft = (!p.relicTaken && (!!p.relic || !!p.altRelic || !!p.relicChoices?.length)) || (!!p.keyRelic && !p.keyTaken);
      if (relicLeft && !app.ui.leaveWarned) { app.ui.leaveWarned = true; app.save(); app.banner(app.t('reward.relicLeft'), 1600); app.refresh(); return false; }
    }
    app.ui.leaveWarned = false;
    const nextAct = !!p?.nextAct;
    leaveNode(app.run, app.content); app.save();
    if (nextAct) { app.ui.actBanner = true; playPrologue(app); }
    // a new act can open with its start event (Ancients) before the map
    if (app.run.phase === 'event') { app.go('EVENT'); return false; }
  },
  restHeal(app) {
    if (!app.run || app.ui.restDone) return;
    const n = restHeal(app.content, app.run);
    app.ui.restDone = true; app.save();
    app.setFace('happy', 1200);
    app.sound.se('heal');
    app.vfx.float(app.node('player.hp'), `+${n}`, 'heal');
    app.refresh();
  },
  toggleSound(app) { app.sound.toggle(); app.refresh(); },
  setSeed(app) {
    // 8 hex digits as shown on the result screen; empty = random again
    const cur = app.ui.seed === null ? '' : (app.ui.seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const s = window.prompt(app.t('seed.prompt'), cur);
    if (s === null) return false;
    const t = s.trim();
    if (!t) app.ui.seed = null;
    else if (/^[0-9a-f]{1,8}$/i.test(t)) app.ui.seed = parseInt(t, 16) >>> 0;
    else app.banner(app.t('seed.invalid'), 1400);
    app.refresh();
    return false;
  },
  clearHistory(app) { app.clearHistory(); app.refresh(); return false; },
  showResult(app) { app.showResult(); return false; },
  openMenu(app) { app.sys.openMenu(); return false; },
  openCodex(app, args) { app.sys.openCodex(args[0] as never); return false; },
};

export const ACTIONS: Record<string, Action> = { ...BUILTIN };
export function registerAction(name: string, fn: Action) { ACTIONS[name] = fn; }
