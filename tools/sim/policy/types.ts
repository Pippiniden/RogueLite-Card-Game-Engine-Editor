/* A policy is everything a bot decides. The runner (../runner.ts) owns the run loop and calls these;
   swapping the policy swaps the bot (greedy now; lookahead search next — see docs/sim-design.md). */
import type { Combat } from '../../../src/engine/combat.ts';
import type { Content } from '../../../src/engine/content.ts';
import type { Rng } from '../../../src/engine/rng.ts';
import type { OptionView } from '../../../src/engine/run-effects.ts';
import type { CardInst, DeckChoice, MapNode, RunState } from '../../../src/engine/types.ts';

/** per-run context handed to every decision */
export interface BotCtx {
  c: Content;
  /** the bot's own randomness (separate from the game's streams, so the bot never shifts the game's dice) */
  rng: Rng;
  /** per-run notes a policy keeps between decisions (e.g. the build it has committed to) */
  memo: Record<string, unknown>;
}

export interface FightInfo {
  /** elite or boss */
  hard: boolean;
}

export type RestChoice = { kind: 'heal' } | { kind: 'upgrade'; uid: number } | { kind: 'action'; id: string };
export interface ShopPlan {
  /** remove a card first (the card itself is picked through deckChoice) */
  remove: boolean;
  /** shop card slots to buy, in order; the runner skips any the gold no longer covers */
  buy: number[];
  /** shop relic / potion slots to buy after the cards (missing = none) */
  relics?: number[];
  potions?: number[];
}

export interface Policy {
  name: string;
  /** play one player turn and end it (call cb.endTurn() unless the fight is over) */
  combatTurn(cb: Combat, ctx: BotCtx, info: FightInfo): void;
  /** next map node out of the reachable ones */
  path(run: RunState, options: MapNode[], ctx: BotCtx): MapNode;
  /** event option to take (OptionView.index); options are the enabled ones only */
  eventOption(run: RunState, options: OptionView[], ctx: BotCtx): number;
  /** answer a pending deck pick (remove / transform / upgrade / take ...): uids, at most ch.count */
  deckChoice(run: RunState, ch: DeckChoice, candidates: CardInst[], ctx: BotCtx): number[];
  shop(run: RunState, ctx: BotCtx): ShopPlan;
  /** boss reward relic */
  relicChoice(run: RunState, choices: string[], ctx: BotCtx): string;
  /** card reward: uid to take, or null to skip */
  cardReward(run: RunState, cards: CardInst[], ctx: BotCtx): number | null;
  rest(run: RunState, ctx: BotCtx): RestChoice;
  /** take key relics (rules.keys) off elites; missing = leave them */
  takeKeys?: boolean;
  /** treasure room that also holds a key relic: true = take the key in place of the chest's relic */
  keyInChest?(run: RunState, ctx: BotCtx): boolean;
  /** labels for the finished run, grouped in the report (e.g. { build: 'stones' }) */
  tags?(run: RunState, ctx: BotCtx): Record<string, string | number>;
}
