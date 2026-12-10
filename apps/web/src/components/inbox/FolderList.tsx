import type { MailFolder } from '@manila/shared';

/** Inbox first, then RECEIVED, then the rest A to Z (spec 6, plan Task 6). */
export function orderFolders(folders: MailFolder[]): MailFolder[] {
  const rank = (f: MailFolder) => (f.special === 'inbox' ? 0 : f.name.toUpperCase() === 'RECEIVED' ? 1 : 2);
  return [...folders].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

const unreadText = (f: MailFolder) => (f.unseen > 0 ? `${f.unseen} unread` : '');

type Props = { folders: MailFolder[]; current: string | null; onChoose: (path: string) => void };

/** The folders down the left on a computer, each with its unread count. */
export function FolderList({ folders, current, onChoose }: Props) {
  return (
    <nav aria-label="Mail folders" className="mail-folders">
      <ul>
        {orderFolders(folders).map((f) => (
          <li key={f.path}>
            <button
              type="button"
              className="mail-folder"
              aria-current={f.path === current ? 'true' : undefined}
              aria-label={f.unseen > 0 ? `${f.name}, ${unreadText(f)}` : f.name}
              onClick={() => onChoose(f.path)}
            >
              <span>{f.name}</span>
              {f.unseen > 0 && (
                <span className="mail-folder__count" aria-hidden="true">
                  {f.unseen}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The same folders as a picker at the top, on a phone. */
export function FolderSelect({ folders, current, onChoose }: Props) {
  return (
    <label className="field mail-folder-select">
      <span>Mail folder</span>
      <select value={current ?? ''} onChange={(e) => onChoose(e.target.value)}>
        {orderFolders(folders).map((f) => (
          <option key={f.path} value={f.path}>
            {f.unseen > 0 ? `${f.name} (${unreadText(f)})` : f.name}
          </option>
        ))}
      </select>
    </label>
  );
}
