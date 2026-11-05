import { it, expect } from 'vitest';
import { displayVersion } from './version.ts';

it('formats versions', () => {
  expect(displayVersion('0.3.0')).toBe('Beta 0.3.0');
  expect(displayVersion('0.1.0-beta')).toBe('Beta 0.1.0');
  expect(displayVersion('1.0.0')).toBe('1.0.0');
  expect(displayVersion('1.2.3')).toBe('1.2.3');
});
