/* One fixed-deck fight for the encounter / card simulators: full HP, no potions, dice from (seed, encounter).
   Fight i of an encounter gets the same dice whatever the deck or bot, and a deck that swaps one card for another
   at the same position shuffles identically, so two decks can be compared fight by fight (paired comparison). */
import { Combat } from '../../src/engine/combat.ts';
import type { Content } from '../../src/engine/content.ts';
import { Rng, deriveSeed } from '../../src/engine/rng.ts';
import type { CardInst } from '../../src/engine/types.ts';
import type { Policy } from './policy/types.ts';
import { TURN_CAP } from './runner.ts';

export interface FightOutcome {
  won: boolean; hpLoss: number; turns: number; capped: boolean; plays: Record<string, number>;
  /** share of the enemies' total max HP still standing at the end (0 when won) */
  enemyLeft: number;
  /** one number that orders every outcome, in HP units: won → HP left + max HP; lost → max HP × share of enemy HP removed.
      Any win beats any loss, and losses still differ by how close they came (bosses a weak deck cannot beat stay measurable). */
  score: number;
}

/** card ids with an optional "+" for upgraded */
export function makeDeck(ids: string[]): CardInst[] {
  return ids.map((x, i) => ({ uid: i + 1, id: x.replace(/\+$/, ''), up: x.endsWith('+') }));
}

export function runFight(c: Content, policy: Policy, charId: string, deck: CardInst[], encId: string, seed: number, track: string[] = [], asc = 0, origin?: string, extraRelics: string[] = []): FightOutcome {
  const ch = c.characters.get(charId)!;
  const relics = [...new Set([...ch.relics, ...(origin ? c.origins.get(origin)?.relics ?? [] : []), ...extraRelics])];
  const enc = c.encounters.get(encId)!;
  const cb = new Combat(c, { charId, hp: ch.hp, maxHp: ch.hp, deck, relics, enemies: enc.enemies, seeds: { battle: deriveSeed(seed, 'battle:' + encId), ai: deriveSeed(seed, 'ai:' + encId) }, asc, pool: enc.pool });
  cb.headless = true;
  cb.eventLog = track.length ? [] : null;
  cb.start();
  const ctx = { c, rng: new Rng(deriveSeed(seed, 'bot')), memo: {} };
  let n = 0; while (!cb.over && n++ < TURN_CAP) policy.combatTurn(cb, ctx, { hard: enc.pool !== 'normal' });
  const plays: Record<string, number> = {};
  for (const ev of cb.eventLog ?? []) if (ev.t === 'card' && track.includes(ev.card.id)) plays[ev.card.id] = (plays[ev.card.id] ?? 0) + 1;
  const maxSum = cb.enemies.reduce((s, e) => s + e.maxHp, 0) || 1;
  const enemyLeft = cb.phase === 'won' ? 0 : cb.enemies.reduce((s, e) => s + (e.alive ? Math.max(0, e.hp) : 0), 0) / maxSum;
  const won = cb.phase === 'won', hpLeft = Math.max(0, cb.player.hp);
  return { won, hpLoss: ch.hp - hpLeft, turns: cb.turn, capped: !cb.over, plays, enemyLeft, score: won ? hpLeft + ch.hp : ch.hp * (1 - enemyLeft) };
}
