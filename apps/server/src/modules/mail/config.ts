export type MailConfig = {
  address: string;
  user: string;
  password: string;
  imap: { host: string; port: number };
  smtp: { host: string; port: number };
};

const REQUIRED = [
  'MANILA_MAIL_ADDRESS',
  'MANILA_MAIL_USER',
  'MANILA_MAIL_PASSWORD',
  'MANILA_MAIL_IMAP_HOST',
  'MANILA_MAIL_SMTP_HOST',
] as const;
const PLAIN_PORTS = new Set([25, 143]); // never an unencrypted connection (spec 11.2)

function port(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535 || PLAIN_PORTS.has(n)) {
    throw new Error(`${name} must be the port of an encrypted connection.`);
  }
  return n;
}

/**
 * The mailbox login from the server's settings. None of the MANILA_MAIL_ names set: null (the tray says the mailbox is not
 * set up). Some set: throws naming the first missing variable, never any value. Certificates are always checked; nothing
 * read here can switch that off.
 */
export function mailConfigFromEnv(env: NodeJS.ProcessEnv): MailConfig | null {
  const any = Object.keys(env).some((k) => k.startsWith('MANILA_MAIL_') && env[k]?.trim());
  if (!any) return null;
  for (const name of REQUIRED) {
    if (!env[name]?.trim()) throw new Error(`${name} is not set. The mailbox settings on the server are incomplete.`);
  }
  return {
    address: env.MANILA_MAIL_ADDRESS!.trim(),
    user: env.MANILA_MAIL_USER!.trim(),
    password: env.MANILA_MAIL_PASSWORD!,
    imap: { host: env.MANILA_MAIL_IMAP_HOST!.trim(), port: port(env, 'MANILA_MAIL_IMAP_PORT', 993) },
    smtp: { host: env.MANILA_MAIL_SMTP_HOST!.trim(), port: port(env, 'MANILA_MAIL_SMTP_PORT', 465) },
  };
}
