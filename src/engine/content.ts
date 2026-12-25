import type {
  CardDef, StatusDef, RelicDef, EnemyDef, EncounterDef, CharacterDef, OriginDef, EventDef, PotionDef, OrbDef, Rules, VfxPresets, Theme, TextTable, AudioDef,
  PackManifest, ContentKind, CardInst,
} from './types.ts';

/* ===== Content database =====
   Packs are loaded in order (packs/index.json). A later pack replaces an entry with the same id,
   or merges into it when the entry has "$patch": true. Object files (rules, theme, text, vfx) are deep-merged. */

export interface Content {
  /** "id" in packs/index.json */
  gameId: string;
  packs: PackManifest[];
  cards: Map<string, CardDef>;
  statuses: Map<string, StatusDef>;
  relics: Map<string, RelicDef>;
  enemies: Map<string, EnemyDef>;
  encounters: Map<string, EncounterDef>;
  characters: Map<string, CharacterDef>;
  /** picked before the character (OriginDef); empty = no such screen */
  origins: Map<string, OriginDef>;
  events: Map<string, EventDef>;
  potions: Map<string, PotionDef>;
  orbs: Map<string, OrbDef>;
  /** pack stylesheets (CSS text), in load order */
  styles: { pack: string; path: string; text: string }[];
  rules: Rules;
  vfx: VfxPresets;
  theme: Theme;
  text: TextTable;
  audio: AudioDef;
  /** plugin module paths, in load order */
  plugins: string[];
  /** QLAYOUT text of the last pack that has one */
  layout: string;
  /** logical asset key → URL */
  assets: Map<string, string>;
}

const LIST_KINDS = ['cards', 'statuses', 'relics', 'enemies', 'encounters', 'characters', 'origins', 'events', 'potions', 'orbs'] as const;
const OBJ_KINDS = ['rules', 'vfx', 'theme', 'text', 'audio'] as const;

export type ReadText = (path: string) => Promise<string>;

function isObj(v: unknown): v is Record<string, unknown> { return !!v && typeof v === 'object' && !Array.isArray(v); }
export function deepMerge<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return (over === undefined ? base : over) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in out ? deepMerge(out[k], v) : v;
  return out as T;
}

/** localStorage key: sites under one domain share storage, so each game keeps its own prefix */
export const storageKey = (c: Content, name: string) => `${c.gameId}/${name}`;

/** `only` replaces the pack order from index.json (the game passes ?packs=base,skin-demo) */
export async function loadContent(root: string, read: ReadText, only?: string[]): Promise<Content> {
  const idx = JSON.parse(await read(`${root}/index.json`)) as { id?: string; packs: string[] };
  const c: Content = {
    gameId: idx.id || 'rlce', packs: [], cards: new Map(), statuses: new Map(), relics: new Map(), enemies: new Map(),
    encounters: new Map(), characters: new Map(), origins: new Map(), events: new Map(), potions: new Map(), orbs: new Map(), styles: [],
    rules: {} as Rules, vfx: {}, theme: {} as Theme,
    text: { ui: {}, keywords: {}, effects: {}, intents: {}, nodes: {}, cardTypes: {}, rarities: {} },
    audio: { se: {}, bgm: {} }, plugins: [], layout: '', assets: new Map(),
  };
  // every file is asked for at once (one after another, a phone waits one round trip per file); they are merged in pack order below
  const packs = await Promise.all((only?.length ? only : idx.packs).map(async packId => {
    const dir = `${root}/${packId}`;
    return { packId, dir, man: JSON.parse(await read(`${dir}/pack.json`)) as PackManifest };
  }));
  const asked = new Map<string, Promise<string>>();
  for (const { dir, man } of packs) {
    const files = [...[...LIST_KINDS, ...OBJ_KINDS].flatMap(k => man.files[k as ContentKind] ?? []), ...man.styles ?? [], man.layout, man.assets];
    for (const file of files) {
      if (!file) continue;
      const text = read(`${dir}/${file}`);
      text.catch(() => undefined); // reported where it is used
      asked.set(`${dir}/${file}`, text);
    }
  }
  const get = (path: string) => asked.get(path) ?? read(path);
  for (const { packId, dir, man } of packs) {
    c.packs.push(man);
    for (const kind of [...LIST_KINDS, ...OBJ_KINDS] as ContentKind[]) {
      const f = man.files[kind]; if (!f) continue;
      for (const file of Array.isArray(f) ? f : [f]) {
        const data = JSON.parse(await get(`${dir}/${file}`));
        if ((LIST_KINDS as readonly string[]).includes(kind)) {
          const map = c[kind as typeof LIST_KINDS[number]] as Map<string, { id: string }>;
          for (const item of data as ({ id: string; $patch?: boolean })[]) {
            if (item.$patch && map.has(item.id)) { const { $patch, ...rest } = item; map.set(item.id, deepMerge(map.get(item.id)!, rest)); }
            else map.set(item.id, item);
          }
        } else {
          (c as unknown as Record<string, unknown>)[kind] = deepMerge((c as unknown as Record<string, unknown>)[kind], data);
        }
      }
    }
    for (const p of man.plugins ?? []) c.plugins.push(`${dir}/${p}`);
    for (const p of man.styles ?? []) c.styles.push({ pack: packId, path: `${dir}/${p}`, text: await get(`${dir}/${p}`) });
    if (man.layout) c.layout = await get(`${dir}/${man.layout}`);
    if (man.assets) {
      const m = JSON.parse(await get(`${dir}/${man.assets}`)) as Record<string, string>;
      const base = man.assets.includes('/') ? man.assets.slice(0, man.assets.lastIndexOf('/') + 1) : '';
      for (const [k, v] of Object.entries(m)) if (!k.startsWith('$')) c.assets.set(k, /^(https?:|data:)/.test(v) ? v : `${dir}/${base}${v}`);
    }
  }
  // older packs used a single cardPool string
  for (const ch of c.characters.values()) {
    const legacy = (ch as unknown as { cardPool?: string }).cardPool;
    if (!ch.cardPools) ch.cardPools = legacy ? [legacy] : [];
  }
  return c;
}

/** the effective definition of a card instance (upgrade and enchantment applied) */
export function cardView(c: Content, inst: Pick<CardInst, 'id' | 'up'> & { ench?: string; kw?: string[] }): CardDef {
  const v = cardViewBase(c, inst);
  // keywords given during combat (addKeyword)
  if (!inst.kw?.length) return v;
  return { ...v, keywords: [...new Set([...(v.keywords ?? []), ...inst.kw])] };
}
function cardViewBase(c: Content, inst: Pick<CardInst, 'id' | 'up'> & { ench?: string }): CardDef {
  const d = c.cards.get(inst.id);
  if (!d) return { id: inst.id, name: `?${inst.id}`, type: 'status', rarity: 'special', cost: null, target: 'none', effects: [] };
  let v = d;
  if (inst.up && d.upgrade) {
    const u = d.upgrade;
    v = { ...d, ...u, name: u.name ?? d.name + '+', effects: u.effects ?? d.effects, keywords: u.keywords ?? d.keywords };
  }
  const E = inst.ench ? c.rules.enchantments?.[inst.ench] : undefined;
  if (!E) return v;
  const kw = [...new Set([...(v.keywords ?? []).filter(k => !E.removeKeywords?.includes(k)), ...(E.keywords ?? [])])];
  return {
    ...v,
    cost: typeof v.cost === 'number' && E.cost ? Math.max(0, v.cost + E.cost) : v.cost,
    effects: [...(E.before ?? []), ...v.effects, ...(E.effects ?? [])],
    keywords: kw,
    enchId: inst.ench,
    // a hand-written text keeps describing the card's own effects; the added ones get generated lines around it
    ...(v.text && (E.before?.length || E.effects?.length) ? { enchBefore: E.before?.length ?? 0, enchAfter: E.effects?.length ?? 0 } : {}),
  };
}
export const canUpgrade = (c: Content, inst: CardInst) => !inst.up && !!c.cards.get(inst.id)?.upgrade;
