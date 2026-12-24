/* Shared parts of the card studies (cards.ts = one card alone, pairs.ts = two cards together).
   Every deck is "base + some slots"; decks that differ only in what sits in a slot shuffle the same way, and fight i of an
   encounter uses the same dice for every deck, so two decks are compared fight by fight (paired comparison).
   asc=<level> fights on that ascension (enemy HP / damage / moves; still full HP, no potions, starting relics). Default 0.
   This file is also the worker for runDecks (worker threads load it directly). */
import { isMainThread } from 'node:worker_threads';
import type { Content } from '../../src/engine/content.ts';
import type { CharacterDef } from '../../src/engine/types.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import type { Policy } from './policy/types.ts';
import { makeDeck, runFight } from './fight.ts';
import { runParallel, serveTasks, defaultWorkers, progressLine } from './parallel.ts';

interface Job { charId: string; bot: string; args: SimArgs; decks: string[][]; track: string[][]; seed: number }
interface Task { deck: number; enc: string; from: number; to: number }
interface Chunk { deck: number; enc: string; from: number; hp: number[]; score: number[]; won: number[]; plays: Record<string, number>; capped: number }

/** one deck × encounter: per-fight arrays in fight order (plays = total plays of each tracked card over all fights) */
export interface Series { hp: number[]; score: number[]; won: number[]; plays: Record<string, number>; capped: number }

if (!isMainThread) {
  await serveTasks<Job, Task, Chunk, { c: Content; policy: Policy }>(
    async job => ({ c: (await (await import('../node-content.ts')).loadNodeContent()).content, policy: makePolicy(job.bot, job.args) }),
    ({ c, policy }, t, job) => {
      const deck = makeDeck(job.decks[t.deck]);
      const track = job.track[t.deck];
      const r: Chunk = { deck: t.deck, enc: t.enc, from: t.from, hp: [], score: [], won: [], plays: {}, capped: 0 };
      for (let i = t.from; i < t.to; i++) {
        const f = runFight(c, policy, job.charId, deck, t.enc, job.seed + i, track, Number(job.args.asc ?? 0));
        r.hp.push(f.hpLoss); r.score.push(f.score); r.won.push(+f.won); r.capped += +f.capped;
        for (const id of track) r.plays[id] = (r.plays[id] ?? 0) + (f.plays[id] ?? 0);
      }
      return r;
    });
}

export interface Study {
  args: SimArgs; c: Content; charId: string; ch: CharacterDef; act: number; fights: number; bot: string; up: boolean;
  /** the character's reward pool (narrowed by only=) */
  pool: string[]; filler: string; base: string[]; encs: string[]; seed: number;
}

/** reads the arguments shared by the card studies */
export function setupStudy(c: Content, args: SimArgs): Study {
  const charId = String(args.char ?? [...c.characters.keys()][0]);
  const ch = c.characters.get(charId);
  if (!ch) throw new Error(`char=${charId} はありません`);
  const act = Number(args.act ?? 1);
  // the reward pool, as rollCardIds draws it (own pools, or colorless too with pool=all)
  const pools = args.pool === 'all' ? ch.cardPools ?? [charId] : (ch.cardPools ?? [charId]).filter(p => p !== 'colorless');
  let pool = [...c.cards.values()].filter(d => d.pools?.some(p => pools.includes(p)) && !['starter', 'special'].includes(d.rarity)).map(d => d.id);
  // only=id,id… narrows the study to some cards
  if (args.only) { const keep = new Set(args.only.split(',')); pool = pool.filter(id => keep.has(id)); }
  const filler = args.filler ?? ch.deck.find(id => c.cards.get(id)?.type === 'attack') ?? ch.deck[0];
  const base = [...ch.deck, ...(args.base ? args.base.split(',').flatMap(x => { const [id, n] = x.split('*'); return Array(Number(n ?? 1)).fill(id); }) : [])];
  const encs = args.enc ? args.enc.split(',') : [...c.encounters.values()]
    .filter(e => e.pool !== 'normal' && (!e.acts?.length || e.acts.includes(act))).map(e => e.id);
  for (const id of [...base, filler]) if (!c.cards.has(id.replace(/\+$/, ''))) throw new Error(`カード ${id} はありません`);
  for (const e of encs) if (!c.encounters.has(e)) throw new Error(`遭遇 ${e} はありません`);
  return { args, c, charId, ch, act, fights: Number(args.fights ?? 100), bot: String(args.bot ?? 'honest'), up: args.up === '1', pool, filler, base, encs, seed: Number(args.seed ?? 1) };
}

/** fights every deck against every encounter; result key `${deck}|${enc}` */
export async function runDecks(s: Study, decks: string[][], track: string[][]): Promise<Map<string, Series>> {
  const job: Job = { charId: s.charId, bot: s.bot, args: s.args, decks, track, seed: s.seed };
  const tasks: Task[] = [];
  for (let d = 0; d < decks.length; d++) for (const enc of s.encs) for (let f = 0; f < s.fights; f += 20) tasks.push({ deck: d, enc, from: f, to: Math.min(s.fights, f + 20) });
  const chunks = await runParallel<Job, Task, Chunk>(import.meta.url, job, tasks, Number(s.args.workers ?? defaultWorkers()), progressLine('戦闘のまとまり'));
  const res = new Map<string, Series>();
  for (const ch of chunks) {
    const k = `${ch.deck}|${ch.enc}`;
    const r = res.get(k) ?? { hp: Array(s.fights), score: Array(s.fights), won: Array(s.fights), plays: {}, capped: 0 };
    ch.hp.forEach((v, j) => { r.hp[ch.from + j] = v; r.score[ch.from + j] = ch.score[j]; r.won[ch.from + j] = ch.won[j]; });
    for (const [id, v] of Object.entries(ch.plays)) r.plays[id] = (r.plays[id] ?? 0) + v;
    r.capped += ch.capped;
    res.set(k, r);
  }
  return res;
}

/** plays of a card per fight, over the given encounters of one deck */
export const playsPerFight = (res: Map<string, Series>, deck: number, encs: string[], id: string, fights: number) =>
  encs.reduce((t, e) => t + (res.get(`${deck}|${e}`)!.plays[id] ?? 0), 0) / (encs.length * fights);
export const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
/** half-width of the 95% interval of the mean */
export const ci95 = (a: number[]) => { const m = mean(a); return 1.96 * Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); };
export const signed = (v: number, digits = 1) => (v >= 0 ? '+' : '') + v.toFixed(digits);
/** "knight +3 witch -1 …" */
export const perEncText = (encs: string[], per: Record<string, number>) => encs.map(e => `${e.replace(/^[a-z]\d?_/, '')} ${signed(per[e], 0)}`).join(' ');
