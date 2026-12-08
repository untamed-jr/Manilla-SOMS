import { describe, expect, it } from 'vitest';
import { messageKey } from './message-key.ts';

const base = { from: 'a@x.example', date: '2026-12-01T10:00:00.000Z', subject: 'Hi', size: 10 };

describe('messageKey', () => {
  it('ignores the brackets and the letter case of the Message-ID', () => {
    expect(messageKey({ ...base, messageId: '<ABC@x.example>' })).toBe('abc@x.example');
    expect(messageKey({ ...base, messageId: 'abc@x.example' })).toBe('abc@x.example');
  });
  it('gives a stable h: key when there is no Message-ID, and a different one for a different email', () => {
    const a = messageKey({ ...base, messageId: null });
    expect(a).toMatch(/^h:[0-9a-f]{64}$/);
    expect(messageKey({ ...base, messageId: '' })).toBe(a);
    expect(messageKey({ ...base, messageId: null, subject: 'Other' })).not.toBe(a);
  });
  it('does not use a Message-ID longer than 250 characters', () => {
    expect(messageKey({ ...base, messageId: `<${'a'.repeat(251)}@x.example>` })).toMatch(/^h:/);
  });
});
