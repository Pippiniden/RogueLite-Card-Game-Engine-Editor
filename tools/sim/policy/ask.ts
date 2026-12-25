/* Hands every decision outside combat to someone else (a person or an AI): each one is written out as text with
   numbered options, and ask() returns the answer. Combat stays the wrapped policy's.
   Only what the game shows on screen is written: no seeds, no upcoming rewards, no draw order. */
import type { Combat } from '../../../src/engine/combat.ts';
import { canUpgrade, cardView } from '../../../src/engine/content.ts';
import { describeCard } from '../../../src/engine/describe.ts';
import type { Content } from '../../../src/engine/content.ts';
import { describeRun, eventVars, fillText, potionText, removalPrice, shopPrice } from '../../../src/engine/run-effects.ts';
import { restActions, restHeal } from '../../../src/engine/run.ts';
import type { CardInst, MapNode, RunState } from '../../../src/engine/types.ts';
import type { RouteNode } from '../routes.ts';
import type { BotCtx, Policy } from './types.ts';

export interface Question {
  kind: 'path' | 'event' | 'deck' | 'shop' | 'relic' | 'card' | 'rest' | 'chest';
  /** the situation and the numbered options */
  text: string;
  /** options run from 1 to this */
  options: number;
  /** how many may be picked (0 picked = "0") */
  min: number;
  max: number;
  /** path questions: the map still ahead (the options are its first floor, in this order of columns) */
  map?: RouteNode[];
  cols?: number[];
}
/** returns the picked options, 1-based */
export type Ask = (q: Question) => number[];

const NODE: Record<string, string> = { battle: '戦闘', elite: 'エリート', rest: '休憩', treasure: '宝箱', shop: 'ショップ', event: '？', boss: 'ボス' };

const cardName = (c: Content, x: Pick<CardInst, 'id' | 'up'>) => { const n = cardView(c, x).name; return x.up && !/[+＋]$/.test(n) ? n + '+' : n; };

function cardLine(c: Content, x: Pick<CardInst, 'id' | 'up'> & { ench?: string }): string {
  const v = cardView(c, x);
  const text = describeCard(c, v).map(l => l.map(p => p.t).join('')).join(' ');
  return `${cardName(c, x)}（${v.cost ?? '-'}コスト・${c.text.cardTypes[v.type] ?? v.type}・${c.text.rarities[v.rarity] ?? v.rarity}）${text}`;
}
const relicLine = (c: Content, id: string) => { const r = c.relics.get(id); return r ? `${r.name}: ${r.desc}` : id; };
const potionLine = (c: Content, id: string) => { const p = c.potions.get(id); return p ? `${p.name}: ${potionText(c, p).replace(/\n/g, ' ')}` : id; };
const encName = (c: Content, id?: string) => (c.encounters.get(id ?? '')?.enemies ?? []).map(e => c.enemies.get(e)?.name ?? e).join('・');
const upgraded = (c: Content, x: CardInst) => canUpgrade(c, x) ? `\n     強化後 → ${cardLine(c, { ...x, up: true })}` : '';

function situation(c: Content, run: RunState): string {
  const count = new Map<string, number>();
  for (const x of run.deck) { const n = cardName(c, x); count.set(n, (count.get(n) ?? 0) + 1); }
  return [
    `第${(run.act ?? 0) + 1}幕 ${run.at ? run.at.floor + 1 : 0}階 / HP ${run.hp}/${run.maxHp} / ${run.gold}ゴールド / この幕のボス: ${encName(c, run.map.bossEncounter)}`,
    `デッキ${run.deck.length}枚: ${[...count].map(([n, k]) => k > 1 ? `${n}×${k}` : n).join('、')}`,
    `レリック: ${run.relics.map(r => relicLine(c, r)).join(' / ')}`,
    `ポーション: ${(run.potions ?? []).map(p => p ? potionLine(c, p) : '空き').join(' / ')}`,
  ].join('\n');
}

/** the part of the map that can still be reached from these nodes */
function mapAhead(run: RunState, from: MapNode[]): string {
  const lines: string[] = [];
  let row = from;
  while (row.length && row[0].type !== 'boss') {
    lines.push(`  ${row[0].floor + 1}階  ` + row.map(n => `[${n.col}]${NODE[n.type]}${n.key ? '(鍵)' : ''}→${n.next.join(',') || 'ボス'}`).join('  '));
    const next = new Map<number, MapNode>();
    for (const n of row) for (const col of n.next) { const m = run.map.floors[n.floor + 1]?.[col]; if (m) next.set(col, m); }
    row = [...next.values()].sort((a, b) => a.col - b.col);
  }
  return lines.join('\n');
}

/** the nodes that can still be reached, boss left out */
function nodesAhead(run: RunState, from: MapNode[]): RouteNode[] {
  const out: RouteNode[] = [];
  let row = from.filter(n => n.type !== 'boss');
  while (row.length) {
    out.push(...row.map(n => ({ floor: n.floor, col: n.col, type: n.type, next: n.next, ...(n.key ? { key: n.key } : {}) })));
    const cols = [...new Set(row.flatMap(n => n.next))], floor = row[0].floor + 1;
    row = cols.map(col => run.map.floors[floor]?.[col]).filter(n => !!n);
  }
  return out;
}

/** keys: also hand over what the simple bots skip (key relics, extra rest-site actions) */
export function withAsk(base: Policy, ask: Ask, keys = false): Policy {
  /** fights since the last question, so the answerer sees how the deck is doing */
  let fights: string[] = [];
  let current: { cb: Combat; hp: number } | null = null;
  const closeFight = (run: RunState) => {
    if (!current) return;
    const { cb, hp } = current; current = null;
    fights.push(`直前の戦闘: ${cb.enemies.map(e => e.name).join('・')} — ${cb.turn}ターン、HP ${hp} → ${Math.max(0, cb.player.hp)}（戦闘後 ${run.hp}）`);
  };
  const put = (run: RunState, ctx: BotCtx, kind: Question['kind'], title: string, options: string[], min: number, max: number, more: Partial<Question> = {}): number[] => {
    closeFight(run);
    const text = [...fights, situation(ctx.c, run), '', `【${title}】`, ...options.map((o, i) => `  ${i + 1}. ${o}`), ...(min === 0 ? ['  0. 選ばない'] : [])].join('\n');
    fights = [];
    return ask({ kind, text, options: options.length, min, max, ...more });
  };
  return {
    ...base,
    name: `${base.name}+ask`,
    combatTurn(cb, ctx, info) {
      if (current?.cb !== cb) current = { cb, hp: cb.player.hp };
      base.combatTurn(cb, ctx, info);
    },
    path(run, options, ctx) {
      if (options.length === 1) return options[0];
      const [i] = put(run, ctx, 'path', `道を選ぶ\n${mapAhead(run, options)}\n`, options.map(n => `[${n.col}] ${NODE[n.type]}`), 1, 1, { map: nodesAhead(run, options), cols: options.map(n => n.col) });
      return options[i - 1];
    },
    eventOption(run, options, ctx) {
      const { c } = ctx, ev = c.events.get(run.event!.id)!;
      const [i] = put(run, ctx, 'event', `イベント「${ev.name}」\n${fillText(c, run, ev.pages[run.event!.page].text)}`,
        options.map(o => `${fillText(c, run, o.option.label)} — ${o.option.desc ? fillText(c, run, o.option.desc) : describeRun(c, o.option.effects, eventVars(c, run))}`), 1, 1);
      return options[i - 1].index;
    },
    deckChoice(run, ch, cands, ctx) {
      const max = Math.min(ch.count, cands.length);
      if (!max) return [];
      const picked = put(run, ctx, 'deck', `${ch.prompt}（${ch.op}・${max}枚まで）`,
        cands.map(x => cardLine(ctx.c, x) + (ch.op === 'upgrade' ? upgraded(ctx.c, x) : '')), ch.canCancel ? 0 : max, max);
      return picked.map(i => cands[i - 1].uid);
    },
    shop(run, ctx) {
      const { c } = ctx, s = run.shop!, price = (p: number) => `${shopPrice(c, run, p)}ゴールド`;
      const potions = s.potions ?? [];
      const options = [
        `${removalPrice(c, run)}ゴールド カードを1枚削除`,
        ...s.cards.map(x => `${price(x.price)}${x.sale ? '（特価）' : ''} ${cardLine(c, x.card)}`),
        ...s.relics.map(x => `${price(x.price)} レリック ${relicLine(c, x.id)}`),
        ...potions.map(x => `${price(x.price)} ポーション ${potionLine(c, x.id)}`),
      ];
      const got = put(run, ctx, 'shop', 'ショップ（いくつでも。削除 → カード → レリック → ポーションの順に買い、足りない物は買わない）', options, 0, options.length).map(i => i - 2);
      const nc = s.cards.length, nr = s.relics.length;
      return {
        remove: got.includes(-1),
        buy: got.filter(i => i >= 0 && i < nc),
        relics: got.filter(i => i >= nc && i < nc + nr).map(i => i - nc),
        potions: got.filter(i => i >= nc + nr).map(i => i - nc - nr),
      };
    },
    relicChoice(run, choices, ctx) {
      const [i] = put(run, ctx, 'relic', 'ボスのレリックを1つ選ぶ', choices.map(id => relicLine(ctx.c, id)), 1, 1);
      return choices[i - 1];
    },
    cardReward(run, cards, ctx) {
      const [i] = put(run, ctx, 'card', 'カード報酬', cards.map(x => cardLine(ctx.c, x)), 0, 1);
      return i ? cards[i - 1].uid : null;
    },
    takeKeys: keys,
    keyInChest: keys ? (run, ctx) => put(run, ctx, 'chest', '宝箱（どちらか1つ）', [run.pending!.relic!, run.pending!.altRelic!].map(id => relicLine(ctx.c, id)), 1, 1)[0] === 2 : undefined,
    rest(run, ctx) {
      const { c } = ctx, acts = keys ? restActions(c, run) : [], ups = run.deck.filter(x => canUpgrade(c, x));
      const heal = restHeal(c, structuredClone(run));
      const [i] = put(run, ctx, 'rest', '休憩（回復か、カードを1枚強化）', [`HPを${heal}回復`, ...ups.map(x => cardLine(c, x) + upgraded(c, x)), ...acts.map(a => `${a.label}: ${a.desc ?? describeRun(c, a.effects)}`)], 1, 1);
      if (i > ups.length + 1) return { kind: 'action', id: acts[i - 2 - ups.length].id };
      return i === 1 ? { kind: 'heal' } : { kind: 'upgrade', uid: ups[i - 2].uid };
    },
  };
}
