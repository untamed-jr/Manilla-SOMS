import type { Role } from './roles.ts';
import type { DocumentDto } from './schemas.ts';

/** Who is signed in, as the server reports it from sign-in and /api/auth/me. */
export type SessionUser = { id: string; displayName: string; role: Role };

/** One drawer of the cabinet, as GET /api/years reports it. */
export type YearSummary = { year: number; status: 'open' | 'closed'; folderCount: number };

/** One folder in a drawer's list, and what creating, renaming or archiving a folder sends back. */
export type FolderListItem = {
  id: string;
  title: string;
  vendorId: string | null;
  itemCount: number;
  /** The newest document date in the folder (YYYY-MM-DD), or null when it holds none. */
  lastFiledOn: string | null;
  archived: boolean;
};

/** One folder with the year it sits in, as GET /api/folders/:id reports it. */
export type FolderDetail = Omit<FolderListItem, 'lastFiledOn'> & { year: number };

/** What every failed API call sends back: { error: { code, message, details } }. */
export type ApiErrorBody = { error: { code: string; message: string; details: unknown } };

/** What POST /api/documents answers. `alreadySaved` is true when the upload key already had a document: nothing new was saved. */
export type UploadResult = { document: DocumentDto; alreadySaved?: true };
