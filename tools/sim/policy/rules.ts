/* Judgement rules for the choices the search bots make at random: rules=path,relic (either or both) wraps any policy.
   - path:  walks every way to the boss and takes the best one, with HP estimated along the way
   - relic: boss relic with the highest measured worth
   Buying shop relics before cards was tried too and made no difference (docs/sim-design.md).
   Relic worths come from tools/sim/models/relics/<char>.json (npm run sim:relics). Nothing here names a card, relic or pack. */
import { existsSync, readFileSync } from 'node:fs';
import { restHeal } from '../../../src/engine/run.ts';
import type { MapNode, RunState } from '../../../src/engine/types.ts';
import type { RelicValues } from '../relics.ts';
import type { BotCtx, Policy } from './types.ts';

export const RULES = ['path', 'relic'];

const cache = new Map<string, Record<string, number>>();
function measured(char: string): Record<string, number> {
  if (!cache.has(char)) {
    const f = new URL(`../models/relics/${char}.json`, import.meta.url);
    if (!existsSync(f)) throw new Error(`tools/sim/models/relics/${char}.json がありません（npm run sim:relics -- char=${char}）`);
    cache.set(char, (JSON.parse(readFileSync(f, 'utf8')) as RelicValues).values);
  }
  return cache.get(char)!;
}

/** worth of pickups the fight measurements cannot see (HP units, like the deck model) */
const PICKUP: Record<string, number> = { removeCards: 2, transformCards: 1, upgradeCards: 1.5 };
function relicWorth(run: RunState, ctx: BotCtx, id: string): number {
  let v = measured(run.char)[id] ?? 0;
  for (const e of ctx.c.relics.get(id)?.onPickup ?? []) {
    if (e.op === 'maxHp' || e.op === 'gainMaxHp') v += Number(e.amount) || 0;
    else v += (PICKUP[e.op] ?? 0) * (Number(e.count) || 1);
  }
  return v;
}

/** what a stop is worth, and the share of max HP it costs on average (from the honest bot's runs) */
export interface PathWeights { battle: number; elite: number; rest: number; treasure: number; shop: number; event: number; danger: number }
const WEIGHTS: PathWeights = { battle: 1, elite: 3, rest: 1.5, treasure: 3, shop: 1.5, event: 1.2, danger: 12 };
const COST: Record<string, number> = { battle: 0.05, elite: 0.13, event: 0.02 };
/** HP share below which going on gets risky */
const SAFE = 0.5;

function bestPath(run: RunState, options: MapNode[], w: PathWeights, heal: number): MapNode {
  const memo = new Map<string, number>();
  const value = (n: MapNode, hp: number, gold: number): number => {
    const key = `${n.floor}:${n.col}:${Math.round(hp * 50)}:${gold}`;
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    let v = 0, after = hp;
    if (n.type === 'boss') v = -w.danger * Math.max(0, 0.8 - hp) ** 2;
    else {
      if (n.type === 'rest') {
        // below 60% the bot heals, otherwise it upgrades
        if (hp < 0.6) { after = Math.min(1, hp + heal); v += w.rest * 0.5; } else v += w.rest;
      } else if (n.type === 'shop') { v += w.shop * Math.min(1.5, gold / 150); gold = 0; }
      else v += w[n.type as 'battle'] ?? 0;
      const cost = COST[n.type] ?? 0;
      after -= cost;
      if (cost > 0.03) v -= w.danger * Math.max(0, SAFE - after) ** 2 * (n.type === 'elite' ? 2 : 1);
      if (n.type === 'battle') gold += 15;
      if (n.type === 'elite') gold += 30;
      const next = n.floor === run.map.floors.length - 1 ? [run.map.boss] : n.next.map(col => run.map.floors[n.floor + 1][col]!).filter(Boolean);
      v += next.length ? Math.max(...next.map(m => value(m, after, gold))) : 0;
    }
    memo.set(key, v);
    return v;
  };
  const hp = run.hp / run.maxHp, gold = Math.round(run.gold / 15) * 15;
  return options.map(n => ({ n, v: value(n, hp, gold) })).sort((a, b) => b.v - a.v)[0].n;
}

export function withRules(base: Policy, rules: string[], weights: Partial<PathWeights> = {}): Policy {
  const on = (r: string) => rules.includes(r);
  for (const r of rules) if (!RULES.includes(r)) throw new Error(`rules=${r} はありません（${RULES.join(' / ')}）`);
  const w = { ...WEIGHTS, ...weights };
  const p: Policy = { ...base, name: `${base.name}+rules:${rules.join(',')}` };
  if (on('path')) p.path = (run, options, ctx) => {
    if (options.length === 1) return options[0];
    const full = { ...run, hp: 0 } as RunState;
    return bestPath(run, options, w, restHeal(ctx.c, full) / run.maxHp);
  };
  if (on('relic')) p.relicChoice = (run, choices, ctx) =>
    choices.map(id => ({ id, v: relicWorth(run, ctx, id) })).sort((a, b) => b.v - a.v)[0].id;
  return p;
}
