import { useEffect, useId, useRef, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { isTouchFirst } from '../touch.ts';

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** How many dialogs hold the page still. The page is locked when the first opens and let go when the last closes, in any order. */
let openDialogs = 0;
let heldOverflow = { root: '', body: '' };
function holdPage() {
  if (openDialogs++ === 0) {
    heldOverflow = { root: document.documentElement.style.overflow, body: document.body.style.overflow };
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
}
function releasePage() {
  if (--openDialogs === 0) {
    document.documentElement.style.overflow = heldOverflow.root;
    document.body.style.overflow = heldOverflow.body;
  }
}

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
  const backdrop = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // On a phone, focusing a text box would open the keyboard over the dialog as it appears. Focus the dialog itself
    // (its title is read out) and let the person tap the box they want. An explicit choice of where to start still wins.
    const start = initialFocus?.current ?? (isTouchFirst() ? box.current : box.current?.querySelector<HTMLElement>(FOCUSABLE));
    (start ?? box.current)?.focus();
    // The page behind stays still: neither the page nor the body scrolls, and a finger dragging on the dark area (or on
    // a sheet with nothing to scroll) would only pull the page behind along, so that drag is cancelled.
    holdPage();
    const stopDrag = (e: TouchEvent) => {
      // Two fingers are a pinch to zoom, which a person may always do.
      if (e.touches.length > 1) return;
      const sheet = box.current;
      const scrollsInside = sheet !== null && sheet.contains(e.target as Node) && sheet.scrollHeight > sheet.clientHeight;
      if (!scrollsInside && e.cancelable) e.preventDefault();
    };
    const shade = backdrop.current;
    shade?.addEventListener('touchmove', stopDrag, { passive: false });
    // The sheet follows the part of the screen the on-screen keyboard leaves free, so Save stays in sight.
    const vv = window.visualViewport;
    let lastHeight = vv?.height ?? 0;
    const follow = () => {
      if (!vv || !shade) return;
      shade.style.setProperty('--dialog-viewport-height', `${vv.height}px`);
      shade.style.setProperty('--dialog-viewport-top', `${vv.offsetTop}px`);
      // The screen got smaller (the keyboard opened): keep the box being typed in in sight.
      if (vv.height < lastHeight) {
        const typing = document.activeElement;
        if (typing instanceof HTMLElement && box.current?.contains(typing) && typing.matches('input, select, textarea')) {
          typing.scrollIntoView?.({ block: 'nearest' });
        }
      }
      lastHeight = vv.height;
    };
    follow();
    vv?.addEventListener('resize', follow);
    vv?.addEventListener('scroll', follow);
    // Focus that lands outside the dialog (a click behind it, say) is pulled back in.
    const pullBack = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) box.current.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    };
    document.addEventListener('focusin', pullBack);
    return () => {
      document.removeEventListener('focusin', pullBack);
      vv?.removeEventListener('resize', follow);
      vv?.removeEventListener('scroll', follow);
      shade?.removeEventListener('touchmove', stopDrag);
      releasePage();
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
    <div ref={backdrop} className="dialog-backdrop" {...dropProps}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="dialog" onKeyDown={onKeyDown}>
        <h2 id={titleId} className="dialog__title">
          {title}
        </h2>
        <div className="dialog__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
