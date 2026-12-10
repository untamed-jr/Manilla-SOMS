import { useEffect, useId, useRef, useState } from 'react';

type Props = {
  folderTitle: string;
  archived: boolean;
  /** Archive or Restore. Allowed in a closed year too. */
  canEdit: boolean;
  /** Rename. Needs an open year. */
  canRename: boolean;
  /** Delete. */
  canDelete: boolean;
  onRename: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
};

/** The button on a folder that opens its list of things to do. Shows only what the person may do; the server still decides. */
export function FolderMenu({ folderTitle, archived, canEdit, canRename, canDelete, onRename, onToggleArchive, onDelete }: Props) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  // A folder near the top edge of a phone: bring the list fully into view (it opens upwards). jsdom cannot scroll.
  useEffect(() => {
    if (open) list.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  if (!canEdit && !canDelete) return null;
  // Focus goes back to the menu button first, so a dialog the choice opens hands focus back to it when it closes.
  const choose = (action: () => void) => () => {
    setOpen(false);
    trigger.current?.focus();
    action();
  };
  return (
    <div
      ref={wrapper}
      className="folder-menu"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="folder-menu__button"
        aria-label={`Options for ${folderTitle}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div id={listId} ref={list} className="folder-menu__list">
          {canEdit && canRename && (
            <button type="button" className="folder-menu__item" onClick={choose(onRename)}>
              Rename
            </button>
          )}
          {canEdit && (
            <button type="button" className="folder-menu__item" onClick={choose(onToggleArchive)}>
              {archived ? 'Restore' : 'Archive'}
            </button>
          )}
          {canDelete && (
            <button type="button" className="folder-menu__item" onClick={choose(onDelete)}>
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}
