import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setTouchFirst } from '../touch.ts';
import { Dialog } from './Dialog.tsx';

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open it
      </button>
      {open && (
        <Dialog title="Pick one" onClose={() => setOpen(false)}>
          <label>
            Name <input />
          </label>
          <button type="button">First</button>
          <button type="button">Last</button>
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('is a labelled modal dialog that takes focus, keeps Tab inside, and gives focus back on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open it' });
    await user.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Pick one' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();

    // Tab goes round inside the dialog, in both directions.
    await user.tab();
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('locks page scrolling while open and restores it on close', async () => {
    const user = userEvent.setup();
    document.body.style.overflow = 'auto';
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Open it' }));
    expect(document.body.style.overflow).toBe('hidden');
    await user.keyboard('{Escape}');
    expect(document.body.style.overflow).toBe('auto');
    document.body.style.overflow = '';
  });

  it('pulls focus back in when it lands outside, and Tab from the dialog itself enters it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open it' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog');
    act(() => opener.focus());
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    act(() => dialog.focus());
    expect(dialog).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    act(() => dialog.focus());
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
  });
});

describe('Dialog locked', () => {
  it('ignores Escape while locked and closes on Escape once unlocked', async () => {
    const user = userEvent.setup();
    let closed = 0;
    const { rerender } = render(
      <Dialog title="Busy" locked onClose={() => closed++}>
        <button type="button">Go</button>
      </Dialog>,
    );
    await user.keyboard('{Escape}');
    expect(closed).toBe(0);
    rerender(
      <Dialog title="Busy" onClose={() => closed++}>
        <button type="button">Go</button>
      </Dialog>,
    );
    await user.keyboard('{Escape}');
    expect(closed).toBe(1);
  });
});

/** A stand-in for window.visualViewport: the part of the screen not covered by the on-screen keyboard. */
function fakeVisualViewport(height: number, offsetTop = 0) {
  const vv = Object.assign(new EventTarget(), { height, offsetTop, width: 390 });
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  return {
    set(next: { height: number; offsetTop?: number }) {
      vv.height = next.height;
      vv.offsetTop = next.offsetTop ?? 0;
      act(() => {
        vv.dispatchEvent(new Event('resize'));
      });
    },
    scroll(offsetTop: number) {
      vv.offsetTop = offsetTop;
      act(() => {
        vv.dispatchEvent(new Event('scroll'));
      });
    },
    listeners: () => vv,
  };
}

describe('Dialog on a phone', () => {
  afterEach(() => {
    setTouchFirst(null);
    Reflect.deleteProperty(window, 'visualViewport');
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  });
  const backdrop = () => screen.getByRole('dialog').parentElement!;

  it('follows the visible screen height while the keyboard is open, and its top when the screen scrolls', async () => {
    const vv = fakeVisualViewport(800);
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <label>
          Name <input />
        </label>
      </Dialog>,
    );
    expect(backdrop().style.getPropertyValue('--dialog-viewport-height')).toBe('800px');
    vv.set({ height: 400 });
    expect(backdrop().style.getPropertyValue('--dialog-viewport-height')).toBe('400px');
    vv.scroll(120);
    expect(backdrop().style.getPropertyValue('--dialog-viewport-top')).toBe('120px');
    vv.set({ height: 800 });
    expect(backdrop().style.getPropertyValue('--dialog-viewport-height')).toBe('800px');
  });

  it('works where there is no visualViewport, and stops listening when it closes', () => {
    const { unmount } = render(
      <Dialog title="Plain" onClose={() => {}}>
        <input aria-label="Name" />
      </Dialog>,
    );
    expect(backdrop().style.getPropertyValue('--dialog-viewport-height')).toBe('');
    unmount();
    const vv = fakeVisualViewport(600);
    const remove = vi.spyOn(vv.listeners(), 'removeEventListener');
    const again = render(
      <Dialog title="Plain" onClose={() => {}}>
        <input aria-label="Name" />
      </Dialog>,
    );
    again.unmount();
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function));
  });

  it('scrolls the box being typed in into view when the screen shrinks', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const vv = fakeVisualViewport(800);
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <label>
          Name <input />
        </label>
        <button type="button">Go</button>
      </Dialog>,
    );
    const box = screen.getByRole('textbox', { name: 'Name' });
    act(() => box.focus());
    scrolled.mockClear();
    vv.set({ height: 400 });
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0]).toBe(box);
    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
    // Growing back (the keyboard closing) does not scroll anything.
    vv.set({ height: 800 });
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('does not scroll to a button when the screen shrinks', () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const vv = fakeVisualViewport(800);
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <button type="button">Go</button>
      </Dialog>,
    );
    act(() => screen.getByRole('button', { name: 'Go' }).focus());
    vv.set({ height: 400 });
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('focuses the dialog itself, not a text box, on a touch-first device', () => {
    setTouchFirst(true);
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <label>
          Name <input />
        </label>
      </Dialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Pick one' })).toHaveFocus();
  });

  it('still lets a dialog choose where focus starts on a touch-first device', () => {
    setTouchFirst(true);
    function Choose() {
      const ref = useRef<HTMLButtonElement>(null);
      return (
        <Dialog title="Sure?" onClose={() => {}} initialFocus={ref}>
          <button type="button">Yes</button>
          <button ref={ref} type="button">
            No
          </button>
        </Dialog>
      );
    }
    render(<Choose />);
    expect(screen.getByRole('button', { name: 'No' })).toHaveFocus();
  });

  it('focuses the first control on a computer, as before', () => {
    setTouchFirst(false);
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <label>
          Name <input />
        </label>
      </Dialog>,
    );
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  });

  it('holds the page still behind it: the page and body do not scroll, and a drag outside the sheet is cancelled', () => {
    document.documentElement.style.overflow = 'scroll';
    const { unmount } = render(
      <Dialog title="Pick one" onClose={() => {}}>
        <input aria-label="Name" />
      </Dialog>,
    );
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
    // A finger dragging on the dark area would pull the page behind along (the rubber band on an iPhone).
    const drag = Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: [{}] });
    backdrop().dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
    unmount();
    expect(document.documentElement.style.overflow).toBe('scroll');
  });

  it('lets a two-finger pinch go ahead, so a person can zoom in on a dialog', () => {
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <input aria-label="Name" />
      </Dialog>,
    );
    const sheet = screen.getByRole('dialog');
    Object.defineProperty(sheet, 'scrollHeight', { value: 300, configurable: true });
    Object.defineProperty(sheet, 'clientHeight', { value: 300, configurable: true });
    for (const target of [backdrop(), screen.getByLabelText('Name')]) {
      const pinch = Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: [{}, {}] });
      target.dispatchEvent(pinch);
      expect(pinch.defaultPrevented).toBe(false);
    }
    // One finger on the same sheet is still cancelled.
    const drag = Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: [{}] });
    screen.getByLabelText('Name').dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
  });

  it('keeps the page held while any dialog is open, whatever order they close in', () => {
    document.documentElement.style.overflow = 'scroll';
    document.body.style.overflow = 'auto';
    function Two({ first, second }: { first: boolean; second: boolean }) {
      return (
        <>
          {first && (
            <Dialog title="First" onClose={() => {}}>
              <input aria-label="A" />
            </Dialog>
          )}
          {second && (
            <Dialog title="Second" onClose={() => {}}>
              <input aria-label="B" />
            </Dialog>
          )}
        </>
      );
    }
    const { rerender } = render(<Two first second={false} />);
    rerender(<Two first second />);
    // The first one opened closes first: the page must stay held for the second.
    rerender(<Two first={false} second />);
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
    rerender(<Two first={false} second={false} />);
    expect(document.documentElement.style.overflow).toBe('scroll');
    expect(document.body.style.overflow).toBe('auto');
  });

  it('lets a drag inside a sheet that has more to scroll go ahead', () => {
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <input aria-label="Name" />
      </Dialog>,
    );
    const sheet = screen.getByRole('dialog');
    Object.defineProperty(sheet, 'scrollHeight', { value: 900, configurable: true });
    Object.defineProperty(sheet, 'clientHeight', { value: 500, configurable: true });
    const drag = Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: [{}] });
    screen.getByLabelText('Name').dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(false);
  });

  it('cancels a drag inside a sheet that has nothing to scroll, which would only move the page', () => {
    render(
      <Dialog title="Pick one" onClose={() => {}}>
        <input aria-label="Name" />
      </Dialog>,
    );
    const sheet = screen.getByRole('dialog');
    Object.defineProperty(sheet, 'scrollHeight', { value: 300, configurable: true });
    Object.defineProperty(sheet, 'clientHeight', { value: 300, configurable: true });
    const drag = Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: [{}] });
    screen.getByLabelText('Name').dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
  });
});
