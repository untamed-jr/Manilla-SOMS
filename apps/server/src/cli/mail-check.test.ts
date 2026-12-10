import { describe, expect, it } from 'vitest';
import { mailCheck } from './mail-check.ts';

describe('mailCheck', () => {
  it('says the mailbox is not set up when nothing is configured', async () => {
    expect((await mailCheck({}))[0]).toMatch(/not set up/);
  });

  it('names a missing setting and no value', async () => {
    const lines = await mailCheck({ MANILA_MAIL_USER: 'secret-user@example.com' });
    expect(lines.join('\n')).toContain('MANILA_MAIL_ADDRESS');
    expect(lines.join('\n')).not.toContain('secret-user');
  });

  it('reports a failed connection without any detail from the login', async () => {
    const lines = await mailCheck({
      MANILA_MAIL_ADDRESS: 'a@example.com',
      MANILA_MAIL_USER: 'secret-user',
      MANILA_MAIL_PASSWORD: 'secret-pass',
      MANILA_MAIL_IMAP_HOST: 'localhost',
      MANILA_MAIL_IMAP_PORT: '1',
      MANILA_MAIL_SMTP_HOST: 'localhost',
    });
    expect(lines).toEqual(['Signed in: no (The mailbox could not be reached.)']);
  });
});
