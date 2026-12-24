import type { Content } from './content.ts';
import { cardView } from './content.ts';
import type { CardDef, CardInst, Combatant, CombatEvent, Effect, Modifier, StatName, TargetSel, Trigger, EventName, Intent, OrbInst, EnemyPool } from './types.ts';
import { Rng } from './rng.ts';
import { evalNum, evalCond } from './expr.ts';
import { EFFECTS, type EffectCtx, type ChoiceReq } from './effects.ts';
import { ascMods, clampAsc } from './ascension.ts';

export interface CombatSetup {
  charId: string;
  hp: number;
  maxHp: number;
  deck: CardInst[];
  relics: string[];
  enemies: string[];
  seeds: { battle: number; ai: number };
  /** potion belt (null = empty slot) */
  potions?: (string | null)[];
  /** ascension level (enemy HP / damage, `asc` in expressions) */
  asc?: number;
  /** the encounter's pool: which ascension modifiers apply */
  pool?: EnemyPool;
  /** statuses the player starts every fight with (RunState.battleStatuses) */
  battleStatuses?: Record<string, number>;
  /** statuses every enemy starts this fight with, on top of its own (e.g. an elite carrying a key: rules.keys.elite) */
  enemyStatuses?: Record<string, number>;
  /** RunState.relicUses: times each usable relic has been used this run */
  relicUses?: Record<string, number>;
  /** the run's gold when the fight starts (`gold` in expressions, plus what was gained in this fight) */
  gold?: number;
}

/** what the screen needs after each step; plain data so it can be cloned and replayed */
export interface CombatView {
  turn: number;
  energy: number;
  maxEnergy: number;
  player: Combatant;
  enemies: Combatant[];
  hand: CardInst[];
  draw: CardInst[];
  discard: CardInst[];
  exhaust: CardInst[];
  phase: 'player' | 'enemy' | 'won' | 'lost';
  /** the player must pick cards before anything else happens */
  choice?: ChoiceReq;
  potions: (string | null)[];
  /** the player's orbs, oldest (next to be evoked) first */
  orbs: OrbInst[];
  orbSlots: number;
}
export interface Frame { events: CombatEvent[]; view: CombatView }
export interface IntentInfo { intent: Intent; name: string; damage?: number; times?: number; /** HP the move takes past block, on top of the attack */ pierce?: number }

type Gen = Generator<ChoiceReq, void, CardInst[]>;
interface FireExtra { other?: Combatant; amount?: number; blocked?: number; card?: CardInst; cardDef?: CardDef; orb?: OrbInst; status?: string }

/** most orb slots a player can have */
const MAX_ORB_SLOTS = 10;

const MAX_DEPTH = 24;

/** deep copy of plain data (objects, arrays, Map, Set) keeping shared references shared; faster than structuredClone for many small objects */
function deepCopy<T>(x: T, memo: Map<object, unknown>): T {
  if (x === null || typeof x !== 'object') {
    if (typeof x === 'function') throw new Error('関数は複製できません（プラグインが戦闘に関数を持たせている）');
    return x;
  }
  const seen = memo.get(x);
  if (seen !== undefined) return seen as T;
  if (Array.isArray(x)) {
    const a: unknown[] = new Array(x.length);
    memo.set(x, a);
    for (let i = 0; i < x.length; i++) a[i] = deepCopy(x[i], memo);
    return a as T;
  }
  if (x instanceof Map) {
    const m = new Map();
    memo.set(x, m);
    for (const [k, v] of x) m.set(deepCopy(k, memo), deepCopy(v, memo));
    return m as T;
  }
  if (x instanceof Set) {
    const s = new Set();
    memo.set(x, s);
    for (const v of x) s.add(deepCopy(v, memo));
    return s as T;
  }
  const proto = Object.getPrototypeOf(x);
  if (proto !== Object.prototype && proto !== null) throw new Error('プレーンなデータ以外は複製できません');
  const o: Record<string, unknown> = {};
  memo.set(x, o);
  for (const k in x) o[k] = deepCopy((x as Record<string, unknown>)[k], memo);
  return o as T;
}

export class Combat {
  content: Content;
  rng: Rng;
  ai: Rng;
  /** ascension level */
  asc: number;
  /** enemy attack damage multiplier from ascension */
  private enemyDamageMul: number;
  player: Combatant;
  enemies: Combatant[] = [];
  relics: string[];
  hand: CardInst[] = [];
  drawPile: CardInst[] = [];
  discard: CardInst[] = [];
  exhaustPile: CardInst[] = [];
  /** potion belt; written back to the run when the fight ends */
  potions: (string | null)[] = [];
  /** usable relics: times used (per 'run' ones count the whole run and are written back; per 'battle' ones start at 0) */
  relicUses: Record<string, number> = {};
  /** orbs held, oldest first; a new orb with full slots evokes orbs[0] */
  orbs: OrbInst[] = [];
  orbSlots: number;
  energy = 0;
  maxEnergy: number;
  drawPerTurn: number;
  turn = 0;
  phase: CombatView['phase'] = 'player';
  over = false;
  /** run-level changes made during combat (applied by finishCombat) */
  runDelta = { gold: 0, maxHp: 0 };
  /** tallies readable from expressions */
  tally = { cardsThisTurn: 0, attacksThisTurn: 0, skillsThisTurn: 0, powersThisTurn: 0, cardsThisCombat: 0, discardsThisCombat: 0 };
  private pending: { req: ChoiceReq; gen: Gen } | null = null;
  private ending = false;
  private depth = 0;
  private events: CombatEvent[] = [];
  private frames: Frame[] = [];
  private uidSeq = 100000;
  /** uid of the next enemy that joins (also during the fight: the summon effect) */
  private enemySeq = 10;
  /** enemy HP multiplier from ascension */
  private enemyHpMul: number;
  private counters = new Map<string, number>();
  /** simulator / search: skip the per-step snapshots, so the public API returns no frames (about 20% faster) */
  headless = false;
  /** the player's turn-start triggers may ask the player (false = they decide by themselves, as when canAsk is off). Copies (clone) never ask */
  askTurnStart = true;
  /** headless only: when an array, every event is appended here instead of being dropped */
  eventLog: CombatEvent[] | null = null;
  /** events some status / relic / orb reacts to (built at the start of the fight); fire() skips the rest at once */
  private listened: Set<string>;
  /** some card has handModifiers: only then are the hand's cards looked at when numbers are modified */
  private handMods: boolean;
  /** RunState.battleStatuses, given in start() */
  private battleStatuses: Record<string, number>;
  /** the run's gold at the start of the fight */
  private goldAtStart: number;

  constructor(content: Content, s: CombatSetup) {
    this.content = content;
    this.battleStatuses = { ...(s.battleStatuses ?? {}) };
    this.goldAtStart = s.gold ?? 0;
    this.handMods = [...content.cards.values()].some(d => d.handModifiers?.length || d.upgrade?.handModifiers?.length);
    this.listened = new Set<string>();
    for (const d of content.statuses.values()) d.triggers?.forEach(t => this.listened.add(t.on));
    for (const d of content.relics.values()) d.triggers?.forEach(t => this.listened.add(t.on));
    for (const d of content.orbs.values()) { this.listened.add(d.passiveOn ?? 'turnEnd'); d.triggers?.forEach(t => this.listened.add(t.on)); }
    this.rng = new Rng(s.seeds.battle);
    this.ai = new Rng(s.seeds.ai);
    this.asc = clampAsc(content, s.asc ?? 0);
    const am = ascMods(content, this.asc), pool = s.pool ?? 'normal';
    this.enemyDamageMul = am.enemyDamage[pool];
    this.enemyHpMul = am.enemyHp[pool];
    const ch = content.characters.get(s.charId)!;
    this.player = { uid: 1, side: 'player', def: s.charId, name: ch.name, hp: s.hp, maxHp: s.maxHp, block: 0, statuses: {}, alive: true, hpLostThisTurn: 0 };
    this.maxEnergy = ch.energy;
    this.drawPerTurn = ch.draw;
    this.orbSlots = Math.max(0, Math.min(MAX_ORB_SLOTS, ch.orbSlots ?? 0));
    this.relics = [...s.relics];
    this.potions = [...(s.potions ?? [])];
    for (const [id, n] of Object.entries(s.relicUses ?? {})) if (content.relics.get(id)?.use?.per !== 'battle') this.relicUses[id] = n;
    for (const id of s.enemies) {
      const e = this.newEnemy(id);
      for (const [k, n] of Object.entries(s.enemyStatuses ?? {})) if (content.statuses.has(k)) e.statuses[k] = (e.statuses[k] ?? 0) + n;
      this.enemies.push(e);
    }
    const deck = s.deck.map(c => ({ ...c, vars: c.vars ? { ...c.vars } : undefined }));
    this.rng.shuffle(deck);
    const innate = deck.filter(c => this.view(c).keywords?.includes('innate'));
    this.drawPile = [...deck.filter(c => !innate.includes(c)), ...innate];
  }

  private newEnemy(id: string): Combatant {
    const d = this.content.enemies.get(id)!;
    const hp = Math.max(1, Math.round(this.ai.int(d.hp[0], d.hp[1]) * this.enemyHpMul));
    return { uid: this.enemySeq++, side: 'enemy', def: id, name: d.name, hp, maxHp: hp, block: 0, statuses: { ...(d.statuses || {}) }, alive: true, history: [], hpLostThisTurn: 0 };
  }

  /** add enemies during the fight. A dead enemy's place is reused (the same kind first); otherwise the newcomer
      stands on the side of `by` with fewer enemies, as long as the formations have room */
  summon(id: string, count: number, max: number, by?: Combatant) {
    if (!this.content.enemies.has(id)) return;
    const room = Math.max(...Object.keys(this.content.rules.formations).map(Number));
    for (let i = 0; i < count && !this.over; i++) {
      if (max > 0 && this.enemies.filter(e => e.alive && e.def === id).length >= max) return;
      let at = this.enemies.findIndex(e => !e.alive && e.def === id);
      if (at < 0) at = this.enemies.findIndex(e => !e.alive);
      if (at < 0 && this.enemies.length >= room) return;
      const e = this.newEnemy(id);
      if (at >= 0) this.enemies[at] = e;
      else {
        const b = by ? this.enemies.indexOf(by) : -1;
        if (b < 0) this.enemies.push(e);
        else this.enemies.splice(b <= this.enemies.length - 1 - b ? b : b + 1, 0, e);
      }
      this.emit({ t: 'summon', target: e.uid });
      this.fire('battleStart', e);
      if (e.alive && !this.over) this.chooseIntent(e);
    }
  }

  /* ===== public API (each returns the frames to animate) ===== */

  start(): Frame[] {
    for (const [id, n] of Object.entries(this.battleStatuses)) this.addStatus(this.player, id, n);
    this.fire('battleStart', this.player);
    for (const e of this.enemies) this.fire('battleStart', e);
    this.enemies.forEach(e => this.chooseIntent(e));
    this.checkpoint();
    this.startPlayerTurn();
    return this.flush();
  }

  get choice(): ChoiceReq | null { return this.pending?.req ?? null; }

  costOf(c: CardInst): number | 'X' | null {
    const v = this.view(c);
    if (v.cost === null || v.cost === 'X') return v.cost;
    if (c.costTurn !== undefined) return Math.max(0, c.costTurn);
    return Math.max(0, (c.costSet ?? v.cost) + (c.costMod ?? 0));
  }

  canPlay(c: CardInst): boolean {
    if (this.phase !== 'player' || this.over || this.pending) return false;
    const v = this.view(c);
    const cost = this.costOf(c);
    if (cost === null) return false;
    if (cost !== 'X' && cost > this.energy) return false;
    const flags = this.flags(this.player);
    if (flags.has(`cannotPlay:${v.type}`)) return false;
    if (v.playIf && !evalCond(v.playIf, this.exprVars({ source: this.player, vars: {}, card: c, cardDef: v }))) return false;
    return true;
  }

  play(handIndex: number, targetUid?: number): Frame[] {
    const inst = this.hand[handIndex];
    if (!inst || !this.canPlay(inst)) return [];
    this.drive(this.playGen(inst, targetUid));
    return this.flush();
  }

  /** answer a pending choice with the uids the player picked */
  choose(uids: number[]): Frame[] {
    if (!this.pending) return [];
    const { req, gen } = this.pending;
    const picked = req.cards.filter(c => uids.includes(c.uid)).slice(0, req.max);
    if (picked.length < req.min) return [];
    this.pending = null;
    this.drive(gen, picked);
    return this.flush();
  }

  /* ----- potions ----- */
  canUsePotion(slot: number): boolean {
    const d = this.content.potions.get(this.potions[slot] ?? '');
    return !!d && d.effects.length > 0 && this.phase === 'player' && !this.over && !this.pending;
  }
  /** drink the potion in a slot (targetUid for potions aimed at one enemy) */
  usePotion(slot: number, targetUid?: number): Frame[] {
    if (!this.canUsePotion(slot)) return [];
    this.drive(this.potionGen(slot, targetUid));
    return this.flush();
  }
  discardPotion(slot: number) { if (this.potions[slot]) this.potions[slot] = null; }
  /** put a potion in the first empty slot; false when the belt is full */
  addPotion(id: string): boolean {
    const i = this.potions.indexOf(null);
    if (i < 0 || !this.content.potions.has(id)) return false;
    this.potions[i] = id;
    this.emit({ t: 'potion', potion: id, slot: i });
    return true;
  }
  /* ----- relics the player uses ----- */
  /** uses left / total of a usable relic the player has (null = not usable) */
  relicCharges(id: string): { left: number; max: number } | null {
    const u = this.content.relics.get(id)?.use;
    if (!u || !this.relics.includes(id)) return null;
    return { left: Math.max(0, u.charges - (this.relicUses[id] ?? 0)), max: u.charges };
  }
  canUseRelic(id: string): boolean {
    const u = this.content.relics.get(id)?.use, ch = this.relicCharges(id);
    if (!u || !ch || ch.left <= 0 || this.phase !== 'player' || this.over || this.pending) return false;
    return !u.when || evalCond(u.when, this.exprVars({ source: this.player, vars: {} }));
  }
  /** option: which of RelicUse.options (ignored when it has none) */
  useRelic(id: string, option = 0): Frame[] {
    if (!this.canUseRelic(id)) return [];
    const options = this.content.relics.get(id)!.use!.options;
    if (options?.length && !options[option]) return [];
    this.drive(this.relicUseGen(id, option));
    return this.flush();
  }
  private *relicUseGen(id: string, option: number): Gen {
    const u = this.content.relics.get(id)!.use!;
    this.relicUses[id] = (this.relicUses[id] ?? 0) + 1;
    this.emit({ t: 'relic', relic: id });
    const target = this.enemies.find(e => e.alive);
    yield* this.runEffects([...u.effects, ...(u.options?.[option]?.effects ?? [])], { source: this.player, target, vars: {}, canAsk: true });
  }
  private *potionGen(slot: number, targetUid?: number): Gen {
    const id = this.potions[slot]!;
    const d = this.content.potions.get(id)!;
    this.potions[slot] = null;
    this.emit({ t: 'potion', potion: id, slot });
    let target: Combatant | undefined;
    if (d.target === 'enemy') target = this.enemies.find(e => e.uid === targetUid && e.alive) ?? this.enemies.find(e => e.alive);
    yield* this.runEffects(d.effects, { source: this.player, target, vars: {}, canAsk: true });
    if (!this.over) this.fire('potionUsed', this.player, { other: target });
  }

  endTurn(): Frame[] {
    if (this.phase !== 'player' || this.over || this.pending) return [];
    // cards that act while held (Burn-like)
    for (const c of [...this.hand]) {
      const v = this.view(c);
      v.handTriggers?.filter(t => t.on === 'turnEnd').forEach(t => this.runSync(this.runEffects(t.effects, { source: this.player, vars: {}, card: c, cardDef: v })));
    }
    const keep: CardInst[] = [];
    const keepAll = this.flags(this.player).has('retainHand');
    for (const c of this.hand) {
      const kw = this.view(c).keywords || [];
      c.costTurn = undefined;
      if (kw.includes('retain') || keepAll && !kw.includes('ethereal')) keep.push(c);
      else if (kw.includes('ethereal')) this.exhaustCard(c);
      else this.discard.push(c);
    }
    this.hand = keep;
    // retained cards count the turns they have been held, then anything reacting to a retained card runs
    for (const c of keep) c.held = (c.held ?? 0) + 1;
    for (const c of keep) if (this.hand.includes(c)) this.fire('cardRetained', this.player, { card: c, cardDef: this.view(c) });
    this.fire('turnEnd', this.player);
    this.decay(this.player, 'turnEnd');
    if (this.over) return this.flush();
    this.phase = 'enemy';
    this.emit({ t: 'turn', side: 'enemy', turn: this.turn });
    this.checkpoint();
    // enemies summoned during this turn wait until the next one
    const acting = [...this.enemies];
    for (const e of acting) {
      if (!e.alive || this.over) continue;
      if (!this.flags(e).has('retainBlock')) e.block = 0;
      e.hpLostThisTurn = 0;
      this.fire('turnStart', e);
      this.decay(e, 'turnStart');
      if (!e.alive || this.over) { this.checkpoint(); continue; }
      const d = this.content.enemies.get(e.def)!;
      const mv = d.moves[e.intent || ''];
      if (mv) {
        this.emit({ t: 'move', actor: e.uid, move: e.intent!, intent: mv.intent });
        this.runSync(this.runEffects(mv.effects, { source: e, target: this.player, vars: {} }));
        e.history!.push(e.intent!);
      }
      this.checkpoint();
    }
    if (this.over) return this.flush();
    for (const e of acting) {
      if (!e.alive) continue;
      this.fire('turnEnd', e);
      this.decay(e, 'turnEnd');
    }
    if (!this.over) {
      this.enemies.filter(e => e.alive).forEach(e => this.chooseIntent(e));
      this.startPlayerTurn();
    }
    return this.flush();
  }

  /* ===== read helpers ===== */

  view(c: Pick<CardInst, 'id' | 'up' | 'ench' | 'kw'>): CardDef { return cardView(this.content, c); }
  text(key: string): string { return this.content.text.ui[key] ?? key; }

  snapshot(): CombatView {
    return JSON.parse(JSON.stringify({
      turn: this.turn, energy: this.energy, maxEnergy: this.maxEnergy, player: this.player, enemies: this.enemies,
      hand: this.hand, draw: this.drawPile, discard: this.discard, exhaust: this.exhaustPile, phase: this.phase,
      choice: this.pending?.req, potions: this.potions, orbs: this.orbs, orbSlots: this.orbSlots,
    }));
  }

  intentInfo(e: Combatant): IntentInfo | null {
    const d = this.content.enemies.get(e.def); const mv = d?.moves[e.intent || ''];
    if (!mv) return null;
    const info: IntentInfo = { intent: mv.intent, name: mv.name };
    const dmg = mv.effects.find(x => x.op === 'damage' && x.kind !== 'raw');
    if (dmg) {
      const vars = this.exprVars({ source: e, target: this.player, vars: {} });
      info.damage = this.calcAttack(e, this.player, Math.floor(evalNum(dmg.amount as never, vars)), evalNum(dmg.strengthMul as never, vars, 1));
      info.times = Math.floor(evalNum(dmg.times as never, vars, 1));
    }
    const pierce = (list: Effect[]): number => list.reduce((n, x) => {
      if (x.op === 'if') return n + pierce(((evalCond(String(x.cond), this.exprVars({ source: e, target: this.player, vars: {} })) ? x.then : x.else) as Effect[] | undefined) ?? []);
      return x.op === 'loseHp' && (x.to === 'target' || x.to === 'allEnemies') ? n + this.previewMove(e, x, 'amount') : n;
    }, 0);
    info.pierce = pierce(mv.effects) || undefined;
    return info;
  }
  /** a number of an enemy's move as it would be now (attacks and block include strength etc.) */
  previewMove(e: Combatant, x: Effect, key: string): number {
    const vars = this.exprVars({ source: e, target: this.player, vars: {} });
    const n = Math.floor(evalNum(x[key] as never, vars));
    if (key !== 'amount') return n;
    if (x.op === 'damage' && x.kind !== 'raw') return this.calcAttack(e, this.player, n, evalNum(x.strengthMul as never, vars, 1));
    return x.op === 'block' && !x.raw ? this.calcBlock(e, n) : n;
  }

  previewAttack(base: number, target?: Combatant, strengthMul = 1): number { return this.calcAttack(this.player, target, base, strengthMul); }
  previewBlock(base: number): number { return this.calcBlock(this.player, base); }
  /** run `fn` with the play counters (cardsThisTurn…) as if `inst` were being played: a hand card shows what it would do now */
  asIfPlayed<T>(inst: CardInst | undefined, fn: () => T): T {
    if (!inst || !this.hand.includes(inst)) return fn();
    const saved = { ...this.tally };
    this.countPlay(this.view(inst));
    try { return fn(); } finally { this.tally = saved; }
  }

  /** variables available to expressions in effects, conditions and modifiers */
  exprVars(ctx: Pick<EffectCtx, 'source' | 'target' | 'vars' | 'card' | 'cardDef' | 'orb'>): Record<string, number> {
    const v: Record<string, number> = {
      ...ctx.vars,
      turn: this.turn, energy: this.energy, asc: this.asc, gold: this.goldAtStart + this.runDelta.gold,
      'hand.count': this.hand.length, hand: this.hand.length,
      'draw.count': this.drawPile.length, 'discard.count': this.discard.length, 'exhaust.count': this.exhaustPile.length,
      enemies: this.enemies.filter(e => e.alive).length,
      ...this.tally,
    };
    // nested effects pass the parent's variables in: recount from zero
    for (const k in v) if (k.startsWith('hand.tag.')) delete v[k];
    const types: Record<string, number> = { attack: 0, skill: 0, power: 0, status: 0, curse: 0 };
    let retain = 0;
    for (const c of this.hand) {
      const d = this.view(c);
      if (d.type in types) types[d.type]++;
      if (d.keywords?.includes('retain')) retain++;
      // hand.tag.<tag>: cards in hand with that tag (a tag nobody holds reads as 0)
      if (d.tags) for (const g of d.tags) v[`hand.tag.${g}`] = (v[`hand.tag.${g}`] ?? 0) + 1;
    }
    for (const t in types) v[`hand.${t}`] = types[t];
    v['hand.retain'] = retain;
    // enemies.attacking: living enemies whose intent is an attack
    v['enemies.attacking'] = this.enemies.filter(e => e.alive && this.content.enemies.get(e.def)?.moves[e.intent ?? '']?.intent.startsWith('attack')).length;
    const put = (prefix: string, c?: Combatant) => {
      if (!c) return;
      v[`${prefix}.hp`] = c.hp; v[`${prefix}.maxHp`] = c.maxHp; v[`${prefix}.block`] = c.block;
      v[`${prefix}.hpPct`] = c.maxHp ? Math.floor(c.hp / c.maxHp * 100) : 0;
      v[`${prefix}.hpLostThisTurn`] = c.hpLostThisTurn ?? 0;
      let buffs = 0, debuffs = 0;
      for (const [k, n] of Object.entries(c.statuses)) {
        v[`${prefix}.${k}`] = n;
        if (this.isDebuff(k, n)) debuffs++;
        else if (this.content.statuses.get(k)?.kind === 'buff' && !this.content.statuses.get(k)?.flags?.includes('hidden')) buffs++;
      }
      v[`${prefix}.buffs`] = buffs; v[`${prefix}.debuffs`] = debuffs;
      if (c.side === 'enemy') v[`${prefix}.intentAttack`] = this.content.enemies.get(c.def)?.moves[c.intent ?? '']?.intent.startsWith('attack') ? 1 : 0;
    };
    put('self', ctx.source); put('target', ctx.target); put('player', this.player);
    if (ctx.card) {
      for (const [k, n] of Object.entries({ ...(ctx.cardDef?.vars ?? {}), ...(ctx.card.vars ?? {}) })) v[`card.${k}`] = n;
      v['card.upgraded'] = ctx.card.up ? 1 : 0;
      v['card.held'] = ctx.card.held ?? 0;
      for (const g of (ctx.cardDef ?? this.view(ctx.card)).tags ?? []) v[`card.tag.${g}`] = 1;
      const cost = this.costOf(ctx.card); v['card.cost'] = typeof cost === 'number' ? cost : 0;
    }
    // orbs: orbs.count / orbs.slots / orbs.empty / orbs.unique / orbs.<orb id>; inside an orb's effects orb.<var> and orb.index
    v['orbs.count'] = this.orbs.length; v['orbs.slots'] = this.orbSlots; v['orbs.empty'] = Math.max(0, this.orbSlots - this.orbs.length);
    v['orbs.unique'] = new Set(this.orbs.map(o => o.id)).size;
    for (const id of this.content.orbs.keys()) v[`orbs.${id}`] = 0;
    for (const o of this.orbs) if (this.content.orbs.has(o.id)) v[`orbs.${o.id}`]++;
    if (ctx.orb) {
      for (const [k, n] of Object.entries(this.orbVars(ctx.orb))) v[`orb.${k}`] = n;
      v['orb.index'] = this.orbs.indexOf(ctx.orb);
    }
    return v;
  }

  /* ===== orbs ===== */

  /** the orb's variables: its definition's starting values with this orb's changes */
  orbVars(o: OrbInst): Record<string, number> { return { ...(this.content.orbs.get(o.id)?.vars ?? {}), ...(o.vars ?? {}) }; }
  /** an orb's description with its {keys} filled with the current values */
  orbText(o: OrbInst): string {
    const d = this.content.orbs.get(o.id); if (!d) return o.id;
    const vars = this.exprVars({ source: this.player, vars: {}, orb: o });
    return d.desc.replace(/\{(\w+)\}/g, (m, k) => d.descVars && k in d.descVars ? String(Math.floor(evalNum(d.descVars[k] as never, vars))) : m);
  }
  randomOrbId(): string {
    const ids = [...this.content.orbs.values()].filter(d => !d.noRandom).map(d => d.id);
    return ids.length ? this.rng.pick(ids) : '';
  }
  /** which orbs an effect means: first = oldest, last = newest, random, all (optionally only one kind) */
  pickOrbs(which: string, count: number, kind: string, _ctx?: EffectCtx): OrbInst[] {
    const list = kind ? this.orbs.filter(o => o.id === kind) : [...this.orbs];
    const n = Math.max(0, count);
    if (which === 'all') return list;
    if (which === 'last') return list.slice(Math.max(0, list.length - n)).reverse();
    if (which === 'random') return this.rng.shuffle(list).slice(0, n);
    return list.slice(0, n);
  }
  private orbCtx(o: OrbInst, ctx?: Partial<EffectCtx>): EffectCtx {
    return { source: this.player, target: ctx?.target, vars: {}, canAsk: ctx?.canAsk, orb: o };
  }
  /** put a new orb in the slots; when they are full the oldest orb is evoked first */
  *channelOrb(id: string, ctx?: Partial<EffectCtx>): Gen {
    const d = this.content.orbs.get(id);
    if (!d || this.orbSlots <= 0 || this.over) return;
    if (this.orbs.length >= this.orbSlots) yield* this.evokeOrb(this.orbs[0], 1, ctx);
    if (this.over || this.orbs.length >= this.orbSlots) return;
    const o: OrbInst = { uid: this.uidSeq++, id, ...(d.vars ? { vars: { ...d.vars } } : {}) };
    this.orbs.push(o);
    this.emit({ t: 'orb', action: 'channel', orb: id, uid: o.uid });
    this.fire('orbChanneled', this.player, { orb: o });
  }
  /** take the orb out of its slot and run its evoke effects `times` times */
  *evokeOrb(o: OrbInst, times = 1, ctx?: Partial<EffectCtx>): Gen {
    const i = this.orbs.indexOf(o); if (i < 0) return;
    this.orbs.splice(i, 1);
    this.emit({ t: 'orb', action: 'evoke', orb: o.id, uid: o.uid });
    const d = this.content.orbs.get(o.id);
    for (let k = 0; k < times && !this.over; k++) yield* this.runEffects(d?.evoke ?? [], this.orbCtx(o, ctx));
    if (!this.over) this.fire('orbEvoked', this.player, { orb: o });
  }
  /** run the orb's passive effects once (also what happens on its passiveOn event) */
  *orbPassive(o: OrbInst, ctx?: Partial<EffectCtx>): Gen {
    if (!this.orbs.includes(o) || this.over) return;
    const d = this.content.orbs.get(o.id);
    if (!d?.passive?.length) return;
    this.emit({ t: 'orb', action: 'passive', orb: o.id, uid: o.uid });
    yield* this.runEffects(d.passive, this.orbCtx(o, ctx));
  }
  /** remove an orb without evoking it */
  removeOrb(o: OrbInst) {
    const i = this.orbs.indexOf(o); if (i < 0) return;
    this.orbs.splice(i, 1);
    this.emit({ t: 'orb', action: 'remove', orb: o.id, uid: o.uid });
  }
  /** gain or lose orb slots; orbs that no longer fit are removed (newest first) without evoking */
  changeOrbSlots(n: number) {
    this.orbSlots = Math.max(0, Math.min(MAX_ORB_SLOTS, this.orbSlots + n));
    while (this.orbs.length > this.orbSlots) this.removeOrb(this.orbs[this.orbs.length - 1]);
  }
  addOrbVar(o: OrbInst, name: string, n: number) {
    const v = (o.vars ??= {});
    v[name] = (v[name] ?? this.content.orbs.get(o.id)?.vars?.[name] ?? 0) + n;
  }

  isDebuff(id: string, stacks: number): boolean {
    const d = this.content.statuses.get(id); if (!d) return false;
    return d.kind === 'debuff' ? stacks > 0 : !!d.allowNegative && stacks < 0;
  }

  /* ===== mechanics used by effects ===== */

  emit(ev: CombatEvent) { this.events.push(ev); }

  resolveTargets(sel: TargetSel, ctx: EffectCtx): Combatant[] {
    const all = [this.player, ...this.enemies].filter(c => c.alive);
    const foes = all.filter(c => c.side !== ctx.source.side);
    const friends = all.filter(c => c.side === ctx.source.side);
    switch (sel) {
      case 'self': return ctx.source.alive || this.ending ? [ctx.source] : [];
      // a target that has died gets nothing: later effects must not spill onto another enemy
      case 'target': return ctx.target ? (ctx.target.alive ? [ctx.target] : []) : foes.slice(0, 1);
      case 'allEnemies': return foes;
      case 'randomEnemy': return foes.length ? [this.rng.pick(foes)] : [];
      case 'allAllies': return friends;
      case 'all': return all;
    }
  }

  attack(src: Combatant, t: Combatant, base: number, o: { kind?: 'attack' | 'raw'; strengthMul?: number } = {}) {
    if (!t.alive || this.over) return;
    const kind = o.kind ?? 'attack';
    const dmg = kind === 'attack' ? this.calcAttack(src, t, base, o.strengthMul ?? 1) : Math.max(0, Math.floor(base));
    const blocked = Math.min(t.block, dmg);
    t.block -= blocked;
    const lost = this.hpLoss(t, dmg - blocked);
    this.emit({ t: 'damage', target: t.uid, source: src.uid, amount: lost, blocked, hp: t.hp, kind });
    if (kind === 'attack') {
      this.fire('attacked', t, { other: src, amount: lost, blocked });
      this.fire('attackDealt', src, { other: t, amount: lost, blocked });
    }
    if (lost > 0) this.fire('damaged', t, { other: src, amount: lost });
    this.checkDeath(t);
  }
  loseHp(t: Combatant, n: number, src?: Combatant) {
    if (!t.alive || n <= 0 || this.over) return;
    const lost = this.hpLoss(t, n);
    this.emit({ t: 'loseHp', target: t.uid, amount: lost, hp: t.hp });
    if (lost > 0) this.fire('damaged', t, { other: src && src !== t ? src : undefined, amount: lost });
    this.checkDeath(t);
  }
  heal(t: Combatant, n: number) {
    if (!t.alive || n <= 0) return;
    const real = Math.min(this.applyMods(t, 'healReceived', n), t.maxHp - t.hp);
    t.hp += real;
    if (real > 0) this.emit({ t: 'heal', target: t.uid, amount: real });
  }
  gainBlock(t: Combatant, n: number, withMods: boolean) {
    if (!t.alive) return;
    const b = withMods ? this.calcBlock(t, n) : Math.max(0, Math.floor(n));
    if (b <= 0) return;
    t.block += b;
    this.emit({ t: 'block', target: t.uid, amount: b });
    this.fire('blockGained', t, { amount: b });
  }
  addStatus(t: Combatant, id: string, n: number, src?: Combatant) {
    if (!t.alive || !n) return;
    const d = this.content.statuses.get(id);
    if (!d) return;
    if (this.isDebuff(id, n)) {
      // a status with negateDebuff (Artifact-like) cancels it
      const guard = Object.keys(t.statuses).find(s => s !== id && this.content.statuses.get(s)?.flags?.includes('negateDebuff'));
      if (guard) { this.emit({ t: 'negated', target: t.uid, status: id, by: guard }); this.addStatus(t, guard, -1); return; }
    }
    const cur = t.statuses[id] || 0;
    let next = cur + n;
    if (!d.allowNegative && next < 0) next = 0;
    if (d.max !== undefined) next = Math.min(next, Math.floor(evalNum(d.max, this.exprVars({ source: t, vars: {} }))));
    if (next === 0) delete t.statuses[id]; else t.statuses[id] = next;
    if (next === cur) return;
    this.emit({ t: 'status', target: t.uid, status: id, delta: next - cur });
    if (next - cur > 0 || (d.allowNegative && next - cur < 0)) {
      this.fire('statusGained', t, { other: src, amount: next - cur, status: id });
      if (src && src !== t && this.isDebuff(id, next - cur)) this.fire('debuffApplied', src, { other: t, amount: Math.abs(next - cur), status: id });
    }
  }
  removeStatus(t: Combatant, id: string) { const n = t.statuses[id]; if (n) { delete t.statuses[id]; this.emit({ t: 'status', target: t.uid, status: id, delta: -n }); } }
  gainEnergy(n: number) { this.energy = Math.max(0, this.energy + n); this.emit({ t: 'energy', amount: n }); }

  draw(n: number) {
    if (this.flags(this.player).has('noDraw')) return;
    const got: number[] = [];
    for (let i = 0; i < n; i++) {
      if (this.hand.length >= this.content.rules.maxHand) break;
      if (!this.drawPile.length) {
        if (!this.discard.length) break;
        this.drawPile = this.rng.shuffle(this.discard.splice(0));
        this.emit({ t: 'shuffle' });
        this.fire('shuffle', this.player);
      }
      const c = this.drawPile.pop()!;
      c.held = undefined;
      this.hand.push(c); got.push(c.uid);
      const v = this.view(c);
      this.fire('cardDrawn', this.player, { card: c, cardDef: v });
    }
    if (got.length) this.emit({ t: 'draw', cards: got });
  }
  /** a new card made during combat (not in any pile yet; not added to the deck) */
  makeCard(id: string, up = false): CardInst { return { uid: ++this.uidSeq, id, up, temp: true }; }
  addCards(id: string, pile: string, count: number, o: { up?: boolean; free?: boolean } = {}) {
    if (!this.content.cards.has(id)) return;
    for (let i = 0; i < count; i++) {
      const c = this.makeCard(id, !!o.up);
      if (o.free) c.costTurn = 0;
      if (pile === 'hand' && this.hand.length < this.content.rules.maxHand) this.hand.push(c);
      else if (pile === 'draw') this.drawPile.splice(this.rng.int(0, this.drawPile.length), 0, c);
      else if (pile === 'drawTop') this.drawPile.push(c);
      else this.discard.push(c);
    }
  }
  pileOf(name: string): CardInst[] {
    return name === 'hand' ? this.hand : name === 'draw' || name === 'drawTop' ? this.drawPile : name === 'discard' ? this.discard : name === 'exhaust' ? this.exhaustPile : [];
  }
  moveCards(cards: CardInst[], from: string, to: string) {
    const src = this.pileOf(from);
    for (const c of cards) {
      const i = src.indexOf(c); if (i < 0) continue;
      src.splice(i, 1);
      if (to === 'exhaust') this.exhaustCard(c);
      else if (to === 'hand' && this.hand.length >= this.content.rules.maxHand) this.discard.push(c);
      else if (to === 'draw') this.drawPile.splice(this.rng.int(0, this.drawPile.length), 0, c);
      else this.pileOf(to).push(c);
      if (to === 'discard' && from === 'hand') { this.tally.discardsThisCombat++; this.fire('cardDiscarded', this.player, { card: c, cardDef: this.view(c) }); }
    }
  }
  changeCost(c: CardInst, mode: string, value: number, duration: 'turn' | 'combat') {
    const base = this.view(c).cost; if (typeof base !== 'number') return;
    const now = this.costOf(c) as number;
    const next = mode === 'set' ? value : mode === 'random' ? this.rng.int(0, Math.max(0, value)) : now + value;
    if (duration === 'turn') c.costTurn = Math.max(0, next);
    else { c.costSet = Math.max(0, next); c.costMod = 0; c.costTurn = undefined; }
  }
  replay(card: CardInst, target?: Combatant) {
    const v = this.view(card);
    const t = target && target.alive ? target : v.target === 'enemy' ? this.enemies.find(e => e.alive) : undefined;
    this.runSync(this.runEffects(v.effects, { source: this.player, target: t, vars: { X: 0 }, card, cardDef: v }, v));
  }

  /** pick cards from a pile: asks the player when allowed, otherwise picks automatically */
  *pickCards(ctx: EffectCtx, o: { pile: string; select: string; count: number; filter: string; prompt: string; tag?: string; keyword?: string; pred?: (c: CardInst) => boolean; optional?: boolean }): Generator<ChoiceReq, CardInst[], CardInst[]> {
    let cands = o.pile === 'all' ? [...this.hand, ...this.drawPile, ...this.discard] : [...this.pileOf(o.pile)];
    if (ctx.card) cands = cands.filter(c => c !== ctx.card);
    if (o.tag) cands = cands.filter(c => this.view(c).tags?.includes(o.tag!));
    if (o.keyword) cands = cands.filter(c => this.view(c).keywords?.includes(o.keyword!));
    if (o.pred) cands = cands.filter(o.pred);
    if (o.filter === 'upgradable') cands = cands.filter(c => !c.up && !!this.content.cards.get(c.id)?.upgrade);
    else if (o.filter === 'costed') cands = cands.filter(c => typeof this.costOf(c) === 'number');
    else if (o.filter) cands = cands.filter(c => this.view(c).type === o.filter);
    const n = Math.max(0, o.count);
    if (o.select === 'all' || n >= cands.length && o.select !== 'choose') return cands;
    if (o.select === 'top') return cands.slice(-n).reverse();
    if (o.select === 'random' || !ctx.canAsk) return this.rng.shuffle(cands).slice(0, n);
    if (!cands.length) return [];
    // optional: the player may pick fewer, even none (for choices that only help)
    const picked = yield { prompt: o.prompt, cards: cands, min: o.optional ? 0 : Math.min(n, cands.length), max: Math.min(n, cands.length) };
    return picked;
  }

  /** run a list of effects; pauses (yields) only for player choices */
  *runEffects(list: Effect[], ctx: EffectCtx, card?: CardDef): Gen {
    if (++this.depth > MAX_DEPTH) { this.depth--; return; }
    try {
      for (const e of list) {
        if (this.over && !this.ending) return;
        const op = EFFECTS[e.op];
        if (!op) continue;
        let sel: TargetSel | null = e.to ?? (typeof op.defaultTo === 'function' ? op.defaultTo(e, this) : op.defaultTo);
        if (!e.to && sel === 'target' && card?.target === 'all_enemies') sel = 'allEnemies';
        const local: EffectCtx = { ...ctx, vars: this.exprVars(ctx) };
        const r = op.run(this, local, e, sel ? this.resolveTargets(sel, local) : []);
        if (r && typeof (r as Gen).next === 'function') yield* (r as Gen);
      }
    } finally { this.depth--; }
  }

  /* ===== internals ===== */

  /** run a generator to the end, answering any choice automatically */
  private runSync(g: Gen) {
    let r = g.next();
    while (!r.done) r = g.next(this.rng.shuffle([...r.value.cards]).slice(0, r.value.max));
  }
  /** drive a generator until it finishes or asks the player */
  private drive(g: Gen, answer?: CardInst[]) {
    const r = answer ? g.next(answer) : g.next();
    if (!r.done) {
      this.pending = { req: r.value, gen: g };
      this.emit({ t: 'choice', prompt: r.value.prompt });
    }
    this.checkpoint();
  }

  private *playGen(inst: CardInst, targetUid?: number): Gen {
    const v = this.view(inst);
    const cost = this.costOf(inst);
    const x = cost === 'X' ? this.energy : 0;
    this.energy -= cost === 'X' ? this.energy : (cost as number);
    this.hand.splice(this.hand.indexOf(inst), 1);
    this.emit({ t: 'card', card: inst });
    let target: Combatant | undefined;
    if (v.target === 'enemy') {
      target = this.enemies.find(e => e.uid === targetUid && e.alive) ?? this.enemies.find(e => e.alive);
      // randomTarget (e.g. a berserk status): the chosen enemy is ignored
      const alive = this.enemies.filter(e => e.alive);
      if (alive.length > 1 && this.applyMods(this.player, 'randomTarget', 0) > 0) target = this.rng.pick(alive);
    }
    this.countPlay(v);
    yield* this.runEffects(v.effects, { source: this.player, target, vars: { X: x }, card: inst, cardDef: v, canAsk: true }, v);
    yield* this.afterPlay(inst, v, target);
  }
  private countPlay(v: CardDef) {
    this.tally.cardsThisTurn++; this.tally.cardsThisCombat++;
    if (v.type === 'attack') this.tally.attacksThisTurn++;
    if (v.type === 'skill') this.tally.skillsThisTurn++;
    if (v.type === 'power') this.tally.powersThisTurn++;
  }
  /** after a card's effects: into the discard / exhaust pile, then the cardPlayed triggers */
  private *afterPlay(inst: CardInst, v: CardDef, target?: Combatant): Gen {
    inst.costTurn = undefined; inst.held = undefined;
    if (v.type !== 'power') {
      if (v.keywords?.includes('exhaust')) this.exhaustCard(inst); else this.discard.push(inst);
    }
    if (!this.over) this.fire('cardPlayed', this.player, { card: inst, cardDef: v, other: target });
  }

  /** play a card from the hand without paying its cost (the playCard effect). X-cost cards get X = 0.
      The target is `target` when it is alive, else a random living enemy */
  *playFree(inst: CardInst, target: Combatant | undefined, canAsk: boolean): Gen {
    const i = this.hand.indexOf(inst);
    if (i < 0 || this.over) return;
    const v = this.view(inst);
    this.hand.splice(i, 1);
    this.emit({ t: 'card', card: inst });
    let t: Combatant | undefined;
    if (v.target === 'enemy') {
      const alive = this.enemies.filter(e => e.alive);
      t = target && target.alive && target.side === 'enemy' ? target : alive.length ? this.rng.pick(alive) : undefined;
    }
    this.countPlay(v);
    yield* this.runEffects(v.effects, { source: this.player, target: t, vars: { X: 0 }, card: inst, cardDef: v, canAsk }, v);
    yield* this.afterPlay(inst, v, t);
  }

  private exhaustCard(c: CardInst) {
    this.exhaustPile.push(c);
    this.emit({ t: 'exhaust', cards: [c.uid] });
    this.fire('cardExhausted', this.player, { card: c, cardDef: this.view(c) });
  }

  private startPlayerTurn() {
    this.turn++;
    this.phase = 'player';
    this.tally.cardsThisTurn = this.tally.attacksThisTurn = this.tally.skillsThisTurn = this.tally.powersThisTurn = 0;
    // block from battle-start effects survives into the first turn
    if (this.turn > 1 && !this.flags(this.player).has('retainBlock')) this.player.block = 0;
    this.player.hpLostThisTurn = 0;
    for (const e of this.enemies) e.hpLostThisTurn = 0;
    this.energy = Math.max(0, this.applyMods(this.player, 'energyPerTurn', this.maxEnergy));
    this.emit({ t: 'turn', side: 'player', turn: this.turn });
    // the player's own turn-start triggers may ask (scry from a relic): the draw waits for the answer
    if (this.askTurnStart) this.drive(this.turnStartGen());
    else this.runSync(this.turnStartGen());
    this.checkpoint();
  }
  private *turnStartGen(): Gen {
    // first turn: innate cards are drawn before the triggers, so a turn-start scry etc. cannot touch them
    const early = this.turn === 1 ? this.drawInnate() : 0;
    yield* this.fireGen('turnStart', this.player, {}, this.askTurnStart);
    this.decay(this.player, 'turnStart');
    if (this.over) return;
    this.draw(Math.max(0, this.applyMods(this.player, 'drawPerTurn', this.drawPerTurn) - early));
    // after every turn-start effect and the draw: checks that should see this turn's gains
    if (!this.over) yield* this.fireGen('turnDrawn', this.player, {}, this.askTurnStart);
  }
  /** draw the innate cards (up to this turn's draw count); returns how many were drawn */
  private drawInnate(): number {
    const innate = this.drawPile.filter(c => this.view(c).keywords?.includes('innate'));
    if (!innate.length) return 0;
    this.drawPile = [...this.drawPile.filter(c => !innate.includes(c)), ...innate];
    const before = this.hand.length;
    this.draw(Math.max(0, Math.min(innate.length, this.applyMods(this.player, 'drawPerTurn', this.drawPerTurn))));
    return this.hand.length - before;
  }

  flags(c: Combatant): Set<string> {
    const s = new Set<string>();
    for (const id of Object.keys(c.statuses)) this.content.statuses.get(id)?.flags?.forEach(f => s.add(f));
    return s;
  }

  /** apply every modifier for `stat` on c (statuses, and relics for the player): adds, then muls, then caps */
  private applyMods(c: Combatant, stat: StatName, base: number, other?: Combatant): number {
    let add = 0, mul = 1, cap = Infinity;
    // the expression variables are built only when a modifier for this stat exists (most calls have none)
    let common: Record<string, number> | undefined;
    const vars = () => common ??= this.exprVars({ source: c, target: other, vars: {} });
    const apply = (m: { stat: StatName; op: string; value: unknown; when?: string }, stacks?: number) => {
      if (m.stat !== stat) return;
      const vs = stacks === undefined ? vars() : { ...vars(), stacks };
      if (m.when && !evalCond(m.when, vs)) return;
      const v = evalNum(m.value as never, vs);
      if (m.op === 'add') add += v; else if (m.op === 'mul') mul *= v; else if (m.op === 'cap') cap = Math.min(cap, v);
    };
    for (const [id, stacks] of Object.entries(c.statuses)) this.content.statuses.get(id)?.modifiers?.forEach(m => apply(m, stacks));
    if (c.side === 'player') {
      for (const r of this.relics) this.content.relics.get(r)?.modifiers?.forEach(m => apply(m));
      for (const m of this.handModifiers()) apply(m);
    }
    return Math.min(cap, Math.floor((base + add) * mul));
  }
  /** modifiers of the cards in hand (empty at once when no card has any) */
  private handModifiers(): Modifier[] {
    if (!this.handMods) return [];
    const out: Modifier[] = [];
    for (const c of this.hand) { const m = this.view(c).handModifiers; if (m) out.push(...m); }
    return out;
  }
  private calcAttack(src: Combatant, t: Combatant | undefined, base: number, strengthMul = 1): number {
    // ascension: enemy attacks hit harder (before strength)
    if (src.side === 'enemy' && this.enemyDamageMul !== 1) base = Math.round(base * this.enemyDamageMul);
    // strength-like additive modifiers can be scaled per card (Heavy Blade)
    let add = 0, mul = 1, cap = Infinity;
    let common: Record<string, number> | undefined;
    const vars = () => common ??= this.exprVars({ source: src, target: t, vars: {} });
    for (const [id, stacks] of Object.entries(src.statuses)) {
      for (const m of this.content.statuses.get(id)?.modifiers ?? []) {
        if (m.stat !== 'attackDealt') continue;
        const vs = { ...vars(), stacks };
        if (m.when && !evalCond(m.when, vs)) continue;
        const v = evalNum(m.value, vs);
        if (m.op === 'add') add += v * (id === 'strength' ? strengthMul : 1); else if (m.op === 'mul') mul *= v; else cap = Math.min(cap, v);
      }
    }
    const other = (m: Modifier) => {
      if (m.stat !== 'attackDealt' || (m.when && !evalCond(m.when, vars()))) return;
      const v = evalNum(m.value, vars());
      if (m.op === 'add') add += v; else if (m.op === 'mul') mul *= v; else cap = Math.min(cap, v);
    };
    if (src.side === 'player') {
      for (const r of this.relics) for (const m of this.content.relics.get(r)?.modifiers ?? []) other(m);
      if (this.handMods) for (const m of this.handModifiers()) other(m);
    }
    let v = Math.min(cap, (base + add) * mul);
    if (t) v = this.applyMods(t, 'attackTaken', v, src);
    return Math.max(0, Math.floor(v));
  }
  private calcBlock(t: Combatant, base: number): number { return Math.max(0, this.applyMods(t, 'blockGained', base)); }
  /** HP loss after block: caps (Intangible), prevention (Buffer); returns what was actually lost */
  private hpLoss(t: Combatant, n: number): number {
    if (n <= 0) return 0;
    let lost = Math.max(0, this.applyMods(t, 'hpLoss', n));
    if (lost > 0) {
      const guard = Object.keys(t.statuses).find(s => this.content.statuses.get(s)?.flags?.includes('preventHpLoss'));
      if (guard) { this.emit({ t: 'negated', target: t.uid, status: 'hpLoss', by: guard }); this.addStatus(t, guard, -1); lost = 0; }
    }
    if (lost >= t.hp && t.hp > 0) {
      const endure = Object.keys(t.statuses).find(s => this.content.statuses.get(s)?.flags?.includes('endure'));
      if (endure) { this.emit({ t: 'negated', target: t.uid, status: 'death', by: endure }); this.addStatus(t, endure, -1); lost = t.hp - 1; }
    }
    t.hp = Math.max(0, t.hp - lost);
    t.hpLostThisTurn = (t.hpLostThisTurn ?? 0) + lost;
    return lost;
  }

  /** run triggers of every status / relic that listens to `ev` happening to `subject` */
  private fire(ev: EventName, subject: Combatant, x: FireExtra = {}) { this.runSync(this.fireGen(ev, subject, x, false)); }

  /** fire() that can pause: with `ask`, the player's own triggers may let the player pick (scry at turn start etc.) */
  private *fireGen(ev: EventName, subject: Combatant, x: FireExtra, ask: boolean): Gen {
    if (this.over && ev !== 'battleEnd' && ev !== 'death') return;
    if (this.depth > MAX_DEPTH || !this.listened.has(ev)) return;
    const relation = (owner: Combatant) => owner === subject ? 'self' : owner.side === subject.side ? 'ally' : 'opponent';
    const owners = [subject, ...[this.player, ...this.enemies].filter(c => c !== subject && c.alive)];
    for (const owner of owners) {
      if (!owner.alive && !(ev === 'death' && owner === subject)) continue;
      const rel = relation(owner);
      const ok = (tr: Trigger) => tr.on === ev && (tr.by ?? 'self') === rel || (tr.on === ev && tr.by === 'any');
      const self = this;
      const run = function* (key: string, tr: Trigger, vars: Record<string, number>, statusId?: string, orb?: OrbInst): Gen {
        if (!ok(tr)) return;
        const type = x.cardDef?.type;
        if (tr.if?.cardType && tr.if.cardType !== type) return;
        if (tr.if?.cardTypeNot && tr.if.cardTypeNot === type) return;
        if (tr.if?.turn && tr.if.turn !== self.turn) return;
        if (tr.if?.orb && tr.if.orb !== x.orb?.id) return;
        if (tr.if?.status && tr.if.status !== x.status) return;
        const target = rel === 'self' ? x.other ?? (owner.side === 'player' ? undefined : self.player) : subject;
        const ctx: EffectCtx = { source: owner, target, vars: { ...vars, amount: x.amount ?? 0, blocked: x.blocked ?? 0 }, card: x.card, cardDef: x.cardDef, statusId, orb: orb ?? x.orb };
        if (tr.when && !evalCond(tr.when, self.exprVars(ctx))) return;
        if (tr.if?.every) {
          const n = (self.counters.get(key) || 0) + 1;
          self.counters.set(key, n % tr.if.every);
          if (n % tr.if.every !== 0) return;
        }
        if (ask && owner === self.player && rel === 'self') yield* self.runEffects(tr.effects, { ...ctx, canAsk: true }, x.cardDef);
        else self.runSync(self.runEffects(tr.effects, ctx, x.cardDef));
      };
      for (const [id, stacks] of Object.entries({ ...owner.statuses })) {
        if (!(id in owner.statuses) && ev !== 'death') continue;
        const trs = this.content.statuses.get(id)?.triggers ?? [];
        for (let i = 0; i < trs.length; i++) yield* run(`${owner.uid}:${id}:${i}`, trs[i], { stacks }, id);
      }
      if (owner.side === 'player') {
        for (const r of this.relics) {
          const trs = this.content.relics.get(r)?.triggers ?? [];
          for (let i = 0; i < trs.length; i++) {
            const before = this.events.length;
            // the relic flashes before it asks, so the player sees where the question comes from
            if (ask && trs[i].on === ev) this.emit({ t: 'relic', relic: r });
            yield* run(`relic:${r}:${i}`, trs[i], {});
            if (!ask && this.events.length > before) this.emit({ t: 'relic', relic: r });
          }
        }
        // orbs: the passive on its event (default turnEnd), then any extra triggers; an orb evoked meanwhile stops
        for (const o of [...this.orbs]) {
          const d = this.content.orbs.get(o.id);
          if (!d || !this.orbs.includes(o)) continue;
          if (rel === 'self' && ev === (d.passiveOn ?? 'turnEnd')) this.runSync(this.orbPassive(o, { target: x.other }));
          const trs = d.triggers ?? [];
          for (let i = 0; i < trs.length; i++) if (this.orbs.includes(o)) yield* run(`orb:${o.uid}:${i}`, trs[i], {}, undefined, o);
        }
      }
    }
  }

  private decay(c: Combatant, when: 'turnStart' | 'turnEnd') {
    if (!c.alive) return;
    for (const id of Object.keys(c.statuses)) {
      const d = this.content.statuses.get(id);
      if (d?.decay === when) this.addStatus(c, id, c.statuses[id] > 0 ? -1 : 1);
      else if (d?.decay === (when === 'turnStart' ? 'clearTurnStart' : 'clearTurnEnd')) this.removeStatus(c, id);
    }
  }

  private chooseIntent(e: Combatant) {
    const d = this.content.enemies.get(e.def)!;
    const h = e.history!;
    const ai = d.ai;
    if (ai.type === 'sequence') {
      const n = ai.order.length, lf = Math.min(ai.loopFrom ?? 0, n - 1);
      const i = h.length < n ? h.length : lf + ((h.length - lf) % (n - lf));
      e.intent = ai.order[i];
      return;
    }
    if (!h.length && ai.first) { e.intent = ai.first; return; }
    const last = h[h.length - 1];
    let run = 0; for (let i = h.length - 1; i >= 0 && h[i] === last; i--) run++;
    const vars = this.exprVars({ source: e, target: this.player, vars: {} });
    const options = ai.table.filter(t => !(t.move === last && t.maxRepeat !== undefined && run >= t.maxRepeat) && evalCond(t.when, vars));
    e.intent = (this.ai.weighted(options.length ? options : ai.table, t => t.weight) ?? ai.table[0]).move;
  }

  private checkDeath(t: Combatant) {
    if (t.hp > 0 || !t.alive) return;
    t.alive = false; t.block = 0;
    this.emit({ t: 'death', target: t.uid });
    if (t.side === 'player') { this.phase = 'lost'; this.over = true; this.emit({ t: 'end', result: 'lost' }); return; }
    this.fire('death', t);
    // minions (summoned crew and the like) leave once nobody else is left to lead them
    if (!this.flags(t).has('minion') && this.enemies.every(e => !e.alive || this.flags(e).has('minion'))) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        e.alive = false; e.hp = 0; e.block = 0;
        this.emit({ t: 'death', target: e.uid });
      }
    }
    if (this.enemies.every(e => !e.alive) && !this.over) {
      this.over = true;
      this.phase = 'won';
      this.pending = null;
      this.ending = true;
      this.fire('battleEnd', this.player);
      this.ending = false;
      this.emit({ t: 'end', result: 'won' });
    }
  }

  /** an independent copy for lookahead (simulator). Only while no choice is pending: a half-run generator cannot be copied.
      The copy is headless with no event log; content is shared, everything else is deep-copied (plugin fields included). */
  clone(): Combat {
    if (this.pending) throw new Error('選択待ちの戦闘は複製できません');
    const skip = new Set(['content', 'listened', 'rng', 'ai', 'pending', 'frames', 'events', 'eventLog']);
    const copy = Object.create(Combat.prototype) as Combat;
    // one memo for all fields, so objects shared between fields stay shared in the copy
    const memo = new Map<object, unknown>();
    for (const k of Object.keys(this)) if (!skip.has(k)) (copy as unknown as Record<string, unknown>)[k] = deepCopy((this as unknown as Record<string, unknown>)[k], memo);
    copy.content = this.content;
    copy.listened = this.listened;
    copy.rng = new Rng(this.rng.state);
    copy.ai = new Rng(this.ai.state);
    Object.assign(copy, { pending: null, frames: [], events: [], eventLog: null, headless: true, askTurnStart: false });
    return copy;
  }

  private checkpoint() {
    if (this.headless) {
      if (this.eventLog) for (const ev of this.events) this.eventLog.push(ev);
      this.events = [];
      return;
    }
    if (!this.events.length && this.frames.length) return;
    this.frames.push({ events: this.events, view: this.snapshot() });
    this.events = [];
  }
  private flush(): Frame[] {
    if (this.events.length) this.checkpoint();
    const f = this.frames; this.frames = []; return f;
  }
}
