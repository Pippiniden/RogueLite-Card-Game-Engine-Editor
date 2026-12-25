/* Deck model (docs/sim-design.md §4.1): predicts how well a deck does against an act's elites and bosses
   (the "score" of fight.ts: won → HP left + max HP, lost → max HP × share of enemy HP removed), from its card counts.
   Trained by train.ts on random decks fought by the search bot; used by policy/model.ts to pick cards.
     f(deck) = b0 + Σ w_i·n_i + Σ q_i·n_i² + Σ p_ij·n_i·n_j + s·size²
   n_i = copies of card i (upgrades count as the same card), linear + square terms per card (the square says whether
   more copies keep helping), pair terms for the pairs that matter (linked by effects, or found in the residuals),
   size² for dilution. Ridge regression, λ chosen by cross-validation. */

export interface ActModel {
  act: number;
  b0: number;
  w: Record<string, number>;
  q: Record<string, number>;
  pairs: [string, string, number][];
  size2: number;
  /** cross-validated R² and the λ chosen */
  r2: number; lambda: number; n: number;
  /** ascension of the training fights (missing = 0) */
  asc?: number;
}
export interface DeckModel { char: string; bot: string; acts: ActModel[] }

export function counts(ids: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of ids) { const id = x.replace(/\+$/, ''); m.set(id, (m.get(id) ?? 0) + 1); }
  return m;
}

export function predict(m: ActModel, ids: string[]): number {
  const n = counts(ids);
  let v = m.b0 + m.size2 * ids.length ** 2;
  for (const [id, k] of n) v += (m.w[id] ?? 0) * k + (m.q[id] ?? 0) * k * k;
  for (const [a, b, w] of m.pairs) v += w * (n.get(a) ?? 0) * (n.get(b) ?? 0);
  return v;
}

/* ---------- fitting ---------- */
export type Feature = { kind: 'w' | 'q'; id: string } | { kind: 'p'; a: string; b: string } | { kind: 'size2' };

export function featureValue(f: Feature, n: Map<string, number>, size: number): number {
  if (f.kind === 'w') return n.get(f.id) ?? 0;
  if (f.kind === 'q') return (n.get(f.id) ?? 0) ** 2;
  if (f.kind === 'p') return (n.get(f.a) ?? 0) * (n.get(f.b) ?? 0);
  return size * size;
}

/** ridge regression with an unpenalized intercept; returns [b0, w…] */
export function ridge(X: number[][], y: number[], lambda: number): number[] {
  const p = X[0].length;
  const mx = Array(p).fill(0), my = y.reduce((s, v) => s + v, 0) / y.length;
  for (const r of X) r.forEach((v, j) => (mx[j] += v / X.length));
  // centered normal equations: (XcᵀXc + λI) w = Xcᵀyc
  const A = Array.from({ length: p }, () => Array(p).fill(0)), b = Array(p).fill(0);
  for (let i = 0; i < X.length; i++) {
    const r = X[i].map((v, j) => v - mx[j]), yc = y[i] - my;
    for (let j = 0; j < p; j++) { if (!r[j]) continue; b[j] += r[j] * yc; for (let k = j; k < p; k++) A[j][k] += r[j] * r[k]; }
  }
  for (let j = 0; j < p; j++) { A[j][j] += lambda; for (let k = 0; k < j; k++) A[j][k] = A[k][j]; }
  const w = solve(A, b);
  return [my - w.reduce((s, v, j) => s + v * mx[j], 0), ...w];
}

/** Cholesky solve of a symmetric positive-definite system */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-9)) : s / L[j][j];
  }
  const z = Array(n).fill(0), x = Array(n).fill(0);
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * z[k]; z[i] = s / L[i][i]; }
  for (let i = n - 1; i >= 0; i--) { let s = z[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; }
  return x;
}

/** k-fold cross-validated R² of ridge(λ) */
export function cvR2(X: number[][], y: number[], lambda: number, folds = 5): number {
  let sse = 0, sst = 0;
  const my = y.reduce((s, v) => s + v, 0) / y.length;
  for (let f = 0; f < folds; f++) {
    const tr = X.map((_, i) => i).filter(i => i % folds !== f), te = X.map((_, i) => i).filter(i => i % folds === f);
    const beta = ridge(tr.map(i => X[i]), tr.map(i => y[i]), lambda);
    for (const i of te) { const p = beta[0] + X[i].reduce((s, v, j) => s + v * beta[j + 1], 0); sse += (y[i] - p) ** 2; sst += (y[i] - my) ** 2; }
  }
  return 1 - sse / sst;
}

export function toActModel(act: number, feats: Feature[], beta: number[], r2: number, lambda: number, n: number): ActModel {
  const m: ActModel = { act, b0: beta[0], w: {}, q: {}, pairs: [], size2: 0, r2, lambda, n };
  feats.forEach((f, j) => {
    const v = beta[j + 1];
    if (f.kind === 'w') m.w[f.id] = v;
    else if (f.kind === 'q') m.q[f.id] = v;
    else if (f.kind === 'p') m.pairs.push([f.a, f.b, v]);
    else m.size2 = v;
  });
  return m;
}
