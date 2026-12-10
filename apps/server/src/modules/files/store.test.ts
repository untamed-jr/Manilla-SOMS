import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sniffMime } from './sniff.ts';
import { MAX_UPLOAD_BYTES, deleteFile, openFile, putFile } from './store.ts';

const fault = vi.hoisted(() => ({ failWrites: false }));

// Lets one test make a write stop partway: half the bytes go out, then it throws.
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args);
      if (!fault.failWrites) return handle;
      return new Proxy(handle, {
        get(target, prop) {
          if (prop === 'writeFile') {
            return async (data: Buffer) => {
              await target.write(data, 0, Math.floor(data.length / 2));
              throw new Error('disk failed partway');
            };
          }
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
    },
  };
});

const fixture = (name: string) => readFile(fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function allFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await allFiles(p)));
    else out.push(p);
  }
  return out;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'manila-files-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const box = (major: string, compat: string[] = []) => {
  const body = Buffer.concat([Buffer.from(major), Buffer.alloc(4), ...compat.map((c) => Buffer.from(c))]);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write('ftyp', 4);
  return Buffer.concat([head, body]);
};

describe('sniffMime', () => {
  it('recognises each accepted type by its first bytes', async () => {
    expect(sniffMime(await fixture('one-page.pdf'))).toBe('application/pdf');
    expect(sniffMime(await fixture('photo.jpg'))).toBe('image/jpeg');
    expect(sniffMime(await fixture('image.png'))).toBe('image/png');
    expect(sniffMime(await fixture('photo.heic'))).toBe('image/heic');
  });
  it('accepts every HEIC major brand', () => {
    for (const b of ['heic', 'heix', 'mif1', 'msf1']) expect(sniffMime(box(b))).toBe('image/heic');
  });
  it('rejects AVIF, even when a HEIC-family brand is listed as compatible', () => {
    expect(sniffMime(box('avif', ['mif1']))).toBeNull();
    expect(sniffMime(box('avif', ['avif', 'mif1', 'miaf']))).toBeNull();
    expect(sniffMime(box('isom', ['mp41', 'heic']))).toBeNull();
  });
  it('rejects other content, including other ftyp files and tiny buffers', async () => {
    expect(sniffMime(await fixture('fake.pdf'))).toBeNull();
    expect(sniffMime(Buffer.alloc(0))).toBeNull();
    expect(sniffMime(Buffer.from('%PD'))).toBeNull();
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom'), Buffer.alloc(4)]);
    expect(sniffMime(mp4)).toBeNull();
  });
});

describe('putFile', () => {
  it('stores a PDF under its sha256 and returns its details', async () => {
    const buf = await fixture('one-page.pdf');
    const hash = sha(buf);
    const res = await putFile(dir, buf);
    expect(res).toEqual({ sha256: hash, mime: 'application/pdf', sizeBytes: buf.length });
    const path = join(dir, 'files', hash.slice(0, 2), hash.slice(2, 4), hash);
    expect(existsSync(path)).toBe(true);
  });

  it('stores identical content once', async () => {
    const buf = await fixture('one-page.pdf');
    await putFile(dir, buf);
    await putFile(dir, buf);
    expect(await allFiles(join(dir, 'files'))).toHaveLength(1);
  });

  it('detects type from content, not name', async () => {
    await expect(putFile(dir, await fixture('fake.pdf'))).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE' });
    expect(await allFiles(join(dir, 'files'))).toEqual([]);
  });

  it('rejects an empty file with a plain message', async () => {
    await expect(putFile(dir, Buffer.alloc(0))).rejects.toMatchObject({
      code: 'UNSUPPORTED_FILE',
      message: 'That file is empty.',
    });
    expect(await allFiles(join(dir, 'files'))).toEqual([]);
  });

  it('rejects a file over 50 MB and stores nothing', async () => {
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
    // Starts like a real PDF, so only the size can be the reason it is refused.
    const big = Buffer.alloc(51 * 1024 * 1024);
    big.write('%PDF-1.4\n');
    await expect(putFile(dir, big)).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
      message: 'That file is too large (limit 50 MB).',
    });
    expect(await allFiles(join(dir, 'files'))).toEqual([]);
    expect(await allFiles(dir)).toEqual([]);
  });

  it('checks size before looking at the content', async () => {
    const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 1); // not a supported type either
    await expect(putFile(dir, big)).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  });

  it('accepts a file of exactly 50 MB', async () => {
    const edge = Buffer.alloc(MAX_UPLOAD_BYTES);
    edge.write('%PDF-1.4\n');
    const res = await putFile(dir, edge);
    expect(res.sizeBytes).toBe(MAX_UPLOAD_BYTES);
  });

  it('accepts JPG, PNG and HEIC', async () => {
    expect((await putFile(dir, await fixture('photo.jpg'))).mime).toBe('image/jpeg');
    expect((await putFile(dir, await fixture('image.png'))).mime).toBe('image/png');
    expect((await putFile(dir, await fixture('photo.heic'))).mime).toBe('image/heic');
  });

  it('says in plain English which files can be stored', async () => {
    await expect(putFile(dir, await fixture('fake.pdf'))).rejects.toMatchObject({
      message: 'Only PDF, JPG, PNG and HEIC files can be stored.',
    });
  });

  it('returns bytes identical to what was stored', async () => {
    const buf = await fixture('one-page.pdf');
    const { sha256 } = await putFile(dir, buf);
    const back = await readAll(openFile(dir, sha256));
    expect(back.equals(buf)).toBe(true);
    expect(sha(back)).toBe(sha256);
  });

  it('makes the stored file read-only and leaves it untouched by a second put', async () => {
    const buf = await fixture('one-page.pdf');
    const { sha256 } = await putFile(dir, buf);
    const path = join(dir, 'files', sha256.slice(0, 2), sha256.slice(2, 4), sha256);
    const before = await stat(path);
    expect(before.mode & 0o777).toBe(0o444);
    await new Promise((r) => setTimeout(r, 30));
    await putFile(dir, buf);
    const after = await stat(path);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(after.ino).toBe(before.ino);
    expect(after.mode & 0o777).toBe(0o444);
    expect((await readFile(path)).equals(buf)).toBe(true);
  });

  it('handles many simultaneous identical puts without error or corruption', async () => {
    const buf = await fixture('one-page.pdf');
    const results = await Promise.all(Array.from({ length: 20 }, () => putFile(dir, buf)));
    for (const r of results) expect(r.sha256).toBe(sha(buf));
    const files = await allFiles(join(dir, 'files'));
    expect(files).toHaveLength(1);
    expect((await readFile(files[0]!)).equals(buf)).toBe(true);
  });

  it('never leaves a partial file at the final path when a write fails midway', async () => {
    const buf = await fixture('one-page.pdf');
    const hash = sha(buf);
    fault.failWrites = true;
    try {
      await expect(putFile(dir, buf)).rejects.toThrow('disk failed partway');
    } finally {
      fault.failWrites = false;
    }
    expect(existsSync(join(dir, 'files', hash.slice(0, 2), hash.slice(2, 4), hash))).toBe(false);
    expect((await allFiles(dir)).filter((p) => p.includes('.tmp-'))).toEqual([]);
    expect(await allFiles(dir)).toEqual([]);

    const res = await putFile(dir, buf);
    expect(res.sha256).toBe(hash);
    expect((await readAll(openFile(dir, hash))).equals(buf)).toBe(true);
  });

  it('leaves no temporary files behind after a failure or a success', async () => {
    await putFile(dir, await fixture('fake.pdf')).catch(() => {});
    await putFile(dir, Buffer.alloc(0)).catch(() => {});
    await putFile(dir, await fixture('image.png'));
    await putFile(dir, await fixture('image.png'));
    const files = await allFiles(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/[0-9a-f]{64}$/);
  });
});

describe('openFile', () => {
  it('throws NOT_FOUND for a hash that is not stored', () => {
    expect(() => openFile(dir, 'a'.repeat(64))).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('rejects anything that is not 64 lowercase hex characters', () => {
    const bad = [
      '../../etc/passwd',
      '..',
      '',
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      `${'a'.repeat(63)}/`,
      `../${'a'.repeat(61)}`,
      `${'a'.repeat(63)}\0`,
    ];
    for (const s of bad) expect(() => openFile(dir, s)).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
  });
});

describe('deleteFile', () => {
  it('removes a stored (read-only) original and reports that it did', async () => {
    const stored = await putFile(dir, await fixture('one-page.pdf'));
    expect(existsSync(join(dir, 'files', stored.sha256.slice(0, 2), stored.sha256.slice(2, 4), stored.sha256))).toBe(true);
    expect(await deleteFile(dir, stored.sha256)).toBe(true);
    expect(await allFiles(join(dir, 'files'))).toEqual([]);
    expect(() => openFile(dir, stored.sha256)).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('leaves other stored files alone', async () => {
    const a = await putFile(dir, await fixture('one-page.pdf'));
    const other = Buffer.concat([await fixture('one-page.pdf'), Buffer.from('\n% different')]);
    const b = await putFile(dir, other);
    await deleteFile(dir, a.sha256);
    expect(await readAll(openFile(dir, b.sha256))).toEqual(other);
  });

  it('is fine when the file is already gone', async () => {
    expect(await deleteFile(dir, 'a'.repeat(64))).toBe(false);
    const stored = await putFile(dir, await fixture('one-page.pdf'));
    await deleteFile(dir, stored.sha256);
    expect(await deleteFile(dir, stored.sha256)).toBe(false);
  });

  it('rejects anything that is not 64 lowercase hex characters, and touches nothing', async () => {
    const stored = await putFile(dir, await fixture('one-page.pdf'));
    const before = await allFiles(dir);
    const bad = [
      '../../etc/passwd',
      '..',
      '.',
      '',
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      `${'a'.repeat(63)}/`,
      `../${'a'.repeat(61)}`,
      `${'a'.repeat(63)}\0`,
      `files/${stored.sha256}`,
    ];
    for (const s of bad) await expect(deleteFile(dir, s)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await allFiles(dir)).toEqual(before);
  });

  it('removes only the file, never the folders around it', async () => {
    const stored = await putFile(dir, await fixture('one-page.pdf'));
    await deleteFile(dir, stored.sha256);
    expect(existsSync(join(dir, 'files', stored.sha256.slice(0, 2), stored.sha256.slice(2, 4)))).toBe(true);
  });
});
