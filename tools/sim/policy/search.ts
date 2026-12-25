/* Lookahead combat bot (docs/sim-design.md §3). Out of combat it plays like greedy (random rewards / paths),
   so any gain over greedy is pure combat skill.

   Each turn: best-first search over the ways to play this turn's cards, using Combat.clone().
   A leaf = "end the turn here": the clone runs the enemy turn, then evaluate() scores what is left (HP units).

   Two modes:
   - oracle: sees the real draw order and the enemies' next moves. An upper bound for any player.
   - honest: only what a player can see. An action that draws or rolls dice is a chance node: its value is the
     average over K redeterminized worlds (draw pile reshuffled, dice reseeded), each searched a little further.
     After a chance action really happens, the turn is re-planned with what was revealed. */
import type { Combat } from '../../../src/engine/combat.ts';
import { Rng } from '../../../src/engine/rng.ts';
import { evalNum } from '../../../src/engine/expr.ts';
import type { Content } from '../../../src/engine/content.ts';
import type { CardInst, Combatant, Effect } from '../../../src/engine/types.ts';
import type { ChoiceReq } from '../../../src/engine/effects.ts';
import { greedy, answerTurnStart } from './greedy.ts';
import type { BotCtx, FightInfo, Policy } from './types.ts';

export interface SearchOptions {
  mode: 'oracle' | 'honest';
  /** nodes (states tried) per plan */
  nodes: number;
  /** honest: worlds per chance node */
  k: number;
  /** honest: nodes for the short search inside each world */
  chanceNodes: number;
}

/** one step of a plan; cards and targets by uid, so a plan survives hand reordering */
interface Act { k: 'card' | 'potion' | 'relic'; uid: number; target?: number; option?: number; answers: number[][] }

/* ---------- per-fight memory (what a player would remember) ---------- */
interface Memory {
  turn: number;
  lastEnemyHp: number;
  dealt: number;
  turns: number;
  /** enemy uid → damage of each intent seen so far */
  seen: Map<number, number[]>;
}
const memories = new WeakMap<Combat, Memory>();
const enemyEhp = (cb: Combat) => cb.enemies.reduce((s, e) => s + (e.alive ? Math.max(0, e.hp) + e.block : 0), 0);
const intentDamage = (cb: Combat, e: Combatant) => { const i = cb.intentInfo(e); return (i?.damage ?? 0) * (i?.times ?? 1); };

function remember(cb: Combat): Memory {
  let m = memories.get(cb);
  if (!m) { m = { turn: 0, lastEnemyHp: enemyEhp(cb), dealt: 0, turns: 0, seen: new Map() }; memories.set(cb, m); }
  if (m.turn !== cb.turn) {
    if (m.turn) { m.dealt += Math.max(0, m.lastEnemyHp - enemyEhp(cb)); m.turns++; }
    m.lastEnemyHp = enemyEhp(cb);
    m.turn = cb.turn;
    for (const e of cb.enemies) if (e.alive) { const l = m.seen.get(e.uid) ?? []; l.push(intentDamage(cb, e)); m.seen.set(e.uid, l); }
  }
  return m;
}

/* ---------- evaluation (HP units; higher is better) ---------- */
const WIN = 100000;
/** share of incoming damage that gets through over a fight (the rest is blocked) */
const LEAK = 0.6;
/** a potion still on the belt, in HP: worth keeping in normal fights, spend freely on elites / bosses */
const POTION_VALUE = { normal: 12, hard: 4 };
/** a use left on a relic that does not come back (RelicDef.use, per 'run'), in HP: kept for hard fights. Per-battle ones are free */
const RELIC_USE_VALUE = { normal: 15, hard: 5 };
function relicUsesLeft(cb: Combat): number {
  let n = 0;
  for (const id of cb.relics) { const u = cb.content.relics.get(id)?.use; if (u && u.per !== 'battle') n += cb.relicCharges(id)?.left ?? 0; }
  return n;
}
const STATUS_VALUE: Record<string, number> = { strength: 4, dexterity: 3, artifact: 3, vulnerable: 2.5, weak: 2.5, frail: 2 };
// SIM_STATUS_VALUES="id=v,id=v" sets the worth (HP per stack) of statuses for one run, to try values
for (const kv of (process.env.SIM_STATUS_VALUES ?? '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); STATUS_VALUE[k] = Number(v); }

/** poison-like statuses (lose HP equal to the stacks at the start of the turn, then go down by 1): they are counted as
    damage still to come (n + (n−1) + … + 1), not as a status. Found from the data, so a pack's own poison counts too */
const dotCache = new WeakMap<Content, Set<string>>();
function dotStatuses(c: Content): Set<string> {
  let s = dotCache.get(c);
  if (s) return s;
  s = new Set();
  for (const d of c.statuses.values()) {
    if (d.decay !== 'turnStart') continue;
    const hurts = d.triggers?.some(t => t.on === 'turnStart' && (t.by ?? 'self') === 'self'
      && t.effects.some(e => e.op === 'loseHp' && e.amount === 'stacks' && (e.to ?? 'self') === 'self'));
    if (hurts) s.add(d.id);
  }
  dotCache.set(c, s);
  return s;
}
function dotDamage(cb: Combat, e: Combatant): number {
  let n = 0;
  for (const id of dotStatuses(cb.content)) { const k = e.statuses[id] ?? 0; if (k > 0) n += k * (k + 1) / 2; }
  return n;
}

/** what a card would do if played now (damage, block, draws, energy; in HP-ish units), from its own numbers.
    Used for cards kept in hand over the turn (retain), whose worth the leaf would not see otherwise */
function cardOutput(cb: Combat, c: CardInst): number {
  const v = cb.view(c);
  if (v.cost === null || v.type === 'curse' || v.type === 'status') return 0;
  const foe = cb.enemies.find(e => e.alive);
  const vars = cb.exprVars({ source: cb.player, target: foe, vars: { X: cb.energy }, card: c, cardDef: v });
  const n = (x: unknown) => { try { return Math.max(0, evalNum(x as never, vars, 0)); } catch { return 0; } };
  const walk = (list: Effect[]): number => {
    let t = 0;
    for (const e of list) {
      if (e.op === 'damage') t += n(e.amount) * Math.max(1, n(e.times ?? 1)) * (e.to === 'allEnemies' || v.target === 'all_enemies' ? Math.max(1, cb.enemies.filter(x => x.alive).length) : 1);
      else if (e.op === 'block') t += n(e.amount);
      else if (e.op === 'draw') t += 3 * n(e.count);
      else if (e.op === 'gainEnergy') t += 5 * n(e.amount);
      else if (e.op === 'if') t += Math.max(walk((e.then as Effect[]) ?? []), walk((e.else as Effect[]) ?? []));
      else if (e.op === 'repeat') t += n(e.times) * walk((e.effects as Effect[]) ?? []);
      else t += 1;
    }
    return t;
  };
  const cost = cb.costOf(c);
  return Math.max(0, walk(v.effects) - 2 * (typeof cost === 'number' ? cost : 0));
}
/** share of a kept card's output counted now: it is a sure card next turn, but still has to be paid for */
const RETAINED_SHARE = Number(process.env.SIM_RETAINED_SHARE ?? 1);

function statusTerm(cb: Combat, who: Combatant, mine: boolean): number {
  const dots = dotStatuses(cb.content);
  let v = 0;
  for (const [id, n] of Object.entries(who.statuses)) {
    if (!n || dots.has(id)) continue;
    const bad = cb.isDebuff(id, n);
    const per = STATUS_VALUE[id] ?? (bad ? 1.5 : 2);
    // my buffs and their debuffs are good for me
    v += (bad !== mine ? 1 : -1) * per * Math.min(Math.abs(n), 10);
  }
  return v;
}

function evaluate(cb: Combat, m: Memory, info: FightInfo): number {
  const potions = cb.potions.filter(Boolean).length * POTION_VALUE[info.hard ? 'hard' : 'normal']
    + relicUsesLeft(cb) * RELIC_USE_VALUE[info.hard ? 'hard' : 'normal'];
  if (cb.phase === 'lost') return -WIN - enemyEhp(cb);
  if (cb.phase === 'won') return WIN + cb.player.hp * 10 + potions;
  // my damage per turn (observed this fight, smoothed toward 10)
  const attack = Math.max(4, (10 * 2 + m.dealt) / (2 + m.turns));
  // future HP loss ≈ Σ enemy damage per turn × turns until that enemy dies, killing the most dangerous per HP first
  const foes = cb.enemies.filter(e => e.alive).map(e => {
    const seen = m.seen.get(e.uid) ?? [];
    const avg = seen.length ? seen.reduce((s, x) => s + x, 0) / seen.length : 6;
    // both modes score by what has been seen: the move an enemy has just picked for next turn says little about the
    // rest of the fight (a buff turn would make it look harmless), and the same yardstick keeps oracle a true upper bound
    const dmg = Math.max(2, avg);
    const ehp = Math.max(1, e.hp + e.block - Math.min(e.hp - 1, dotDamage(cb, e)));
    return { dmg, ehp };
  }).sort((a, b) => b.dmg / b.ehp - a.dmg / a.ehp);
  let t = 0, future = 0;
  for (const f of foes) { t += f.ehp / attack; future += f.dmg * Math.min(t, 20); }
  let v = cb.player.hp - LEAK * future + potions;
  v += statusTerm(cb, cb.player, true);
  for (const e of cb.enemies) if (e.alive) v += statusTerm(cb, e, false);
  v += cb.orbs.length * 3;
  // cards kept from the last turn (they have been held at least one turn end)
  // only as many as next turn's energy can pay for (best first): a hand kept whole is not worth every card in it
  const kept = cb.hand.filter(c => (c.held ?? 0) > 0).map(c => ({ out: cardOutput(cb, c), cost: cb.costOf(c) }))
    .map(k => ({ ...k, cost: typeof k.cost === 'number' ? Math.max(0, k.cost) : 1 }))
    .sort((a, b) => b.out / Math.max(0.5, b.cost) - a.out / Math.max(0.5, a.cost));
  let budget = cb.maxEnergy;
  for (const k of kept) { if (k.cost > budget || k.out <= 0) continue; budget -= k.cost; v += RETAINED_SHARE * k.out; }
  return v;
}

/* ---------- moves ---------- */
const cardWorth = (cb: Combat, c: CardInst) => {
  const v = cb.view(c);
  if (v.type === 'curse' || v.type === 'status') return -10;
  return (({ starter: 1, common: 2, uncommon: 3, rare: 4 } as Record<string, number>)[v.rarity ?? ''] ?? 2) + (c.up ? 0.5 : 0);
};

/** candidate answers to a pending card choice: every combination when few, else a handful of sensible ones */
function answerCandidates(cb: Combat, req: ChoiceReq): number[][] {
  const n = req.cards.length, k = req.max;
  const uids = req.cards.map(x => x.uid);
  // pick as many as you like, down to none (scry, "discard any number"): none, the worst one, the worst two, all
  if (req.min < k && k === n && n > 1) {
    const worst = [...req.cards].sort((a, b) => cardWorth(cb, a) - cardWorth(cb, b)).map(x => x.uid);
    return [...new Set([0, 1, 2, n])].filter(x => x >= req.min).map(x => worst.slice(0, x));
  }
  const combos: number[][] = [];
  const rec = (start: number, pick: number[]) => {
    if (combos.length > 8) return;
    if (pick.length === k) { combos.push(pick); return; }
    for (let i = start; i < n; i++) rec(i + 1, [...pick, uids[i]]);
  };
  rec(0, []);
  if (combos.length <= 8) return k === 0 ? [[]] : combos;
  const sorted = [...req.cards].sort((a, b) => cardWorth(cb, a) - cardWorth(cb, b)).map(x => x.uid);
  return [sorted.slice(0, k), sorted.slice(-k), uids.slice(0, k)];
}

/** do `a` on cb (answers given beyond what is asked are ignored; missing ones fall back to the first cards) */
function apply(cb: Combat, a: Act): boolean {
  if (a.k === 'card') {
    const i = cb.hand.findIndex(x => x.uid === a.uid);
    if (i < 0 || !cb.canPlay(cb.hand[i])) return false;
    cb.play(i, a.target);
  } else if (a.k === 'relic') {
    const id = cb.relics[a.uid];
    if (!id || !cb.canUseRelic(id)) return false;
    cb.useRelic(id, a.option);
  } else {
    if (!cb.canUsePotion(a.uid)) return false;
    cb.usePotion(a.uid, a.target);
  }
  for (let j = 0; cb.choice && j < 20; j++) {
    const req = cb.choice;
    const want = a.answers[j]?.filter(u => req.cards.some(x => x.uid === u));
    cb.choose(want && want.length >= req.min ? want : req.cards.slice(0, req.max).map(x => x.uid));
  }
  return true;
}

function moves(cb: Combat, info: FightInfo): Omit<Act, 'answers'>[] {
  const foes = cb.enemies.filter(e => e.alive).map(e => e.uid);
  const out: Omit<Act, 'answers'>[] = [];
  const seen = new Set<string>();
  for (const c of cb.hand) {
    if (!cb.canPlay(c)) continue;
    const v = cb.view(c);
    // identical copies in hand play the same way
    const key = `${c.id}|${c.up}|${c.ench ?? ''}|${cb.costOf(c)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const t of v.target === 'enemy' && foes.length > 1 ? foes : [foes[0]]) out.push({ k: 'card', uid: c.uid, target: t });
  }
  // potions: only where a player would think about them (hard fights or low HP), to save search effort
  if (info.hard || cb.player.hp < cb.player.maxHp * 0.5) {
    cb.potions.forEach((id, slot) => {
      if (!id || !cb.canUsePotion(slot)) return;
      const enemyTarget = cb.content.potions.get(id)?.target === 'enemy';
      for (const t of enemyTarget && foes.length > 1 ? foes : [foes[0]]) out.push({ k: 'potion', uid: slot, target: t });
    });
  }
  // usable relics: per-battle ones always, run-long ones (kept for later) where potions are considered
  cb.relics.forEach((id, i) => {
    const u = cb.content.relics.get(id)?.use;
    if (!u || !cb.canUseRelic(id)) return;
    if (u.per === 'battle' || info.hard || cb.player.hp < cb.player.maxHp * 0.5) (u.options?.length ? u.options : [null]).forEach((_, option) => out.push({ k: 'relic', uid: i, target: foes[0], option }));
  });
  return out;
}

/** every result of playing `m` from `from`, one per choice answer path (choices cannot be cloned mid-way, so each path is replayed) */
function expand(from: Combat, m: Omit<Act, 'answers'>, limit: number): { cb: Combat; act: Act }[] {
  const out: { cb: Combat; act: Act }[] = [];
  const walk = (prefix: number[][]) => {
    if (out.length >= limit) return;
    const cb = from.clone();
    if (m.k === 'card') cb.play(cb.hand.findIndex(x => x.uid === m.uid), m.target); else if (m.k === 'relic') cb.useRelic(cb.relics[m.uid], m.option); else cb.usePotion(m.uid, m.target);
    for (const ans of prefix) { if (!cb.choice) break; cb.choose(ans); }
    // the next choice: branch on its answers (up to 3 choices deep), replaying from `from` for each
    if (cb.choice && prefix.length < 3) {
      for (const ans of answerCandidates(cb, cb.choice)) walk([...prefix, ans]);
      return;
    }
    for (let j = 0; cb.choice && j < 20; j++) cb.choose(cb.choice.cards.slice(0, cb.choice.max).map(x => x.uid));
    out.push({ cb, act: { ...m, answers: prefix } });
  };
  walk([]);
  return out;
}

/* ---------- search ---------- */
const stateKey = (cb: Combat) => JSON.stringify([
  cb.player.hp, cb.player.block, cb.player.statuses, cb.energy,
  cb.enemies.map(e => [e.hp, e.block, e.alive, e.statuses, e.intent]),
  cb.hand.map(c => c.uid).sort((a, b) => a - b), cb.drawPile.map(c => c.uid), cb.discard.map(c => c.uid).sort((a, b) => a - b),
  cb.exhaustPile.length, cb.potions, cb.relicUses, cb.orbs, cb.rng.state, cb.ai.state, cb.tally,
]);
/** did getting here reveal hidden information (a draw, a shuffle, a dice roll)? */
const revealed = (a: Combat, b: Combat) => a.rng.state !== b.rng.state || a.ai.state !== b.ai.state || a.drawPile.length !== b.drawPile.length;

function endValue(cb: Combat, m: Memory, info: FightInfo): number {
  if (cb.over) return evaluate(cb, m, info);
  const end = cb.clone();
  end.endTurn();
  return evaluate(end, m, info);
}

/** a fresh world consistent with what the player knows: same cards, unknown draw order and dice */
function redetermine(cb: Combat, rng: Rng) {
  rng.shuffle(cb.drawPile);
  cb.rng = new Rng((rng.next() * 2 ** 32) >>> 0);
  cb.ai = new Rng((rng.next() * 2 ** 32) >>> 0);
}

interface Plan { acts: Act[]; value: number; nodes: number }

/** best-first search from `root`; `chance` (honest only) scores actions that reveal something */
function plan(root: Combat, m: Memory, info: FightInfo, budget: number,
  chance?: (from: Combat, act: Act) => { value: number; nodes: number }): Plan {
  type Node = { cb: Combat; acts: Act[]; v: number };
  const first: Node = { cb: root, acts: [], v: endValue(root, m, info) };
  let best: Plan = { acts: [], value: first.v, nodes: 1 };
  const open: Node[] = [first];
  const seen = new Set([stateKey(root)]);
  let used = 1;
  while (open.length && used < budget) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].v > open[bi].v) bi = i;
    const node = open.splice(bi, 1)[0];
    for (const mv of moves(node.cb, info)) {
      const results = expand(node.cb, mv, 12);
      // a move that reveals something: the answers to its choices are picked after seeing what was revealed,
      // so it is one chance node for the move (each world picks its own answers), not one per answer path
      if (chance && results.length && revealed(node.cb, results[0].cb)) {
        const act: Act = { ...mv, answers: [] };
        const r = chance(node.cb, act);
        used += 1 + r.nodes;
        if (r.value > best.value) best = { acts: [...node.acts, act], value: r.value, nodes: used };
        if (used >= budget) break;
        continue;
      }
      for (const { cb, act } of results) {
        used++;
        const key = stateKey(cb);
        if (seen.has(key)) continue;
        seen.add(key);
        const acts = [...node.acts, act];
        let v: number;
        if (cb.over) v = evaluate(cb, m, info);
        else if (chance && revealed(node.cb, cb)) { const r = chance(node.cb, act); v = r.value; used += r.nodes; }
        else { v = endValue(cb, m, info); open.push({ cb, acts, v }); }
        if (v > best.value) best = { acts, value: v, nodes: used };
        if (used >= budget) break;
      }
      if (used >= budget) break;
    }
  }
  best.nodes = used;
  return best;
}

/** play `act` in world `w` with the best answers to its choices (searched a little further after each); its value */
function bestPath(w: Combat, act: Act, m: Memory, info: FightInfo, nodes: number): { value: number; nodes: number; answers: number[][] } {
  const i = act.k === 'card' ? w.hand.findIndex(x => x.uid === act.uid) : -1;
  if (act.k === 'card' ? i < 0 || !w.canPlay(w.hand[i]) : !w.canUsePotion(act.uid)) return { value: evaluate(w, m, info), nodes: 1, answers: [] };
  const paths = expand(w, act, 12);
  const per = Math.max(10, Math.floor(nodes / paths.length));
  let best = { value: -Infinity, nodes: 0, answers: [] as number[][] }, used = 0;
  for (const { cb, act: a } of paths) {
    const p = cb.over ? { value: evaluate(cb, m, info), nodes: 1 } : plan(cb, m, info, paths.length > 1 ? per : nodes);
    used += p.nodes;
    if (p.value > best.value) best = { value: p.value, nodes: 0, answers: a.answers };
  }
  best.nodes = used;
  return best;
}

/** answers for a chance move about to happen for real: every answer path is tried in a few worlds that keep what this
    move will show (the same draws) but hide what comes after, and the best on average is taken */
function chooseAnswers(cb: Combat, a: Act, m: Memory, info: FightInfo, o: SearchOptions, ctx: BotCtx): number[][] {
  const paths = expand(cb, a, 12);
  if (paths.length <= 1) return paths[0]?.act.answers ?? [];
  let best: number[][] = [], bestV = -Infinity;
  const per = Math.max(10, Math.floor(o.chanceNodes / o.k));
  for (const { cb: after, act } of paths) {
    let v = 0;
    for (let k = 0; k < o.k; k++) {
      const w = after.clone();
      if (!w.over) redetermine(w, ctx.rng);
      v += w.over ? evaluate(w, m, info) : plan(w, m, info, per).value;
    }
    if (v > bestV) { bestV = v; best = act.answers; }
  }
  return best;
}

function planTurn(cb: Combat, m: Memory, info: FightInfo, o: SearchOptions, ctx: BotCtx): Plan {
  if (o.mode === 'oracle') return plan(cb.clone(), m, info, o.nodes);
  // honest: average over K worlds of the best this action leads to (each world searched a little; PIMC)
  const chance = (from: Combat, act: Act) => {
    let total = 0, nodes = 0;
    for (let k = 0; k < o.k; k++) {
      const w = from.clone();
      redetermine(w, ctx.rng);
      const p = bestPath(w, act, m, info, o.chanceNodes);
      total += p.value; nodes += p.nodes;
    }
    return { value: total / o.k, nodes };
  };
  return plan(cb.clone(), m, info, o.nodes, chance);
}

function turn(cb: Combat, ctx: BotCtx, info: FightInfo, o: SearchOptions) {
  answerTurnStart(cb);
  const m = remember(cb);
  for (let replans = 0; replans < 30 && !cb.over && cb.phase === 'player'; replans++) {
    const p = planTurn(cb, m, info, o, ctx);
    if (!p.acts.length) break;
    let again = false;
    for (const a of p.acts) {
      const before = cb.clone();
      // a chance move was planned without answers: choose them now, seeing what it revealed (in hidden worlds)
      const act = o.mode === 'honest' && !a.answers.length ? { ...a, answers: chooseAnswers(cb, a, m, info, o, ctx) } : a;
      if (!apply(cb, act)) { again = true; break; }
      if (cb.over) break;
      // honest: something was revealed, so the rest of the plan was made in the dark — plan again
      if (o.mode === 'honest' && revealed(before, cb)) { again = true; break; }
    }
    if (!again) break;
  }
  if (!cb.over && cb.phase === 'player') cb.endTurn();
}

export function makeSearch(o: SearchOptions): Policy {
  return { ...greedy, name: `search-${o.mode}`, combatTurn: (cb, ctx, info) => turn(cb, ctx, info, o) };
}
