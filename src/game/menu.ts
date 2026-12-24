import type { App } from './app.ts';
import type { CardDef, CodexTab, PotionDef, RelicDef } from '../engine/types.ts';
import type { Content } from '../engine/content.ts';
import { storageKey } from '../engine/content.ts';
import { glossary, statusText } from '../engine/describe.ts';
import { potionText } from '../engine/run-effects.ts';
import { ascensionLevels } from '../engine/ascension.ts';
import { renderCard, cardFullText } from './cards.ts';
import { assetUrl, img } from './assets.ts';
import { esc, moveRows } from './widgets.ts';
import { settings, saveSettings, uiRules } from './settings.ts';

/* ===== The ☰ menu (settings) and the codex (図鑑).
   Both are drawn by the engine on top of every screen, so the layout only needs a button:
   on="tap: openMenu" (bind="menu.button") / on="tap: openCodex" (bind="codex.button").
   What they offer is set by the author in rules.json → ui. Classes: .sys-* / .codex-* (docs/css-guide.md). ===== */

type Seen = Record<CodexTab, Record<string, 1>>;
const emptySeen = (): Seen => ({ cards: {}, relics: {}, potions: {}, enemies: {} });
const TYPE_ORDER = ['attack', 'skill', 'power', 'status', 'curse'];
const RARITY_ORDER = ['starter', 'common', 'uncommon', 'rare', 'special'];
const RELIC_ORDER = ['starter', 'common', 'uncommon', 'rare', 'boss', 'shop', 'special'];

/** What the codex lists: only things a playable character can meet. Cards, relics and potions that
    belong only to locked characters (their pools, their starting relics, the tokens only they make) are left out. */
export function codexFilter(c: Content) {
  const chars = [...c.characters.values()].filter(ch => !ch.locked);
  const pools = new Set(chars.flatMap(ch => ch.cardPools));
  const starters = new Set(chars.flatMap(ch => ch.relics));
  const inPools = (ps?: string[]) => !ps?.length || ps.some(p => pools.has(p));
  const relic = (d: RelicDef) => d.codex !== false && inPools(d.pools) && (d.rarity !== 'starter' || starters.has(d.id) || !!d.pools?.length);
  const potion = (d: PotionDef) => d.codex !== false && inPools(d.pools);
  // a card with no pool (a token such as "knife") is listed only when something listed can make it
  const sources = JSON.stringify([
    ...[...c.cards.values()].filter(d => d.pools?.length && inPools(d.pools)),
    ...[...c.relics.values()].filter(relic), ...[...c.potions.values()].filter(potion),
    ...c.events.values(), ...chars,
  ]);
  const card = (d: CardDef) => d.codex !== false && (d.pools?.length ? inPools(d.pools)
    : d.type === 'status' || d.type === 'curse' || madeBy(d, sources));
  return { card, relic, potion };
}

/** whether this JSON names the card: by id, or by one of its tags (e.g. discover with "tag") */
function madeBy(d: CardDef, json: string) {
  return json.includes(`"${d.id}"`) || (d.tags ?? []).some(t => json.includes(`"tag":"${t}"`));
}

/** pools a card is listed under in the codex: its own, else those of the listed pooled cards that make it ([''] = none) */
function codexPools(listed: CardDef[], d: CardDef): string[] {
  if (d.pools?.length) return d.pools;
  const from = [...new Set(listed.filter(x => x.pools?.length && madeBy(d, JSON.stringify(x))).flatMap(x => x.pools!))];
  return from.length ? from : [''];
}

export class SysUi {
  private app: App;
  private layer: HTMLElement;
  private seen: Seen = emptySeen();
  private tab: CodexTab = 'cards';
  private pool = '';
  private upgraded = false;
  /** 'menu' | 'codex' | '' */
  open: '' | 'menu' | 'codex' = '';

  constructor(app: App) {
    this.app = app;
    this.layer = document.createElement('div');
    this.layer.className = 'sys-layer';
    this.layer.hidden = true;
    app.stage.appendChild(this.layer);
    try { const t = localStorage.getItem(storageKey(app.content, 'codex-seen')); if (t) this.seen = { ...emptySeen(), ...JSON.parse(t) as Seen }; } catch { /* no storage */ }
    addEventListener('keydown', ev => { if (ev.key === 'Escape' && this.open) this.close(); });
  }

  private t(key: string, fallback: string, vars: Record<string, string | number> = {}) {
    const s = this.app.content.text.ui[key] ?? fallback;
    return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  }

  /* ----- discovery (rules.json → ui.codex.discovery) ----- */
  /** remember everything the current run shows the player */
  discover() {
    const a = this.app, r = a.run;
    if (!r || !uiRules(a.content).discovery) return;
    let changed = false;
    const mark = (tab: CodexTab, id: string | null | undefined) => { if (id && !this.seen[tab][id]) { this.seen[tab][id] = 1; changed = true; } };
    r.deck.forEach(c => mark('cards', c.id));
    r.relics.forEach(id => mark('relics', id));
    r.potions?.forEach(id => mark('potions', id));
    r.pending?.cards.forEach(c => mark('cards', c.id));
    mark('relics', r.pending?.relic);
    r.pending?.relicChoices?.forEach(id => mark('relics', id));
    r.shop?.cards.forEach(x => mark('cards', x.card.id));
    r.shop?.relics.forEach(x => mark('relics', x.id));
    r.shop?.potions?.forEach(x => mark('potions', x.id));
    a.view?.enemies.forEach(e => mark('enemies', e.def));
    a.combat?.hand.forEach(c => mark('cards', c.id));
    if (changed) try { localStorage.setItem(storageKey(a.content, 'codex-seen'), JSON.stringify(this.seen)); } catch { /* ignore */ }
  }
  private known(tab: CodexTab, id: string) { return !uiRules(this.app.content).discovery || !!this.seen[tab][id]; }

  /* ----- open / close ----- */
  openMenu() {
    if (!uiRules(this.app.content).menu) return;
    this.open = 'menu'; this.draw();
  }
  openCodex(tab?: CodexTab) {
    const u = uiRules(this.app.content);
    if (!u.codex) return;
    this.discover();
    this.tab = tab && u.codexTabs.includes(tab) ? tab : u.codexTabs.includes(this.tab) ? this.tab : u.codexTabs[0];
    this.open = 'codex'; this.draw();
  }
  close() {
    // the codex opened from the menu goes back to the menu
    if (this.open === 'codex' && this.layer.dataset.from === 'menu') { this.layer.dataset.from = ''; this.open = 'menu'; this.draw(); return; }
    this.open = ''; this.layer.dataset.from = ''; this.draw();
  }

  private draw() {
    const L = this.layer;
    L.innerHTML = '';
    L.hidden = !this.open;
    if (!this.open) return;
    const scrim = document.createElement('div');
    scrim.className = 'sys-scrim';
    scrim.addEventListener('click', () => this.close());
    L.appendChild(scrim);
    L.appendChild(this.open === 'menu' ? this.menuPanel() : this.codexPanel());
  }

  private panel(cls: string, title: string): { box: HTMLElement; body: HTMLElement } {
    const box = document.createElement('div');
    box.className = `sys-panel ${cls}`;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    const head = document.createElement('div');
    head.className = 'sys-head';
    head.innerHTML = `<h2>${esc(title)}</h2>`;
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'sys-close'; x.textContent = '×';
    x.setAttribute('aria-label', this.t('menu.close', '閉じる'));
    x.addEventListener('click', () => { this.app.sound.se('click'); this.close(); });
    head.appendChild(x);
    const body = document.createElement('div');
    body.className = 'sys-body';
    box.append(head, body);
    return { box, body };
  }
  private btn(label: string, onClick: () => void, cls = '') {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `sys-btn ${cls}`.trim(); b.textContent = label;
    b.addEventListener('click', ev => { ev.stopPropagation(); this.app.sound.se('click'); onClick(); });
    return b;
  }

  /* ----- ☰ menu ----- */
  private menuPanel(): HTMLElement {
    const a = this.app, u = uiRules(a.content), s = settings();
    const { box, body } = this.panel('sys-menu', this.t('menu.title', 'メニュー'));
    const section = (label: string, ...kids: HTMLElement[]) => {
      const sec = document.createElement('section'); sec.className = 'sys-row';
      const h = document.createElement('h3'); h.textContent = label;
      sec.append(h, ...kids); body.appendChild(sec);
    };

    if (u.speeds.length > 1) {
      const seg = document.createElement('div'); seg.className = 'sys-seg';
      for (const sp of u.speeds) {
        const b = this.btn(`×${sp}`, () => { saveSettings({ speed: sp }); this.draw(); });
        b.classList.toggle('on', s.speed === sp);
        b.setAttribute('aria-pressed', String(s.speed === sp));
        seg.appendChild(b);
      }
      section(this.t('menu.speed', 'ゲームスピード'), seg);
    }

    if (u.volume) {
      const slider = (kind: 'bgm' | 'se', label: string) => {
        const wrap = document.createElement('label'); wrap.className = 'sys-slider';
        const name = document.createElement('span'); name.textContent = label;
        const r = document.createElement('input');
        r.type = 'range'; r.min = '0'; r.max = '100'; r.step = '5'; r.value = String(Math.round(s[kind] * 100));
        const num = document.createElement('b'); num.textContent = r.value;
        r.addEventListener('input', () => { num.textContent = r.value; saveSettings({ [kind]: Number(r.value) / 100 }); a.sound.applyVolume(); });
        if (kind === 'se') r.addEventListener('change', () => a.sound.se('click'));
        wrap.append(name, r, num);
        return wrap;
      };
      const mute = this.btn(a.sound.muted ? this.t('menu.unmute', '音を出す') : this.t('menu.mute', '音を消す'), () => { a.sound.toggle(); a.refresh(); this.draw(); }, 'sys-mute');
      mute.classList.toggle('on', a.sound.muted);
      section(this.t('menu.sound', '音'), slider('bgm', this.t('menu.bgm', '音楽')), slider('se', this.t('menu.se', '効果音')), mute);
    }

    const asc = a.run?.asc ?? 0;
    if (asc && a.screen?.id !== 'TITLE') {
      const ul = document.createElement('ul'); ul.className = 'sys-asc';
      ascensionLevels(a.content).slice(0, asc).forEach((L, i) => {
        const li = document.createElement('li');
        li.innerHTML = `<b>${i + 1}</b><span>${esc(L.name)}${L.desc ? `<small>${esc(L.desc)}</small>` : ''}</span>`;
        ul.appendChild(li);
      });
      section(this.t('menu.ascension', 'アセンション {n}', { n: asc }), ul);
    }

    const links = document.createElement('div'); links.className = 'sys-links';
    if (u.codexFromMenu) links.appendChild(this.btn(this.t('codex.title', '図鑑'), () => { this.layer.dataset.from = 'menu'; this.openCodex(); }));
    const inRun = !!a.run && a.screen?.id !== 'TITLE' && a.screen?.id !== 'RESULT';
    if (u.quit && inRun) {
      const q = this.btn(this.t('menu.quit', 'タイトルへ戻る（保存）'), () => {
        if (a.ui.busy) return;
        a.save();
        a.combat = null; a.view = null; a.run = null;
        this.open = ''; this.draw();
        a.go('TITLE');
      }, 'sys-quit');
      q.disabled = a.ui.busy;
      links.appendChild(q);
    }
    if (links.childElementCount) body.appendChild(links);
    if (!body.childElementCount) body.innerHTML = `<p class="sys-empty">${esc(this.t('menu.empty', '設定できる項目はありません'))}</p>`;
    return box;
  }

  /* ----- codex ----- */
  private codexPanel(): HTMLElement {
    const a = this.app, c = a.content, u = uiRules(c);
    const { box, body } = this.panel('codex', this.t('codex.title', '図鑑'));
    if (u.codexTabs.length > 1) {
      const tabs = document.createElement('div'); tabs.className = 'sys-seg codex-tabs';
      for (const t of u.codexTabs) {
        const b = this.btn(this.t(`codex.tab.${t}`, { cards: 'カード', relics: 'レリック', potions: 'ポーション', enemies: '敵' }[t]), () => { this.tab = t; this.draw(); });
        b.classList.toggle('on', t === this.tab);
        tabs.appendChild(b);
      }
      box.insertBefore(tabs, body);
    }
    if (this.tab === 'cards') this.cardsTab(box, body);
    else if (this.tab === 'relics') this.iconTab(body, 'relics');
    else if (this.tab === 'potions') this.iconTab(body, 'potions');
    else this.enemiesTab(body);
    return box;
  }

  private count(body: HTMLElement, tab: CodexTab, ids: string[]) {
    if (!uiRules(this.app.content).discovery) return;
    const n = ids.filter(id => this.seen[tab][id]).length;
    const p = document.createElement('p'); p.className = 'codex-count';
    p.textContent = this.t('codex.found', '発見 {n} / {max}', { n, max: ids.length });
    body.appendChild(p);
  }
  private unknownLabel() { return this.t('codex.unknown', '？？？'); }

  private poolName(id: string) {
    const c = this.app.content;
    if (c.text.ui[`codex.pool.${id}`]) return c.text.ui[`codex.pool.${id}`];
    const ch = [...c.characters.values()].find(x => x.cardPools[0] === id);
    if (ch) return ch.name;
    if (id === 'colorless') return this.t('codex.pool.colorless', '共通');
    return id || this.t('codex.pool.none', 'その他');
  }

  private cardsTab(box: HTMLElement, body: HTMLElement) {
    const c = this.app.content;
    const all = [...c.cards.values()].filter(codexFilter(c).card);
    const poolMap = new Map(all.map(d => [d.id, codexPools(all, d)]));
    const poolsOf = (d: CardDef) => poolMap.get(d.id) ?? [''];
    // pool chips: the playable characters' pools first, then the rest
    const order: string[] = [];
    for (const ch of c.characters.values()) for (const p of ch.cardPools) if (!order.includes(p)) order.push(p);
    for (const d of all) for (const p of poolsOf(d)) if (!order.includes(p)) order.push(p);
    const pools = order.filter(p => all.some(d => poolsOf(d).includes(p)));
    if (this.pool && !pools.includes(this.pool)) this.pool = '';

    const bar = document.createElement('div'); bar.className = 'codex-filter';
    if (pools.length > 1) {
      const chips = document.createElement('div'); chips.className = 'codex-chips';
      for (const p of ['*', ...pools]) {
        const b = this.btn(p === '*' ? this.t('codex.all', 'すべて') : this.poolName(p), () => { this.pool = p === '*' ? '' : p; this.draw(); }, 'chip');
        b.classList.toggle('on', p === '*' ? !this.pool : this.pool === p);
        chips.appendChild(b);
      }
      bar.appendChild(chips);
    }
    if (all.some(d => d.upgrade)) {
      const up = this.btn(this.t('codex.upgraded', '強化後'), () => { this.upgraded = !this.upgraded; this.draw(); }, 'chip codex-up');
      up.classList.toggle('on', this.upgraded);
      up.setAttribute('aria-pressed', String(this.upgraded));
      bar.appendChild(up);
    }
    if (bar.childElementCount) box.insertBefore(bar, body);

    const list = all.filter(d => !this.pool || poolsOf(d).includes(this.pool))
      .sort((x, y) => poolIdx(x) - poolIdx(y) || TYPE_ORDER.indexOf(x.type) - TYPE_ORDER.indexOf(y.type) || RARITY_ORDER.indexOf(x.rarity) - RARITY_ORDER.indexOf(y.rarity) || x.name.localeCompare(y.name, 'ja'));
    function poolIdx(d: CardDef) { const i = order.indexOf(poolsOf(d)[0]); return i < 0 ? 999 : i; }
    this.count(body, 'cards', list.map(d => d.id));
    const grid = document.createElement('div'); grid.className = 'codex-grid card-grid';
    for (const d of list) {
      if (!this.known('cards', d.id)) {
        const q = document.createElement('div'); q.className = 'card codex-unknown'; q.innerHTML = `<span>${esc(this.unknownLabel())}</span>`;
        grid.appendChild(q); continue;
      }
      const el = renderCard(c, { uid: -1, id: d.id, up: this.upgraded && !!d.upgrade });
      el.addEventListener('click', () => this.cardDetail(d));
      grid.appendChild(el);
    }
    if (!list.length) grid.innerHTML = `<p class="empty">${esc(this.app.t('list.empty'))}</p>`;
    body.appendChild(grid);
  }

  /** large card with its upgrade and keyword glossary */
  private cardDetail(d: CardDef) {
    const c = this.app.content;
    const { box, body } = this.panel('codex-detail', d.name);
    const pair = document.createElement('div'); pair.className = 'codex-cardpair';
    const one = (up: boolean) => {
      const w = document.createElement('figure');
      w.appendChild(renderCard(c, { uid: -1, id: d.id, up }));
      const cap = document.createElement('figcaption');
      cap.textContent = up ? this.t('codex.upgraded', '強化後') : this.t('codex.base', '強化前');
      w.append(cap, cardFullText(c, { uid: -1, id: d.id, up }));
      return w;
    };
    pair.appendChild(one(false));
    if (d.upgrade) pair.appendChild(one(true));
    // the card's picture, large; tap for the whole picture
    const art = document.createElement('button');
    art.type = 'button'; art.className = 'codex-art';
    art.setAttribute('aria-label', this.t('codex.artZoom', '絵を大きく見る'));
    art.appendChild(img(c, d.art, d.name));
    art.addEventListener('click', () => { this.app.sound.se('click'); this.artView(d); });
    const meta = document.createElement('p'); meta.className = 'codex-meta';
    meta.textContent = [c.text.cardTypes[d.type] ?? d.type, c.text.rarities[d.rarity] ?? d.rarity, ...(d.pools ?? []).map(p => this.poolName(p))].join(' · ');
    const ul = document.createElement('ul'); ul.className = 'info-list';
    ul.innerHTML = glossary(c, d).map(x => `<li><div><b>${esc(x.name)}</b><p>${esc(x.desc)}</p></div></li>`).join('');
    body.append(pair, art, meta, ul);
    this.sub(box);
  }

  /** the card's picture alone, as large as the screen allows */
  private artView(d: CardDef) {
    const { box, body } = this.panel('codex-artview', d.name);
    body.appendChild(img(this.app.content, d.art, d.name));
    this.sub(box);
  }

  private iconTab(body: HTMLElement, tab: 'relics' | 'potions') {
    const c = this.app.content;
    const order = tab === 'relics' ? RELIC_ORDER : RARITY_ORDER;
    const f = codexFilter(c);
    const defs = (tab === 'relics' ? [...c.relics.values()].filter(f.relic) : [...c.potions.values()].filter(f.potion))
      .sort((x, y) => order.indexOf(x.rarity) - order.indexOf(y.rarity) || x.name.localeCompare(y.name, 'ja'));
    this.count(body, tab, defs.map(d => d.id));
    const ul = document.createElement('ul'); ul.className = 'codex-list';
    for (const d of defs) {
      const li = document.createElement('li');
      li.className = `codex-item rar-${d.rarity}`;
      if (!this.known(tab, d.id)) {
        li.classList.add('codex-unknown');
        li.innerHTML = `<span class="codex-icon"></span><div><b>${esc(this.unknownLabel())}</b></div>`;
      } else {
        const desc = tab === 'relics' ? (d as { desc: string }).desc : potionText(c, d as never);
        const rar = this.t(`codex.rarity.${d.rarity}`, c.text.rarities[d.rarity] ?? { starter: '初期', boss: 'ボス', shop: 'ショップ' }[d.rarity as string] ?? d.rarity);
        li.innerHTML = `<img class="codex-icon" src="${assetUrl(c, d.icon, d.name)}" alt=""><div><b>${esc(d.name)}</b><small>${esc(rar)}</small><p>${esc(desc)}</p></div>`;
      }
      ul.appendChild(li);
    }
    if (!defs.length) ul.innerHTML = `<p class="empty">${esc(this.app.t('list.empty'))}</p>`;
    body.appendChild(ul);
  }

  private enemiesTab(body: HTMLElement) {
    const c = this.app.content;
    // order: by the first encounter pool they appear in (normal → elite → boss), then name
    const rank = new Map<string, number>();
    for (const e of c.encounters.values()) {
      const r = e.pool === 'boss' ? 2 : e.pool === 'elite' ? 1 : 0;
      for (const id of e.enemies) {
        // followers (a starting status flagged "minion") do not count as elites / bosses, whether placed or summoned
        if (r > 0 && Object.keys(c.enemies.get(id)?.statuses ?? {}).some(s => c.statuses.get(s)?.flags?.includes('minion'))) continue;
        rank.set(id, Math.min(rank.get(id) ?? 9, r));
      }
    }
    const defs = [...c.enemies.values()].filter(d => d.codex !== false)
      .sort((x, y) => (rank.get(x.id) ?? 9) - (rank.get(y.id) ?? 9) || x.hp[0] - y.hp[0] || x.name.localeCompare(y.name, 'ja'));
    this.count(body, 'enemies', defs.map(d => d.id));
    const grid = document.createElement('div'); grid.className = 'codex-enemies';
    for (const d of defs) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'codex-enemy';
      const r = rank.get(d.id);
      if (r === 1) b.classList.add('elite'); if (r === 2) b.classList.add('boss');
      if (!this.known('enemies', d.id)) {
        b.classList.add('codex-unknown'); b.disabled = true;
        b.innerHTML = `<span class="codex-enemy-art"></span><b>${esc(this.unknownLabel())}</b>`;
      } else {
        const art = typeof d.art === 'string' ? d.art : d.art.idle;
        const pic = document.createElement('span'); pic.className = 'codex-enemy-art'; pic.appendChild(img(c, art, d.name));
        const name = document.createElement('b'); name.textContent = d.name;
        b.append(pic, name);
        b.addEventListener('click', () => { this.app.sound.se('click'); this.enemyDetail(d.id); });
      }
      grid.appendChild(b);
    }
    body.appendChild(grid);
  }

  private enemyDetail(id: string) {
    const c = this.app.content, d = c.enemies.get(id)!;
    const { box, body } = this.panel('codex-detail', d.name);
    const art = typeof d.art === 'string' ? d.art : d.art.idle;
    const pic = document.createElement('div'); pic.className = 'codex-enemy-big'; pic.appendChild(img(c, art, d.name));
    const hp = document.createElement('p'); hp.className = 'info-hp';
    hp.textContent = this.t('codex.hp', 'HP {min}〜{max}', { min: d.hp[0], max: d.hp[1] }).replace(/(\d+)〜\1$/, '$1');
    const ul = document.createElement('ul'); ul.className = 'info-list';
    ul.innerHTML = moveRows(c, d);
    const sts = Object.entries(d.statuses ?? {}).filter(([s]) => !c.statuses.get(s)?.flags?.includes('hidden'));
    body.append(pic, hp);
    if (sts.length) {
      const h = document.createElement('h4'); h.textContent = this.t('codex.traits', '能力');
      const l = document.createElement('ul'); l.className = 'info-list';
      l.innerHTML = sts.map(([s, v]) => { const st = c.statuses.get(s); return `<li><img src="${assetUrl(c, st?.icon, st?.name)}" alt=""><div><b>${esc(st?.name ?? s)} ${v}</b><p>${esc(statusText(c, s, v))}</p></div></li>`; }).join('');
      body.append(h, l);
    }
    const h = document.createElement('h4'); h.textContent = this.t('codex.moves', '行動');
    body.append(h, ul);
    this.sub(box);
  }

  /** a detail sheet over the codex; tapping outside or × closes only the sheet */
  private sub(box: HTMLElement) {
    const scrim = document.createElement('div');
    scrim.className = 'sys-scrim sys-scrim-sub';
    const shut = () => { scrim.remove(); box.remove(); };
    scrim.addEventListener('click', shut);
    const x = box.querySelector('.sys-close')!, x2 = x.cloneNode(true);
    x2.addEventListener('click', () => { this.app.sound.se('click'); shut(); });
    x.replaceWith(x2);
    this.layer.append(scrim, box);
  }
}
