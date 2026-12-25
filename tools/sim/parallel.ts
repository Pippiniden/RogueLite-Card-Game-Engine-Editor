/* Shared worker plumbing for the sim tools that hand out many small tasks (encounter.ts, cards.ts).
   The tool's own file is the worker: main thread → runParallel(import.meta.url, …); worker thread → serveTasks(…).
   Tasks go out one at a time, so slow tasks do not leave other workers idle. */
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism, constants, setPriority } from 'node:os';

/** long simulations give way to everything else on the computer (worker threads share the process priority) */
export function runInBackground() { try { setPriority(constants.priority.PRIORITY_LOW); } catch { /* not allowed here: keep the normal priority */ } }

export const defaultWorkers = () => Math.max(1, Math.min(12, availableParallelism() - 2));

export async function runParallel<J, T, R>(file: string, job: J, tasks: T[], workers = defaultWorkers(), onProgress?: (done: number, total: number) => void): Promise<R[]> {
  runInBackground();
  const out: R[] = [];
  let next = 0;
  const n = Math.max(1, Math.min(workers, tasks.length));
  await Promise.all(Array.from({ length: n }, () => new Promise<void>((resolve, reject) => {
    const w = new Worker(new URL(file), { workerData: job, execArgv: process.execArgv });
    const feed = () => w.postMessage(next < tasks.length ? tasks[next++] : null);
    w.on('online', feed);
    w.on('message', (r: R) => { out.push(r); onProgress?.(out.length, tasks.length); feed(); });
    w.on('error', reject);
    w.on('exit', code => code === 0 ? resolve() : reject(new Error(`ワーカーが終了コード ${code} で止まりました`)));
  })));
  return out;
}

/** worker side: `setup` runs once with the job (load content, build the policy …), then `handle` runs per task */
export async function serveTasks<J, T, R, S>(setup: (job: J) => Promise<S>, handle: (state: S, task: T, job: J) => R) {
  const queue: (T | null)[] = [];
  let wake: (() => void) | null = null;
  parentPort!.on('message', (t: T | null) => { queue.push(t); wake?.(); });
  const job = workerData as J;
  const state = await setup(job);
  for (;;) {
    if (!queue.length) await new Promise<void>(r => (wake = r));
    wake = null;
    const t = queue.shift();
    if (!t) break;
    parentPort!.postMessage(handle(state, t, job));
  }
  parentPort!.close();
}

/** "\r12/300" progress on a terminal (nothing when piped) */
export const progressLine = (label: string) => (done: number, total: number) => {
  if (!process.stderr.isTTY) return;
  process.stderr.write(`\r${label} ${done}/${total}`);
  if (done === total) process.stderr.write('\r' + ' '.repeat(label.length + 20) + '\r');
};
