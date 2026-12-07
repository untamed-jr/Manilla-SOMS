// Runs inside every reader worker, before anything else is loaded: nothing a reader opens may reach the network.
// Plain code with no imports beyond Node's own, so Node can load it without a TypeScript loader.
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

/** Replaces the functions that open a connection with ones that throw. A worker is a fresh copy, so only it is changed. */
export function blockNetwork(): void {
  const refuse = (): never => {
    throw new Error('The reader never uses the network.');
  };
  const set = (target: object, names: string[]) => {
    for (const name of names) Object.defineProperty(target, name, { value: refuse, configurable: true, writable: true });
  };
  set(globalThis, ['fetch', 'WebSocket', 'XMLHttpRequest']);
  set(http, ['request', 'get']);
  set(https, ['request', 'get']);
  set(http2, ['connect']);
  set(net, ['connect', 'createConnection']);
  set(tls, ['connect']);
}
