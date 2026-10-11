import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTouchFirst, setTouchFirst } from './touch.ts';

afterEach(() => {
  setTouchFirst(null);
  vi.unstubAllGlobals();
});

describe('isTouchFirst', () => {
  it('is false where the browser cannot be asked (jsdom has no matchMedia)', () => {
    expect(window.matchMedia).toBeUndefined();
    expect(isTouchFirst()).toBe(false);
  });

  it('asks the browser whether the main pointer is a finger', () => {
    const ask = vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' }));
    vi.stubGlobal('matchMedia', ask);
    expect(isTouchFirst()).toBe(true);
    expect(ask).toHaveBeenCalledWith('(pointer: coarse)');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    expect(isTouchFirst()).toBe(false);
  });

  it('can be set by a test or the demo, and goes back to asking the browser with null', () => {
    setTouchFirst(true);
    expect(isTouchFirst()).toBe(true);
    setTouchFirst(false);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(isTouchFirst()).toBe(false);
    setTouchFirst(null);
    expect(isTouchFirst()).toBe(true);
  });

  it('is false, not an error, when the browser throws', () => {
    vi.stubGlobal('matchMedia', () => {
      throw new Error('no');
    });
    expect(isTouchFirst()).toBe(false);
  });
});
