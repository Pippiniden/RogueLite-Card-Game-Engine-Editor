/* Deck building from the deck model (docs/sim-design.md §4.1): pick=model wraps any policy and makes its card
   rewards, shop, removals and upgrades follow the model trained by train.ts (tools/sim/models/<char>.json, or model=<file>).
   A deck's worth = the model's prediction for this act, plus the later acts at half and a quarter weight (a card taken
   now is still in the deck then). A card is taken when it raises the worth; combat and everything else stay the
   wrapped policy's. No hand-written build plans: the same rule for every character. */
import { existsSync, readFileSync } from 'node:fs';
import { canUpgrade } from '../../../src/engine/content.ts';
import { removalPrice, shopPrice } from '../../../src/engine/run-effects.ts';
import type { CardInst, RunState } from '../../../src/engine/types.ts';
import { predict, type DeckModel } from '../deckmodel.ts';
import type { BotCtx, Policy } from './types.ts';

const cache = new Map<string, DeckModel | null>();
/** the character's model, or the model file named by model= (to compare two models on the same cards) */
export function loadModel(char: string, file = `tools/sim/models/${char}.json`): DeckModel | null {
  if (!cache.has(file)) {
    const f = new URL(`../../../${file}`, import.meta.url);
    const m = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as DeckModel : null;
    if (m && m.char !== char) throw new Error(`${file} は ${m.char} のモデルです（char=${char}）`);
    cache.set(file, m);
  }
  return cache.get(file)!;
}

const LATER = [1, 0.5, 0.25];

/** the deck's worth for the rest of the run (HP-unit scores, weighted toward the current act) */
function worthBy(file: string | undefined, run: RunState, ids: string[]): number {
  const m = loadModel(run.char, file);
  if (!m) throw new Error(`${file ?? `tools/sim/models/${run.char}.json`} がありません（npm run sim:train -- char=${run.char}）`);
  const act = (run.act ?? 0) + 1;
  let v = 0, w = 0;
  for (const am of m.acts) {
    const k = am.act - act;
    if (k < 0 || k >= LATER.length) continue;
    v += LATER[k] * predict(am, ids); w += LATER[k];
  }
  // past the last trained act: use the last one
  return w ? v / w : predict(m.acts[m.acts.length - 1], ids);
}

const ids = (deck: CardInst[]) => deck.map(x => x.id);
const isBad = (ctx: BotCtx, id: string) => ['curse', 'status'].includes(ctx.c.cards.get(id)?.type ?? '');
/** a card worth taking must add at least this much (HP units) */
const MIN_GAIN = 0.5;

export function withModel(base: Policy, file?: string): Policy {
  const worth = (run: RunState, deck: string[]) => worthBy(file, run, deck);
  /** worth gained by adding the card (curses: a fixed loss, the model never saw them) */
  const gainOf = (run: RunState, ctx: BotCtx, id: string, now = worth(run, ids(run.deck))) =>
    isBad(ctx, id) ? -10 : worth(run, [...ids(run.deck), id]) - now;
  /** worth lost by taking the card out (negative = the deck is better without it) */
  function lossOf(run: RunState, ctx: BotCtx, c: CardInst, now = worth(run, ids(run.deck))) {
    if (isBad(ctx, c.id)) return -10;
    const rest = run.deck.filter(x => x.uid !== c.uid);
    return now - worth(run, ids(rest));
  }
  return {
    ...base,
    name: `${base.name}+pick:model`,
    cardReward(run, cards, ctx) {
      const now = worth(run, ids(run.deck));
      const best = cards.map(x => ({ x, g: gainOf(run, ctx, x.id, now) })).sort((a, b) => b.g - a.g)[0];
      return best && best.g > MIN_GAIN ? best.x.uid : null;
    },
    shop(run, ctx) {
      const now = worth(run, ids(run.deck));
      const want = run.shop!.cards
        .map((it, i) => ({ i, p: shopPrice(ctx.c, run, it.price), g: it.sold ? -99 : gainOf(run, ctx, it.card.id, now) }))
        .filter(x => x.g > 2 * MIN_GAIN).sort((a, b) => b.g / b.p - a.g / a.p);
      // removal: when the weakest card makes the deck worse, and the gold left still buys the best card
      const worst = Math.min(...run.deck.map(c => lossOf(run, ctx, c, now)));
      const spare = run.gold - (want[0]?.p ?? 0);
      return { remove: worst < 0 && spare >= removalPrice(ctx.c, run), buy: want.map(x => x.i) };
    },
    deckChoice(run, ch, cands, ctx) {
      const now = worth(run, ids(run.deck));
      if (ch.op === 'remove' || ch.op === 'transform') {
        return [...cands].sort((a, b) => lossOf(run, ctx, a, now) - lossOf(run, ctx, b, now)).slice(0, ch.count).map(x => x.uid);
      }
      if (ch.op === 'take') {
        const ranked = cands.map(x => ({ x, g: gainOf(run, ctx, x.id, now) })).sort((a, b) => b.g - a.g);
        const good = ranked.filter(r => r.g > 0);
        return (good.length || !ch.canCancel ? (good.length ? good : ranked) : []).slice(0, ch.count).map(r => r.x.uid);
      }
      if (ch.op === 'duplicate' || ch.op === 'upgrade' || ch.op === 'enchant') {
        // the card the deck leans on most
        return [...cands].sort((a, b) => lossOf(run, ctx, b, now) - lossOf(run, ctx, a, now)).slice(0, ch.count).map(x => x.uid);
      }
      return base.deckChoice(run, ch, cands, ctx);
    },
    rest(run, ctx) {
      if (run.hp < run.maxHp * 0.6) return { kind: 'heal' };
      const now = worth(run, ids(run.deck));
      const up = run.deck.filter(x => canUpgrade(ctx.c, x)).sort((a, b) => lossOf(run, ctx, b, now) - lossOf(run, ctx, a, now));
      return up[0] ? { kind: 'upgrade', uid: up[0].uid } : { kind: 'heal' };
    },
  };
}
