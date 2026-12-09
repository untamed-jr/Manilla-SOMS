import { describe, expect, it } from 'vitest';
import { Slots } from './slots.ts';

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Slots: only a few heavy jobs at once, and nobody waits forever', () => {
  it('runs at most `size` jobs at once and hands a freed slot to the next in line', async () => {
    const slots = new Slots(2, 1000, 'busy');
    let running = 0;
    let most = 0;
    const job = async () => {
      running++;
      most = Math.max(most, running);
      await later(30);
      running--;
      return 'done';
    };
    expect(await Promise.all([1, 2, 3, 4, 5].map(() => slots.run(job)))).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(most).toBe(2);
  });

  it('refuses with SERVICE_BUSY when the wait is too long, and keeps working afterwards', async () => {
    const slots = new Slots(1, 50, 'Manila is busy.');
    const long = slots.run(() => later(300));
    const t0 = performance.now();
    await expect(slots.run(async () => 'never')).rejects.toMatchObject({ code: 'SERVICE_BUSY', message: 'Manila is busy.' });
    expect(performance.now() - t0).toBeLessThan(250);
    await long;
    expect(await slots.run(async () => 'next')).toBe('next');
  });

  it('frees the slot when a job fails', async () => {
    const slots = new Slots(1, 1000, 'busy');
    await expect(
      slots.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await slots.run(async () => 'ok')).toBe('ok');
  });

  it('never lets more than `size` run, also after a waiter gave up and a slot was handed over', async () => {
    const slots = new Slots(1, 40, 'busy');
    let running = 0;
    let most = 0;
    const job = (ms: number) => async () => {
      running++;
      most = Math.max(most, running);
      await later(ms);
      running--;
    };
    const first = slots.run(job(150));
    await expect(slots.run(job(10))).rejects.toMatchObject({ code: 'SERVICE_BUSY' }); // gave up while waiting
    await first;
    // The slot is free again: exactly one of these runs at a time.
    const slow = new Slots(1, 1000, 'busy');
    await Promise.all([slow.run(job(30)), slow.run(job(30)), slow.run(job(30))]);
    // A newcomer arriving just after a slot was handed to a waiter must wait too.
    const a = slow.run(job(50));
    const b = slow.run(job(50));
    await a;
    const d = slow.run(job(10));
    await Promise.all([b, d]);
    await Promise.all([slots.run(job(20)), slots.run(job(20)).catch(() => undefined)]);
    expect(most).toBe(1);
  });
});
