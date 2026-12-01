/*
 * モンクの仕組み: 構え・マントラ・占術。
 *
 * 構えは状態として持つ（憤怒 wrath / 平静 calm / 神格 divinity）。同時に入れるのは1つだけ。
 *   - 平静から出るとエネルギーを2得る
 *   - 神格に入るとエネルギーを3得る（神格は次のターン開始時に消える: statuses.json の decay）
 *   - 構えが変わるたび、状態「心の砦 stance_guard」の量だけブロックを得る
 * マントラは状態 mantra に貯まり、10 になると 10 減って神格に入る。
 * 占術は山札の上から N 枚を見て、好きな枚数を捨て札に送る。占術のたび「澄んだ心 clarity」の量だけブロック。
 */
const STANCES = ['wrath', 'calm', 'divinity'];

export default function (api) {
  const currentStance = p => STANCES.find(s => (p.statuses[s] ?? 0) > 0) ?? null;

  function changeStance(cb, next) {
    const p = cb.player;
    const cur = currentStance(p);
    if (cur === next) return;
    if (cur) cb.removeStatus(p, cur);
    if (cur === 'calm') cb.gainEnergy(2);
    if (next) {
      cb.addStatus(p, next, 1, p);
      if (next === 'divinity') cb.gainEnergy(3);
    }
    const guard = p.statuses.stance_guard ?? 0;
    if (guard > 0) cb.gainBlock(p, guard, true);
  }

  const stanceOp = (op, next, label, text) => api.registerEffect(op, {
    label, params: {}, defaultTo: null, text,
    run(cb) { changeStance(cb, next); },
  });
  stanceOp('enterWrath', 'wrath', '構え: 憤怒に入る', '憤怒の構えに入る');
  stanceOp('enterCalm', 'calm', '構え: 平静に入る', '平静の構えに入る');
  stanceOp('enterDivinity', 'divinity', '構え: 神格に入る', '神格の構えに入る');
  stanceOp('exitStance', null, '構え: 構えを解く', '構えを解く');

  api.registerEffect('mantra', {
    label: 'マントラを得る（10で神格）',
    params: { amount: { type: 'num', required: true, label: '量' } },
    defaultTo: null,
    text: 'マントラを{amount}得る',
    run(cb, ctx, e) {
      const p = cb.player;
      cb.addStatus(p, 'mantra', Math.floor(api.evalNum(e.amount, ctx.vars)), p);
      if ((p.statuses.mantra ?? 0) >= 10) {
        cb.addStatus(p, 'mantra', -10, p);
        changeStance(cb, 'divinity');
      }
    },
  });

  api.registerEffect('scry', {
    label: '占術（山札の上を見て捨てる）',
    params: { count: { type: 'num', required: true, label: '枚数' } },
    defaultTo: null,
    text: '占術{count}',
    *run(cb, ctx, e) {
      const n = Math.max(0, Math.floor(api.evalNum(e.count, ctx.vars)));
      const top = cb.pileOf('draw').slice(-n).reverse();   // the top of the draw pile is its end
      if (top.length) {
        let picked;
        if (ctx.canAsk) picked = yield { prompt: '捨てるカードを選ぶ（占術・0枚でもよい）', cards: top, min: 0, max: top.length };
        else picked = top.filter(c => ['status', 'curse'].includes(api.content.cards.get(c.id)?.type));
        if (picked?.length) cb.moveCards(picked, 'draw', 'discard');
      }
      const clarity = cb.player.statuses.clarity ?? 0;
      if (clarity > 0) cb.gainBlock(cb.player, clarity, true);
    },
  });
}
