/* npm run sim:cards -- char=thief [act=1 fights=100 bot=honest pool=char|all up=0 filler=<card> base="id,id*2" enc=… only=id,id]
   Card value study, step 1 (docs/sim-design.md): how much is ONE card worth on its own?
   For every card X of the character's reward pool: starting deck + X  vs  starting deck + filler (the basic attack),
   fought against the act's elites and bosses. X sits where the filler sits, so both decks shuffle the same way and
   fight i uses the same dice: the difference is measured fight by fight (paired), which needs far fewer fights.
   Value = HP lost with the filler − HP lost with X (positive = better than a basic attack; a death counts as all HP).
   Also prints the links each card has (links.ts) — the pairs to study in step 2 — and writes sim-out/cards-<char>-act<n>.json. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadNodeContent } from '../node-content.ts';
import { makePolicy, type SimArgs } from './policies.ts';
import { findLinks } from './links.ts';
import { setupStudy, runDecks, mean, ci95, signed, perEncText, playsPerFight } from './study.ts';

{
  const args: SimArgs = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')));
  const { content: c } = await loadNodeContent();
  const s = setupStudy(c, args);
  const { charId, ch, act, fights: FIGHTS, bot, up, pool, filler, base, encs } = s;

  // deck 0 = base + filler; deck k = base + pool[k-1] (same position as the filler)
  const tested: (string | null)[] = [null, ...pool];
  const decks = tested.map(x => [...base, (x ?? filler) + (x && up ? '+' : '')]);
  const t0 = Date.now();
  const res = await runDecks(s, decks, tested.map(x => (x ? [x] : [])));

  const links = findLinks(c, pool);
  const name = (id: string) => c.cards.get(id)?.name ?? id;
  const rows = pool.map((id, k) => {
    const d = k + 1;
    const diffs: number[] = [], hpDiff: number[] = [], winDiff: number[] = [];
    const perEnc: Record<string, number> = {};
    let capped = 0;
    for (const enc of encs) {
      const b = res.get(`0|${enc}`)!, x = res.get(`${d}|${enc}`)!;
      const dd = x.score.map((v, i) => v - b.score[i]);
      perEnc[enc] = mean(dd);
      diffs.push(...dd);
      hpDiff.push(...b.hp.map((v, i) => v - x.hp[i]));
      winDiff.push(...x.won.map((v, i) => v - b.won[i]));
      capped += x.capped;
    }
    const v = mean(diffs), e = ci95(diffs);
    const partners = links.filter(l => l.a === id || l.b === id).map(l => (l.a === id ? l.b : l.a));
    const def = c.cards.get(id)!;
    return { id, name: def.name, rarity: def.rarity, type: def.type, cost: def.cost, value: v, ci: e, hp: mean(hpDiff), win: mean(winDiff), plays: playsPerFight(res, d, encs, id, FIGHTS), perEnc, capped, partners };
  }).sort((a, b) => b.value - a.value);

  // verdicts: where the 95% interval sits relative to "as good as a basic attack"
  const verdict = (r: typeof rows[number]) => {
    const flags: string[] = [];
    if (r.value + r.ci < 0) flags.push(r.partners.length ? '単体では基本攻撃以下（相方候補あり→段階2で確認）' : '単体では基本攻撃以下・相方候補なし → どうにもならない候補');
    else if (r.value - r.ci > 0 && r.value >= 5) flags.push('強い');
    if (r.plays < 0.3 && r.type !== 'curse') flags.push('ボットがほとんど使わない');
    if (r.capped) flags.push(`打ち切り${r.capped}`);
    return flags.join(' · ');
  };
  const policyName = makePolicy(bot, args).name;
  console.log(`${ch.name}（${charId}）· 第${act}幕のエリート・ボス ${encs.join(' ')} · 各${FIGHTS}戦 · ${policyName}${up ? ' · 強化版' : ''}（${Math.round((Date.now() - t0) / 1000)}秒）`);
  console.log(`基準デッキ：初期デッキ${args.base ? '＋' + args.base : ''}＋${name(filler)}。「価値」= ${name(filler)}の代わりにそのカードを入れたときの戦果の増え方（HP換算・±は95%の幅）`);
  console.log(`  戦果 = 勝ち：残りHP＋最大HP ／ 負け：最大HP×敵に与えたダメージの割合（勝ちは必ず負けより上。負けても追い詰めた分だけ差がつく）`);
  const baseLoss = mean(encs.flatMap(e => res.get(`0|${e}`)!.hp)), baseWin = mean(encs.flatMap(e => res.get(`0|${e}`)!.won));
  console.log(`基準デッキ自体：1戦のHP損失 ${baseLoss.toFixed(1)} · 勝率 ${(baseWin * 100).toFixed(0)}%\n`);
  for (const r of rows) {
    const enc = perEncText(encs, r.perEnc);
    console.log(signed(r.value).padStart(6) + `±${r.ci.toFixed(1)}`.padEnd(6)
      + ` 勝率${(r.win >= 0 ? '+' : '') + (r.win * 100).toFixed(0)}%`.padEnd(9)
      + ` HP損失${r.hp >= 0 ? '-' : '+'}${Math.abs(r.hp).toFixed(1)}`.padEnd(11)
      + ` 使用${r.plays.toFixed(1)}/戦 `
      + `${r.name}（${r.rarity} ${r.type} ${r.cost}）`
      + `  [${enc}]`
      + (r.partners.length ? `  つながり: ${r.partners.map(name).join('、')}` : '')
      + (verdict(r) ? `  ← ${verdict(r)}` : ''));
  }
  console.log(`\nつながり（段階2で相性を測る候補）${links.length}組`);
  // a partial study (only=, base=, enc=) gets its own file so it never replaces the full one
  const tag = `${charId}-act${act}${up ? '-up' : ''}${args.only || args.base || args.enc ? '-part' : ''}`;
  mkdirSync(new URL('../../sim-out/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`../../sim-out/cards-${tag}.json`, import.meta.url), JSON.stringify({ charId, act, fights: FIGHTS, bot: policyName, up, filler, base, encs, baseLoss, baseWin, rows, links }, null, 1));
  console.log(`保存: sim-out/cards-${tag}.json`);
}
