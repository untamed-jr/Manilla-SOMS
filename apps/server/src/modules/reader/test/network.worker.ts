// A test-only worker: blocks the network as every reader worker does, then reports which network functions throw.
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
check('http.get', () => http.get('http://127.0.0.1:9/'));
check('https.request', () => https.request('https://127.0.0.1:9/'));
check('https.get', () => https.get('https://127.0.0.1:9/'));
check('net.connect', () => net.connect(9, '127.0.0.1'));
check('net.createConnection', () => net.createConnection(9, '127.0.0.1'));
check('tls.connect', () => tls.connect(9, '127.0.0.1'));
parentPort!.postMessage({ done: throwing });
