import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { mailConfigFromEnv } from './config.ts';

const full = {
  MANILA_MAIL_ADDRESS: 'accounting@example.com',
  MANILA_MAIL_USER: 'accounting@example.com',
  MANILA_MAIL_PASSWORD: 'pw-for-tests-only',
  MANILA_MAIL_IMAP_HOST: 'mail.example.com',
  MANILA_MAIL_SMTP_HOST: 'mail.example.com',
};

describe('mailConfigFromEnv', () => {
  it('gives null when nothing is set', () => {
    expect(mailConfigFromEnv({})).toBeNull();
    expect(mailConfigFromEnv({ MANILA_MAIL_USER: '  ' })).toBeNull();
  });

  it('reads a full set with the encrypted default ports', () => {
    expect(mailConfigFromEnv(full)).toEqual({
      address: 'accounting@example.com',
      user: 'accounting@example.com',
      password: 'pw-for-tests-only',
      imap: { host: 'mail.example.com', port: 993 },
      smtp: { host: 'mail.example.com', port: 465 },
    });
    expect(mailConfigFromEnv({ ...full, MANILA_MAIL_SMTP_PORT: '587' })?.smtp.port).toBe(587);
  });

  it('names the missing variable and never a value', () => {
    for (const name of Object.keys(full)) {
      const env: Record<string, string> = { ...full };
      delete env[name];
      let message = '';
      try {
        mailConfigFromEnv(env);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toContain(name);
      for (const value of Object.values(full)) expect(message).not.toContain(value);
    }
  });

  it('refuses ports of unencrypted connections', () => {
    expect(() => mailConfigFromEnv({ ...full, MANILA_MAIL_IMAP_PORT: '143' })).toThrow('MANILA_MAIL_IMAP_PORT');
    expect(() => mailConfigFromEnv({ ...full, MANILA_MAIL_SMTP_PORT: '25' })).toThrow('MANILA_MAIL_SMTP_PORT');
    expect(() => mailConfigFromEnv({ ...full, MANILA_MAIL_IMAP_PORT: 'abc' })).toThrow('MANILA_MAIL_IMAP_PORT');
  });

  it('has no way to switch certificate checking off', () => {
    const config = mailConfigFromEnv({
      ...full,
      MANILA_MAIL_INSECURE_TLS: '1',
      MANILA_MAIL_TLS_INSECURE: 'true',
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
    });
    expect(JSON.stringify(config)).not.toMatch(/insecure|reject/i);
  });

  it('treats the .env.example template, copied as it is, as "not set up" and not as incomplete', () => {
    const template = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    expect(mailConfigFromEnv(parseEnv(template))).toBeNull();
  });
});
