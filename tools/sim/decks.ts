/* npm run sim:decks -- char=thief [act=1 slots=6 copies=3 rares=n ban=id,id start=id,id quick=6 full=40 keep=8 swaps=3 valid=100 (+ the cards.ts options)]
   Card value study, step 3 (docs/sim-design.md): what is the best deck this pool can make, and what carries it?
   The deck is the starting deck + `slots` free slots (empty = the basic attack). A greedy search fills the slots one by
   one with the card that helps most, then tries swapping cards until no swap helps.
   Each round compares the candidate decks fight by fight on the same dice, in two stages (successive halving):
   every candidate gets `quick` fights per encounter, the best `keep` get `full` in all, and the best of those is taken
   (a swap only when it is clearly better: its 95% interval above 0).
   The search reuses its dice, so its own numbers flatter the deck it found: the result is checked again on fresh dice
   (`valid` fights per encounter), with each card's share — "leave one out" (that card back to the basic attack) vs
   the same card alone in the starting deck. A card worth far more in the deck than alone is part of a combination.
   ban=id,… keeps cards out (e.g. the best build, to find the next one). Writes sim-out/decks-<char>-act<n>.json. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadNodeContent } from '../node-content.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { setupStudy, runDecks, mean, ci95, signed } from './study.ts';

const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const { content: c } = await loadNodeContent();
const s = setupStudy(c, args);
const { charId, ch, act, bot, up, filler, base, encs } = s;
const SLOTS = Number(args.slots ?? 6), COPIES = Number(args.copies ?? 3), RARES = Number(args.rares ?? Infinity);
const QUICK = Number(args.quick ?? 6), FULL = Number(args.full ?? 40), KEEP = Number(args.keep ?? 8);
const SWAPS = Number(args.swaps ?? 3), VALID = Number(args.valid ?? 100);
const ban = new Set(args.ban ? args.ban.split(',') : []);
const cands = s.pool.filter(id => !ban.has(id));
const name = (id: string | null) => (id ? c.cards.get(id)?.name ?? id : `（${c.cards.get(filler)?.name}）`);

type Slots = (string | null)[];
let slots: Slots = Array(SLOTS).fill(null);
if (args.start) args.start.split(',').slice(0, SLOTS).forEach((id, i) => { if (!c.cards.has(id)) throw new Error(`カード ${id} はありません`); slots[i] = id; });
const deckOf = (sl: Slots) => [...base, ...sl.map(x => (x ? x + (up ? '+' : '') : filler))];
const count = (sl: Slots, id: string) => sl.filter(x => x === id).length;
const show = (sl: Slots) => {
  const m = new Map<string, number>();
  for (const x of sl) if (x) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([id, n]) => name(id) + (n > 1 ? `×${n}` : '')).join('、') || '（空）';
};

/** per deck: score of every fight, encounters one after another (the same order for every deck, so arrays pair up) */
async function scores(decks: string[][], fights: number, from: number): Promise<number[][]> {
  const res = await runDecks({ ...s, fights, seed: s.seed + from }, decks, decks.map(() => []));
  return decks.map((_, d) => encs.flatMap(e => res.get(`${d}|${e}`)!.score));
}
const diff = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);

interface Move { slot: number; card: string | null }
const apply = (sl: Slots, m: Move) => sl.map((x, i) => (i === m.slot ? m.card : x));
const rareCount = (sl: Slots) => sl.filter(x => x && c.cards.get(x)?.rarity === 'rare').length;
/** within the copy limit and the rare limit (rares=: a deck a run can really put together) */
const legal = (sl: Slots, m: Move) => { const n = apply(sl, m); return !m.card || (count(n, m.card) <= COPIES && rareCount(n) <= RARES); };

/** the best move against the current deck, by successive halving */
async function round(moves: Move[]): Promise<{ move: Move; gain: number; ci: number } | null> {
  if (!moves.length) return null;
  const a = await scores([deckOf(slots), ...moves.map(m => deckOf(apply(slots, m)))], QUICK, 0);
  const quick = moves.map((m, k) => ({ m, k, v: mean(diff(a[k + 1], a[0])) })).sort((x, y) => y.v - x.v).slice(0, KEEP);
  const b = FULL > QUICK ? await scores([deckOf(slots), ...quick.map(q => deckOf(apply(slots, q.m)))], FULL - QUICK, QUICK) : null;
  const full = quick.map((q, j) => {
    const d = [...diff(a[q.k + 1], a[0]), ...(b ? diff(b[j + 1], b[0]) : [])];
    return { move: q.m, gain: mean(d), ci: ci95(d) };
  }).sort((x, y) => y.gain - x.gain);
  return full[0];
}

const t0 = Date.now();
const log: string[] = [];
const say = (line: string) => { log.push(line); console.log(line); };
const policyName = makePolicy(bot, args).name;
say(`${ch.name}（${charId}）· デッキ探索 · 第${act}幕のエリート・ボス ${encs.join(' ')} · ${policyName}${up ? ' · 強化版' : ''}`);
say(`初期デッキ${args.base ? '＋' + args.base : ''}＋${SLOTS}枠（空き＝${c.cards.get(filler)?.name}）· 同じカードは${COPIES}枚まで${RARES < Infinity ? ` · レアは${RARES}枚まで` : ''}${ban.size ? ' · 使わない：' + [...ban].map(name).join('、') : ''}`);
say(`各手：全候補を${QUICK}戦ずつ → 上位${KEEP}を${FULL}戦まで（遭遇ごと）\n`);

// 1) fill the empty slots one by one
for (let step = 1; slots.includes(null); step++) {
  const at = slots.indexOf(null);
  const r = await round(cands.map(card => ({ slot: at, card })).filter(m => legal(slots, m)));
  if (!r || r.gain <= 0) { say(`  追加${step}：これ以上よくなるカードなし`); break; }
  slots = apply(slots, r.move);
  say(`  追加${step}：${name(r.move.card)}  ${signed(r.gain)}±${r.ci.toFixed(1)}  → ${show(slots)}  （${Math.round((Date.now() - t0) / 1000)}秒）`);
}
// 2) swaps: one copy of a card in the deck → another card (or back to the basic attack)
for (let k = 1; k <= SWAPS; k++) {
  const seen = new Set<string | null>();
  const moves: Move[] = [];
  slots.forEach((x, i) => {
    if (seen.has(x)) return;
    seen.add(x);
    for (const card of [null, ...cands]) if (card !== x && legal(slots, { slot: i, card })) moves.push({ slot: i, card });
  });
  const r = await round(moves);
  if (!r || r.gain - r.ci <= 0) { say(`  入れ替え${k}：はっきりよくなる入れ替えなし${r ? `（一番よい ${name(slots[r.move.slot])}→${name(r.move.card)} ${signed(r.gain)}±${r.ci.toFixed(1)}）` : ''}`); break; }
  const old = slots[r.move.slot];
  slots = apply(slots, r.move);
  say(`  入れ替え${k}：${name(old)} → ${name(r.move.card)}  ${signed(r.gain)}±${r.ci.toFixed(1)}  → ${show(slots)}  （${Math.round((Date.now() - t0) / 1000)}秒）`);
}

// 3) check on fresh dice: the deck, the empty deck, and each card left out / alone
const distinct = [...new Set(slots.filter((x): x is string => !!x))];
const empty: Slots = Array(SLOTS).fill(null);
const decks = [deckOf(empty), deckOf(slots)];
for (const id of distinct) {
  decks.push(deckOf(apply(slots, { slot: slots.indexOf(id), card: null })));
  decks.push(deckOf(apply(empty, { slot: slots.indexOf(id), card: id })));
}
const res = await runDecks({ ...s, fights: VALID, seed: s.seed + 1_000_000 }, decks, decks.map(() => []));
const sc = (d: number) => encs.flatMap(e => res.get(`${d}|${e}`)!.score);
const winRate = (d: number, e: string) => mean(res.get(`${d}|${e}`)!.won);
const hpLoss = (d: number, e: string) => mean(res.get(`${d}|${e}`)!.hp);
const total = diff(sc(1), sc(0));
say(`\n最終デッキ：${show(slots)}`);
say(`新しい乱数で確認（遭遇ごと${VALID}戦）：空きのデッキより ${signed(mean(total))}±${ci95(total).toFixed(1)}`);
for (const e of encs) say(`  ${e.padEnd(14)} 勝率 ${(winRate(0, e) * 100).toFixed(0).padStart(3)}% → ${(winRate(1, e) * 100).toFixed(0).padStart(3)}%   HP損失 ${hpLoss(0, e).toFixed(1).padStart(5)} → ${hpLoss(1, e).toFixed(1).padStart(5)}`);
say(`  合計          勝率 ${(mean(encs.map(e => winRate(0, e))) * 100).toFixed(0).padStart(3)}% → ${(mean(encs.map(e => winRate(1, e))) * 100).toFixed(0).padStart(3)}%`);
say(`\nカードごとの貢献（1枚抜くと失う分 ／ 初期デッキに1枚だけ入れたときの価値 ／ 差＝組み合わせで上乗せされた分）`);
const shares = distinct.map((id, j) => {
  const out = diff(sc(1), sc(2 + 2 * j)), alone = diff(sc(3 + 2 * j), sc(0));
  return { id, n: count(slots, id), out: mean(out), outCi: ci95(out), alone: mean(alone), aloneCi: ci95(alone) };
}).sort((x, y) => y.out - x.out);
for (const r of shares) say(`  ${(name(r.id) + (r.n > 1 ? `×${r.n}` : '')).padEnd(16)} 抜くと ${signed(-r.out).padStart(6)}±${r.outCi.toFixed(1)}  単体 ${signed(r.alone).padStart(6)}±${r.aloneCi.toFixed(1)}  差 ${signed(r.out - r.alone).padStart(6)}${r.out - r.alone > 5 ? '  ← 組み合わせで伸びている' : ''}`);
say(`\n（${Math.round((Date.now() - t0) / 1000)}秒）`);
const tag = `${charId}-act${act}${up ? '-up' : ''}${ban.size ? '-ban' : ''}${RARES < Infinity ? `-r${RARES}` : ''}${SLOTS !== 6 ? `-s${SLOTS}` : ''}${args.start || args.base || args.enc || args.only ? '-part' : ''}`;
mkdirSync(new URL('../../sim-out/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../../sim-out/decks-${tag}.json`, import.meta.url), JSON.stringify({ charId, act, bot: policyName, up, slots, filler, base, encs, ban: [...ban], total: mean(total), shares, log }, null, 1));
console.log(`保存: sim-out/decks-${tag}.json`);
