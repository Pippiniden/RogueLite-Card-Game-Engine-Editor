import { KINDS } from './schemas.ts';
import { renderFields } from './fields.ts';
import { preview } from './preview.ts';
import { ed, touched, onContent } from './state.ts';
import { h, input, select, button, clear, prompt, modal, toast, debounce } from './ui.ts';
import type { ListKind } from './project.ts';
import { csvDialog, owners, hasOwners, chars } from './csv-export.ts';

/* A content kind as list + form + live preview. */

/** which pack's items the list shows ('' = all). Shared by every kind so it stays while switching sections */
let packFilter = '';
/** which hero the list shows: a character id (their own items only), '$common' or '$none'. Shared like packFilter */
let owner = '';

/** uses the merged content (so "$patch" entries count with the fields they inherit) */
function ownerMatch(kind: ListKind, id: string, who: string): boolean {
  const it = (ed.content?.[kind] as Map<string, Record<string, unknown>> | undefined)?.get(id) ?? ed.project.find(kind, id)?.item;
  if (!it) return false;
  const o = owners(kind, it);
  if (who === '$common') return o === null || o.length > 1;
  if (who === '$none') return o !== null && o.length === 0;
  return o !== null && o.length === 1 && o[0] === who;
}

export function collectionSection(kind: ListKind): HTMLElement {
  const def = KINDS[kind];
  const root = h('div', { class: 'coll' });
  const listPane = h('div', { class: 'list-pane' });
  const formPane = h('div', { class: 'form-pane' });
  const pvPane = h('div', { class: 'pv-pane' });
  root.append(listPane, formPane, pvPane);

  let q = '';
  const filters: Record<string, string> = {};
  const ul = h('ul', { class: 'items', role: 'listbox', 'aria-label': def.label });

  const drawList = () => {
    const all = ed.project.merged(kind);
    const pf = ed.project.packs.has(packFilter) ? packFilter : '';
    const shown = all.filter(({ item, pack }) =>
      (!pf || pack === pf) &&
      (!q || `${item.id} ${item.name ?? ''}`.toLowerCase().includes(q.toLowerCase())) &&
      Object.entries(filters).every(([k, v]) => !v || item[k] === v) &&
      (!owner || ownerMatch(kind, item.id, owner)));
    const issues = new Map<string, string>();
    for (const i of ed.issues) if (i.kind === kind) issues.set(i.id, issues.get(i.id) === 'error' ? 'error' : i.sev);
    clear(ul, shown.map(({ item, pack }) => {
      const sev = issues.get(item.id);
      return h('li', { role: 'option', 'aria-selected': String(item.id === ed.selected), class: item.id === ed.selected ? 'on' : '', on: { click: () => { ed.selected = item.id; drawList(); drawForm(); drawPreview(); } } },
        thumbFor(kind, item),
        h('span', { class: 'it-main' }, h('b', null, String(item.name ?? item.id)), h('small', null, def.sub(item))),
        h('span', { class: 'it-side' }, h('code', null, item.id), pack !== ed.project.active ? h('span', { class: 'badge' }, pack) : null, sev ? h('span', { class: `dot ${sev}`, title: sev === 'error' ? 'エラーがあります' : '警告があります' }) : null));
    }));
    count.textContent = `${shown.length} / ${all.length}`;
  };
  const count = h('span', { class: 'count mono' });
  // rebuilt when the content loads or changes, so hero names and the hero list stay current
  const ownerBox = h('span', { class: 'owner-filter' });
  const drawOwner = () => {
    const cs = chars().sort((a, b) => Number(!!a.locked) - Number(!!b.locked));
    if (owner && !owner.startsWith('$') && !cs.some(c => c.id === owner)) owner = '';
    clear(ownerBox, select(owner, [['', 'すべての主人公'], ...cs.map(c => [String(c.id), `${c.name ?? c.id} 専用${c.locked ? '（非公開）' : ''}`] as [string, string]), ['$common', '共通（2人以上・全員）'], ['$none', 'だれにも出ない']],
      v => { owner = v; drawList(); }, { 'aria-label': '主人公で絞り込む', title: '報酬プールと初期デッキから、その主人公だけが手に入れるものを出す' }));
  };
  if (hasOwners(kind)) drawOwner();
  clear(listPane,
    h('div', { class: 'list-tools' },
      input('', v => { q = v; drawList(); }, { type: 'search', placeholder: '名前かIDで検索', 'aria-label': '検索' }),
      ed.project.index.packs.length > 1 ? select(ed.project.packs.has(packFilter) ? packFilter : '', [['', 'すべてのパック'], ...ed.project.index.packs.map(id => [id, `${id} の項目だけ`] as [string, string])],
        v => { packFilter = v; drawList(); }, { 'aria-label': 'パックで絞り込む', title: '上書きした項目は、上書きしたパックの方に数える' }) : null,
      hasOwners(kind) ? ownerBox : null,
      (def.filters ?? []).map(f => select('', [['', f.label], ...f.options], v => { filters[f.key] = v; drawList(); }, { 'aria-label': f.label })),
      h('span', { class: 'list-actions' }, count, button('CSV', () => void csvDialog(kind), 'ghost sm', { title: 'この種類を CSV に書き出す（列と対象を選べる）' }), button('＋ 新規', async () => {
        const id = await prompt(`${def.label}を追加`, 'ID（英数字と _。あとから変えられます）', ed.project.uniqueId(kind, `new_${kind.slice(0, -1)}`));
        if (!id) return;
        if (ed.project.find(kind, id)) { toast('そのIDはもうあります', 'err'); return; }
        ed.project.add(kind, def.make(id) as { id: string });
        ed.selected = id; touched(); drawList(); drawForm(); drawPreview();
      }, 'primary sm'))),
    ul);

  const drawForm = () => {
    clear(formPane);
    const id = ed.selected;
    const found = id ? ed.project.find(kind, id) : undefined;
    if (!found) { formPane.appendChild(h('div', { class: 'empty-state' }, h('p', null, `左の一覧から${def.label}を選ぶか、「＋ 新規」で作ります。`))); return; }
    const { item, pack } = found;
    const own = pack === ed.project.active;
    formPane.appendChild(h('div', { class: 'form-head' },
      h('div', null, h('h2', null, String(item.name ?? item.id)), h('code', null, item.id), h('span', { class: 'badge' }, `パック: ${pack}`)),
      h('div', { class: 'btnrow' },
        own ? button('IDを変える', async () => {
          const to = await prompt('IDを変える', '新しいID', item.id);
          if (!to || to === item.id) return;
          if (ed.project.find(kind, to)) { toast('そのIDはもうあります', 'err'); return; }
          const n = ed.project.rename(kind, item.id, to);
          ed.selected = to; touched(); drawList(); drawForm(); toast(`IDを変えました（参照 ${n} か所も更新）`, 'ok');
        }, 'sm') : null,
        own ? button('複製', () => {
          const copy = structuredClone(item); copy.id = ed.project.uniqueId(kind, `${item.id}_copy`);
          if (typeof copy.name === 'string') copy.name += '（複製）';
          ed.project.add(kind, copy); ed.selected = copy.id; touched(); drawList(); drawForm(); drawPreview();
        }, 'sm') : null,
        own ? button('削除', async () => {
          const ok = await modal(`${item.name ?? item.id} を削除しますか？`, h('p', null, '参照しているカード・主人公・遭遇は「検証」でエラーになります。元に戻す（Ctrl+Z）で戻せます。'), [['やめる', null], ['削除する', 'yes', 'danger']]);
          if (!ok) return;
          ed.project.remove(kind, item.id); ed.selected = null; touched(); drawList(); drawForm(); drawPreview();
        }, 'danger sm') : null)));
    if (!own) {
      formPane.appendChild(h('div', { class: 'notice' }, `この${def.label}はパック「${pack}」のものです。編集すると、いま編集中のパック「${ed.project.active}」に上書き用のコピーを作ります。`,
        button('コピーして編集', () => { ed.project.override(kind, item.id); touched(); drawList(); drawForm(); }, 'primary sm')));
      formPane.appendChild(h('fieldset', { disabled: true, class: 'ro' }, renderFields(item, def.fields)));
      return;
    }
    formPane.appendChild(renderFields(item, def.fields));
    const issues = ed.issues.filter(i => i.kind === kind && i.id === item.id);
    if (issues.length) formPane.appendChild(h('ul', { class: 'issues-inline' }, issues.map(i => h('li', { class: i.sev }, i.msg))));
  };
  const drawPreview = () => { clear(pvPane, ed.selected ? preview(kind, ed.selected) : null); };

  const relist = debounce(drawList, 200);
  const unsub = onContent(() => { if (!root.isConnected) { unsub(); return; } relist(); drawPreview(); if (hasOwners(kind)) drawOwner(); });
  if (!ed.selected || !ed.project.find(kind, ed.selected)) { const all = ed.project.merged(kind); ed.selected = (all.find(x => x.pack === packFilter) ?? all[0])?.item.id ?? null; }
  drawList(); drawForm(); drawPreview();
  return root;
}

function thumbFor(kind: ListKind, item: Record<string, unknown>): HTMLElement {
  const key = kind === 'cards' ? item.art : kind === 'statuses' || kind === 'relics' || kind === 'potions' || kind === 'orbs' ? item.icon : kind === 'events' || kind === 'origins' ? item.art : kind === 'enemies' ? (typeof item.art === 'string' ? item.art : (item.art as { idle?: string } | undefined)?.idle) : kind === 'characters' ? (item.portrait as Record<string, string> | undefined)?.normal : kind === 'encounters' ? (() => { const e = ed.project.find('enemies', (item.enemies as string[])?.[0] ?? ''); return e ? (typeof e.item.art === 'string' ? e.item.art : '') : ''; })() : '';
  const url = ed.project.assetUrl(key as string | undefined);
  return h('span', { class: `it-thumb t-${kind}${kind === 'cards' ? ' ct-' + item.type : ''}` }, url ? h('img', { src: url, alt: '', loading: 'lazy' }) : null);
}
