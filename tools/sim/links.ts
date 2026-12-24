/* "Links" between cards, read from their effects (docs/sim-design.md, card-combination study).
   A card PRODUCES tokens and is INTERESTED in tokens; two cards are linked when one produces what the other wants.
   Tokens:
     S:<status>  a status on the player          (war cry → S:strength)
     E:<status>  a status on an enemy             (poison_blade → E:poison)
     C:<card>    a card put into a pile           (blade_dance → C:knife)
     V:<var>     a card variable                  (a card with vars.growth → V:growth)
     O:<orb>     an orb channeled
     A:<event>   an action other cards react to: draw / discard / exhaust (nimble gives block on every discard)
   Interest comes from expressions (self.X / target.X), from multi-hit or 0-cost attacks (they want strength),
   and from statuses: a card that applies blade_mark inherits blade_mark's interest in V:growth (when its trigger tests card.growth).
   It is a heuristic for choosing which pairs to simulate — the simulation decides whether a link matters. */
import type { Content } from '../../src/engine/content.ts';
import type { CardDef, Effect } from '../../src/engine/types.ts';

export interface CardLinks { produces: Set<string>; wants: Set<string> }
export interface Link { a: string; b: string; via: string[] }

/** every effect object inside a value (effects nest: repeat, if/else lists …) */
function effectsIn(x: unknown, out: Effect[] = []): Effect[] {
  if (Array.isArray(x)) for (const v of x) effectsIn(v, out);
  else if (x && typeof x === 'object') {
    if (typeof (x as Effect).op === 'string') out.push(x as Effect);
    for (const v of Object.values(x)) if (v && typeof v === 'object') effectsIn(v, out);
  }
  return out;
}

/** status trigger events that other cards cause */
const EVENT_ACTION: Record<string, string> = { cardDrawn: 'draw', cardDiscarded: 'discard', cardExhausted: 'exhaust' };

function statusWants(c: Content, id: string): string[] {
  const d = c.statuses.get(id);
  if (!d) return [];
  const text = JSON.stringify([d.triggers ?? [], d.modifiers ?? []]);
  const vars = [...text.matchAll(/card\.(\w+)/g)].map(m => m[1]).filter(v => !['upgraded', 'cost'].includes(v)).map(v => 'V:' + v);
  const acts = (d.triggers ?? []).map(t => EVENT_ACTION[t.on]).filter(Boolean).map(a => 'A:' + a);
  return [...vars, ...acts];
}

export function cardLinks(c: Content, d: CardDef, depth = 0): CardLinks {
  const produces = new Set<string>(), wants = new Set<string>();
  const parts = [d.effects, d.upgrade?.effects ?? [], d.handTriggers ?? []];
  for (const v of Object.keys(d.vars ?? {})) produces.add('V:' + v);
  for (const e of effectsIn(parts)) {
    if (e.op === 'applyStatus') {
      const st = c.statuses.get(String(e.status));
      const negative = (typeof e.stacks === 'number' && e.stacks < 0) || (typeof e.stacks === 'string' && e.stacks.trim().startsWith('-'));
      const self = e.to === 'self' || (e.to === undefined && st?.kind === 'buff' && !negative);
      // taking stacks away from yourself spends them (footprint spends dexterity): that is a want, not an output
      if (self && negative) { wants.add('S:' + e.status); continue; }
      produces.add((self ? 'S:' : 'E:') + e.status);
      if (self) for (const w of statusWants(c, String(e.status))) wants.add(w);
    }
    if (e.op === 'addCard' && typeof e.card === 'string') {
      produces.add('C:' + e.card);
      const made = c.cards.get(e.card);
      // the cards it makes count as its own output (and what they want, it wants)
      if (made && depth < 2) { const l = cardLinks(c, made, depth + 1); l.produces.forEach(t => produces.add(t)); l.wants.forEach(t => wants.add(t)); }
    }
    if (e.op === 'channel' && e.orb) produces.add('O:' + e.orb);
    if (e.op === 'draw') produces.add('A:draw');
    if (e.op === 'moveCards' && (e.from ?? 'hand') === 'hand' && e.dest === 'discard') produces.add('A:discard');
    if ((e.op === 'moveCards' && e.dest === 'exhaust') || e.op === 'exhaust') produces.add('A:exhaust');
    if (e.op === 'damage') {
      const times = e.times;
      if ((typeof times === 'number' && times > 1) || typeof times === 'string') wants.add('S:strength');
    }
  }
  if (d.type === 'attack' && d.cost === 0) wants.add('S:strength');
  const text = JSON.stringify([parts, d.playIf ?? '']);
  for (const m of text.matchAll(/self\.(\w+)/g)) if (c.statuses.has(m[1])) wants.add('S:' + m[1]);
  for (const m of text.matchAll(/target\.(\w+)/g)) if (c.statuses.has(m[1])) wants.add('E:' + m[1]);
  // a card does not "want" what it makes itself (that is not a combination)
  for (const t of produces) wants.delete(t);
  return { produces, wants };
}

/** links among the given cards: a's output feeds b's interest, or the other way round */
export function findLinks(c: Content, ids: string[]): Link[] {
  const L = new Map(ids.map(id => [id, cardLinks(c, c.cards.get(id)!)]));
  const out: Link[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = L.get(ids[i])!, b = L.get(ids[j])!;
    const via = [...new Set([...[...a.produces].filter(t => b.wants.has(t)), ...[...b.produces].filter(t => a.wants.has(t))])];
    if (via.length) out.push({ a: ids[i], b: ids[j], via });
  }
  return out;
}
