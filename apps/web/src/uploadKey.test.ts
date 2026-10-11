import { uploadMeta } from '@manila/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newUploadKey } from './uploadKey.ts';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A crypto object as a plain-HTTP page has it: getRandomValues, and no randomUUID. */
function httpCrypto(fill: (bytes: Uint8Array) => void) {
  const getRandomValues = vi.fn(<T extends ArrayBufferView | null>(array: T): T => {
    fill(array as unknown as Uint8Array);
    return array;
  });
  vi.stubGlobal('crypto', { getRandomValues });
  return getRandomValues;
}

afterEach(() => vi.unstubAllGlobals());

describe('newUploadKey', () => {
  it('makes a different version-4 UUID each time, without crypto.randomUUID', () => {
    const real = globalThis.crypto;
    const getRandomValues = httpCrypto((b) => real.getRandomValues(b));
    expect('randomUUID' in globalThis.crypto).toBe(false);
    const keys = Array.from({ length: 1000 }, () => newUploadKey());
    for (const key of keys) expect(key).toMatch(V4);
    expect(new Set(keys).size).toBe(1000);
    expect(getRandomValues).toHaveBeenCalledTimes(1000);
    // 16 random bytes each time, of which 122 bits stay random.
    expect((getRandomValues.mock.calls[0]![0] as unknown as Uint8Array).length).toBe(16);
  });

  it('sets the version and variant bits and keeps every other bit as drawn', () => {
    httpCrypto((b) => b.fill(0xff));
    expect(newUploadKey()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    httpCrypto((b) => b.fill(0x00));
    expect(newUploadKey()).toBe('00000000-0000-4000-8000-000000000000');
    httpCrypto((b) => b.forEach((_, i) => (b[i] = i * 17)));
    expect(newUploadKey()).toBe('00112233-4455-4677-8899-aabbccddeeff');
  });

  it('is accepted by the server as an upload key', () => {
    const key = newUploadKey();
    const meta = uploadMeta.parse({ kind: 'misc', folderId: '0b6f3a52-6c1e-4f7a-9d2b-1a2b3c4d5e6f', label: 'Statement', uploadKey: key });
    expect(meta.uploadKey).toBe(key);
  });
});
