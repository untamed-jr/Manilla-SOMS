import { pathToFileURL } from 'node:url';
import { mailConfigFromEnv } from '../modules/mail/config.ts';
import { ImapConnector } from '../modules/mail/imap.ts';
import { MailUnavailable } from '../modules/mail/connector.ts';

/** Connects with the server's mail settings and says what it found. Counts and yes/no only: never a name, address or subject. */
export async function mailCheck(env: NodeJS.ProcessEnv): Promise<string[]> {
  let config;
  try {
    config = mailConfigFromEnv(env);
  } catch (e) {
    return [(e as Error).message];
  }
  if (!config) return ['The mailbox is not set up: none of the MANILA_MAIL_ settings are present.'];
  const mail = new ImapConnector(config);
  try {
    const folders = await mail.folders();
    const inbox = folders.find((f) => f.special === 'inbox');
    const yes = (b: boolean) => (b ? 'yes' : 'no');
    return [
      'Signed in: yes',
      `Folders: ${folders.length}`,
      `Emails in Inbox: ${inbox?.total ?? 0}`,
      `RECEIVED folder found: ${yes(folders.some((f) => f.name === 'RECEIVED'))}`,
      `Sent folder found: ${yes(folders.some((f) => f.special === 'sent'))}`,
      `Deleted-items folder found: ${yes(folders.some((f) => f.special === 'trash'))}`,
    ];
  } catch (e) {
    return [`Signed in: no (${e instanceof MailUnavailable ? e.message : 'unexpected problem'})`];
  } finally {
    await mail.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log((await mailCheck(process.env)).join('\n'));
}
