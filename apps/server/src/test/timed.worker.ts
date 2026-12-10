// A test-only worker for the PDF guard: it reports its steps and finishes after the delays it is given, or never.
import { parentPort, workerData } from 'node:worker_threads';

// Given no delays at all (as when a reader test points a reader worker here), it simply never answers.
const given = workerData as { delaysMs?: number[]; never?: boolean; bootMs?: number; neverReady?: boolean };
const delaysMs = given.delaysMs ?? [];
const never = given.never ?? given.delaysMs === undefined;
let step = 0;
const next = () => {
  if (step >= delaysMs.length) {
    if (!never) parentPort!.postMessage({ done: 'finished' });
    else setTimeout(() => {}, 120_000);
    return;
  }
  parentPort!.postMessage({ step });
  setTimeout(() => {
    step++;
    next();
  }, delaysMs[step]);
};
// A worker that starts slowly (loading its libraries) says `ready` once it is up; `neverReady` is one that never gets up.
if (given.neverReady) setTimeout(() => {}, 120_000);
else if (given.bootMs !== undefined)
  setTimeout(() => {
    parentPort!.postMessage({ ready: true });
    next();
  }, given.bootMs);
else {
  parentPort!.postMessage({ ready: true }); // like the real workers, which say so once their libraries are loaded
  next();
}
