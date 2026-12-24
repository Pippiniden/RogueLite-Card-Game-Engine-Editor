import type { F } from './fields.ts';
import { ed } from './state.ts';
import {
  CARD_TYPES, RARITIES, CARD_TARGETS, KEYWORDS, RELIC_RARITIES, STATUS_KINDS, STACKING, DECAY, FLAGS, ENEMY_SIZES, POOLS, PORTRAIT_FACES, FACE_LABELS, BGM_SLOTS, type Opt,
} from './labels.ts';
import type { ListKind } from './project.ts';

/* ===== What each content kind looks like in the editor ===== */

const pools = () => [...new Set(ed.project.merged('cards').flatMap(x => (x.item.pools as string[]) ?? []))];
const vfxNames = (): Opt[] => Object.keys(ed.project.obj('vfx')).filter(k => !k.startsWith('$')).map(k => [k, k]);
const POTION_RARITIES: Opt[] = [['common', 'コモン'], ['uncommon', 'アンコモン'], ['rare', 'レア'], ['special', '特殊（出ない）']];
const COST_HELP = '数字、X（残りエネルギーすべて）、空欄で「使用不可」';

export interface KindDef {
  label: string;
  /** one line under the name in the list */
  sub: (it: Record<string, unknown>) => string;
  fields: F[];
  make: (id: string) => Record<string, unknown>;
  filters?: { key: string; label: string; options: Opt[] }[];
}

const costField: F = {
  k: 'custom', render: (obj) => {
    const wrap = document.createElement('div');
    wrap.className = 'fr';
    const id = 'cost-' + Math.random().toString(36).slice(2, 7);
    wrap.innerHTML = `<label for="${id}">コスト</label>`;
    const inp = document.createElement('input');
    inp.id = id; inp.className = 'mono num';
    inp.value = obj.cost === null || obj.cost === undefined ? '' : String(obj.cost);
    inp.placeholder = '使用不可';
    inp.addEventListener('input', () => { const v = inp.value.trim().toUpperCase(); obj.cost = v === '' ? null : v === 'X' ? 'X' : Math.max(0, Math.round(Number(v) || 0)); touched(); });
    const help = document.createElement('p'); help.className = 'help'; help.textContent = COST_HELP;
    wrap.append(inp, help);
    return wrap;
  },
};

export const KINDS: Record<ListKind, KindDef> = {
  cards: {
    label: 'カード',
    sub: it => `${CARD_TYPES.find(([k]) => k === it.type)?.[1] ?? it.type} · ${RARITIES.find(([k]) => k === it.rarity)?.[1].replace(/（.*/, '') ?? it.rarity} · コスト${it.cost === null ? '－' : it.cost}`,
    filters: [{ key: 'type', label: 'すべての種類', options: CARD_TYPES }, { key: 'rarity', label: 'すべてのレアリティ', options: RARITIES }],
    make: id => ({ id, name: '新しいカード', type: 'attack', rarity: 'common', cost: 1, target: 'enemy', pools: [ed.project.merged('characters')[0]?.item.cardPools?.toString().split(',')[0] ?? 'warrior'], effects: [{ op: 'damage', amount: 6 }], upgrade: { effects: [{ op: 'damage', amount: 9 }] }, art: 'card.sword' }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'enum', key: 'type', label: '種類', options: CARD_TYPES },
      { k: 'enum', key: 'rarity', label: 'レアリティ', options: RARITIES },
      costField,
      { k: 'enum', key: 'target', label: '対象', options: CARD_TARGETS, help: '「敵1体を選ぶ」だけが敵をタップして使う' },
      { k: 'flags', key: 'keywords', label: 'キーワード', options: KEYWORDS },
      { k: 'tags', key: 'pools', label: '報酬プール', help: '主人公の「カードプール」と同じ名前を書くと、その主人公の報酬に出る（例: warrior, colorless）', suggest: pools },
      { k: 'asset', key: 'art', label: 'イラスト', prefix: 'card', help: '16:9（640×360推奨）' },
      { k: 'effects', key: 'effects', label: '効果', card: true, help: '上から順に実行。説明文は自動で作られる' },
      { k: 'group', label: '強化後（＋）', key: 'upgrade', optional: '強化できるようにする', help: '書いた項目だけが強化後に置き換わる', fields: [
        { k: 'text', key: 'name', label: '名前', placeholder: '空なら「名前+」' },
        { k: 'custom', render: obj => { const w = costField.k === 'custom' ? costField.render(obj) : document.createElement('div'); (w.querySelector('input') as HTMLInputElement).placeholder = '変えない'; return w; } },
        { k: 'flags', key: 'keywords', label: 'キーワード（置き換え）', options: KEYWORDS },
        { k: 'effects', key: 'effects', label: '効果（置き換え）', card: true },
        { k: 'modifiers', key: 'handModifiers', label: '手札にある間の数値の補正（置き換え）' },
        { k: 'text', key: 'text', label: '説明文（置き換え）', multiline: true },
      ] },
      { k: 'group', label: '詳しい設定', open: false, fields: [
        { k: 'text', key: 'text', label: '説明文（手書き）', multiline: true, help: '空なら効果から自動生成。{0} {1}… は効果1, 2… の数値（筋力などの補正が入る）。改行で行を分ける' },
        { k: 'cond', key: 'playIf', label: '使える条件', help: '例: hand.attack == hand.count（手札がすべてアタック）' },
        { k: 'numMap', key: 'vars', label: 'カードの変数（初期値）', help: '効果「このカードの数値を変える」で増減し、式から card.名前 で読む' },
        { k: 'triggers', key: 'handTriggers', label: '手札にある間のトリガー', help: '火傷のように、ターン終了時に手札にあると効果がある時に使う（いまは turnEnd のみ）' },
        { k: 'modifiers', key: 'handModifiers', label: '手札にある間の数値の補正', help: '手札にある間だけ、自分に状態のように効く（例: 受ける攻撃のダメージ-2）' },
        { k: 'tags', key: 'tags', label: 'タグ', help: '自由な目印。式で hand.tag.名前（手札の枚数）・card.tag.名前 と読め、「カードを移す」をタグで絞れる' },
        { k: 'custom', render: obj => codexHide(obj) },
      ] },
    ],
  },

  statuses: {
    label: '状態（バフ・デバフ）',
    sub: it => `${it.kind === 'debuff' ? '弱体' : '強化'} · ${STACKING.find(([k]) => k === it.stacking)?.[1].replace(/（.*/, '') ?? ''}`,
    filters: [{ key: 'kind', label: '強化も弱体も', options: STATUS_KINDS }],
    make: id => ({ id, name: '新しい状態', icon: '', kind: 'buff', stacking: 'intensity', desc: '説明（{stacks} に量が入る）' }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'asset', key: 'icon', label: 'アイコン', prefix: 'status', help: '128×128 透過' },
      { k: 'enum', key: 'kind', label: '分類', options: STATUS_KINDS, help: '弱体は「結界」で防がれる' },
      { k: 'enum', key: 'stacking', label: '数値の意味', options: STACKING },
      { k: 'enum', key: 'decay', label: '自然に減る', options: DECAY, empty: '減らない' },
      { k: 'bool', key: 'allowNegative', label: 'マイナスになれる（筋力など。マイナスは弱体扱い）' },
      { k: 'num', key: 'max', label: '上限', optional: true, help: '量がこれを超えない（式も可）。空なら上限なし' },
      { k: 'text', key: 'desc', label: '説明文', multiline: true, help: '{stacks} に量が入る' },
      { k: 'flags', key: 'flags', label: 'エンジンの特別な働き', options: FLAGS, free: true },
      { k: 'modifiers', key: 'modifiers', label: '数値の補正', help: '値の式では stacks（この状態の量）が使える' },
      { k: 'triggers', key: 'triggers', label: 'トリガー', help: '「この状態自身（$self）」を増減・削除すると、使い切りの状態が作れる' },
      { k: 'enum', key: 'vfx', label: '付いた時の演出', options: vfxNames, empty: 'なし' },
      { k: 'text', key: 'face', label: '主人公の表情', help: 'この状態が付いている間、主人公の顔をこの名前の表情にする（顔グラフィックに同じ名前の表情を足す）。「名前_hurt」「名前_pinch」「名前_happy」の表情も足すと、この状態の間の被弾・ピンチ・喜びの顔になる。空なら変えない' },
    ],
  },

  relics: {
    label: 'レリック',
    sub: it => `${RELIC_RARITIES.find(([k]) => k === it.rarity)?.[1] ?? it.rarity}${(it.pools as string[] | undefined)?.length ? ' · ' + (it.pools as string[]).join(', ') : ''}`,
    filters: [{ key: 'rarity', label: 'すべてのレアリティ', options: RELIC_RARITIES }],
    make: id => ({ id, name: '新しいレリック', icon: '', rarity: 'common', desc: '説明', triggers: [{ on: 'battleStart', effects: [{ op: 'block', amount: 5 }] }] }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'asset', key: 'icon', label: 'アイコン', prefix: 'relic', help: '128×128 透過' },
      { k: 'enum', key: 'rarity', label: 'レアリティ', options: RELIC_RARITIES },
      { k: 'text', key: 'desc', label: '説明文', multiline: true },
      { k: 'tags', key: 'pools', label: '出る主人公のプール', help: '空ならすべての主人公に出る', suggest: pools },
      { k: 'bool', key: 'keep', label: '失わない（レリックを失う効果・交換で消えない）' },
      { k: 'modifiers', key: 'modifiers', label: '数値の補正（常時）' },
      { k: 'triggers', key: 'triggers', label: 'トリガー' },
      { k: 'effects', key: 'onPickup', label: '拾った時（冒険全体の効果）', run: true, help: 'イベントと同じ効果が使える（最大HP・ゴールド・カードを選んで取り除く・強化 など）' },
      { k: 'effects', key: 'onBattleWon', label: '戦闘に勝った時（冒険全体の効果）', run: true, help: '報酬画面の前に働く。式で elite / boss（その戦闘なら1）が使える。選ばせたい時は「報酬のあとでイベントを始める」' },
      { k: 'group', label: '戦闘中に使う', key: 'use', optional: '戦闘中に使えるようにする', make: { effects: [{ op: 'gainEnergy', amount: 1 }], charges: 1 }, help: 'ポーションのように自分のターンに押して使う。消えずに残り、回数だけ使える', fields: [
        { k: 'effects', key: 'effects', label: '使った時の効果', help: '敵1体に向けた効果は、生きている先頭の敵に働く' },
        { k: 'json', key: 'options', label: '選ばせる効果（任意）', help: '使うたびに1つ選ぶ。[{ "label": "エネルギーを3得る", "icon": "素材のキー（任意）", "effects": [ … ] }, …]。上の効果があれば、そちらが先に働く' },
        { k: 'int', key: 'charges', label: '使える回数', min: 1 },
        { k: 'enum', key: 'per', label: '回数の戻り方', options: [['', '戻らない（冒険全体で数える）'], ['battle', '戦闘ごとに戻る']] },
        { k: 'cond', key: 'when', label: '使える条件', help: '空ならいつでも（例: turn == 1）' },
        { k: 'tags', key: 'stages', label: '回数ごとの絵', help: '素材のキーを使える回数だけ。重ねて表示し、使った分（最初のものから）を暗くする。空なら印で表示' },
      ] },
      { k: 'group', label: 'ショップ', key: 'shop', optional: 'ショップの値段を変える', fields: [
        { k: 'float', key: 'discount', label: '値引きの割合', step: 0.05, help: '0.5 で半額。複数持つと掛け合わせ' },
        { k: 'int', key: 'removalPrice', label: 'カード削除の料金（固定）', optional: true, help: '空なら通常どおり（使うたびに上がる）' },
      ] },
      { k: 'custom', render: obj => codexHide(obj) },
    ],
  },

  enemies: {
    label: '敵',
    sub: it => `HP ${(it.hp as number[])?.join('〜')} · ${ENEMY_SIZES.find(([k]) => k === it.size)?.[1] ?? it.size} · 行動${Object.keys((it.moves as object) ?? {}).length}`,
    filters: [{ key: 'size', label: 'すべての大きさ', options: ENEMY_SIZES }],
    make: id => ({ id, name: '新しい敵', hp: [20, 24], size: 'medium', art: '', moves: { attack: { name: '攻撃', intent: 'attack', effects: [{ op: 'damage', amount: 6 }] } }, ai: { type: 'sequence', order: ['attack'] } }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'range', key: 'hp', label: 'HP（最小〜最大）' },
      { k: 'enum', key: 'size', label: '大きさ', options: ENEMY_SIZES, help: '表示の高さ。ルールの「敵の大きさ」で比率を決める' },
      { k: 'asset', key: 'art', label: '絵', prefix: 'enemy', help: '透過・足元が下端中央。docs/asset-spec.md' },
      { k: 'float', key: 'footOffset', label: '足元の調整', step: 0.01, help: '影やしっぽの分、絵の高さの割合だけ下げる（0.05 など）' },
      { k: 'statusMap', key: 'statuses', label: '最初から持つ状態' },
      { k: 'custom', render: obj => movesEditor(obj) },
      { k: 'custom', render: obj => enemyFxEditor(obj) },
      { k: 'custom', render: obj => codexHide(obj) },
    ],
  },

  encounters: {
    label: '遭遇（敵の組み合わせ）',
    sub: it => `${(it.acts as number[] | undefined)?.length ? `第${(it.acts as number[]).join('・')}幕 · ` : ''}${POOLS.find(([k]) => k === it.pool)?.[1] ?? it.pool} · ${(it.enemies as string[])?.map(e => (ed.project.find('enemies', e)?.item.name as string) ?? e).join('・')}`,
    filters: [{ key: 'pool', label: 'すべての種類', options: POOLS }],
    make: id => ({ id, pool: 'normal', enemies: [ed.project.ids('enemies')[0] ?? ''] }),
    fields: [
      { k: 'enum', key: 'pool', label: '種類', options: POOLS },
      { k: 'refList', key: 'enemies', label: '出てくる敵（左から順に並ぶ・最大4体）', to: 'enemies' },
      { k: 'int', key: 'weight', label: '出やすさ', optional: true, help: '空なら1' },
      { k: 'int', key: 'minFloor', label: '出る最初の階', optional: true, help: '0 = 1階目' },
      { k: 'int', key: 'maxFloor', label: '出る最後の階', optional: true },
      { k: 'custom', render: obj => actsPicker(obj) },
      { k: 'asset', key: 'bg', label: '背景（この遭遇だけ）', prefix: 'bg' },
      { k: 'asset', key: 'bgm', label: '音楽（この遭遇だけ）', prefix: 'bgm', audio: true },
    ],
  },

  events: {
    label: 'イベント（？マス）',
    sub: it => { const pages = Object.keys((it.pages as object) ?? {}).length; const f = [it.minFloor, it.maxFloor].some(v => v !== undefined) ? ` · ${(it.minFloor as number ?? 0) + 1}〜${it.maxFloor !== undefined ? (it.maxFloor as number) + 1 : ''}階` : ''; return `${pages}ページ${f}${it.repeatable ? ' · 何度も' : ''}`; },
    make: id => ({ id, name: '新しいイベント', art: '', pages: { start: { text: '回廊の先に、何かがある。', options: [{ label: '調べる', effects: [{ op: 'gainGold', amount: 30 }], next: 'found' }, { label: '立ち去る' }] }, found: { text: '古い金貨が落ちていた。', options: [] } } }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'asset', key: 'art', label: '絵', prefix: 'event', help: '780×440（横長）。画面の上に横いっぱいで出る' },
      { k: 'int', key: 'minFloor', label: '出る最初の階', optional: true, help: '0 = 1階目' },
      { k: 'int', key: 'maxFloor', label: '出る最後の階', optional: true },
      { k: 'custom', render: obj => actsPicker(obj) },
      { k: 'int', key: 'weight', label: '出やすさ', optional: true, help: '空なら1' },
      { k: 'cond', key: 'when', label: '出る条件', help: '例: gold >= 100（空ならいつでも）' },
      { k: 'refList', key: 'chars', label: '出る主人公', to: 'characters', help: '空なら全員' },
      { k: 'bool', key: 'repeatable', label: '1回の冒険で何度も出る' },
      { k: 'bool', key: 'startOnly', label: '冒険・幕の始まり専用（？マスには出ない）', help: 'ルールの「冒険の始まりのイベント」や幕の「始まりのイベント」に使う。変数に rand を書くと毎回違う選択肢を出せる（例: floor(rand * 3)）' },
      { k: 'custom', render: obj => varsEditor(obj) },
      { k: 'custom', render: obj => pagesEditor(obj) },
    ],
  },

  potions: {
    label: 'ポーション',
    sub: it => `${POTION_RARITIES.find(([k]) => k === it.rarity)?.[1] ?? it.rarity} · ${CARD_TARGETS.find(([k]) => k === it.target)?.[1] ?? it.target}${(it.mapEffects as unknown[] | undefined)?.length ? ' · 戦闘外も可' : ''}`,
    filters: [{ key: 'rarity', label: 'すべてのレアリティ', options: POTION_RARITIES }],
    make: id => ({ id, name: '新しいポーション', icon: '', rarity: 'common', target: 'enemy', effects: [{ op: 'damage', amount: 10, kind: 'raw' }] }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'asset', key: 'icon', label: 'アイコン', prefix: 'potion', help: '128×128 透過' },
      { k: 'enum', key: 'rarity', label: 'レアリティ', options: POTION_RARITIES, help: '出やすさはルールの「ポーション」で決める。特殊は報酬・ショップに出ない' },
      { k: 'enum', key: 'target', label: '対象', options: CARD_TARGETS, help: '「敵1体を選ぶ」は、敵が2体以上いる時に敵をタップして投げる' },
      { k: 'effects', key: 'effects', label: '戦闘での効果', card: true, help: '空なら戦闘では使えない。ダメージは「そのまま」にすると筋力の影響を受けない' },
      { k: 'effects', key: 'mapEffects', label: '戦闘の外での効果', run: true, help: '書くとマップ・ショップなどでも使える（回復・最大HPなど）' },
      { k: 'text', key: 'desc', label: '説明文（手書き）', multiline: true, help: '空なら効果から自動で作る' },
      { k: 'tags', key: 'pools', label: '出る主人公のプール', help: '空ならすべての主人公に出る', suggest: pools },
      { k: 'custom', render: obj => codexHide(obj) },
    ],
  },

  orbs: {
    label: 'オーブ',
    sub: it => [(it.passive as unknown[] | undefined)?.length ? `通常効果（${it.passiveOn === 'turnStart' ? 'ターン開始' : 'ターン終了'}）` : '', (it.evoke as unknown[] | undefined)?.length ? '発動効果' : '', (it.triggers as unknown[] | undefined)?.length ? 'トリガー' : ''].filter(Boolean).join(' · ') || '効果なし',
    make: id => ({ id, name: '新しいオーブ', icon: '', desc: 'ターン終了時: ランダムな敵に{p}ダメージ\n発動: ランダムな敵に{e}ダメージ', descVars: { p: '3 + self.focus', e: '8 + self.focus' }, passive: [{ op: 'damage', amount: '3 + self.focus', kind: 'raw', to: 'randomEnemy' }], evoke: [{ op: 'damage', amount: '8 + self.focus', kind: 'raw', to: 'randomEnemy' }] }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'asset', key: 'icon', label: 'アイコン', prefix: 'orb', help: '128×128 透過（丸い絵）' },
      { k: 'text', key: 'color', label: '色', mono: true, placeholder: '#7ec8ff', help: 'オーブの縁の色' },
      { k: 'text', key: 'desc', label: '説明文', multiline: true, help: '{名前} は下の「説明文の値」の今の値に置き換わる（集中などの補正が見える）' },
      { k: 'exprMap', key: 'descVars', label: '説明文の値', help: '例: p = 3 + self.focus。オーブの効果と同じ式を書くと、説明文の数字が実際の値になる' },
      { k: 'effects', key: 'passive', label: '通常効果', help: '持っている間、下のタイミングで毎回起きる。self は主人公。orb.名前 でこのオーブの変数が読める' },
      { k: 'enum', key: 'passiveOn', label: '通常効果のタイミング', options: [['turnEnd', 'ターン終了時'], ['turnStart', 'ターン開始時']], empty: 'ターン終了時' },
      { k: 'effects', key: 'evoke', label: '発動効果', help: '枠があふれて押し出された時と、「オーブを発動する」効果で起きる。発動したオーブは消える' },
      { k: 'group', label: '詳しい設定', open: false, fields: [
        { k: 'triggers', key: 'triggers', label: 'ほかのトリガー', help: '持っている間だけ働く（カードを使った時・攻撃された時 など）。状態のトリガーと同じ' },
        { k: 'numMap', key: 'vars', label: 'オーブの変数（初期値）', help: '効果「オーブの数値を変える」で増減し、式から orb.名前 で読む（溜まっていくオーブなど）' },
        { k: 'bool', key: 'noRandom', label: '「ランダムなオーブを生成」で出ない' },
      ] },
    ],
  },

  origins: {
    label: '出自（主人公の前に選ぶ）',
    sub: it => `レリック ${(it.relics as string[])?.length ?? 0}個${(it.chars as string[])?.length ? ` · ${(it.chars as string[]).join('・')}だけ` : ''}${it.locked ? ' · 非公開' : ''}`,
    make: id => ({ id, name: '新しい出自', title: '', art: '', intro: '', relics: [] }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'text', key: 'title', label: '肩書' },
      { k: 'text', key: 'intro', label: '紹介文', multiline: true },
      { k: 'asset', key: 'art', label: '選択画面の絵', prefix: 'portrait' },
      { k: 'text', key: 'color', label: 'テーマ色', mono: true, placeholder: '#e8913a' },
      { k: 'refList', key: 'relics', label: '最初にもらうレリック', to: 'relics', help: '主人公のレリックに足される' },
      { k: 'refList', key: 'chars', label: '組める主人公', to: 'characters', help: '空なら全員' },
      { k: 'bool', key: 'locked', label: '非公開（選択画面に出さない）' },
    ],
  },
  characters: {
    label: '主人公',
    sub: it => `HP ${it.hp} · エネルギー ${it.energy} · デッキ ${(it.deck as string[])?.length ?? 0}枚${it.locked ? ' · 非公開' : ''}`,
    make: id => ({ id, name: '新しい主人公', title: '', hp: 70, gold: 99, energy: 3, draw: 5, deck: [], relics: [], cardPools: [id], portrait: { normal: '' }, intro: '' }),
    fields: [
      { k: 'text', key: 'name', label: '名前' },
      { k: 'text', key: 'title', label: '肩書' },
      { k: 'text', key: 'intro', label: '紹介文', multiline: true },
      { k: 'text', key: 'color', label: 'テーマ色', mono: true, placeholder: '#e8913a', help: '主人公選択の光などに使う' },
      { k: 'text', key: 'role', label: 'クラス・職業（任意）', help: '結果画面で名前の下に出る短い言葉' },
      { k: 'int', key: 'hp', label: '最大HP', min: 1 },
      { k: 'int', key: 'gold', label: '最初のゴールド', min: 0 },
      { k: 'int', key: 'energy', label: '毎ターンのエネルギー', min: 0 },
      { k: 'int', key: 'draw', label: '毎ターン引く枚数', min: 0 },
      { k: 'refList', key: 'deck', label: '初期デッキ', to: 'cards' },
      { k: 'refList', key: 'relics', label: '最初のレリック', to: 'relics' },
      { k: 'tags', key: 'cardPools', label: 'カードプール', help: 'カードとレリックの報酬を引くプール。カード側の「報酬プール」と合わせる', suggest: pools },
      { k: 'custom', render: obj => portraitEditor(obj) },
      { k: 'asset', key: 'selectArt', label: '選択画面の大きな絵（任意）', prefix: 'portrait' },
      { k: 'asset', key: 'endingArt', label: 'クリアした時の一枚絵（任意）', prefix: 'ending' },
      { k: 'asset', key: 'listArt', label: '選択画面の一覧の顔（任意）', prefix: 'portrait' },
      { k: 'custom', render: obj => charMusicEditor(obj) },
      { k: 'int', key: 'potionSlots', label: 'ポーションの枠の数', optional: true, help: '空ならルールの値' },
      { k: 'refList', key: 'potions', label: '最初のポーション', to: 'potions' },
      { k: 'int', key: 'orbSlots', label: 'オーブの枠の数', optional: true, help: 'オーブを使う主人公だけ。空・0ならオーブなし（効果「オーブの枠を増減する」で増やせる）' },
      { k: 'bool', key: 'locked', label: '非公開（選択画面に出さない）' },
    ],
  },
};

import { assetPicker } from './fields.ts';
import { movesEditor, enemyFxEditor } from './enemy-editor.ts';
import { varsEditor, pagesEditor } from './event-editor.ts';
import { h, button, prompt, checkbox } from './ui.ts';
import { touched } from './state.ts';
/** codex: false hides the item from the in-game codex (rules → 図鑑とメニュー) */
function codexHide(obj: Record<string, unknown>): HTMLElement {
  return h('div', { class: 'fr' }, checkbox(obj.codex === false, '図鑑に載せない', v => { if (v) obj.codex = false; else delete obj.codex; touched(); }),
    h('p', { class: 'help' }, 'テスト用・隠し要素など。ゲーム内の図鑑の一覧から外す'));
}
function portraitEditor(obj: Record<string, unknown>): HTMLElement {
  const p = (obj.portrait as Record<string, string>) ?? (obj.portrait = {});
  const box = h('div', { class: 'fr wide' }, h('label', null, '顔グラフィック（表情ごと）'));
  const grid = h('div', { class: 'faces' });
  const draw = () => {
    grid.replaceChildren();
    const keys = [...new Set([...PORTRAIT_FACES, ...Object.keys(p)])];
    for (const k of keys) grid.appendChild(h('div', { class: 'face' }, h('b', null, FACE_LABELS[k] ?? k), h('small', { class: 'mono' }, k), assetPicker(p as Record<string, unknown>, k, 'portrait')));
    grid.appendChild(button('＋ 表情を追加', async () => { const k = await prompt('表情を追加', '表情の名前（英数字）'); if (k) { p[k] = ''; touched(); draw(); } }, 'sm'));
  };
  draw();
  box.appendChild(grid);
  box.appendChild(h('p', { class: 'help' }, '512×512。normal は必須。hurt（被弾）・pinch（HP30%以下）・happy（勝利）が無ければ normal を使う'));
  return box;
}

/** music that replaces the act's music while this character's run is on (per screen / battle kind) */
function charMusicEditor(obj: Record<string, unknown>): HTMLElement {
  const box = h('div', { class: 'fr wide' }, h('label', null, 'この主人公の音楽（任意）'));
  const grid = h('div', { class: 'fields cols2' });
  for (const [k, label] of BGM_SLOTS) {
    const holder: Record<string, unknown> = { v: (obj.bgm as Record<string, string> | undefined)?.[k] };
    grid.appendChild(h('div', { class: 'fr' }, h('label', null, label), assetPicker(holder, 'v', 'bgm', true, v => {
      const m = (obj.bgm as Record<string, string> | undefined) ?? {}; if (v) m[k] = v; else delete m[k];
      if (Object.keys(m).length) obj.bgm = m; else delete obj.bgm; touched();
    })));
  }
  box.append(grid, h('p', { class: 'help' }, 'この主人公で遊んでいる間、幕・地域の音楽の代わりに流す。空の場面は幕の音楽のまま。遭遇ごとの音楽があればそちらが優先'));
  return box;
}

/** which acts an encounter / event appears in (none checked = every act) */
function actsPicker(obj: Record<string, unknown>): HTMLElement {
  const n = Math.max(1, ((ed.project.obj('rules') as { acts?: unknown[] }).acts?.length) ?? 1);
  const cur = new Set((obj.acts as number[] | undefined) ?? []);
  const box = h('div', { class: 'fr' }, h('label', null, '出る幕'));
  const row = h('div', { class: 'inline' });
  for (let a = 1; a <= n; a++) {
    const id = 'act-' + Math.random().toString(36).slice(2, 7);
    const cb = h('input', { type: 'checkbox', id, checked: cur.has(a), on: { change: () => { if ((cb as HTMLInputElement).checked) cur.add(a); else cur.delete(a); if (cur.size) obj.acts = [...cur].sort(); else delete obj.acts; touched(); } } });
    row.appendChild(h('label', { class: 'chk', for: id }, cb, `第${a}幕`));
  }
  box.append(row, h('p', { class: 'help' }, n > 1 ? '選ばなければすべての幕に出る。幕はルールの「幕」で増やす' : '幕は1つだけ（ルールの「幕」で増やせる）'));
  return box;
}
