import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, type ReadStream } from 'node:fs';
import { chmod, link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_UPLOAD_BYTES } from '@manila/shared';
import { AppError } from '../../lib/errors.ts';
import { sniffMime, type StoredMime } from './sniff.ts';

// One number for the phone and the server (packages/shared/src/limits.ts).
export { MAX_UPLOAD_BYTES };

const SHA256 = /^[0-9a-f]{64}$/;

function pathFor(dataDir: string, sha256: string): { dir: string; path: string } {
  const dir = join(dataDir, 'files', sha256.slice(0, 2), sha256.slice(2, 4));
  return { dir, path: join(dir, sha256) };
}

/**
 * Stores a file exactly as received, named by its SHA-256 fingerprint. Stored files are written once
 * and never changed: an identical upload finds the existing file and leaves it alone.
 */
export async function putFile(dataDir: string, buf: Buffer): Promise<{ sha256: string; mime: StoredMime; sizeBytes: number }> {
  // Every check happens before anything is written.
  if (buf.length === 0) throw new AppError('UNSUPPORTED_FILE', 'That file is empty.');
  if (buf.length > MAX_UPLOAD_BYTES) throw new AppError('FILE_TOO_LARGE', 'That file is too large (limit 50 MB).');
  const mime = sniffMime(buf);
  if (!mime) throw new AppError('UNSUPPORTED_FILE', 'Only PDF, JPG, PNG and HEIC files can be stored.');

  const sha256 = createHash('sha256').update(buf).digest('hex');
  const result = { sha256, mime, sizeBytes: buf.length };
  const { dir, path } = pathFor(dataDir, sha256);

  if (existsSync(path)) {
    await assertUnchanged(path, sha256);
    await chmod(path, 0o444);
    return result;
  }

  await mkdir(dir, { recursive: true });
  // The temporary file sits beside the final one so both are on the same disk.
  const tmp = join(dir, `.tmp-${randomBytes(8).toString('hex')}`);
  try {
    const handle = await open(tmp, 'wx', 0o600);
    try {
      await handle.writeFile(buf);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await chmod(tmp, 0o444);
    try {
      // Atomic, and unlike rename it never replaces a file that is already there, so two
      // simultaneous identical uploads cannot disturb each other.
      await link(tmp, path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      await assertUnchanged(path, sha256);
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
  // On NTFS the read-only attribute belongs to the file, not to each name for it, so removing the
  // temporary name could clear it on the stored original. Setting it again is harmless elsewhere.
  await chmod(path, 0o444);
  return result;
}

/** A stored original must still match its fingerprint. If it does not, stop rather than overwrite it. */
async function assertUnchanged(path: string, sha256: string): Promise<void> {
  const actual = createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
  if (actual !== sha256) {
    throw new Error(`Stored file ${sha256} no longer matches its fingerprint. It was not replaced.`);
  }
}

/**
 * Where a stored file lives on disk, for a worker that reads it itself (it may be missing). Only a 64-character
 * lowercase hex fingerprint is accepted, so nothing outside the files folder can be named.
 */
export function storedPath(dataDir: string, sha256: string): string {
  if (!SHA256.test(sha256)) throw new AppError('NOT_FOUND', 'That file could not be found.');
  return pathFor(dataDir, sha256).path;
}

/** Opens a stored file for reading. Only a 64-character lowercase hex fingerprint is accepted. */
export function openFile(dataDir: string, sha256: string): ReadStream {
  if (!SHA256.test(sha256)) throw new AppError('NOT_FOUND', 'That file could not be found.');
  const { path } = pathFor(dataDir, sha256);
  if (!existsSync(path)) throw new AppError('NOT_FOUND', 'That file could not be found.');
  return createReadStream(path);
}

/**
 * Removes one stored file, for good. Only the caller knows no document still uses it (see the Trash module).
 * Only a 64-character lowercase hex fingerprint is accepted, so nothing outside the files folder can be reached.
 * Returns true if a file was removed, false if it was already gone.
 */
export async function deleteFile(dataDir: string, sha256: string): Promise<boolean> {
  if (!SHA256.test(sha256)) throw new AppError('NOT_FOUND', 'That file could not be found.');
  const { path } = pathFor(dataDir, sha256);
  try {
    await unlink(path);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return false;
    // Stored originals are read-only. On Windows that stops a delete, so make it writable and try once more.
    if (code === 'EPERM' || code === 'EACCES') {
      try {
        await chmod(path, 0o666);
        await unlink(path);
        return true;
      } catch (retry) {
        if ((retry as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw retry;
      }
    }
    throw err;
  }
}
