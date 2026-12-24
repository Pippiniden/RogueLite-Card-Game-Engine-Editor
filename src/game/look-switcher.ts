import type { App } from './app.ts';
import type { ScreenId } from './registry-names.ts';
import { parseLayoutText, type QScreen } from './layout.ts';

/* 見た目の案を切り替えて見比べる道具（?look か ?dev で開く）。
   パックの styles/looks/index.json に並べた案を、パックの見た目の上に足す。
   - file: CSS。パックの CSS の後ろに足す
   - layout: 画面配置（.qlayout）。書いてある画面だけ、パックの画面配置と差し替える
   - group: 同じ組の案はどれか1つ、違う組の案は組み合わせて見られる（省略すると「デザイン案」）
   ?look=<id>,<id> で最初からその案を出せる。普段の遊びには何も足さない。 */

interface Look { id: string; name: string; file?: string; layout?: string; note?: string; group?: string }
type Loaded = Look & { dir: string; group: string };

const NONE = '';
const KEY = 'rlce-look-preview';
const DEFAULT_GROUP = 'デザイン案';

export async function installLookSwitcher(app: App) {
  const dirs = [...new Set(app.content.styles.map(s => s.path.replace(/\/styles\/[^/]+$/, '')))];
  const looks: Loaded[] = [];
  for (const dir of dirs) {
    try {
      const r = await fetch(`${dir}/styles/looks/index.json`, { cache: 'no-cache' });
      if (r.ok) for (const l of (await r.json()) as Look[]) looks.push({ ...l, dir, group: l.group ?? DEFAULT_GROUP });
    } catch { /* 案の無いパック */ }
  }
  if (!looks.length) return;
  const groups = [...new Set(looks.map(l => l.group))];
  const baseScreens = app.layout.screens;

  const el = document.createElement('style');
  el.dataset.look = '';
  document.head.appendChild(el);

  const box = document.createElement('div');
  box.className = 'look-box';
  box.innerHTML = `
    <button type="button" class="look-toggle">見た目</button>
    <div class="look-panel" hidden>
      <div class="look-groups"></div>
      <p class="look-note"></p>
      <div class="look-h">画面</div>
      <div class="look-screens"></div>
    </div>`;
  document.body.appendChild(box);
  const panel = box.querySelector<HTMLElement>('.look-panel')!;
  const note = box.querySelector<HTMLElement>('.look-note')!;
  const toggle = box.querySelector<HTMLButtonElement>('.look-toggle')!;
  toggle.addEventListener('click', () => { panel.hidden = !panel.hidden; });

  /** 組ごとに選んでいる案（NONE = 現行のまま） */
  const picked = new Map<string, string>(groups.map(g => [g, NONE]));
  const buttons = new Map<string, HTMLButtonElement>();
  const cache = new Map<string, string>();
  const text = async (url: string) => {
    if (!cache.has(url)) cache.set(url, await (await fetch(url, { cache: 'no-cache' })).text());
    return cache.get(url)!;
  };
  let layoutKey = '';

  const apply = async () => {
    const on = groups.map(g => looks.find(l => l.group === g && l.id === picked.get(g))).filter((l): l is Loaded => !!l);
    const css: string[] = [];
    const screens = new Map<string, QScreen>(baseScreens);
    for (const l of on) {
      if (l.file) css.push(await text(`${l.dir}/styles/looks/${l.file}`));
      if (l.layout) {
        const { layout, errors } = parseLayoutText(await text(`${l.dir}/styles/looks/${l.layout}`));
        if (errors.length) console.warn(`looks/${l.layout}:`, errors);
        for (const [id, s] of layout.screens) screens.set(id, s);
      }
    }
    el.textContent = css.join('\n');
    document.documentElement.dataset.look = on.map(l => l.id).join(' ');
    // 画面配置が変わったら、いま出ている画面を組み直す
    const key = on.filter(l => l.layout).map(l => l.id).join(',');
    if (key !== layoutKey) {
      layoutKey = key;
      app.layout = { ...app.layout, screens };
      const cur = app.screen?.id;
      if (cur) try { app.go(cur as ScreenId); } catch (e) { console.warn(e); }
    }
    for (const [k, b] of buttons) { const [g, id] = k.split('\n'); b.classList.toggle('on', picked.get(g) === id); }
    note.textContent = on.map(l => l.note ?? '').filter(Boolean).join(' ') || 'いまのパックの見た目。';
    toggle.textContent = `見た目: ${on.map(l => l.name).join(' + ') || '現行'}`;
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(picked))); } catch { /* 保存できなくても見比べられる */ }
  };

  const gbox = box.querySelector<HTMLElement>('.look-groups')!;
  for (const g of groups) {
    const h = document.createElement('div');
    h.className = 'look-h';
    h.textContent = g;
    const list = document.createElement('div');
    list.className = 'look-list';
    gbox.append(h, list);
    for (const l of [{ id: NONE, name: '現行' }, ...looks.filter(x => x.group === g)]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = l.name;
      b.addEventListener('click', () => { picked.set(g, l.id); void apply(); });
      buttons.set(`${g}\n${l.id}`, b);
      list.appendChild(b);
    }
  }

  // 画面へ飛ぶ。戦闘・ショップ・イベントは本編と同じ始め方（エディタの試遊と同じ口）を使う
  const c = app.content;
  const char = [...c.characters.keys()][0];
  const startFn = (window as unknown as { rlceStart: (s: unknown) => void }).rlceStart;
  const jumps: [string, () => void][] = [
    ['タイトル', () => app.go('TITLE' as ScreenId)],
    ['出自選択', () => app.go('ORIGINSELECT' as ScreenId)],
    ['キャラ選択', () => app.go('CHARSELECT' as ScreenId)],
    ['マップ', () => startFn({ run: { char } })],
    ['戦闘', () => startFn({ battle: { encounter: [...c.encounters.keys()][0], char } })],
    ['ショップ', () => startFn({ shop: { char, gold: 300 } })],
    ['イベント', () => { const id = [...c.events.keys()][0]; if (id) startFn({ event: { id, char } }); }],
    ['休憩所', () => { startFn({ run: { char } }); app.go('REST' as ScreenId); }],
  ];
  const sc = box.querySelector<HTMLElement>('.look-screens')!;
  for (const [name, fn] of jumps) {
    if (name === '出自選択' && !app.layout.screens.has('ORIGINSELECT')) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.addEventListener('click', () => { panel.hidden = true; try { fn(); } catch (e) { console.warn(e); } });
    sc.appendChild(b);
  }

  // 最初の案：?look=<id>,<id> が優先、無ければ前回のもの
  const pick = (id: string) => { const l = looks.find(x => x.id === id); if (l) picked.set(l.group, l.id); };
  const q = new URLSearchParams(location.search).get('look');
  if (q) q.split(',').forEach(pick);
  else try {
    const saved = localStorage.getItem(KEY) ?? '';
    if (saved.startsWith('{')) for (const id of Object.values(JSON.parse(saved) as Record<string, string>)) pick(id);
    else pick(saved);
  } catch { /* ignore */ }
  await apply();
}
