import { z } from 'zod';

/** Names one email in the mailbox right now. Folder paths can hold "/" and more, so a MailRef travels in a query string or a body, never in a URL path. */
export type MailRef = { folder: string; uidValidity: string; uid: number };

export const MAIL_LABELS = ['invoice', 'receipt', 'other', 'junk', 'ask'] as const;
export type MailLabel = (typeof MAIL_LABELS)[number];
/** The words shown for each label (spec 6.1). */
export const MAIL_LABEL_WORDS: Record<MailLabel, string> = {
  invoice: 'Invoice',
  receipt: 'Receipt',
  other: 'Other',
  junk: 'Likely junk',
  ask: 'Ask the Accountant',
};

export type MailFolder = {
  path: string;
  name: string;
  special: 'inbox' | 'sent' | 'trash' | 'junk' | 'drafts' | null;
  total: number;
  unseen: number;
};
export type MailAttachment = { part: string; filename: string; mime: string; size: number };

export type InboxStatus = { state: 'ok' | 'not_set_up' | 'unreachable'; address: string | null; message: string | null };

/** The email's own formatting, cleaned by the server, ready for a sandboxed frame (`<iframe sandbox={sandbox} srcDoc={srcdoc}>`). */
export type EmailHtml = {
  /** A whole page: the cleaned body inside a strict content policy. Nothing in it can run code or load anything but the email's own pictures. */
  srcdoc: string;
  /** The value for the frame's `sandbox` attribute (no scripts, no same-origin). */
  sandbox: string;
  /** The same content policy that is inside `srcdoc`. */
  csp: string;
  /** How many pictures from the internet the email has and that were left out (0 once pictures are shown). */
  remotePictures: number;
  picturesShown: boolean;
};

export type TrayEmail = {
  ref: MailRef;
  key: string;
  from: { name: string | null; address: string };
  subject: string;
  receivedAt: string;
  seen: boolean;
  bulk: boolean;
  preview: string;
  attachments: MailAttachment[];
  label: MailLabel;
  labelBy: 'manila' | 'person';
  state: 'new' | 'filed' | 'waiting_to_move' | 'receipt_waiting';
  filedParts: { part: string; split: { first: number; last: number } | null }[];
};
export type TrayEmailOpen = TrayEmail & { text: string; textCut: boolean; html: EmailHtml | null };

export const INBOX_PAGE_SIZE = 50;

const mailRefFields = {
  folder: z.string().min(1).max(500),
  uidValidity: z.string().min(1).max(40),
  uid: z.coerce.number().int().min(1).max(4294967295),
};
export const emailsQuery = z.object({
  folder: mailRefFields.folder,
  page: z.coerce.number().int().min(1).max(10000).default(1),
  search: z
    .string()
    .max(100)
    .optional()
    .transform((s) => s?.trim() || undefined),
});
/** `showPictures=1` asks for this one email's pictures from the internet to be allowed. */
export const emailQuery = z.object({ ...mailRefFields, showPictures: z.enum(['0', '1']).default('0') });
export const attachmentQuery = z.object({ ...mailRefFields, part: z.string().min(1).max(50) });

/** Change one email's label. Only the email and the label travel: the server reads its key, sender and Manila's own label from the mailbox. */
export const labelBody = z.strictObject({ ref: z.object(mailRefFields), label: z.enum(MAIL_LABELS) });
