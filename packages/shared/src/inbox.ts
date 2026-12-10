import { z } from 'zod';
import type { UploadResult } from './api-types.ts';
import { uploadMeta } from './schemas.ts';

/** Names one email in the mailbox right now. Folder paths can hold "/" and more, so a MailRef travels in a query string or a body, never in a URL path. */
export type MailRef = { folder: string; uidValidity: string; uid: number };

// The labels and page size live in their own file, free of Zod, so the screens can use them without pulling every request schema into the main script.
export { MAIL_LABELS, MAIL_LABEL_WORDS, type MailLabel } from './mail-labels.ts';
import { MAIL_LABELS, type MailLabel } from './mail-labels.ts';

export type MailFolder = {
  path: string;
  name: string;
  special: 'inbox' | 'sent' | 'trash' | 'junk' | 'drafts' | null;
  total: number;
  unseen: number;
};
export type MailAttachment = { part: string; filename: string; mime: string; size: number };

export type InboxStatus = {
  state: 'ok' | 'not_set_up' | 'unreachable';
  address: string | null;
  message: string | null;
  /** The address invoices for rehab are forwarded to, or null when none is set. Filers need it too, so it travels here (settings are Admin-only). */
  rehabAddress: string | null;
  /** The mailbox folder an email is moved to after filing. */
  filedFolder: string;
};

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
  /** A person pressed "Done with this email": attachments not filed are not needed (owner's answer 3). */
  done: boolean;
  filedParts: { part: string; split: { first: number; last: number } | null }[];
  /** The attachments (part ids) the server counts as filed: every page of each is filed. The screen shows this and does not work it out. */
  filedAttachments: string[];
};
export type TrayEmailOpen = TrayEmail & { text: string; textCut: boolean; html: EmailHtml | null };

export { INBOX_PAGE_SIZE } from './mail-labels.ts';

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

const mailRefBody = z.strictObject({
  folder: mailRefFields.folder,
  uidValidity: mailRefFields.uidValidity,
  uid: z.number().int().min(1).max(4294967295),
});
/** An attachment's part id, or `body` for the email itself saved as a PDF (spec 6.3). */
export const emailPart = z.string().min(1).max(50);

/** Read an attachment (or the email itself) the way Add document reads a chosen file. */
export const readFromEmailBody = z.strictObject({ ref: mailRefBody, part: emailPart });

/**
 * File an attachment (or the email itself) from the tray. The details are Add document's; an upload key, a source and a scan
 * part belong to uploads and are refused here: repeat protection comes from the email itself (plan D5).
 */
export const fileFromEmailInput = z.strictObject({
  ref: mailRefBody,
  part: emailPart,
  meta: uploadMeta.refine(
    (m) => m.uploadKey === undefined && m.source === undefined && !(m.kind === 'misc' && m.scanPart),
    'An upload key, a source or a scan part is not used when filing from an email.',
  ),
});
export type FileFromEmailInput = z.infer<typeof fileFromEmailInput>;

/** One email: for running its owed move now, or for "Done with this email". */
export const emailRefBody = z.strictObject({ ref: mailRefBody });

/** What happened to the email after a filing: moved to the filed folder, waiting for the mailbox, or staying where it is. */
export type EmailAfterFiling = 'moved' | 'waiting_to_move' | 'stays';

/** How many of the email's attachments are filed (or the email itself, when it has none), so the screen can say what is left. */
export type AttachmentsFiled = { filed: number; total: number };

export type FileFromEmailResult = UploadResult & { email: EmailAfterFiling; attachments: AttachmentsFiled };

/** The most emails one move or delete may name. */
export const MAIL_ACTION_MAX_EMAILS = 100;
const mailRefs = z.array(mailRefBody).min(1).max(MAIL_ACTION_MAX_EMAILS);

/** Move emails to a mail folder (spec 6.5). */
export const moveEmailsBody = z.strictObject({ refs: mailRefs, to: z.string().min(1).max(500) });
/** Delete emails (spec 6.5): into the mailbox's deleted items, or, only from there, for good. */
export const deleteEmailsBody = z.strictObject({ refs: mailRefs, permanently: z.boolean() });
/** Forward one email to any address (spec 6.5). */
export const forwardEmailBody = z.strictObject({ ref: mailRefBody, to: z.email().max(254) });
/** Forward an invoice to the rehab address, which is an Admin setting and never travels with the request (spec 6.4). */
export const forwardRehabBody = z.strictObject({ documentId: z.uuid() });

/** How many emails the action was done to, and how many it was not (stale, or the mailbox did not answer). */
export type MailActionResult = { done: number; notDone: number };
