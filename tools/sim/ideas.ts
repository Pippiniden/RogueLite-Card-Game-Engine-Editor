/* npm run sim:ideas -- char=thief asc=10 [acts=1,2,3 fights=40 only=id,id copies=3 model=<file> ideafile=<file> seed=1 workers=12]
   Deck ideas (tools/sim/ideas.json, docs/sim-design.md §10) put to the test: every idea's deck of an act fights that act's
   elites and bosses, next to the deck the trained model rates highest with the same number of cards and no more
   commons / uncommons / rares than the idea has. Same dice, compared fight by fight; ± is the 95% interval.
   The fights are the ones of sim:enc (starting deck + cards, full HP, no potions, starting relics).
   ideafile= reads the ideas from another file (from the repository root); an idea with no deck for an act sits that act out.
   Writes sim-out/ideas-<char>.json. The ideas are guesses: only what wins here is worth teaching (sim:train ideas=…). */
import { actCount } from '../../src/engine/run.ts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadNodeContent } from '../node-content.ts';
import type { Content } from '../../src/engine/content.ts';
import { predict, type ActModel } from './deckmodel.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { loadModel } from './policy/model.ts';

export interface DeckIdea {
  id: string; name: string; plan: string; when: string;
  core: string[]; support: string[]; avoid: string[];
  /** act → cards on top of the starting deck by that act's boss ("id*count") */
  acts: Record<string, string[]>;
}

const expand = (list: string[]) => list.flatMap(x => { const [id, n] = x.split('*'); return Array<string>(Number(n ?? 1)).fill(id); });

/** the character's ideas with the card lists written out; only= narrows them to some ids, file= reads another file than ideas.json */
export function loadIdeas(c: Content, char: string, only?: string, file = 'tools/sim/ideas.json'): { idea: DeckIdea; cards: (act: number) => string[] }[] {
  const all = (JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')) as Record<string, DeckIdea[]>)[char] ?? [];
  const want = only?.split(',');
  for (const id of want ?? []) if (!all.some(x => x.id === id)) throw new Error(`${file}: ${char} に案 ${id} はありません（${all.map(x => x.id).join(' / ') || 'なし'}）`);
  for (const x of all) for (const id of [...x.core, ...x.support, ...x.avoid, ...Object.values(x.acts).flatMap(expand)]) if (!c.cards.has(id)) throw new Error(`${file}: ${char}/${x.id} のカード ${id} はありません`);
  return all.filter(x => !want || want.includes(x.id)).map(idea => ({ idea, cards: act => expand(idea.acts[act] ?? []) }));
}

/** the added cards the model likes best: `size` cards, at most `limit` per rarity and `copies` per card (greedy, then swaps) */
function modelDeck(c: Content, m: ActModel, start: string[], pool: string[], size: number, limit: Record<string, number>, copies: number): string[] {
  const rarity = (id: string) => c.cards.get(id)!.rarity;
  const ok = (d: string[], id: string) => d.filter(x => x === id).length < copies && d.filter(x => rarity(x) === rarity(id)).length < (limit[rarity(id)] ?? 0);
  const value = (d: string[]) => predict(m, [...start, ...d]);
  const best = (d: string[]) => pool.filter(id => ok(d, id)).map(id => ({ id, v: value([...d, id]) })).sort((a, b) => b.v - a.v)[0];
  let deck: string[] = [];
  while (deck.length < size) { const b = best(deck); if (!b) break; deck.push(b.id); }
  for (let better = true; better;) {
    better = false;
    for (let i = 0; i < deck.length; i++) {
      const rest = deck.filter((_, j) => j !== i), b = best(rest);
      if (b && b.v > value(deck) + 1e-6) { deck = [...rest, b.id]; better = true; }
    }
  }
  return deck;
}

// train.ts only reads the ideas from here
if (process.argv[1]?.endsWith('ideas.ts')) {
  const { ci95, mean, runDecks, setupStudy, signed } = await import('./study.ts');
  const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
  const { content: c } = await loadNodeContent();
  const char = String(args.char), only = args.only;
  delete args.only; // setupStudy would narrow the card pool with it
  const all = loadIdeas(c, char, only, args.ideafile), model = loadModel(char, args.model);
  if (!all.length) throw new Error(`${char} の案がありません`);
  if (!model) throw new Error(`${char} のモデルがありません（npm run sim:train -- char=${char}）`);
  const names = (d: string[]) => [...new Set(d)].map(id => c.cards.get(id)!.name + (d.filter(x => x === id).length > 1 ? `×${d.filter(x => x === id).length}` : '')).join('、');
  const save: unknown[] = [];
  for (const act of (args.acts ?? '1,2,3'.slice(0, actCount(c) * 2 - 1)).split(',').map(Number)) {
    const s = setupStudy(c, { ...args, act: String(act), fights: args.fights ?? '40' });
    const m = model.acts.find(x => x.act === act)!, ideas = all.filter(x => x.cards(act).length);
    if (!ideas.length) continue;
    const decks: string[][] = [];
    for (const x of ideas) {
      const mine = x.cards(act), limit: Record<string, number> = {};
      for (const id of mine) { const r = c.cards.get(id)!.rarity; limit[r] = (limit[r] ?? 0) + 1; }
      decks.push(mine, modelDeck(c, m, s.ch.deck, s.pool, mine.length, limit, Number(args.copies ?? 3)));
    }
    const t0 = Date.now();
    const res = await runDecks(s, decks.map(d => [...s.ch.deck, ...d]), decks.map(() => []));
    const of = (d: number, k: 'score' | 'won', pool?: string) => s.encs.filter(e => !pool || c.encounters.get(e)!.pool === pool).flatMap(e => res.get(`${d}|${e}`)![k]);
    const pc = (d: number, pool: string) => `${(mean(of(d, 'won', pool)) * 100).toFixed(0)}%`.padStart(4);
    console.log(`\n■ 第${act}幕（初期デッキ＋${decks[0].length}枚）· ${s.encs.length}遭遇×${s.fights}戦${args.asc ? ` · A${args.asc}` : ''} · ${makePolicy(s.bot, args).name} · ${Math.round((Date.now() - t0) / 1000)}秒`);
    ideas.forEach((x, i) => {
      const a = 2 * i, b = a + 1;
      const d = of(a, 'score').map((v, j) => v - of(b, 'score')[j]), w = of(a, 'won').map((v, j) => v - of(b, 'won')[j]);
      console.log(`  ${x.idea.name}（${x.idea.id}）: 戦果 ${mean(of(a, 'score')).toFixed(1)} · エリート ${pc(a, 'elite')} · ボス ${pc(a, 'boss')} · モデルのデッキとの差 ${signed(mean(d))} ±${ci95(d).toFixed(1)}${Math.abs(mean(d)) > ci95(d) ? (mean(d) > 0 ? ' ← 勝ち' : ' ← 負け') : ''}（勝率 ${signed(mean(w) * 100)} ±${(ci95(w) * 100).toFixed(1)}） · モデルの見立て ${predict(m, [...s.ch.deck, ...decks[a]]).toFixed(1)}`);
      console.log(`    比べた相手: 戦果 ${mean(of(b, 'score')).toFixed(1)} · エリート ${pc(b, 'elite')} · ボス ${pc(b, 'boss')} · モデルの見立て ${predict(m, [...s.ch.deck, ...decks[b]]).toFixed(1)} · ${names(decks[b])}`);
      save.push({ act, id: x.idea.id, cards: decks[a], score: mean(of(a, 'score')), elite: mean(of(a, 'won', 'elite')), boss: mean(of(a, 'won', 'boss')), diff: mean(d), ci: ci95(d), rival: decks[b], rivalScore: mean(of(b, 'score')), rivalElite: mean(of(b, 'won', 'elite')), rivalBoss: mean(of(b, 'won', 'boss')) });
    });
  }
  mkdirSync(new URL('../../sim-out/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`../../sim-out/ideas-${char}.json`, import.meta.url), JSON.stringify(save, null, 1));
  console.log(`\n保存: sim-out/ideas-${char}.json`);
}
