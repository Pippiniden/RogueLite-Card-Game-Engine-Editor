/* npm run sim:tier -- char=thief [decks=16 acts=1,2,3 asc=10 pool=all nodes=100 k=1 chance=10 workers=12 seed=1]
   Card tier list: what one more copy of each reward card is worth in good decks of each act.
   Good decks from the training data (sim-out/train-<char>-act<N>.json, npm run sim:train) fight the act's elites and bosses
   with the card added and with nothing added, same dice; value = fight.ts "score", in HP units.
   All cards sit in the same place of the deck, so they shuffle alike: the ± is for a card against the average card.
   Next to it, what the trained deck model says (its own balance and ascension, so older than the fights).
   Decks are not built around the card: cards that need a build look worse here than in a run that has it.
   Writes sim-out/tier-<char>.json. */
import { actCount } from '../../src/engine/run.ts';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';
import type { Content } from '../../src/engine/content.ts';
import { loadNodeContent } from '../node-content.ts';
import { predict, type DeckModel } from './deckmodel.ts';
import { makeDeck, runFight } from './fight.ts';
import { defaultWorkers, progressLine, runParallel, serveTasks } from './parallel.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import type { Policy } from './policy/types.ts';

interface Job { charId: string; bot: string; args: SimArgs; cards: string[]; asc: number }
interface Task { act: number; deck: string[]; enc: string; seed: number }

if (!isMainThread) {
  await serveTasks<Job, Task, number[], { c: Content; policy: Policy }>(
    async job => ({ c: (await loadNodeContent()).content, policy: makePolicy(job.bot, job.args) }),
    ({ c, policy }, t, job) => {
      const score = (extra: string[]) => runFight(c, policy, job.charId, makeDeck([...t.deck, ...extra]), t.enc, t.seed, [], job.asc).score;
      const none = score([]);
      return job.cards.map(id => score([id]) - none);
    });
} else {
  // study.ts starts its own worker loop when a worker loads it
  const { ci95, mean, setupStudy, signed } = await import('./study.ts');
  const args: SimArgs = { nodes: '100', k: '1', chance: '10', pool: 'all', ...Object.fromEntries(process.argv.slice(2).map(a => a.split('='))) };
  const { content: c } = await loadNodeContent();
  const charId = String(args.char), nDecks = Number(args.decks ?? 16), acts = (args.acts ?? '1,2,3'.slice(0, actCount(c) * 2 - 1)).split(',').map(Number);
  const cards = setupStudy(c, args).pool;
  const modelFile = new URL(`./models/${charId}.json`, import.meta.url);
  const model = existsSync(modelFile) ? JSON.parse(readFileSync(modelFile, 'utf8')) as DeckModel : null;
  const tasks: Task[] = [];
  const used = new Map<number, string[][]>();
  for (const act of acts) {
    const file = `sim-out/train-${charId}-act${act}.json`;
    if (!existsSync(file)) throw new Error(`${file} がありません（npm run sim:train -- char=${charId}）`);
    const d = JSON.parse(readFileSync(file, 'utf8')) as { decks: string[][]; y: number[] };
    const good = d.decks.map((deck, i) => ({ deck, y: d.y[i] })).sort((a, b) => b.y - a.y).slice(0, d.decks.length >> 1);
    const picked = Array.from({ length: nDecks }, (_, i) => good[Math.floor((i + 0.5) * good.length / nDecks)].deck);
    used.set(act, picked);
    const { encs } = setupStudy(c, { ...args, act: String(act) });
    picked.forEach((deck, i) => { for (const enc of encs) tasks.push({ act, deck, enc, seed: 1000 * act + i + 100000 * Number(args.seed ?? 1) }); });
  }
  const t0 = Date.now();
  const rows = await runParallel<Job, Task, number[]>(import.meta.url, { charId, bot: args.bot ?? 'honest', args, cards, asc: Number(args.asc ?? 10) }, tasks, Number(args.workers ?? defaultWorkers()), progressLine('戦闘'));
  const avg = rows.map(mean);
  // every act counts the same, however many encounters it has
  const byAct = (v: number[]) => acts.map(a => mean(v.filter((_, i) => tasks[i].act === a)));
  const out = cards.map((id, k) => {
    const d = rows.map(r => r[k]), per = byAct(d);
    const m = model ? acts.map(a => { const am = model.acts.find(x => x.act === a)!; return mean(used.get(a)!.map(x => predict(am, [...x, id]) - predict(am, x))); }) : null;
    return { id, name: c.cards.get(id)!.name, rarity: c.cards.get(id)!.rarity, value: mean(per), ci: ci95(d.map((x, i) => x - avg[i])), acts: per, model: m && mean(m), modelActs: m };
  }).sort((a, b) => b.value - a.value);
  console.log(`${charId} · ${tasks.length}戦ずつ · ${Math.round((Date.now() - t0) / 1000)}秒（1枚足したときの戦果の伸び、HP換算。幕ごと / 学習モデルの見立て）`);
  for (const x of out) console.log(`  ${signed(x.value)} ±${x.ci.toFixed(1)}  ${x.name}（${c.text.rarities[x.rarity] ?? x.rarity}） ${x.acts.map(v => signed(v)).join(' / ')}${x.model === null ? '' : `  モデル ${signed(x.model)}`}`);
  writeFileSync(`sim-out/tier-${charId}.json`, JSON.stringify(out, null, 1));
}
