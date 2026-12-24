/* npm run sim [-- runs=300 char=thief bot=greedy seed=1000 workers=12 reseed=1 asc=0]
   A bot plays whole runs with the current packs and reports balance numbers. Design notes: docs/sim-design.md
   - workers: parallel worker threads (default: CPU threads − 2, at most 12; workers=1 runs in this thread)
   - asc:     ascension level (rules.json → ascension; 0 = none)
   - origin:  origin picked before the character (origins.json). Missing = none
   - reseed:  1 (default) = fresh dice for every fight from (seed, act, floor); 0 = the game's carry-over dice
   - save:    save=<name> writes every run to sim-out/runs-<name>.json, for npm run sim:ab (two settings, run by run)
   Every run depends only on its own seed, so the numbers do not change with the worker count. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { loadNodeContent } from '../node-content.ts';
import { actCount } from '../../src/engine/run.ts';
import { playRun, TURN_CAP, type RunOptions, type RunResult } from './runner.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { checkBuilds, plansFor } from './policy/build.ts';
import { runInBackground } from './parallel.ts';
import type { WorkerJob, WorkerTask } from './worker.ts';

const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const RUNS = Number(args.runs ?? 300);
const SEED = Number(args.seed ?? 1000);
const BOT = String(args.bot ?? 'greedy');
const WORKERS = Math.max(1, Math.min(RUNS, Number(args.workers ?? Math.min(12, availableParallelism() - 2))));
const RESEED = args.reseed !== '0';
const ASC = Number(args.asc ?? 0);
const ORIGIN = args.origin ? String(args.origin) : undefined;
const policy = makePolicy(BOT, args);
const { content: c } = await loadNodeContent();
const charId = String(args.char ?? [...c.characters.keys()][0]);
if (!c.characters.has(charId)) throw new Error(`char=${charId} はありません（${[...c.characters.keys()].join(' / ')}）`);
if (ORIGIN && !c.origins.has(ORIGIN)) throw new Error(`origin=${ORIGIN} はありません（${[...c.origins.keys()].join(' / ') || '出自なし'}）`);
checkBuilds(c);
if (args.build && args.build !== 'none' && args.build !== 'auto' && !plansFor(charId).some(p => p.id === args.build)) throw new Error(`build=${args.build} は ${charId} のビルドにありません（${plansFor(charId).map(p => p.id).join(' / ') || 'なし'}）`);

// the bot's seed keeps the original simulator's numbering (77 + run index), so results stay comparable
const jobs: RunOptions[] = Array.from({ length: RUNS }, (_, r) => ({ seed: SEED + r, botSeed: 77 + (SEED - 1000) + r, reseed: RESEED, asc: ASC, origin: ORIGIN }));

runInBackground();
const t0 = Date.now();
let results: RunResult[];
if (WORKERS === 1) results = jobs.map(o => playRun(c, charId, policy, o));
else {
  const out: RunResult[] = [];
  let done = 0;
  const progress = () => { if (process.stderr.isTTY) process.stderr.write(`\r${done}/${RUNS} ラン`); };
  let next = 0;
  const job: WorkerJob = { charId, bot: BOT, args };
  await Promise.all(Array.from({ length: WORKERS }, (_, w) => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: job, execArgv: process.execArgv });
    // every message ('ready' or a finished run) asks for the next run
    worker.on('message', (m: RunResult | 'ready') => {
      if (m !== 'ready') { out.push(m); done++; progress(); }
      const task: WorkerTask = next < jobs.length ? jobs[next++] : null;
      worker.postMessage(task);
    });
    worker.on('error', reject);
    worker.on('exit', code => code === 0 ? resolve() : reject(new Error(`ワーカー ${w} が終了コード ${code} で止まりました`)));
  })));
  if (process.stderr.isTTY) process.stderr.write('\r');
  results = out.sort((a, b) => a.seed - b.seed);
}
const ms = Date.now() - t0;

/* ----- report ----- */
const sum = (f: (r: RunResult) => number) => results.reduce((s, r) => s + f(r), 0);
const pct = (n: number) => `${(n / RUNS * 100).toFixed(1)}%`;
/** 95% margin of error of a rate, in percentage points */
const moe = (n: number) => { const p = n / RUNS; return `±${(1.96 * Math.sqrt(p * (1 - p) / RUNS) * 100).toFixed(1)}%`; };
const tally = (keys: string[]) => { const m = new Map<string, number>(); for (const k of keys) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
const wins = sum(r => +r.won), battles = sum(r => r.battles), shops = sum(r => r.shops);
const acts = Array.from({ length: actCount(c) }, (_, i) => sum(r => +(r.actsCleared > i)));

console.log(`${RUNS} ラン（${ms}ms · ${WORKERS}並列 · ${charId} · ${policy.name}${ASC ? ` · A${ASC}` : ''}${RESEED ? '' : ' · reseed=0'}）: 勝率 ${pct(wins)}（${moe(wins)}） · 平均到達 ${(sum(r => r.floor) / RUNS).toFixed(1)}階 · 1戦の平均 ${(sum(r => r.turns) / battles).toFixed(1)}ターン`);
console.log('幕ごとの突破率: ' + acts.map((n, i) => `第${i + 1}幕 ${pct(n)}`).join(' / '));
// HP lost per fight, by act and pool: the clearest single number for "how hard are the fights" when comparing bots
const fights = results.flatMap(r => r.fights);
const POOLS: [string, string][] = [['normal', '雑魚'], ['elite', 'エリート'], ['boss', 'ボス']];
console.log('1戦のHP損失（平均 · 戦闘数）: ' + Array.from({ length: actCount(c) }, (_, a) => `第${a + 1}幕 ` + POOLS.map(([p, label]) => {
  const fs = fights.filter(f => f.act === a && f.pool === p);
  return fs.length ? `${label} ${(fs.reduce((s, f) => s + f.hpIn - f.hpOut, 0) / fs.length).toFixed(1)}（${fs.length}）` : '';
}).filter(Boolean).join(' ')).join(' / '));
console.log(`ショップ ${(shops / RUNS).toFixed(1)}回/ラン（平均 ${shops ? Math.round(sum(r => r.spent) / shops) : 0}ゴールド使用・削除 ${sum(r => r.removed)}回）· イベント ${(sum(r => r.events) / RUNS).toFixed(1)}回/ラン`);
console.log('負けた遭遇: ' + tally(results.flatMap(r => r.deathEnc ? [r.deathEnc] : [])).map(([k, v]) => `${k} ${v}`).join(' / '));
// build plans: win rate per build followed, and by how many core cards the deck ended with
if (results.some(r => r.tags?.build !== undefined)) {
  const rate = (rs: RunResult[]) => rs.length ? `${(rs.filter(r => r.won).length / rs.length * 100).toFixed(1)}%` : '-';
  const builds = [...new Set(results.map(r => String(r.tags!.build)))];
  console.log('ビルド別: ' + builds.map(b => {
    const rs = results.filter(r => r.tags!.build === b);
    return `${b} ${rs.length}ラン 勝率 ${rate(rs)}（コア平均 ${(rs.reduce((s, r) => s + Number(r.tags!.core), 0) / rs.length).toFixed(1)}枚）`;
  }).join(' / '));
  const byCore = [0, 1, 2, 3].map(k => results.filter(r => r.tags!.build !== 'none' && (k < 3 ? Number(r.tags!.core) === k : Number(r.tags!.core) >= 3)));
  console.log('コア枚数別の勝率: ' + byCore.map((rs, k) => `${k < 3 ? k : '3+'}枚 ${rate(rs)}（${rs.length}）`).join(' / '));
}
const capped = tally(results.flatMap(r => r.capped));
if (capped.length) console.log(`⚠ ${TURN_CAP} ターンで決着せず打ち切った戦闘（勝ち扱いで進む）: ` + capped.map(([k, v]) => `${k} ${v}`).join(' / '));
if (args.save) {
  mkdirSync(new URL('../../sim-out/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`../../sim-out/runs-${args.save}.json`, import.meta.url), JSON.stringify({ args, results }));
  console.log(`保存: sim-out/runs-${args.save}.json`);
}
