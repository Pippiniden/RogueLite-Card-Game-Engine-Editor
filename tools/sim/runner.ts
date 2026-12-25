/* Plays one whole run with a policy and reports what happened. No printing here: the CLI aggregates. */
import { newRun, reachable, enterNode, startCombat, finishCombat, takeGold, takeRelic, takeCard, leaveNode, restHeal, upgradeCard, takePotion, takeRelicChoice, takeAltRelic, takeKeyRelic, doRestAction } from '../../src/engine/run.ts';
import type { Content } from '../../src/engine/content.ts';
import { Rng, deriveSeed } from '../../src/engine/rng.ts';
import { eventOptions, chooseEventOption, resolveChoice, choiceCandidates, buyCard, buyRelic, buyPotion, startRemoval, shopPrice } from '../../src/engine/run-effects.ts';
import type { RunState } from '../../src/engine/types.ts';
import type { BotCtx, Policy } from './policy/types.ts';

/** a fight still going after this many turns is cut off (the bot is stuck) */
export const TURN_CAP = 80;

export interface RunResult {
  seed: number;
  won: boolean;
  /** floors reached in total (earlier acts included) */
  floor: number;
  /** acts cleared (0 = none) */
  actsCleared: number;
  /** encounter that killed the run */
  deathEnc?: string;
  battles: number;
  turns: number;
  /** encounters of fights cut off at TURN_CAP (the fight then counts as won: finishCombat moves on) */
  capped: string[];
  events: number;
  shops: number;
  /** gold spent in shops */
  spent: number;
  removed: number;
  fights: FightResult[];
  /** the deck at the end (id, + when upgraded) */
  deck?: string[];
  /** labels from the policy (Policy.tags), e.g. the build a run followed */
  tags?: Record<string, string | number>;
}

export interface FightResult {
  enc: string;
  pool: string;
  act: number;
  floor: number;
  hpIn: number;
  hpOut: number;
  maxHp: number;
  turns: number;
  result: 'won' | 'lost' | 'capped';
}

export interface RunOptions {
  /** run seed; the bot's own randomness comes from botSeed */
  seed: number;
  botSeed: number;
  /** re-derive the battle / enemy-AI dice for every fight from (seed, act, floor), so a change in one fight
      does not reshuffle every later fight (paired A/B and bot-vs-bot comparisons get much less noisy).
      false = the game's own behaviour (the dice carry over from fight to fight). */
  reseed?: boolean;
  /** ascension level (0 = none) */
  asc?: number;
  /** origin picked before the character (origins.json); missing = none */
  origin?: string;
}

/** answer every pending deck pick through the policy */
function answerChoices(c: Content, run: RunState, policy: Policy, ctx: BotCtx) {
  for (let g = 0; g < 10 && run.choice; g++) {
    const ch = run.choice;
    const res = resolveChoice(c, run, policy.deckChoice(run, ch, choiceCandidates(c, run, ch), ctx));
    if (res.status === 'invalid') { if (ch.canCancel) resolveChoice(c, run, []); else break; }
  }
}

export function playRun(c: Content, charId: string, policy: Policy, o: RunOptions): RunResult {
  const run = newRun(c, charId, o.seed, o.asc ?? 0, o.origin);
  const ctx: BotCtx = { c, rng: new Rng(o.botSeed), memo: {} };
  const r: RunResult = { seed: o.seed, won: false, floor: 0, actsCleared: 0, battles: 0, turns: 0, capped: [], events: 0, shops: 0, spent: 0, removed: 0, fights: [] };
  while (run.phase !== 'won' && run.phase !== 'lost') {
    // the run can also be in an event without entering a node: the start event (Neow) and each act's start event
    if (run.phase === 'map') {
      const next = reachable(run);
      if (!next.length) throw new Error('行き止まりのマップ');
      enterNode(c, run, policy.path(run, next, ctx));
    }
    if (run.phase === 'event') {
      if (run.at) r.events++;
      for (let g = 0; g < 10 && run.phase === 'event'; g++) {
        const opts = eventOptions(c, run).filter(x => x.enabled);
        if (!opts.length) { leaveNode(run, c); break; }
        chooseEventOption(c, run, policy.eventOption(run, opts, ctx));
        answerChoices(c, run, policy, ctx);
      }
    }
    if (run.phase === 'shop') {
      r.shops++;
      const g0 = run.gold;
      const plan = policy.shop(run, ctx);
      if (plan.remove && startRemoval(c, run).ok) { answerChoices(c, run, policy, ctx); r.removed++; }
      for (const i of plan.buy) { const it = run.shop!.cards[i]; if (it && run.gold >= shopPrice(c, run, it.price)) buyCard(c, run, i); }
      for (const i of plan.relics ?? []) { buyRelic(c, run, i); answerChoices(c, run, policy, ctx); }
      for (const i of plan.potions ?? []) buyPotion(c, run, i);
      r.spent += g0 - run.gold;
      leaveNode(run, c);
    }
    if (run.phase === 'battle') {
      if (o.reseed) {
        const where = `${run.act ?? 0}:${run.at?.floor ?? -1}`;
        run.rng.battle = deriveSeed(o.seed, 'battle:' + where);
        run.rng.ai = deriveSeed(o.seed, 'ai:' + where);
      }
      const hpIn = run.hp;
      const cb = startCombat(c, run);
      cb.headless = true;
      cb.start(); r.battles++;
      const info = { hard: c.encounters.get(run.encounter!)?.pool !== 'normal' };
      let n = 0; while (!cb.over && n++ < TURN_CAP) policy.combatTurn(cb, ctx, info);
      if (!cb.over) r.capped.push(run.encounter!);
      r.turns += cb.turn;
      const enc = c.encounters.get(run.encounter!);
      r.fights.push({ enc: run.encounter!, pool: enc?.pool ?? '', act: run.act ?? 0, floor: (run.floorBase ?? 0) + (run.at?.floor ?? 0) + 1, hpIn, hpOut: Math.max(0, cb.player.hp), maxHp: cb.player.maxHp, turns: cb.turn, result: cb.over ? (cb.phase === 'won' ? 'won' : 'lost') : 'capped' });
      finishCombat(c, run, cb);
      if ((run.phase as RunState['phase']) === 'lost') r.deathEnc = run.encounter; // finishCombat changed the phase
    }
    if (run.phase === 'reward' || run.phase === 'treasure') {
      takeGold(run);
      if (run.pending?.altRelic && policy.keyInChest?.(run, ctx)) takeAltRelic(c, run); else takeRelic(c, run);
      if (policy.takeKeys) takeKeyRelic(c, run);
      takePotion(run);
      if (run.pending?.relicChoices?.length) takeRelicChoice(c, run, policy.relicChoice(run, run.pending.relicChoices, ctx));
      answerChoices(c, run, policy, ctx);
      if (run.pending?.nextAct) r.actsCleared = Math.max(r.actsCleared, (run.act ?? 0) + 1);
      const p = run.pending!;
      if (p.cards.length) { const uid = policy.cardReward(run, p.cards, ctx); if (uid !== null) takeCard(run, uid); }
      leaveNode(run, c);
    } else if (run.phase === 'rest') {
      const choice = policy.rest(run, ctx);
      if (choice.kind === 'upgrade') upgradeCard(c, run, choice.uid);
      else if (choice.kind === 'action') { doRestAction(c, run, choice.id); answerChoices(c, run, policy, ctx); }
      else restHeal(c, run);
      leaveNode(run, c);
    }
  }
  r.won = run.phase === 'won';
  r.tags = policy.tags?.(run, ctx);
  if (r.won) r.actsCleared = (run.act ?? 0) + 1; // a run can be won before the last act (ActDef.when)
  r.floor = (run.floorBase ?? 0) + run.stats.floors;
  r.deck = run.deck.map(x => x.id + (x.up ? '+' : ''));
  return r;
}
