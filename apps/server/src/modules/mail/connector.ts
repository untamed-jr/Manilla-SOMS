import type { MailAttachment, MailFolder, MailRef } from '@manila/shared';

export type { MailAttachment, MailFolder, MailRef };

export type MailSummary = {
  ref: MailRef;
  key: string;
  from: { name: string | null; address: string };
  to: string[];
  subject: string;
  receivedAt: string;
  seen: boolean;
  bulk: boolean;
  preview: string;
  attachments: MailAttachment[];
};
/** A picture inside the email that its HTML names as `cid:<cid>`. Read like an attachment (`attachment(ref, part)`), never listed as one. */
export type MailInlineImage = { cid: string; part: string; mime: string; size: number };
/** `html` is the email's HTML part exactly as sent (null when it has none); it is untrusted and must be cleaned before anyone shows it. */
export type MailMessage = MailSummary & { text: string; textCut: boolean; html: string | null; inline: MailInlineImage[] };
/** A body part read as a file: its name, type and decoded bytes. */
export type MailPart = { filename: string; mime: string; bytes: Buffer };
export type OutgoingMail = {
  to: string;
  subject: string;
  text: string;
  attachments: { filename: string; mime: string; bytes: Buffer }[];
  saveToSent: boolean;
};

/**
 * The only way the rest of Manila talks to the mailbox. `null` and `false` mean "the email or part is not there"
 * (a stale `uidValidity` included); nothing is ever done to a different email than the one named.
 * Reading (`list`, `open`, `attachment`, `find`) never changes the mailbox, the read marker included.
 */
export interface MailConnector {
  folders(): Promise<MailFolder[]>;
  list(folder: string, o: { offset: number; limit: number; search?: string }): Promise<{ total: number; messages: MailSummary[] }>;
  open(ref: MailRef): Promise<MailMessage | null>;
  attachment(ref: MailRef, part: string): Promise<{ filename: string; mime: string; bytes: Buffer } | 'too_large' | null>;
  /**
   * Several parts of one email in one mailbox session. A part that is not there (or an email that is gone) is left out of the answer;
   * one bigger than `maxBytes` answers `too_large`, decided from the email's structure before anything is downloaded.
   */
  attachments(ref: MailRef, parts: string[], maxBytes: number): Promise<Map<string, MailPart | 'too_large'>>;
  find(folder: string, key: string): Promise<MailRef | null>;
  /** Person-triggered: marks the email read (Manila does this only when it files the email). */
  markSeen(ref: MailRef): Promise<boolean>;
  move(ref: MailRef, toFolder: string): Promise<boolean>;
  remove(ref: MailRef, o: { permanently: boolean }): Promise<boolean>;
  send(mail: OutgoingMail): Promise<void>;
  close(): Promise<void>;
}

export type MailUnavailableKind = 'connect' | 'sign_in' | 'certificate' | 'timeout' | 'refused';

const MESSAGES: Record<MailUnavailableKind, string> = {
  connect: 'The mailbox could not be reached.',
  sign_in: 'The mailbox did not accept the login.',
  certificate: 'The mailbox server could not be verified.',
  timeout: 'The mailbox did not answer in time.',
  refused: 'The mailbox refused the request.',
};

/** Fixed text per kind: never the library's message, the server's reply, the user name or the password. */
export class MailUnavailable extends Error {
  constructor(readonly kind: MailUnavailableKind) {
    super(MESSAGES[kind]);
    this.name = 'MailUnavailable';
  }
}
