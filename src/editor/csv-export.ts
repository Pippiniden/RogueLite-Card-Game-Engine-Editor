import { KINDS } from './schemas.ts';
import type { F } from './fields.ts';
import { ed } from './state.ts';
import { h, button, checkbox, select, clear, modal, toast } from './ui.ts';
import { LIST_KINDS, type ListKind } from './project.ts';
import { describeCard, orbDesc } from '../engine/describe.ts';
import { potionText } from '../engine/run-effects.ts';
import { cardView } from '../engine/content.ts';
import type { CardDef, PotionDef } from '../engine/types.ts';
import type { Opt } from './labels.ts';

/* ===== CSV export of a content kind: pick the columns and which items, then download or copy.
   Built from the editor's field definitions (schemas.ts), so it works for any pack. ===== */

type Obj = Record<string, unknown>;
interface Col { id: string; label: string; basic?: boolean; get: (it: Obj, ctx: Ctx) => string }
interface Ctx { labels: boolean; pack: string }

/* ----- who can get an item (cards / relics / potions by pools, events / origins by chars) ----- */
export const chars = () => ed.project.merged('characters').map(({ item }) => (ed.content?.characters.get(item.id) as Obj | undefined) ?? item);
const charName = (id: string) => String(chars().find(c => c.id === id)?.name ?? id);
const OWNED_BY_POOLS: ListKind[] = ['cards', 'relics', 'potions'];
const OWNED_BY_CHARS: ListKind[] = ['events', 'origins'];
export const hasOwners = (kind: ListKind) => OWNED_BY_POOLS.includes(kind) || OWNED_BY_CHARS.includes(kind);
/** character ids that can get the item; null = every character */
export function owners(kind: ListKind, it: Obj): string[] | null {
  const all = chars();
  if (OWNED_BY_CHARS.includes(kind)) { const c = it.chars as string[] | undefined; return c?.length ? c : null; }
  if (!OWNED_BY_POOLS.includes(kind)) return [];
  const pools = (it.pools as string[] | undefined) ?? [];
  // relics and potions with no pools appear for everyone; cards with no pools are not rewards
  if (!pools.length && kind !== 'cards') return null;
  const listKey = kind === 'cards' ? 'deck' : kind;
  return all.filter(c => ((c.cardPools as string[] | undefined) ?? []).some(p => pools.includes(p)) || ((c[listKey] as string[] | undefined) ?? []).includes(it.id as string)).map(c => c.id as string);
}

/* ----- value formatting ----- */
const opts = (o: Opt[] | (() => Opt[])) => typeof o === 'function' ? o() : o;
const labelOf = (o: Opt[], v: unknown) => o.find(([k]) => k === v)?.[1].replace(/（.*/, '') ?? String(v);
const json = (v: unknown) => v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const nameOf = (kind: ListKind, id: string) => String((ed.project.find(kind, id)?.item.name as string | undefined) ?? id);
function fmt(f: F, v: unknown, ctx: Ctx): string {
  if (v === undefined || v === null || v === '') return '';
  switch (f.k) {
    case 'enum': return ctx.labels ? labelOf(opts(f.options), v) : String(v);
    case 'flags': return (v as string[]).map(x => ctx.labels ? labelOf(f.options, x) : x).join(' / ');
    case 'tags': return (v as string[]).join(' / ');
    case 'refList': return (v as string[]).map(x => ctx.labels ? nameOf(f.to, x) : x).join(' / ');
    case 'ref': return ctx.labels ? nameOf(f.to, String(v)) : String(v);
    case 'bool': return v ? (ctx.labels ? 'はい' : 'true') : '';
    case 'range': return Array.isArray(v) ? v.join(ctx.labels ? '〜' : '-') : String(v);
    case 'text': case 'cond': case 'asset': case 'int': case 'float': case 'num': return String(v);
    default: return json(v);
  }
}
const costText = (v: unknown, ctx: Ctx) => v === null ? (ctx.labels ? '使用不可' : '') : v === undefined ? '' : String(v);

/* ----- columns of a kind ----- */
function columns(kind: ListKind): Col[] {
  const cols: Col[] = [
    { id: 'id', label: 'ID', basic: true, get: it => String(it.id) },
    { id: 'name', label: '名前', basic: true, get: it => String(it.name ?? '') },
    { id: '$pack', label: 'パック', get: (_, ctx) => ctx.pack },
  ];
  if (hasOwners(kind)) {
    cols.push(
      { id: '$owners', label: '出る主人公', basic: true, get: it => { const o = owners(kind, it); return o === null ? '全員' : o.map(charName).join(' / '); } },
      { id: '$only', label: '専用の主人公', basic: true, get: it => { const o = owners(kind, it); return o?.length === 1 ? charName(o[0]) : ''; } },
    );
  }
  const walk = (fields: F[], path: string[], prefix: string) => {
    for (const f of fields) {
      if (f.k === 'group') { walk(f.fields, f.key ? [...path, f.key] : path, f.key ? `${prefix}${f.label}・` : prefix); continue; }
      if (f.k === 'custom') continue;
      if (path.length === 0 && f.key === 'name') continue;
      const p = [...path, f.key];
      cols.push({ id: p.join('.'), label: prefix + f.label, basic: path.length === 0 && ['enum', 'flags', 'int', 'range', 'refList', 'tags'].includes(f.k) && f.key !== 'pools' && f.key !== 'cardPools',
        get: (it, ctx) => fmt(f, p.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Obj)[k] : undefined), it), ctx) });
    }
  };
  walk(KINDS[kind].fields, [], '');
  // fields drawn by custom editors
  const extra: Col[] = [];
  if (kind === 'cards') {
    extra.push(
      { id: 'cost', label: 'コスト', basic: true, get: (it, ctx) => costText(it.cost, ctx) },
      { id: 'upgrade.cost', label: '強化後（＋）・コスト', get: (it, ctx) => (it.upgrade && 'cost' in (it.upgrade as Obj)) ? costText((it.upgrade as Obj).cost, ctx) : '' },
      { id: '$text', label: '説明文', basic: true, get: it => cardText(it, false) },
      { id: '$textUp', label: '強化後の説明文', get: it => it.upgrade ? cardText(it, true) : '' },
    );
  }
  if (kind === 'potions') extra.push({ id: '$text', label: '説明文（自動生成を含む）', basic: true, get: it => safe(() => ed.content ? potionText(ed.content, it as unknown as PotionDef) : String(it.desc ?? '')) });
  if (kind === 'orbs') extra.push({ id: '$text', label: '説明文（値を入れたもの）', basic: true, get: it => safe(() => ed.content ? orbDesc(ed.content, it.id as string) : String(it.desc ?? '')) });
  if (kind === 'enemies') extra.push({ id: '$moves', label: '行動', basic: true, get: it => Object.entries((it.moves as Record<string, Obj> | undefined) ?? {}).map(([k, m]) => String(m.name ?? k)).join(' / ') },
    { id: 'moves', label: '行動（データ）', get: it => json(it.moves) }, { id: 'ai', label: '行動の決め方（データ）', get: it => json(it.ai) });
  if (kind === 'events') extra.push({ id: '$pages', label: 'ページ数', get: it => String(Object.keys((it.pages as object | undefined) ?? {}).length) });
  if (kind === 'encounters' || kind === 'events') extra.push({ id: 'acts', label: '出る幕', basic: true, get: (it, ctx) => ((it.acts as number[] | undefined) ?? []).map(a => ctx.labels ? `第${a}幕` : String(a)).join(' / ') || (ctx.labels ? 'すべて' : '') });
  if (['cards', 'relics', 'enemies', 'potions'].includes(kind)) extra.push({ id: 'codex', label: '図鑑に載せない', get: (it, ctx) => it.codex === false ? (ctx.labels ? 'はい' : 'true') : '' });
  // a card's cost sits next to its rarity, like in the form
  const cost = extra.findIndex(c => c.id === 'cost');
  if (cost >= 0) cols.splice(cols.findIndex(c => c.id === 'rarity') + 1, 0, ...extra.splice(cost, 1));
  return [...cols, ...extra];
}
const safe = (f: () => string) => { try { return f(); } catch { return ''; } };
function cardText(it: Obj, up: boolean): string {
  const c = ed.content; if (!c) return String(it.text ?? '');
  return safe(() => { const d = c.cards.get(it.id as string) ? cardView(c, { id: it.id as string, up }) : it as unknown as CardDef; return describeCard(c, d).map(l => l.map(p => p.t).join('')).join('\n'); });
}

/* ----- rows ----- */
interface Pick { cols: Set<string>; packs: Set<string>; owner: string; onlyMine: boolean; filters: Record<string, Set<string>>; labels: boolean; bom: boolean }
function rows(kind: ListKind, pick: Pick): { item: Obj; pack: string }[] {
  return ed.project.merged(kind)
    .map(({ item, pack }) => ({ item: ((ed.content?.[kind] as Map<string, unknown> | undefined)?.get(item.id) as Obj | undefined) ?? item, pack }))
    .filter(({ item, pack }) => {
      if (!pick.packs.has(pack)) return false;
      for (const f of KINDS[kind].filters ?? []) { const set = pick.filters[f.key]; if (set && set.size < f.options.length && !set.has(String(item[f.key] ?? ''))) return false; }
      if (pick.owner && hasOwners(kind)) {
        const o = owners(kind, item);
        if (pick.owner === '$common') return o === null || o.length > 1;
        if (pick.owner === '$none') return o !== null && o.length === 0;
        if (o !== null && !o.includes(pick.owner)) return false;
        if (pick.onlyMine && (o === null || o.length !== 1)) return false;
      }
      return true;
    });
}
const cell = (s: string, sep: string) => sep === ',' ? (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s) : s.replace(/[\t\r\n]+/g, ' ');
export function toTable(kind: ListKind, pick: Pick, sep = ','): string {
  const cols = columns(kind).filter(c => pick.cols.has(c.id));
  const lines = [cols.map(c => cell(c.label, sep)).join(sep)];
  for (const { item, pack } of rows(kind, pick)) lines.push(cols.map(c => cell(c.get(item, { labels: pick.labels, pack }), sep)).join(sep));
  return lines.join('\r\n') + '\r\n';
}

/* ----- the dialog ----- */
const STORE = 'editor.csv.';
function loadPick(kind: ListKind): Pick {
  const cols = columns(kind);
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE + kind) ?? 'null') as { cols?: string[]; labels?: boolean; bom?: boolean } | null; } catch { return null; } })();
  const known = new Set(cols.map(c => c.id));
  const chosen = saved?.cols?.filter(c => known.has(c));
  return {
    cols: new Set(chosen?.length ? chosen : cols.filter(c => c.basic).map(c => c.id)),
    packs: new Set(ed.project.index.packs), owner: '', onlyMine: false,
    filters: Object.fromEntries((KINDS[kind].filters ?? []).map(f => [f.key, new Set(f.options.map(([k]) => k))])),
    labels: saved?.labels ?? true, bom: saved?.bom ?? true,
  };
}
const savePick = (kind: ListKind, p: Pick) => { try { localStorage.setItem(STORE + kind, JSON.stringify({ cols: [...p.cols], labels: p.labels, bom: p.bom })); } catch { /* private mode */ } };

export async function csvDialog(start: ListKind): Promise<void> {
  let kind = start;
  let pick = loadPick(kind);
  const body = h('div', { class: 'csv-dlg' });
  const count = h('p', { class: 'help csv-count' });
  const updateCount = () => { count.textContent = `${rows(kind, pick).length} 件 × ${pick.cols.size} 列`; };
  const checks = (title: string, items: [string, string][], set: Set<string>, extra?: Node | null) => {
    const box = h('div', { class: 'csv-checks' });
    const draw = () => clear(box, items.map(([k, l]) => checkbox(set.has(k), l, v => { if (v) set.add(k); else set.delete(k); updateCount(); })));
    draw();
    return h('fieldset', { class: 'csv-set' }, h('legend', null, title),
      h('div', { class: 'btnrow' }, button('すべて', () => { items.forEach(([k]) => set.add(k)); draw(); updateCount(); }, 'ghost sm'), button('なし', () => { set.clear(); draw(); updateCount(); }, 'ghost sm'), extra ?? null),
      box);
  };
  const draw = () => {
    const def = KINDS[kind];
    const cols = columns(kind);
    const charOpts: [string, string][] = [['', 'すべて'], ...chars().map(c => [c.id as string, `${c.name ?? c.id}${c.locked ? '（非公開）' : ''}`] as [string, string]), ['$common', '共通（2人以上・全員）'], ['$none', 'だれにも出ない']];
    const basicBtn = button('基本だけ', () => { pick.cols = new Set(cols.filter(c => c.basic).map(c => c.id)); draw(); }, 'ghost sm');
    clear(body,
      h('div', { class: 'inline csv-top' },
        h('label', { class: 'ep' }, h('span', { class: 'ep-l' }, '種類'), select(kind, LIST_KINDS.map(k => [k, KINDS[k].label.replace(/（.*/, '')] as [string, string]), v => { kind = v as ListKind; pick = loadPick(kind); draw(); })),
        hasOwners(kind) ? h('label', { class: 'ep' }, h('span', { class: 'ep-l' }, '主人公'), select(pick.owner, charOpts, v => { pick.owner = v; draw(); })) : null,
        hasOwners(kind) && pick.owner && !pick.owner.startsWith('$') ? checkbox(pick.onlyMine, 'その主人公専用だけ', v => { pick.onlyMine = v; updateCount(); }) : null),
      (def.filters ?? []).map(f => checks(f.label.replace(/^すべての|^強化も弱体も$/, '') || '分類', f.options, pick.filters[f.key])),
      ed.project.index.packs.length > 1 ? checks('パック（その定義が最後に置かれたパック）', ed.project.index.packs.map(id => [id, id]), pick.packs) : null,
      checks('含める列', cols.map(c => [c.id, c.label]), pick.cols, basicBtn),
      h('div', { class: 'inline' },
        checkbox(pick.labels, '値を表示名にする（アタック・レア など）', v => { pick.labels = v; }),
        checkbox(pick.bom, 'Excel で文字化けしないようにする（BOM付き）', v => { pick.bom = v; })),
      count);
    updateCount();
  };
  draw();
  const r = await modal('CSV に書き出す', body, [['閉じる', null], ['表としてコピー', 'copy'], ['CSV を保存', 'csv', 'primary']]);
  if (!r) return;
  savePick(kind, pick);
  if (r === 'copy') {
    try { await navigator.clipboard.writeText(toTable(kind, pick, '\t')); toast('コピーしました。表計算ソフトに貼り付けられます', 'ok'); }
    catch { toast('コピーできませんでした', 'err'); }
    return;
  }
  const text = toTable(kind, pick);
  const blob = new Blob([pick.bom ? '﻿' + text : text], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${ed.project.active || 'packs'}-${kind}.csv` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`${kind}.csv を書き出しました`, 'ok');
}
