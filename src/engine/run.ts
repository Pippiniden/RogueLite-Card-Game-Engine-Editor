import type { Content } from './content.ts';
import { canUpgrade } from './content.ts';
import type { CardInst, MapData, MapNode, NodeType, RunState, Rarity, EncounterDef, Effect, UnknownOutcome, ActDef, ActRegion, Rules, RelicDef, RestAction } from './types.ts';
import { deepMerge } from './content.ts';
import { Rng, deriveSeed } from './rng.ts';
import { Combat, type CombatSetup } from './combat.ts';
import { rulesOf, ascMods, clampAsc } from './ascension.ts';
import { makeCtx, runRunEffects, undoable, saveRng, pickRelic, makeShop, pickEvent, startEvent, runRng, potionRules, pickPotion, givePotion, runVars, type RunLog } from './run-effects.ts';
import { evalCond } from './expr.ts';

/* ----- acts ----- */
export const actCount = (c: Content) => Math.max(1, c.rules.acts?.length ?? 1);
export const actDef = (c: Content, i: number): ActDef => c.rules.acts?.[i] ?? { name: '' };
/** rules.map with this act's overrides (R = the run's rules, see rulesOf) */
export const actMap = (c: Content, i: number, R: Rules = c.rules): Rules['map'] => deepMerge(R.map, actDef(c, i).map ?? {});
/** no act comes after this one: it is the last, or the next act's condition (ActDef.when) is not met */
export const isLastAct = (c: Content, run: RunState) => {
  const next = (run.act ?? 0) + 1;
  return next >= actCount(c) || !evalCond(actDef(c, next).when as never, runVars(c, run));
};
/** the region the run is in now (ActDef.regions), if the act has regions */
export const actRegion = (c: Content, run: RunState): ActRegion | undefined => run.region ? actDef(c, run.act ?? 0).regions?.find(r => r.id === run.region) : undefined;
/** the act's name, with its region's name when it has one */
export const actName = (c: Content, run: RunState): string => actRegion(c, run)?.name ?? actDef(c, run.act ?? 0).name;
/** the narration for the act the run is in (ActDef.prologues): one version per run, picked from the seed without touching the run's random streams */
export function actPrologue(c: Content, run: RunState): string[] {
  const act = run.act ?? 0;
  const list = (actDef(c, act).prologues ?? []).filter(p => p.length);
  return list.length ? list[new Rng(deriveSeed(run.seed, `prologue${act}`)).int(0, list.length - 1)] : [];
}
function pickRegion(c: Content, rng: Rng, act: number): string | undefined {
  const list = actDef(c, act).regions ?? [];
  return list.length ? (rng.weighted(list, r => r.weight ?? 1) ?? list[0]).id : undefined;
}
/** the act's start event (Neow / Ancients): starts it and returns true when there is one */
function beginActEvent(c: Content, run: RunState, act: number): boolean {
  const id = actDef(c, act).startEvent ?? (act === 0 ? rulesOf(c, run).startEvent : undefined);
  const ev = id ? c.events.get(id) : undefined;
  if (!ev?.pages?.start) return false;
  startEvent(c, run, ev);
  return true;
}

/* ===== One run: map, nodes, rewards. Pure data in, pure data out (RunState is saved as JSON). ===== */

/** usable origins for a character (OriginDef.chars empty = everyone) */
export const originsFor = (c: Content, charId?: string) => [...c.origins.values()].filter(o => !o.locked && (!charId || !o.chars?.length || o.chars.includes(charId)));

export function newRun(c: Content, charId: string, seed = (Math.random() * 2 ** 32) >>> 0, asc = 0, originId?: string): RunState {
  const ch = c.characters.get(charId);
  if (!ch) throw new Error(`キャラクター ${charId} がありません`);
  const origin = originId ? c.origins.get(originId) : undefined;
  let uid = 1;
  const run: RunState = {
    v: 1, seed, char: charId, hp: ch.hp, maxHp: ch.hp, gold: ch.gold,
    deck: ch.deck.map(id => ({ uid: uid++, id, up: false })),
    relics: [...new Set([...ch.relics, ...(origin?.relics ?? []).filter(r => c.relics.has(r))])],
    map: { floors: [], boss: { floor: 0, col: 0, type: 'boss', next: [], x: 0.5 } },
    at: null,
    path: [],
    rng: { map: deriveSeed(seed, 'map'), battle: deriveSeed(seed, 'battle'), reward: deriveSeed(seed, 'reward'), ai: deriveSeed(seed, 'ai') },
    nextUid: uid,
    phase: 'map',
    stats: { floors: 0, kills: 0, elites: 0, startedAt: new Date().toISOString() },
    act: 0, floorBase: 0,
  };
  if (origin) run.origin = origin.id;
  asc = clampAsc(c, asc);
  if (asc) {
    run.asc = asc;
    const m = ascMods(c, asc);
    run.maxHp = Math.max(1, run.maxHp + m.maxHp);
    run.hp = Math.max(1, Math.min(run.maxHp, Math.round(run.maxHp * m.startHp)));
    for (const id of m.startCards) if (c.cards.has(id)) run.deck.push({ uid: run.nextUid++, id, up: false });
  }
  const P = potionRules(c, run);
  run.potions = Array(Math.max(0, ch.potionSlots ?? P.slots)).fill(null);
  run.potionChance = P.dropChance;
  for (const id of ch.potions ?? []) if (c.potions.has(id)) givePotion(run, id);
  for (const r of run.relics) applyRunEffects(c, run, c.relics.get(r)?.onPickup, false);
  run.rareOffset = rulesOf(c, run).rewards.rareOffset?.start;
  const rng = new Rng(run.rng.map);
  run.region = pickRegion(c, rng, 0);
  run.map = generateMap(c, rng, 0, run.region, rulesOf(c, run), run.relics);
  run.rng.map = rng.state;
  beginActEvent(c, run, 0);
  return run;
}

/** after an act's boss: new map, heal part of the missing HP */
export function startAct(c: Content, run: RunState, act: number) {
  const prev = run.act ?? 0;
  const R = rulesOf(c, run);
  run.floorBase = (run.floorBase ?? 0) + actMap(c, prev, R).floors + 1;
  run.act = act;
  const rng = new Rng(run.rng.map);
  run.region = pickRegion(c, rng, act);
  run.map = generateMap(c, rng, act, run.region, R, run.relics);
  run.rng.map = rng.state;
  run.at = null; run.path = []; run.stats.floors = 0;
  const pct = (actDef(c, act).healPercent ?? 100) * ascMods(c, run).actHeal;
  run.hp = Math.min(run.maxHp, run.hp + Math.ceil((run.maxHp - run.hp) * pct / 100));
  run.phase = 'map';
  beginActEvent(c, run, act);
}

/* ----- map ----- */
export function generateMap(c: Content, rng: Rng, act = 0, region?: string, rules: Rules = c.rules, held: string[] = []): MapData {
  const R = actMap(c, act, rules);
  if (R.layout?.length) return fixedMap(c, rng, act, region, R);
  const F = R.floors, W = R.width;
  const grid: (MapNode | null)[][] = Array.from({ length: F }, () => Array(W).fill(null));
  const edges: [number, number, number][] = []; // floor, from col, to col
  const crosses = (f: number, a: number, b: number) => edges.some(([ef, ea, eb]) => ef === f && ((ea < a && eb > b) || (ea > a && eb < b)));
  const starts: number[] = [];
  const mid = (W - 1) / 2;
  for (let p = 0; p < R.paths; p++) {
    // the first two paths start on opposite halves so the map never begins on one side only
    let col = p === 0 && W > 2 ? rng.int(0, Math.floor(mid - 0.5))
      : p === 1 && W > 2 ? rng.int(Math.ceil(mid + 0.5), W - 1)
      : rng.int(0, W - 1);
    if (p === 1) { let tries = 0; while (starts.includes(col) && tries++ < 10) col = rng.int(0, W - 1); }
    starts.push(col);
    for (let f = 0; f < F; f++) {
      grid[f][col] ??= { floor: f, col, type: 'battle', next: [], x: (col + 0.5 + (rng.next() - 0.5) * 0.3) / W };
      if (f === F - 1) break;
      const options = [col - 1, col, col + 1].filter(n => n >= 0 && n < W && !crosses(f, col, n));
      const nc = options.length ? rng.pick(options) : col;
      if (!edges.some(([ef, ea, eb]) => ef === f && ea === col && eb === nc)) edges.push([f, col, nc]);
      const node = grid[f][col]!;
      if (!node.next.includes(nc)) node.next.push(nc);
      col = nc;
    }
  }
  // node types
  const restFloor = R.restFloor === 'last' ? F - 1 : R.restFloor;
  const parents = (n: MapNode) => n.floor === 0 ? [] : grid[n.floor - 1].filter(p => p && p.next.includes(n.col)) as MapNode[];
  const kinds = Object.entries(R.weights) as [NodeType, number][];
  const minFloor = (k: NodeType) => R.minFloor?.[k] ?? (k === 'elite' ? R.eliteMinFloor : k === 'rest' ? R.restMinFloor : 0);
  for (let f = 0; f < F; f++) for (const n of grid[f]) {
    if (!n) continue;
    if (f === 0) { n.type = 'battle'; continue; }
    if (f === restFloor) { n.type = 'rest'; continue; }
    if (f === R.treasureFloor) { n.type = 'treasure'; continue; }
    const ps = parents(n);
    const allowed = kinds.filter(([k]) => {
      if (f < minFloor(k)) return false;
      if (k === 'rest' && f === restFloor - 1) return false;
      // no two elites / rests / shops in a row
      if ((k === 'elite' || k === 'rest' || k === 'shop') && ps.some(p => p.type === k)) return false;
      return k !== 'boss' && k !== 'treasure';
    });
    n.type = rng.weighted(allowed, ([, w]) => w)?.[0] ?? 'battle';
  }
  // draw the map centred: shift every node sideways so their average sits in the middle,
  // without pushing any node past the edge columns
  const xs = grid.flat().filter((n): n is MapNode => !!n).map(n => n.x);
  if (xs.length) {
    const lo = 0.5 / W, hi = 1 - 0.5 / W;
    const want = 0.5 - xs.reduce((a, b) => a + b, 0) / xs.length;
    const left = Math.min(0, lo - Math.min(...xs)), right = Math.max(0, hi - Math.max(...xs));
    const shift = Math.max(left, Math.min(right, want));
    if (shift) for (const n of grid.flat()) if (n) n.x += shift;
  }
  // the boss is chosen now (after the layout, so maps of old seeds stay the same) and shown at the top of the map
  const boss = [...c.encounters.values()].some(e => e.pool === 'boss') ? pickEncounter(c, rng, 'boss', F, act + 1, region).id : undefined;
  // a key relic (rules.keys.elite) on one elite, after everything else so the rest of the map stays the same
  const key = rules.keys?.elite;
  if (key && c.relics.has(key.relic) && !held.includes(key.relic)) {
    const elites = grid.flat().filter((n): n is MapNode => !!n && n.type === 'elite');
    if (elites.length) {
      const n = rng.pick(elites);
      n.key = key.relic;
      if (key.buffs?.length) n.keyBuff = { ...rng.pick(key.buffs) };
    }
  }
  return { floors: grid, boss: { floor: F, col: Math.floor(W / 2), type: 'boss', next: [], x: 0.5 }, bossEncounter: boss };
}
/** rules.map.layout: one node per floor in a straight line, then the boss */
function fixedMap(c: Content, rng: Rng, act: number, region: string | undefined, R: Rules['map']): MapData {
  const list = R.layout!, F = list.length, col = Math.floor(R.width / 2);
  const floors = list.map((it, f) => {
    const o = typeof it === 'string' ? { type: it } : it;
    const n: MapNode = { floor: f, col, type: o.type, next: f < F - 1 ? [col] : [], x: 0.5 };
    if (o.encounter) n.encounter = o.encounter;
    const row: (MapNode | null)[] = Array(R.width).fill(null);
    row[col] = n;
    return row;
  });
  const boss = [...c.encounters.values()].some(e => e.pool === 'boss') ? pickEncounter(c, rng, 'boss', F, act + 1, region).id : undefined;
  return { floors, boss: { floor: F, col, type: 'boss', next: [], x: 0.5 }, bossEncounter: boss };
}

export function currentNode(run: RunState): MapNode | null {
  if (!run.at) return null;
  if (run.at.floor >= run.map.floors.length) return run.map.boss;
  return run.map.floors[run.at.floor][run.at.col];
}
/** nodes the player may step to next */
export function reachable(run: RunState): MapNode[] {
  if (run.phase !== 'map') return [];
  if (!run.at) return run.map.floors[0].filter(Boolean) as MapNode[];
  const n = currentNode(run)!;
  if (n.type === 'boss') return [];
  if (n.floor === run.map.floors.length - 1) return [run.map.boss];
  return n.next.map(col => run.map.floors[n.floor + 1][col]!).filter(Boolean);
}

/* ----- entering a node ----- */
export function enterNode(c: Content, run: RunState, node: MapNode): void {
  run.at = { floor: node.floor, col: node.col };
  (run.path ??= []).push({ floor: node.floor, col: node.col });
  run.stats.floors = node.floor + 1;
  run.pending = undefined;
  run.resolved = undefined; run.fight = undefined; run.shop = undefined; run.event = undefined; run.choice = undefined;
  let type: NodeType = node.type;
  if (type === 'event') {
    // a "?" node: usually an event, sometimes something else (rules.unknown)
    const rng = runRng(run);
    let out = rng.weighted(unknownWeights(c, run), ([, w]) => w)?.[0] ?? 'event';
    if (out === 'event') {
      const ev = pickEvent(c, run, rng);
      if (ev) startEvent(c, run, ev, rng); else out = 'battle';
    }
    rampUnknown(c, run, out);
    saveRng(run, rng);
    run.resolved = out;
    if (out === 'event') return;
    type = out;
  }
  if (type === 'shop') {
    const rng = runRng(run);
    run.shop = makeShop(c, run, rng);
    saveRng(run, rng);
    run.phase = 'shop';
    return;
  }
  if (type === 'battle' || type === 'elite' || type === 'boss') {
    const pool = type === 'battle' ? 'normal' : type;
    const rng = new Rng(run.rng.reward);
    const fixed = node.type === type && node.encounter ? c.encounters.get(node.encounter) : undefined;
    const enc = fixed ?? (pool === 'boss' ? bossEncounter(c, run, rng, node.floor) : pickEncounter(c, rng, pool, node.floor, (run.act ?? 0) + 1, run.region));
    run.rng.reward = rng.state;
    run.encounter = enc.id;
    run.phase = 'battle';
  } else if (type === 'rest') run.phase = 'rest';
  else if (type === 'treasure') {
    const rng = new Rng(run.rng.reward);
    run.pending = openChest(c, run, rng);
    run.rng.reward = rng.state;
    run.phase = 'treasure';
  }
}

/** the boss encounter of this act: the one shown on the map (old saves: picked now) */
function bossEncounter(c: Content, run: RunState, rng: Rng, floor: number): EncounterDef {
  const id = run.map.bossEncounter;
  const e = id ? c.encounters.get(id) : undefined;
  return e ?? pickEncounter(c, rng, 'boss', floor, (run.act ?? 0) + 1, run.region);
}

/* ----- "?" nodes ----- */
/** weights of what a "?" node turns into now. With rules.unknownRamp, outcomes that keep missing get likelier
 *  and the event takes what is left of the total (Slay the Spire: monster 10 / shop 3 / treasure 2, event the rest) */
export function unknownWeights(c: Content, run: RunState): [UnknownOutcome, number][] {
  const R = rulesOf(c, run);
  const base = Object.entries(R.unknown ?? { event: 1 }) as [UnknownOutcome, number][];
  if (!R.unknownRamp) return base;
  const total = base.reduce((a, [, w]) => a + w, 0);
  const others = base.filter(([k]) => k !== 'event').map(([k, w]) => [k, w + (run.unknownBonus?.[k] ?? 0)] as [UnknownOutcome, number]);
  const used = others.reduce((a, [, w]) => a + w, 0);
  return [...others, ['event', Math.max(0, total - used)]];
}
function rampUnknown(c: Content, run: RunState, out: UnknownOutcome) {
  const R = rulesOf(c, run);
  if (!R.unknownRamp) return;
  const bonus = run.unknownBonus ??= {};
  for (const [k, w] of Object.entries(R.unknown ?? {}) as [UnknownOutcome, number][]) {
    if (k === 'event') continue;
    bonus[k] = k === out ? 0 : (bonus[k] ?? 0) + w;
  }
}

/* ----- treasure ----- */
/** a treasure room: a chest size (rules.chests) decides the relic's rarity and maybe some gold */
function openChest(c: Content, run: RunState, rng: Rng): NonNullable<RunState['pending']> {
  const chests = rulesOf(c, run).chests ?? [];
  const chest = chests.length ? rng.weighted(chests, ch => ch.weight) ?? chests[0] : undefined;
  if (!chest) return { gold: 0, cards: [], relic: pickRelic(c, run, rng), ...keyInChest(c, run) };
  const rar = rng.weighted(Object.entries(chest.relic) as [RelicDef['rarity'], number][], ([, w]) => w)?.[0];
  const relic = (rar && pickRelic(c, run, rng, { rarity: rar })) || pickRelic(c, run, rng);
  // Slay the Spire: gold only comes with the chest's lowest relic rarity; here simply goldChance
  const gold = chest.gold && rng.next() * 100 < (chest.goldChance ?? 0) ? rng.int(chest.gold[0], chest.gold[1]) : 0;
  return { gold, cards: [], relic, chest: chest.id, ...keyInChest(c, run) };
}
/** rules.keys.treasure: the chest also offers the key relic, to take in place of its own relic */
function keyInChest(c: Content, run: RunState): { altRelic?: string } {
  const id = rulesOf(c, run).keys?.treasure;
  return id && c.relics.has(id) && !run.relics.includes(id) ? { altRelic: id } : {};
}

function pickEncounter(c: Content, rng: Rng, pool: EncounterDef['pool'], floor: number, act: number, region?: string): EncounterDef {
  const inPool = [...c.encounters.values()].filter(e => e.pool === pool);
  const inActAll = inPool.filter(e => !e.acts?.length || e.acts.includes(act));
  const inRegion = inActAll.filter(e => !e.regions?.length || (!!region && e.regions.includes(region)));
  const inAct = inRegion.length ? inRegion : inActAll;
  const all = inAct.length ? inAct : inPool;
  const fit = all.filter(e => (e.minFloor ?? 0) <= floor && floor <= (e.maxFloor ?? 999));
  const list = fit.length ? fit : all;
  return rng.weighted(list, e => e.weight ?? 1) ?? list[0];
}

/** the starting conditions of the run's current fight (plain data: the same setup and inputs always play out the same) */
export function combatSetup(c: Content, run: RunState): CombatSetup {
  const enc = c.encounters.get(run.encounter!)!;
  const node = currentNode(run);
  return {
    enemyStatuses: node?.key && !run.relics.includes(node.key) ? node.keyBuff : undefined,
    charId: run.char, hp: run.hp, maxHp: run.maxHp, deck: run.deck, relics: run.relics, enemies: enc.enemies,
    battleStatuses: run.battleStatuses, relicUses: run.relicUses, gold: run.gold,
    seeds: { battle: run.rng.battle, ai: run.rng.ai }, potions: run.potions ?? [],
    asc: run.asc ?? 0, pool: enc.pool,
  };
}
export function startCombat(c: Content, run: RunState): Combat { return new Combat(c, combatSetup(c, run)); }

/** call when the battle is over; moves the run to reward / won / lost */
export function finishCombat(c: Content, run: RunState, cb: Combat): void {
  run.rng.battle = cb.rng.state;
  run.rng.ai = cb.ai.state;
  run.hp = cb.player.hp;
  run.maxHp = cb.player.maxHp;
  run.gold += cb.runDelta.gold;
  run.potions = [...cb.potions];
  const uses = Object.entries(cb.relicUses).filter(([id]) => c.relics.get(id)?.use?.per !== 'battle');
  if (uses.length || run.relicUses) run.relicUses = Object.fromEntries(uses);
  run.stats.kills += cb.enemies.filter(e => !e.alive).length;
  if (cb.phase === 'lost') { run.phase = 'lost'; return; }
  const node = currentNode(run)!;
  if (node.type === 'boss') {
    if (isLastAct(c, run)) { run.phase = 'won'; return; }
    // boss of an earlier act: gold, rare cards, and a choice of boss relics, then the next act
    const rng = new Rng(run.rng.reward);
    const [g0, g1] = rulesOf(c, run).rewards.gold.boss;
    const choices: string[] = [];
    for (let i = 0; i < 3; i++) { const id = pickRelic(c, run, rng, { rarity: 'boss', exclude: choices }); if (id) choices.push(id); }
    run.pending = { gold: rng.int(g0, g1), cards: rollCards(c, run, rng, 'boss'), relicChoices: choices.length ? choices : undefined, nextAct: true };
    run.rng.reward = rng.state;
    run.phase = 'reward';
    afterWin(c, run, 'boss');
    return;
  }
  const fight = run.fight;
  run.fight = undefined;
  if (fight?.reward === 'none') { run.pending = { gold: 0, cards: [] }; run.phase = 'reward'; afterWin(c, run, 'normal'); return; }
  const type = node.type === 'event' ? run.resolved : node.type;
  const kind = fight ? fight.reward : type === 'elite' ? 'elite' : 'normal';
  if (kind === 'elite') run.stats.elites++;
  const rng = new Rng(run.rng.reward);
  const [g0, g1] = rulesOf(c, run).rewards.gold[kind];
  run.pending = { gold: rng.int(g0, g1), cards: rollCards(c, run, rng, kind) };
  if (kind === 'elite') run.pending.relic = pickRelic(c, run, rng);
  if (node.key && c.relics.has(node.key) && !run.relics.includes(node.key)) run.pending.keyRelic = node.key;
  rollPotion(c, run, rng);
  run.rng.reward = rng.state;
  run.phase = 'reward';
  afterWin(c, run, kind);
}

/** relics' onBattleWon (run effects; no picking here, so a choice is made with queueEvent) */
function afterWin(c: Content, run: RunState, kind: 'normal' | 'elite' | 'boss') {
  for (const id of [...run.relics]) {
    const list = c.relics.get(id)?.onBattleWon;
    if (!list?.length) continue;
    const ctx = makeCtx(c, run, 'relic', false);
    ctx.vars.elite = kind === 'elite' ? 1 : 0;
    ctx.vars.boss = kind === 'boss' ? 1 : 0;
    runRunEffects(ctx, list);
    saveRng(run, ctx.rng);
  }
}

/** potion drop: the chance falls after a drop and rises after a miss */
function rollPotion(c: Content, run: RunState, rng: Rng) {
  const P = potionRules(c, run);
  const chance = run.potionChance ?? P.dropChance;
  if (rng.next() * 100 < chance) {
    const id = pickPotion(c, run, rng);
    if (id && run.pending) run.pending.potion = id;
    run.potionChance = Math.max(0, chance - P.dropStep);
  } else run.potionChance = Math.min(100, chance + P.dropStep);
}

function rollCards(c: Content, run: RunState, rng: Rng, kind: 'normal' | 'elite' | 'boss'): CardInst[] {
  const pools = c.characters.get(run.char)!.cardPools;
  const inPool = (d: { pools?: string[] }) => !!d.pools?.some(p => pools.includes(p));
  const RW = rulesOf(c, run).rewards;
  const pity = RW.rareOffset;
  // the act's chance (or the rules'), scaled by ascension (Slay the Spire A12 halves it in every act)
  const upChance = (actDef(c, run.act ?? 0).upgradedChance ?? RW.upgradedChance) * ascMods(c, run).upgradedChance;
  const out: CardInst[] = [];
  const taken = new Set<string>();
  for (let i = 0; i < RW.cardChoices; i++) {
    // boss rewards are always rare, so the pity offset leaves them alone (as in Slay the Spire)
    const weights = pity && kind !== 'boss' ? withRareOffset(RW.rarity[kind], run.rareOffset ?? pity.start) : RW.rarity[kind];
    const rar = rng.weighted(Object.entries(weights) as [Rarity, number][], ([, w]) => w)?.[0] ?? 'common';
    let cands = [...c.cards.values()].filter(d => inPool(d) && d.rarity === rar && !taken.has(d.id));
    if (!cands.length) cands = [...c.cards.values()].filter(d => inPool(d) && !['starter', 'special'].includes(d.rarity) && !taken.has(d.id));
    if (!cands.length) break;
    const d = rng.pick(cands);
    taken.add(d.id);
    if (pity && kind !== 'boss') {
      if (d.rarity === 'rare') run.rareOffset = pity.start;
      else if (d.rarity === 'common') run.rareOffset = Math.min(pity.max ?? 40, (run.rareOffset ?? pity.start) + pity.step);
    }
    // rare cards are never upgraded by chance (Slay the Spire)
    out.push({ uid: run.nextUid++, id: d.id, up: !!d.upgrade && d.rarity !== 'rare' && rng.chance(upChance) });
  }
  return out;
}

/** rarity weights with the rare-card pity applied: offset is in % of the total, taken from common first, then uncommon */
export function withRareOffset(w: Partial<Record<Rarity, number>>, offset: number): Partial<Record<Rarity, number>> {
  const total = Object.values(w).reduce((a, b) => a + (b ?? 0), 0);
  if (!total || !offset) return w;
  const out = { ...w };
  let move = offset * total / 100;
  if (move < 0) { const r = out.rare ?? 0; const d = Math.min(r, -move); out.rare = r - d; out.common = (out.common ?? 0) + d; return out; }
  for (const k of ['common', 'uncommon'] as Rarity[]) {
    const d = Math.min(out[k] ?? 0, move); out[k] = (out[k] ?? 0) - d; out.rare = (out.rare ?? 0) + d; move -= d;
  }
  return out;
}


/** run-level effects outside combat (relic pick-up). Picks are random when canAsk is false. */
export function applyRunEffects(c: Content, run: RunState, list: Effect[] | undefined, canAsk = true) {
  if (!list?.length) return 'done' as const;
  const ctx = makeCtx(c, run, 'relic', canAsk);
  const st = runRunEffects(ctx, list);
  saveRng(run, ctx.rng);
  return st;
}

/* ----- reward / rest actions ----- */
export function takeGold(run: RunState) { if (run.pending && !run.pending.goldTaken) { run.gold += run.pending.gold; run.pending.goldTaken = true; } }
export function takeRelic(c: Content, run: RunState, canAsk = true) {
  const p = run.pending; if (!p?.relic || p.relicTaken) return;
  const id = p.relic;
  return undoable(run, canAsk, () => { run.relics.push(id); p.relicTaken = true; return applyRunEffects(c, run, c.relics.get(id)?.onPickup, canAsk); });
}
/** treasure room: take the key relic (rules.keys.treasure) in place of the chest's relic */
export function takeAltRelic(c: Content, run: RunState, canAsk = true) {
  const p = run.pending; if (!p?.altRelic || p.relicTaken) return;
  const id = p.altRelic;
  return undoable(run, canAsk, () => { run.relics.push(id); p.relicTaken = true; return applyRunEffects(c, run, c.relics.get(id)?.onPickup, canAsk); });
}
/** an elite's key relic (rules.keys.elite) */
export function takeKeyRelic(c: Content, run: RunState, canAsk = true) {
  const p = run.pending; if (!p?.keyRelic || p.keyTaken) return;
  const id = p.keyRelic;
  return undoable(run, canAsk, () => { run.relics.push(id); p.keyTaken = true; return applyRunEffects(c, run, c.relics.get(id)?.onPickup, canAsk); });
}
/** false when the belt is full (discard one first) */
export function takePotion(run: RunState): boolean {
  const p = run.pending; if (!p?.potion || p.potionTaken) return false;
  if (!givePotion(run, p.potion)) return false;
  p.potionTaken = true; return true;
}
/** boss reward: take one of the offered relics */
export function takeRelicChoice(c: Content, run: RunState, id: string, canAsk = true) {
  const p = run.pending; if (!p?.relicChoices?.includes(id) || p.relicTaken) return;
  return undoable(run, canAsk, () => { run.relics.push(id); p.relicTaken = true; return applyRunEffects(c, run, c.relics.get(id)?.onPickup, canAsk); });
}
export function takeCard(run: RunState, uid: number) {
  const p = run.pending; if (!p || p.cardTaken) return;
  const card = p.cards.find(x => x.uid === uid); if (!card) return;
  run.deck.push(card); p.cardTaken = true;
}
/** back to the map (or, after an act's boss, on to the next act) */
export function leaveNode(run: RunState, c?: Content) {
  const next = run.pending?.nextAct;
  const then = run.pending?.thenEvent;
  run.pending = undefined; run.encounter = undefined; run.shop = undefined; run.event = undefined; run.choice = undefined;
  run.fight = undefined; run.resolved = undefined; run.phase = 'map';
  // an event queued by a relic (queueEvent) comes first; it ends on the map, so not after an act's boss
  const ev = then && c && !next ? c.events.get(then) : undefined;
  if (ev?.pages?.start) startEvent(c!, run, ev);
  if (next && c) startAct(c, run, (run.act ?? 0) + 1);
}

export function restHeal(c: Content, run: RunState): number {
  const n = Math.min(Math.ceil(run.maxHp * rulesOf(c, run).rest.healPercent / 100), run.maxHp - run.hp);
  run.hp += n; return n;
}
/** a run's score for the result screen and the record list (Slay the Spire-like: floors, kills, elites, bosses, victory).
 *  Each ascension level adds 5% (harder runs score higher) */
export function runScore(c: Content, run: RunState): number {
  const floors = (run.floorBase ?? 0) + run.stats.floors;
  const bosses = (run.act ?? 0) + (run.phase === 'won' ? 1 : 0);
  const base = floors * 5 + run.stats.kills * 2 + run.stats.elites * 15 + bosses * 50 + (run.phase === 'won' ? 250 : 0)
    + Math.floor(run.gold / 50) * 5 + run.relics.length * 5;
  return Math.round(base * (1 + clampAsc(c, run.asc ?? 0) * 0.05));
}

/** rest-site actions besides resting and upgrading: rules.rest.actions and those of the relics held */
export function restActions(c: Content, run: RunState): RestAction[] {
  const list = [...(rulesOf(c, run).rest.actions ?? []), ...run.relics.flatMap(r => c.relics.get(r)?.restActions ?? [])];
  const vars = runVars(c, run);
  return list.filter(a => !a.when || evalCond(a.when as never, vars));
}
/** do one rest action; its effects may ask for a card (run.choice) or start a fight */
export function doRestAction(c: Content, run: RunState, id: string, canAsk = true): { log: RunLog[]; status: 'done' | 'choice' | 'fight' | 'invalid' } {
  const a = restActions(c, run).find(x => x.id === id);
  if (!a || run.choice) return { log: [], status: 'invalid' };
  return undoable(run, canAsk, () => {
    const ctx = makeCtx(c, run, 'rest', canAsk);
    const status = runRunEffects(ctx, a.effects);
    saveRng(run, ctx.rng);
    return { log: ctx.log, status };
  });
}
export function upgradeCard(c: Content, run: RunState, uid: number): boolean {
  const card = run.deck.find(x => x.uid === uid);
  if (!card || !canUpgrade(c, card)) return false;
  card.up = true; return true;
}
