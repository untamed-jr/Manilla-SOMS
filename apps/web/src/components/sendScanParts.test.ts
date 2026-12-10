import { describe, expect, it } from 'vitest';
import { ApiError } from '../api.ts';
import { sendScanParts, type UploadPart } from './sendScanParts.ts';

const file = (n: string) => new File(['x'], n, { type: 'application/pdf' });
const two = (): UploadPart[] => [
  { file: file('Scan part 1.pdf'), uploadKey: 'key-1', scanPart: { index: 1, of: 2 } },
  { file: file('Scan part 2.pdf'), uploadKey: 'key-2', scanPart: { index: 2, of: 2 } },
];
const network = () => new ApiError('NETWORK', 'Manila could not reach the server. Check your connection and try again.', null, 0);

describe('sendScanParts', () => {
  it('sends Part 1 then Part 2, each with its own key', async () => {
    const sentKeys: string[] = [];
    await sendScanParts(two(), new Set(), async (p) => {
      sentKeys.push(p.uploadKey);
      return {};
    });
    expect(sentKeys).toEqual(['key-1', 'key-2']);
  });

  it('after Part 2 fails, says Part 1 was saved and, on the next try, sends only Part 2', async () => {
    const saved = new Set<string>();
    const parts = two();
    const attempts: string[] = [];
    let down = true;
    const sendOne = async (p: UploadPart) => {
      attempts.push(p.uploadKey);
      if (p.uploadKey === 'key-2' && down) throw network();
      return {};
    };
    await expect(sendScanParts(parts, saved, sendOne)).rejects.toThrow(
      'Part 1 was saved. Part 2 was not saved: Manila could not reach the server. Check your connection and try again.',
    );
    down = false;
    await sendScanParts(parts, saved, sendOne);
    expect(attempts).toEqual(['key-1', 'key-2', 'key-2']);
  });

  it('sends Part 1 again with its key when its reply was lost', async () => {
    const saved = new Set<string>();
    const parts = two();
    const attempts: string[] = [];
    let lost = true;
    const sendOne = async (p: UploadPart) => {
      attempts.push(p.uploadKey);
      if (p.uploadKey === 'key-1' && lost) throw network();
      return {};
    };
    await expect(sendScanParts(parts, saved, sendOne)).rejects.toThrow(
      'Manila could not reach the server. Check your connection and try again.',
    );
    lost = false;
    await sendScanParts(parts, saved, sendOne);
    expect(attempts).toEqual(['key-1', 'key-1', 'key-2']);
  });

  it('lets a question through unchanged, and does not send Part 1 again after the answer', async () => {
    const saved = new Set<string>();
    const parts = two();
    const attempts: string[] = [];
    let asked = false;
    const sendOne = async (p: UploadPart) => {
      attempts.push(p.uploadKey);
      if (p.uploadKey === 'key-2' && !asked) {
        asked = true;
        throw new ApiError('FOLDER_ARCHIVED', 'This folder is archived.', null, 409);
      }
      return {};
    };
    const first = await sendScanParts(parts, saved, sendOne).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ApiError);
    expect((first as ApiError).code).toBe('FOLDER_ARCHIVED');
    await sendScanParts(parts, saved, sendOne);
    expect(attempts).toEqual(['key-1', 'key-2', 'key-2']);
  });

  it('says it was already saved only when every part came back as already saved', async () => {
    expect((await sendScanParts(two(), new Set(), async () => ({ alreadySaved: true }))).alreadySaved).toBe(true);
    let n = 0;
    expect((await sendScanParts(two(), new Set(), async () => (++n === 1 ? { alreadySaved: true } : {}))).alreadySaved).toBe(false);
  });
});
