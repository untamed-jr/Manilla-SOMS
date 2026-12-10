// The tray's labels and page size. Kept free of Zod and of anything that runs on import, like messages.ts, so the web
// app's main script does not have to carry the request schemas (apps/web/src/build.test.ts keeps it small).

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

/** Emails per page in the tray. */
export const INBOX_PAGE_SIZE = 50;
