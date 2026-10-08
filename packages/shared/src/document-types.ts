// Kept apart from schemas.ts (which pulls in Zod) so the screens can use these without bundling the validation library.

export const DOCUMENT_TYPES = ['invoice', 'receipt', 'credit_memo', 'misc'] as const;
/** `misc` is the stored name of an other document; every screen and message says "Other document". */
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Suggested answers to "What is it?" while typing; any text is allowed. */
export const OTHER_DOCUMENT_SUGGESTIONS = ['W-9', 'Contract', 'Statement', 'Misc'] as const;
