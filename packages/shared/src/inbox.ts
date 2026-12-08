/** Names one email in the mailbox right now. Folder paths can hold "/" and more, so a MailRef travels in a query string or a body, never in a URL path. */
export type MailRef = { folder: string; uidValidity: string; uid: number };
