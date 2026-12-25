import '../game/cards.css';
import './cards-page.css';
import { loadContent, cardView, type Content } from '../engine/content.ts';
import { loadPlugins } from '../engine/plugins.ts';
import { describeCard } from '../engine/describe.ts';
import type { CardDef, CharacterDef } from '../engine/types.ts';
import { renderCard, partsHtml } from '../game/cards.ts';
import { installSkins } from '../game/skins.ts';

/* 開発者用のカード一覧（cards.html）。開発サーバーでだけ開き、公開するビルドには入れない。
   ゲームと同じ読み込み・同じ renderCard を使うので、パックを直して再読み込みすればそのまま反映される。 */

type Face = 'base' | 'up' | 'both';
const RARITIES = ['starter', 'common', 'uncommon', 'rare', 'special'];
const OTHER = '_other';

interface Group { id: string; name: string; color?: string; cards: CardDef[]; deck: Map<string, number> }

const $ = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids);
  return el;
};

function applyTheme(c: Content) {
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(c.theme.colors)) root.setProperty(`--c-${k}`, v);
  for (const [k, v] of Object.entries(c.theme.cardTypeColors)) root.setProperty(`--type-${k}`, v);
  for (const [k, v] of Object.entries(c.theme.rarityColors)) root.setProperty(`--rar-${k}`, v);
  root.setProperty('--f-display', c.theme.fonts.display);
  root.setProperty('--f-body', c.theme.fonts.body);
  if (c.theme.fonts.googleFonts) document.head.append($('link', { rel: 'stylesheet', href: c.theme.fonts.googleFonts }));
  installSkins(c);
  for (const st of c.styles) document.head.append($('style', { textContent: st.text }));
}

/** キャラごとのカードと、どのキャラの報酬にも出ないもの（状態異常・呪い・共通など） */
function groups(c: Content): Group[] {
  const chars = [...c.characters.values()].filter((ch: CharacterDef) => !ch.locked);
  const all = [...c.cards.values()];
  const used = new Set<string>();
  const out: Group[] = chars.map(ch => {
    const pools = ch.cardPools.filter(p => p !== 'colorless');
    const deck = new Map<string, number>();
    for (const id of ch.deck) deck.set(id.replace(/\+$/, ''), (deck.get(id.replace(/\+$/, '')) ?? 0) + 1);
    const cards = all.filter(d => deck.has(d.id) || d.pools?.some(p => pools.includes(p)));
    cards.forEach(d => used.add(d.id));
    return { id: ch.id, name: ch.name, color: ch.color, cards, deck };
  });
  // 使わないキャラ専用のカード（基本パックの見本）は出さない
  const rest = all.filter(d => !used.has(d.id) && (!d.pools?.length || d.pools.includes('colorless')));
  out.push({ id: OTHER, name: 'その他（状態異常・呪い・生成される札・共通）', cards: rest, deck: new Map() });
  return out;
}

const plain = (c: Content, d: CardDef) => describeCard(c, d).map(l => l.map(p => p.t).join('')).join('\n');

function select(label: string, options: [string, string][], on: () => void) {
  const el = $('select', { onchange: on }, ...options.map(([value, text]) => $('option', { value }, text)));
  return { el, label: $('label', {}, label, el) };
}

async function boot() {
  const list = document.getElementById('list')!;
  const bar = document.getElementById('bar')!;
  const read = async (p: string) => { const r = await fetch(p, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${p} を読み込めません（${r.status}）`); return r.text(); };
  const only = new URLSearchParams(location.search).get('packs')?.split(',').filter(x => /^[\w-]+$/.test(x));
  const c = await loadContent('packs', read, only);
  await loadPlugins(c, path => import(/* @vite-ignore */ new URL(path, location.href).href), { registerFx: () => {}, registerWidget: () => {}, registerAction: () => {} });
  applyTheme(c);
  const gs = groups(c);
  const typeName = (t: string) => c.text.cardTypes[t] ?? t;
  const rarName = (r: string) => c.text.rarities[r] ?? r;

  const who = select('キャラ', [['', '全員'], ...gs.map(g => [g.id, g.id === OTHER ? 'その他' : g.name] as [string, string])], draw);
  const type = select('種類', [['', 'すべて'], ...[...new Set([...c.cards.values()].map(d => d.type))].map(t => [t, typeName(t)] as [string, string])], draw);
  const rar = select('レア度', [['', 'すべて'], ...RARITIES.map(r => [r, rarName(r)] as [string, string])], draw);
  const face = select('表示', [['base', '通常'], ['up', '強化後'], ['both', '通常と強化後']], draw);
  const full = $('input', { type: 'checkbox', onchange: draw });
  const search = $('input', { type: 'search', placeholder: '名前・本文・ID で検索', oninput: draw });
  const size = $('input', { type: 'range', min: '120', max: '300', value: '180', oninput: () => list.style.setProperty('--w', size.value + 'px') });
  const total = $('span', { className: 'total' });
  bar.append(who.label, type.label, rar.label, face.label, search,
    $('label', {}, full, '本文の全文も出す'), $('label', {}, '大きさ', size),
    $('button', { onclick: () => print() }, '印刷・PDF保存'), total);

  function item(d: CardDef, inDeck: number) {
    const mode = face.el.value as Face;
    const ups = mode === 'base' ? [false] : mode === 'up' ? [!!d.upgrade] : d.upgrade ? [false, true] : [false];
    const faces = $('div', { className: 'faces' }, ...ups.map(up => renderCard(c, { uid: 0, id: d.id, up })));
    const fig = $('figure', { className: 'item' }, faces,
      $('figcaption', {}, ...(inDeck ? [$('b', {}, `初期×${inDeck}`)] : []), d.id));
    if (full.checked) for (const up of ups) fig.append($('div', { className: 'full', innerHTML: partsHtml(describeCard(c, cardView(c, { id: d.id, up }))) }));
    return fig;
  }

  function draw() {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    list.replaceChildren();
    for (const g of gs) {
      if (who.el.value && who.el.value !== g.id) continue;
      const cards = g.cards.filter(d =>
        (!type.el.value || d.type === type.el.value) && (!rar.el.value || d.rarity === rar.el.value)
        && (!q || [d.id, d.name, plain(c, d), d.upgrade ? plain(c, cardView(c, { id: d.id, up: true })) : ''].some(s => s.toLowerCase().includes(q))));
      if (!cards.length) continue;
      shown += cards.length;
      const h2 = $('h2', {}, `${g.name}（${cards.length}種）`);
      if (g.color) h2.style.setProperty('--who', g.color);
      const counts = [...new Set(cards.map(d => d.type))].map(t => `${typeName(t)} ${cards.filter(d => d.type === t).length}`);
      list.append(h2, $('p', { className: 'sum' }, counts.join(' ／ ')));
      for (const r of RARITIES) {
        const of = cards.filter(d => d.rarity === r)
          .sort((a, b) => Number(a.cost ?? 99) - Number(b.cost ?? 99) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name, 'ja'));
        if (!of.length) continue;
        list.append($('h3', {}, `${rarName(r)}（${of.length}）`), $('div', { className: 'row' }, ...of.map(d => item(d, g.deck.get(d.id) ?? 0))));
      }
    }
    if (!shown) list.textContent = '当てはまるカードがありません';
    total.textContent = `${shown} 種`;
  }
  draw();
}

boot().catch(e => { document.getElementById('list')!.textContent = `読み込めませんでした: ${(e as Error).message}`; console.error(e); });
