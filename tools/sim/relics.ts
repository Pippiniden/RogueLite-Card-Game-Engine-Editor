/* npm run sim:relics -- char=thief [decks=30 acts=2,3 asc=0 nodes=100 k=1 chance=10 workers=12]
   What each relic is worth to a character, in the deck model's units (fight.ts "score"): good decks from the training data
   (sim-out/train-<char>-act<N>.json, npm run sim:train) fight the act's elites and bosses with and without the relic, same dice.
   Saved to tools/sim/models/relics/<char>.json; used by rules=relic (policy/rules.ts).
   Effects outside combat are not seen here: pickups that change the deck or max HP are valued in policy/rules.ts. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';
import type { Content } from '../../src/engine/content.ts';
import { loadNodeContent } from '../node-content.ts';
import { makeDeck, runFight } from './fight.ts';
import { defaultWorkers, progressLine, runParallel, serveTasks } from './parallel.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import type { Policy } from './policy/types.ts';

interface Job { charId: string; bot: string; args: SimArgs; relics: string[] }
interface Task { deck: string[]; enc: string; seed: number }
export interface RelicValues { char: string; asc?: number; fights: number; values: Record<string, number> }

if (!isMainThread) {
  await serveTasks<Job, Task, number[], { c: Content; policy: Policy }>(
    async job => ({ c: (await loadNodeContent()).content, policy: makePolicy(job.bot, job.args) }),
    ({ c, policy }, t, job) => {
      const score = (extra: string[]) => runFight(c, policy, job.charId, makeDeck(t.deck), t.enc, t.seed, [], Number(job.args.asc ?? 0), undefined, extra).score;
      const none = score([]);
      return job.relics.map(id => score([id]) - none);
    });
} else {
  // study.ts starts its own worker loop when a worker loads it
  const { ci95, mean, setupStudy, signed } = await import('./study.ts');
  const args: SimArgs = { nodes: '100', k: '1', chance: '10', ...Object.fromEntries(process.argv.slice(2).map(a => a.split('='))) };
  const { content: c } = await loadNodeContent();
  const charId = String(args.char), nDecks = Number(args.decks ?? 30);
  const relics = [...c.relics.values()].filter(r => !['starter', 'special'].includes(r.rarity) && (!r.pools?.length || r.pools.includes(charId)) && (r.triggers?.length || r.modifiers?.length)).map(r => r.id);
  const tasks: Task[] = [];
  for (const act of (args.acts ?? '2,3').split(',')) {
    const file = `sim-out/train-${charId}-act${act}.json`;
    if (!existsSync(file)) throw new Error(`${file} がありません（npm run sim:train -- char=${charId}）`);
    const d = JSON.parse(readFileSync(file, 'utf8')) as { decks: string[][]; y: number[] };
    // the better half: decks a run would really have by then (a relic does little for a deck that loses anyway)
    const good = d.decks.map((deck, i) => ({ deck, y: d.y[i] })).sort((a, b) => b.y - a.y).slice(0, d.decks.length >> 1);
    const { encs } = setupStudy(c, { ...args, act });
    for (let i = 0; i < nDecks; i++) for (const enc of encs) tasks.push({ deck: good[Math.floor((i + 0.5) * good.length / nDecks)].deck, enc, seed: 1000 * Number(act) + i });
  }
  const t0 = Date.now();
  const rows = await runParallel<Job, Task, number[]>(import.meta.url, { charId, bot: args.bot ?? 'honest', args, relics }, tasks, Number(args.workers ?? defaultWorkers()), progressLine('戦闘'));
  const out = relics.map((id, i) => ({ id, d: rows.map(r => r[i]) })).map(x => ({ id: x.id, v: mean(x.d), e: ci95(x.d) })).sort((a, b) => b.v - a.v);
  console.log(`${charId} · A${Number(args.asc ?? 0)} · ${tasks.length}戦ずつ · ${Math.round((Date.now() - t0) / 1000)}秒（戦果の伸び、HP換算）`);
  for (const x of out) console.log(`  ${signed(x.v)} ±${x.e.toFixed(1)}  ${c.relics.get(x.id)!.name}（${x.id}・${c.relics.get(x.id)!.rarity}）`);
  mkdirSync(new URL('./models/relics/', import.meta.url), { recursive: true });
  const saved: RelicValues = { char: charId, asc: Number(args.asc ?? 0), fights: tasks.length, values: Object.fromEntries(out.map(x => [x.id, Math.round(x.v * 10) / 10])) };
  writeFileSync(new URL(`./models/relics/${charId}.json`, import.meta.url), JSON.stringify(saved, null, 1));
}
