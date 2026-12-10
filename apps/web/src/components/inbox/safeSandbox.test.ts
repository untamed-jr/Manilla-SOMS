import { describe, expect, it } from 'vitest';
import { safeSandbox } from './EmailView.tsx';

describe('safeSandbox', () => {
  it('keeps the two safe permissions', () => {
    expect(safeSandbox('allow-popups allow-popups-to-escape-sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
  });
  it.each([
    'allow-scripts',
    'allow-same-origin',
    'allow-forms allow-modals',
    'allow-top-navigation allow-top-navigation-by-user-activation',
    '',
  ])('falls back to the safe value when the server sends only %j', (sent) => {
    expect(safeSandbox(sent)).toBe('allow-popups allow-popups-to-escape-sandbox');
  });
  it('strips everything unsafe from a mixed value', () => {
    expect(safeSandbox('allow-scripts allow-popups allow-same-origin allow-forms allow-modals')).toBe('allow-popups');
  });
});
