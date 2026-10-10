import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebouncedValue } from './useDebouncedValue.ts';

describe('useDebouncedValue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('passes a value on only after it has stayed the same for the delay', () => {
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 150), { initialProps: { v: '' } });
    expect(result.current).toBe('');
    rerender({ v: 'a' });
    act(() => void vi.advanceTimersByTime(149));
    expect(result.current).toBe('');
    // Another keystroke restarts the wait.
    rerender({ v: 'al' });
    act(() => void vi.advanceTimersByTime(149));
    expect(result.current).toBe('');
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current).toBe('al');
  });
});
