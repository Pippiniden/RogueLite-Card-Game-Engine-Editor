/* npm run sim:train -- char=thief [acts=1,2,3 decks=600 fights=4 bot=honest asc=0 refit=1 fresh=1 name=<char> ideas=id,id|all around=40]
   Trains the deck model (deckmodel.ts) the model pick policy uses (policy/model.ts, pick=model).
   For each act: random decks of a size that act sees (starting deck, a few starters removed, cards added — often
   cards linked to ones already added, so builds and multiple copies show up) fight the act's elites and bosses
   `fights` times each; the mean score per deck is the target. Fight i uses the same dice for every deck.
   600 decks are enough: with more, the fit and the card ranking barely move (docs/sim-design.md §10).
   The raw results are kept in sim-out/train-<char>-act<n>.json with a fingerprint of the content they were fought on.
   The next run fights again only what changed: the decks holding a card whose definition changed (names and
   texts aside), new decks for cards new to the pool, and drops the decks holding cards that are gone. Anything else
   changed (enemies, statuses, relics, the character, rules, fights=, bot=, asc=) fights everything again.
   asc=10 trains on ascension 10 fights; data and models of different ascensions are never mixed.
   ideas=… adds decks close to the deck ideas of tools/sim/ideas.json: `around` per idea and act, the idea's deck itself and
   copies with 1–3 of its cards swapped for others. Random decks hold few finished builds, so what a build is worth once it
   comes together is hard to learn from them alone. Kept in sim-out/train-<char>-ideas-act<n>.json. Leave ideas= out = not used.
   ideafile=<file> takes them from another file (same form, from the repository root).
   Changes in engine or plugin code cannot be seen: fresh=1 fights everything again. refit=1 only fits again.
   The model goes to tools/sim/models/<char>.json. name=x keeps everything apart (sim-out/train-x-act<n>.json, sim-out/model-x.json):
   a trial, to compare with the saved model (sim … model=sim-out/model-x.json) before replacing it. */
import { actCount } from '../../src/engine/run.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadNodeContent } from '../node-content.ts';
import { Rng } from '../../src/engine/rng.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { findLinks } from './links.ts';
import { loadIdeas } from './ideas.ts';
import { setupStudy, runDecks, mean } from './study.ts';
import { counts, cvR2, featureValue, ridge, toActModel, predict, type ActModel, type DeckModel, type Feature } from './deckmodel.ts';
const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
const { content: c } = await loadNodeContent();
const acts = (args.acts ?? '1,2,3'.slice(0, actCount(c) * 2 - 1)).split(',').map(Number);
const DECKS = Number(args.decks ?? 600);
const ASC = Number(args.asc ?? 0);
const name = (id: string) => c.cards.get(id)?.name ?? id;

// cards added and starters removed, by act (about what a run has by that act's boss)
const ADD: Record<number, [number, number]> = { 1: [0, 9], 2: [4, 16], 3: [8, 22] };
const REMOVE: Record<number, number> = { 1: 1, 2: 2, 3: 3 };
const RARITY: [string, number][] = [['common', 50], ['uncommon', 35], ['rare', 15]];


/** what the training data was fought on: a hash per card (names, texts and art left out) and one for the rest */
interface Fingerprint { cards: Record<string, string>; rest: string; setup: string }
interface TrainData { decks: string[][]; y: number[]; fp?: Fingerprint; gen?: number }
const COSMETIC = new Set(['name', 'text', 'art', 'codex', 'flavor', 'description', 'sfx', 'vfx', 'icon', 'image']);
const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter(k => !COSMETIC.has(k)).sort().map(k => `${k}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
};
const hash = (v: unknown) => createHash('sha1').update(stable(v)).digest('hex').slice(0, 12);
function fingerprint(charId: string, encs: string[], fights: number, bot: string, tracked: string[]): Fingerprint {
  const cards = Object.fromEntries(tracked.map(id => [id, hash(c.cards.get(id))]));
  // everything else a fight can touch: other cards (tokens, statuses made by cards), statuses, relics, enemies, rules…
  const rest = hash([
    [...c.cards].filter(([id]) => !cards[id]).sort(), [...c.statuses].sort(), [...c.relics].sort(), [...c.enemies].sort(),
    encs.map(e => c.encounters.get(e)), c.characters.get(charId), c.rules, [...c.orbs].sort(), c.plugins,
  ]);
  // only what differs from the defaults goes in, so data from before these were tracked stays valid
  const optional: Record<string, string | number> = ASC ? { asc: ASC } : {};
  for (const k of ['nodes', 'k', 'chance']) if (args[k]) optional[k] = args[k];
  return { cards, rest, setup: hash({ encs, fights, bot, ...optional }) };
}

/** where the model goes (from the repository root) */
const modelFile = (char: string) => args.name ? `sim-out/model-${args.name}.json` : `tools/sim/models/${char}.json`;
const models: ActModel[] = [];
if (args.acts) {
  // training some acts only keeps the other acts of the saved model: they must be from the same ascension
  const f = new URL(`../../${modelFile(String(args.char))}`, import.meta.url);
  const other = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as DeckModel).acts.find(m => !acts.includes(m.act) && (m.asc ?? 0) !== ASC) : undefined;
  if (other) throw new Error(`保存済みのモデルの第${other.act}幕はアセンション${other.asc ?? 0}です。acts= を付けずに全部の幕を asc=${ASC} で学習してください`);
}
let charId = '', botName = '';
for (const act of acts) {
  const s = setupStudy(c, { ...args, act: String(act), fights: args.fights ?? '4' });
  charId = s.charId; botName = makePolicy(s.bot, args).name;
  const pool = s.pool;
  const links = findLinks(c, pool);
  const linked = new Map<string, string[]>(pool.map(id => [id, links.filter(l => l.a === id || l.b === id).map(l => (l.a === id ? l.b : l.a))]));
  const file = new URL(`../../sim-out/train-${args.name ?? s.charId}-act${act}.json`, import.meta.url);
  const t0 = Date.now();
  const fp = fingerprint(s.charId, s.encs, s.fights, botName, [...new Set([...pool, ...s.ch.deck])]);
  const old: TrainData | null = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  let data: TrainData;
  if (args.refit === '1' && old) {
    if (old.fp && old.fp.setup !== fp.setup) throw new Error(`第${act}幕の学習データは、別のアセンション（または戦闘数・ボット・遭遇）で戦ったものです。同じ指定で refit=1 するか、refit なしで学習し直してください`);
    data = old;
  }
  else {
    const byRarity = (r: string) => pool.filter(id => c.cards.get(id)!.rarity === r);
    const genDecks = (n: number, salt: number, must: string[] = []) => {
      const rng = new Rng(Number(args.seed ?? 1) * 7919 + act + salt * 104729);
      return Array.from({ length: n }, () => {
        const deck = [...s.ch.deck];
        for (let r = rng.int(0, REMOVE[act] ?? 2); r > 0; r--) deck.splice(rng.int(0, deck.length - 1), 1);
        // decks made for new cards hold at least one of them
        const added: string[] = must.length ? [rng.pick(must)] : [];
        for (let k = rng.int(...(ADD[act] ?? [4, 16])); k > 0; k--) {
          const roll = rng.next();
          let id: string | undefined;
          if (added.length && roll < 0.15) id = rng.pick(added);                       // another copy
          else if (added.length && roll < 0.5) {                                        // a partner of something added
            const partners = [...new Set(added.flatMap(x => linked.get(x) ?? []))];
            if (partners.length) id = rng.pick(partners);
          }
          if (!id) { const r = rng.weighted(RARITY, ([, w]) => w)![0]; const cands = byRarity(r); id = rng.pick(cands.length ? cands : pool); }
          added.push(id);
        }
        return rng.shuffle([...deck, ...added]);
      });
    };
    const base = (x: string) => x.replace(/\+$/, '');
    let decks: string[][], y: number[], redo: number[], why: string;
    if (!old || args.fresh === '1') {
      decks = genDecks(DECKS, 0); y = Array(DECKS).fill(NaN); redo = decks.map((_, i) => i);
      why = old ? 'fresh=1：全部戦い直す' : '初回';
    } else {
      // files from before fingerprints: taken as fought on the current content
      const ofp = old.fp ?? fp;
      decks = old.decks; y = old.y;
      const notes: string[] = [];
      if (!old.fp) notes.push('前回の指紋なし（今の内容で戦ったものとみなす）');
      // cards gone from the content or the pool: drop their decks
      const gone = Object.keys(ofp.cards).filter(id => !fp.cards[id]);
      if (gone.length) {
        const keep = decks.map((d, i) => i).filter(i => !decks[i].some(x => gone.includes(base(x))));
        notes.push(`なくなったカード ${gone.map(name).join('、')}：${decks.length - keep.length}デッキを捨てる`);
        decks = keep.map(i => decks[i]); y = keep.map(i => y[i]);
      }
      // keep at most DECKS (the oldest go first), leaving room for new cards' decks
      const fresh = Object.keys(fp.cards).filter(id => !ofp.cards[id] && pool.includes(id));
      const extra = fresh.length ? Math.ceil(DECKS / 4) : 0;
      const cut = Math.max(0, decks.length + extra - DECKS);
      if (cut) { decks = decks.slice(cut); y = y.slice(cut); }
      const salt = (old.gen ?? 0) + 1;
      const more = [...genDecks(extra, salt, fresh), ...genDecks(Math.max(0, DECKS - decks.length - extra), salt + 1000)];
      if (fresh.length) notes.push(`新しいカード ${fresh.map(name).join('、')}：新しいデッキ ${more.length}`);
      else if (more.length) notes.push(`デッキを ${DECKS} まで足す：${more.length}`);
      decks = [...decks, ...more]; y = [...y, ...more.map(() => NaN)];
      const all = ofp.rest !== fp.rest || ofp.setup !== fp.setup;
      const changed = Object.keys(fp.cards).filter(id => ofp.cards[id] && ofp.cards[id] !== fp.cards[id]);
      if (all) notes.push('カード以外（敵・遭遇・状態・レリック・キャラ・ルール・戦闘数・ボット）が変わった：全部戦い直す');
      else if (changed.length) notes.push(`変わったカード ${changed.map(name).join('、')}`);
      redo = decks.map((_, i) => i).filter(i => all || Number.isNaN(y[i]) || decks[i].some(x => changed.includes(base(x))));
      why = notes.join(' · ') || '変更なし';
    }
    console.log(`\n第${act}幕：${why} → ${redo.length}／${decks.length}デッキを戦わせる`);
    if (redo.length) {
      const res = await runDecks(s, redo.map(i => decks[i]), redo.map(() => []));
      redo.forEach((i, k) => (y[i] = mean(s.encs.flatMap(e => res.get(`${k}|${e}`)!.score))));
    }
    data = { decks, y, fp, gen: (old && args.fresh !== '1' ? (old.gen ?? 0) + 1 : 0) };
    mkdirSync(new URL('../../sim-out/', import.meta.url), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
  }

  // decks around the ideas: fought again only when the content or the deck itself changed
  if (args.ideas) {
    const rng = new Rng(Number(args.seed ?? 1) * 7919 + act + 15485863);
    const anyCard = () => { const r = rng.weighted(RARITY, ([, w]) => w)![0]; const of = pool.filter(id => c.cards.get(id)!.rarity === r); return rng.pick(of.length ? of : pool); };
    const near: string[][] = [];
    for (const x of loadIdeas(c, s.charId, args.ideas === 'all' ? undefined : args.ideas, args.ideafile).filter(x => x.cards(act).length)) for (let i = 0; i < Number(args.around ?? 40); i++) {
      const deck = [...s.ch.deck], added = x.cards(act);
      if (i) {
        for (let r = rng.int(0, REMOVE[act] ?? 2); r > 0; r--) deck.splice(rng.int(0, deck.length - 1), 1);
        for (let k = rng.int(1, 3); k > 0; k--) added[rng.int(0, added.length - 1)] = anyCard();
      }
      near.push(rng.shuffle([...deck, ...added]));
    }
    const nearFile = new URL(`../../sim-out/train-${args.name ?? s.charId}-ideas-act${act}.json`, import.meta.url);
    const was: TrainData | null = existsSync(nearFile) && args.fresh !== '1' ? JSON.parse(readFileSync(nearFile, 'utf8')) : null;
    const known = new Map(was && stable(was.fp) === stable(fp) ? was.decks.map((d, i) => [d.join(), was.y[i]]) : []);
    const y = near.map(d => known.get(d.join()) ?? NaN), redo = near.map((_, i) => i).filter(i => Number.isNaN(y[i]));
    console.log(`  完成形デッキの案のまわり：${redo.length}／${near.length}デッキを戦わせる`);
    if (redo.length) {
      const res = await runDecks(s, redo.map(i => near[i]), redo.map(() => []));
      redo.forEach((i, k) => (y[i] = mean(s.encs.flatMap(e => res.get(`${k}|${e}`)!.score))));
    }
    writeFileSync(nearFile, JSON.stringify({ decks: near, y, fp }));
    // the cross-validation folds go by index, so every fold gets some of both kinds
    data = { ...data, decks: [...data.decks, ...near], y: [...data.y, ...y] };
  }

  // features: every card seen (linear + square), linked pairs, size²; then the pairs that best explain what is left
  const seen = [...new Set(data.decks.flat().map(x => x.replace(/\+$/, '')))];
  const N = data.decks.map(counts);
  const build = (feats: Feature[]) => data.decks.map((d, i) => feats.map(f => featureValue(f, N[i], d.length)));
  let feats: Feature[] = [
    ...seen.map(id => ({ kind: 'w', id }) as Feature),
    ...seen.filter(id => pool.includes(id)).map(id => ({ kind: 'q', id }) as Feature),
    ...links.map(l => ({ kind: 'p', a: l.a, b: l.b }) as Feature),
    { kind: 'size2' },
  ];
  const LAMBDAS = [1, 3, 10, 30, 100, 300];
  const fit = (fs: Feature[]) => {
    const X = build(fs);
    let best = { lambda: LAMBDAS[0], r2: -Infinity };
    for (const lambda of LAMBDAS) { const r2 = cvR2(X, data.y, lambda); if (r2 > best.r2) best = { lambda, r2 }; }
    return { X, ...best, beta: ridge(X, data.y, best.lambda) };
  };
  let f1 = fit(feats);
  const resid = data.y.map((v, i) => v - f1.beta[0] - f1.X[i].reduce((s2, x, j) => s2 + x * f1.beta[j + 1], 0));
  const have = new Set(links.map(l => [l.a, l.b].sort().join('|')));
  const cand: { a: string; b: string; corr: number }[] = [];
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
    const a = pool[i], b = pool[j];
    if (have.has([a, b].sort().join('|'))) continue;
    const x = N.map(n => (n.get(a) ?? 0) * (n.get(b) ?? 0));
    if (x.filter(v => v > 0).length < 25) continue;
    const mx = mean(x), mr = mean(resid);
    let sxy = 0, sxx = 0, syy = 0;
    x.forEach((v, k) => { sxy += (v - mx) * (resid[k] - mr); sxx += (v - mx) ** 2; syy += (resid[k] - mr) ** 2; });
    cand.push({ a, b, corr: sxy / Math.sqrt(sxx * syy || 1) });
  }
  cand.sort((p, q) => Math.abs(q.corr) - Math.abs(p.corr));
  const extra = cand.slice(0, Number(args.extraPairs ?? 30)).map(p => ({ kind: 'p', a: p.a, b: p.b }) as Feature);
  const f2 = fit([...feats, ...extra]);
  if (f2.r2 > f1.r2) { feats = [...feats, ...extra]; f1 = f2; }
  const m: ActModel = { ...toActModel(act, feats, f1.beta, f1.r2, f1.lambda, data.decks.length), ...(ASC ? { asc: ASC } : {}) };
  models.push(m);

  // report: fit quality, the card weights and the strongest pairs
  console.log(`\n■ 第${act}幕（${s.encs.join(' ')}）· ${data.decks.length}デッキ×${s.encs.length}遭遇×${s.fights}戦${ASC ? ` · A${ASC}` : ''} · 交差検証R² ${f1.r2.toFixed(2)}（λ=${f1.lambda}）· ${Math.round((Date.now() - t0) / 1000)}秒`);
  const base = predict(m, s.ch.deck);
  const one = pool.map(id => ({ id, v: predict(m, [...s.ch.deck, id]) - base, two: predict(m, [...s.ch.deck, id, id]) - predict(m, [...s.ch.deck, id]) })).sort((p, q) => q.v - p.v);
  console.log(`  初期デッキの予測 ${base.toFixed(1)}。初期デッキに足したときの伸び（2枚目の伸び）:`);
  console.log('  ' + one.map(o => `${name(o.id)} ${o.v >= 0 ? '+' : ''}${o.v.toFixed(1)}(${o.two >= 0 ? '+' : ''}${o.two.toFixed(1)})`).join('  '));
  const strong = [...m.pairs].sort((p, q) => Math.abs(q[2]) - Math.abs(p[2])).slice(0, 10);
  console.log('  相性の大きい組: ' + strong.map(([a, b, w]) => `${name(a)}＋${name(b)} ${w >= 0 ? '+' : ''}${w.toFixed(1)}`).join('  '));
}

const target = new URL(`../../${modelFile(charId)}`, import.meta.url);
if (args.acts && existsSync(target)) {
  // training some acts only: keep the other acts of the saved model
  const old = JSON.parse(readFileSync(target, 'utf8')) as DeckModel;
  for (const m of old.acts) if (!models.some(x => x.act === m.act)) models.push(m);
}
models.sort((a, b) => a.act - b.act);
mkdirSync(new URL('./models/', import.meta.url), { recursive: true });
const out: DeckModel = { char: charId, bot: botName, acts: models };
writeFileSync(target, JSON.stringify(out, null, 1));
console.log(`\n保存: ${modelFile(charId)}`);
