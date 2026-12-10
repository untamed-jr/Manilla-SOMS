import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { InboxStatus, MailFolder, MailLabel, MailRef, TrayEmail, TrayEmailOpen } from '@manila/shared';
import { api, ApiError } from './api.ts';

/** How often the tray asks the mailbox again while it is open (plan D1). */
export const TRAY_REFRESH_MS = 60_000;

/** Everything about the tray sits under 'inbox', so one call refreshes it all. */
const KEY = 'inbox';

export const refKey = (r: MailRef): string => `${r.folder}\n${r.uidValidity}\n${r.uid}`;

/** A MailRef travels in a query string, never in a path (folder names can hold "/"). */
export function refQuery(ref: MailRef, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ folder: ref.folder, uidValidity: ref.uidValidity, uid: String(ref.uid), ...extra });
  return q.toString();
}

/** The address of one attachment; the server decides how it is shown (plan D8). */
export const attachmentPath = (ref: MailRef, part: string): string => `/api/inbox/attachment?${refQuery(ref, { part })}`;

export function useInboxStatus() {
  return useQuery({
    queryKey: [KEY, 'status'],
    queryFn: () => api.get<InboxStatus>('/api/inbox/status'),
    refetchInterval: TRAY_REFRESH_MS,
  });
}

export function useFolders(enabled: boolean) {
  return useQuery({
    queryKey: [KEY, 'folders'],
    queryFn: async () => (await api.get<{ folders: MailFolder[] }>('/api/inbox/folders')).folders,
    enabled,
    refetchInterval: TRAY_REFRESH_MS,
  });
}

export type EmailPage = { total: number; page: number; pageSize: number; emails: TrayEmail[] };

export function useEmails(params: { folder: string | null; page: number; search: string }) {
  const q = new URLSearchParams({ folder: params.folder ?? '', page: String(params.page) });
  if (params.search) q.set('search', params.search);
  return useQuery({
    queryKey: [KEY, 'emails', params.folder, params.page, params.search],
    queryFn: () => api.get<EmailPage>(`/api/inbox/emails?${q.toString()}`),
    enabled: params.folder !== null,
    placeholderData: keepPreviousData,
    refetchInterval: TRAY_REFRESH_MS,
  });
}

export function useOpenEmail(ref: MailRef, showPictures: boolean) {
  return useQuery({
    queryKey: [KEY, 'email', refKey(ref), showPictures],
    queryFn: () => api.get<TrayEmailOpen>(`/api/inbox/email?${refQuery(ref, { showPictures: showPictures ? '1' : '0' })}`),
    refetchInterval: TRAY_REFRESH_MS,
  });
}

export const refreshTray = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: [KEY] });

/** The mailbox could not be reached (503), as opposed to a refusal. The tray then shows its one message with Retry (spec 6.6). */
export const isMailboxDown = (error: unknown): boolean => error instanceof ApiError && error.status === 503;

/** Changes one email's label. The chip shows the new label at once; if the server refuses, the tray is read again and shows what it has. */
export function useChangeLabel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: { ref: MailRef; label: MailLabel }) => api.post<{ email: TrayEmail }>('/api/inbox/label', v),
    onMutate: ({ ref, label }) => {
      const now = (e: TrayEmail) => (refKey(e.ref) === refKey(ref) ? { ...e, label, labelBy: 'person' as const } : e);
      client.setQueriesData<EmailPage>({ queryKey: [KEY, 'emails'] }, (page) => page && { ...page, emails: page.emails.map(now) });
      client.setQueriesData<TrayEmailOpen>({ queryKey: [KEY, 'email'] }, (open) => open && (now(open) as TrayEmailOpen));
    },
    onSettled: () => refreshTray(client),
  });
}

/** An email with attachments that are neither filed nor marked "Done with this email": Manila warns before it is moved (owner's answer 3). */
export function hasUnfiledAttachments(e: Pick<TrayEmail, 'attachments' | 'filedParts' | 'done'>): boolean {
  if (e.done || e.attachments.length === 0) return false;
  return new Set(e.filedParts.map((p) => p.part)).size < e.attachments.length;
}

/** The mail settings a filing needs. Only an Admin can read them today, so anyone else gets the defaults (a gap reported with Task 7). */
export type FilingSettings = { filedFolder: string; rehabAddress: string | null };

export async function readFilingSettings(client: QueryClient): Promise<FilingSettings> {
  try {
    const { settings } = await client.fetchQuery({
      queryKey: [KEY, 'filing-settings'],
      queryFn: () => api.get<{ settings: { mail_filed_folder?: string; rehab_forward_address?: string | null } }>('/api/settings'),
      staleTime: 0,
    });
    return { filedFolder: settings.mail_filed_folder || 'RECEIVED', rehabAddress: settings.rehab_forward_address || null };
  } catch {
    return { filedFolder: 'RECEIVED', rehabAddress: null };
  }
}
