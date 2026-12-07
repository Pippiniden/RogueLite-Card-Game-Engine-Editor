/* npm test — small scenario tests for the combat rules (statuses, choices, plugins).
   Each test builds a battle against a training dummy and checks numbers. */
import { loadNodeContent } from './node-content.ts';
import { Combat } from '../src/engine/combat.ts';
import { registerEffect, EFFECTS } from '../src/engine/effects.ts';
import { describeCard, glossary } from '../src/engine/describe.ts';
import { newRun, enterNode, startCombat, finishCombat, takePotion, takeRelic, leaveNode, startAct, actMap } from '../src/engine/run.ts';
import { usePotionOutside, buyPotion, givePotion, pickEvent } from '../src/engine/run-effects.ts';
import { lintCss, cssStarter } from '../src/engine/css-guide.ts';
import { registerRunEffect, runRunEffects, makeShop, buyCard, startRemoval, resolveChoice, removalPrice, shopPrice, startEvent, eventOptions, chooseEventOption, applyPick, makeCtx } from '../src/engine/run-effects.ts';
import { Rng } from '../src/engine/rng.ts';
import { evalNum } from '../src/engine/expr.ts';
import { rulesOf, ascMods } from '../src/engine/ascension.ts';
import type { CardInst, CardDef, EnemyDef } from '../src/engine/types.ts';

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
/* ----- acts ----- */
{
  const run = newRun(c, char, 6);
  expect('第1幕から', run.act, 0);
  run.at = { floor: run.map.floors.length, col: run.map.boss.col }; run.encounter = 'b_dragon'; run.hp = 40;
  const cb = startCombat(c, run); cb.start(); cb.enemies.forEach(e => { e.hp = 0; e.alive = false; }); (cb as unknown as { phase: string }).phase = 'won';
  finishCombat(c, run, cb);
  const ch = run.pending?.relicChoices ?? [];
  expect('第1幕のボス: 報酬と次の幕', [run.phase, run.pending?.nextAct, ch.length, ch.every(id => c.relics.get(id)?.rarity === 'boss')], ['reward', true, 3, true]);
  leaveNode(run, c);
  expect('第2幕へ: 新しい地図・階の通し番号', [run.act, run.phase, run.at, run.floorBase], [1, 'map', null, actMap(c, 0).floors + 1]);
  expect('幕の間で失ったHPの75%回復', run.hp, 40 + Math.ceil((run.maxHp - 40) * 0.75));
  const node = run.map.floors[0].find(Boolean)!; enterNode(c, run, node);
  expect('第2幕の遭遇', c.encounters.get(run.encounter!)?.acts, [2]);
  run.at = { floor: run.map.floors.length, col: run.map.boss.col }; run.encounter = 'b2_warden';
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
  expect('説明文: 発動', line('dual_cast'), 'オーブを1個発動する（2回ずつ）');
  expect('説明文: すべて発動', line('overload'), 'オーブをすべて発動する / オーブの枠を1増やす / 廃棄');
  expect('説明文: ランダム生成', line('chaos'), 'ランダムなオーブを生成する');
  expect('用語の説明にオーブ', glossary(c, c.cards.get('zap')!).map(g => g.name), ['雷のオーブ', '生成', '発動']);
}

/* every combat effect, run by an orb three ways: passive at the end of the turn (no choices: picked automatically),
   evoked by a card (choices go to the player), and an orb trigger (on cardPlayed). A new effect without a case here fails. */
{
  c.cards.set('t_evoke', { id: 't_evoke', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'enemy', keywords: ['innate'], effects: [{ op: 'evoke', orb: 't_orb' }] } as CardDef);
  c.cards.set('t_noop', { id: 't_noop', name: 't', type: 'skill', rarity: 'special', cost: 0, target: 'enemy', keywords: ['innate'], effects: [] } as CardDef);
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
    repeat: [{ op: 'repeat', times: 2, effects: [{ op: 'block', amount: 1, raw: true }] }, (cb, b) => [cb.player.block, b.block + 2]],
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
  c.orbs.delete('t_orb'); c.cards.delete('t_evoke'); c.cards.delete('t_noop');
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
    { name: 'a5', actHealPercent: 50, shopPrice: 120 },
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
  r5.hp = r5.maxHp - 40; const before = r5.hp;
  startAct(c, r5, 1);
  const pct = (c.rules.acts?.[1]?.healPercent ?? 100) * 0.5;
  expect('アセンション: 幕間の回復', r5.hp - before, Math.ceil(40 * pct / 100));
  c.rules.ascension = saved;
  expect('基本パックのアセンションのカードがある', lv.flatMap(l => l.startCards ?? []).every(id => c.cards.has(id)), true);
}

/* ----- css ----- */
{
  expect('説明つきのひな形はルールどおり', lintCss(cssStarter('t')).length, 0);
  const bad = lintCss('.t-button { width: 10px; }\n@import url("https://x/y.css");\n[data-bind="hand"] .card { border-radius: 2px; }');
  expect('CSSのルール: 大きさ・外部ファイル', bad.map(i => [i.line, i.rule]), [[1, 'layout'], [2, 'external']]);
}

console.log(fails ? `${fails} 件失敗 / ${passes} 件成功` : `すべて成功（${passes} 件）`);
process.exit(fails ? 1 : 0);
