/* npm run sim:ab -- a=<name> b=<name>
   Compares two saved run sets (npm run sim -- … save=<name>) run by run: the same seed meets the same maps and dice, so the
   difference of two settings has a much smaller error than two separate win rates. b − a, with the 95% interval. */
import { readFileSync } from 'node:fs';
import type { RunResult } from './runner.ts';

const args = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const load = (n: string) => new Map((JSON.parse(readFileSync(new URL(`../../sim-out/runs-${n}.json`, import.meta.url), 'utf8')).results as RunResult[]).map(r => [r.seed, r]));
const A = load(args.a), B = load(args.b);
const seeds = [...A.keys()].filter(s => B.has(s));
if (!seeds.length) throw new Error('同じシードのランがありません');
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const ci = (v: number[]) => { const m = mean(v); return 1.96 * Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, v.length - 1) / v.length); };
const pts = (v: number) => (v * 100).toFixed(1);
const line = (label: string, f: (r: RunResult) => number) => {
  const a = seeds.map(s => f(A.get(s)!)), b = seeds.map(s => f(B.get(s)!)), d = b.map((x, i) => x - a[i]);
  console.log(`  ${label}: ${pts(mean(a))}%（±${pts(ci(a))}） → ${pts(mean(b))}%（±${pts(ci(b))}）  差 ${mean(d) >= 0 ? '+' : ''}${pts(mean(d))} ±${pts(ci(d))}${Math.abs(mean(d)) > ci(d) ? ' *' : ''}（良くなった ${d.filter(x => x > 0).length} · 悪くなった ${d.filter(x => x < 0).length}）`);
};
console.log(`${args.a} → ${args.b}（同じシード ${seeds.length} ラン。* は差が95%の誤差を超えたもの）`);
const acts = Math.max(...[...A.values(), ...B.values()].map(r => r.actsCleared), 1);
for (let i = 0; i < acts; i++) line(`第${i + 1}幕の突破`, r => +(r.actsCleared > i));
line('勝率', r => +r.won);
const floors = (m: Map<number, RunResult>) => mean(seeds.map(s => m.get(s)!.floor)), decks = (m: Map<number, RunResult>) => mean(seeds.map(s => m.get(s)!.deck?.length ?? 0));
const df = seeds.map(s => B.get(s)!.floor - A.get(s)!.floor);
console.log(`  平均到達階: ${floors(A).toFixed(1)} → ${floors(B).toFixed(1)}  差 ${mean(df) >= 0 ? '+' : ''}${mean(df).toFixed(1)} ±${ci(df).toFixed(1)} · 最後のデッキ枚数 ${decks(A).toFixed(1)} → ${decks(B).toFixed(1)}`);
