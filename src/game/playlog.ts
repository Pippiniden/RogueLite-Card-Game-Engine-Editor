import type { Content } from '../engine/content.ts';
import type { CardInst, CombatEvent, RunState } from '../engine/types.ts';
import { Combat, type CombatSetup, type Frame } from '../engine/combat.ts';
import { combatSetup, currentNode, reachable } from '../engine/run.ts';
import { eventOptions, fillText, removalPrice, shopPrice } from '../engine/run-effects.ts';

/* ===== Play log: everything the player did in one run, battles included.
   A battle is stored as its starting conditions (seeds included) plus each input, so replayBattle() can play it
   again exactly; the state at every turn start is written too, so the log can be read without replaying.
   Outside battles, step() is called on every save and writes what changed and what was offered.
   No DOM and no storage here (playlog-export.ts and App do that), so tools can use it in Node. ===== */

/** one input in battle; cards are named by uid (and id, for reading) */
export type BattleInput =
  | { k: 'play'; uid: number; card: string; target?: number }
  | { k: 'choose'; prompt: string; from: string[]; uids: number[]; picked: string[] }
  | { k: 'potion'; slot: number; potion: string; target?: number }
  | { k: 'dropPotion'; slot: number; potion: string }
  | { k: 'relic'; relic: string; option?: number }
  | { k: 'endTurn' };
export interface UnitState { hp: number; block?: number; st?: Record<string, number> }
export interface EnemyState extends UnitState { uid: number; id: string; max: number; intent?: string; dmg?: number; times?: number }
/** the state when the player may act (written at each turn start) */
export interface TurnState {
  k: 'turn'; turn: number; energy: number; hand: { uid: number; card: string; cost: number | 'X' | null }[];
  draw: number; discard: number; exhaust: number; orbs?: string[]; me: UnitState; enemies: EnemyState[];
}
/** an input and what it led to */
export type BattleAction = BattleInput & { energy: number; me: UnitState; enemies: Pick<EnemyState, 'uid' | 'hp' | 'block' | 'st'>[]; moves?: string[] };
export interface BattleEntry {
  t: 'battle'; act: number; floor: number; encounter: string; setup: CombatSetup;
  log: (TurnState | BattleAction)[];
  /** missing = left in the middle (the fight starts over when the run is continued) */
  result?: 'won' | 'lost'; turns?: number; hpAfter?: number;
}
/** a change outside battle */
export interface StepEntry {
  t: 'step'; act: number; floor: number; phase: RunState['phase']; node?: string; hp: number; maxHp: number; gold: number;
  /** what was picked by name (an event option, a campfire action) */
  did?: string;
  hpChange?: number; goldChange?: number;
  cards?: { got?: string[]; lost?: string[]; changed?: string[] };
  relics?: { got?: string[]; lost?: string[] };
  potions?: (string | null)[];
  /** what the player could pick from at this point */
  offer?: Record<string, unknown>;
}
export type LogEntry = StepEntry | BattleEntry | { t: 'resume'; partial?: boolean };
export interface PlayLog {
  v: 1; game: string; packs: { id: string; version: string }[]; started: string;
  seed: number; char: string; asc: number; origin?: string;
  start: { hp: number; maxHp: number; gold: number; deck: string[]; relics: string[] };
  entries: LogEntry[];
}

const cardName = (x: CardInst) => x.id + (x.up ? '+' : '') + (x.ench ? `*${x.ench}` : '');
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const unit = (u: { hp: number; block: number; statuses: Record<string, number> }): UnitState => {
  const st = Object.fromEntries(Object.entries(u.statuses).filter(([, n]) => n));
  return { hp: u.hp, ...(u.block ? { block: u.block } : {}), ...(Object.keys(st).length ? { st } : {}) };
};
/** items of `a` that are not in `b`, counting duplicates */
const minus = (a: string[], b: string[]) => { const rest = [...b]; return a.filter(x => { const i = rest.indexOf(x); if (i < 0) return true; rest.splice(i, 1); return false; }); };

interface Seen { hp: number; gold: number; maxHp: number; deck: CardInst[]; relics: string[]; potions: string; place: string; offer: string }

export class PlayLogger {
  log: PlayLog | null = null;
  private content: Content;
  private seen: Seen | null = null;
  private did: string | undefined;
  private battle: BattleEntry | null = null;
  private turn = 0;

  constructor(content: Content) { this.content = content; }

  /** a new run: forget the last one */
  begin(run: RunState) {
    this.log = {
      v: 1, game: this.content.gameId, packs: this.content.packs.map(p => ({ id: p.id, version: p.version })), started: new Date().toISOString(),
      seed: run.seed, char: run.char, asc: run.asc ?? 0, origin: run.origin,
      start: { hp: run.hp, maxHp: run.maxHp, gold: run.gold, deck: run.deck.map(cardName), relics: [...run.relics] }, entries: [],
    };
    this.battle = null; this.did = undefined;
    this.seen = this.look(run, '', '');
  }
  /** a saved run is continued; `saved` is its stored log (null = the run began before logs existed) */
  resume(run: RunState, saved: PlayLog | null) {
    const fits = (l: PlayLog | null) => !!l && l.v === 1 && l.seed === run.seed && l.char === run.char && l.asc === (run.asc ?? 0) && Array.isArray(l.entries);
    const old = fits(this.log) ? this.log : fits(saved) ? saved : null;
    if (!old) this.begin(run); else this.log = old;
    this.log!.entries.push(old ? { t: 'resume' } : { t: 'resume', partial: true });
    this.battle = null; this.did = undefined;
    this.seen = this.look(run, '', '');
  }

  /* ----- outside battle ----- */
  /** name what the player just picked; it goes on the next step */
  note(did: string) { this.did = did; }
  private look(run: RunState, place: string, offer: string): Seen {
    return { hp: run.hp, maxHp: run.maxHp, gold: run.gold, deck: copy(run.deck), relics: [...run.relics], potions: JSON.stringify(run.potions ?? []), place, offer };
  }
  private offer(run: RunState): Record<string, unknown> | undefined {
    const c = this.content, ch = run.choice, p = run.pending;
    if (ch) return { choice: ch.op, count: ch.count, prompt: ch.prompt, ...(ch.cards ? { cards: ch.cards.map(cardName) } : {}) };
    switch (run.phase) {
      case 'map': return { next: reachable(run).map(n => ({ col: n.col, type: n.type, ...(n.key ? { key: n.key } : {}) })) };
      case 'reward': case 'treasure': return p && {
        gold: p.gold || undefined, cards: p.cards.length ? p.cards.map(cardName) : undefined, relic: p.relic, relicChoices: p.relicChoices,
        altRelic: p.altRelic, keyRelic: p.keyRelic, potion: p.potion,
      };
      case 'shop': return run.shop && {
        cards: run.shop.cards.map(x => [cardName(x.card), shopPrice(c, run, x.price)]), relics: run.shop.relics.map(x => [x.id, shopPrice(c, run, x.price)]),
        potions: run.shop.potions?.map(x => [x.id, shopPrice(c, run, x.price)]), removal: run.shop.removal.used ? undefined : removalPrice(c, run),
      };
      case 'event': return run.event && {
        event: run.event.id, page: run.event.page,
        options: eventOptions(c, run).map(o => fillText(c, run, o.option.label) + (o.enabled ? '' : '（選べない）')),
      };
    }
    return undefined;
  }
  /** called on every save: write the difference from the last one */
  step(run: RunState) {
    if (!this.log || !this.seen) return;
    const was = this.seen, node = currentNode(run);
    const place = `${run.act ?? 0}/${run.at?.floor}/${run.at?.col}/${run.phase}`;
    const offer = this.offer(run), offerSig = place + JSON.stringify(offer ?? '');
    const e: StepEntry = { t: 'step', act: (run.act ?? 0) + 1, floor: (run.at?.floor ?? -1) + 1, phase: run.phase, node: node?.type, hp: run.hp, maxHp: run.maxHp, gold: run.gold };
    let news = place !== was.place;
    if (this.did !== undefined) { e.did = this.did; this.did = undefined; news = true; }
    if (run.hp !== was.hp) { e.hpChange = run.hp - was.hp; news = true; }
    if (run.maxHp !== was.maxHp) news = true;
    if (run.gold !== was.gold) { e.goldChange = run.gold - was.gold; news = true; }
    const before = new Map(was.deck.map(x => [x.uid, x])), now = new Set(run.deck.map(x => x.uid));
    const got = run.deck.filter(x => !before.has(x.uid)).map(cardName), lost = was.deck.filter(x => !now.has(x.uid)).map(cardName);
    const changed = run.deck.flatMap(x => { const o = before.get(x.uid); return o && cardName(o) !== cardName(x) ? [`${cardName(o)}→${cardName(x)}`] : []; });
    if (got.length || lost.length || changed.length) { e.cards = { got: got.length ? got : undefined, lost: lost.length ? lost : undefined, changed: changed.length ? changed : undefined }; news = true; }
    const rGot = minus(run.relics, was.relics), rLost = minus(was.relics, run.relics);
    if (rGot.length || rLost.length) { e.relics = { got: rGot.length ? rGot : undefined, lost: rLost.length ? rLost : undefined }; news = true; }
    if (JSON.stringify(run.potions ?? []) !== was.potions) { e.potions = [...run.potions ?? []]; news = true; }
    if (offer && offerSig !== was.offer) { e.offer = offer; news = true; }
    if (!news) return;
    this.log.entries.push(copy(e)); // copy: drops the undefined fields too
    this.seen = this.look(run, place, offerSig);
  }

  /* ----- battle ----- */
  /** before Combat.start() */
  battleStart(run: RunState) {
    if (!this.log) return;
    this.turn = 0;
    this.battle = { t: 'battle', act: (run.act ?? 0) + 1, floor: (run.at?.floor ?? -1) + 1, encounter: run.encounter ?? '', setup: copy(combatSetup(this.content, run)), log: [] };
    this.log.entries.push(this.battle);
  }
  /** after start() and after every input, with the frames it returned */
  battleDid(cb: Combat, input: BattleInput | null, frames: Frame[] = []) {
    const b = this.battle; if (!b) return;
    if (input) {
      const moves = frames.flatMap(f => f.events).filter((ev): ev is CombatEvent & { t: 'move' } => ev.t === 'move' && ev.actor !== 1).map(ev => {
        const id = cb.enemies.find(e => e.uid === ev.actor)?.def ?? '';
        return `${ev.actor}:${this.content.enemies.get(id)?.moves[ev.move]?.name ?? ev.move}`;
      });
      b.log.push({
        ...input, energy: cb.energy, me: unit(cb.player), enemies: cb.enemies.map(e => ({ uid: e.uid, ...unit(e) })),
        ...(moves.length ? { moves } : {}),
      });
    }
    // a turn that opens with a choice is written once the choice is made and the hand is complete
    if (cb.turn !== this.turn && !cb.choice && !cb.over) {
      this.turn = cb.turn;
      b.log.push({
        k: 'turn', turn: cb.turn, energy: cb.energy, hand: cb.hand.map(x => ({ uid: x.uid, card: cardName(x), cost: cb.costOf(x) })),
        draw: cb.drawPile.length, discard: cb.discard.length, exhaust: cb.exhaustPile.length,
        ...(cb.orbs.length ? { orbs: cb.orbs.map(o => o.id) } : {}), me: unit(cb.player),
        enemies: cb.enemies.filter(e => e.alive).map(e => {
          const i = cb.intentInfo(e);
          return { uid: e.uid, id: e.def, max: e.maxHp, ...unit(e), intent: i?.name, dmg: i?.damage, times: i?.times };
        }),
      });
    }
    if (cb.over) { b.result = cb.phase === 'won' ? 'won' : 'lost'; b.turns = cb.turn; b.hpAfter = cb.player.hp; this.battle = null; }
  }

  /** the log to hand out: how the run ended and the names of every id in it */
  export(run: RunState | null) {
    const log = this.log; if (!log) return null;
    const c = this.content, body = JSON.stringify(log.entries) + JSON.stringify(log.start);
    const ids = new Set(body.match(/[A-Za-z_][\w-]*/g) ?? []);
    const names = (m: Map<string, { name: string }>) => Object.fromEntries([...m].filter(([id]) => ids.has(id)).map(([id, d]) => [id, d.name]));
    return {
      ...log,
      end: run && {
        phase: run.phase, act: (run.act ?? 0) + 1, floor: run.stats.floors, hp: run.hp, maxHp: run.maxHp, gold: run.gold, stats: run.stats,
        deck: run.deck.map(cardName), relics: run.relics, potions: run.potions, killedBy: run.phase === 'lost' ? run.encounter : undefined,
      },
      names: { cards: names(c.cards), relics: names(c.relics), potions: names(c.potions), statuses: names(c.statuses), enemies: names(c.enemies) },
    };
  }
}

export const cardLabel = cardName;

export interface BattleTotals {
  fights: number; turns: number; cards: number; potions: number;
  /** HP the enemies lost, and the player lost, over all fights */
  dealt: number; taken: number;
  /** fights won without losing HP */
  unhurt: number;
  /** most block held at once */
  block: number;
  /** gold gained (what was spent is not taken off) */
  gold: number;
  top?: { id: string; n: number };
  /** the card played that took the most HP off the enemies at once */
  hit?: { id: string; n: number };
}
/** totals of the finished battles, for the result screen. null = the log does not cover the whole run */
export function battleTotals(log: PlayLog | null): BattleTotals | null {
  if (!log || log.entries.some(e => e.t === 'resume' && e.partial)) return null;
  const used = new Map<string, number>();
  const sum: BattleTotals = { fights: 0, turns: 0, cards: 0, potions: 0, dealt: 0, taken: 0, unhurt: 0, block: 0, gold: 0 };
  for (const e of log.entries) {
    if (e.t === 'step') sum.gold += Math.max(0, e.goldChange ?? 0);
    if (e.t !== 'battle' || !e.result) continue; // left in the middle: the same fight follows again
    sum.fights++; sum.turns += e.turns ?? 0;
    const foes = new Map<number, number>();
    let me = e.setup.hp, taken = 0;
    for (const x of e.log) {
      let dealt = 0;
      for (const f of x.enemies) { dealt += Math.max(0, (foes.get(f.uid) ?? f.hp) - f.hp); foes.set(f.uid, f.hp); }
      taken += Math.max(0, me - x.me.hp); me = x.me.hp;
      sum.dealt += dealt; sum.block = Math.max(sum.block, x.me.block ?? 0);
      if (x.k === 'potion') sum.potions++;
      if (x.k !== 'play') continue;
      const id = x.card.replace(/[+*].*$/, '');
      sum.cards++; used.set(id, (used.get(id) ?? 0) + 1);
      if (dealt > (sum.hit?.n ?? 0)) sum.hit = { id, n: dealt };
    }
    sum.taken += taken;
    if (!taken && e.result === 'won') sum.unhurt++;
  }
  const top = [...used].sort((a, b) => b[1] - a[1])[0];
  if (top) sum.top = { id: top[0], n: top[1] };
  return sum;
}

/** play a logged battle again; `each` sees the fight before every input. Throws when an input no longer fits (the pack changed since) */
export function replayBattle(c: Content, b: BattleEntry, each?: (cb: Combat, input: BattleAction) => void): Combat {
  const cb = new Combat(c, copy(b.setup));
  cb.start();
  for (const x of b.log) {
    if (x.k === 'turn') continue;
    each?.(cb, x);
    const bad = (why: string) => new Error(`記録どおりに進められません（ターン${cb.turn}: ${why}）`);
    if (x.k === 'play') { const i = cb.hand.findIndex(h => h.uid === x.uid); if (i < 0 || !cb.canPlay(cb.hand[i])) throw bad(x.card); cb.play(i, x.target); }
    else if (x.k === 'choose') { if (!cb.choice) throw bad(x.prompt); cb.choose(x.uids); }
    else if (x.k === 'potion') { if (cb.potions[x.slot] !== x.potion) throw bad(x.potion); cb.usePotion(x.slot, x.target); }
    else if (x.k === 'dropPotion') cb.discardPotion(x.slot);
    else if (x.k === 'relic') { if (!cb.canUseRelic(x.relic)) throw bad(x.relic); cb.useRelic(x.relic, x.option); }
    else cb.endTurn();
    if (cb.player.hp !== x.me.hp) throw bad(`HPが${x.me.hp}のはずが${cb.player.hp}`);
  }
  return cb;
}
