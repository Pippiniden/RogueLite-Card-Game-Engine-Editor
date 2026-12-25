import type { Effect, Combatant, TargetSel, CardInst, CardDef, OrbInst } from './types.ts';
import type { Combat } from './combat.ts';
import { evalNum, evalCond } from './expr.ts';

/* ===== Effect registry =====
   An effect is { op, ...params }. Each op declares its parameters (the editor builds its form from them,
   the checker validates them) and how it runs. Plugins add ops with registerEffect(). */

export type ParamType =
  | 'num'        // number or expression
  | 'int'        // plain integer
  | 'bool'
  | 'string'
  | 'cond'       // expression used as a yes/no condition
  | 'enum'       // one of options
  | 'status' | 'card' | 'cardOrSelf'
  | 'target'
  | 'relic' | 'encounter' | 'page' | 'potion' | 'event'   // run effects: relic id, encounter id, event page id, potion id, event id
  | 'orb'        // orb id
  | 'enemy'      // enemy id
  | 'effects';   // nested effect list

export interface ParamSpec {
  type: ParamType;
  label: string;
  required?: boolean;
  default?: unknown;
  options?: [string, string][];   // enum: [value, label]
  help?: string;
}

export interface ChoiceReq {
  prompt: string;
  cards: CardInst[];
  min: number;
  max: number;
}

export interface EffectCtx {
  source: Combatant;
  /** chosen target (player cards), the player (enemy moves), the other party (triggers) */
  target?: Combatant;
  vars: Record<string, number>;
  /** the card being played / drawn / exhausted, if any */
  card?: CardInst;
  cardDef?: CardDef;
  /** id of the status whose trigger is running ("$self" in params refers to it) */
  statusId?: string;
  /** may this effect stop and ask the player to pick cards */
  canAsk?: boolean;
  /** the orb whose passive / evoke / trigger is running (or that was just channeled / evoked) */
  orb?: OrbInst;
}

export type EffectRun = (cb: Combat, ctx: EffectCtx, e: Effect, who: Combatant[]) => void | Generator<ChoiceReq, void, CardInst[]>;

export interface EffectOp {
  label: string;
  /** groups the op in the editor's menu */
  group: 'attack' | 'defense' | 'status' | 'cards' | 'resource' | 'orb' | 'flow' | 'run' | 'plugin';
  params: Record<string, ParamSpec>;
  /** receiver when `to` is omitted (null = the op does not use a receiver) */
  defaultTo: TargetSel | null | ((e: Effect, cb: Combat) => TargetSel);
  run: EffectRun;
  /** default description template when the text table has none ({param} placeholders) */
  text?: string;
}

const PILES: [string, string][] = [['hand', '手札'], ['draw', '山札'], ['discard', '捨て札'], ['exhaust', '廃棄']];
const SELECT: [string, string][] = [['choose', 'プレイヤーが選ぶ'], ['random', 'ランダム'], ['top', '上から'], ['all', 'すべて']];
const ORB_WHICH: [string, string][] = [['first', 'いちばん古い（左端）から'], ['last', 'いちばん新しい（右端）から'], ['random', 'ランダム'], ['all', 'すべて']];
const KEYWORD_FILTER: [string, string][] = [['', 'どれでも'], ['retain', '保留'], ['exhaust', '廃棄'], ['ethereal', 'エセリアル'], ['innate', '天賦']];
const CARD_TYPES: [string, string][] =[['', 'どれでも'], ['attack', 'アタック'], ['skill', 'スキル'], ['power', 'パワー'], ['status', '状態異常'], ['curse', '呪い']];

export const num = (e: Effect, k: string, ctx: EffectCtx, d = 0) => Math.floor(evalNum(e[k] as never, ctx.vars, d));
const statusOf = (e: Effect, ctx: EffectCtx) => { const s = String(e.status ?? ''); return s === '$self' ? ctx.statusId ?? '' : s; };

export const EFFECTS: Record<string, EffectOp> = {
  /* ----- attack ----- */
  damage: {
    label: 'ダメージを与える', group: 'attack',
    params: {
      amount: { type: 'num', required: true, label: 'ダメージ量' },
      times: { type: 'num', default: 1, label: '回数' },
      kind: { type: 'enum', default: 'attack', label: '種類', options: [['attack', '攻撃（筋力・弱体・脆弱が効く）'], ['raw', 'そのまま（補正なし・ブロックは効く）']] },
      strengthMul: { type: 'num', default: 1, label: '筋力の倍率', help: '3 にすると筋力が3倍で効く' },
      to: { type: 'target', label: '対象' },
    },
    defaultTo: 'target',
    run(cb, ctx, e, who) {
      const times = num(e, 'times', ctx, 1);
      const kind = e.kind === 'raw' ? 'raw' : 'attack';
      const mul = evalNum(e.strengthMul as never, ctx.vars, 1);
      for (let i = 0; i < times; i++) {
        if (e.to === 'randomEnemy' && i > 0) who = cb.resolveTargets('randomEnemy', ctx);
        for (const t of who) if (t.alive) cb.attack(ctx.source, t, num(e, 'amount', ctx), { kind, strengthMul: mul });
        if (cb.over) return;
      }
    },
  },

  /* ----- defense ----- */
  block: {
    label: 'ブロックを得る', group: 'defense',
    params: {
      amount: { type: 'num', required: true, label: 'ブロック量' },
      raw: { type: 'bool', default: false, label: '敏捷・衰弱の影響を受けない' },
      to: { type: 'target', label: '対象' },
    },
    defaultTo: 'self',
    run(cb, ctx, e, who) { for (const t of who) cb.gainBlock(t, num(e, 'amount', ctx), !e.raw); },
  },
  multiplyBlock: {
    label: 'ブロックを倍にする', group: 'defense',
    params: { factor: { type: 'num', default: 2, label: '倍率' }, to: { type: 'target', label: '対象' } },
    defaultTo: 'self',
    run(cb, ctx, e, who) { for (const t of who) cb.gainBlock(t, Math.floor(t.block * (evalNum(e.factor as never, ctx.vars, 2) - 1)), false); },
  },
  heal: {
    label: 'HPを回復', group: 'defense',
    params: { amount: { type: 'num', required: true, label: '回復量' }, to: { type: 'target', label: '対象' } },
    defaultTo: 'self',
    run(cb, ctx, e, who) { for (const t of who) cb.heal(t, num(e, 'amount', ctx)); },
  },
  loseHp: {
    label: 'HPを失う（ブロック無視）', group: 'attack',
    params: { amount: { type: 'num', required: true, label: '量' }, to: { type: 'target', label: '対象' } },
    defaultTo: 'self',
    run(cb, ctx, e, who) { for (const t of who) cb.loseHp(t, num(e, 'amount', ctx), ctx.source); },
  },

  /* ----- statuses ----- */
  applyStatus: {
    label: '状態を付与・増減', group: 'status',
    params: {
      status: { type: 'status', required: true, label: '状態', help: '$self = この状態自身（状態のトリガーの中で使う）' },
      stacks: { type: 'num', required: true, label: '量', help: 'マイナスで減らす' },
      to: { type: 'target', label: '対象' },
    },
    defaultTo: (e, cb) => {
      const st = cb.content.statuses.get(String(e.status));
      return st?.kind === 'buff' && !(typeof e.stacks === 'number' && e.stacks < 0) ? 'self' : 'target';
    },
    run(cb, ctx, e, who) { const id = statusOf(e, ctx); for (const t of who) cb.addStatus(t, id, num(e, 'stacks', ctx), ctx.source); },
  },
  removeStatus: {
    label: '状態を消す', group: 'status',
    params: { status: { type: 'status', required: true, label: '状態' }, to: { type: 'target', label: '対象' } },
    defaultTo: 'self',
    run(cb, ctx, e, who) { const id = statusOf(e, ctx); for (const t of who) cb.removeStatus(t, id); },
  },
  removeDebuffs: {
    label: '弱体をすべて消す', group: 'status',
    params: { to: { type: 'target', label: '対象' } },
    defaultTo: 'self',
    run(cb, _ctx, _e, who) {
      for (const t of who) for (const id of Object.keys(t.statuses)) if (cb.isDebuff(id, t.statuses[id])) cb.removeStatus(t, id);
    },
  },
  multiplyStatus: {
    label: '状態を倍にする', group: 'status',
    params: { status: { type: 'status', required: true, label: '状態' }, factor: { type: 'num', default: 2, label: '倍率' }, to: { type: 'target', label: '対象' } },
    defaultTo: 'self',
    run(cb, ctx, e, who) {
      const id = statusOf(e, ctx), f = evalNum(e.factor as never, ctx.vars, 2);
      for (const t of who) { const cur = t.statuses[id] || 0; if (cur) cb.addStatus(t, id, Math.floor(cur * f) - cur, ctx.source); }
    },
  },

  /* ----- cards ----- */
  draw: {
    label: 'カードを引く', group: 'cards',
    params: { count: { type: 'num', required: true, label: '枚数' } },
    defaultTo: null,
    run(cb, ctx, e) { if (ctx.source.side === 'player') cb.draw(num(e, 'count', ctx)); },
  },
  addCard: {
    label: 'カードを加える', group: 'cards',
    params: {
      card: { type: 'cardOrSelf', required: true, label: 'カード', help: '$self = このカードのコピー' },
      pile: { type: 'enum', default: 'discard', label: '加える先', options: [['hand', '手札'], ['draw', '山札（ランダムな位置）'], ['drawTop', '山札の一番上'], ['discard', '捨て札']] },
      count: { type: 'num', default: 1, label: '枚数' },
      upgraded: { type: 'bool', default: false, label: '強化済み' },
      free: { type: 'bool', default: false, label: 'このターンはコスト0' },
    },
    defaultTo: null,
    run(cb, ctx, e) {
      const id = e.card === '$self' ? ctx.card?.id ?? '' : String(e.card);
      const up = e.card === '$self' ? !!ctx.card?.up : !!e.upgraded;
      cb.addCards(id, String(e.pile ?? 'discard'), num(e, 'count', ctx, 1), { up, free: !!e.free });
    },
  },
  moveCards: {
    label: 'カードを移す（廃棄・捨てる・戻す）', group: 'cards',
    params: {
      from: { type: 'enum', default: 'hand', label: '元', options: PILES },
      dest: { type: 'enum', default: 'exhaust', label: '先', options: [...PILES, ['drawTop', '山札の一番上']] },
      select: { type: 'enum', default: 'choose', label: '選び方', options: SELECT },
      count: { type: 'num', default: 1, label: '枚数' },
      filter: { type: 'enum', default: '', label: '種類', options: CARD_TYPES },
      tag: { type: 'string', label: 'タグ', help: 'このタグを持つカードだけ（空ならどれでも）' },
      prompt: { type: 'string', label: '選ぶときの案内文', help: '空なら自動' },
      optional: { type: 'bool', label: '選ばなくてもよい', help: 'プレイヤーが選ぶ時、少なく選んだり選ばずに進んだりできる（空なら、手札以外から手札に加える時だけ選ばなくてよい。捨てる・廃棄など払う側の効果では付けない）' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      const from = String(e.from ?? 'hand'), to = String(e.dest ?? 'exhaust');
      const cards = yield* cb.pickCards(ctx, { pile: from, select: String(e.select ?? 'choose'), count: num(e, 'count', ctx, 1), filter: String(e.filter ?? ''), tag: String(e.tag ?? ''), optional: typeof e.optional === 'boolean' ? e.optional : to === 'hand' && from !== 'hand', prompt: String(e.prompt ?? '') || cb.text(`choice.move.${to}`) });
      cb.moveCards(cards, from, to);
    },
  },
  upgradeCards: {
    label: 'カードを強化（この戦闘中）', group: 'cards',
    params: {
      pile: { type: 'enum', default: 'hand', label: '場所', options: [...PILES.slice(0, 3), ['all', 'すべての山']] },
      select: { type: 'enum', default: 'choose', label: '選び方', options: SELECT },
      count: { type: 'num', default: 1, label: '枚数' },
      optional: { type: 'bool', default: true, label: '選ばなくてもよい', help: 'プレイヤーが選ぶ時、少なく選んだり選ばずに進んだりできる' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      const cards = yield* cb.pickCards(ctx, { pile: String(e.pile ?? 'hand'), select: String(e.select ?? 'choose'), count: num(e, 'count', ctx, 1), filter: 'upgradable', optional: e.optional !== false, prompt: cb.text('choice.upgrade') });
      for (const c of cards) c.up = true;
    },
  },
  modifyCost: {
    label: 'コストを変える', group: 'cards',
    params: {
      which: { type: 'enum', default: 'this', label: 'どのカード', options: [['this', 'このカード'], ['hand', '手札から選ぶ'], ['handAll', '手札すべて']] },
      mode: { type: 'enum', default: 'add', label: '変え方', options: [['add', '増減'], ['set', 'この値にする'], ['random', '0〜値のランダム']] },
      value: { type: 'num', required: true, label: '値' },
      duration: { type: 'enum', default: 'combat', label: '期間', options: [['turn', 'このターン'], ['combat', 'この戦闘中']] },
      select: { type: 'enum', default: 'choose', label: '選び方（手札から選ぶ時）', options: SELECT },
      count: { type: 'num', default: 1, label: '枚数（手札から選ぶ時）' },
      optional: { type: 'bool', label: '選ばなくてもよい', help: '手札から選ぶ時、少なく選んだり選ばずに進んだりできる（空なら、コストを下げる時だけ選ばなくてよい）' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      let cards: CardInst[] = [];
      const lowers = e.mode === 'set' || (e.mode ?? 'add') === 'add' && typeof e.value === 'number' && e.value < 0;
      if (e.which === 'hand') cards = yield* cb.pickCards(ctx, { pile: 'hand', select: String(e.select ?? 'choose'), count: num(e, 'count', ctx, 1), filter: 'costed', optional: typeof e.optional === 'boolean' ? e.optional : lowers, prompt: cb.text('choice.cost') });
      else if (e.which === 'handAll') cards = [...cb.hand];
      else if (ctx.card) cards = [ctx.card];
      for (const c of cards) cb.changeCost(c, String(e.mode ?? 'add'), num(e, 'value', ctx), e.duration === 'turn' ? 'turn' : 'combat');
    },
  },
  cardVar: {
    label: 'このカードの数値を変える', group: 'cards',
    params: { name: { type: 'string', required: true, label: '変数名', help: '式から card.名前 で読める' }, add: { type: 'num', required: true, label: '増減' } },
    defaultTo: null,
    run(_cb, ctx, e) {
      if (!ctx.card) return;
      const k = String(e.name); const v = (ctx.card.vars ??= {});
      v[k] = (v[k] ?? ctx.cardDef?.vars?.[k] ?? 0) + num(e, 'add', ctx);
    },
  },
  playCard: {
    label: '手札のカードを使う（コストなし）', group: 'cards',
    params: {
      select: { type: 'enum', default: 'choose', label: '選び方', options: SELECT },
      count: { type: 'num', default: 1, label: '枚数' },
      filter: { type: 'enum', default: '', label: '種類', options: CARD_TYPES },
      keyword: { type: 'enum', default: '', label: 'キーワードで絞る', options: KEYWORD_FILTER },
      tag: { type: 'string', label: 'タグ', help: 'このタグを持つカードだけ（空ならどれでも）' },
      optional: { type: 'bool', default: true, label: '選ばなくてもよい', help: 'プレイヤーが選ぶ時、少なく選んだり選ばずに進んだりできる' },
    },
    defaultTo: null,
    text: '手札のカードを{count}枚コストなしで使う',
    *run(cb, ctx, e) {
      const cards = yield* cb.pickCards(ctx, {
        pile: 'hand', select: String(e.select ?? 'choose'), count: num(e, 'count', ctx, 1), filter: String(e.filter ?? ''),
        tag: String(e.tag ?? ''), keyword: String(e.keyword ?? ''), pred: c => cb.view(c).cost !== null, optional: e.optional !== false, prompt: cb.text('choice.play'),
      });
      // one after another; the card chosen as the target is reused while it lives (a random enemy otherwise)
      const target = ctx.target?.side === 'enemy' ? ctx.target : undefined;
      for (const c of cards) { if (cb.over) return; yield* cb.playFree(c, target, !!ctx.canAsk); }
    },
  },
  addKeyword: {
    label: 'カードにキーワードを付ける（この戦闘中）', group: 'cards',
    params: {
      keyword: { type: 'enum', required: true, default: 'retain', label: 'キーワード', options: KEYWORD_FILTER.slice(1) },
      which: { type: 'enum', default: 'hand', label: 'どのカード', options: [['this', 'このカード'], ['hand', '手札から選ぶ'], ['handAll', '手札すべて']] },
      select: { type: 'enum', default: 'choose', label: '選び方（手札から選ぶ時）', options: SELECT },
      count: { type: 'num', default: 1, label: '枚数（手札から選ぶ時）' },
      optional: { type: 'bool', default: true, label: '選ばなくてもよい', help: '手札から選ぶ時、少なく選んだり選ばずに進んだりできる' },
      prompt: { type: 'string', label: '選ぶときの案内文', help: '空なら「（キーワード）を付けるカードを選ぶ」' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      const k = String(e.keyword ?? 'retain');
      const prompt = String(e.prompt ?? '') || cb.text('choice.keyword').replace('{keyword}', cb.content.text.keywords[k]?.name ?? k);
      let cards: CardInst[] = [];
      if (e.which === 'this') cards = ctx.card ? [ctx.card] : [];
      else if (e.which === 'handAll') cards = cb.hand.filter(c => c !== ctx.card);
      else cards = yield* cb.pickCards(ctx, { pile: 'hand', select: String(e.select ?? 'choose'), count: num(e, 'count', ctx, 1), filter: '', pred: c => !cb.view(c).keywords?.includes(k), optional: e.optional !== false, prompt });
      for (const c of cards) if (!c.kw?.includes(k)) c.kw = [...(c.kw ?? []), k];
    },
  },
  discover: {
    label: '候補から1枚選んで加える', group: 'cards',
    params: {
      tag: { type: 'string', required: true, label: '候補のタグ', help: 'このタグを持つカードから選ぶ' },
      options: { type: 'num', default: 3, label: '候補の数' },
      pile: { type: 'enum', default: 'hand', label: '加える先', options: [['hand', '手札'], ['drawTop', '山札の一番上'], ['discard', '捨て札']] },
      upgraded: { type: 'bool', default: false, label: '強化済み' },
      free: { type: 'bool', default: false, label: 'このターンはコスト0' },
    },
    defaultTo: null,
    text: '候補{options}枚から1枚選んで手札に加える',
    *run(cb, ctx, e) {
      const tag = String(e.tag ?? '');
      const ids = [...cb.content.cards.values()].filter(d => d.tags?.includes(tag)).map(d => d.id);
      const shown = cb.rng.shuffle(ids).slice(0, Math.max(1, num(e, 'options', ctx, 3))).map(id => cb.makeCard(id, !!e.upgraded));
      if (!shown.length) return;
      const picked: CardInst[] = ctx.canAsk && shown.length > 1 ? yield { prompt: cb.text('choice.discover'), cards: shown, min: 1, max: 1 } : [cb.rng.pick(shown)];
      const c = picked[0]; if (!c) return;
      if (e.free) c.costTurn = 0;
      const pile = String(e.pile ?? 'hand');
      if (pile === 'hand' && cb.hand.length < cb.content.rules.maxHand) cb.hand.push(c);
      else if (pile === 'drawTop') cb.drawPile.push(c);
      else cb.discard.push(c);
    },
  },
  replayCard: {
    label: 'このカードをもう一度使う', group: 'cards',
    params: {},
    defaultTo: null,
    run(cb, ctx) { if (ctx.card) cb.replay(ctx.card, ctx.target); },
  },

  /* ----- resources ----- */
  gainEnergy: {
    label: 'エネルギーを得る', group: 'resource',
    params: { amount: { type: 'num', required: true, label: '量' } },
    defaultTo: null,
    run(cb, ctx, e) { if (ctx.source.side === 'player') cb.gainEnergy(num(e, 'amount', ctx)); },
  },
  gainPotion: {
    label: 'ポーションを得る', group: 'run',
    params: { potion: { type: 'potion', label: 'ポーション', help: '空ならランダム' }, count: { type: 'num', default: 1, label: '数' } },
    defaultTo: null,
    run(cb, ctx, e) {
      if (ctx.source.side !== 'player') return;
      const pools = cb.content.characters.get(cb.player.def)?.cardPools ?? [];
      const all = [...cb.content.potions.values()].filter(d => d.rarity !== 'special' && (!d.pools?.length || d.pools.some(p => pools.includes(p))));
      const w = cb.content.rules.potions?.rarity ?? { common: 65, uncommon: 25, rare: 10 };
      for (let i = 0; i < num(e, 'count', ctx, 1); i++) {
        const id = e.potion ? String(e.potion) : cb.rng.weighted(all, d => w[d.rarity] ?? 1)?.id;
        if (!id || !cb.addPotion(id)) break;
      }
    },
  },
  gainGold: {
    label: 'ゴールドを得る', group: 'run',
    params: { amount: { type: 'num', required: true, label: '量' } },
    defaultTo: null,
    run(cb, ctx, e) { cb.runDelta.gold += num(e, 'amount', ctx); },
  },
  gainMaxHp: {
    label: '最大HPを増やす', group: 'run',
    params: { amount: { type: 'num', required: true, label: '量' } },
    defaultTo: null,
    run(cb, ctx, e) { const n = num(e, 'amount', ctx); cb.player.maxHp += n; cb.player.hp += Math.max(0, n); cb.runDelta.maxHp += n; },
  },

  /* ----- orbs (the player's orb slots; see OrbDef) ----- */
  channel: {
    label: 'オーブを生成する', group: 'orb',
    params: {
      orb: { type: 'orb', label: 'オーブ', help: '空ならランダム（「ランダムに出ない」オーブを除く）' },
      count: { type: 'num', default: 1, label: '数' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      if (ctx.source.side !== 'player') return;
      for (let i = 0; i < num(e, 'count', ctx, 1) && !cb.over; i++) yield* cb.channelOrb(e.orb ? String(e.orb) : cb.randomOrbId(), ctx);
    },
  },
  evoke: {
    label: 'オーブを発動する', group: 'orb',
    params: {
      which: { type: 'enum', default: 'first', label: 'どのオーブ', options: ORB_WHICH },
      count: { type: 'num', default: 1, label: '数', help: '「すべて」の時は使わない' },
      times: { type: 'num', default: 1, label: '1個あたりの発動回数', help: '2 以上で同じオーブを続けて発動してから消す' },
      orb: { type: 'orb', label: '種類で絞る', help: '空ならどれでも' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      for (const o of cb.pickOrbs(String(e.which ?? 'first'), num(e, 'count', ctx, 1), e.orb ? String(e.orb) : '', ctx)) yield* cb.evokeOrb(o, num(e, 'times', ctx, 1), ctx);
    },
  },
  orbPassive: {
    label: 'オーブの通常効果を起こす', group: 'orb',
    params: {
      which: { type: 'enum', default: 'first', label: 'どのオーブ', options: ORB_WHICH },
      count: { type: 'num', default: 1, label: '数', help: '「すべて」の時は使わない' },
      times: { type: 'num', default: 1, label: '回数' },
      orb: { type: 'orb', label: '種類で絞る', help: '空ならどれでも' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      const list = cb.pickOrbs(String(e.which ?? 'first'), num(e, 'count', ctx, 1), e.orb ? String(e.orb) : '', ctx);
      for (let t = 0; t < num(e, 'times', ctx, 1); t++) for (const o of list) yield* cb.orbPassive(o, ctx);
    },
  },
  orbSlots: {
    label: 'オーブの枠を増減する', group: 'orb',
    params: { amount: { type: 'num', required: true, label: '増減', help: 'マイナスで減らす（あふれたオーブは発動せずに消える）' } },
    defaultTo: null,
    run(cb, ctx, e) { if (ctx.source.side === 'player') cb.changeOrbSlots(num(e, 'amount', ctx)); },
  },
  orbVar: {
    label: 'オーブの数値を変える', group: 'orb',
    params: {
      name: { type: 'string', required: true, label: '変数名', help: '式から orb.名前 で読める（初期値はオーブの「変数」）' },
      add: { type: 'num', required: true, label: '増減' },
      which: { type: 'enum', default: 'this', label: 'どのオーブ', options: [['this', 'このオーブ（オーブの効果の中）'], ...ORB_WHICH] },
      count: { type: 'num', default: 1, label: '数', help: '「すべて」「このオーブ」の時は使わない' },
      orb: { type: 'orb', label: '種類で絞る', help: '空ならどれでも' },
    },
    defaultTo: null,
    run(cb, ctx, e) {
      const list = e.which === undefined || e.which === 'this' ? (ctx.orb ? [ctx.orb] : []) : cb.pickOrbs(String(e.which), num(e, 'count', ctx, 1), e.orb ? String(e.orb) : '', ctx);
      for (const o of list) cb.addOrbVar(o, String(e.name), num(e, 'add', ctx));
    },
  },
  removeOrb: {
    label: 'オーブを消す（発動しない）', group: 'orb',
    params: {
      which: { type: 'enum', default: 'first', label: 'どのオーブ', options: ORB_WHICH },
      count: { type: 'num', default: 1, label: '数', help: '「すべて」の時は使わない' },
      orb: { type: 'orb', label: '種類で絞る', help: '空ならどれでも' },
    },
    defaultTo: null,
    run(cb, ctx, e) { for (const o of cb.pickOrbs(String(e.which ?? 'first'), num(e, 'count', ctx, 1), e.orb ? String(e.orb) : '', ctx)) cb.removeOrb(o); },
  },

  /* ----- enemies ----- */
  summon: {
    label: '敵を呼び出す', group: 'flow',
    params: {
      enemy: { type: 'enemy', required: true, label: '敵' },
      count: { type: 'num', default: 1, label: '数' },
      max: { type: 'num', default: 0, label: '同じ敵の上限', help: '生きている同じ敵がこの数になったら呼ばない（0 = 上限なし）' },
    },
    defaultTo: null,
    text: '敵を{count}体呼び出す',
    run(cb, ctx, e) { cb.summon(String(e.enemy), num(e, 'count', ctx, 1), num(e, 'max', ctx, 0), ctx.source.side === 'enemy' ? ctx.source : undefined); },
  },

  /* ----- flow ----- */
  repeat: {
    label: '繰り返す', group: 'flow',
    params: { times: { type: 'num', required: true, label: '回数' }, effects: { type: 'effects', label: '繰り返す効果' } },
    defaultTo: null,
    *run(cb, ctx, e) {
      const n = num(e, 'times', ctx);
      for (let i = 0; i < n && !cb.over; i++) yield* cb.runEffects((e.effects as Effect[]) || [], { ...ctx, vars: { ...ctx.vars, i } }, ctx.cardDef);
    },
  },
  forEach: {
    label: '一人ずつ', group: 'flow',
    params: { effects: { type: 'effects', label: '一人ずつ行う効果', help: '中の効果では target がその一人になる（例: 回数を target.poison にすると、敵ごとにその敵の毒の数だけ当たる）' }, to: { type: 'target', label: '対象' } },
    defaultTo: 'allEnemies',
    text: '1体ずつ: {effects}',
    *run(cb, ctx, e, who) {
      // the card is not passed on, so "target" inside means this one combatant even on an all-enemies card
      for (const t of who) {
        if (cb.over) return;
        if (t.alive) yield* cb.runEffects((e.effects as Effect[]) || [], { ...ctx, target: t });
      }
    },
  },
  if: {
    label: '条件で分ける', group: 'flow',
    params: {
      cond: { type: 'cond', required: true, label: '条件', help: '例: target.vulnerable > 0' },
      then: { type: 'effects', label: '成り立つとき' },
      else: { type: 'effects', label: '成り立たないとき' },
    },
    defaultTo: null,
    *run(cb, ctx, e) {
      const vars = cb.exprVars(ctx);
      const list = evalCond(e.cond as never, vars) ? e.then : e.else;
      if (Array.isArray(list)) yield* cb.runEffects(list as Effect[], ctx, ctx.cardDef);
    },
  },
};

export const EFFECT_GROUPS: Record<EffectOp['group'], string> = {
  attack: '攻撃', defense: '防御・回復', status: '状態', cards: 'カード操作', resource: 'エネルギー', orb: 'オーブ', run: '冒険全体', flow: '組み合わせ', plugin: 'プラグイン',
};
export const TARGET_LABELS: Record<TargetSel, string> = {
  target: '対象（選んだ敵／敵から見たプレイヤー／イベントの相手）', self: '自分', allEnemies: '相手全員', randomEnemy: 'ランダムな相手', allAllies: '味方全員', all: '全員',
};

export function registerEffect(op: string, def: EffectOp) { EFFECTS[op] = { ...def, group: def.group ?? 'plugin' }; }
