/* The original simple bot (no lookahead): plays the best-scoring card one at a time, picks rewards / paths / events at random.
   Treat its win rates as a lower bound for a careful human. */
import type { Combat } from '../../../src/engine/combat.ts';
import { canUpgrade } from '../../../src/engine/content.ts';
import { removalPrice, shopPrice } from '../../../src/engine/run-effects.ts';
import type { Policy } from './types.ts';

/** a choice left open when the turn starts (scry from a relic, etc.): these send the picked cards away
    (to the discard pile), so pick what a careful player would not want to draw — curses, statuses,
    unplayable cards, then unupgraded starter cards — and fill up to the minimum with the same order */
export function answerTurnStart(cb: Combat) {
  for (let g = 0; cb.choice && g < 10; g++) {
    const req = cb.choice;
    const badness = (c: typeof req.cards[number]) => {
      const v = cb.view(c);
      if (v.type === 'curse' || v.type === 'status' || v.cost === null) return 0;
      if (v.rarity === 'starter' && !c.up) return 1;
      return 2;
    };
    const sorted = [...req.cards].sort((a, b) => badness(a) - badness(b));
    const want = sorted.filter(c => badness(c) < 2).slice(0, req.max);
    const pick = want.length >= req.min ? want : sorted.slice(0, req.min);
    cb.choose(pick.map(c => c.uid));
  }
}

/** drink potions in hard fights (elite / boss) on turn 1, or when HP runs low */
function potions(cb: Combat, hard: boolean) {
  if (!(hard && cb.turn === 1) && cb.player.hp > cb.player.maxHp * 0.35) return;
  cb.potions.forEach((id, i) => {
    if (!id || !cb.canUsePotion(i)) return;
    const t = cb.enemies.filter(e => e.alive).sort((a, b) => b.hp - a.hp)[0];
    cb.usePotion(i, t?.uid);
    while (cb.choice) cb.choose(cb.choice.cards.slice(0, cb.choice.max).map(x => x.uid));
  });
}

/** usable relics: per-battle ones at once; run-long ones (they do not come back) in hard fights on turn 1, or when HP runs low */
function relicUses(cb: Combat, hard: boolean) {
  const save = !(hard && cb.turn === 1) && cb.player.hp > cb.player.maxHp * 0.35;
  for (const id of cb.relics) {
    const u = cb.content.relics.get(id)?.use;
    if (!u || (save && u.per !== 'battle') || !cb.canUseRelic(id)) continue;
    cb.useRelic(id);
    while (cb.choice) cb.choose(cb.choice.cards.slice(0, cb.choice.max).map(x => x.uid));
  }
}

function turn(cb: Combat, hard: boolean) {
  answerTurnStart(cb);
  potions(cb, hard);
  relicUses(cb, hard);
  for (let guard = 0; guard < 40 && cb.phase === 'player' && !cb.over; guard++) {
    const incoming = cb.enemies.filter(e => e.alive).reduce((s, e) => { const i = cb.intentInfo(e); return s + (i?.damage ?? 0) * (i?.times ?? 1); }, 0);
    const needBlock = incoming - cb.player.block;
    const options = cb.hand.map((card, i) => ({ i, v: cb.view(card) })).filter(o => cb.canPlay(cb.hand[o.i]));
    if (!options.length) break;
    const score = (o: typeof options[number]) => {
      const v = o.v; let s = 0;
      if (v.type === 'power') s += 30;
      for (const e of v.effects) {
        if (e.op === 'damage') s += 10;
        if (e.op === 'block') s += needBlock > 0 ? 14 : 2;
        if (e.op === 'draw' || e.op === 'gainEnergy') s += 12;
        if (e.op === 'applyStatus') s += 6;
        // stances (plugins/monk.js): wrath doubles the damage taken, so only go in when nothing is coming
        const wrath = (cb.player.statuses.wrath ?? 0) > 0;
        if (e.op === 'enterWrath') s += needBlock > 0 ? -20 : 8;
        if ((e.op === 'enterCalm' || e.op === 'exitStance') && wrath && needBlock > 0) s += 25;
        if (e.op === 'enterDivinity') s += 15;
        if (e.op === 'mantra' || e.op === 'scry') s += 4;
        if (e.op === 'damage' && (wrath || (cb.player.statuses.divinity ?? 0) > 0)) s += 10;
        // orbs: channeling is the engine of an orb deck; evoking is worth it when there is something to evoke
        if (e.op === 'channel') s += 11;
        if (e.op === 'evoke') s += cb.orbs.length ? 9 : -5;
        if (e.op === 'orbSlots' || e.op === 'orbPassive') s += 6;
      }
      if (cb.costOf(cb.hand[o.i]) === 0) s += 3;
      if (v.cost === null || v.type === 'status' || v.type === 'curse') s = v.type === 'status' && v.cost !== null ? 1 : -1;
      return s;
    };
    options.sort((a, b) => score(b) - score(a));
    const best = options[0];
    if (score(best) < 0) break;
    const target = cb.enemies.filter(e => e.alive).sort((a, b) => a.hp - b.hp)[0];
    cb.play(best.i, target?.uid);
    while (cb.choice) cb.choose(cb.choice.cards.slice(0, cb.choice.max).map(x => x.uid));
  }
  if (!cb.over) cb.endTurn();
}

export const greedy: Policy = {
  name: 'greedy',
  combatTurn: (cb, _ctx, info) => turn(cb, info.hard),
  path: (_run, options, ctx) => ctx.rng.pick(options),
  eventOption: (_run, options, ctx) => ctx.rng.pick(options).index,
  deckChoice(_run, ch, cands, ctx) {
    // remove / transform the weakest-looking cards (curses and statuses, then starters); anything else at random
    const bad = (id: string) => ['curse', 'status'].includes(ctx.c.cards.get(id)?.type ?? '') ? 0 : ctx.c.cards.get(id)?.rarity === 'starter' ? 1 : 2;
    const order = ch.op === 'remove' || ch.op === 'transform' ? [...cands].sort((a, b) => bad(a.id) - bad(b.id)) : ctx.rng.shuffle([...cands]);
    return order.slice(0, ch.count).map(x => x.uid);
  },
  shop(run, ctx) {
    // remove a card first, then buy the two cheapest cards
    const items = run.shop!.cards.map((it, i) => ({ i, p: shopPrice(ctx.c, run, it.price) })).sort((a, b) => a.p - b.p);
    return { remove: run.gold >= removalPrice(ctx.c, run), buy: items.slice(0, 2).map(x => x.i) };
  },
  relicChoice: (_run, choices, ctx) => ctx.rng.pick(choices),
  cardReward: (_run, cards, ctx) => cards[ctx.rng.int(0, cards.length - 1)].uid,
  rest(run, ctx) {
    if (run.hp < run.maxHp * 0.6) return { kind: 'heal' };
    const u = run.deck.find(x => canUpgrade(ctx.c, x));
    return u ? { kind: 'upgrade', uid: u.uid } : { kind: 'heal' };
  },
};
