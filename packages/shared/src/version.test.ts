import { it, expect } from 'vitest';
import { displayVersion } from './version.ts';

it('formats versions', () => {
  expect(displayVersion('0.3.0')).toBe('Beta 0.3.0');
  expect(displayVersion('0.1.0-beta')).toBe('Beta 0.1.0');
  expect(displayVersion('1.0.0')).toBe('1.0.0');
  expect(displayVersion('1.2.3')).toBe('1.2.3');
});

it('shows the numbered betas and release candidates of the launch version (owner\'s rules, VERSIONING.md)', () => {
  expect(displayVersion('1.0.0-beta.1')).toBe('1.0 Beta 1');
  expect(displayVersion('1.0.0-beta.12')).toBe('1.0 Beta 12');
  expect(displayVersion('1.0.0-beta.2.1')).toBe('1.0 Beta 2.1');
  expect(displayVersion('1.0.0-rc.1')).toBe('1.0 Release candidate 1');
  expect(displayVersion('2.0.0-beta.3')).toBe('2.0 Beta 3');
});
