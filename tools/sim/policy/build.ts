/* Build plans (docs/sim-design.md §4, step C-1): wraps any policy and makes its deck building follow a plan from
   tools/sim/builds.json instead of picking at random. Combat and everything else stay the wrapped policy's.
   - build=<id>:  pursue that build from the start
   - build=auto:  play generically until a core card of some build is in the deck, then commit to that build
   The run is tagged with the build and how many core cards it ended with, so the report can group by them. */
import { readFileSync } from 'node:fs';
import type { Content } from '../../../src/engine/content.ts';
import { canUpgrade } from '../../../src/engine/content.ts';
import { removalPrice, shopPrice } from '../../../src/engine/run-effects.ts';
import type { RunState } from '../../../src/engine/types.ts';
import type { BotCtx, Policy } from './types.ts';

export interface BuildPlan { id: string; name: string; core: string[]; support: string[] }
const BUILDS = JSON.parse(readFileSync(new URL('../builds.json', import.meta.url), 'utf8')) as Record<string, BuildPlan[] | string>;
export const plansFor = (char: string): BuildPlan[] => Array.isArray(BUILDS[char]) ? BUILDS[char] as BuildPlan[] : [];

/** check every card id in builds.json against the content */
export function checkBuilds(c: Content) {
  for (const [char, list] of Object.entries(BUILDS)) {
    if (!Array.isArray(list)) continue;
    if (!c.characters.has(char)) throw new Error(`builds.json: キャラ ${char} はありません`);
    for (const p of list) for (const id of [...p.core, ...p.support]) if (!c.cards.has(id)) throw new Error(`builds.json: ${char}/${p.id} のカード ${id} はありません`);
  }
}

const RARITY_BONUS: Record<string, number> = { common: 0, uncommon: 1, rare: 2 };

function current(run: RunState, ctx: BotCtx, mode: string): BuildPlan | undefined {
  const plans = plansFor(run.char);
  if (mode !== 'auto') return plans.find(p => p.id === mode);
  if (!ctx.memo.build) {
    // commit to the build with the most core cards already in the deck (Neow, events and picks all count)
    let best: BuildPlan | undefined, n = 0;
    for (const p of plans) { const k = run.deck.filter(x => p.core.includes(x.id)).length; if (k > n) { best = p; n = k; } }
    if (best) ctx.memo.build = best.id;
  }
  return plans.find(p => p.id === ctx.memo.build);
}

/** how much the bot wants this card in this deck (core 10, support 6, other cards ~2–4.5) */
function score(id: string, up: boolean, run: RunState, ctx: BotCtx, plan: BuildPlan | undefined): number {
  const d = ctx.c.cards.get(id);
  if (!d || d.type === 'curse' || d.type === 'status') return -10;
  if (plan?.core.includes(id)) return 10;
  if (plan?.support.includes(id)) return 6;
  // not committed yet: a core card of any build is worth starting it
  if (!plan && plansFor(run.char).some(p => p.core.includes(id))) return 9;
  let s = 2 + (RARITY_BONUS[d.rarity ?? ''] ?? 0) + (up ? 0.5 : 0);
  s -= run.deck.filter(x => x.id === id).length;           // a second copy of a generic card adds less
  s -= Math.max(0, run.deck.length - 15) * 0.3;            // big decks dilute the build
  return s;
}

export function withBuild(base: Policy, mode: string): Policy {
  return {
    ...base,
    name: `${base.name}+build:${mode}`,
    cardReward(run, cards, ctx) {
      const plan = current(run, ctx, mode);
      const ranked = cards.map(x => ({ x, s: score(x.id, !!x.up, run, ctx, plan) })).sort((a, b) => b.s - a.s);
      // committed: skip cards that do not help the build unless they are clearly good; before that, take the best
      if (!ranked.length || (plan && ranked[0].s < 3.5)) return null;
      return ranked[0].x.uid;
    },
    shop(run, ctx) {
      const plan = current(run, ctx, mode);
      const want = run.shop!.cards
        .map((it, i) => ({ i, p: shopPrice(ctx.c, run, it.price), s: it.sold ? -99 : score(it.card.id, !!it.card.up, run, ctx, plan) }))
        .filter(x => x.s >= 6).sort((a, b) => b.s - a.s);
      // removal only with gold to spare for the first wanted card
      const spare = run.gold - (want[0]?.p ?? 0);
      return { remove: spare >= removalPrice(ctx.c, run), buy: want.map(x => x.i) };
    },
    rest(run, ctx) {
      if (run.hp < run.maxHp * 0.6) return { kind: 'heal' };
      const plan = current(run, ctx, mode);
      const up = run.deck.filter(x => canUpgrade(ctx.c, x));
      const pick = up.find(x => plan?.core.includes(x.id)) ?? up.find(x => plan?.support.includes(x.id)) ?? up[0];
      return pick ? { kind: 'upgrade', uid: pick.uid } : { kind: 'heal' };
    },
    tags(run, ctx) {
      const plan = current(run, ctx, mode);
      return { build: plan?.id ?? 'none', core: plan ? run.deck.filter(x => plan.core.includes(x.id)).length : 0 };
    },
  };
}
