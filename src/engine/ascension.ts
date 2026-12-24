import type { Content } from './content.ts';
import { deepMerge } from './content.ts';
import type { AscensionLevel, EnemyPool, Rules, RunState } from './types.ts';

/* ===== Ascension: difficulty levels from rules.ascension.levels.
   Level N applies levels[0] … levels[N-1]. Each level may patch rules.json (deep-merged in order)
   and/or set a few fixed modifiers (enemy HP / damage, start HP, start cards …).
   Expressions see the level as `asc`, so enemy AI, move amounts and events can depend on it. ===== */

export interface AscMods {
  level: number;
  /** multipliers (1 = unchanged) */
  enemyHp: Record<EnemyPool, number>;
  enemyDamage: Record<EnemyPool, number>;
  startHp: number;
  maxHp: number;
  startCards: string[];
  actHeal: number;
  shopPrice: number;
  /** chance that a card reward is already upgraded (the act's chance, or the rules') */
  upgradedChance: number;
}

const POOLS: EnemyPool[] = ['normal', 'elite', 'boss'];
const NONE: AscMods = {
  level: 0, enemyHp: { normal: 1, elite: 1, boss: 1 }, enemyDamage: { normal: 1, elite: 1, boss: 1 },
  startHp: 1, maxHp: 0, startCards: [], actHeal: 1, shopPrice: 1, upgradedChance: 1,
};

export const ascensionLevels = (c: Content): AscensionLevel[] => c.rules.ascension?.levels ?? [];
export const maxAscension = (c: Content) => ascensionLevels(c).length;
export const clampAsc = (c: Content, n: number) => Math.max(0, Math.min(maxAscension(c), Math.floor(n || 0)));
const levelOf = (c: Content, x: RunState | number | null | undefined) => clampAsc(c, typeof x === 'number' ? x : x?.asc ?? 0);

/* cached per content + level; rebuilt when c.rules is replaced (editor reloads) */
const cache = new WeakMap<Content, { base: Rules; byLevel: Map<number, { rules: Rules; mods: AscMods }> }>();
function entry(c: Content, level: number) {
  let e = cache.get(c);
  if (!e || e.base !== c.rules) { e = { base: c.rules, byLevel: new Map() }; cache.set(c, e); }
  let hit = e.byLevel.get(level);
  if (!hit) {
    const levels = ascensionLevels(c).slice(0, level);
    let rules = c.rules;
    const m: AscMods = { ...NONE, level, enemyHp: { ...NONE.enemyHp }, enemyDamage: { ...NONE.enemyDamage }, startCards: [] };
    const pct = (v: number | undefined) => (v ?? 100) / 100;
    for (const L of levels) {
      if (L.rules) rules = deepMerge(rules, L.rules);
      for (const p of POOLS) { m.enemyHp[p] *= pct(L.enemyHp?.[p]); m.enemyDamage[p] *= pct(L.enemyDamage?.[p]); }
      m.startHp *= pct(L.startHp);
      m.maxHp += L.maxHp ?? 0;
      m.startCards.push(...(L.startCards ?? []));
      m.actHeal *= pct(L.actHealPercent);
      m.shopPrice *= pct(L.shopPrice);
      m.upgradedChance *= pct(L.upgradedChance);
    }
    hit = { rules, mods: m };
    e.byLevel.set(level, hit);
  }
  return hit;
}

/** rules.json with the run's ascension changes applied (c.rules when the level is 0) */
export function rulesOf(c: Content, run?: RunState | number | null): Rules {
  const level = levelOf(c, run);
  return level ? entry(c, level).rules : c.rules;
}
export function ascMods(c: Content, run?: RunState | number | null): AscMods {
  const level = levelOf(c, run);
  return level ? entry(c, level).mods : NONE;
}
