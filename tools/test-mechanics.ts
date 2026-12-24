/* npm test — small scenario tests for the combat rules (statuses, choices, plugins).
   Each test builds a battle against a training dummy and checks numbers. */
import { loadNodeContent } from './node-content.ts';
import { Combat } from '../src/engine/combat.ts';
import { registerEffect, EFFECTS } from '../src/engine/effects.ts';
import { describeMove, describeCard, glossary } from '../src/engine/describe.ts';
import { newRun, enterNode, startCombat, finishCombat, takePotion, takeRelic, takeAltRelic, takeKeyRelic, leaveNode, startAct, actMap, actPrologue, withRareOffset, unknownWeights, restActions, doRestAction, runScore, generateMap } from '../src/engine/run.ts';
import { runVars } from '../src/engine/run-effects.ts';
import { usePotionOutside, undoChoice, buyPotion, givePotion, pickEvent, leaveEvent, canEnchant, pickRelic, choiceCandidates } from '../src/engine/run-effects.ts';
import { cardView } from '../src/engine/content.ts';
import { lintCss, cssStarter } from '../src/engine/css-guide.ts';
import { registerRunEffect, runRunEffects, makeShop, buyCard, startRemoval, resolveChoice, removalPrice, shopPrice, startEvent, eventOptions, chooseEventOption, applyPick, makeCtx } from '../src/engine/run-effects.ts';
import { Rng } from '../src/engine/rng.ts';
import { evalNum } from '../src/engine/expr.ts';
import { rulesOf, ascMods } from '../src/engine/ascension.ts';
import type { CardInst, CardDef, EnemyDef } from '../src/engine/types.ts';
import { PlayLogger, battleTotals, replayBattle, cardLabel, type BattleEntry, type StepEntry } from '../src/game/playlog.ts';
import { parseLayoutText, type QEl } from '../src/game/layout.ts';
import { computeFit, squeezedBoxes } from '../src/game/fit.ts';

const { content: c } = await loadNodeContent();
c.enemies.set('dummy', { id: 'dummy', name: '木人', hp: [100, 100], size: 'medium', art: 'enemy.golem', moves: { wait: { name: '待機', intent: 'unknown', effects: [] }, hit: { name: '殴る', intent: 'attack', effects: [{ op: 'damage', amount: 10 }] } }, ai: { type: 'sequence', order: ['hit'] } } as EnemyDef);
const char = [...c.characters.keys()][0];

let uid = 1;
function battle(hand: string[], o: { enemyStatuses?: Record<string, number>; playerHp?: number } = {}) {
  const deck: CardInst[] = hand.map(id => ({ uid: uid++, id: id.replace('+', ''), up: id.endsWith('+') }));
  const cb = new Combat(c, { charId: char, hp: o.playerHp ?? 70, maxHp: 70, deck, relics: [], enemies: ['dummy'], seeds: { battle: 1, ai: 1 } });
  cb.enemies[0].statuses = { ...(o.enemyStatuses ?? {}) };
  cb.start();
  return cb;
}
const play = (cb: Combat, id: string) => { const i = cb.hand.findIndex(x => x.id === id); if (i < 0) throw new Error(`${id} が手札にない`); cb.play(i, cb.enemies[0].uid); };
let fails = 0, passes = 0;
function expect(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passes++; return; }
  fails++; console.log(`✗ ${name}: ${JSON.stringify(got)}（期待値 ${JSON.stringify(want)}）`);
}

{ const cb = battle(['strike']); play(cb, 'strike'); expect('斬撃 6', cb.enemies[0].hp, 94); }
{ const cb = battle(['strike'], { enemyStatuses: { vulnerable: 2 } }); play(cb, 'strike'); expect('脆弱で1.5倍', cb.enemies[0].hp, 91); }
{ const cb = battle(['shield_bash'], { enemyStatuses: { artifact: 1 } }); play(cb, 'shield_bash'); expect('結界が脆弱を防ぐ', [cb.enemies[0].statuses.vulnerable ?? 0, cb.enemies[0].statuses.artifact ?? 0], [0, 0]); }
{ const cb = battle(['double_strike_stance', 'strike']); play(cb, 'double_strike_stance'); play(cb, 'strike'); expect('連撃の構えで2回', cb.enemies[0].hp, 88); }
{ const cb = battle(['strike'], { enemyStatuses: { thorns: 3 } }); play(cb, 'strike'); expect('棘で3返される', cb.player.hp, 67); }
{ const cb = battle(['strike'], { enemyStatuses: { intangible: 1 } }); play(cb, 'strike'); expect('霊体化で1', cb.enemies[0].hp, 99); }
{ const cb = battle(['twin_slash'], { enemyStatuses: { invincible: 7 } }); play(cb, 'twin_slash'); expect('不壊で7まで', cb.enemies[0].hp, 93); }
{ const cb = battle(['strike', 'strike'], { enemyStatuses: { plated_armor: 4 } }); play(cb, 'strike'); expect('装甲板が1減る', cb.enemies[0].statuses.plated_armor, 3); }
{ const cb = battle(['heavy_blade']); cb.player.statuses.strength = 2; play(cb, 'heavy_blade'); expect('大剣: 筋力3倍', cb.enemies[0].hp, 100 - (14 + 6)); }
{ const cb = battle(['body_slam', 'defend']); play(cb, 'defend'); play(cb, 'body_slam'); expect('体当たり=ブロック', cb.enemies[0].hp, 95); }
{ const cb = battle(['rampage', 'rampage']); play(cb, 'rampage'); const r = cb.discard.find(x => x.id === 'rampage')!; expect('暴走の変数', r.vars?.growth, 5); }
{
  const cb = battle(['burning_pact', 'strike', 'defend', 'strike', 'defend', 'strike']);
  play(cb, 'burning_pact');
  expect('選択待ち', !!cb.choice, true);
  const pick = cb.choice!.cards.find(x => x.id === 'defend')!;
  cb.choose([pick.uid]);
  expect('選んだカードが廃棄', cb.exhaustPile.map(x => x.id), ['defend']);
  expect('選択後に引く（山札の残り1枚）', cb.hand.length, 4);
}
{ // choices that only help may be skipped; paying choices (discard, exhaust) may not
  c.cards.set('t_kw', { id: 't_kw', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'none', effects: [{ op: 'addKeyword', keyword: 'retain', which: 'hand', count: 1 }] } as CardDef);
  const cb = battle(['t_kw', 'strike', 'defend']);
  play(cb, 't_kw');
  expect('保留を付ける: 選ばなくてもよい', [cb.choice?.min, cb.choice?.max], [0, 1]);
  expect('保留を付ける: 案内文にキーワード名', cb.choice?.prompt, `${c.text.keywords.retain.name}を付けるカードを選ぶ`);
  cb.choose([]);
  expect('選ばずに進むと何も付かない', [!!cb.choice, cb.hand.some(x => cb.view(x).keywords?.includes('retain'))], [false, false]);
  const cb2 = battle(['burning_pact', 'strike', 'defend']);
  play(cb2, 'burning_pact');
  expect('廃棄する選択は選ばずに進めない', cb2.choice?.min, 1);
}
{ const cb = battle(['soul_reaver'], { playerHp: 50 }); play(cb, 'soul_reaver'); expect('プラグイン: 吸収攻撃', [cb.enemies[0].hp, cb.player.hp], [96, 54]); }
{ const cb = battle(['coup_de_grace']); cb.enemies[0].hp = 20; play(cb, 'coup_de_grace'); expect('プラグイン: とどめ', cb.enemies[0].alive, false); }
{ const cb = battle(['dropkick', 'strike', 'strike', 'strike', 'strike'], { enemyStatuses: { vulnerable: 1 } }); const e0 = cb.energy; play(cb, 'dropkick'); expect('跳び蹴り: 脆弱ならエネルギー戻る', cb.energy, e0); }
{ const cb = battle(['strike']); cb.player.statuses.entangled = 1; expect('拘束でアタック不可', cb.canPlay(cb.hand[0]), false); }
{ const cb = battle(['flex', 'strike']); play(cb, 'flex'); cb.endTurn(); expect('力みはターン終了で戻る', cb.player.statuses.strength ?? 0, 0); }
// thief
{ const cb = battle(['blade_dance', 'strike']); play(cb, 'blade_dance'); expect('剣舞: ナイフ3枚', cb.hand.filter(x => x.id === 'knife').length, 3); play(cb, 'knife'); expect('ナイフは4ダメージで廃棄', [cb.enemies[0].hp, cb.exhaustPile.map(x => x.id)], [96, ['knife']]); }
{ const cb = battle(['nimble', 'brace', 'strike']); play(cb, 'nimble'); play(cb, 'brace'); cb.choose([cb.choice!.cards[0].uid]); expect('軽業: 捨てるとブロック', cb.player.block, 8 + 3); }
{ const cb = battle(['catalyst'], { enemyStatuses: { poison: 4 } }); play(cb, 'catalyst'); expect('毒の触媒: 毒が倍', cb.enemies[0].statuses.poison, 8); }
{ const cb = battle(['festering_cut', 'festering_cut'], { enemyStatuses: { poison: 1 } }); play(cb, 'festering_cut'); expect('膿む傷: 毒なら2回', cb.enemies[0].hp, 86); }
{ const cb = battle(['blade_rain', 'strike']); play(cb, 'blade_rain'); cb.enemies[0].intent = 'wait'; cb.endTurn(); expect('刃の雨: ターン開始にナイフ', cb.hand.some(x => x.id === 'knife'), true); }
// monk (plugins/monk.js)
{ const cb = battle(['erupt', 'strike']); play(cb, 'erupt'); expect('激昂撃: 憤怒に入る', cb.player.statuses.wrath, 1); play(cb, 'strike'); expect('憤怒で2倍', cb.enemies[0].hp, 100 - 9 - 12); }
{ const cb = battle(['still_mind', 'empty_fist', 'strike']); play(cb, 'still_mind'); const e = cb.energy; play(cb, 'empty_fist'); expect('平静から出るとエネルギー+2', [cb.energy, cb.player.statuses.calm ?? 0], [e - 1 + 2, 0]); }
{ const cb = battle(['still_mind', 'erupt+', 'strike']); play(cb, 'still_mind'); play(cb, 'erupt'); expect('構えは1つだけ', [cb.player.statuses.calm ?? 0, cb.player.statuses.wrath], [0, 1]); }
{ const cb = battle(['worship', 'worship', 'strike']); cb.energy = 9; play(cb, 'worship'); play(cb, 'worship'); expect('マントラ10で神格', [cb.player.statuses.mantra ?? 0, cb.player.statuses.divinity], [0, 1]); play(cb, 'strike'); expect('神格で3倍', cb.enemies[0].hp, 82); cb.enemies[0].intent = 'wait'; cb.endTurn(); expect('神格はターン終了で解ける', cb.player.statuses.divinity ?? 0, 0); }
{ const cb = battle(['mind_fortress', 'step_in', 'strike']); play(cb, 'mind_fortress'); play(cb, 'step_in'); expect('心の砦: 構えでブロック', cb.player.block, 4); }
{
  const cb = battle(['foresight', 'strike', 'strike', 'strike', 'strike', 'defend', 'defend', 'defend', 'defend']);
  play(cb, 'foresight');
  expect('占術: 上3枚から選ぶ（0枚も可）', [cb.choice?.cards.length, cb.choice?.min], [3, 0]);
  const top = cb.choice!.cards[0];
  cb.choose([top.uid]);
  expect('占術で選んだカードは捨て札へ', cb.discard.some(x => x.uid === top.uid), true);
}
{ const cb = battle(['devotion', 'strike']); cb.player.statuses.mantra = 8; play(cb, 'devotion'); cb.enemies[0].intent = 'wait'; cb.endTurn(); expect('帰依: ターン開始のマントラで神格（そのターン続く）', cb.player.statuses.divinity, 1); }
{ const cb = battle(['defend', 'strike']); cb.player.statuses.barricade = 1; play(cb, 'defend'); cb.enemies[0].intent = 'wait'; cb.endTurn(); expect('防壁でブロック維持', cb.player.block, 5); }

{ // the choice example from docs/plugins.md
  registerEffect('discardThenDraw', {
    label: '選んで捨て、同じ枚数引く', group: 'plugin',
    params: { count: { type: 'int', default: 2, label: '枚数' } },
    defaultTo: null,
    *run(cb, ctx, e) {
      const picked = yield* cb.pickCards(ctx, { pile: 'hand', select: 'choose', count: Number(e.count ?? 2), filter: '', prompt: '捨てるカードを選ぶ' });
      cb.moveCards(picked, 'hand', 'discard');
      cb.draw(picked.length);
    },
  });
  c.cards.set('doc_example', { id: 'doc_example', name: '見本', type: 'skill', rarity: 'special', cost: 0, target: 'none', art: '', effects: [{ op: 'discardThenDraw', count: 2 }] } as unknown as CardDef);
  const cb = battle(['doc_example', 'strike', 'defend', 'strike', 'defend', 'strike', 'defend', 'strike']);
  const handBefore = cb.hand.length;
  play(cb, 'doc_example');
  expect('docs の選択例: 2枚選ばせる', [cb.choice?.min, cb.choice?.max], [2, 2]);
  cb.choose(cb.choice!.cards.slice(0, 2).map(x => x.uid));
  expect('docs の選択例: 捨てて引く', [cb.hand.length, cb.discard.length], [handBefore - 1, 3]);
}

/* ----- shop ----- */
{
  const run = newRun(c, char, 5); run.gold = 500;
  const shop = makeShop(c, run, new Rng(3)); run.shop = shop; run.phase = 'shop';
  const S = c.rules.shop!;
  expect('ショップ: カード 5+2 枚', shop.cards.length, S.cards + S.colorless);
  expect('ショップ: セールは1枚', shop.cards.filter(x => x.sale).length, 1);
  expect('ショップ: レリック3つ', shop.relics.length, 3);
  const inRange = shop.cards.every((x, i) => { if (x.sale) return true; const [a, b] = S.cardPrice[c.cards.get(x.card.id)!.rarity]!; const k = i >= S.cards ? S.colorlessMarkup : 1; return x.price >= Math.round(a * k) && x.price <= Math.round(b * k); });
  expect('ショップ: 値段がレアリティの範囲内', inRange, true);
  const g = run.gold, n = run.deck.length, price = shop.cards[0].price;
  expect('ショップ: 買える', buyCard(c, run, 0).ok, true);
  expect('ショップ: 代金とデッキ', [run.gold, run.deck.length], [g - price, n + 1]);
  expect('ショップ: 売り切れは買えない', buyCard(c, run, 0).ok, false);
  run.gold = 10;
  expect('ショップ: お金が足りない', buyCard(c, run, 1), { ok: false, reason: 'gold' });
  run.gold = 500;
  expect('削除: 最初は75', removalPrice(c, run), 75);
  startRemoval(c, run);
  expect('削除: やめると無料', [resolveChoice(c, run, []).status, run.gold, run.shop.removal.used ?? false], ['done', 500, false]);
  startRemoval(c, run);
  const victim = run.deck.find(x => x.id === 'strike')!;
  resolveChoice(c, run, [victim.uid]);
  expect('削除: 払って1枚減る', [run.gold, run.deck.includes(victim), run.shop.removal.used], [425, false, true]);
  expect('削除: 次は100', removalPrice(c, run), 100);
  run.relics.push('merchant_tally');
  expect('割符で半額', shopPrice(c, run, 150), 75);
  run.relics.push('smiling_mask');
  expect('笑う仮面で削除50', removalPrice(c, run), 50);
}
/* ----- events ----- */
const evRun = (id: string, gold = 200) => { const run = newRun(c, char, 9); run.gold = gold; run.stats.floors = 5; run.at = { floor: 4, col: run.map.floors[4].findIndex(Boolean) }; startEvent(c, run, c.events.get(id)!); return run; };
{
  const run = evRun('ev_gambler', 20);
  expect('イベント: 変数 bet=50', run.event!.vars.bet, 50);
  expect('イベント: お金が足りないと選べない', eventOptions(c, run)[0].enabled, false);
  expect('イベント: 選べない選択肢は無効', chooseEventOption(c, run, 0).status, 'invalid');
}
{
  const outcomes = new Set<string>();
  for (let seed = 0; seed < 30; seed++) {
    const run = evRun('ev_gambler'); run.seed = seed; run.rng.event = seed * 7919;
    chooseEventOption(c, run, 0);
    const page = run.event!.page;
    outcomes.add(page);
    if (page === 'win' && run.gold !== 200 - 50 + 120) expect('賭けに勝つと120', run.gold, 270);
    if (page === 'lose' && run.gold !== 150) expect('賭けに負けると-50', run.gold, 150);
  }
  expect('イベント: 確率で両方のページに分かれる', [...outcomes].sort(), ['lose', 'win']);
}
{
  const run = evRun('ev_smith');
  const r1 = chooseEventOption(c, run, 0);
  expect('イベント: 強化はカードを選ばせる', [r1.status, run.choice?.op], ['choice', 'upgrade']);
  const target = run.deck.find(x => x.id === 'strike')!;
  resolveChoice(c, run, [target.uid]);
  expect('イベント: 選んだカードが強化され次のページへ', [target.up, run.event?.page], [true, 'forged']);
}
{
  const run = evRun('ev_smith');
  const before = JSON.stringify(run);
  chooseEventOption(c, run, 0);
  expect('イベント: 選ばずに済ませられない選択は「戻る」で選択肢へ戻れる', [!!run.choice?.undo, undoChoice(run), JSON.stringify(run) === before, run.choice], [true, true, true, undefined]);
  expect('イベント: 戻ったあともう一度選べる', chooseEventOption(c, run, 0).status, 'choice');
}
{
  const run = evRun('ev_library');
  chooseEventOption(c, run, 0);
  const n = run.deck.length;
  expect('イベント: 3枚から選ぶ', run.choice?.cards?.length, 3);
  resolveChoice(c, run, []);
  expect('イベント: 選ばずに済ませる', [run.deck.length, run.event?.page], [n, 'read']);
}
{
  const run = evRun('ev_ambush');
  expect('イベント: 戦闘になる', [chooseEventOption(c, run, 0).status, run.phase, run.fight?.reward], ['fight', 'battle', 'elite']);
  const cb = startCombat(c, run); cb.start();
  cb.enemies.forEach(e => { e.hp = 0; e.alive = false; });
  (cb as unknown as { phase: string }).phase = 'won';
  finishCombat(c, run, cb);
  expect('イベントの戦闘: エリート扱いでレリック付き', [run.phase, !!run.pending?.relic], ['reward', true]);
}
{
  const run = evRun('ev_spring');
  chooseEventOption(c, run, 2);
  expect('イベント: 立ち去るとマップへ', [run.phase, run.event], ['map', undefined]);
}
{
  const saved = c.rules.unknown;
  c.rules.unknown = { shop: 1 };
  const run = newRun(c, char, 4);
  enterNode(c, run, { floor: 3, col: 0, type: 'event', next: [], x: 0 });
  expect('「？」マスがショップになる', [run.phase, run.resolved, !!run.shop], ['shop', 'shop', true]);
  c.rules.unknown = saved;
}
{
  const run = newRun(c, char, 4);
  const ctx = makeCtx(c, run, 'relic', false);
  applyPick(ctx, { op: 'duplicate', count: 1, prompt: '', from: 'relic' }, [run.deck[0]]);
  expect('複製', run.deck.filter(x => x.id === run.deck[0].id).length >= 2, true);
}

{ // the run-effect example from docs/plugins.md
  registerRunEffect('tithe', {
    label: '所持金の割合を失う', params: { percent: { type: 'num', required: true, default: 25, label: '割合(%)' } }, text: '所持金の{percent}%を失う',
    run(ctx, e) { const vars = { gold: ctx.run.gold, ...ctx.vars }; const n = Math.floor(ctx.run.gold * evalNum(e.percent as never, vars, 25) / 100); ctx.run.gold -= n; ctx.log.push({ t: 'gold', n: -n }); },
  });
  const run = newRun(c, char, 4); run.gold = 200;
  const ctx = makeCtx(c, run, 'event', false);
  runRunEffects(ctx, [{ op: 'tithe', percent: 25 }]);
  expect('docs の冒険の効果の例', [run.gold, ctx.log], [150, [{ t: 'gold', n: -50 }]]);
}

/* ----- potions ----- */
{
  const cb = battle(['strike', 'strike', 'strike', 'strike', 'strike']);
  cb.potions = ['fire_potion', 'block_potion', null];
  cb.usePotion(0, cb.enemies[0].uid);
  expect('火炎瓶で20', cb.enemies[0].hp, 80);
  expect('使った枠は空く', cb.potions[0], null);
  cb.usePotion(1);
  expect('硬化薬でブロック12', cb.player.block, 12);
  expect('空の枠は使えない', cb.canUsePotion(0), false);
  cb.relics.push('apothecary_spoon'); cb.player.hp = 50; cb.potions[2] = 'energy_potion';
  cb.usePotion(2);
  expect('薬師の匙: ポーションで回復5', cb.player.hp, 55);
  expect('ポーションを得る（戦闘中）', [cb.addPotion('weak_potion'), cb.potions.filter(Boolean).length], [true, 1]);
}
{
  const run = newRun(c, char, 3);
  expect('最初は3枠', run.potions, [null, null, null]);
  run.potionChance = 100;
  const node = run.map.floors[0].find(Boolean)!; enterNode(c, run, node);
  const cb = startCombat(c, run); cb.start(); cb.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb as unknown as { phase: string }).phase = 'won';
  finishCombat(c, run, cb);
  expect('確率100%でポーションが出て、確率が下がる', [!!run.pending?.potion, run.potionChance], [true, 90]);
  expect('受け取れる', takePotion(run), true);
  run.potions = ['fire_potion', 'fire_potion', 'fire_potion']; run.pending!.potionTaken = false;
  expect('いっぱいだと受け取れない', takePotion(run), false);
  run.potions = ['healing_potion', 'fire_potion', null]; run.hp = 30;
  expect('戦闘の外で癒やしの薬', [usePotionOutside(c, run, 0).status, run.hp], ['done', 44]);
  expect('火炎瓶は戦闘の外で使えない', usePotionOutside(c, run, 1).status, 'invalid');
  run.relics.push('potion_belt'); run.pending = { gold: 0, cards: [], relic: 'potion_belt' };
  run.relics.pop(); takeRelic(c, run);
  expect('薬帯で枠が2つ増える', run.potions!.length, 5);
}
{
  const run = newRun(c, char, 5); run.gold = 500;
  run.shop = makeShop(c, run, new Rng(8)); run.phase = 'shop';
  expect('ショップのポーションは3つ', run.shop.potions?.length, 3);
  run.potions = ['fire_potion', 'fire_potion', 'fire_potion'];
  expect('いっぱいだとポーションを買えない', buyPotion(c, run, 0), { ok: false, reason: 'full' });
  run.potions[0] = null;
  expect('ポーションを買う', [buyPotion(c, run, 0).ok, run.potions[0] === run.shop.potions![0].id], [true, true]);
  expect('givePotion は空きに入れる', givePotion(run, 'fire_potion'), false);
}
/* ----- the player's turn-start triggers can ask (scry from a relic) ----- */
{
  c.relics.set('t_scry', { id: 't_scry', name: '占いの札', rarity: 'special', desc: '', triggers: [{ on: 'turnStart', effects: [{ op: 'scry', count: 1 }] }] });
  const deck: CardInst[] = ['strike', 'strike', 'strike', 'strike', 'strike', 'defend'].map(id => ({ uid: uid++, id, up: false }));
  const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck, relics: ['t_scry'], enemies: ['dummy'], seeds: { battle: 1, ai: 1 } });
  cb.start();
  const top = cb.drawPile[cb.drawPile.length - 1];
  expect('ターン開始の占術: 引く前に選択を待つ', [!!cb.choice, cb.choice?.cards.map(x => x.uid), cb.hand.length], [true, [top.uid], 0]);
  expect('選択中はカードを使えずターンも終われない', cb.endTurn().length, 0);
  cb.choose([top.uid]);
  expect('選んだカードは捨て札へ、そのあと5枚引く', [cb.discard.some(x => x.uid === top.uid), cb.hand.length, !!cb.choice], [true, 5, false]);
  const copy = cb.clone();
  copy.endTurn();
  expect('複製（先読み）は選ばずに自動で進む', [!!copy.choice, copy.hand.length > 0], [false, true]);
  c.cards.set('t_innate', { id: 't_innate', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'self', keywords: ['innate'], effects: [] } as CardDef);
  const cb2 = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: [...deck, { uid: uid++, id: 't_innate', up: false }], relics: ['t_scry'], enemies: ['dummy'], seeds: { battle: 1, ai: 1 } });
  cb2.start();
  expect('1ターン目の天賦は先に手札に入り、占術の対象にならない', [cb2.hand.map(x => x.id), cb2.choice?.cards.some(x => x.id === 't_innate')], [['t_innate'], false]);
  cb2.choose([]);
  expect('天賦を含めて引く枚数は変わらない', cb2.hand.length, 5);
  c.cards.delete('t_innate');
  c.relics.delete('t_scry');
}
/* ----- origins (picked before the character), relics after a won fight, run counters, statuses for every fight ----- */
{
  c.relics.set('t_origin', { id: 't_origin', name: '出自の品', rarity: 'special', desc: '' });
  c.relics.set('t_win', { id: 't_win', name: '勝利の記録', rarity: 'special', desc: '',
    onBattleWon: [{ op: 'if', cond: 'elite == 1 && counter.t_win < act', then: [{ op: 'setCounter', name: 't_win', value: 'act' }, { op: 'queueEvent', event: 't_pick' }] }] });
  c.events.set('t_pick', { id: 't_pick', name: '選ぶ', startOnly: true, pages: { start: { text: '', options: [
    { label: '筋力', effects: [{ op: 'gainBattleStatus', status: 'strength', stacks: 1 }] },
    { label: '敏捷', effects: [{ op: 'gainBattleStatus', status: 'dexterity', stacks: 1 }] }] } } });
  c.origins.set('t_o', { id: 't_o', name: '出自', relics: ['t_origin', 't_win'] });
  const run = newRun(c, char, 21, 0, 't_o');
  const own = c.characters.get(char)!.relics;
  expect('出自: 主人公のレリックの後に出自のレリックが足される', [run.origin, run.relics], ['t_o', [...own, 't_origin', 't_win']]);
  const winElite = () => {
    run.at = { floor: 0, col: run.map.floors[0].findIndex(Boolean) }; run.encounter = [...c.encounters.values()].find(e => e.pool === 'normal')!.id; run.fight = { reward: 'elite' };
    const cb = startCombat(c, run); cb.start(); cb.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb as unknown as { phase: string }).phase = 'won';
    finishCombat(c, run, cb);
  };
  winElite();
  expect('勝った時: エリートなら報酬のあとのイベントが予約される', [run.phase, run.pending?.thenEvent, run.counters?.t_win], ['reward', 't_pick', 1]);
  leaveNode(run, c);
  expect('報酬を出るとイベントが始まる', [run.phase, run.event?.id], ['event', 't_pick']);
  chooseEventOption(c, run, 0);
  expect('選ぶと毎戦闘の状態が増え、マップへ', [run.phase, run.battleStatuses], ['map', { strength: 1 }]);
  winElite();
  expect('同じ幕の2回目のエリートでは起きない', run.pending?.thenEvent, undefined);
  leaveNode(run, c);
  run.encounter = [...c.encounters.values()].find(e => e.pool === 'normal')!.id;
  const cb = startCombat(c, run); cb.start();
  expect('毎戦闘の開始時に状態を得る', cb.player.statuses.strength, 1);
  c.origins.delete('t_o');
}
{
  c.relics.set('t_keep', { id: 't_keep', name: '失わない品', rarity: 'special', desc: '', keep: true });
  const run = newRun(c, char, 22); run.relics.push('t_keep');
  const ctx = makeCtx(c, run, 'event');
  expect('失わないレリックは数に入らない', runVars(c, run)['relics.losable'], 0);
  runRunEffects(ctx, [{ op: 'loseRelic' }, { op: 'loseRelic', relic: 't_keep' }]);
  expect('ランダムでも指定でも失わない', run.relics.includes('t_keep'), true);
  c.relics.delete('t_keep');
}
/* ----- relics the player uses (RelicDef.use) ----- */
{
  c.relics.set('t_seal', { id: 't_seal', name: '3回の印', rarity: 'special', desc: '', use: { effects: [{ op: 'gainEnergy', amount: 3 }], charges: 3 } });
  c.relics.set('t_once', { id: 't_once', name: '毎戦1回', rarity: 'special', desc: '', use: { effects: [{ op: 'gainEnergy', amount: 1 }], charges: 1, per: 'battle', when: 'turn == 1' } });
  const run = newRun(c, char, 23); run.relics.push('t_seal', 't_once');
  run.at = { floor: 0, col: run.map.floors[0][0].col }; run.encounter = [...c.encounters.keys()][0];
  let cb = startCombat(c, run); cb.start();
  const e0 = cb.energy;
  cb.useRelic('t_seal');
  expect('使うとエネルギー+3、残り2', [cb.energy - e0, cb.relicCharges('t_seal')?.left], [3, 2]);
  cb.useRelic('t_once'); cb.useRelic('t_once');
  expect('戦闘ごとの回数は1回まで', [cb.energy - e0, cb.canUseRelic('t_once')], [4, false]);
  cb.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb as unknown as { phase: string }).phase = 'won';
  expect('戦闘が終わったら使えない', cb.canUseRelic('t_seal'), false);
  finishCombat(c, run, cb);
  expect('冒険全体の回数だけ記録に残る', run.relicUses, { t_seal: 1 });
  cb = startCombat(c, run); cb.start();
  expect('次の戦闘: 冒険全体の回数は続き、戦闘ごとの回数は戻る', [cb.relicCharges('t_seal')?.left, cb.canUseRelic('t_once')], [2, true]);
  cb.useRelic('t_seal'); cb.useRelic('t_seal'); cb.useRelic('t_seal');
  expect('使い切ったら使えない', [cb.relicCharges('t_seal')?.left, cb.canUseRelic('t_seal')], [0, false]);
  cb.endTurn();
  expect('条件（1ターン目だけ）', cb.canUseRelic('t_once'), false);
  const copy = cb.clone();
  expect('複製にも回数が写る', copy.relicCharges('t_seal')?.left, 0);
  c.relics.delete('t_seal'); c.relics.delete('t_once');
}
{
  c.relics.set('t_pick', { id: 't_pick', name: '選ぶ印', rarity: 'special', desc: '', use: { effects: [], options: [{ label: 'エネルギー', effects: [{ op: 'gainEnergy', amount: 3 }] }, { label: 'ブロック', effects: [{ op: 'block', amount: 8, raw: true }] }], charges: 3 } });
  const run = newRun(c, char, 23); run.relics.push('t_pick');
  run.at = { floor: 0, col: run.map.floors[0][0].col }; run.encounter = [...c.encounters.keys()][0];
  const cb = startCombat(c, run); cb.start();
  const e0 = cb.energy, b0 = cb.player.block, got = () => [cb.energy - e0, cb.player.block - b0, cb.relicCharges('t_pick')?.left];
  cb.useRelic('t_pick', 1);
  expect('選択式: 選んだ効果だけが働く', got(), [0, 8, 2]);
  cb.useRelic('t_pick', 5);
  expect('選択式: 無い選択肢では回数が減らない', got(), [0, 8, 2]);
  cb.useRelic('t_pick');
  expect('選択式: 指定が無ければ最初の効果', got(), [3, 8, 1]);
  c.relics.delete('t_pick');
}
/* ----- acts ----- */
{
  const run = newRun(c, char, 6);
  expect('第1幕から', run.act, 0);
  {
    const acts = c.rules.acts!, saved = acts[0].prologues, rng = JSON.stringify(run.rng);
    acts[0].prologues = [['a1', 'a2'], ['b1'], ['c1']];
    const first = actPrologue(c, run);
    expect('幕の語り: 同じ冒険ならいつも同じ候補で、冒険の乱数は動かない', [actPrologue(c, run), JSON.stringify(run.rng)], [first, rng]);
    expect('幕の語り: シードが違えばどの候補も出る', new Set(Array.from({ length: 60 }, (_, i) => actPrologue(c, { ...run, seed: i + 1 })[0])).size, 3);
    delete acts[0].prologues;
    expect('幕の語り: 無ければ空', actPrologue(c, run), []);
    if (saved) acts[0].prologues = saved;
  }
  run.at = { floor: run.map.floors.length, col: run.map.boss.col }; run.encounter = 'b_dragon'; run.hp = 40;
  const cb = startCombat(c, run); cb.start(); cb.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb as unknown as { phase: string }).phase = 'won';
  finishCombat(c, run, cb);
  const ch = run.pending?.relicChoices ?? [];
  expect('第1幕のボス: 報酬と次の幕', [run.phase, run.pending?.nextAct, ch.length, ch.every(id => c.relics.get(id)?.rarity === 'boss')], ['reward', true, 3, true]);
  leaveNode(run, c);
  expect('第2幕へ: 新しい地図・階の通し番号', [run.act, run.phase, run.at, run.floorBase], [1, 'map', null, actMap(c, 0).floors + 1]);
  expect('幕の間の回復（幕の healPercent）', run.hp, 40 + Math.ceil((run.maxHp - 40) * (c.rules.acts?.[1]?.healPercent ?? 100) / 100));
  const node = run.map.floors[0].find(Boolean)!; enterNode(c, run, node);
  expect('第2幕の遭遇', c.encounters.get(run.encounter!)?.acts, [2]);
  // packs can add more acts: skip to the last one and fight its boss
  const lastAct = (c.rules.acts?.length ?? 1) - 1;
  if (run.act !== lastAct) startAct(c, run, lastAct);
  const lastBoss = [...c.encounters.values()].find(e => e.pool === 'boss' && e.acts?.includes(lastAct + 1))?.id ?? 'b2_warden';
  run.at = { floor: run.map.floors.length, col: run.map.boss.col }; run.encounter = lastBoss;
  const cb2 = startCombat(c, run); cb2.start(); cb2.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb2 as unknown as { phase: string }).phase = 'won';
  finishCombat(c, run, cb2);
  expect('最後の幕のボスでクリア', run.phase, 'won');
}
{
  const run = newRun(c, char, 7); run.stats.floors = 3;
  c.events.set('__act2_only', { id: '__act2_only', name: 't', acts: [2], weight: 1e9, pages: { start: { text: '', options: [] } } });
  expect('第2幕だけのイベントは第1幕に出ない', pickEvent(c, run, new Rng(1))?.id !== '__act2_only', true);
  startAct(c, run, 1); run.stats.floors = 3;
  expect('第2幕では出る', pickEvent(c, run, new Rng(1))?.id, '__act2_only');
  c.events.delete('__act2_only');
}
/* ----- orbs (mercenary) ----- */
type Gen = Generator<{ cards: CardInst[]; max: number }, void, CardInst[]>;
/** run a combat generator to the end, answering any card choice with the first cards offered */
const drain = (g: Gen) => { let r = g.next(); while (!r.done) r = g.next(r.value.cards.slice(0, r.value.max)); };
function orbBattle(hand: string[], o: { enemies?: string[]; slots?: number } = {}) {
  const deck: CardInst[] = hand.map(id => ({ uid: uid++, id: id.replace('+', ''), up: id.endsWith('+') }));
  const cb = new Combat(c, { charId: 'mercenary', hp: 50, maxHp: 70, deck, relics: [], enemies: o.enemies ?? ['dummy'], seeds: { battle: 1, ai: 1 }, potions: [null, null] });
  cb.start();
  if (o.slots !== undefined) cb.orbSlots = o.slots;
  cb.enemies.forEach(e => { e.intent = 'wait'; });
  return cb;
}
const orbIds = (cb: Combat) => cb.orbs.map(o => o.id);
const fireEv = (cb: Combat, ev: string) => (cb as unknown as { fire(e: string, s: unknown): void }).fire(ev, cb.player);
{ const cb = orbBattle(['zap']); play(cb, 'zap'); expect('電撃: 雷のオーブを生成', orbIds(cb), ['spark']); }
{
  const cb = orbBattle(['strike']);
  for (let i = 0; i < 3; i++) drain(cb.channelOrb('frost'));
  drain(cb.channelOrb('spark'));
  expect('枠があふれると一番古いオーブを発動（氷→ブロック5）', [orbIds(cb), cb.player.block], [['frost', 'frost', 'spark'], 5]);
}
{ const cb = orbBattle(['strike']); drain(cb.channelOrb('spark')); cb.player.statuses.focus = 2; fireEv(cb, 'turnEnd'); expect('雷の通常効果は集中で増える（3+2）', cb.enemies[0].hp, 95); }
{
  const cb = orbBattle(['strike']); drain(cb.channelOrb('dark'));
  fireEv(cb, 'turnEnd'); fireEv(cb, 'turnEnd');
  expect('闇のオーブは溜まる（6+6+6）', cb.orbVars(cb.orbs[0]).charge, 18);
  drain(cb.evokeOrb(cb.orbs[0]));
  expect('闇の発動で溜まった分のダメージ', cb.enemies[0].hp, 82);
}
{ const cb = orbBattle(['strike']); drain(cb.channelOrb('plasma')); const e = cb.energy; fireEv(cb, 'turnEnd'); expect('プラズマはターン終了では何もしない', cb.energy, e); fireEv(cb, 'turnStart'); expect('プラズマはターン開始にエネルギー+1', cb.energy, e + 1); }
{ const cb = orbBattle(['dual_cast', 'strike']); drain(cb.channelOrb('spark')); play(cb, 'dual_cast'); expect('連続起動: 同じオーブを2回発動して消す', [cb.enemies[0].hp, cb.orbs.length], [84, 0]); }
{ const cb = orbBattle(['multicast', 'strike']); drain(cb.channelOrb('frost')); cb.energy = 3; play(cb, 'multicast'); expect('一斉起動: Xで3回発動', [cb.player.block, cb.energy], [15, 0]); }
{ const cb = orbBattle(['capacitor', 'strike']); play(cb, 'capacitor'); expect('増設: 枠+2', cb.orbSlots, 5); }
{ const cb = orbBattle(['overload', 'strike']); drain(cb.channelOrb('frost')); drain(cb.channelOrb('spark')); play(cb, 'overload'); expect('全放電: すべて発動して枠+1', [cb.orbs.length, cb.player.block, cb.enemies[0].hp, cb.orbSlots], [0, 5, 92, 4]); }
{
  const cb = orbBattle(['cold_core', 'strike', 'defend', 'strike', 'defend', 'strike', 'defend', 'strike']);
  play(cb, 'cold_core');
  const h0 = cb.hand.length; drain(cb.channelOrb('spark'));
  expect('冷却核: 雷では引かない（トリガーのオーブ指定）', cb.hand.length, h0);
  drain(cb.channelOrb('frost'));
  expect('冷却核: 氷を生成すると引く', cb.hand.length, h0 + 1);
}
{ const cb = orbBattle(['storm', 'defragment', 'strike']); cb.energy = 5; play(cb, 'storm'); play(cb, 'defragment'); expect('嵐: パワーを使うと雷を生成（嵐自身も残像などと同じく数える）', orbIds(cb), ['spark', 'spark']); }
{ const cb = orbBattle(['strike'], { enemies: ['dummy', 'dummy'] }); drain(cb.channelOrb('spark')); cb.player.statuses.electro = 1; fireEv(cb, 'turnEnd'); expect('誘雷: 雷が敵全体に当たる', cb.enemies.map(e => e.hp), [97, 97]); }
{ const cb = orbBattle(['strike']); drain(cb.channelOrb('frost')); drain(cb.channelOrb('spark')); cb.player.statuses.loop = 1; fireEv(cb, 'turnStart'); expect('循環: 一番古いオーブの通常効果', [cb.player.block, cb.enemies[0].hp], [2, 100]); }
{ const cb = orbBattle(['chaos', 'strike']); play(cb, 'chaos'); expect('混沌: ランダムなオーブ', cb.orbs.length === 1 && !c.orbs.get(cb.orbs[0].id)?.noRandom, true); }
{ const cb = orbBattle(['barrage', 'strike']); drain(cb.channelOrb('frost')); drain(cb.channelOrb('frost')); play(cb, 'barrage'); expect('一斉射撃: オーブの数だけ攻撃', cb.enemies[0].hp, 92); }
{ const cb = orbBattle(['biased_cognition', 'strike']); play(cb, 'biased_cognition'); fireEv(cb, 'turnStart'); expect('偏った演算: 集中4、毎ターン1減る', cb.player.statuses.focus, 3); }
{ const cb = orbBattle(['strike']); drain(cb.channelOrb('spark')); cb.player.statuses.focus = 2; expect('オーブの説明文に今の値（集中込み）', cb.orbText(cb.orbs[0]).split('\n')[0], 'ターン終了時: ランダムな敵に5ダメージ'); }
{ const cb = orbBattle(['strike'], { slots: 0 }); drain(cb.channelOrb('spark')); expect('枠が0ならオーブは生成されない', cb.orbs.length, 0); }
{ const cb = orbBattle(['strike']); for (let i = 0; i < 3; i++) drain(cb.channelOrb('frost')); cb.changeOrbSlots(-2); expect('枠が減るとあふれた分は発動せず消える', [cb.orbs.length, cb.player.block], [1, 0]); }
{
  const line = (id: string) => describeCard(c, c.cards.get(id)!).map(l => l.map(p => p.t).join('')).join(' / ');
  expect('説明文: 生成', line('zap'), '雷のオーブを生成する');
  // the pack may rename "オーブ" (text.ja.json → ui["orb.any"]); expect the word it uses
  const orb = (s: string) => s.replaceAll('オーブ', c.text.ui['orb.any'] ?? 'オーブ');
  expect('説明文: 発動', line('dual_cast'), orb('オーブを1個発動する（2回ずつ）'));
  expect('説明文: すべて発動', line('overload'), orb('オーブをすべて発動する / オーブの枠を1増やす / 廃棄'));
  expect('説明文: ランダム生成', line('chaos'), orb('ランダムなオーブを生成する'));
  expect('用語の説明にオーブ', glossary(c, c.cards.get('zap')!).map(g => g.name), ['雷のオーブ', '生成', '発動']);
  expect('用語の説明に占術', glossary(c, c.cards.get('foresight')!).map(g => g.name).includes(c.text.keywords.scry?.name ?? '占術'), true);
}

/* every combat effect, run by an orb three ways: passive at the end of the turn (no choices: picked automatically),
   evoked by a card (choices go to the player), and an orb trigger (on cardPlayed). A new effect without a case here fails. */
{
  c.cards.set('t_evoke', { id: 't_evoke', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'enemy', keywords: ['innate'], effects: [{ op: 'evoke', orb: 't_orb' }] } as CardDef);
  c.cards.set('t_noop', { id: 't_noop', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'enemy', keywords: ['innate'], effects: [] } as CardDef);
  c.cards.set('t_disc', { id: 't_disc', name: 't', type: 'skill', rarity: 'special', cost: 1, target: 'none', tags: ['t_disc'], effects: [] } as CardDef);
  const potionId = [...c.potions.keys()][0];
  type Snap = { ehp: number; hp: number; maxHp: number; block: number; energy: number; hand: number; exhaust: number; discard: number; gold: number; plasma: number; slots: number; st: Record<string, number> };
  const snap = (cb: Combat): Snap => ({ ehp: cb.enemies[0].hp, hp: cb.player.hp, maxHp: cb.player.maxHp, block: cb.player.block, energy: cb.energy, hand: cb.hand.length, exhaust: cb.exhaustPile.length, discard: cb.discard.length, gold: cb.runDelta.gold, plasma: cb.orbs.filter(o => o.id === 'plasma').length, slots: cb.orbSlots, st: { ...cb.player.statuses } });
  // [effect, check(cb, before, how)] — `card` is 1 when a card left the hand (evoke / trigger)
  type How = 'passive' | 'evoke' | 'trigger';
  const CASES: Record<string, [Record<string, unknown>, (cb: Combat, b: Snap, how: How) => unknown[]]> = {
    damage: [{ op: 'damage', amount: 5, kind: 'raw' }, (cb, b) => [cb.enemies[0].hp, b.ehp - 5]],
    block: [{ op: 'block', amount: 4, raw: true }, (cb, b) => [cb.player.block, b.block + 4]],
    multiplyBlock: [{ op: 'multiplyBlock', factor: 2 }, (cb, b) => [cb.player.block, b.block * 2]],
    heal: [{ op: 'heal', amount: 3 }, (cb, b) => [cb.player.hp, b.hp + 3]],
    loseHp: [{ op: 'loseHp', amount: 2 }, (cb, b) => [cb.player.hp, b.hp - 2]],
    applyStatus: [{ op: 'applyStatus', status: 'vulnerable', stacks: 2 }, cb => [cb.enemies[0].statuses.vulnerable, 2]],
    removeStatus: [{ op: 'removeStatus', status: 'weak', to: 'self' }, cb => [cb.player.statuses.weak ?? 0, 0]],
    removeDebuffs: [{ op: 'removeDebuffs' }, cb => [[cb.player.statuses.weak ?? 0, cb.player.statuses.strength], [0, 2]]],
    multiplyStatus: [{ op: 'multiplyStatus', status: 'strength', factor: 2 }, cb => [cb.player.statuses.strength, 4]],
    draw: [{ op: 'draw', count: 1 }, (cb, b, h) => [cb.hand.length, b.hand - (h === 'passive' ? 0 : 1) + 1]],
    addCard: [{ op: 'addCard', card: 'knife', pile: 'hand' }, cb => [cb.hand.filter(x => x.id === 'knife').length, 1]],
    moveCards: [{ op: 'moveCards', from: 'hand', dest: 'exhaust', select: 'choose', count: 1 }, (cb, b) => [cb.exhaustPile.length, b.exhaust + 1]],
    upgradeCards: [{ op: 'upgradeCards', pile: 'hand', select: 'all' }, cb => [cb.hand.every(x => x.up || !c.cards.get(x.id)?.upgrade), true]],
    modifyCost: [{ op: 'modifyCost', which: 'handAll', mode: 'set', value: 0, duration: 'turn' }, cb => [cb.hand.every(x => cb.costOf(x) === 0 || cb.costOf(x) === null), true]],
    cardVar: [{ op: 'cardVar', name: 'n', add: 1 }, (cb, _b, h) => [cb.discard.find(x => x.id === 't_noop')?.vars?.n ?? 0, h === 'trigger' ? 1 : 0]],
    replayCard: [{ op: 'replayCard' }, () => [true, true]],
    // plays a strike from the hand when there is one (the hand is random here)
    playCard: [{ op: 'playCard', select: 'random', count: 1, filter: 'attack' }, cb => [cb.discard.filter(x => x.id === 'strike').length, [...cb.hand, ...cb.discard].some(x => x.id === 'strike') ? 1 : 0]],
    addKeyword: [{ op: 'addKeyword', keyword: 'retain', which: 'handAll' }, cb => [cb.hand.every(x => cb.view(x).keywords?.includes('retain')), true]],
    discover: [{ op: 'discover', tag: 't_disc', options: 3 }, cb => [cb.hand.filter(x => x.id === 't_disc').length, 1]],
    gainEnergy: [{ op: 'gainEnergy', amount: 1 }, (cb, b) => [cb.energy, b.energy + 1]],
    gainPotion: [{ op: 'gainPotion', potion: potionId }, cb => [cb.potions.includes(potionId), true]],
    gainGold: [{ op: 'gainGold', amount: 5 }, (cb, b) => [cb.runDelta.gold, b.gold + 5]],
    gainMaxHp: [{ op: 'gainMaxHp', amount: 2 }, (cb, b) => [[cb.player.maxHp, cb.player.hp], [b.maxHp + 2, b.hp + 2]]],
    channel: [{ op: 'channel', orb: 'plasma' }, (cb, b) => [orbIds(cb).filter(x => x === 'plasma').length, b.plasma + 1]],
    evoke: [{ op: 'evoke', orb: 'plasma' }, (cb, b) => [[orbIds(cb).filter(x => x === 'plasma').length, cb.energy], [b.plasma - 1, b.energy + 2]]],
    orbPassive: [{ op: 'orbPassive', which: 'all', orb: 'plasma' }, (cb, b) => [cb.energy, b.energy + 1]],
    orbSlots: [{ op: 'orbSlots', amount: 1 }, (cb, b) => [cb.orbSlots, b.slots + 1]],
    orbVar: [{ op: 'orbVar', name: 'n', add: 3 }, cb => [(cb as unknown as { lastTestOrb: { vars?: Record<string, number> } }).lastTestOrb.vars?.n, 3]],
    removeOrb: [{ op: 'removeOrb', orb: 'plasma' }, (cb, b) => [[orbIds(cb).filter(x => x === 'plasma').length, cb.energy], [b.plasma - 1, b.energy]]],
    forEach: [{ op: 'forEach', effects: [{ op: 'damage', amount: 3, kind: 'raw', to: 'target' }] }, (cb, b) => [cb.enemies[0].hp, b.ehp - 3]],
    repeat: [{ op: 'repeat', times: 2, effects: [{ op: 'block', amount: 1, raw: true }] }, (cb, b) => [cb.player.block, b.block + 2]],
    summon: [{ op: 'summon', enemy: 'dummy' }, cb => [cb.enemies.length, 2]],
    if: [{ op: 'if', cond: 'orbs.slots > 0 && orbs.plasma == 1', then: [{ op: 'block', amount: 1, raw: true }], else: [{ op: 'loseHp', amount: 9 }] }, (cb, b) => [cb.player.block, b.block + 1]],
    lifesteal: [{ op: 'lifesteal', amount: 4 }, (cb, b) => [[cb.enemies[0].hp, cb.player.hp], [b.ehp - 4, b.hp + 4]]],
    execute: [{ op: 'execute', amount: 3 }, (cb, b) => [cb.enemies[0].hp, b.ehp - 3]],
    enterWrath: [{ op: 'enterWrath' }, cb => [cb.player.statuses.wrath, 1]],
    enterCalm: [{ op: 'enterCalm' }, cb => [cb.player.statuses.calm, 1]],
    enterDivinity: [{ op: 'enterDivinity' }, (cb, b) => [[cb.player.statuses.divinity, cb.energy], [1, b.energy + 3]]],
    exitStance: [{ op: 'exitStance' }, cb => [cb.player.statuses.wrath ?? 0, 0]],
    mantra: [{ op: 'mantra', amount: 3 }, cb => [cb.player.statuses.mantra, 3]],
    // scry: the player picks when evoked by a card (test picks 2, plus the played card); otherwise only status/curse cards go
    scry: [{ op: 'scry', count: 2 }, (cb, b, h) => [cb.discard.length, b.discard + (h === 'evoke' ? 3 : h === 'trigger' ? 1 : 0)]],
    discardThenDraw: [{ op: 'discardThenDraw', count: 1 }, (cb, b, h) => [[cb.hand.length, cb.discard.length], h === 'passive' ? [b.hand, b.discard + 1] : [b.hand - 1, b.discard + 2]]],
  };
  const missing = Object.keys(EFFECTS).filter(op => !CASES[op]);
  expect('すべての効果にオーブのテストがある', missing, []);
  let ran = 0;
  for (const [op, [eff, check]] of Object.entries(CASES)) {
    for (const how of ['passive', 'evoke', 'trigger'] as How[]) {
      c.orbs.set('t_orb', how === 'passive' ? { id: 't_orb', name: 't', desc: '', passive: [eff as never] } : how === 'evoke' ? { id: 't_orb', name: 't', desc: '', evoke: [eff as never] } : { id: 't_orb', name: 't', desc: '', triggers: [{ on: 'cardPlayed', effects: [eff as never] }] });
      const cb = orbBattle(['t_evoke', 't_noop', 'strike', 'defend', 'strike', 'defend', 'strike', 'defend'], { slots: 4 });
      cb.player.statuses = { weak: 2, strength: 2, ...(op === 'exitStance' ? { wrath: 1 } : {}) };
      cb.player.block = 3;
      drain(cb.channelOrb('plasma'));
      drain(cb.channelOrb('t_orb'));
      (cb as unknown as { lastTestOrb: unknown }).lastTestOrb = cb.orbs.find(o => o.id === 't_orb');
      const b = snap(cb);
      try {
        if (how === 'passive') fireEv(cb, 'turnEnd');
        else {
          play(cb, how === 'evoke' ? 't_evoke' : 't_noop');
          if (cb.choice) cb.choose(cb.choice.cards.slice(0, cb.choice.max).map(x => x.uid));
        }
        const [got, want] = check(cb, b, how);
        expect(`オーブの${how === 'passive' ? '通常効果' : how === 'evoke' ? '発動' : 'トリガー'}で ${op}`, got, want);
        ran++;
      } catch (err) { expect(`オーブの${how}で ${op} が止まらない`, String(err), ''); }
    }
  }
  c.orbs.delete('t_orb'); c.cards.delete('t_evoke'); c.cards.delete('t_noop'); c.cards.delete('t_disc');
  expect('オーブ×全効果のテスト数', ran, Object.keys(CASES).length * 3);
}
{ // choices: an evoke from a card asks the player; the same effect in an end-of-turn passive is decided automatically
  c.orbs.set('t_orb', { id: 't_orb', name: 't', desc: '', passive: [{ op: 'moveCards', from: 'hand', dest: 'exhaust', select: 'choose', count: 1 }], evoke: [{ op: 'moveCards', from: 'hand', dest: 'exhaust', select: 'choose', count: 1 }] });
  c.cards.set('t_evoke', { id: 't_evoke', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'self', keywords: ['innate'], effects: [{ op: 'evoke', orb: 't_orb' }] } as CardDef);
  const cb = orbBattle(['t_evoke', 'strike', 'defend', 'strike', 'defend', 'strike']);
  drain(cb.channelOrb('t_orb'));
  play(cb, 't_evoke');
  expect('カードからの発動はプレイヤーが選ぶ', !!cb.choice, true);
  cb.choose([cb.choice!.cards[0].uid]);
  drain(cb.channelOrb('t_orb'));
  fireEv(cb, 'turnEnd');
  expect('ターン終了の通常効果は自動で選ぶ', [cb.choice, cb.exhaustPile.length], [null, 2]);
  c.orbs.delete('t_orb'); c.cards.delete('t_evoke');
}

/* ----- ascension ----- */
{
  const lv = c.rules.ascension?.levels ?? [];
  const saved = c.rules.ascension;
  c.rules.ascension = { levels: [
    { name: 'a1', rules: { map: { weights: { elite: 99 } } } },
    { name: 'a2', enemyHp: { normal: 110 }, enemyDamage: { normal: 110 } },
    { name: 'a3', enemyHp: { normal: 110 } },
    { name: 'a4', maxHp: -5, startHp: 50, startCards: ['wound'], rules: { potions: { slots: 1 } } },
    { name: 'a5', actHealPercent: 50, shopPrice: 120, upgradedChance: 50, rules: { unknownRamp: false } },
  ] };
  const base = c.rules.map.weights.elite;
  expect('アセンション: ルール差分は元の rules を変えない', [rulesOf(c, 1).map.weights.elite, c.rules.map.weights.elite, rulesOf(c, 0) === c.rules], [99, base, true]);
  expect('アセンション: 倍率は掛け算で重なる', Math.round(ascMods(c, 3).enemyHp.normal * 100), 121);
  expect('アセンション: レベルは上限で止まる', ascMods(c, 99).level, 5);
  const ch = c.characters.get(char)!;
  const r0 = newRun(c, char, 7), r4 = newRun(c, char, 7, 4);
  expect('アセンション: 開始時の最大HP・HP・呪い・ポーション枠', [r4.asc, r4.maxHp, r4.hp, r4.deck.length - r0.deck.length, r4.deck.at(-1)!.id, r4.potions!.length],
    [4, ch.hp - 5, Math.round((ch.hp - 5) * 0.5), 1, 'wound', 1]);
  expect('アセンション0は今までどおり', [r0.asc, r0.maxHp, r0.hp], [undefined, ch.hp, ch.hp]);
  const fight = (asc: number, pool: 'normal' | 'elite') => { const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: [], relics: [], enemies: ['dummy'], seeds: { battle: 1, ai: 1 }, asc, pool }); cb.start(); return cb; };
  const n2 = fight(2, 'normal'), e2 = fight(2, 'elite');
  expect('アセンション: 通常敵のHPと攻撃', [n2.enemies[0].maxHp, n2.intentInfo(n2.enemies[0])?.damage], [110, 11]);
  expect('アセンション: 別の pool には効かない', [e2.enemies[0].maxHp, e2.intentInfo(e2.enemies[0])?.damage], [100, 10]);
  expect('アセンション: 式の asc', n2.exprVars({ source: n2.player, vars: {} }).asc, 2);
  const r5 = newRun(c, char, 7, 5);
  expect('アセンション: ショップ価格', shopPrice(c, r5, 100), 120);
  expect('アセンション: 強化済みカードの確率は幕の設定にも掛かる', [ascMods(c, 5).upgradedChance, ascMods(c, 4).upgradedChance], [0.5, 1]);
  // our own run rules ("?" ramp etc.) read the run's ascension rules too
  r5.unknownBonus = { battle: 50 };
  expect('アセンション: ？マスの重みもアセンションのルールを読む', unknownWeights(c, r5).find(([k]) => k === 'battle')?.[1], c.rules.unknown?.battle);
  r5.hp = r5.maxHp - 40; const before = r5.hp;
  startAct(c, r5, 1);
  const pct = (c.rules.acts?.[1]?.healPercent ?? 100) * 0.5;
  expect('アセンション: 幕間の回復', r5.hp - before, Math.ceil(40 * pct / 100));
  c.rules.ascension = saved;
  expect('基本パックのアセンションのカードがある', lv.flatMap(l => l.startCards ?? []).every(id => c.cards.has(id)), true);
  // the curse cannot be removed or transformed, in the shop or by events
  const rb = newRun(c, char, 7, 6);
  const bane = rb.deck.find(x => x.id === 'ascenders_bane')!;
  expect('除去不可: 削除・変化の候補に出ない', [choiceCandidates(c, rb, { op: 'remove', count: 1, prompt: '', from: 'event' }).some(x => x.uid === bane.uid), choiceCandidates(c, rb, { op: 'transform', count: 1, prompt: '', from: 'event' }).some(x => x.uid === bane.uid)], [false, false]);
  const rs = newRun(c, char, 7, 6); rs.deck = rs.deck.filter(x => x.id === 'ascenders_bane'); rs.gold = 999; rs.shop = makeShop(c, rs, new Rng(1));
  expect('除去不可: 外せるカードが無ければショップの削除は始まらない', startRemoval(c, rs), { ok: false, reason: 'empty' });
  // score: +5% per level
  const s0 = newRun(c, char, 7), s4 = newRun(c, char, 7, 4);
  s0.stats.floors = s4.stats.floors = 10; s0.stats.kills = s4.stats.kills = 8; s0.gold = s4.gold;
  expect('スコア: アセンション1につき5%増える', runScore(c, s4), Math.round(runScore(c, s0) * 1.2));
}

/* ----- css ----- */
{
  expect('説明つきのひな形はルールどおり', lintCss(cssStarter('t')).length, 0);
  const bad = lintCss('.t-button { width: 10px; }\n@import url("https://x/y.css");\n[data-bind="hand"] .card { border-radius: 2px; }');
  expect('CSSのルール: 大きさ・外部ファイル', bad.map(i => [i.line, i.rule]), [[1, 'layout'], [2, 'external']]);
}

// every card's text must render during combat too (text params such as a choice prompt are not expressions)
{
  const cb = battle(['strike']);
  const broken: string[] = [];
  for (const d of c.cards.values()) {
    for (const def of [d, { ...d, ...(d.upgrade ?? {}) }]) {
      try { describeCard(c, def, cb, cb.enemies[0]); } catch (e) { broken.push(`${d.id}: ${(e as Error).message}`); }
    }
  }
  expect('戦闘中に全カードの説明文が作れる', broken, []);
  const def = { id: '__p', name: 'p', type: 'skill', rarity: 'special', cost: 1, target: 'none', text: '捨て札のアタックを{0}枚選んで手札に戻す', effects: [{ op: 'moveCards', from: 'discard', dest: 'hand', count: 1, filter: 'attack', prompt: '手札に戻すカードを選ぶ' }] } as CardDef;
  expect('案内文つきのカードの説明文', describeCard(c, def, cb).map(l => l.map(p => p.t).join('')).join(' / '), '捨て札のアタックを1枚選んで手札に戻す');
}
// no card text, in or out of combat, upgraded or enchanted, shows "?", "{…}" or a variable name ("self.block", "target.hp <= 0")
{
  const cb = battle(['strike']);
  const leak = /[?？{}]|[A-Za-z_$][\w$]*[._][\w$]+|==|>=|<=|&&|\|\||undefined|NaN/;
  const txt = (l: { t: string }[][]) => l.map(x => x.map(p => p.t).join('')).join(' / ');
  const bad: string[] = [];
  for (const d of c.cards.values()) for (const up of [false, true]) for (const ench of [undefined, ...Object.keys(c.rules.enchantments ?? {})]) {
    if (up && !d.upgrade) continue;
    const def = cardView(c, { id: d.id, up, ench });
    for (const s of [txt(describeCard(c, def)), txt(describeCard(c, def, cb, cb.enemies[0])), txt(describeCard(c, def, cb))]) if (leak.test(s)) { bad.push(`${d.id}${up ? '+' : ''}${ench ? `(${ench})` : ''}: ${s}`); break; }
  }
  expect('説明文に「?」や変数名が出ない', bad.slice(0, 5), []);
  const line = (id: string, o: { ench?: string } = {}) => txt(describeCard(c, cardView(c, { id, up: false, ...o })));
  expect('戦闘の外: 式の数値は基本の値（暴走）', line('rampage').split(' / ')[0], '8ダメージを与える');
  expect('戦闘の外: 全部が変数の数値は書かない（体当たり）', line('body_slam'), 'ブロック値と同じダメージを与える');
  if (c.rules.enchantments?.t_over) expect('エンチャントしても手書きの説明は残る', line('feed', { ench: 't_over' }).includes('これで倒すと'), true);
  if (c.rules.enchantments?.t_over) expect('用語の説明にエンチャント', glossary(c, cardView(c, { id: 'strike', up: false, ench: 't_over' }))[0]?.name, c.rules.enchantments.t_over.name);
  const inst: CardInst = { uid: 999, id: 'rampage', up: false, vars: { growth: 10 } };
  const cb2 = battle(['rampage']); cb2.player.statuses.strength = 2;
  expect('戦闘中: 式の数値にカードの変数と筋力が乗る（暴走）', txt(describeCard(c, cardView(c, inst), cb2, cb2.enemies[0], inst)).split(' / ')[0], '20ダメージを与える');
}

/* ----- Slay the Spire-like run rules -----
   the base pack leaves most of these off, so the blocks below run with their own rules, events and relics */
const baseRules = structuredClone(c.rules);
c.rules.startEvent = 't_start';
c.rules.rewards.rareOffset = { start: -5, step: 1, max: 40 };
c.rules.unknown = { event: 85, battle: 10, shop: 3, treasure: 2 };
c.rules.unknownRamp = true;
c.rules.rewards.relicRarity = { common: 50, uncommon: 33, rare: 17 };
c.rules.chests = [{ id: 'small', weight: 50, relic: { common: 75, uncommon: 25 }, gold: [23, 27], goldChance: 50 }, { id: 'large', weight: 50, relic: { uncommon: 75, rare: 25 } }];
c.rules.enchantments = {
  t_over: { name: '過負荷', desc: 'HPを失い追加でダメージ', types: ['attack'], before: [{ op: 'loseHp', amount: 2 }], effects: [{ op: 'damage', amount: 4 }] },
  t_light: { name: '軽量化', cost: -1, keywords: ['exhaust'] },
};
c.relics.set('t_log', { id: 't_log', name: '訓練の記録', rarity: 'special', desc: '', restActions: [{ id: 't_train', label: '鍛錬する', effects: [{ op: 'gainMaxHp', amount: 3 }] }] });
c.events.set('t_start', { id: 't_start', name: '始まり', startOnly: true, pages: { start: { text: '', options: [
  { label: 'ゴールド', effects: [{ op: 'gainGold', amount: 100 }] },
  { label: '交換', effects: [{ op: 'loseRelic', relic: c.characters.get(char)!.relics[0] }, { op: 'gainRelic', rarity: 'boss' }] }] } } });
{
  // the start event (Neow): rules.startEvent
  const run = newRun(c, char, 11);
  expect('冒険は最初のイベントから始まる', [run.phase, run.event?.id], ['event', 't_start']);
  const swap = eventOptions(c, run).find(o => o.option.label.includes('交換'))!;
  const starter = run.relics.find(r => c.relics.get(r)?.rarity === 'starter');
  chooseEventOption(c, run, swap.index, false);
  expect('初期レリックを失いボスのレリックを得る', [run.relics.includes(starter!), run.relics.some(r => c.relics.get(r)?.rarity === 'boss')], [false, true]);
  leaveEvent(run);
  expect('イベントの後はマップ', run.phase, 'map');
  expect('? マスの出るイベントに開始専用は出ない', [...Array(30)].some(() => pickEvent(c, run, new Rng(Math.random() * 1e9 >>> 0))?.startOnly), false);
}
{
  // the boss is chosen with the map and fought at the boss node
  const run = newRun(c, char, 21); leaveEvent(run);
  const boss = run.map.bossEncounter;
  expect('ボスはマップと一緒に決まる', c.encounters.get(boss ?? '')?.pool, 'boss');
  run.at = { floor: run.map.floors.length - 1, col: run.map.floors[run.map.floors.length - 1].findIndex(Boolean) };
  enterNode(c, run, run.map.boss);
  expect('ボスのマスでは予告どおりのボス', run.encounter, boss);
}
{
  // rare-card pity
  const w = withRareOffset({ common: 60, uncommon: 37, rare: 3 }, -5);
  expect('レアの補正: 負ならレアが0まで下がる', [w.rare, w.common], [0, 63]);
  const w2 = withRareOffset({ common: 60, uncommon: 37, rare: 3 }, 10);
  expect('レアの補正: 正ならコモンから移る', [w2.rare, w2.common, w2.uncommon], [13, 50, 37]);
  const run = newRun(c, char, 31); leaveEvent(run);
  expect('補正は -5 から', run.rareOffset, -5);
}
{
  // "?" rooms: missed outcomes ramp up, a hit resets
  const run = newRun(c, char, 41); leaveEvent(run);
  const w0 = Object.fromEntries(unknownWeights(c, run));
  expect('? マスの最初の重み', [w0.battle, w0.shop, w0.treasure, w0.event], [10, 3, 2, 85]);
  run.unknownBonus = { battle: 10, shop: 3, treasure: 2 };
  const w1 = Object.fromEntries(unknownWeights(c, run));
  expect('外れが続くと上がり、イベントは残り', [w1.battle, w1.shop, w1.treasure, w1.event], [20, 6, 4, 70]);
}
{
  // relic rarity: rarity first, then a relic of that rarity
  c.relics.set('t_rare', { id: 't_rare', name: 'レア', rarity: 'rare', desc: '' });
  const run = newRun(c, char, 51); leaveEvent(run);
  const n: Record<string, number> = {};
  const rng = new Rng(5);
  for (let i = 0; i < 3000; i++) { const id = pickRelic(c, run, rng)!; const r = c.relics.get(id)!.rarity; n[r] = (n[r] ?? 0) + 1; }
  expect('レリックのレア度は設定の比に近い（レア 17%前後。レアが1つしか無くても）', Math.abs(n.rare / (n.rare + n.common + n.uncommon) - 0.17) < 0.03, true);
  c.relics.delete('t_rare');
}
{
  // treasure chests
  const run = newRun(c, char, 61); leaveEvent(run);
  const t = run.map.floors.flat().find(x => x?.type === 'treasure')!;
  run.at = { floor: t.floor - 1, col: t.col };
  enterNode(c, run, t);
  expect('宝箱には大きさがある', ['small', 'large'].includes(run.pending?.chest ?? ''), true);
  expect('宝箱のレリック', !!run.pending?.relic, true);
}
{
  // enchantments
  const inst: CardInst = { uid: 9001, id: 'strike', up: false };
  const base = cardView(c, inst);
  const en = cardView(c, { ...inst, ench: 't_over' });
  expect('過負荷: 効果が前後に増える', [en.effects.length, en.effects[0].op, en.effects[en.effects.length - 1].op], [base.effects.length + 2, 'loseHp', 'damage']);
  const lw = cardView(c, { ...inst, ench: 't_light' });
  expect('軽量化: コスト-1と廃棄', [lw.cost, lw.keywords?.includes('exhaust')], [Math.max(0, (base.cost as number) - 1), true]);
  expect('アタック用はスキルに付かない', canEnchant(c, { uid: 1, id: 'defend', up: false }, 't_over'), false);
  const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: [{ ...inst, ench: 't_over' }], relics: [], enemies: ['dummy'], seeds: { battle: 1, ai: 1 } });
  cb.start();
  const hp = cb.enemies[0].hp; play(cb, 'strike');
  expect('過負荷の打撃: HP2を失い追加4ダメージ', [cb.player.hp, hp - cb.enemies[0].hp], [68, (base.effects[0].amount as number) + 4]);
  const run = newRun(c, char, 71); leaveEvent(run);
  const ctx = makeCtx(c, run, 'event', false);
  runRunEffects(ctx, [{ op: 'enchantCards', ench: 't_light', count: 1 }]);
  expect('イベントでカードにエンチャント', run.deck.filter(x => x.ench === 't_light').length, 1);
}
{
  // rest-site actions from relics
  const run = newRun(c, char, 81); leaveEvent(run);
  const fromRules = new Set((c.rules.rest.actions ?? []).map(a => a.id));
  const fromRelics = () => restActions(c, run).map(a => a.id).filter(id => !fromRules.has(id));
  expect('レリックが無ければ追加の行動は無い', fromRelics().length, 0);
  run.relics.push('t_log');
  const hp = run.maxHp;
  expect('レリックの行動「鍛錬する」', fromRelics(), ['t_train']);
  doRestAction(c, run, 't_train', false);
  expect('鍛錬で最大HP+3', run.maxHp, hp + 3);
}
for (const k of Object.keys(c.rules)) delete (c.rules as unknown as Record<string, unknown>)[k];
Object.assign(c.rules, baseRules);
c.events.delete('t_start'); c.relics.delete('t_log');

{
  // keys (Slay the Spire): an act that needs relics (ActDef.when), a fixed map (map.layout), key elite / chest / rest action
  const R = c.rules;
  const saved = { acts: R.acts, keys: R.keys, rest: R.rest };
  const enc = (pool: string) => [...c.encounters.values()].find(e => e.pool === pool)!.id;
  c.relics.set('__key_a', { id: '__key_a', name: 'A', rarity: 'special', desc: '' });
  c.relics.set('__key_b', { id: '__key_b', name: 'B', rarity: 'special', desc: '' });
  c.relics.set('__key_c', { id: '__key_c', name: 'C', rarity: 'special', desc: '' });
  R.acts = [{ name: '1' }, { name: '2', when: 'relic.__key_a == 1 && relic.__key_b == 1 && relic.__key_c == 1', map: { layout: ['rest', 'shop', { type: 'elite', encounter: enc('elite') }] } }];
  R.keys = { elite: { relic: '__key_a', buffs: [{ strength: 5 }] }, treasure: '__key_b' };
  R.rest = { ...R.rest, actions: [{ id: '__forge', label: 'f', when: 'relic.__key_c == 0', effects: [{ op: 'gainRelic', relic: '__key_c' }] }] };
  // key elite: one elite of the map carries the key; its enemies start buffed; beating it adds the key to the reward
  let run = newRun(c, char, 1);
  for (let s = 2; s < 60 && !run.map.floors.flat().some(n => n?.type === 'elite'); s++) run = newRun(c, char, s);
  leaveEvent(run);
  const keyed = run.map.floors.flat().filter(n => n?.key);
  expect('鍵を持つエリートは地図に1つ', [keyed.length, keyed[0]?.type, keyed[0]?.key, keyed[0]?.keyBuff], [1, 'elite', '__key_a', { strength: 5 }]);
  run.at = { floor: keyed[0]!.floor, col: keyed[0]!.col }; run.encounter = enc('elite'); run.phase = 'battle';
  const cb = startCombat(c, run); cb.start();
  const own = c.enemies.get(cb.enemies[0].def)!.statuses?.strength ?? 0;
  expect('鍵を持つエリートは強化されている', cb.enemies[0].statuses.strength, own + 5);
  cb.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb as unknown as { phase: string }).phase = 'won';
  finishCombat(c, run, cb);
  expect('鍵は報酬に追加される', [run.pending?.keyRelic, !!run.pending?.relic], ['__key_a', true]);
  takeKeyRelic(c, run);
  expect('鍵を取る', [run.relics.includes('__key_a'), run.pending?.relicTaken ?? false], [true, false]);
  leaveNode(run, c);
  expect('鍵を持っていれば地図に鍵のエリートは出ない', generateMap(c, new Rng(5), 0, undefined, R, run.relics).floors.flat().some(n => n?.key), false);
  // chest: the key in place of the chest's relic
  run.at = null; enterNode(c, run, { floor: 0, col: 0, type: 'treasure', next: [], x: 0.5 });
  const chestRelic = run.pending?.relic;
  expect('宝箱に鍵も入っている', [run.pending?.altRelic, !!chestRelic], ['__key_b', true]);
  takeAltRelic(c, run); takeRelic(c, run);
  expect('鍵を取ると宝箱のレリックは取れない', [run.relics.includes('__key_b'), run.relics.includes(chestRelic!)], [true, false]);
  leaveNode(run, c);
  // rest action
  expect('休憩で鍵を得る行動', restActions(c, run).map(a => a.id), ['__forge']);
  doRestAction(c, run, '__forge', false);
  expect('休憩で鍵を得た・次からは出ない', [run.relics.includes('__key_c'), restActions(c, run).length], [true, 0]);
  // the act's boss: without every key the run ends here, with them the next act opens on a fixed map
  const bossWin = (r: typeof run) => {
    r.at = { floor: r.map.floors.length, col: r.map.boss.col }; r.encounter = enc('boss'); r.phase = 'battle';
    const b = startCombat(c, r); b.start(); b.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (b as unknown as { phase: string }).phase = 'won';
    finishCombat(c, r, b);
  };
  const noKeys = newRun(c, char, 3); leaveEvent(noKeys); noKeys.relics.push('__key_a', '__key_b');
  bossWin(noKeys);
  expect('鍵が揃わなければ第1幕のボスでクリア', noKeys.phase, 'won');
  bossWin(run);
  expect('鍵が揃えば次の幕へ', [run.phase, run.pending?.nextAct], ['reward', true]);
  leaveNode(run, c); leaveEvent(run);
  expect('決まった地図: 1本道', run.map.floors.map(row => row.filter(Boolean).map(n => n!.type).join()), ['rest', 'shop', 'elite']);
  enterNode(c, run, run.map.floors[0].find(Boolean)!); leaveNode(run, c);
  enterNode(c, run, run.map.floors[1].find(Boolean)!); leaveNode(run, c);
  enterNode(c, run, run.map.floors[2].find(Boolean)!);
  expect('決まった地図: 遭遇も決まっている', run.encounter, enc('elite'));
  Object.assign(R, saved);
  if (!saved.keys) delete R.keys;
  for (const k of ['__key_a', '__key_b', '__key_c']) c.relics.delete(k);
}

{
  // Combat.clone (simulator lookahead): independent, and replays identically for every character's real deck
  for (const ch of c.characters.keys()) {
    const run = newRun(c, ch, 91);
    const mk = (headless: boolean) => {
      const cb = new Combat(c, { charId: ch, hp: run.hp, maxHp: run.maxHp, deck: run.deck, relics: run.relics, enemies: ['dummy', 'dummy'], seeds: { battle: 5, ai: 6 } });
      cb.headless = headless; cb.start(); return cb;
    };
    // play the first playable card each step, end the turn when nothing is playable; answer choices with the first cards
    const step = (cb: Combat) => {
      const i = cb.hand.findIndex(x => cb.canPlay(x));
      if (i >= 0) cb.play(i, cb.enemies.find(e => e.alive)?.uid); else cb.endTurn();
      while (cb.choice) cb.choose(cb.choice.cards.slice(0, cb.choice.max).map(x => x.uid));
    };
    const state = (cb: Combat) => JSON.stringify([cb.snapshot(), cb.rng.state, cb.ai.state, cb.tally, cb.relics]);
    const a = mk(false);
    for (let k = 0; k < 7 && !a.over; k++) step(a);
    const b = a.clone();
    expect(`${ch}: 複製は元と同じ状態`, state(b), state(a));
    for (let k = 0; k < 30 && !a.over; k++) { step(a); step(b); }
    expect(`${ch}: 複製と元に同じ手を打つと同じ結果`, state(b), state(a));
    const before = state(a);
    const d = a.clone(); for (let k = 0; k < 10 && !d.over; k++) step(d);
    expect(`${ch}: 複製を動かしても元は変わらない`, state(a), before);
    const h = mk(true); h.eventLog = [];
    const s = mk(false);
    for (let k = 0; k < 40 && !s.over; k++) { step(s); step(h); }
    expect(`${ch}: headless でも同じ結果`, state(h), state(s));
    expect(`${ch}: headless は画面用のフレームを返さない`, h.endTurn().length, 0);
    expect(`${ch}: headless でもイベントは記録できる`, h.eventLog.length > 0, true);
  }
  const cb = battle(['strike']);
  (cb as unknown as { pending: unknown }).pending = { req: {}, gen: null };
  let threw = false; try { cb.clone(); } catch { threw = true; }
  expect('選択待ちの戦闘は複製できない', threw, true);
}

/* ----- cards in hand: handModifiers, tags; forEach; status max; enemies.attacking ----- */
{
  const card = (d: Partial<CardDef> & { id: string }) => c.cards.set(d.id, { name: d.id, type: 'skill', rarity: 'special', cost: 0, target: 'none', effects: [], ...d } as CardDef);
  card({ id: '__shield', tags: ['armor'], keywords: ['retain'], handModifiers: [{ stat: 'attackTaken', op: 'add', value: -2 }], upgrade: { handModifiers: [{ stat: 'attackTaken', op: 'add', value: -3 }] } });
  card({ id: '__spear', tags: ['armor'], keywords: ['retain'], handModifiers: [{ stat: 'attackDealt', op: 'add', value: 3 }] });
  card({ id: '__helm', tags: ['armor'], keywords: ['retain'], handModifiers: [{ stat: 'drawPerTurn', op: 'add', value: 1 }] });
  card({ id: '__contest', type: 'attack', target: 'enemy', effects: [{ op: 'damage', amount: '6 + hand.tag.armor * 5' }] });
  card({ id: '__drop_armor', effects: [{ op: 'moveCards', from: 'hand', dest: 'exhaust', select: 'all', tag: 'armor' }] });
  card({ id: '__volley', type: 'attack', target: 'all_enemies', effects: [{ op: 'forEach', effects: [{ op: 'damage', amount: 1, times: 'target.__lock' }, { op: 'removeStatus', status: '__lock', to: 'target' }] }] });
  card({ id: '__retreat', effects: [{ op: 'block', amount: 'enemies.attacking * 4' }] });
  c.statuses.set('__lock', { id: '__lock', name: '照準', kind: 'buff', stacking: 'intensity', desc: '', max: 12 });

  { const cb = battle(['__shield', 'defend']); cb.endTurn(); expect('手札の盾: 受ける攻撃-2', cb.player.hp, 70 - 8); }
  { const cb = battle(['__shield+', 'defend']); cb.endTurn(); expect('強化した盾: 受ける攻撃-3', cb.player.hp, 70 - 7); }
  { const cb = battle(['__spear', 'strike']); play(cb, 'strike'); expect('手札の槍: 攻撃+3', cb.enemies[0].hp, 100 - 9); }
  { const cb = battle(['__spear', 'strike', '__drop_armor']); play(cb, 'strike'); const hp = cb.enemies[0].hp; play(cb, '__drop_armor'); expect('タグで絞って廃棄', cb.exhaustPile.map(x => x.id), ['__spear']); expect('廃棄後は補正なし', hp, 91); }
  { const cb = battle(['__shield', '__spear', '__contest']); play(cb, '__contest'); expect('hand.tag.armor で威力が伸びる', cb.enemies[0].hp, 100 - (6 + 10 + 3)); }
  {
    const deck = ['__helm', ...Array(9).fill('defend')];
    const cb = battle(deck);
    const h0 = cb.hand.length;
    cb.endTurn();
    expect('手札の兜: 引く枚数+1（保留の兜＋6枚）', [h0, cb.hand.length], [5, 7]);
  }
  {
    const deck: CardInst[] = ['__volley'].map(id => ({ uid: uid++, id, up: false }));
    const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck, relics: [], enemies: ['dummy', 'dummy'], seeds: { battle: 1, ai: 1 } });
    cb.start();
    cb.enemies[0].statuses = { __lock: 2 }; cb.enemies[1].statuses = { __lock: 3 };
    play(cb, '__volley');
    expect('一人ずつ: 敵ごとに照準の数だけ当たる', cb.enemies.map(e => e.hp), [98, 97]);
    expect('一人ずつ: 照準を消費', cb.enemies.map(e => e.statuses.__lock ?? 0), [0, 0]);
  }
  { const cb = battle(['strike']); cb.addStatus(cb.enemies[0], '__lock', 20); expect('状態の上限 12', cb.enemies[0].statuses.__lock, 12); cb.addStatus(cb.enemies[0], '__lock', 1); expect('上限で止まる', cb.enemies[0].statuses.__lock, 12); }
  { const cb = battle(['__retreat']); play(cb, '__retreat'); expect('enemies.attacking: 攻撃予定の敵の数', cb.player.block, 4); }
  { const cb = battle(['__retreat']); cb.enemies[0].intent = 'wait'; play(cb, '__retreat'); expect('攻撃予定でなければ0', cb.player.block, 0); }
  for (const id of ['__shield', '__spear', '__helm', '__contest', '__drop_armor', '__volley', '__retreat']) c.cards.delete(id);
  c.statuses.delete('__lock');
}

/* ----- held cards, playing from the hand, keywords given in a fight, discover, gold, buffs, statuses that change the rules ----- */
{
  const card = (d: Partial<CardDef> & { id: string }) => c.cards.set(d.id, { name: d.id, type: 'skill', rarity: 'special', cost: 0, target: 'none', effects: [], ...d } as CardDef);
  const status = (d: Record<string, unknown> & { id: string }) => c.statuses.set(d.id, { name: d.id, kind: 'buff', stacking: 'intensity', desc: '', ...d } as never);
  const S = (n: number) => Array(n).fill('strike') as string[];
  card({ id: '__held', keywords: ['retain'], effects: [{ op: 'block', amount: '5 + card.held * 3', raw: true }] });
  { const cb = battle(['__held']); cb.endTurn(); expect('保留したターン数を数える', cb.hand[0]?.held, 1); play(cb, '__held'); expect('card.held を式で読め、使うと数え直し', [cb.player.block, cb.discard[0]?.held], [8, undefined]); }
  card({ id: '__play', effects: [{ op: 'playCard', keyword: 'retain' }] });
  card({ id: '__big', type: 'attack', cost: 3, target: 'enemy', keywords: ['retain'], effects: [{ op: 'damage', amount: 20 }] });
  { const cb = battle(['__play', '__big', 'strike']); const e = cb.energy; play(cb, '__play'); expect('手札のカードを使う: キーワードで絞る', cb.choice?.cards.map(x => x.id), ['__big']); cb.choose([cb.choice!.cards[0].uid]); expect('手札のカードをコストなしで使う', [cb.enemies[0].hp, cb.energy], [80, e]); }
  card({ id: '__kw', effects: [{ op: 'addKeyword', keyword: 'retain', which: 'hand', count: 1 }] });
  { const cb = battle(['__kw', 'strike', 'defend']); play(cb, '__kw'); const x = cb.choice!.cards[0]; cb.choose([x.uid]); cb.endTurn(); expect('付けた保留で次のターンも手札に残る', cb.hand.find(y => y.uid === x.uid)?.held, 1); }
  for (const n of [1, 2, 3, 4]) card({ id: `__d${n}`, cost: 2, tags: ['__pool'] });
  card({ id: '__disc', effects: [{ op: 'discover', tag: '__pool', options: 3, free: true }] });
  { const cb = battle(['__disc']); play(cb, '__disc'); expect('候補から選ぶ: 3枚見せる', cb.choice?.cards.length, 3); const x = cb.choice!.cards[0]; cb.choose([x.uid]); expect('候補から選ぶ: コスト0で手札に', [cb.hand.some(y => y.uid === x.uid), cb.costOf(x)], [true, 0]); }
  card({ id: '__vars', effects: [{ op: 'block', amount: 'floor(gold / 30) + self.buffs * 100', raw: true }] });
  {
    const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: [{ uid: uid++, id: '__vars', up: false }], relics: [], enemies: ['dummy'], seeds: { battle: 1, ai: 1 }, gold: 300, battleStatuses: { strength: 1 } });
    cb.start(); play(cb, '__vars'); expect('所持金と強化の数を式で読める', cb.player.block, 110);
  }
  status({ id: '__keep', flags: ['retainHand'] });
  { const cb = battle(['strike', 'defend']); cb.addStatus(cb.player, '__keep', 1); const u = cb.hand.map(x => x.uid); cb.endTurn(); expect('手札を捨てない状態', cb.hand.map(x => x.uid), u); }
  status({ id: '__endure', flags: ['endure'] });
  { const cb = battle(['strike'], { playerHp: 5 }); cb.addStatus(cb.player, '__endure', 1); cb.loseHp(cb.player, 99); expect('HP1で踏みとどまり、1減る', [cb.player.hp, cb.over, cb.player.statuses.__endure ?? 0], [1, false, 0]); }
  status({ id: '__fear', triggers: [{ on: 'debuffApplied', if: { status: 'weak' }, effects: [{ op: 'block', amount: 4, raw: true }] }] });
  { const cb = battle(['strike']); cb.addStatus(cb.player, '__fear', 1); cb.addStatus(cb.enemies[0], 'vulnerable', 1, cb.player); const a = cb.player.block; cb.addStatus(cb.enemies[0], 'weak', 1, cb.player); expect('状態の種類で絞るトリガー', [a, cb.player.block], [0, 4]); }
  status({ id: '__wild', modifiers: [{ stat: 'randomTarget', op: 'add', value: 1 }] });
  {
    let stray = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: [{ uid: uid++, id: 'strike', up: false }], relics: [], enemies: ['dummy', 'dummy'], seeds: { battle: seed, ai: 1 } });
      cb.start(); cb.addStatus(cb.player, '__wild', 1); cb.play(0, cb.enemies[1].uid); if (cb.enemies[0].hp < 100) stray++;
    }
    expect('randomTarget: 選んだ敵と別の敵にも当たる', stray > 0 && stray < 12, true);
  }
  { const cb = battle(S(1)); cb.gainBlock(cb.enemies[0], 0); const second = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: S(3).map(id => ({ uid: uid++, id, up: false })), relics: [], enemies: ['dummy', 'dummy'], seeds: { battle: 1, ai: 1 } });
    card({ id: '__two', type: 'attack', target: 'enemy', effects: [{ op: 'damage', amount: 5 }, { op: 'damage', amount: 5 }] });
    second.start(); second.enemies[0].hp = 3; second.hand.push({ uid: uid++, id: '__two', up: false }); second.play(second.hand.length - 1, second.enemies[0].uid);
    expect('途中で倒した敵への残りの効果は別の敵に移らない', second.enemies.map(e => e.hp), [0, 100]); }
  for (const id of ['__held', '__play', '__big', '__kw', '__d1', '__d2', '__d3', '__d4', '__disc', '__vars', '__two']) c.cards.delete(id);
  for (const id of ['__keep', '__endure', '__fear', '__wild']) c.statuses.delete(id);
}

/* ----- summon, minions, what an enemy's move says ----- */
{
  c.statuses.set('__minion', { id: '__minion', name: '手下', kind: 'buff', stacking: 'counter', desc: '', flags: ['minion'] } as never);
  c.enemies.set('__crew', { id: '__crew', name: '手下', hp: [10, 10], size: 'small', art: 'enemy.slime', statuses: { __minion: 1 }, moves: { hit: { name: '斬る', intent: 'attack', effects: [{ op: 'damage', amount: 4 }] } }, ai: { type: 'sequence', order: ['hit'] } } as EnemyDef);
  c.enemies.set('__captain', { id: '__captain', name: '船長', hp: [50, 50], size: 'medium', art: 'enemy.golem', moves: {
    call: { name: '呼ぶ', intent: 'buff', effects: [{ op: 'summon', enemy: '__crew', count: 2, max: 2 }] },
    drain: { name: '吸う', intent: 'attack', desc: '{0}ダメージ', live: '（今は{self.strength * 2}増える）', effects: [{ op: 'damage', amount: 6 }, { op: 'loseHp', amount: 3, to: 'target' }] } }, ai: { type: 'sequence', order: ['call', 'drain'] } } as EnemyDef);
  const cb = new Combat(c, { charId: char, hp: 70, maxHp: 70, deck: [{ uid: uid++, id: 'strike', up: false }], relics: [], enemies: ['__captain'], seeds: { battle: 1, ai: 1 } });
  cb.start(); cb.endTurn();
  expect('召喚: 呼んだ敵の両側に並び、出たターンは動かない', [cb.enemies.map(e => e.def), cb.player.hp], [['__crew', '__captain', '__crew'], 70]);
  const boss = cb.enemies[1];
  boss.statuses.strength = 2;
  expect('予告: 攻撃とは別に、直接失うHPも出る', [cb.intentInfo(boss)?.damage, cb.intentInfo(boss)?.pierce], [8, 3]);
  const d = c.enemies.get('__captain')!;
  expect('敵の技の説明: 戦闘中だけ今の数を足す', [describeMove(c, d, 'drain'), describeMove(c, d, 'drain', cb, boss)], ['6ダメージ', '8ダメージ（今は4増える）']);
  cb.loseHp(cb.enemies[0], 99); boss.intent = 'call'; cb.endTurn();
  expect('召喚: 倒れた場所に呼び直し、上限を超えない', cb.enemies.map(e => e.alive), [true, true, true]);
  cb.loseHp(cb.enemies[1], 99);
  expect('手下: 率いる敵が倒れると一緒にいなくなり勝利', [cb.enemies.some(e => e.alive), cb.phase], [false, 'won']);
  for (const id of ['__crew', '__captain']) c.enemies.delete(id);
  c.statuses.delete('__minion');
  const bad: string[] = [];
  for (const e of c.enemies.values()) for (const k of Object.keys(e.moves)) { const t = describeMove(c, e, k); if (!t || /[{}?]|undefined|NaN/.test(t)) bad.push(`${e.id}.${k}: ${t}`); }
  expect('すべての敵の技に説明が出る', bad, []);
}

/* ----- result screen totals ----- */
{
  const at = (me: number, foe: number, block = 0) => ({ me: { hp: me, block }, enemies: [{ uid: 9, hp: foe }] });
  const play = (card: string, ...s: Parameters<typeof at>) => ({ k: 'play', uid: 1, card, ...at(...s) });
  const log = (entries: unknown[]) => ({ entries } as never);
  const setup = { hp: 50 };
  const won = { t: 'battle', result: 'won', turns: 3, setup, log: [{ k: 'turn', ...at(50, 30) }, play('a', 50, 24), play('a+', 50, 24, 12), { k: 'endTurn', ...at(43, 26) }, play('b*x', 43, 0)] };
  const clean = { t: 'battle', result: 'won', turns: 1, setup, log: [{ k: 'turn', ...at(50, 5) }, { k: 'potion', ...at(50, 5) }, play('a', 50, 0)] };
  expect('結果の集計: 強化や刻印の違いは同じカードに数え、途中でやめた戦闘は数えない',
    battleTotals(log([won, { t: 'step', goldChange: 20 }, { t: 'step', goldChange: -15 }, { t: 'battle', setup, log: [play('b', 10, 0)] }, { t: 'resume' }, clean])),
    { fights: 2, turns: 4, cards: 4, potions: 1, dealt: 37, taken: 7, unhurt: 1, block: 12, gold: 20, hit: { id: 'b', n: 26 }, top: { id: 'a', n: 3 } });
  expect('結果の集計: 途中からの記録では出さない', battleTotals(log([{ t: 'resume', partial: true }, won])), null);
}

// ===== プレイ記録: 記録した操作だけで、同じ戦闘を最後まで再現できる =====
{
  const picks = new Rng(5);
  for (const id of c.characters.keys()) {
    const run = newRun(c, id, 4242, 10);
    const rec = new PlayLogger(c); rec.begin(run);
    for (const x of ['fire_potion']) if (c.potions.has(x)) givePotion(run, x);
    run.at = { floor: 0, col: run.map.floors[0].findIndex(Boolean) }; run.phase = 'battle';
    run.encounter = [...c.encounters.values()].find(e => e.pool === 'normal')!.id;
    rec.step(run);
    const cb = startCombat(c, run);
    rec.battleStart(run); cb.start(); rec.battleDid(cb, null);
    for (let n = 0; n < 400 && !cb.over; n++) {
      if (cb.choice) {
        const req = cb.choice, uids = req.cards.slice(0, Math.max(req.min, picks.int(0, req.max))).map(x => x.uid);
        const f = cb.choose(uids);
        rec.battleDid(cb, { k: 'choose', prompt: req.prompt, from: req.cards.map(cardLabel), uids, picked: [] }, f); continue;
      }
      const slot = cb.potions.findIndex((p, i) => p && cb.canUsePotion(i)), target = cb.enemies.find(e => e.alive)!.uid;
      if (slot >= 0) { const potion = cb.potions[slot]!; rec.battleDid(cb, { k: 'potion', slot, potion, target }, cb.usePotion(slot, target)); continue; }
      const can = cb.hand.map((x, i) => [x, i] as const).filter(([x]) => cb.canPlay(x));
      if (!can.length || picks.chance(.1)) { rec.battleDid(cb, { k: 'endTurn' }, cb.endTurn()); continue; }
      const [card, i] = picks.pick(can), label = cardLabel(card);
      rec.battleDid(cb, { k: 'play', uid: card.uid, card: label, target }, cb.play(i, target));
    }
    const saved = JSON.parse(JSON.stringify(rec.log!)) as typeof rec.log;
    const b = saved!.entries.find(e => e.t === 'battle') as BattleEntry;
    const again = replayBattle(c, b);
    const state = (x: Combat) => [x.phase, x.turn, x.player.hp, x.energy, x.player.statuses, x.enemies.map(e => [e.hp, e.statuses]), x.hand.map(h => h.uid), x.rng.state];
    expect(`プレイ記録: ${id} の戦闘を記録から再現`, state(again), state(cb));
    expect(`プレイ記録: ${id} の結果とターンの数`, [b.result, b.log.filter(x => x.k === 'turn').length], [cb.phase, cb.phase === 'won' || cb.phase === 'lost' ? new Set(b.log.flatMap(x => x.k === 'turn' ? [x.turn] : [])).size : -1]);
  }
  const run = newRun(c, char, 7), rec = new PlayLogger(c); rec.begin(run);
  rec.step(run);
  run.gold += 30; run.hp -= 5; run.deck[0].up = true; run.deck.push({ uid: run.nextUid++, id: 'strike', up: false });
  rec.note('選んだこと'); rec.step(run); rec.step(run);
  const steps = rec.log!.entries as StepEntry[], last = steps.at(-1)!;
  expect('プレイ記録: 変わったことだけを1回書く', [steps.length, last.did, last.goldChange, last.hpChange, last.cards?.got, last.cards?.changed?.length], [2, '選んだこと', 30, -5, ['strike'], 1]);
  const next = new PlayLogger(c); next.resume(run, JSON.parse(JSON.stringify(rec.log)));
  expect('プレイ記録: 続きから遊ぶと前の記録につながる', [next.log!.entries.length, next.log!.entries.at(-1)], [3, { t: 'resume' }]);
  const other = new PlayLogger(c); other.resume(newRun(c, char, 8), JSON.parse(JSON.stringify(rec.log)));
  expect('プレイ記録: 別のランの記録にはつながない', [other.log!.seed, other.log!.entries], [8, [{ t: 'resume', partial: true }]]);
}

// ----- 画面の大きさ合わせ（src/game/fit.ts）: スマホのブラウザでも横幅いっぱいに出て、縮めても部品どうしが重ならない -----
{
  const L = parseLayoutText(c.layout).layout;
  const inside = (e: QEl, d: QEl) => e.x >= d.x && e.y >= d.y && e.x + e.w <= d.x + d.w && e.y + e.h <= d.y + d.h;
  for (const [W, H, t, b, name] of [[393, 659, 0, 0, 'iPhone 15 の Safari'], [393, 793, 0, 34, 'iPhone 15 のホーム画面から'], [375, 553, 0, 0, '小さい iPhone']] as const) {
    for (const s of L.screens.values()) {
      const f = computeFit(s, L, W, H, { t, b }), boxes = squeezedBoxes(s, L.safe, f.squeeze);
      if (W === 393) expect(`画面合わせ: ${name} で ${s.id} が横幅いっぱい`, f.s * s.w > W * 0.99, true);
      const dialogs = s.els.filter(e => e.attrs.layer === 'overlay');
      const main = s.els.filter(e => !dialogs.some(d => inside(e, d)));
      const bad: string[] = [];
      main.forEach((p, i) => main.slice(i + 1).forEach(q => {
        if (p.x >= q.x + q.w || q.x >= p.x + p.w || (p.y < q.y + q.h && q.y < p.y + p.h)) return;
        const P = boxes.get(p.uid)!, Q = boxes.get(q.uid)!;
        if (P.y < Q.y + Q.h && Q.y < P.y + P.h) bad.push(`${p.id}と${q.id}`);
      }));
      expect(`画面合わせ: ${name} で ${s.id} の部品が重ならない`, bad, []);
    }
  }
}

console.log(fails ? `${fails} 件失敗 / ${passes} 件成功` : `すべて成功（${passes} 件）`);
process.exit(fails ? 1 : 0);
