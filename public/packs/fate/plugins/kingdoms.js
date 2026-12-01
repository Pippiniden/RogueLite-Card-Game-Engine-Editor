/*
 * 七王国の紋章（エゼルスタン用）— ディフェクトの「オーブ」に当たる仕組み。
 *
 * - 紋章は主人公の「紋章の枠」（最初は3つ）に左から並ぶ。招来した時に枠が埋まっていれば、いちばん古い紋章が発動して消える。
 * - 毎ターン終了時に各紋章の「常時効果」が働く（マーシアだけはターン開始時）。
 * - 「発動」すると紋章が消え、大きな効果が出る。
 * - 状態「王威」（royal_authority）の量だけ、ダメージ・ブロック系の紋章の数値が増える（ディフェクトのフォーカス）。
 *
 * 状態は player.kingdoms（並び）と player.kingdomSlots（枠の数）に持ち、式から読めるように
 * 隠し状態 kingdom_count（並んでいる数）/ kingdom_kinds（種類の数）/ kingdom_slots（枠の数）に写す。
 * 常時効果は隠し状態 kingdom_engine のトリガーから kingdomPassive を呼んで動かす（statuses.json）。
 */

const KINGDOMS = {
  wessex:      { name: 'ウェセックスの竜',         glyph: '竜', color: '#c8463a', ring: '#ffd27a' },
  kent:        { name: 'ケントの白馬',             glyph: '馬', color: '#e9edf2', ring: '#8aa3c2' },
  essex:       { name: 'エセックスのサクス',       glyph: '剣', color: '#3c6fc4', ring: '#f2d272' },
  sussex:      { name: 'サセックスの燕',           glyph: '燕', color: '#2f8a7e', ring: '#f2d272' },
  mercia:      { name: 'マーシアの金十字',         glyph: '十', color: '#2a3f8f', ring: '#ffcf4a' },
  northumbria: { name: 'ノーサンブリアの聖旗',     glyph: '旗', color: '#7a2a5a', ring: '#ffcf4a' },
  east_anglia: { name: 'イースト・アングリアの三冠', glyph: '冠', color: '#1f2c52', ring: '#ffd700' },
};
const IDS = Object.keys(KINGDOMS);
const DEFAULT_SLOTS = 3;
const NORTHUMBRIA_START = 6;

/** 数値（王威を含む）。kind: 'passive' | 'evoke' */
function value(k, kind, focus, orb) {
  const f = focus;
  switch (k) {
    case 'wessex': return Math.max(0, (kind === 'passive' ? 3 : 7) + f);
    case 'essex': return Math.max(0, (kind === 'passive' ? 4 : 9) + f);
    case 'sussex': return Math.max(0, (kind === 'passive' ? 2 : 5) + f);
    case 'kent': return kind === 'passive' ? 1 : 2;
    case 'mercia': return kind === 'passive' ? 1 : 2;
    case 'northumbria': return kind === 'passive' ? Math.max(0, 5 + f) : (orb?.v ?? NORTHUMBRIA_START);
    case 'east_anglia': return 1;
  }
  return 0;
}

/** 紋章の説明（画面の詳細と、カードの用語説明に使う） */
function describe(k, focus, orb) {
  const p = value(k, 'passive', focus, orb), e = value(k, 'evoke', focus, orb);
  switch (k) {
    case 'wessex': return [`ターン終了時: ブロックを${p}得る`, `発動: ブロックを${e}得る`];
    case 'kent': return ['ターン終了時: 次のターンにカードを1枚多く引く', '発動: カードを2枚引く'];
    case 'essex': return [`ターン終了時: ランダムな敵に${p}ダメージ`, `発動: ランダムな敵に${e}ダメージ`];
    case 'sussex': return [`ターン終了時: 敵全体に${p}ダメージ`, `発動: 敵全体に${e}ダメージ`];
    case 'mercia': return ['ターン開始時: エネルギーを1得る', '発動: エネルギーを2得る'];
    case 'northumbria': return [`ターン終了時: 蓄えが${p}増える`, `発動: HPが最も低い敵に蓄え（${e}）のダメージ`];
    case 'east_anglia': return ['ターン終了時: ランダムな敵に脆弱1', '発動: 敵全体に弱体1と脆弱1'];
  }
  return ['', ''];
}

export default function (api) {
  const alive = cb => cb.enemies.filter(e => e.alive);
  const focusOf = cb => cb.player.statuses.royal_authority || 0;

  function setHidden(cb, id, n) {
    if (!api.content.statuses.get(id)) return;
    if (n) cb.player.statuses[id] = n; else delete cb.player.statuses[id];
  }
  function sync(cb) {
    const p = cb.player;
    setHidden(cb, 'kingdom_count', p.kingdoms.length);
    setHidden(cb, 'kingdom_kinds', new Set(p.kingdoms.map(o => o.k)).size);
    setHidden(cb, 'kingdom_slots', p.kingdomSlots);
  }
  function ensure(cb) {
    const p = cb.player;
    if (p.kingdomSlots === undefined) {
      p.kingdomSlots = DEFAULT_SLOTS;
      p.kingdoms = [];
      if (api.content.statuses.get('kingdom_engine')) p.statuses.kingdom_engine = 1;
      sync(cb);
    }
    return p;
  }
  const pickKind = (cb, k) => (k === 'random' || !KINGDOMS[k]) ? cb.rng.pick(IDS) : k;

  function passive(cb, orb) {
    const p = cb.player, f = focusOf(cb), n = value(orb.k, 'passive', f, orb);
    switch (orb.k) {
      case 'wessex': cb.gainBlock(p, n, false); break;
      case 'kent': cb.addStatus(p, 'draw_next', n, p); break;
      case 'essex': { const foes = alive(cb); if (foes.length) cb.attack(p, cb.rng.pick(foes), n, { kind: 'raw' }); break; }
      case 'sussex': for (const t of alive(cb)) cb.attack(p, t, n, { kind: 'raw' }); break;
      case 'mercia': cb.gainEnergy(n); break;
      case 'northumbria': orb.v = (orb.v ?? NORTHUMBRIA_START) + n; break;
      case 'east_anglia': { const foes = alive(cb); if (foes.length) cb.addStatus(cb.rng.pick(foes), 'vulnerable', n, p); break; }
    }
  }
  function evoke(cb, orb) {
    const p = cb.player, f = focusOf(cb), n = value(orb.k, 'evoke', f, orb);
    switch (orb.k) {
      case 'wessex': cb.gainBlock(p, n, false); break;
      case 'kent': cb.draw(n); break;
      case 'essex': { const foes = alive(cb); if (foes.length) cb.attack(p, cb.rng.pick(foes), n, { kind: 'raw' }); break; }
      case 'sussex': for (const t of alive(cb)) cb.attack(p, t, n, { kind: 'raw' }); break;
      case 'mercia': cb.gainEnergy(n); break;
      case 'northumbria': {
        const foes = alive(cb); if (!foes.length) break;
        const t = foes.reduce((a, b) => (b.hp < a.hp ? b : a));
        cb.attack(p, t, n, { kind: 'raw' });
        break;
      }
      case 'east_anglia': for (const t of alive(cb)) { cb.addStatus(t, 'weak', 1, p); cb.addStatus(t, 'vulnerable', 1, p); } break;
    }
  }
  /** いちばん古い紋章を times 回発動して消す（2回以上なら最後の1回で消える） */
  function evokeFirst(cb, times = 1) {
    const p = ensure(cb);
    const orb = p.kingdoms[0];
    if (!orb) return null;
    for (let i = 0; i < times && !cb.over; i++) evoke(cb, orb);
    p.kingdoms.shift();
    sync(cb);
    return orb;
  }
  function channel(cb, k) {
    const p = ensure(cb);
    if (p.kingdomSlots <= 0) return;
    if (p.kingdoms.length >= p.kingdomSlots) evokeFirst(cb);
    p.kingdoms.push(k === 'northumbria' ? { k, v: NORTHUMBRIA_START } : { k });
    sync(cb);
  }

  const KIND_OPTIONS = [['random', 'ランダム'], ...IDS.map(id => [id, KINGDOMS[id].name])];
  const vars = (cb, ctx) => cb.exprVars(ctx);

  api.registerEffect('channelKingdom', {
    label: '紋章を招来する',
    params: {
      kingdom: { type: 'enum', options: KIND_OPTIONS, default: 'random', label: '紋章' },
      count: { type: 'num', default: 1, label: '数' },
      distinct: { type: 'bool', default: false, label: 'ランダムの時、違う種類にする' },
    },
    defaultTo: null,
    text: '紋章（{kingdom}）を{count}つ招来する',
    run(cb, ctx, e) {
      const n = Math.floor(api.evalNum(e.count, vars(cb, ctx), 1));
      const pool = [...IDS];
      for (let i = 0; i < n; i++) {
        let k = pickKind(cb, e.kingdom ?? 'random');
        if ((e.kingdom ?? 'random') === 'random' && e.distinct && pool.length) { k = cb.rng.pick(pool); pool.splice(pool.indexOf(k), 1); }
        channel(cb, k);
      }
    },
  });

  api.registerEffect('evokeKingdom', {
    label: '紋章を発動する',
    params: {
      times: { type: 'num', default: 1, label: 'いちばん古い紋章を発動する回数' },
      all: { type: 'bool', default: false, label: 'すべての紋章を発動する' },
    },
    defaultTo: null,
    text: 'いちばん古い紋章を{times}回発動する',
    run(cb, ctx, e) {
      const p = ensure(cb);
      if (e.all) { while (p.kingdoms.length && !cb.over) evokeFirst(cb); return; }
      evokeFirst(cb, Math.max(1, Math.floor(api.evalNum(e.times, vars(cb, ctx), 1))));
    },
  });

  api.registerEffect('kingdomPassive', {
    label: '紋章の常時効果を働かせる',
    params: {
      phase: { type: 'enum', options: [['turnEnd', 'ターン終了時の紋章'], ['turnStart', 'ターン開始時の紋章'], ['any', 'すべて']], default: 'any', label: 'どの紋章' },
      which: { type: 'enum', options: [['all', 'すべて'], ['first', 'いちばん古い紋章だけ']], default: 'all', label: '範囲' },
      times: { type: 'num', default: 1, label: '回数' },
    },
    defaultTo: null,
    text: '紋章の常時効果を{times}回働かせる',
    run(cb, ctx, e) {
      const p = ensure(cb);
      const phase = e.phase ?? 'any';
      const times = Math.max(0, Math.floor(api.evalNum(e.times, vars(cb, ctx), 1)));
      for (let t = 0; t < times; t++) {
        const list = (e.which === 'first' ? p.kingdoms.slice(0, 1) : [...p.kingdoms])
          .filter(o => phase === 'any' || (o.k === 'mercia') === (phase === 'turnStart'));
        for (const o of list) { if (cb.over) return; passive(cb, o); }
      }
      sync(cb);
    },
  });

  api.registerEffect('addKingdomSlots', {
    label: '紋章の枠を増やす',
    params: { count: { type: 'num', required: true, default: 1, label: '数（マイナスで減らす）' } },
    defaultTo: null,
    text: '紋章の枠を{count}つ増やす',
    run(cb, ctx, e) {
      const p = ensure(cb);
      p.kingdomSlots = Math.max(0, Math.min(10, p.kingdomSlots + Math.floor(api.evalNum(e.count, vars(cb, ctx), 1))));
      while (p.kingdoms.length > p.kingdomSlots) evokeFirst(cb);
      sync(cb);
    },
  });

  api.registerEffect('recycleKingdom', {
    label: 'いちばん古い紋章を発動し、同じ紋章を招来する',
    params: {},
    defaultTo: null,
    text: 'いちばん古い紋章を発動し、同じ紋章を招来する',
    run(cb) {
      const orb = evokeFirst(cb);
      if (orb && !cb.over) channel(cb, orb.k);
    },
  });

  // 統一王の覇光: すべての紋章を発動し、発動した紋章の種類の数に応じた「ブロックを無視する」ダメージを与える
  api.registerEffect('unify', {
    label: '統一（全紋章を発動し、種類の数だけ強い貫通ダメージ）',
    params: {
      amount: { type: 'num', required: true, label: '基本ダメージ' },
      perKind: { type: 'num', default: 5, label: '紋章1種類あたりの追加' },
      to: { type: 'target', label: '対象' },
    },
    defaultTo: 'allEnemies',
    text: 'すべての紋章を発動し、敵全体にブロックを無視して{amount}＋種類×{perKind}ダメージ',
    run(cb, ctx, e, who) {
      const p = ensure(cb);
      const kinds = new Set(p.kingdoms.map(o => o.k)).size;
      while (p.kingdoms.length && !cb.over) evokeFirst(cb);
      const v = vars(cb, ctx);
      const dmg = Math.floor(api.evalNum(e.amount, v) + api.evalNum(e.perKind, v, 5) * kinds);
      for (const t of who) pierce(cb, p, t, dmg, 1);
    },
  });

  /** ブロックを無視する攻撃（筋力・弱体・脆弱は効く） */
  function pierce(cb, src, t, base, strengthMul) {
    if (!t.alive) return;
    const kept = t.block; t.block = 0;
    cb.attack(src, t, base, { kind: 'attack', strengthMul });
    if (t.alive) t.block = kept;
  }
  api.registerEffect('pierceDamage', {
    label: 'ブロックを無視して攻撃',
    params: {
      amount: { type: 'num', required: true, label: 'ダメージ量' },
      times: { type: 'num', default: 1, label: '回数' },
      to: { type: 'target', label: '対象' },
    },
    defaultTo: 'target',
    text: 'ブロックを無視して{amount}ダメージを与える',
    run(cb, ctx, e, who) {
      const v = vars(cb, ctx);
      const n = Math.floor(api.evalNum(e.amount, v)), times = Math.floor(api.evalNum(e.times, v, 1));
      for (let i = 0; i < times; i++) for (const t of who) pierce(cb, ctx.source, t, n, 1);
    },
  });

  /* ===== 画面: 紋章の枠（bind="kingdoms.slots"）。ブラウザでだけ登録される ===== */
  if (!api.registerWidget) return;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let pop = null;
  const closePop = () => { pop?.remove(); pop = null; };

  function showPop(anchor, p) {
    closePop();
    const f = p.statuses.royal_authority || 0;
    const rows = p.kingdoms.map((o, i) => {
      const d = KINGDOMS[o.k], [pa, ev] = describe(o.k, f, o);
      return `<li><span class="kg-orb" style="--kg:${d.color};--kg-ring:${d.ring}">${d.glyph}</span><div><b>${i + 1}. ${esc(d.name)}</b><p>${esc(pa)}<br>${esc(ev)}</p></div></li>`;
    }).join('');
    pop = document.createElement('div');
    pop.className = 'kg-pop';
    pop.innerHTML = `<h4>七王国の紋章 <small>${p.kingdoms.length}/${p.kingdomSlots}${f ? `・王威 ${f > 0 ? '+' : ''}${f}` : ''}</small></h4>`
      + (rows ? `<ul>${rows}</ul>` : '<p class="kg-empty">紋章はまだありません。</p>')
      + '<p class="kg-note">枠が埋まっている時に招来すると、いちばん左（古い）紋章が発動して消えます。</p>';
    const r = anchor.getBoundingClientRect();
    pop.style.left = `${Math.max(8, r.left + 8)}px`;
    pop.style.width = `${Math.max(240, r.width - 16)}px`;
    pop.style.bottom = `${window.innerHeight - r.top + 6}px`;
    pop.addEventListener('click', ev => { ev.stopPropagation(); closePop(); });
    document.body.appendChild(pop);
    setTimeout(() => document.addEventListener('click', closePop, { once: true }), 0);
  }

  api.registerWidget('kingdoms.slots', {
    mount(n) { n.el.classList.add('kg-row'); },
    update(n, app) {
      const p = app.view?.player;
      const slots = p?.kingdomSlots ?? 0;
      const f = p?.statuses?.royal_authority || 0;
      const list = p?.kingdoms ?? [];
      const sig = JSON.stringify([slots, f, list]);
      if (n.el.dataset.sig === sig) return;
      n.el.dataset.sig = sig;
      if (!p || !slots) { n.el.innerHTML = ''; n.el.hidden = true; closePop(); return; }
      n.el.hidden = false;
      let html = '';
      for (let i = 0; i < slots; i++) {
        const o = list[i];
        if (!o) { html += '<span class="kg-orb kg-empty-slot"></span>'; continue; }
        const d = KINGDOMS[o.k];
        const num = o.k === 'northumbria' ? value(o.k, 'evoke', f, o) : value(o.k, 'passive', f, o);
        html += `<span class="kg-orb${i === 0 ? ' kg-next' : ''}" style="--kg:${d.color};--kg-ring:${d.ring}" title="${esc(d.name)}">${d.glyph}<b>${num}</b></span>`;
      }
      n.el.innerHTML = html;
      n.el.onclick = ev => { ev.stopPropagation(); if (pop) closePop(); else showPop(n.el, p); };
      if (pop) showPop(n.el, p);
    },
  });
}
