/* bot=<name> → policy. Workers build their own copy from the same name + args, so options must be plain data. */
import { greedy } from './policy/greedy.ts';
import { makeSearch } from './policy/search.ts';
import { withBuild } from './policy/build.ts';
import { withModel } from './policy/model.ts';
import { withRules, type PathWeights } from './policy/rules.ts';
import type { Policy } from './policy/types.ts';

export type SimArgs = Record<string, string>;

const num = (v: string | undefined, d: number) => v === undefined ? d : Number(v);

/** search bots take nodes= (per plan), and honest also k= (worlds per chance node) and chance= (nodes inside each world) */
const FACTORIES: Record<string, (args: SimArgs) => Policy> = {
  greedy: () => greedy,
  oracle: a => makeSearch({ mode: 'oracle', nodes: num(a.nodes, 800), k: 1, chanceNodes: 0 }),
  // defaults sized so 600 runs of the longest-running character stay around 10 minutes on 12 workers
  // (nodes=800 k=4 chance=40 is ~5 points stronger but ~1.7x slower)
  honest: a => makeSearch({ mode: 'honest', nodes: num(a.nodes, 400), k: num(a.k, 3), chanceNodes: num(a.chance, 25) }),
};

export const POLICY_NAMES = () => Object.keys(FACTORIES);

export function makePolicy(name: string, args: SimArgs): Policy {
  const f = FACTORIES[name];
  if (!f) throw new Error(`bot=${name} はありません（${POLICY_NAMES().join(' / ')}）`);
  // build=auto|<build id> (tools/sim/builds.json) makes deck building follow a build plan; none = the bot's own picks
  const build = args.build ?? 'none';
  const p = build === 'none' ? f(args) : withBuild(f(args), build);
  // pick=model: deck building from the trained deck model (tools/sim/models/<char>.json, npm run sim:train); model=<file> = another one
  const q = args.pick === 'model' ? withModel(p, args.model) : p;
  // rules=path,relic: judged instead of random (policy/rules.ts); pw.<node>=n overrides a path weight
  if (!args.rules || args.rules === 'none') return q;
  const w = Object.fromEntries(Object.entries(args).filter(([k]) => k.startsWith('pw.')).map(([k, v]) => [k.slice(3), Number(v)])) as Partial<PathWeights>;
  return withRules(q, args.rules.split(','), w);
}
