// A test-only stand-in for a reader worker that fills its own memory (outside the heap) as fast as it can.
import { parentPort } from 'node:worker_threads';

const held: Buffer[] = [];
parentPort!.postMessage({ ready: true });
parentPort!.postMessage({ step: 0 });
for (;;) held.push(Buffer.alloc(64 * 1024 * 1024, 1));
