import type { App } from './app.ts';
import type { Frame } from '../engine/combat.ts';
import { startCombat, finishCombat } from '../engine/run.ts';
import type { CombatEvent } from '../engine/types.ts';
import { scaled } from './settings.ts';
import { reportError } from './error-report.ts';
import { recordWin } from './progress.ts';
import { cardLabel, type BattleInput } from './playlog.ts';

/* ===== Battle flow on screen: play the engine's frames with effects and sound, handle input ===== */

/** waits at the player's game speed (☰ menu) */
const sleep = (ms: number) => new Promise(r => setTimeout(r, scaled(matchMedia('(prefers-reduced-motion: reduce)').matches ? Math.min(ms, 120) : ms)));

export function beginBattle(app: App) {
  const cb = startCombat(app.content, app.run!);
  app.combat = cb;
  app.view = cb.snapshot();
  app.go('BATTLE');
  app.playlog.battleStart(app.run!);
  const frames = cb.start();
  app.playlog.battleDid(cb, null);
  void playFrames(app, frames);
}

/** write an input to the play log and show what it did */
function act(app: App, input: BattleInput, frames: Frame[], done = frames.length > 0) {
  if (done) { app.playlog.battleDid(app.combat!, input, frames); if (input.k === 'endTurn') app.saveLog(); }
  void playFrames(app, frames);
}

export const enemyEl = (app: App, uid: number) => app.screen?.root.querySelector<HTMLElement>(`.enemy[data-uid="${uid}"] .enemy-body`) ?? null;
const playerEl = (app: App) => app.node('player.hpBlock') ?? app.node('player.face');
const targetEl = (app: App, uid: number) => uid === 1 ? playerEl(app) : enemyEl(app, uid);

let chain: Promise<void> = Promise.resolve();
export function playFrames(app: App, frames: Frame[]): Promise<void> {
  // an error must not break the chain: a rejected chain would skip every later frame and leave input locked
  chain = chain.then(() => run(app, frames)).catch(e => reportError(e, 'battle'));
  return chain;
}

async function run(app: App, frames: Frame[]) {
  app.ui.busy = true;
  app.refreshBinds('battle.endTurn', 'hand');
  try {
    for (const f of frames) {
      try { await playFrame(app, f); }
      catch (e) { reportError(e, 'battle frame'); app.view = f.view; } // skip the effect, keep the state
    }
  } finally {
    app.ui.busy = false;
  }
  if (app.view?.choice) app.ui.picked = new Set();
  try { app.refresh(); } catch (e) { reportError(e, 'battle refresh'); }
  if (app.combat?.over) await endBattle(app);
}

async function playFrame(app: App, f: Frame) {
  const c = app.content;
  const mv = f.events.find((e): e is Extract<CombatEvent, { t: 'move' }> => e.t === 'move');
  if (mv) {
    const d = c.enemies.get(app.view?.enemies.find(e => e.uid === mv.actor)?.def ?? '');
    const isAttack = mv.intent.startsWith('attack');
    app.vfx.play(isAttack ? d?.vfx?.attack ?? 'enemy.attack' : d?.vfx?.buff ?? 'enemy.buff', enemyEl(app, mv.actor));
    app.sound.se(isAttack ? d?.sfx?.attack ?? 'enemyAttack' : 'buff');
    await sleep(isAttack ? 200 : 120);
  }
  app.view = f.view;
  app.refresh();
  let wait = 140;
  const defOf = (uid: number) => c.enemies.get(app.view?.enemies.find(e => e.uid === uid)?.def ?? '');
  const tally = (uid: number, amount: number) => app.vfx.tally(`t${uid}`, targetEl(app, uid), amount, totalLabel(app), uid === 1);
  for (const ev of f.events) {
    switch (ev.t) {
      case 'card': app.vfx.endTally(); app.sound.se('cardPlay'); break;
      case 'draw': app.sound.se('draw'); break;
      case 'shuffle': app.sound.se('shuffle'); break;
      case 'damage': {
        if (ev.target === 1) {
          if (ev.amount > 0) { app.vfx.play('player.hit', app.stage); app.setFace('hurt', 750); app.sound.se('playerHit'); }
          else if (ev.blocked > 0) { app.vfx.play('player.block', app.stage); app.sound.se('blocked'); }
          app.vfx.float(playerEl(app), ev.amount > 0 ? `-${ev.amount}` : app.t('fx.blocked'), ev.amount > 0 ? 'dmg' : 'blk');
          tally(1, ev.amount);
        } else {
          const def = defOf(ev.target);
          app.vfx.play(def?.vfx?.hit ?? 'enemy.hit', enemyEl(app, ev.target));
          app.sound.se(def?.sfx?.hit ?? (ev.amount > 0 ? 'hit' : 'blocked'));
          app.vfx.float(enemyEl(app, ev.target), ev.amount > 0 ? String(ev.amount) : app.t('fx.blocked'), ev.amount > 0 ? 'dmg' : 'blk');
          tally(ev.target, ev.amount);
        }
        wait = Math.max(wait, 360);
        break;
      }
      case 'loseHp':
        app.vfx.float(targetEl(app, ev.target), `-${ev.amount}`, 'poison');
        tally(ev.target, ev.amount);
        if (ev.target === 1) app.setFace('hurt', 600);
        wait = Math.max(wait, 320);
        break;
      case 'block':
        app.vfx.float(targetEl(app, ev.target), `+${ev.amount}`, 'blk');
        app.sound.se('block');
        wait = Math.max(wait, 240);
        break;
      case 'heal':
        app.vfx.float(targetEl(app, ev.target), `+${ev.amount}`, 'heal');
        app.sound.se('heal');
        wait = Math.max(wait, 260);
        break;
      case 'status': {
        const st = c.statuses.get(ev.status);
        if (st && ev.delta > 0 && !st.flags?.includes('hidden')) {
          const el = targetEl(app, ev.target);
          app.vfx.float(el, `${st.name}+${ev.delta}`, st.kind === 'buff' ? 'buff' : 'debuff');
          if (st.vfx) app.vfx.play(st.vfx, el);
          app.sound.se(st.kind === 'buff' ? 'buff' : 'debuff');
          wait = Math.max(wait, 260);
        }
        break;
      }
      case 'negated': {
        const by = c.statuses.get(ev.by);
        app.vfx.float(targetEl(app, ev.target), app.t('fx.negated', { name: by?.name ?? ev.by }), 'buff');
        wait = Math.max(wait, 260);
        break;
      }
      case 'summon':
        app.vfx.play(defOf(ev.target)?.vfx?.buff ?? 'enemy.buff', enemyEl(app, ev.target));
        app.sound.se('buff');
        wait = Math.max(wait, 420);
        break;
      case 'death': {
        const def = defOf(ev.target);
        // own preset first, then "enemy.death.<tag>" for the enemy's tags (e.g. boss), else the common one
        const tagged = def?.vfx?.death ? undefined : def?.tags?.map(t => `enemy.death.${t}`).find(n => app.vfx.presets[n]);
        app.vfx.play(def?.vfx?.death ?? tagged ?? 'enemy.death', enemyEl(app, ev.target)?.closest('.enemy') as HTMLElement);
        app.sound.se(def?.sfx?.death ?? 'death');
        wait = Math.max(wait, tagged ? 1400 : 650);
        break;
      }
      case 'turn':
        app.vfx.endTally();
        app.banner(ev.side === 'enemy' ? app.t('battle.enemyTurn') : app.t('battle.turn', { n: ev.turn }), scaled(700));
        app.sound.se('turn');
        wait = Math.max(wait, ev.side === 'enemy' ? 600 : 450);
        break;
      case 'relic': {
        const r = app.screen?.root.querySelector<HTMLElement>(`.relic[data-id="${ev.relic}"]`);
        r?.animate([{ scale: '1' }, { scale: '1.4', filter: 'brightness(1.6)' }, { scale: '1' }], { duration: 450 });
        app.sound.se('relic');
        break;
      }
      case 'orb': {
        // the orb row redraws from the frame's view; here only sound and a short beat so chains of orbs are readable
        if (ev.action === 'channel') app.sound.se('buff');
        if (ev.action === 'evoke' || ev.action === 'passive') {
          const o = app.screen?.root.querySelector<HTMLElement>(`.orb[data-uid="${ev.uid}"]`);
          o?.animate([{ scale: '1' }, { scale: '1.35', filter: 'brightness(1.8)' }, { scale: '1' }], { duration: 300 });
        }
        wait = Math.max(wait, ev.action === 'passive' ? 220 : 160);
        break;
      }
      case 'end':
        if (ev.result === 'won') { app.setFace('happy'); app.sound.se('victory'); } else app.sound.se('defeat');
        wait = Math.max(wait, 700);
        break;
    }
  }
  await sleep(wait);
}

/** "total 42 / 3 hits" under a target hit several times in a row */
const totalLabel = (app: App) => (total: number, hits: number) => {
  const ui = app.content.text.ui;
  const name = ui['fx.total'] ? app.t('fx.total') : '合計';
  const h = ui['fx.hits'] ? app.t('fx.hits', { n: hits }) : `${hits}ヒット`;
  return `<small>${name}</small><b>${total}</b><small>${h}</small>`;
};

async function endBattle(app: App) {
  app.vfx.endTally();
  const cb = app.combat!, run = app.run!;
  await sleep(500);
  finishCombat(app.content, run, cb);
  if (run.phase === 'won') recordWin(app, run.char, run.asc ?? 0);
  app.combat = null;
  app.view = null;
  app.setFace('normal');
  app.save();
  if (run.phase === 'reward') app.go('REWARD');
  else app.go('RESULT');
}

/* ----- input ----- */
export function selectCard(app: App, uid: number) {
  const cb = app.combat; if (!cb || app.ui.busy || cb.choice) return;
  const card = cb.hand.find(c => c.uid === uid); if (!card) return;
  if (!cb.canPlay(card)) {
    const cost = cb.costOf(card);
    app.banner(cost === null || (typeof cost === 'number' && cost <= cb.energy) ? app.t('battle.unplayable') : app.t('battle.noEnergy'), 900);
    return;
  }
  if (app.ui.potionTarget !== null) { app.ui.potionTarget = null; app.ui.banner = ''; }
  if (app.ui.selected === uid) {
    const v = cb.view(card); const alive = cb.enemies.filter(e => e.alive);
    if (v.target !== 'enemy') return playCard(app, uid);
    if (alive.length === 1) return playCard(app, uid, alive[0].uid);
    app.banner(app.t('battle.chooseTarget'), 900);
    return;
  }
  app.ui.selected = uid;
  app.refreshBinds('hand', 'enemies');
}

export function playCard(app: App, uid: number, target?: number) {
  const cb = app.combat; if (!cb || app.ui.busy || cb.choice) return;
  const idx = cb.hand.findIndex(c => c.uid === uid); if (idx < 0) return;
  if (!cb.canPlay(cb.hand[idx])) { selectCard(app, uid); return; }
  const v = cb.view(cb.hand[idx]);
  if (v.target === 'enemy' && target === undefined) {
    const alive = cb.enemies.filter(e => e.alive);
    if (alive.length === 1) target = alive[0].uid;
    else { app.ui.selected = uid; app.refreshBinds('hand', 'enemies'); app.banner(app.t('battle.chooseTarget'), 900); return; }
  }
  const el = app.screen?.root.querySelector<HTMLElement>(`[data-bind="hand"] .card[data-uid="${uid}"]`);
  if (el) flyAway(app, el);
  app.ui.selected = null;
  act(app, { k: 'play', uid, card: cardLabel(cb.hand[idx]), target }, cb.play(idx, target));
}

export function confirmChoice(app: App) {
  const cb = app.combat; if (!cb || !cb.choice || app.ui.busy) return;
  const picked = [...app.ui.picked];
  app.ui.picked = new Set();
  const req = cb.choice, { prompt, cards } = req;
  const frames = cb.choose(picked);
  act(app, { k: 'choose', prompt, from: cards.map(cardLabel), uids: picked, picked: cards.filter(c => picked.includes(c.uid)).map(cardLabel) }, frames, cb.choice !== req); // an empty pick may show nothing, but it is still an input
}

/** relics the player can tap in battle (RelicDef.use), in relic order */
export function usableRelics(app: App): string[] {
  return (app.combat?.relics ?? app.run?.relics ?? []).filter(id => app.content.relics.get(id)?.use);
}
/** uses left of a usable relic: from the fight when there is one, else from the run */
export function relicChargesOf(app: App, id: string): { left: number; max: number } {
  const u = app.content.relics.get(id)?.use;
  if (!u) return { left: 0, max: 0 };
  if (app.combat) return app.combat.relicCharges(id) ?? { left: 0, max: u.charges };
  const used = u.per === 'battle' ? 0 : app.run?.relicUses?.[id] ?? 0;
  return { left: Math.max(0, u.charges - used), max: u.charges };
}
/** use a relic in battle (after the confirm panel) */
export function useRelic(app: App, id: string, option?: number) {
  const cb = app.combat; if (!cb || app.ui.busy || cb.choice) return;
  if (!cb.canUseRelic(id)) { app.banner(app.t('relicUse.notNow'), 900); return; }
  app.ui.selected = null;
  app.sound.se('relic');
  act(app, { k: 'relic', relic: id, ...(option === undefined ? {} : { option }) }, cb.useRelic(id, option));
}

/** drink a potion in battle; potions aimed at one enemy wait for an enemy tap when there are several */
export function drinkPotion(app: App, slot: number, target?: number) {
  const cb = app.combat; if (!cb || app.ui.busy || cb.choice) return;
  if (!cb.canUsePotion(slot)) { app.banner(app.t('potion.notNow'), 900); return; }
  const d = app.content.potions.get(cb.potions[slot]!)!;
  if (d.target === 'enemy' && target === undefined) {
    const alive = cb.enemies.filter(e => e.alive);
    if (alive.length === 1) target = alive[0].uid;
    else { app.ui.potionTarget = slot; app.ui.selected = null; app.refreshBinds('hand', 'enemies', 'run.potions'); app.banner(app.t('potion.chooseTarget'), 0); return; }
  }
  app.ui.potionTarget = null;
  app.ui.banner = '';
  app.sound.se('potion');
  act(app, { k: 'potion', slot, potion: d.id, target }, cb.usePotion(slot, target));
}

export function tapEnemy(app: App, uid: number) {
  const cb = app.combat; if (!cb) return;
  if (app.ui.potionTarget !== null) return drinkPotion(app, app.ui.potionTarget, uid);
  if (app.ui.selected !== null) {
    const card = cb.hand.find(c => c.uid === app.ui.selected);
    if (card && cb.view(card).target === 'enemy') return playCard(app, card.uid, uid);
    if (card) return playCard(app, card.uid);
  }
  app.showInfo({ kind: 'enemy', uid });
}

export function endTurn(app: App) {
  const cb = app.combat; if (!cb || app.ui.busy || cb.choice) return;
  app.ui.selected = null;
  act(app, { k: 'endTurn' }, cb.endTurn());
}

function flyAway(app: App, el: HTMLElement) {
  const r = el.getBoundingClientRect(), sr = app.stage.getBoundingClientRect(), k = sr.width / app.stage.offsetWidth || 1;
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.add('card-ghost');
  Object.assign(ghost.style, { left: `${(r.left - sr.left) / k}px`, top: `${(r.top - sr.top) / k}px`, width: `${r.width / k}px`, height: `${r.height / k}px`, transform: 'none', rotate: '0deg', translate: '0 0' });
  app.stage.appendChild(ghost);
  el.style.visibility = 'hidden';
  app.vfx.play('card.play', ghost);
  setTimeout(() => ghost.remove(), 400);
}
