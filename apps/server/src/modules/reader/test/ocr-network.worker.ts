// A test-only stand-in for the OCR worker's start: it blocks the network exactly as the real worker does, records which
// network functions then throw, and runs the real OCR worker. The answer it hands back carries that record too.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { parentPort } from 'node:worker_threads';
import { blockNetwork } from '../no-network.ts';

blockNetwork();
const throwing: string[] = [];
const check = (name: string, fn: () => unknown) => {
  try {
    void fn();
  } catch {
    throwing.push(name);
  }
};
check('fetch', () => fetch('http://127.0.0.1:9/'));
check('http.request', () => http.request('http://127.0.0.1:9/'));
check('https.request', () => https.request('https://127.0.0.1:9/'));
check('net.connect', () => net.connect(9, '127.0.0.1'));
check('tls.connect', () => tls.connect(9, '127.0.0.1'));

const post = parentPort!.postMessage.bind(parentPort);
parentPort!.postMessage = (message: { done?: object }) => post('done' in message ? { done: { ...message.done, throwing } } : message);
await import('../ocr.worker.ts');
