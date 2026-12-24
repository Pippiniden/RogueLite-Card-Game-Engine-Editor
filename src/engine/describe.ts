import type { Content } from './content.ts';
import type { CardDef, CardInst, Combatant, Effect, EnemyDef } from './types.ts';
import type { Combat } from './combat.ts';
import { evalNum } from './expr.ts';
import { EFFECTS } from './effects.ts';

/* ===== Card text is generated from the effects, so changing a number in data updates the text.
   Templates live in text.<lang>.json → "effects" (a plugin op may bring its own default). ===== */

export type Part = { t: string; k?: 'num' | 'up' | 'down' | 'kw' };

const hasX = (v: unknown) => typeof v === 'string' && /\bX\b/.test(v);
const isExpr = (v: unknown) => typeof v === 'string' && !/^-?\d+(\.\d+)?$/.test(v);

/** the card being described (set by describeCard): its counters (card.<name>) count in the numbers */
let described: { def?: CardDef; inst?: CardInst; text?: boolean } = {};

/** the enemy whose move is being described in a battle (set by describeMove): numbers are counted from its side */
let foe: { cb: Combat; e: Combatant } | undefined;

function fmtNum(e: Effect, key: string, kind: 'attack' | 'block' | 'plain', cb?: Combat, target?: Combatant, abs = false): Part {
  const raw = e[key];
  if (raw === undefined) return { t: '1', k: 'num' };
  if (typeof raw !== 'number' && typeof raw !== 'string') return { t: '' };
  if (foe) { const n = foe.cb.previewMove(foe.e, e, key); return { t: String(abs ? Math.abs(n) : n), k: 'num' }; }
  if (hasX(raw)) return { t: 'X', k: 'num' };
  if (isExpr(raw) && !cb) {
    // outside combat: the value with nothing in play (statuses 0, the card's counters at their start).
    // A number that is all variable ("self.block") says nothing there: a hand-written text leaves it out
    const vars: Record<string, number> = { 'card.upgraded': described.inst?.up ? 1 : 0 };
    for (const [k, n] of Object.entries({ ...(described.def?.vars ?? {}), ...(described.inst?.vars ?? {}) })) vars[`card.${k}`] = Number(n) || 0;
    const v = Math.floor(evalNum(raw as never, vars));
    if (!v) return described.text ? { t: '' } : { t: '?', k: 'num' };
    return { t: String(abs ? Math.abs(v) : v), k: 'num' };
  }
  if (!cb) { const base = Math.floor(evalNum(raw as never, {})); return { t: String(abs ? Math.abs(base) : base), k: 'num' }; }
  // in combat: a hand card shows what it would do if played now (the play counters include it)
  return cb.asIfPlayed(described.inst, () => {
    // the current value, then strength / block modifiers like a plain number
    const base = isExpr(raw)
      ? Math.floor(evalNum(raw as never, cb.exprVars({ source: cb.player, target, vars: {}, card: described.inst, cardDef: described.inst ? described.def : undefined })))
      : Math.floor(evalNum(raw as never, {}));
    if (kind === 'plain') return { t: String(abs ? Math.abs(base) : base), k: 'num' };
    const v = kind === 'attack' ? cb.previewAttack(base, target, evalNum(e.strengthMul as never, {}, 1)) : cb.previewBlock(base);
    return { t: String(v), k: v > base ? 'up' : v < base ? 'down' : 'num' };
  });
}

function fill(tpl: string, vals: Record<string, Part | Part[]>): Part[] {
  const out: Part[] = [];
  let last = 0;
  tpl.replace(/\{(\w+)\}/g, (m, k, i) => {
    if (i > last) out.push({ t: tpl.slice(last, i) });
    const v = vals[k];
    if (Array.isArray(v)) out.push(...v); else out.push(v ?? { t: m });
    last = i + m.length;
    return m;
  });
  if (last < tpl.length) out.push({ t: tpl.slice(last) });
  return out;
}

const join = (lists: Part[][], sep: string): Part[] => lists.flatMap((l, i) => i ? [{ t: sep }, ...l] : l);

export function describeEffect(c: Content, e: Effect, card: CardDef | null, cb?: Combat, target?: Combatant): Part[] {
  const T = c.text.effects, U = c.text.ui;
  const tpl = (...keys: string[]) => { for (const k of keys) if (T[k]) return T[k]; return EFFECTS[e.op]?.text ?? keys[keys.length - 1]; };
  const all = e.to === 'allEnemies' || (!e.to && card?.target === 'all_enemies');
  const word = (k: string, fallback: string): Part => ({ t: U[k] ?? fallback });
  const pile = (p: unknown) => word(`pile.${String(p)}`, String(p));
  switch (e.op) {
    case 'damage': {
      const times = e.times !== undefined && e.times !== 1;
      const scope = all ? '.all' : e.to === 'randomEnemy' ? '.random' : '';
      return fill(tpl(`damage${scope}${times ? '.times' : ''}`, `damage${times ? '.times' : ''}`, 'damage'), {
        amount: fmtNum(e, 'amount', e.kind === 'raw' ? 'plain' : 'attack', cb, all ? undefined : target), times: fmtNum(e, 'times', 'plain'),
      });
    }
    case 'loseHp': {
      // losing HP on an enemy (past block and modifiers) can have its own wording, e.g. a keyword
      const to = String(e.to ?? 'self');
      const scope = to === 'self' ? '' : to === 'allEnemies' ? '.all' : to === 'randomEnemy' ? '.random' : '.target';
      const kw = c.text.keywords.pierce;
      return fill(tpl(...(scope ? [`loseHp${scope}`] : []), 'loseHp'), { amount: fmtNum(e, 'amount', 'plain', cb, target), pierce: { t: kw?.name ?? '', k: 'kw' } });
    }
    case 'block': return fill(tpl('block'),{ amount: fmtNum(e, 'amount', e.raw ? 'plain' : 'block', cb) });
    case 'applyStatus': {
      const id = String(e.status);
      const st = c.statuses.get(id);
      const neg = typeof e.stacks === 'number' ? e.stacks < 0 : String(e.stacks).trim().startsWith('-');
      const self = e.to === 'self' || (!e.to && st?.kind === 'buff' && !neg);
      const key = id === '$self' ? (neg ? 'applyStatus.selfStatus.minus' : 'applyStatus.selfStatus') : neg ? (self ? 'applyStatus.self.minus' : 'applyStatus.minus') : self ? 'applyStatus.self' : all ? 'applyStatus.all' : 'applyStatus';
      return fill(tpl(key, 'applyStatus'), { status: { t: st?.name ?? (id === '$self' ? 'この状態' : id), k: 'kw' }, stacks: fmtNum(e, 'stacks', 'plain', cb, target, true) });
    }
    case 'removeStatus': case 'multiplyStatus': {
      const st = c.statuses.get(String(e.status));
      return fill(tpl(e.op), { status: { t: st?.name ?? String(e.status), k: 'kw' }, factor: fmtNum(e, 'factor', 'plain') });
    }
    case 'addCard': {
      const name = e.card === '$self' ? U['card.thisCopy'] ?? 'このカードのコピー' : c.cards.get(String(e.card))?.name ?? String(e.card);
      return fill(tpl('addCard'), { card: { t: name, k: 'kw' }, count: fmtNum(e, 'count', 'plain'), pile: pile(e.pile ?? 'discard') });
    }
    case 'moveCards': {
      const sel = String(e.select ?? 'choose');
      return fill(tpl(`moveCards.${e.dest ?? 'exhaust'}`, 'moveCards'), {
        from: pile(e.from ?? 'hand'), to: pile(e.dest ?? 'exhaust'),
        select: word(`select.${sel}`, ''), count: sel === 'all' ? word('count.all', 'すべて') : [fmtNum(e, 'count', 'plain'), { t: U['count.unit'] ?? '枚' }],
        filter: e.filter ? { t: c.text.cardTypes[String(e.filter)] ?? String(e.filter), k: 'kw' } : { t: '' },
      });
    }
    case 'upgradeCards': {
      const sel = String(e.select ?? 'choose');
      return fill(tpl('upgradeCards'), { pile: pile(e.pile ?? 'hand'), select: word(`select.${sel}`, ''), count: sel === 'all' ? word('count.all', 'すべて') : [fmtNum(e, 'count', 'plain'), { t: U['count.unit'] ?? '枚' }] });
    }
    case 'modifyCost': {
      const which = String(e.which ?? 'this'), mode = String(e.mode ?? 'add');
      const v = fmtNum(e, 'value', 'plain', undefined, undefined, true);
      const neg = typeof e.value === 'number' && e.value < 0;
      return fill(tpl(`modifyCost.${mode}${mode === 'add' ? (neg ? '.down' : '.up') : ''}`, 'modifyCost'), {
        which: word(`which.${which}`, which), value: v, duration: word(`duration.${e.duration ?? 'combat'}`, ''),
      });
    }
    case 'channel': case 'evoke': case 'orbPassive': case 'removeOrb': case 'orbVar': case 'orbSlots': return describeOrbEffect(c, e);
    case 'forEach': return fill(tpl('forEach'), { effects: join(((e.effects as Effect[]) || []).map(x => describeEffect(c, x, card, cb)), '、') });
    case 'repeat': return fill(tpl('repeat'),{ times: fmtNum(e, 'times', 'plain'), effects: join(((e.effects as Effect[]) || []).map(x => describeEffect(c, x, card, cb, target)), '、') });
    case 'if': {
      const then = join(((e.then as Effect[]) || []).map(x => describeEffect(c, x, card, cb, target)), '、');
      const els = join(((e.else as Effect[]) || []).map(x => describeEffect(c, x, card, cb, target)), '、');
      return fill(tpl(els.length ? 'if.else' : 'if'), { then, else: els, cond: { t: String(e.condText ?? e.cond ?? '') } });
    }
    case 'addKeyword': {
      const kw: Part = { t: c.text.keywords[String(e.keyword ?? 'retain')]?.name ?? String(e.keyword ?? ''), k: 'kw' };
      const which = String(e.which ?? 'hand');
      return fill(tpl(`addKeyword.${which}`, 'addKeyword'), { keyword: kw, count: fmtNum(e, 'count', 'plain') });
    }
    default: {
      const t = tpl(e.op);
      const vals: Record<string, Part> = {};
      for (const k of Object.keys(e)) if (k !== 'op' && k !== 'to') vals[k] = typeof e[k] === 'string' && !isExpr(e[k]) ? { t: String(e[k]) } : fmtNum(e, k, 'plain', cb, target);
      return fill(t, vals);
    }
  }
}

/* built-in wording for the orb effects, used when the pack's text table predates them */
const ORB_TEXT: Record<string, string> = {
  channel: '{orb}を生成する', 'channel.many': '{orb}を{count}個生成する',
  evoke: '{which}{orbs}を{count}個発動する', 'evoke.all': '{orbs}をすべて発動する',
  orbPassive: '{which}{orbs}{count}個の通常効果を起こす', 'orbPassive.all': '{orbs}すべての通常効果を起こす', 'orb.times': '（{times}回ずつ）',
  removeOrb: '{which}{orbs}を{count}個消す', 'removeOrb.all': '{orbs}をすべて消す',
  orbVar: 'このオーブの{name}が{add}増える', 'orbVar.other': '{which}{orbs}{count}個の{name}が{add}増える', 'orbVar.all': '{orbs}すべての{name}が{add}増える',
  orbSlots: 'オーブの枠を{amount}増やす', 'orbSlots.minus': 'オーブの枠を{amount}減らす',
};
const ORB_WORDS: Record<string, string> = { 'orb.any': 'オーブ', 'orb.random': 'ランダムなオーブ', 'orbWhich.last': '新しい順に', 'orbWhich.random': 'ランダムな' };

function describeOrbEffect(c: Content, e: Effect): Part[] {
  const tpl = (k: string) => c.text.effects[k] ?? ORB_TEXT[k] ?? k;
  const word = (k: string): Part => ({ t: c.text.ui[k] ?? ORB_WORDS[k] ?? '' });
  const orbName = (id: unknown, fallback: string): Part => ({ t: id ? c.orbs.get(String(id))?.name ?? String(id) : word(fallback).t, k: 'kw' });
  const which = String(e.which ?? (e.op === 'orbVar' ? 'this' : 'first'));
  const times = e.times !== undefined && e.times !== 1 ? fill(tpl('orb.times'), { times: fmtNum(e, 'times', 'plain') }) : [];
  const vals = { orbs: orbName(e.orb, 'orb.any'), which: which === 'first' || which === 'all' ? { t: '' } : word(`orbWhich.${which}`), count: fmtNum(e, 'count', 'plain') };
  switch (e.op) {
    case 'channel': {
      const many = e.count !== undefined && e.count !== 1;
      return fill(tpl(many ? 'channel.many' : 'channel'), { orb: orbName(e.orb, 'orb.random'), count: fmtNum(e, 'count', 'plain') });
    }
    case 'evoke': return [...fill(tpl(which === 'all' ? 'evoke.all' : 'evoke'), vals), ...times];
    case 'orbPassive': return [...fill(tpl(which === 'all' ? 'orbPassive.all' : 'orbPassive'), vals), ...times];
    case 'removeOrb': return fill(tpl(which === 'all' ? 'removeOrb.all' : 'removeOrb'), vals);
    case 'orbVar': return fill(tpl(which === 'this' ? 'orbVar' : which === 'all' ? 'orbVar.all' : 'orbVar.other'), { ...vals, name: { t: String(e.name ?? '') }, add: fmtNum(e, 'add', 'plain') });
    default: {
      const neg = typeof e.amount === 'number' ? e.amount < 0 : String(e.amount ?? '').trim().startsWith('-');
      return fill(tpl(neg ? 'orbSlots.minus' : 'orbSlots'), { amount: fmtNum(e, 'amount', 'plain', undefined, undefined, true) });
    }
  }
}

/** an orb's description outside combat: {keys} use the descVars with no focus etc. */
export function orbDesc(c: Content, id: string): string {
  const d = c.orbs.get(id); if (!d) return id;
  const vars = Object.fromEntries(Object.entries(d.vars ?? {}).map(([k, v]) => [`orb.${k}`, v]));
  return d.desc.replace(/\{(\w+)\}/g, (m, k) => d.descVars && k in d.descVars ? String(Math.floor(evalNum(d.descVars[k] as never, vars))) : m);
}

/** lines of the card's rules text (keywords last, like most card games) */
export function describeCard(c: Content, card: CardDef, cb?: Combat, target?: Combatant, inst?: CardInst): Part[][] {
  const prev = described;
  described = { def: card, inst };
  try { return cardLines(c, card, cb, target); } finally { described = prev; }
}
function cardLines(c: Content, card: CardDef, cb?: Combat, target?: Combatant): Part[][] {
  const lines: Part[][] = [];
  if (card.cost === null) lines.push([{ t: c.text.keywords.unplayable?.name ?? '使用不可', k: 'kw' }]);
  for (const k of (card.keywords || []).filter(k => k === 'innate' || k === 'ethereal')) lines.push([{ t: c.text.keywords[k]?.name ?? k, k: 'kw' }]);
  if (card.text) {
    // an enchanted card: the enchantment's effects get generated lines around the hand-written text,
    // which keeps counting from the card's own first effect ({0})
    const before = card.enchBefore ?? 0, after = card.enchAfter ?? 0;
    const own = card.effects.slice(before, card.effects.length - after);
    for (const e of card.effects.slice(0, before)) lines.push(describeEffect(c, e, card, cb, target));
    const vals: Record<string, Part> = {};
    described.text = true;
    own.forEach((e, i) => {
      const k = e.op === 'damage' && e.kind !== 'raw' ? 'attack' : e.op === 'block' && !e.raw ? 'block' : 'plain';
      const key = e.amount !== undefined ? 'amount' : e.stacks !== undefined ? 'stacks' : e.count !== undefined ? 'count' : e.times !== undefined ? 'times' : 'value';
      vals[String(i)] = fmtNum(e, key, k, cb, target, true);
      for (const p of Object.keys(e)) {
        if (p === 'op') continue;
        // only number params are expressions; text such as a choice prompt ("手札に戻す…") is shown as it is.
        // params the op doesn't declare (condText, plugin extras) are tried as numbers and fall back to text
        const type = EFFECTS[e.op]?.params?.[p]?.type;
        const asText = { t: typeof e[p] === 'string' || typeof e[p] === 'number' ? String(e[p]) : '' };
        if (type && type !== 'num') vals[`${i}.${p}`] = asText;
        else try { vals[`${i}.${p}`] = fmtNum(e, p, p === 'amount' ? k : 'plain', cb, target, true); } catch (err) { if (type) throw err; vals[`${i}.${p}`] = asText; }
      }
    });
    described.text = false;
    card.text.split('\n').forEach(l => lines.push(fill(l, vals)));
    if (after) for (const e of card.effects.slice(-after)) lines.push(describeEffect(c, e, card, cb, target));
  } else {
    for (const e of card.effects) lines.push(describeEffect(c, e, card, cb, target));
  }
  for (const k of (card.keywords || []).filter(k => k !== 'innate' && k !== 'ethereal')) lines.push([{ t: c.text.keywords[k]?.name ?? k, k: 'kw' }]);
  return lines;
}

/** what an enemy's move does: the hand-written text, or one generated from the effects. In a battle (cb + e) the numbers are the current ones */
export function describeMove(c: Content, d: EnemyDef, key: string, cb?: Combat, e?: Combatant): string {
  const m = d.moves[key]; if (!m) return '';
  const prev = foe;
  foe = cb && e ? { cb, e } : undefined;
  try {
    if (m.desc) {
      const vars = foe ? foe.cb.exprVars({ source: foe.e, target: foe.cb.player, vars: {} }) : {};
      return (m.desc + (foe ? m.live ?? '' : '')).replace(/\{([^{}]+)\}/g, (_, k: string) => {
        const at = /^(\d+)(?:\.(\w+))?$/.exec(k);
        if (!at) return String(Math.floor(evalNum(k as never, vars)));
        const x = m.effects[Number(at[1])]; if (!x) return '?';
        return fmtNum(x, at[2] ?? (x.amount !== undefined ? 'amount' : x.stacks !== undefined ? 'stacks' : 'count'), 'plain', undefined, undefined, true).t;
      });
    }
    const allies = c.text.ui['move.allies'] ?? '味方全員が';
    // an amount that is 0 for now ("asc >= 10 ? 3 : 0") does nothing: not listed
    const vars = foe ? foe.cb.exprVars({ source: foe.e, target: foe.cb.player, vars: {} }) : {};
    const idle = (x: Effect) => [x.stacks, x.count].some(v => isExpr(v) && Math.floor(evalNum(v as never, vars)) === 0);
    const lines = moveEffects(c, d, key).filter(x => !idle(x)).map(x => {
      if (x.op === 'addCard' && x.pile !== undefined) {
        const tpl = c.text.effects['addCard.foe'] ?? '相手の{pile}に{card}を{count}枚加える';
        return fill(tpl, { pile: { t: c.text.ui[`pile.${String(x.pile)}`] ?? String(x.pile) }, card: { t: c.cards.get(String(x.card))?.name ?? String(x.card) }, count: fmtNum(x, 'count', 'plain') });
      }
      // everyone on its side: worded like the enemy's own gain, with the subject in front
      return x.to === 'allAllies' ? [{ t: allies }, ...describeEffect(c, { ...x, to: 'self' }, null)] : describeEffect(c, x, null);
    });
    return lines.map(l => l.map(p => p.t).join('')).filter(Boolean).join('。') || (c.text.ui['move.nothing'] ?? '何もしない');
  } finally { foe = prev; }
}
/** the effects a player should read about: hidden counters are left out, and "all enemies" of an enemy is just the player */
function moveEffects(c: Content, d: EnemyDef, key: string): Effect[] {
  return (d.moves[key]?.effects ?? [])
    .filter(x => !c.statuses.get(String(x.status))?.flags?.includes('hidden'))
    .map(x => x.to === 'allEnemies' || x.to === 'randomEnemy' ? { ...x, to: 'target' } : x);
}
/** words in a move's text that have their own explanation */
export function moveGlossary(c: Content, d: EnemyDef, key: string): { name: string; desc: string }[] {
  const m = d.moves[key]; if (!m) return [];
  return glossary(c, { id: '', name: '', type: 'attack', cost: 0, text: m.desc, effects: moveEffects(c, d, key) } as unknown as CardDef);
}

export function statusText(c: Content, id: string, stacks: number): string {
  const d = c.statuses.get(id);
  return d ? d.desc.replace(/\{stacks\}/g, String(Math.abs(stacks))) : id;
}

/** words in a card's text that have their own explanation (for the long-press panel) */
export function glossary(c: Content, card: CardDef): { name: string; desc: string }[] {
  const out: { name: string; desc: string }[] = [];
  const seen = new Set<string>();
  const add = (name: string, desc: string) => { if (!seen.has(name)) { seen.add(name); out.push({ name, desc }); } };
  const E = card.enchId ? c.rules.enchantments?.[card.enchId] : undefined;
  if (E?.desc) add(E.name, E.desc);
  if (card.cost === null && c.text.keywords.unplayable) add(c.text.keywords.unplayable.name, c.text.keywords.unplayable.desc);
  if (card.cost === 'X' && c.text.keywords.X) add(c.text.keywords.X.name, c.text.keywords.X.desc);
  for (const k of card.keywords || []) { const kw = c.text.keywords[k]; if (kw) add(kw.name, kw.desc); }
  // a hand-written text names statuses the effects may not touch ("集中2以上で使える"): explain those too, in the order they appear
  if (card.text) {
    const named = [...c.statuses.values()]
      .filter(s => s.name && !s.flags?.includes('hidden') && card.text!.includes(s.name))
      .filter((s, _, all) => !all.some(o => o !== s && o.name.length > s.name.length && o.name.includes(s.name) && !card.text!.split(o.name).join('').includes(s.name)))
      .sort((a, b) => card.text!.indexOf(a.name) - card.text!.indexOf(b.name));
    for (const s of named) add(s.name, s.desc.replace(/\{stacks\}/g, '〈重ねた数〉'));
  }
  const walk = (list: Effect[]) => {
    for (const e of list) {
      if ((e.op === 'applyStatus' || e.op === 'removeStatus' || e.op === 'multiplyStatus') && e.status !== '$self') { const s = c.statuses.get(String(e.status)); if (s) add(s.name, s.desc.replace(/\{stacks\}/g, typeof e.stacks === 'number' ? String(Math.abs(e.stacks)) : '〈重ねた数〉')); }
      if (e.op === 'loseHp' && e.to && e.to !== 'self' && c.text.keywords.pierce) add(c.text.keywords.pierce.name, c.text.keywords.pierce.desc);
      if (e.op === 'channel' && e.orb) { const o = c.orbs.get(String(e.orb)); if (o) add(o.name, orbDesc(c, o.id).replace(/\n/g, '。')); }
      if (e.op === 'channel' && c.text.keywords.channel) add(c.text.keywords.channel.name, c.text.keywords.channel.desc);
      if ((e.op === 'evoke' || e.op === 'channel') && c.text.keywords.evoke) add(c.text.keywords.evoke.name, c.text.keywords.evoke.desc);
      if (e.op === 'addCard' && e.card !== '$self') { const d = c.cards.get(String(e.card)); if (d) add(d.name, describeCard(c, d).map(l => l.map(p => p.t).join('')).join('。')); }
      // an effect whose op has its own entry in text keywords (scry etc.) is explained by it
      { const kw = c.text.keywords[e.op]; if (kw?.name && kw.desc) add(kw.name, kw.desc); }
      for (const k of ['effects', 'then', 'else']) if (Array.isArray(e[k])) walk(e[k] as Effect[]);
    }
  };
  walk(card.effects);
  return out;
}
