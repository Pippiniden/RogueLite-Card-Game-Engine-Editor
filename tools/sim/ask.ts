/* npm run sim:ask — one run where a bot fights and someone else (a person or an AI) decides everything outside combat.
     npm run sim:ask -- name=test1 char=thief seed=5001 [bot=honest asc=0]   play (keeps waiting for answers)
     npm run sim:ask -- me=1 [char=thief name=me1 seed=…]                               play it yourself in this terminal (q = stop, same name = go on)
     npm run sim:ask -- name=test1 a="2 | why"                                          answer, then print the next question
   Everything goes to sim-out/ask/<name>/: q.json (the open question), log.jsonl (every question, answer and reason),
   result.json (the finished run). Starting the same name again replays the answers in the log and goes on from there. */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { loadNodeContent } from '../node-content.ts';
import { playRun } from './runner.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { withAsk, type Question } from './policy/ask.ts';
import { allRoutes, choices, KIND_NAME, kindOf, routeCount, routeSteps, suggest, type Route, type RouteNode, type Wish } from './routes.ts';

const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => { const i = a.indexOf('='); return [a.slice(0, i), a.slice(i + 1)]; }));
if (args.me && !args.name) args.name = `me-${args.char ?? 'run'}-${args.seed ?? Math.floor(Math.random() * 1e6)}`;
if (!/^[\w-]+$/.test(args.name ?? '')) throw new Error('name=<英数字> を付けてください');
const dir = `sim-out/ask/${args.name}`;
const file = (f: string) => `${dir}/${f}`;
interface Entry extends Question { n: number; error?: string }
interface Logged extends Entry { picks: number[]; why: string }

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const read = <T>(f: string): T | null => existsSync(file(f)) ? JSON.parse(readFileSync(file(f), 'utf8')) : null;
/** written under another name first, so the other process never reads half a file */
const write = (f: string, v: unknown) => { writeFileSync(file(f + '.tmp'), JSON.stringify(v)); renameSync(file(f + '.tmp'), file(f)); };

function parse(q: Question, s: string): { picks: number[]; why: string } | string {
  const [head, ...rest] = s.split('|');
  const nums = head.trim().split(/[\s,]+/).map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > q.options)) return `番号は ${q.min ? 1 : 0}〜${q.options} で答えてください`;
  const picks = nums.filter(n => n > 0);
  if (new Set(picks).size !== picks.length) return '同じ番号が2回あります';
  if (picks.length < q.min || picks.length > q.max) return `${q.min}〜${q.max}個選んでください`;
  return { picks, why: rest.join('|').trim() };
}

/** me=1: the run plays in a child process, and this terminal shows the questions and takes the numbers */
async function playHere() {
  const seed = args.seed ?? (existsSync(file('setup.json')) ? undefined : args.name.match(/(\d+)$/)?.[1]);
  for (const f of ['q.json', 'a.json', 'result.json']) rmSync(file(f), { force: true });
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...Object.entries({ ...args, ...(seed ? { seed } : {}) }).filter(([k]) => k !== 'me').map(([k, v]) => `${k}=${v}`)], { stdio: ['ignore', 'ignore', 'inherit'] });
  let ended = false;
  child.on('exit', () => { ended = true; });
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const lines = rl[Symbol.asyncIterator]();
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  console.log(`記録: ${dir}（途中でやめても、同じ name=${args.name} で続きから遊べます）\n戦闘はボットが戦います。選びたい番号を打って Enter。複数選ぶときは「1 3」、理由を残すなら「2 | 理由」、やめるときは q。`);
  const asc = Number(args.asc ?? read<{ asc: number }>('setup.json')?.asc ?? 0);
  /** one line typed by the person; null = stop */
  const type = async (prompt: string) => {
    process.stdout.write(prompt);
    const { value, done } = await lines.next();
    return done || value.trim() === 'q' ? null : value.trim();
  };
  const stop = () => { console.log(`ここまでを残しました。続きは npm run sim:ask -- me=1 name=${args.name}`); child.kill(); };
  /** the route picked for this act, followed without asking until it ends or r is typed */
  let route: { nodes: RouteNode[]; act: string; wish: string } | null = null;
  const actOf = (q: Question) => q.text.match(/第(\d+)幕/)?.[1] ?? '';
  const follow = (q: Question) => {
    if (!route || route.act !== actOf(q)) return null;
    const i = route.nodes.findIndex(n => n.floor === q.map![0].floor), at = q.cols!.indexOf(route.nodes[i]?.col);
    return at < 0 ? null : { option: at + 1, rest: route.nodes.slice(i) };
  };
  /** ask what to look for, offer routes; the picked one goes into route. false = stop */
  const plan = async (q: Question): Promise<boolean> => {
    const routes = allRoutes(q.map!), kinds = choices(routes);
    const head = q.text.split('\n\n【')[0];
    if (kinds.length) console.log(`${head}\n\n【道を選ぶ】優先するものを、大事な順に番号で（例:「2 1」。減らしたいものは「-3」）\n${kinds.map((k, i) => `  ${i + 1}. ${KIND_NAME[k.kind]}（${k.min}〜${k.max}回）`).join('\n')}`);
    else console.log(head);
    for (;;) {
      let wishes: Wish[] = [];
      if (kinds.length) {
        const s = await type('優先> ');
        if (s === null) return false;
        const nums = s.split(/[\s,、]+/).filter(Boolean).map(Number);
        if (nums.some(n => !Number.isInteger(n) || !n || Math.abs(n) > kinds.length)) { console.log(`1〜${kinds.length} で選んでください（減らしたいものは前に - ）`); continue; }
        wishes = nums.map(n => ({ kind: kinds[Math.abs(n) - 1].kind, avoid: n < 0 }));
      }
      const offers: Route[] = suggest(routes, wishes);
      console.log(`\n【ルート案】\n${offers.map((r, i) => `  ${i + 1}. ${routeCount(r)}\n     ${routeSteps(r.nodes)}`).join('\n')}${kinds.length ? '\n  0. 優先するものを選び直す' : ''}`);
      for (;;) {
        const s = await type('ルート> ');
        if (s === null) return false;
        const n = Number(s);
        if (s === '0' && kinds.length) { console.log(kinds.map((k, i) => `${i + 1}. ${KIND_NAME[k.kind]}（${k.min}〜${k.max}回）`).join('  ')); break; }
        if (!s || !offers[n - 1]) { console.log(`${kinds.length ? 0 : 1}〜${offers.length} で選んでください`); continue; }
        route = { nodes: offers[n - 1].nodes, act: actOf(q), wish: wishes.map(w => KIND_NAME[w.kind] + (w.avoid ? 'を減らす' : '優先')).join('・') };
        console.log('この幕はこの道を自動で進みます。変えたくなったら、どの質問でも r と打つと次の分かれ道で選び直せます。');
        return true;
      }
    }
  };
  play: for (;;) {
    while (!ended && !existsSync(file('q.json'))) await wait(50);
    const q = read<Entry>('q.json');
    if (!q) break;
    console.log(`\n${'─'.repeat(60)}\n${q.n}問目${asc ? ` · アセンション${asc}` : ''}`);
    if (q.kind === 'path') {
      if (!follow(q) && !await plan(q)) { stop(); break; }
      const f = follow(q)!;
      console.log(`道: ${f.rest[0].floor + 1}階 ${KIND_NAME[kindOf(f.rest[0])]} へ（この先: ${routeSteps(f.rest.slice(1))}）`);
      rmSync(file('q.json'));
      write('a.json', { picks: [f.option], why: route!.wish ? `ルート: ${route!.wish}` : 'ルート' });
      continue;
    }
    console.log(q.text);
    for (;;) {
      const value = await type('番号> ');
      if (value === null) { stop(); break play; }
      if (value === 'r') { route = null; console.log('次の分かれ道でルートを選び直します。'); continue; }
      const r = value ? parse(q, value) : '番号を打ってください';
      if (typeof r === 'string') { console.log(r); continue; }
      rmSync(file('q.json'));
      write('a.json', r);
      break;
    }
  }
  rl.close();
  const r = read<{ won: boolean; floor: number; battles: number; fights: { enc: string; hpIn: number; hpOut: number }[] }>('result.json');
  if (r) console.log(`\n${r.won ? '勝ち！' : '負け'} ${r.floor}階 · ${r.battles}戦 · 最後の戦闘 HP ${r.fights.at(-1)?.hpIn} → ${r.fights.at(-1)?.hpOut}`);
}

if (args.me) await playHere();
else if (args.a !== undefined) {
  const q = read<Entry>('q.json');
  if (!q) throw new Error('待っている質問がありません');
  if (args.a) {
    const r = parse(q, args.a);
    if (typeof r === 'string') throw new Error(r);
    rmSync(file('q.json'));
    write('a.json', r);
  }
  for (let t = 0; t < 1000 && !existsSync(file('q.json')) && !existsSync(file('result.json')); t++) sleep(100);
  const next = read<Entry>('q.json');
  console.log(next ? `#${next.n}\n${next.text}` : readFileSync(file('result.json'), 'utf8'));
} else {
  mkdirSync(dir, { recursive: true });
  for (const f of ['q.json', 'a.json', 'result.json']) rmSync(file(f), { force: true });
  // going on with an earlier run: what is not given comes from its setup
  const old = read<{ char: string; seed: number; bot: string; asc: number; origin?: string; keys?: boolean }>('setup.json');
  const setup = {
    char: args.char ?? old?.char ?? [...(await loadNodeContent()).content.characters.keys()][0], seed: Number(args.seed ?? old?.seed ?? 5001), bot: args.bot ?? old?.bot ?? 'honest',
    asc: Number(args.asc ?? old?.asc ?? 0), origin: args.origin ?? old?.origin,
    // runs from before key relics were handed over go on without them
    keys: old ? old.keys : true,
  };
  if (old && JSON.stringify(old) !== JSON.stringify(JSON.parse(JSON.stringify(setup)))) throw new Error(`${dir} は別の設定で始めたランです。name を変えてください`);
  write('setup.json', setup);
  const past: Logged[] = existsSync(file('log.jsonl')) ? readFileSync(file('log.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const { content: c } = await loadNodeContent();
  if (!c.characters.has(setup.char)) throw new Error(`char=${setup.char} はありません`);
  let n = 0;
  const policy = withAsk(makePolicy(setup.bot, args), q => {
    const seen = past[n++];
    if (seen) {
      if (seen.kind !== q.kind || seen.options !== q.options || (q.kind !== 'path' && seen.text !== q.text)) throw new Error(`${n}問目が記録と違います（パックかボットが変わった）。name を変えて始め直してください`);
      return seen.picks;
    }
    write('q.json', { n, ...q });
    while (!existsSync(file('a.json'))) sleep(50);
    const a = read<{ picks: number[]; why: string }>('a.json')!;
    rmSync(file('a.json'));
    appendFileSync(file('log.jsonl'), JSON.stringify({ n, ...q, ...a }) + '\n');
    return a.picks;
  }, setup.keys);
  const r = playRun(c, setup.char, policy, { seed: setup.seed, botSeed: 77 + setup.seed - 1000, reseed: true, asc: setup.asc, origin: setup.origin });
  write('result.json', r);
  console.log(`${r.won ? '勝ち' : '負け'} · ${r.floor}階 · ${r.battles}戦 · 質問${n}回${r.deathEnc ? ` · 負けた相手 ${r.deathEnc}` : ''}`);
}
