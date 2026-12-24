/* One simulation worker: loads the packs once, then plays one run per message until told to stop.
   The CLI hands out runs one at a time, so a few long runs do not leave the other workers idle. */
import { parentPort, workerData } from 'node:worker_threads';
import { loadNodeContent } from '../node-content.ts';
import { playRun, type RunOptions } from './runner.ts';
import { makePolicy, type SimArgs } from './policies.ts';

export interface WorkerJob { charId: string; bot: string; args: SimArgs }
/** CLI → worker: a run to play, or null to stop */
export type WorkerTask = RunOptions | null;

const job = workerData as WorkerJob;
const { content: c } = await loadNodeContent();
const policy = makePolicy(job.bot, job.args);
parentPort!.on('message', (task: WorkerTask) => {
  if (!task) { parentPort!.close(); return; }
  parentPort!.postMessage(playRun(c, job.charId, policy, task));
});
parentPort!.postMessage('ready');
