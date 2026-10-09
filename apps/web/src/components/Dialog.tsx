import { useEffect, useId, useRef, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

type Props = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** What gets focus on opening. Defaults to the first control inside. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** True while a request is running: Escape does not close the dialog, so no work is left running behind it. */
  locked?: boolean;
  /** When given, a file dropped anywhere on the dialog (or its backdrop) is handed to this. Without it the dialog takes no drops. */
  onFileDrop?: (file: File) => void;
};

/**
 * A modal dialog. Focus moves into it, Tab stays inside it, Escape closes it, and focus goes back to the control
 * that was focused when it opened (or to the main area if that control is gone).
 */
export function Dialog({ title, onClose, children, initialFocus, locked = false, onFileDrop }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (initialFocus?.current ?? box.current?.querySelector<HTMLElement>(FOCUSABLE) ?? box.current)?.focus();
    const body = document.body;
    const scroll = body.style.overflow;
    body.style.overflow = 'hidden';
    // Focus that lands outside the dialog (a click behind it, say) is pulled back in.
    const pullBack = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) box.current.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    };
    document.addEventListener('focusin', pullBack);
    return () => {
      document.removeEventListener('focusin', pullBack);
      body.style.overflow = scroll;
      if (opener?.isConnected) opener.focus();
      else document.getElementById('main')?.focus();
    };
    // Runs once, when the dialog opens and closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (!lockedRef.current) onCloseRef.current();
      return;
    }
    if (e.key !== 'Tab') return;
    const controls = Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    // Focus on the dialog itself (not a control in it): Tab enters at the start, Shift+Tab at the end.
    if (document.activeElement === box.current) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // Without these the browser would open a dropped file in place of Manila.
  const dropProps = onFileDrop
    ? {
        onDragOver: (e: DragEvent) => e.preventDefault(),
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          // The page behind (a folder takes drops too) must not also react.
          e.stopPropagation();
          const dropped = e.dataTransfer.files[0];
          if (dropped) onFileDrop(dropped);
        },
      }
    : {};
  return createPortal(
    <div className="dialog-backdrop" {...dropProps}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="dialog" onKeyDown={onKeyDown}>
        <h2 id={titleId} className="dialog__title">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
