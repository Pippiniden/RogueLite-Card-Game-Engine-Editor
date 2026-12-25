/* npm run sim:pairs -- char=thief [act=1 fights=100 bot=honest copies=1 pairs=a+b,c+d | with=id,id  (+ the cards.ts options)]
   Card value study, step 2 (docs/sim-design.md): do two cards work better together than apart?
   Four decks per pair, each = starting deck + slot A + slot B (each slot `copies` cards):
     00 = filler, filler   A0 = A, filler   0B = filler, B   AB = A, B
   Synergy = (AB − 0B) − (A0 − 00): how much more A is worth when B is in the deck (the same number read from B's side).
   Every deck shuffles the same way and fight i uses the same dice, so the four are compared fight by fight.
   Pairs: by default the links among the reward pool (links.ts); pairs=a+b,… picks them by hand;
   with=X,… pairs each X with every other card of the pool (to look for a partner that rescues a weak card).
   Writes sim-out/pairs-<char>-act<n>.json. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadNodeContent } from '../node-content.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { findLinks } from './links.ts';
import { setupStudy, runDecks, mean, ci95, signed, perEncText, playsPerFight } from './study.ts';

const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const { content: c } = await loadNodeContent();
const s = setupStudy(c, args);
const { charId, ch, act, fights: FIGHTS, bot, up, pool, filler, base, encs } = s;
const copies = Number(args.copies ?? 1);

// which pairs
let pairs: { a: string; b: string; via: string[] }[];
if (args.pairs) pairs = args.pairs.split(',').map(p => { const [a, b] = p.split('+'); return { a, b, via: [] }; });
else if (args.with) {
  const links = findLinks(c, pool);
  const via = (a: string, b: string) => links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a))?.via ?? [];
  const xs = args.with.split(',');
  // each X with every other pool card (two X's are paired once)
  pairs = xs.flatMap((a, i) => pool.filter(b => b !== a && !xs.slice(0, i).includes(b)).map(b => ({ a, b, via: via(a, b) })));
} else pairs = findLinks(c, pool);
for (const p of pairs) for (const id of [p.a, p.b]) if (!c.cards.has(id)) throw new Error(`カード ${id} はありません`);

// decks: 00, then one per (card, slot) alone, then one per pair
const card = (id: string) => Array(copies).fill(id + (up ? '+' : ''));
const fill = Array(copies).fill(filler);
const decks: string[][] = [[...base, ...fill, ...fill]];
const track: string[][] = [[]];
const single = new Map<string, number>();
const singleDeck = (id: string, slot: 'A' | 'B') => {
  const k = `${slot}|${id}`;
  if (!single.has(k)) {
    single.set(k, decks.length);
    decks.push(slot === 'A' ? [...base, ...card(id), ...fill] : [...base, ...fill, ...card(id)]);
    track.push([id]);
  }
  return single.get(k)!;
};
const pairDecks = pairs.map(p => {
  const a0 = singleDeck(p.a, 'A'), b0 = singleDeck(p.b, 'B');
  decks.push([...base, ...card(p.a), ...card(p.b)]);
  track.push([p.a, p.b]);
  return { a0, b0, ab: decks.length - 1 };
});
const t0 = Date.now();
const res = await runDecks(s, decks, track);

const name = (id: string) => c.cards.get(id)?.name ?? id;
// per encounter, per fight: f(deck) = score array
const sc = (d: number, e: string) => res.get(`${d}|${e}`)!.score;
const rows = pairs.map((p, i) => {
  const { a0, b0, ab } = pairDecks[i];
  const syn: number[] = [], both: number[] = [], aAlone: number[] = [], bAlone: number[] = [], aWithB: number[] = [], bWithA: number[] = [], winBoth: number[] = [];
  const perEnc: Record<string, number> = {};
  let capped = 0;
  for (const e of encs) {
    const z = sc(0, e), A = sc(a0, e), B = sc(b0, e), AB = sc(ab, e);
    const sy = AB.map((v, j) => v - A[j] - B[j] + z[j]);
    perEnc[e] = mean(sy);
    syn.push(...sy);
    both.push(...AB.map((v, j) => v - z[j]));
    aAlone.push(...A.map((v, j) => v - z[j]));
    bAlone.push(...B.map((v, j) => v - z[j]));
    aWithB.push(...AB.map((v, j) => v - B[j]));
    bWithA.push(...AB.map((v, j) => v - A[j]));
    const wz = res.get(`0|${e}`)!.won, wab = res.get(`${ab}|${e}`)!.won;
    winBoth.push(...wab.map((v, j) => v - wz[j]));
    capped += res.get(`${ab}|${e}`)!.capped;
  }
  return {
    a: p.a, b: p.b, via: p.via,
    synergy: mean(syn), ci: ci95(syn), perEnc, capped,
    both: mean(both), bothCi: ci95(both), winBoth: mean(winBoth),
    aAlone: mean(aAlone), aAloneCi: ci95(aAlone), bAlone: mean(bAlone), bAloneCi: ci95(bAlone),
    aWithB: mean(aWithB), aWithBCi: ci95(aWithB), bWithA: mean(bWithA), bWithACi: ci95(bWithA),
    playsA: playsPerFight(res, ab, encs, p.a, FIGHTS), playsB: playsPerFight(res, ab, encs, p.b, FIGHTS),
    playsA0: playsPerFight(res, a0, encs, p.a, FIGHTS), playsB0: playsPerFight(res, b0, encs, p.b, FIGHTS),
  };
}).sort((x, y) => y.synergy - x.synergy);

const verdict = (r: typeof rows[number]) => {
  const f: string[] = [];
  if (r.synergy - r.ci > 0 && r.synergy >= 3) f.push('相性あり');
  if (r.synergy + r.ci < 0 && r.synergy <= -3) f.push('食い合う');
  // a card that is worse than the filler alone: does this partner turn it positive?
  for (const [id, alone, aloneCi, withP, withCi] of [[r.a, r.aAlone, r.aAloneCi, r.aWithB, r.aWithBCi], [r.b, r.bAlone, r.bAloneCi, r.bWithA, r.bWithACi]] as const) {
    if (alone + aloneCi >= 0) continue;
    if (withP - withCi > 0) f.push(`${name(id)}は相方がいれば基本攻撃より上`);
    else if (withP + withCi < 0) f.push(`${name(id)}は相方がいても基本攻撃以下`);
  }
  if (r.capped) f.push(`打ち切り${r.capped}`);
  return f.join(' · ');
};

const policyName = makePolicy(bot, args).name;
console.log(`${ch.name}（${charId}）· 2枚の相性 · 第${act}幕のエリート・ボス ${encs.join(' ')} · 各${FIGHTS}戦 · ${policyName}${up ? ' · 強化版' : ''} · ${pairs.length}組・${decks.length}デッキ（${Math.round((Date.now() - t0) / 1000)}秒）`);
console.log(`基準デッキ：初期デッキ${args.base ? '＋' + args.base : ''}＋${name(filler)}×${2 * copies}。各カードは${copies}枚ずつ、${name(filler)}と入れ替えて入れる`);
console.log(`  相性 = 「Bがいるときの Aの価値」−「Aだけの価値」（HP換算の戦果・±は95%の幅）。正なら一緒に入れると足し算以上`);
console.log(`  一緒 = A と B を両方入れたときの価値、単体 = 1枚だけ入れたときの価値、使用 = 一緒のデッキでの1戦あたりの使用回数\n`);
for (const r of rows) {
  const v = verdict(r);
  console.log(`相性${signed(r.synergy).padStart(6)}±${r.ci.toFixed(1).padEnd(4)} 一緒${signed(r.both).padStart(6)}（勝率${signed(r.winBoth * 100, 0)}%） 単体 ${signed(r.aAlone)} / ${signed(r.bAlone)}  `
    + `${name(r.a)} ＋ ${name(r.b)}  使用 ${r.playsA.toFixed(1)}/${r.playsB.toFixed(1)}  [${perEncText(encs, r.perEnc)}]`
    + (r.via.length ? `  つながり: ${r.via.join(' ')}` : '') + (v ? `  ← ${v}` : ''));
}

// for each card that is weak alone: its best partner
const weak = new Map<string, { alone: number; best: number; bestCi: number; partner: string }>();
for (const r of rows) for (const [id, alone, aloneCi, withP, withCi, partner] of [[r.a, r.aAlone, r.aAloneCi, r.aWithB, r.aWithBCi, r.b], [r.b, r.bAlone, r.bAloneCi, r.bWithA, r.bWithACi, r.a]] as const) {
  if (alone + aloneCi >= 0) continue;
  const w = weak.get(id);
  if (!w || withP > w.best) weak.set(id, { alone, best: withP, bestCi: withCi, partner });
}
if (weak.size) {
  console.log('\n単体では基本攻撃以下のカード：一番効いた相方がいるときの価値');
  for (const [id, w] of [...weak].sort((x, y) => y[1].best - x[1].best))
    console.log(`  ${name(id).padEnd(14)} 単体 ${signed(w.alone).padStart(6)} → ${name(w.partner)}と一緒 ${signed(w.best).padStart(6)}±${w.bestCi.toFixed(1)}  ${w.best - w.bestCi > 0 ? '救われる' : w.best + w.bestCi < 0 ? '救われない' : 'どちらとも言えない'}`);
}
const tag = `${charId}-act${act}${up ? '-up' : ''}${copies > 1 ? `-x${copies}` : ''}${args.pairs || args.with || args.only || args.base || args.enc ? '-part' : ''}`;
mkdirSync(new URL('../../sim-out/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../../sim-out/pairs-${tag}.json`, import.meta.url), JSON.stringify({ charId, act, fights: FIGHTS, bot: policyName, up, copies, filler, base, encs, rows }, null, 1));
console.log(`保存: sim-out/pairs-${tag}.json`);
