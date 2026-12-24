/* Ways through the map for a person to pick from (ask.ts me=1): say what to look for, get a few whole routes to the boss. */
import type { MapNode } from '../../src/engine/types.ts';

export type RouteNode = Pick<MapNode, 'floor' | 'col' | 'type' | 'next'> & { key?: string };
export type Kind = 'battle' | 'elite' | 'key' | 'rest' | 'shop' | 'event' | 'treasure';
export const KINDS: Kind[] = ['battle', 'elite', 'key', 'rest', 'shop', 'event', 'treasure'];
export const KIND_NAME: Record<Kind, string> = { battle: '戦闘', elite: 'エリート', key: 'エリート(鍵)', rest: '休憩', shop: 'ショップ', event: 'イベント(？)', treasure: '宝箱' };
const SHORT: Record<Kind, string> = { battle: '戦', elite: 'エリート', key: '鍵エリート', rest: '休', shop: '店', event: '？', treasure: '宝' };
export const kindOf = (n: RouteNode): Kind => n.type === 'elite' && n.key ? 'key' : n.type as Kind;

export interface Route { nodes: RouteNode[]; count: Record<Kind, number> }
/** what to look for, most important first; avoid = as few as possible */
export interface Wish { kind: Kind; avoid: boolean }

/** every route from the first floor listed to the boss */
export function allRoutes(nodes: RouteNode[]): Route[] {
  const at = new Map(nodes.map(n => [`${n.floor}:${n.col}`, n]));
  const out: Route[] = [];
  const walk = (path: RouteNode[]) => {
    const next = path[path.length - 1].next.map(col => at.get(`${path[path.length - 1].floor + 1}:${col}`)).filter(n => !!n);
    if (next.length) { for (const n of next) walk([...path, n]); return; }
    const count = Object.fromEntries(KINDS.map(k => [k, 0])) as Record<Kind, number>;
    for (const n of path) count[kindOf(n)]++;
    out.push({ nodes: path, count });
  };
  const first = Math.min(...nodes.map(n => n.floor));
  for (const n of nodes) if (n.floor === first) walk([n]);
  return out;
}

/** kinds whose number differs between routes, with the range */
export function choices(routes: Route[]): { kind: Kind; min: number; max: number }[] {
  return KINDS.map(kind => { const v = routes.map(r => r.count[kind]); return { kind, min: Math.min(...v), max: Math.max(...v) }; }).filter(x => x.max > x.min);
}

/** the best few routes for the wishes; routes with the same stops count as one */
export function suggest(routes: Route[], wishes: Wish[], n = 5): Route[] {
  const seen = new Set<string>();
  return [...routes].sort((a, b) => {
    for (const w of wishes) { const d = (b.count[w.kind] - a.count[w.kind]) * (w.avoid ? -1 : 1); if (d) return d; }
    // nothing asked for decides it: more places to recover, then fewer elites
    return b.count.rest - a.count.rest || a.count.elite + a.count.key - b.count.elite - b.count.key;
  }).filter(r => { const k = KINDS.map(x => r.count[x]).join(); return seen.has(k) ? false : (seen.add(k), true); }).slice(0, n);
}

export const routeCount = (r: Route) => KINDS.filter(k => r.count[k]).map(k => `${KIND_NAME[k]}${r.count[k]}`).join('  ');
export const routeSteps = (nodes: RouteNode[]) => [...nodes.map(n => SHORT[kindOf(n)]), 'ボス'].join(' → ');
