/* npm run sim:enc -- char=thief deck="blade_dance*2,envenom+" pool=boss fights=200 bot=honest [track=knife,envenom]
   Encounter simulator (docs/sim-design.md §5): a fixed deck fights the chosen encounters many times, full HP, no potions.
   It separates "can the bot pilot this deck" from "does the bot build this deck".
   - deck:  cards added to the character's starting deck: id, id*count, id+ (upgraded); several decks with ';',
            each optionally named "name:cards" (an empty list = the starting deck alone)
   - enc:   encounter ids separated by ',' — or pool=boss|elite|normal (with act=1..3 to narrow)
   - asc:   ascension level (enemy HP / damage, asc in expressions)
   - origin: origin whose relics are added (origins.json)
   - track: card ids whose plays per fight are counted
   Fight i uses the same dice for every deck and bot (paired comparison). */
import { isMainThread } from 'node:worker_threads';
import { loadNodeContent } from '../node-content.ts';
import type { Content } from '../../src/engine/content.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import type { Policy } from './policy/types.ts';
import { makeDeck, runFight } from './fight.ts';
import { runParallel, serveTasks, defaultWorkers, progressLine } from './parallel.ts';

interface DeckSpec { name: string; cards: string[] }
interface Task { deck: number; enc: string; from: number; to: number }
interface Tally { deck: number; enc: string; n: number; won: number; hpLoss: number; turns: number; capped: number; plays: Record<string, number> }
interface Job { charId: string; bot: string; args: SimArgs; decks: DeckSpec[]; seed: number; track: string[] }

function parseDecks(s: string): DeckSpec[] {
  return s.split(';').map((part, i) => {
    const [name, list] = part.includes(':') ? part.split(':') : [`deck${i + 1}`, part];
    const cards = list.split(',').map(x => x.trim()).filter(Boolean).flatMap(x => {
      const [id, n] = x.split('*');
      return Array(Number(n ?? 1)).fill(id);
    });
    return { name: name.trim(), cards };
  });
}

if (!isMainThread) {
  await serveTasks<Job, Task, Tally, { c: Content; policy: Policy }>(
    async job => ({ c: (await loadNodeContent()).content, policy: makePolicy(job.bot, job.args) }),
    ({ c, policy }, t, job) => {
      const deck = makeDeck([...c.characters.get(job.charId)!.deck, ...job.decks[t.deck].cards]);
      const tally: Tally = { deck: t.deck, enc: t.enc, n: 0, won: 0, hpLoss: 0, turns: 0, capped: 0, plays: {} };
      for (let i = t.from; i < t.to; i++) {
        const f = runFight(c, policy, job.charId, deck, t.enc, job.seed + i, job.track, Number(job.args.asc ?? 0), job.args.origin ? String(job.args.origin) : undefined);
        tally.n++; tally.won += +f.won; tally.capped += +f.capped; tally.hpLoss += f.hpLoss; tally.turns += f.turns;
        for (const [id, v] of Object.entries(f.plays)) tally.plays[id] = (tally.plays[id] ?? 0) + v;
      }
      return tally;
    });
} else {
  const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
  const { content: c } = await loadNodeContent();
  const charId = String(args.char ?? [...c.characters.keys()][0]);
  if (!c.characters.has(charId)) throw new Error(`char=${charId} はありません`);
  const decks = parseDecks(args.deck ?? '');
  for (const d of decks) for (const id of d.cards) if (!c.cards.has(id.replace(/\+$/, ''))) throw new Error(`カード ${id} はありません`);
  const act = args.act ? Number(args.act) : undefined;
  const encs = args.enc ? args.enc.split(',') : [...c.encounters.values()]
    .filter(e => e.pool === (args.pool ?? 'boss') && (act === undefined || !e.acts?.length || e.acts.includes(act))).map(e => e.id);
  for (const e of encs) if (!c.encounters.has(e)) throw new Error(`遭遇 ${e} はありません`);
  const FIGHTS = Number(args.fights ?? 200);
  const bot = String(args.bot ?? 'honest');
  const job: Job = { charId, bot, args, decks, seed: Number(args.seed ?? 1), track: args.track ? args.track.split(',') : [] };
  // chunks of 25 fights, so slow decks / encounters spread over the workers
  const tasks: Task[] = [];
  for (let d = 0; d < decks.length; d++) for (const enc of encs) for (let f = 0; f < FIGHTS; f += 25) tasks.push({ deck: d, enc, from: f, to: Math.min(FIGHTS, f + 25) });
  const WORKERS = Number(args.workers ?? defaultWorkers());
  const t0 = Date.now();
  const out = await runParallel<Job, Task, Tally>(import.meta.url, job, tasks, WORKERS, progressLine('戦闘のまとまり'));

  // merge chunks → one row per deck × encounter
  const rows = new Map<string, Tally>();
  for (const t of out) {
    const k = `${t.deck}|${t.enc}`;
    const r = rows.get(k) ?? { deck: t.deck, enc: t.enc, n: 0, won: 0, hpLoss: 0, turns: 0, capped: 0, plays: {} };
    r.n += t.n; r.won += t.won; r.hpLoss += t.hpLoss; r.turns += t.turns; r.capped += t.capped;
    for (const [id, v] of Object.entries(t.plays)) r.plays[id] = (r.plays[id] ?? 0) + v;
    rows.set(k, r);
  }
  const policyName = makePolicy(bot, args).name;
  console.log(`${charId} · ${policyName} · 各${FIGHTS}戦 · HP${c.characters.get(charId)!.hp}満タン・ポーションなし${args.asc && args.asc !== '0' ? ` · A${args.asc}` : ''}（${Date.now() - t0}ms · ${Math.min(WORKERS, tasks.length)}並列）`);
  for (let d = 0; d < decks.length; d++) {
    console.log(`\n■ ${decks[d].name}（初期デッキ＋${decks[d].cards.length}枚${decks[d].cards.length ? '：' + decks[d].cards.join(' ') : ''}）`);
    let tw = 0, tn = 0;
    for (const enc of encs) {
      const r = rows.get(`${d}|${enc}`)!;
      tw += r.won; tn += r.n;
      const plays = job.track.map(id => `${id} ${(r.plays[id] ?? 0) / r.n >= 10 ? ((r.plays[id] ?? 0) / r.n).toFixed(0) : ((r.plays[id] ?? 0) / r.n).toFixed(1)}`).join(' ');
      console.log(`  ${enc.padEnd(16)} 勝率 ${(r.won / r.n * 100).toFixed(0).padStart(3)}% · HP損失 ${(r.hpLoss / r.n).toFixed(1).padStart(5)} · ${(r.turns / r.n).toFixed(1)}ターン${r.capped ? ` · ⚠打ち切り${r.capped}` : ''}${plays ? ' · 1戦あたり使用 ' + plays : ''}`);
    }
    console.log(`  合計 勝率 ${(tw / tn * 100).toFixed(1)}%`);
  }
}
