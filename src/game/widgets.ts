import type { App } from './app.ts';
import type { Node } from './layout.ts';
import type { WidgetName, RunWidgetName } from './registry-names.ts';
import type { CardInst, Combatant, EnemyDef, MapNode } from '../engine/types.ts';
import { canUpgrade, cardView } from '../engine/content.ts';
import { currentNode, reachable, enterNode, takeGold, takeRelic, takeAltRelic, takeKeyRelic, takeCard, upgradeCard, takePotion, actCount, actName, runScore } from '../engine/run.ts';
import { statusText, glossary, describeMove, moveGlossary } from '../engine/describe.ts';
import type { Combat } from '../engine/combat.ts';
import type { Content } from '../engine/content.ts';
import { img, assetUrl } from './assets.ts';
import { renderCard, fillCard, cardFullText } from './cards.ts';
import { skinClass } from './skins.ts';
import { beginBattle, selectCard, playCard, tapEnemy, usableRelics, relicChargesOf } from './battle.ts';
import { potionText } from '../engine/run-effects.ts';
import { evalNum } from '../engine/expr.ts';
import { rulesOf, ascensionLevels } from '../engine/ascension.ts';
import { ascUnlocked, ascCleared } from './progress.ts';
import { installLogTap } from './playlog-export.ts';
import { battleTotals } from './playlog.ts';

/* ===== Widgets: what fills an element with a given bind.
   update() runs on every refresh, so each one only touches the DOM when its data changed.
   Plugins can add more with registerWidget(bind, { mount?, update }). ===== */

export interface Widget { mount?(n: Node, app: App): void; update(n: Node, app: App): void }

export const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** set innerHTML only when the content signature changed */
export function paint(el: HTMLElement, sig: string, draw: () => void) { if (el.dataset.sig === sig) return; el.dataset.sig = sig; draw(); }
const text = (fn: (app: App, n: Node) => string): Widget => ({ update(n, app) { const t = fn(app, n); if (n.el.textContent !== t) n.el.textContent = t; } });

/** tap / long-press / swipe-up on one element */
export function pressable(el: HTMLElement, h: { tap?: () => void; long?: () => void; swipeUp?: () => void }) {
  let timer = 0, sx = 0, sy = 0, fired = false, swiped = false, down = false;
  el.addEventListener('pointerdown', ev => {
    down = true; fired = false; swiped = false; sx = ev.clientX; sy = ev.clientY;
    if (h.long) timer = window.setTimeout(() => { fired = true; h.long!(); }, 450);
  });
  el.addEventListener('pointermove', ev => {
    if (!down) return;
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) clearTimeout(timer);
    if (h.swipeUp && dy < -45 && Math.abs(dy) > Math.abs(dx) && !swiped) { swiped = true; h.swipeUp(); }
  });
  const end = () => { down = false; clearTimeout(timer); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', end);
  el.addEventListener('click', ev => { ev.stopPropagation(); if (fired || swiped) return; h.tap?.(); });
  el.addEventListener('contextmenu', ev => ev.preventDefault());
}

/** low: the player's own bar turns to a warning colour at 30% or less */
function gauge(el: HTMLElement, cur: number, max: number, block = 0, low = false) {
  paint(el, `${cur}/${max}/${block}/${low}`, () => {
    el.classList.add('gauge');
    el.classList.toggle('low', low && cur > 0 && cur <= max * 0.3);
    el.innerHTML = `<div class="gauge-bar ${skinClass('gauge.track')}${block ? ' has-block' : ''}"><i class="${skinClass('gauge.fill')}" style="width:${Math.max(0, Math.min(100, cur / max * 100))}%"></i></div><span class="gauge-num">${cur}/${max}</span>${block ? `<b class="blk-badge">${block}</b>` : ''}`;
  });
}

function statusIcons(app: App, el: HTMLElement, sts: Record<string, number>, onTap: () => void) {
  const entries = Object.entries(sts).filter(([id, v]) => v !== 0 && !app.content.statuses.get(id)?.flags?.includes('hidden'));
  paint(el, JSON.stringify(entries), () => {
    el.innerHTML = '';
    for (const [id, v] of entries) {
      const d = app.content.statuses.get(id);
      const s = document.createElement('span');
      s.className = `st st-${d?.kind === 'debuff' || v < 0 ? 'debuff' : 'buff'}`;
      s.appendChild(img(app.content, d?.icon, d?.name ?? id));
      if (d?.stacking !== 'counter' || v !== 1) { const b = document.createElement('b'); b.textContent = String(v); s.appendChild(b); }
      s.title = d ? `${d.name}: ${statusText(app.content, id, v)}` : id;
      el.appendChild(s);
    }
    el.onclick = ev => { ev.stopPropagation(); if (entries.length) onTap(); };
  });
}

/** the orb slots: oldest orb on the left (evoked first), empty slots dashed. The number is the orb's first description value */
function orbIcons(app: App, el: HTMLElement) {
  const v = app.view, cb = app.combat;
  const slots = v?.orbSlots ?? 0;
  const orbs = v?.orbs ?? [];
  const shown = orbs.map(o => {
    const d = app.content.orbs.get(o.id);
    const key = d?.descVars ? Object.keys(d.descVars)[0] : undefined;
    const live = cb?.orbs.find(x => x.uid === o.uid) ?? o;
    return { o, d, key, text: cb ? cb.orbText(live) : d?.desc ?? '', num: key !== undefined ? orbNumber(app, o.uid, key) : null };
  });
  paint(el, JSON.stringify([slots, shown.map(s => [s.o.uid, s.o.id, s.num, s.text]), el.clientWidth]), () => {
    el.innerHTML = '';
    el.classList.add('orb-row');
    if (!slots) return;
    const gap = 4, size = Math.max(14, Math.min(30, Math.floor((el.clientWidth - gap * (slots - 1)) / slots) || 30));
    el.style.setProperty('--orb', `${size}px`);
    for (let i = 0; i < slots; i++) {
      const s = shown[i];
      const span = document.createElement('span');
      span.className = s ? 'orb' : 'orb orb-empty';
      if (s) {
        span.dataset.uid = String(s.o.uid);
        if (s.d?.color) span.style.setProperty('--orb-c', s.d.color);
        span.appendChild(img(app.content, s.d?.icon, s.d?.name ?? s.o.id));
        if (s.num !== null) { const b = document.createElement('b'); b.textContent = String(s.num); span.appendChild(b); }
        span.title = `${s.d?.name ?? s.o.id}: ${s.text}`;
      }
      el.appendChild(span);
    }
    el.onclick = ev => { ev.stopPropagation(); if (orbs.length) app.showInfo({ kind: 'orbs' }); };
  });
}
/** the current value of one of an orb's description values (focus etc. included) */
function orbNumber(app: App, uid: number, key: string): number | null {
  const cb = app.combat; const o = cb?.orbs.find(x => x.uid === uid); if (!cb || !o) return null;
  const expr = app.content.orbs.get(o.id)?.descVars?.[key]; if (expr === undefined) return null;
  return Math.floor(evalNum(expr as never, cb.exprVars({ source: cb.player, vars: {}, orb: o })));
}

export function cardList(app: App, el: HTMLElement, cards: CardInst[], sig: string, onTap: (c: CardInst) => void, long?: (c: CardInst) => void, picked?: Set<number>) {
  paint(el, sig, () => {
    el.innerHTML = '';
    el.classList.add('card-grid');
    if (!cards.length) { el.innerHTML = `<p class="empty">${esc(app.t('list.empty'))}</p>`; return; }
    for (const c of cards) {
      const cel = renderCard(app.content, c, { combat: app.combat ?? undefined });
      if (picked?.has(c.uid)) cel.classList.add('picked');
      pressable(cel, { tap: () => onTap(c), long: long ? () => long(c) : undefined });
      el.appendChild(cel);
    }
  });
}
export const sortCards = (app: App, list: CardInst[]) => [...list].sort((a, b) => {
  const da = app.content.cards.get(a.id), db = app.content.cards.get(b.id);
  const order = ['attack', 'skill', 'power', 'status', 'curse'];
  return order.indexOf(da?.type ?? '') - order.indexOf(db?.type ?? '') || (da?.name ?? '').localeCompare(db?.name ?? '') || Number(b.up) - Number(a.up);
});

const char = (app: App) => app.content.characters.get(app.run?.char ?? app.ui.charId) ?? [...app.content.characters.values()][0];
/** the main character's face on the result screen */
function resultFace(app: App): HTMLElement {
  const ch = char(app)!, p = ch.portrait;
  return img(app.content, (app.run?.phase === 'won' ? p.happy : p.hurt) ?? p.normal, ch.name);
}
/** one person on the result screen: face, small heading, name and class */
function resultWho(el: HTMLElement, face: HTMLElement, head: string, name: string, role?: string) {
  el.innerHTML = `<div class="result-who"><i class="portrait"></i><div><small>${esc(head)}</small><b>${esc(name)}</b>${role ? `<em>${esc(role)}</em>` : ''}</div></div>`;
  el.querySelector('.portrait')!.appendChild(face);
}
/** starting relics that tell the chosen origin apart: what every origin gives is no reason to pick one, so it is left out */
function originRelics(app: App): string[] {
  const all = app.playableOrigins();
  return (origin(app)?.relics ?? []).filter(id => all.length < 2 || !all.every(o => o.relics.includes(id)));
}
const origin = (app: App) => app.content.origins.get(app.run?.origin ?? app.ui.originId) ?? app.playableOrigins()[0];
const hpOf = (app: App) => app.view ? { hp: app.view.player.hp, max: app.view.player.maxHp } : { hp: app.run?.hp ?? 0, max: app.run?.maxHp ?? 1 };

/* ----- map ----- */
const ROW = 66;
function stepTo(app: App, node: MapNode) {
  const run = app.run!;
  enterNode(app.content, run, node);
  app.save();
  if (run.phase === 'battle') beginBattle(app);
  else if (run.phase === 'rest') { app.ui.restDone = false; app.go('REST'); }
  else if (run.phase === 'shop') app.go('SHOP');
  else if (run.phase === 'event') app.go('EVENT');
  else app.go('REWARD');
}
/** the boss shown at the top of the map: the boss-sized enemy of this act's boss encounter (else its first enemy) */
function bossOf(app: App): { art: string; name: string } | undefined {
  const run = app.run; const id = run?.map.bossEncounter; if (!id) return undefined;
  const enc = app.content.encounters.get(id); if (!enc) return undefined;
  const defs = enc.enemies.map(e => app.content.enemies.get(e)).filter(Boolean);
  const main = defs.find(d => d!.size === 'boss') ?? defs[0]; if (!main) return undefined;
  const art = typeof main.art === 'string' ? main.art : main.art.idle;
  // name only the boss-sized ones, not the followers beside them (none boss-sized: name everyone)
  const bosses = defs.filter(d => d!.size === 'boss');
  const names = [...new Set((bosses.length ? bosses : defs).map(d => d!.name))];
  return { art, name: names.join('・') };
}
function drawMap(n: Node, app: App) {
  const run = app.run; if (!run) return;
  const el = n.el, W = n.spec.w, F = run.map.floors.length;
  const H = (F + 1) * ROW + 70;
  const pos = (m: MapNode) => m.type === 'boss' ? { x: W / 2, y: 44 } : { x: Math.max(30, Math.min(W - 30, m.x * W)), y: H - 40 - m.floor * ROW };
  const next = new Set(reachable(run));
  const visited = new Set((run.path ?? []).map(p => `${p.floor}:${p.col}`));
  const cur = currentNode(run);
  paint(el, JSON.stringify([run.path, run.phase]), () => {
    el.innerHTML = '';
    const inner = document.createElement('div');
    inner.className = 'map-inner';
    inner.style.height = H + 'px';
    let lines = '';
    const all: MapNode[] = [];
    run.map.floors.forEach(row => row.forEach(m => { if (m) all.push(m); }));
    for (const m of all) {
      const a = pos(m);
      const targets = m.floor === F - 1 ? [run.map.boss] : m.next.map(c => run.map.floors[m.floor + 1][c]!).filter(Boolean);
      for (const t of targets) {
        const b = pos(t);
        const walked = visited.has(`${m.floor}:${m.col}`) && (t.type === 'boss' ? visited.has(`${F}:${t.col}`) : visited.has(`${t.floor}:${t.col}`));
        lines += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="${walked ? 'walked' : ''}"/>`;
      }
    }
    inner.innerHTML = `<svg class="map-lines" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${lines}</svg>`;
    for (const m of [...all, run.map.boss]) {
      const p = pos(m);
      const b = document.createElement('button');
      b.type = 'button';
      const key = m.type === 'boss' ? `${F}:${m.col}` : `${m.floor}:${m.col}`;
      const carried = m.key && !run.relics.includes(m.key) ? app.content.relics.get(m.key) : undefined;
      b.className = `map-node n-${m.type} ${skinClass(m.type === 'boss' ? 'map.node.boss' : 'map.node')}${next.has(m) ? ' reach' : ''}${visited.has(key) ? ' visited' : ''}${cur === m ? ' current' : ''}${carried ? ' has-key' : ''}`;
      Object.assign(b.style, { left: `${p.x}px`, top: `${p.y}px` });
      const label = app.content.text.nodes[m.type] ?? m.type;
      const boss = m.type === 'boss' ? bossOf(app) : undefined;
      if (boss) {
        // the act's boss is known from the start (Slay the Spire): show its art and name instead of the plain boss icon
        b.classList.add('boss-known');
        b.appendChild(img(app.content, boss.art, boss.name));
        const tag = document.createElement('span'); tag.className = 'boss-name'; tag.textContent = boss.name; b.appendChild(tag);
        b.setAttribute('aria-label', `${label} ${boss.name}`);
      } else {
        b.appendChild(img(app.content, `node.${m.type}`, label));
        b.setAttribute('aria-label', carried ? `${label} ${carried.name}` : label);
      }
      // an elite carrying a key relic (rules.keys.elite): the relic's icon on the node
      if (carried) { b.appendChild(img(app.content, carried.icon, carried.name, 'node-key')); }
      if (next.has(m)) b.addEventListener('click', () => { app.sound.se('click'); stepTo(app, m); }); else b.disabled = true;
      inner.appendChild(b);
    }
    el.appendChild(inner);
    const focusY = next.size ? Math.max(...[...next].map(m => pos(m).y)) : cur ? pos(cur).y : H;
    requestAnimationFrame(() => { el.scrollTop = Math.max(0, focusY - el.clientHeight * 0.7); });
  });
}

/* ----- enemies ----- */
function drawEnemies(n: Node, app: App) {
  const v = app.view; if (!v) return;
  const el = n.el, W = n.spec.w, H = n.spec.h, R = app.content.rules;
  const form = R.formations[String(v.enemies.length)] ?? R.formations['1'];
  const selected = app.combat?.hand.find(c => c.uid === app.ui.selected);
  const targeting = (!!selected && app.combat!.view(selected).target === 'enemy') || app.ui.potionTarget !== null;
  el.classList.toggle('targeting', targeting);
  // a summoned enemy can take a dead one's place: drop the boxes nobody owns any more
  for (const box of el.querySelectorAll<HTMLElement>('.enemy')) if (!v.enemies.some(e => String(e.uid) === box.dataset.uid)) box.remove();
  v.enemies.forEach((e, i) => {
    let box = el.querySelector<HTMLElement>(`.enemy[data-uid="${e.uid}"]`);
    const d = app.content.enemies.get(e.def)!;
    if (!box) {
      box = document.createElement('div');
      box.className = 'enemy';
      box.dataset.uid = String(e.uid);
      box.innerHTML = `<div class="enemy-intent"></div><div class="enemy-body"></div><div class="enemy-hp"></div><div class="enemy-st"></div>`;
      box.querySelector('.enemy-intent')!.addEventListener('click', ev => { ev.stopPropagation(); app.showInfo({ kind: 'enemy', uid: e.uid }); });
      const art = typeof d.art === 'string' ? d.art : d.art.idle;
      box.querySelector('.enemy-body')!.appendChild(img(app.content, art, d.name));
      pressable(box, { tap: () => tapEnemy(app, e.uid), long: () => app.showInfo({ kind: 'enemy', uid: e.uid }) });
      el.appendChild(box);
    }
    // placed on every draw: summons change how many stand in the formation
    const f = form[i] ?? { x: (i + 0.5) / v.enemies.length, y: 0.85 };
    // in a squeezed screen (fit.ts) the room under the feet stays, so the HP bar and the statuses do not run into what is below;
    // the enemies get smaller instead, with room left for the intent over the head
    const feet = H - (1 - f.y) * n.fullH;
    const full = (R.sizes[d.size] ?? 0.5) * (f.scale ?? 1), h = H < n.fullH ? Math.min(full * n.fullH, Math.max(40, feet - 36)) : full * H;
    Object.assign(box.style, { left: `${f.x * W}px`, top: `${feet}px` });
    Object.assign(box.querySelector<HTMLElement>('.enemy-body')!.style, { height: `${h}px`, marginBottom: `${-(d.footOffset ?? 0) * h}px` });
    box.classList.toggle('dead', !e.alive);
    box.classList.toggle('targetable', targeting && e.alive);
    gauge(box.querySelector('.enemy-hp')!, e.hp, e.maxHp, e.block);
    statusIcons(app, box.querySelector('.enemy-st')!, e.statuses, () => app.showInfo({ kind: 'enemy', uid: e.uid }));
    const intentEl = box.querySelector<HTMLElement>('.enemy-intent')!;
    const info = e.alive && v.phase === 'player' && app.combat ? app.combat.intentInfo(e as Combatant) : null;
    paint(intentEl, info ? `${info.intent}/${info.damage}/${info.times}/${info.pierce}` : '-', () => {
      intentEl.innerHTML = '';
      if (!info) return;
      const [main, sub] = info.intent.split('_');
      intentEl.appendChild(img(app.content, `intent.${main}`, app.content.text.intents[info.intent] ?? ''));
      if (info.damage !== undefined) { const b = document.createElement('b'); b.textContent = info.times && info.times > 1 ? `${info.damage}×${info.times}` : String(info.damage); intentEl.appendChild(b); }
      if (info.pierce) { const b = document.createElement('b'); b.className = 'intent-pierce'; b.textContent = `+${info.pierce}`; intentEl.appendChild(b); }
      if (sub) intentEl.appendChild(img(app.content, `intent.${sub}`, '', 'intent-sub'));
      // says that the enemy can be looked up; works even while a card is selected
      const q = document.createElement('span'); q.className = 'intent-help'; q.textContent = '?'; intentEl.appendChild(q);
    });
  });
}

/* ----- hand ----- */
const CW = 96, CH = 134;
/** how much the selected card grows so its text reads on a phone (same number as style.css .card.in-hand.selected) */
const SEL = 1.45;
function drawHand(n: Node, app: App) {
  const cb = app.combat, v = app.view; if (!cb || !v) return;
  const el = n.el, W = n.spec.w, H = n.spec.h;
  const hand = v.hand;
  const present = new Set(hand.map(c => c.uid));
  el.querySelectorAll<HTMLElement>('.card').forEach(c => { if (!present.has(Number(c.dataset.uid))) c.remove(); });
  const N = hand.length;
  const step = N > 1 ? Math.min(CW * 0.9, (W - CW - 24) / (N - 1)) : 0;
  const myTurn = v.phase === 'player' && !app.ui.busy && !v.choice;
  hand.forEach((c, i) => {
    let cel = el.querySelector<HTMLElement>(`.card[data-uid="${c.uid}"]`);
    // the live card (combat state) knows its current cost; the view copy is what is on screen
    const live = cb.hand.find(x => x.uid === c.uid) ?? c;
    const playable = myTurn && cb.canPlay(live);
    if (!cel) {
      cel = renderCard(app.content, live, { combat: cb, playable });
      cel.classList.add('in-hand', 'enter');
      pressable(cel, {
        tap: () => selectCard(app, c.uid),
        long: () => app.showInfo({ kind: 'card', card: live }),
        swipeUp: () => playCard(app, c.uid),
      });
      el.appendChild(cel);
      requestAnimationFrame(() => requestAnimationFrame(() => cel!.classList.remove('enter')));
    } else fillCard(app.content, cel, live, { combat: cb, playable });
    const off = i - (N - 1) / 2;
    const sel = app.ui.selected === c.uid;
    const deg = sel ? 0 : off * Math.min(3, 18 / Math.max(1, N));
    // rotating around a point below the card swings its top corner outward; keep that corner on screen
    const lean = CH * 1.2 * Math.sin(Math.abs(deg) * Math.PI / 180);
    const grow = CW * (SEL - 1) / 2 + 6;
    const minX = sel ? grow : 8 + (deg < 0 ? lean : 0);
    const maxX = W - CW - (sel ? grow : 8 + (deg > 0 ? lean : 0));
    const x = Math.max(minX, Math.min(maxX, W / 2 + off * step - CW / 2));
    const y = H - CH - 8 + Math.min(14, off * off * Math.min(2, 10 / Math.max(1, N)));
    cel.style.setProperty('--x', `${x}px`);
    cel.style.setProperty('--y', `${sel ? y - 44 : y}px`);
    cel.style.setProperty('--r', `${deg}deg`);
    cel.style.zIndex = String(sel ? 60 : 10 + i);
    cel.classList.toggle('selected', sel);
    cel.style.visibility = '';
  });
}

/** list rows of an enemy's moves with what they do (two moves that read the same are listed once) */
export function moveRows(c: Content, d: EnemyDef, keep: (key: string) => boolean = () => true, cb?: Combat, e?: Combatant): string {
  const rows = Object.entries(d.moves).filter(([k]) => keep(k)).map(([k, m]) =>
    `<li><img src="${assetUrl(c, `intent.${m.intent.split('_')[0]}`, m.intent)}" alt=""><div><b>${esc(m.name)}</b><p>${esc(describeMove(c, d, k, cb, e)).replace(/。/g, '<br>')}</p></div></li>`);
  return [...new Set(rows)].join('');
}

/* ----- info overlay ----- */
function drawInfo(n: Node, app: App) {
  const info = app.ui.info; const el = n.el;
  paint(el, JSON.stringify(info) + JSON.stringify(app.view?.enemies.find(e => info?.kind === 'enemy' && e.uid === info.uid) ?? '') + (info?.kind === 'orbs' ? JSON.stringify(app.view?.orbs) : '') + (info?.kind === 'relic' ? JSON.stringify(app.run?.relicUses) : '') + (info?.kind === 'items' ? JSON.stringify([app.run?.relics, app.combat?.potions ?? app.run?.potions]) : ''), () => {
    el.innerHTML = '';
    if (!info) return;
    const c = app.content;
    const statusRows = (sts: Record<string, number>) => Object.entries(sts).filter(([id]) => !c.statuses.get(id)?.flags?.includes('hidden')).map(([id, v]) => {
      const d = c.statuses.get(id);
      return `<li><img src="${assetUrl(c, d?.icon, d?.name)}" alt=""><div><b>${esc(d?.name ?? id)} ${v}</b><p>${esc(statusText(c, id, v))}</p></div></li>`;
    }).join('');
    if (info.kind === 'card') {
      const wrap = document.createElement('div'); wrap.className = 'info-card';
      wrap.appendChild(renderCard(c, info.card, { combat: app.combat ?? undefined }));
      const def = app.combat?.view(info.card) ?? cardView(c, info.card);
      const g = def ? glossary(c, def) : [];
      const ul = document.createElement('ul'); ul.className = 'info-list';
      ul.innerHTML = g.map(x => `<li><div><b>${esc(x.name)}</b><p>${esc(x.desc)}</p></div></li>`).join('');
      el.append(wrap, cardFullText(c, info.card, { combat: app.combat ?? undefined }), ul);
      return;
    }
    if (info.kind === 'enemy') {
      const e = app.view?.enemies.find(x => x.uid === info.uid); if (!e) return;
      const d = c.enemies.get(e.def)!;
      const ii = app.combat?.intentInfo(e);
      const dmg = ii?.damage !== undefined ? app.t('info.intentDamage', { damage: ii.times && ii.times > 1 ? `${ii.damage}×${ii.times}` : ii.damage }) : '';
      const ui = (k: string, dflt: string) => c.text.ui[k] ?? dflt;
      const nl = (s: string) => esc(s).replace(/。/g, '<br>');
      const now = e.intent || '';
      const words = ii ? moveGlossary(c, d, now).filter(g => !Object.keys(e.statuses).some(s => c.statuses.get(s)?.name === g.name)) : [];
      const intent = ii ? `<div class="info-next"><p class="info-intent">${esc(app.t('info.intent', { name: ii.name, kind: c.text.intents[ii.intent] ?? ii.intent, damage: dmg }))}</p><p>${nl(describeMove(c, d, now, app.combat!, e))}</p>${words.map(g => `<p class="info-word"><b>${esc(g.name)}</b> ${esc(g.desc)}</p>`).join('')}</div>` : '';
      const own = statusRows(e.statuses);
      const others = moveRows(c, d, k => k !== now, app.combat ?? undefined, e);
      const section = (title: string, rows: string) => rows ? `<h4 class="info-h">${esc(title)}</h4><ul class="info-list">${rows}</ul>` : '';
      el.innerHTML = `<h3>${esc(d.name)}</h3><p class="info-hp">${esc(app.t('info.hp', { hp: e.hp, max: e.maxHp }))}${e.block ? ' · ' + esc(app.t('info.block', { block: e.block })) : ''}</p>${intent}${section(ui('info.traits', '能力と状態'), own)}${section(ui('info.moves', 'ほかの行動'), others)}`;
      return;
    }
    if (info.kind === 'player') {
      const p = app.view?.player;
      el.innerHTML = `<h3>${esc(char(app).name)}</h3>${p ? `<p class="info-hp">${esc(app.t('info.hp', { hp: p.hp, max: p.maxHp }))}</p><ul class="info-list">${statusRows(p.statuses)}</ul>` : ''}`;
      return;
    }
    if (info.kind === 'orbs') {
      const cb = app.combat; if (!cb) return;
      const rows = cb.orbs.map(o => {
        const d = c.orbs.get(o.id);
        return `<li><img src="${assetUrl(c, d?.icon, d?.name)}" alt=""><div><b>${esc(d?.name ?? o.id)}</b><p>${esc(cb.orbText(o)).replace(/\n/g, '<br>')}</p></div></li>`;
      }).join('');
      el.innerHTML = `<h3>${esc(c.text.ui['info.orbs'] ?? 'オーブ')}</h3><p class="info-hp">${esc(c.text.ui['info.orbSlots'] ? app.t('info.orbSlots', { n: cb.orbs.length, max: cb.orbSlots }) : `${cb.orbs.length}/${cb.orbSlots}`)}</p><ul class="info-list">${rows}</ul>`;
      return;
    }
    if (info.kind === 'items') {
      const ui = (k: string, d: string, v: Record<string, string | number> = {}) => c.text.ui[k] ? app.t(k, v) : d;
      const relics = app.run?.relics ?? [];
      const belt = app.combat?.potions ?? app.run?.potions ?? [];
      const none = `<li><p>${esc(ui('items.none', 'なし'))}</p></li>`;
      const rRows = relics.map(id => {
        const r = c.relics.get(id);
        return `<li><img src="${assetUrl(c, r?.icon, r?.name)}" alt=""><div><b>${esc(r?.name ?? id)}</b><p>${esc(r?.desc ?? '')}</p></div></li>`;
      }).join('');
      const pRows = belt.map((id, i) => {
        const d = id ? c.potions.get(id) : undefined;
        if (!d) return '';
        return `<li class="items-potion" data-slot="${i}"><img src="${assetUrl(c, d.icon, d.name)}" alt=""><div><b>${esc(d.name)}</b><p>${esc(potionText(c, d)).replace(/\n/g, '<br>')}</p></div></li>`;
      }).join('');
      const filled = belt.filter(Boolean).length;
      el.innerHTML = `<h3 class="items-h">${esc(ui('items.relics', `レリック（${relics.length}）`, { n: relics.length }))}</h3><ul class="info-list items-list">${rRows || none}</ul>`
        + `<h3 class="items-h">${esc(ui('items.potions', `ポーション（${filled}/${belt.length}）`, { n: filled, max: belt.length }))}</h3><ul class="info-list items-list">${pRows || none}</ul>`;
      // a potion here opens the same use / discard menu as its slot
      el.querySelectorAll<HTMLElement>('.items-potion').forEach(li => li.addEventListener('click', ev => {
        ev.stopPropagation();
        app.sound.se('click');
        app.hideInfo();
        app.ui.potion = Number(li.dataset.slot);
        app.refresh();
      }));
      return;
    }
    if (info.kind === 'relic') {
      const r = c.relics.get(info.id);
      const uses = r?.use ? `<div class="relic-use-info">${relicUsesHtml(app, r.id)}</div>` : '';
      el.innerHTML = r ? `<div class="info-relic"><img src="${assetUrl(c, r.icon, r.name)}" alt=""><div><h3>${esc(r.name)}</h3>${uses}<p>${esc(r.desc)}</p></div></div>` : '';
    }
  });
}

/** how many icons fit side by side in a row widget (icon size taken from what is drawn there now); Infinity while it has no width yet */
export function rowCapacity(el: HTMLElement): number {
  const w = el.clientWidth; if (!w) return Infinity;
  const s = getComputedStyle(el);
  const gap = parseFloat(s.columnGap) || 0;
  const first = el.firstElementChild as HTMLElement | null;
  const item = first?.offsetWidth || 30;
  const avail = w - (parseFloat(s.paddingLeft) || 0) - (parseFloat(s.paddingRight) || 0);
  return Math.max(1, Math.floor((avail + gap) / (item + gap)));
}

/** the "+N" chip that stands in for the icons that no longer fit; it opens the full relic/potion list */
export function moreChip(app: App, cls: string, label: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.className = `${cls} more-chip`; b.textContent = label;
  b.setAttribute('aria-label', app.content.text.ui['items.title'] ? app.t('items.title') : 'レリックとポーション');
  b.addEventListener('click', ev => { ev.stopPropagation(); app.sound.se('click'); app.showInfo({ kind: 'items' }); });
  return b;
}

function relicRow(n: Node, app: App) {
  const list = app.run?.relics ?? [];
  n.el.classList.add('relic-row');
  const cap = rowCapacity(n.el);
  const collapsed = list.length > cap;
  paint(n.el, list.join(',') + '|' + (collapsed ? cap : ''), () => {
    n.el.innerHTML = '';
    n.el.classList.toggle('collapsed', collapsed);
    // too many to line up: show what fits, and a tap anywhere on the row opens the whole list
    const shown = collapsed ? list.slice(0, cap - 1) : list;
    for (const id of shown) {
      const r = app.content.relics.get(id);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'relic'; b.dataset.id = id;
      b.appendChild(img(app.content, r?.icon, r?.name ?? id));
      b.setAttribute('aria-label', r?.name ?? id);
      b.addEventListener('click', ev => {
        ev.stopPropagation();
        // in battle a usable relic opens its use panel (the same as tapping it in player.relicUses)
        if (!collapsed && app.combat && r?.use && app.screen?.nodes.some(x => x.spec.attrs.show === 'relicUse')) { app.sound.se('click'); app.ui.relicUse = id; app.ui.relicOption = null; app.refresh(); return; }
        app.showInfo(collapsed ? { kind: 'items' } : { kind: 'relic', id });
      });
      n.el.appendChild(b);
    }
    if (collapsed) n.el.appendChild(moreChip(app, 'relic', `+${list.length - shown.length}`));
  });
}

/** one mark per use; the next one to be spent is "next", the spent ones "used" */
const pipsHtml = (left: number, max: number) => `<span class="pips">${Array.from({ length: max }, (_, i) => `<i${i >= left ? ' class="used"' : i === left - 1 ? ' class="next"' : ''}></i>`).join('')}</span>`;

/** the uses left of a usable relic, as marks and in words */
function relicUsesHtml(app: App, id: string): string {
  const ch = relicChargesOf(app, id);
  return `${pipsHtml(ch.left, ch.max)}<small>${esc(app.t('relicUse.left', { n: ch.left, max: ch.max }))}</small>`;
}

/** usable relics (RelicDef.use) with their uses left as pips; a tap opens the confirm panel.
    A tall row (40px or more in the layout) also shows the name beside the picture */
function relicUseRow(n: Node, app: App) {
  const ids = usableRelics(app), c = app.content, cb = app.combat;
  const big = n.spec.h >= 40;
  n.el.classList.add('relic-uses');
  n.el.classList.toggle('big', big);
  const state = ids.map(id => { const ch = relicChargesOf(app, id); return { id, ...ch, ok: !!cb && !app.ui.busy && cb.canUseRelic(id) }; });
  paint(n.el, JSON.stringify(state), () => {
    n.el.innerHTML = '';
    for (const s of state) {
      const r = c.relics.get(s.id)!;
      const b = document.createElement('button');
      b.type = 'button'; b.className = `relic-use${s.left ? '' : ' spent'}${s.ok ? '' : ' off'}`; b.dataset.id = s.id;
      b.setAttribute('aria-label', `${r.name} ${app.t('relicUse.left', { n: s.left, max: s.max })}`);
      const stages = r.use?.stages;
      if (stages?.length) { b.classList.add('staged'); b.appendChild(stageStack(app, stages, s.max - s.left)); }
      else b.appendChild(img(c, r.icon, r.name));
      if (big) b.insertAdjacentHTML('beforeend', `<span class="relic-use-label"><b>${esc(r.name)}</b>${pipsHtml(s.left, s.max)}</span>`);
      else if (!stages?.length) b.insertAdjacentHTML('beforeend', pipsHtml(s.left, s.max));
      b.addEventListener('click', ev => { ev.stopPropagation(); app.sound.se('click'); app.ui.relicUse = s.id; app.ui.relicOption = null; app.refresh(); });
      n.el.appendChild(b);
    }
  });
}

/** RelicUse.stages: one image per use stacked on each other; the used ones (from the first) get class "used", the one the next use spends "next" */
function stageStack(app: App, stages: string[], used: number): HTMLElement {
  const box = document.createElement('span'); box.className = 'stages';
  stages.forEach((k, i) => { const im = img(app.content, k, ''); if (i <= used) im.classList.add(i < used ? 'used' : 'next'); box.appendChild(im); });
  return box;
}

function pileButton(pile: 'draw' | 'discard' | 'exhaust' | 'hand'): Widget {
  return { update(n, app) { const k = app.view?.[pile].length ?? 0; paint(n.el, String(k), () => { n.el.innerHTML = `<small>${esc(app.t(`pile.${pile}`))}</small><b>${k}</b>`; }); } };
}

/* ----- select screens ----- */
const lines = (s?: string) => esc(s ?? '').replace(/\n/g, '<br>');
/** relics as rows: icon, name and what they do */
function relicRows(n: Node, app: App, ids: string[]) {
  paint(n.el, ids.join(','), () => {
    n.el.innerHTML = ids.map(id => app.content.relics.get(id)).filter(r => !!r)
      .map(r => `<div class="cs-relic"><img src="${assetUrl(app.content, r!.icon, r!.name)}" alt=""><div><b>${esc(r!.name)}</b><p>${esc(r!.desc)}</p></div></div>`).join('');
    n.el.scrollTop = 0;
  });
}
const pickName = (name: string) => { const s = document.createElement('span'); s.className = 'cs-pick-name'; s.textContent = name; return s; };

/* ----- registry ----- */
const BUILTIN: Record<Exclude<WidgetName, RunWidgetName>, Widget> = {
  'title.bg': { mount(n) { n.el.classList.add('title-bg'); }, update() {} },
  // パックに ui.title_logo の絵があれば、ゲーム名の文字の代わりに出す
  'title.name': { update(n, app) { const name = app.t('game.title'), logo = app.content.assets.has('ui.title_logo'); paint(n.el, (logo ? 'logo:' : '') + name, () => { n.el.innerHTML = ''; n.el.classList.toggle('title-logo', logo); if (logo) n.el.appendChild(img(app.content, 'ui.title_logo', name)); else n.el.textContent = name; }); } },
  'title.sub': text(app => app.t('game.subtitle')),
  'title.portrait': { update(n, app) { const ch = char(app); if (!ch) return; paint(n.el, ch.id, () => { n.el.innerHTML = ''; n.el.classList.add('portrait', 'portrait-lg'); n.el.appendChild(img(app.content, ch.portrait.normal, ch.name)); }); } },
  'title.intro': { update(n, app) { const ch = char(app); if (!ch) return; paint(n.el, ch.id + (app.flag('multiChar') ? 'm' : ''), () => { n.el.innerHTML = app.flag('multiChar') ? esc(app.t('title.multiIntro', { n: app.playableCharacters().length })) : `<b>${esc(ch.title ?? '')} ${esc(ch.name)}</b><br>${lines(ch.intro)}`; }); } },
  'title.start': text(app => app.t('title.start')),
  // 中断データが無い間は押せない（隠さずに出しておくと、下のボタンの位置がずれない）
  'title.continue': { update(n, app) { const b = n.el as HTMLButtonElement; b.textContent = app.t('title.continue'); b.disabled = !app.flag('hasSave'); } },
  'menu.button': { update(n, app) { n.el.hidden = !app.flag('menu'); paint(n.el, 'menu', () => { n.el.innerHTML = '<span class="burger"><i></i><i></i><i></i></span>'; n.el.setAttribute('aria-label', app.t('menu.title')); }); } },
  'codex.button': { update(n, app) { n.el.hidden = !app.flag('codex'); paint(n.el, 'codex', () => { n.el.textContent = app.content.text.ui['codex.title'] ?? '図鑑'; }); } },
  'sound.toggle': { update(n, app) { paint(n.el, String(app.sound.muted), () => { n.el.innerHTML = `<span class="snd ${app.sound.muted ? 'off' : 'on'}"></span>`; n.el.setAttribute('aria-label', app.t(app.sound.muted ? 'sound.off' : 'sound.on')); }); } },

  'originselect.title': text(app => app.t('originselect.title')),
  'originselect.art': { update(n, app) { const o = origin(app); if (!o) return; paint(n.el, o.id, () => { n.el.innerHTML = ''; n.el.classList.add('portrait', 'portrait-lg'); n.el.style.setProperty('--accent', o.color ?? 'var(--c-ember)'); n.el.appendChild(img(app.content, o.art ?? '', o.name)); }); } },
  'originselect.name': { update(n, app) { const o = origin(app); if (!o) return; paint(n.el, o.id, () => { n.el.innerHTML = `<span class="cs-title">${esc(o.title ?? '')}</span><b>${esc(o.name)}</b>`; }); } },
  'originselect.info': {
    update(n, app) {
      const o = origin(app); if (!o) return;
      paint(n.el, o.id, () => {
        const relics = originRelics(app).map(id => app.content.relics.get(id)).filter(r => !!r)
          .map(r => `<p class="cs-stats"><b>${esc(r!.name)}</b>：${esc(r!.desc)}</p>`).join('');
        n.el.innerHTML = `<p>${lines(o.intro)}</p>${relics}`;
      });
    },
  },
  'originselect.list': {
    update(n, app) {
      const list = app.playableOrigins();
      paint(n.el, list.map(o => o.id).join(',') + '|' + app.ui.originId, () => {
        n.el.innerHTML = '';
        for (const o of list) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `cs-pick os-pick portrait${o.id === app.ui.originId ? ' on' : ''}`;
          b.style.setProperty('--accent', o.color ?? 'var(--c-ember)');
          b.append(img(app.content, o.art ?? '', o.name), pickName(o.name));
          b.setAttribute('aria-label', o.name);
          b.addEventListener('click', ev => { ev.stopPropagation(); app.ui.originId = o.id; app.sound.se('click'); app.refresh(); });
          n.el.appendChild(b);
        }
      });
    },
  },
  'originselect.relics': { update(n, app) { relicRows(n, app, originRelics(app)); } },
  'charselect.title': text(app => app.t('charselect.title')),
  'charselect.art': { update(n, app) { const ch = char(app); if (!ch) return; paint(n.el, ch.id, () => { n.el.innerHTML = ''; n.el.classList.add('portrait', 'portrait-lg'); n.el.style.setProperty('--accent', ch.color ?? 'var(--c-ember)'); n.el.appendChild(img(app.content, ch.selectArt ?? ch.portrait.normal, ch.name)); }); } },
  'charselect.name': { update(n, app) { const ch = char(app); if (!ch) return; paint(n.el, ch.id, () => { n.el.innerHTML = `<span class="cs-title">${esc(ch.title ?? '')}</span><b>${esc(ch.name)}</b>`; }); } },
  'charselect.info': {
    update(n, app) {
      const ch = char(app); if (!ch) return;
      paint(n.el, ch.id, () => {
        const relics = ch.relics.map(r => app.content.relics.get(r)?.name ?? r).join('・');
        n.el.innerHTML = `<p>${lines(ch.intro)}</p><p class="cs-stats">${esc(app.t('charselect.stats', { hp: ch.hp, gold: ch.gold, energy: ch.energy, deck: ch.deck.length }))}</p>${relics ? `<p class="cs-stats">${esc(app.t('charselect.relics', { relics }))}</p>` : ''}`;
      });
    },
  },
  // each line of the text is its own paragraph, so a pack can set a spoken line apart from the introduction
  'charselect.intro': { update(n, app) { const s = char(app)?.intro ?? ''; paint(n.el, s, () => { n.el.innerHTML = s.split('\n').map(x => `<p>${esc(x)}</p>`).join(''); n.el.scrollTop = 0; }); } },
  'charselect.stats': {
    update(n, app) {
      const ch = char(app); if (!ch) return;
      paint(n.el, ch.id, () => {
        const tile = (key: string, v: string | number) => `<span class="cs-stat"><small>${esc(app.t(`stat.${key}`))}</small><b>${esc(String(v))}</b></span>`;
        n.el.innerHTML = tile('hp', ch.hp) + tile('energy', ch.energy) + tile('gold', ch.gold) + tile('deck', app.t('stat.cards', { n: ch.deck.length }));
      });
    },
  },
  'charselect.relics': { update(n, app) { relicRows(n, app, char(app)?.relics ?? []); } },
  'charselect.list': {
    update(n, app) {
      const list = app.selectableCharacters();
      paint(n.el, list.map(c => c.id + (ascCleared(app, c.id) ? '*' : '')).join(',') + '|' + app.ui.charId, () => {
        n.el.innerHTML = '';
        for (const ch of list) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `cs-pick portrait${ch.id === app.ui.charId ? ' on' : ''}${ascCleared(app, ch.id) ? ' cleared' : ''}`;
          b.style.setProperty('--accent', ch.color ?? 'var(--c-ember)');
          b.append(img(app.content, ch.listArt ?? ch.portrait.normal, ch.name), pickName(ch.name));
          b.setAttribute('aria-label', ch.name);
          b.addEventListener('click', ev => { ev.stopPropagation(); app.ui.charId = ch.id; app.ui.asc = ascUnlocked(app, ch.id); app.sound.se('click'); app.refresh(); });
          n.el.appendChild(b);
        }
      });
    },
  },
  'charselect.ascension': {
    update(n, app) {
      const levels = ascensionLevels(app.content), ch = char(app);
      n.el.hidden = !levels.length || !ch;
      if (n.el.hidden || !ch) return;
      const max = ascUnlocked(app, ch.id), cur = Math.min(app.ui.asc, max);
      paint(n.el, `${ch.id}|${cur}|${max}`, () => {
        n.el.innerHTML = '';
        const row = document.createElement('div'); row.className = 'asc-row';
        const arrow = (dir: -1 | 1) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'asc-arrow'; b.textContent = dir < 0 ? '◀' : '▶';
          b.setAttribute('aria-label', app.t(dir < 0 ? 'charselect.ascDown' : 'charselect.ascUp'));
          b.disabled = dir < 0 ? cur <= 0 : cur >= max;
          b.addEventListener('click', ev => { ev.stopPropagation(); app.ui.asc = Math.max(0, Math.min(max, cur + dir)); app.sound.se('click'); app.refresh(); });
          return b;
        };
        const label = document.createElement('b'); label.className = 'asc-level';
        label.textContent = cur ? app.t('charselect.asc', { n: cur }) : app.t('charselect.ascNone');
        row.append(arrow(-1), label, arrow(1));
        const desc = document.createElement('p'); desc.className = 'asc-desc';
        const L = levels[cur - 1];
        desc.textContent = !max ? app.t('charselect.ascLocked') : L ? `${L.name}${L.desc ? ` — ${L.desc}` : ''}` : app.t('charselect.ascHint', { max });
        n.el.append(row, desc);
        n.el.classList.toggle('asc-on', cur > 0);
      });
    },
  },

  'player.face': {
    mount(n, app) { n.el.classList.add('portrait'); n.el.addEventListener('click', () => { if (app.view) app.showInfo({ kind: 'player' }); }); },
    update(n, app) {
      const ch = char(app), face = app.currentFace();
      if (!ch) return;
      const asc = app.run?.asc ?? 0;
      paint(n.el, ch.id + face + asc, () => {
        n.el.innerHTML = ''; n.el.appendChild(img(app.content, ch.portrait[face] ?? ch.portrait.normal, ch.name)); n.el.dataset.face = face;
        if (asc) { const b = document.createElement('small'); b.className = 'asc-badge'; b.textContent = app.t('hud.asc', { n: asc }); n.el.appendChild(b); }
      });
    },
  },
  'player.name': text(app => char(app)?.name ?? ''),
  'player.hp': { update(n, app) { const h = hpOf(app); gauge(n.el, h.hp, h.max, 0, true); } },
  'player.hpBlock': { update(n, app) { const p = app.view?.player; if (p) gauge(n.el, p.hp, p.maxHp, p.block, true); } },
  'player.statuses': { update(n, app) { statusIcons(app, n.el, app.view?.player.statuses ?? {}, () => app.showInfo({ kind: 'player' })); } },
  'player.orbs': { update(n, app) { orbIcons(app, n.el); } },
  'player.relicUses': { update: relicUseRow },
  'relicUse.info': {
    update(n, app) {
      const id = app.ui.relicUse, r = id ? app.content.relics.get(id) : undefined;
      const ch = id ? relicChargesOf(app, id) : null;
      paint(n.el, JSON.stringify([id, ch]), () => {
        n.el.innerHTML = '';
        if (!r || !ch) return;
        const stages = r.use?.stages;
        n.el.innerHTML = `<div class="info-relic relic-use-info"><img src="${assetUrl(app.content, r.icon, r.name)}" alt=""><div><h3>${esc(r.name)}</h3>${relicUsesHtml(app, r.id)}<p>${r.use?.options?.length ? esc(app.t('relicUse.pick')) : esc(r.desc).replace(/\n/g, '<br>')}</p></div></div>`;
        if (stages?.length) n.el.querySelector('.info-relic > img')!.replaceWith(stageStack(app, stages, ch.max - ch.left));
      });
    },
  },
  'relicUse.options': {
    update(n, app) {
      const id = app.ui.relicUse, options = id ? app.content.relics.get(id)?.use?.options ?? [] : [];
      paint(n.el, JSON.stringify([id, app.ui.relicOption]), () => {
        n.el.innerHTML = '';
        options.forEach((o, i) => {
          const on = app.ui.relicOption === i, b = document.createElement('button');
          b.type = 'button'; b.className = `relic-option${on ? ' on' : ''}`;
          if (o.icon) b.appendChild(img(app.content, o.icon, ''));
          b.appendChild(document.createElement('span')).textContent = o.label;
          b.setAttribute('aria-pressed', String(on));
          b.addEventListener('click', ev => { ev.stopPropagation(); app.sound.se('click'); app.ui.relicOption = i; app.refresh(); });
          n.el.appendChild(b);
        });
      });
    },
  },
  'relicUse.use': {
    update(n, app) {
      const id = app.ui.relicUse, cb = app.combat;
      const ok = !!id && !!cb && !app.ui.busy && cb.canUseRelic(id);
      const pick = ok && app.ui.relicOption === null && !!app.content.relics.get(id)?.use?.options?.length;
      (n.el as HTMLButtonElement).disabled = !ok || pick;
      const t = ok ? app.t('relicUse.use') : app.t('relicUse.notNow');
      if (n.el.textContent !== t) n.el.textContent = t;
    },
  },

  'run.floor': text(app => {
    const run = app.run, at = run?.at;
    const floor = (f: number) => actCount(app.content) > 1 ? app.t('hud.floorAct', { act: (run?.act ?? 0) + 1, floor: f }) : app.t('hud.floor', { floor: f });
    // before the first room (the start event / an Ancient): name the act instead of an odd "1-0階"
    if (!at) return actCount(app.content) > 1 ? app.t('hud.actStart', { act: (run?.act ?? 0) + 1 }) : app.t('hud.start');
    return at.floor >= run!.map.floors.length ? app.content.text.nodes.boss ?? 'BOSS' : floor(at.floor + 1);
  }),
  'run.gold': { update(n, app) { paint(n.el, String(app.run?.gold), () => { n.el.innerHTML = `<span class="coin"></span>${app.run?.gold ?? 0}`; }); } },
  'run.relics': { update: relicRow },

  'deck.button': { update(n, app) { paint(n.el, String(app.run?.deck.length), () => { n.el.innerHTML = `<span class="deck-ico"></span><b>${app.run?.deck.length ?? 0}</b>`; n.el.setAttribute('aria-label', app.t('deck.label')); }); } },
  'deck.title': text(app => app.t('deck.title', { n: app.run?.deck.length ?? 0 })),
  'deck.cards': { update(n, app) { const d = sortCards(app, app.run?.deck ?? []); cardList(app, n.el, d, d.map(c => c.uid + (c.up ? '+' : '')).join(','), c => app.showInfo({ kind: 'card', card: c })); } },

  'map': { update: drawMap },

  'enemies': {
    mount(n, app) { n.el.innerHTML = ''; n.el.addEventListener('click', () => { if (app.ui.selected !== null) { app.ui.selected = null; app.refreshBinds('hand', 'enemies'); } }); },
    update: drawEnemies,
  },
  'hand': {
    mount(n, app) {
      n.el.classList.add('hand');
      app.screen!.root.addEventListener('click', ev => {
        if ((ev.target as HTMLElement).closest('.card,.enemy,.q-overlay')) return;
        if (app.ui.selected !== null) { app.ui.selected = null; app.refreshBinds('hand', 'enemies'); }
      });
    },
    update: drawHand,
  },
  'battle.energy': { update(n, app) { const v = app.view; if (!v) return; paint(n.el, `${v.energy}/${v.maxEnergy}`, () => { n.el.classList.add('energy', skinClass('energy')); n.el.innerHTML = `<b>${v.energy}</b><small>/${v.maxEnergy}</small>`; n.el.classList.toggle('empty', v.energy === 0); }); } },
  'battle.endTurn': { update(n, app) { const b = n.el as HTMLButtonElement; b.textContent = app.t('battle.endTurn'); b.disabled = app.ui.busy || app.view?.phase !== 'player' || !!app.view?.choice; } },
  'battle.banner': text(app => app.ui.banner),

  'pile.draw': pileButton('draw'),
  'pile.discard': pileButton('discard'),
  'pile.exhaust': pileButton('exhaust'),
  // the hand as a list: a full hand overlaps on the fan, the list shows every card's text
  'pile.hand': pileButton('hand'),
  'pile.title': text(app => { const p = app.ui.pile; return app.t('pile.listTitle', { pile: app.t(`pile.${p}`), n: (app.view?.[p] ?? []).length }); }),
  'pile.cards': { update(n, app) { const p = app.ui.pile; let list = app.view?.[p] ?? []; if (p === 'draw') list = sortCards(app, list); cardList(app, n.el, list, p + list.map(c => c.uid).join(','), c => app.showInfo({ kind: 'card', card: c })); } },

  'choice.prompt': text(app => app.view?.choice?.prompt ?? ''),
  'choice.cards': {
    update(n, app) {
      const ch = app.view?.choice; if (!ch) return;
      const picked = app.ui.picked;
      cardList(app, n.el, ch.cards, ch.cards.map(c => c.uid).join(',') + '|' + [...picked].join(','), c => {
        const picked = app.ui.picked;
        if (picked.has(c.uid)) picked.delete(c.uid);
        else { if (ch.max === 1) picked.clear(); if (picked.size < ch.max) picked.add(c.uid); }
        app.refreshBinds('choice.cards', 'choice.confirm');
      }, c => app.showInfo({ kind: 'card', card: c }), picked);
    },
  },
  'choice.confirm': {
    update(n, app) {
      const ch = app.view?.choice; if (!ch) return;
      const b = n.el as HTMLButtonElement;
      b.disabled = app.ui.picked.size < ch.min;
      b.textContent = ch.min === 0 && app.ui.picked.size === 0 ? app.t('choice.skip') : app.t('choice.confirm', { n: app.ui.picked.size, max: ch.max });
    },
  },

  'info.body': { update: drawInfo },

  'reward.title': {
    update(n, app) {
      const chest = app.run?.pending?.chest ? rulesOf(app.content, app.run).chests?.find(ch => ch.id === app.run!.pending!.chest) : undefined;
      const t = app.run?.phase === 'treasure' ? chest?.name ?? app.t('treasure.title') : app.run?.pending?.nextAct ? app.t('act.cleared', { name: actName(app.content, app.run) }) : app.t('reward.title');
      if (n.el.textContent !== t) n.el.textContent = t;
      n.el.classList.toggle('long', [...t].length > 7);
    },
  },
  'reward.items': {
    update(n, app) {
      const p = app.run?.pending; const c = app.content;
      const full = !(app.run?.potions ?? []).includes(null);
      paint(n.el, JSON.stringify(p ? [p.goldTaken, p.relicTaken, p.gold, p.relic, p.potion, p.potionTaken, full, p.relicChoices, p.altRelic, p.keyRelic, p.keyTaken] : null), () => {
        n.el.innerHTML = '';
        if (!p) return;
        const item = (html: string, se: string, on: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.className = `reward-item ${skinClass('reward.item')}`; b.innerHTML = html; b.addEventListener('click', ev => { ev.stopPropagation(); on(); app.sound.se(se); app.save(); app.refresh(); }); n.el.appendChild(b); };
        if (p.gold && !p.goldTaken) item(`<span class="coin"></span>${esc(app.t('reward.gold', { gold: p.gold }))}`, 'coin', () => takeGold(app.run!));
        if (p.relic && !p.relicTaken) { const r = c.relics.get(p.relic)!; item(`<img src="${assetUrl(c, r.icon, r.name)}" alt=""><span><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></span>`, 'relic', () => takeRelic(c, app.run!)); }
        // a key relic in a chest is taken in place of the chest's relic
        if (p.altRelic && !p.relicTaken) { const r = c.relics.get(p.altRelic); if (r) item(`<img src="${assetUrl(c, r.icon, r.name)}" alt=""><span><b>${esc(r.name)}</b><small>${esc(p.relic ? app.t('reward.keyInstead') : r.desc)}</small></span>`, 'relic', () => takeAltRelic(c, app.run!)); }
        if (p.keyRelic && !p.keyTaken) { const r = c.relics.get(p.keyRelic); if (r) item(`<img src="${assetUrl(c, r.icon, r.name)}" alt=""><span><b>${esc(r.name)}</b><small>${esc(r.desc)}</small></span>`, 'relic', () => takeKeyRelic(c, app.run!)); }
        if (p.potion && !p.potionTaken) {
          const d = c.potions.get(p.potion);
          if (d) item(`<img src="${assetUrl(c, d.icon, d.name)}" alt=""><span><b>${esc(app.t('reward.potion', { name: d.name }))}</b><small>${esc(full ? app.t('potion.full') : potionText(c, d))}</small></span>`, full ? 'click' : 'relic', () => { if (!takePotion(app.run!)) app.banner(app.t('potion.full'), 1100); });
        }
        if (p.relicChoices?.length && !p.relicTaken) {
          // a separate sheet: three relics with their full text do not fit in this list on a phone
          const r0 = c.relics.get(p.relicChoices[0]);
          item(`<img src="${assetUrl(c, r0?.icon, r0?.name)}" alt=""><span><b>${esc(app.t('reward.bossRelic'))}</b><small>${esc(p.relicChoices.map(id => c.relics.get(id)?.name ?? id).join('・'))}</small></span>`, 'click', () => { app.ui.relicPick = true; });
        }
      });
    },
  },
  'reward.cardTitle': text(app => { const p = app.run?.pending; return p && p.cards.length && !p.cardTaken ? app.t('reward.card') : ''; }),
  'reward.cards': {
    update(n, app) {
      const p = app.run?.pending;
      const list = p && !p.cardTaken ? p.cards : [];
      // a chest has no cards: show the opened chest in that space (bigger for a bigger chest)
      const chest = app.run?.phase === 'treasure' && !list.length ? (p?.chest ?? 'chest') : '';
      paint(n.el, list.map(c => c.uid).join(',') + chest, () => {
        n.el.innerHTML = '';
        if (chest) { n.el.innerHTML = `<div class="chest-art chest-${esc(chest)}"><img src="${assetUrl(app.content, 'node.treasure', '')}" alt=""></div>`; return; }
        for (const card of list) {
          const cel = renderCard(app.content, card);
          pressable(cel, { tap: () => { takeCard(app.run!, card.uid); app.sound.se('cardPlay'); app.save(); app.refresh(); }, long: () => app.showInfo({ kind: 'card', card }) });
          n.el.appendChild(cel);
        }
      });
    },
  },
  'reward.next': text(app => { const p = app.run?.pending; return app.ui.leaveWarned && p && !p.relicTaken ? app.t('reward.leaveRelic') : p && p.cards.length && !p.cardTaken ? app.t('reward.skip') : p?.nextAct ? app.t('reward.nextAct') : app.t('reward.next'); }),

  'rest.art': { update(n, app) { paint(n.el, 'fire', () => { n.el.innerHTML = ''; n.el.classList.add('campfire'); n.el.appendChild(img(app.content, 'scene.campfire', app.t('rest.title'))); }); } },
  'rest.title': text(app => app.t('rest.title')),
  'rest.heal': {
    update(n, app) {
      const run = app.run; if (!run) return;
      const amt = Math.min(Math.ceil(run.maxHp * rulesOf(app.content, run).rest.healPercent / 100), run.maxHp - run.hp);
      (n.el as HTMLButtonElement).disabled = app.ui.restDone;
      paint(n.el, `${amt}/${app.ui.restDone}`, () => { n.el.innerHTML = `<b>${esc(app.t('rest.heal'))}</b><small>${esc(app.t('rest.healDesc', { n: amt }))}</small>`; });
    },
  },
  'rest.upgrade': {
    update(n, app) {
      const any = app.run?.deck.some(c => canUpgrade(app.content, c)) ?? false;
      (n.el as HTMLButtonElement).disabled = app.ui.restDone || !any;
      paint(n.el, String(app.ui.restDone), () => { n.el.innerHTML = `<b>${esc(app.t('rest.upgrade'))}</b><small>${esc(app.t('rest.upgradeDesc'))}</small>`; });
    },
  },
  'upgrade.title': text(app => app.t('rest.chooseUpgrade')),
  'upgrade.cards': {
    update(n, app) {
      const list = sortCards(app, (app.run?.deck ?? []).filter(c => canUpgrade(app.content, c))).map(c => ({ ...c, up: true }));
      cardList(app, n.el, list, 'up' + list.map(c => c.uid).join(','), c => {
        if (app.ui.restDone) return;
        upgradeCard(app.content, app.run!, c.uid);
        app.ui.restDone = true; app.save();
        app.sound.se('upgrade');
        app.close((n.el.closest('.q-overlay') as HTMLElement | null)?.dataset.qid ?? '');
        app.banner(app.t('rest.upgraded', { name: app.content.cards.get(c.id)?.name ?? '' }), 1100);
      }, c => app.showInfo({ kind: 'card', card: c }));
    },
  },

  'result.portrait': { mount(n, app) { installLogTap(n.el, app); }, update(n, app) { if (!char(app)) return; paint(n.el, String(app.run?.phase), () => { n.el.innerHTML = ''; n.el.classList.add('portrait', 'portrait-lg'); n.el.appendChild(resultFace(app)); }); } },
  'result.tap': text(app => app.t('result.tap')),
  'result.servant': { mount(n, app) { installLogTap(n.el, app); }, update(n, app) { const ch = char(app); if (!ch) return; paint(n.el, `${ch.id}/${app.run?.phase}`, () => resultWho(n.el, resultFace(app), app.t('result.servant'), ch.name, ch.role)); } },
  'result.origin': { update(n, app) { const id = app.run?.origin, o = id ? app.content.origins.get(id) : undefined; paint(n.el, o?.id ?? '', () => { if (o) resultWho(n.el, img(app.content, o.art ?? '', o.name), app.t('result.d.origin'), o.name); else n.el.innerHTML = ''; }); } },
  'result.title': text(app => app.run?.phase === 'won' ? app.t('result.won') : app.t('result.lost')),
  'result.stats': text(app => {
    const run = app.run, s = run?.stats; if (!s) return '';
    const asc = run.asc ? `${app.t('hud.asc', { n: run.asc })} · ` : '';
    if (actCount(app.content) > 1) return asc + app.t('result.statsAct', { act: (run.act ?? 0) + 1, floor: s.floors, kills: s.kills, elites: s.elites, floors: (run.floorBase ?? 0) + s.floors });
    return asc + app.t('result.stats', { floors: s.floors, kills: s.kills, elites: s.elites });
  }),
  'result.score': text(app => { const run = app.run; if (!run) return ''; return app.t('result.score', { score: runScore(app.content, run), seed: seedText(run.seed) }); }),
  'result.details': { update(n, app) {
    const run = app.run; if (!run) return;
    paint(n.el, `${run.seed}/${run.phase}`, () => {
      const c = app.content, won = run.phase === 'won', b = battleTotals(app.playlog.log);
      const foes = !won && run.encounter ? [...new Set(c.encounters.get(run.encounter)?.enemies.map(e => c.enemies.get(e)?.name ?? e) ?? [])].join('・') : '';
      const card = (x?: { id: string; n: number }) => x && { name: c.cards.get(x.id)?.name ?? x.id, n: x.n };
      const top = card(b?.top), hit = card(b?.hit);
      // [text key, value, takes the whole width]; an empty value leaves the row out
      const rows: [string, string | false | null | undefined, boolean?][] = [
        ['killedBy', foes, true],
        ['reach', app.t('history.where', { act: (run.act ?? 0) + 1, floor: (run.floorBase ?? 0) + run.stats.floors })],
        ['asc', app.t('hud.asc', { n: run.asc ?? 0 })],
        ['kills', app.t('result.d.killsValue', { n: run.stats.kills, elites: run.stats.elites, bosses: (run.act ?? 0) + (won ? 1 : 0) }), true],
        ['fights', b && app.t('result.d.fightsValue', { n: b.fights })],
        ['turns', b && app.t('result.d.turnsValue', { n: b.turns })],
        ['dealt', b && String(b.dealt)],
        ['taken', b && String(b.taken)],
        ['hit', hit && app.t('result.d.hitValue', hit), true],
        ['topCard', top && app.t('result.d.topCardValue', top), true],
        ['cards', b && app.t('result.d.cardsValue', { n: b.cards })],
        ['block', b && String(b.block)],
        ['unhurt', b && app.t('result.d.unhurtValue', { n: b.unhurt })],
        ['potions', b && app.t('result.d.potionsValue', { n: b.potions })],
        ['hp', `${run.hp} / ${run.maxHp}`],
        ['deck', app.t('result.d.deckValue', { n: run.deck.length, up: run.deck.filter(x => x.up).length })],
        ['gold', String(run.gold)],
        ['goldGot', b && String(b.gold)],
        ['relics', app.t('result.d.relicsValue', { n: run.relics.length })],
      ];
      const list = rows.filter(r => r[1]).map(([k, v, wide]) => [app.t(`result.d.${k}`), v as string, wide] as const);
      // relics with a limited number of uses for the whole run
      for (const id of run.relics) {
        const r = c.relics.get(id);
        if (r?.use && r.use.per !== 'battle') list.push([r.name, app.t('result.d.usedValue', { n: run.relicUses?.[id] ?? 0, max: r.use.charges }), false]);
      }
      n.el.innerHTML = list.map(([k, v, wide]) => `<div class="result-row${wide ? ' wide' : ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
    });
  } },
  'charselect.seed': text(app => app.ui.seed === null ? app.t('seed.random') : app.t('seed.fixed', { seed: seedText(app.ui.seed) })),
  'history.list': {
    update(n, app) {
      const list = app.history();
      paint(n.el, JSON.stringify(list.map(r => r.date)), () => {
        n.el.innerHTML = '';
        if (!list.length) { n.el.innerHTML = `<p class="empty">${esc(app.t('history.empty'))}</p>`; return; }
        const best = Math.max(...list.map(r => r.score));
        const wins = list.filter(r => r.won).length;
        const head = document.createElement('p'); head.className = 'history-sum';
        head.textContent = app.t('history.summary', { n: list.length, wins, best });
        n.el.appendChild(head);
        for (const r of list) {
          const ch = app.content.characters.get(r.char);
          const row = document.createElement('div'); row.className = `history-row ${r.won ? 'won' : 'lost'}`;
          const killer = r.killedBy ? [...new Set(app.content.encounters.get(r.killedBy)?.enemies.map(e => app.content.enemies.get(e)?.name ?? e) ?? [])].join('・') : '';
          row.innerHTML = `<b>${esc(r.won ? app.t('history.won') : app.t('history.lost'))}</b><span>${esc(ch?.name ?? r.char)}${r.asc ? ' · ' + esc(app.t('hud.asc', { n: r.asc })) : ''} · ${esc(app.t('history.where', { act: r.act, floor: r.floor }))}${killer ? ' · ' + esc(killer) : ''}</span><small>${esc(app.t('history.detail', { score: r.score, kills: r.kills, elites: r.elites, deck: r.deck, relics: r.relics, seed: seedText(r.seed), date: r.date.slice(0, 10) }))}</small>`;
          n.el.appendChild(row);
        }
      });
    },
  },
};

/** a seed as people type it: 8 hex digits */
export const seedText = (s: number) => (s >>> 0).toString(16).toUpperCase().padStart(8, '0');

/** every widget the layout can bind to (built-in + plugins) */
export const WIDGETS: Record<string, Widget> = { ...BUILTIN }; // run-screens.ts adds the shop / event widgets
export function registerWidget(bind: string, w: Widget) { WIDGETS[bind] = w; }
