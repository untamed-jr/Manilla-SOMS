import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MoneyInput } from './MoneyInput.tsx';

function Box({ creditMemo = false, initial = '', onValue }: { creditMemo?: boolean; initial?: string; onValue?: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label>
        Total
        <MoneyInput
          value={value}
          creditMemo={creditMemo}
          onValueChange={(v) => {
            onValue?.(v);
            setValue(v);
          }}
        />
      </label>
      <button type="button">Elsewhere</button>
    </>
  );
}
const box = () => screen.getByLabelText('Total') as HTMLInputElement;

describe('MoneyInput', () => {
  it.each([
    ['11', '11.00'],
    ['11.1', '11.10'],
    ['11.21', '11.21'],
    ['.5', '0.50'],
    ['1,234.5', '1,234.50'],
  ])('shows %s as %s once the person tabs away', async (typed, shown) => {
    const user = userEvent.setup();
    render(<Box />);
    await user.type(box(), typed);
    await user.tab();
    expect(box()).toHaveValue(shown);
  });

  it('does not format while typing: every keystroke leaves the text as typed', async () => {
    const seen: string[] = [];
    const user = userEvent.setup();
    render(<Box onValue={(v) => seen.push(v)} />);
    await user.type(box(), '11.1');
    expect(seen).toEqual(['1', '11', '11.', '11.1']);
    expect(box()).toHaveValue('11.1');
    expect(box()).toHaveFocus();
  });

  it('leaves an empty box empty and tells nobody', async () => {
    const onValue = vi.fn();
    const user = userEvent.setup();
    render(<Box onValue={onValue} />);
    await user.click(box());
    await user.tab();
    expect(box()).toHaveValue('');
    expect(onValue).not.toHaveBeenCalled();
  });

  it.each(['abc', '1e3', '1.234', '99999999999', '-5'])('leaves %s exactly as typed', async (typed) => {
    const onValue = vi.fn();
    const user = userEvent.setup();
    render(<Box onValue={onValue} />);
    await user.type(box(), typed);
    onValue.mockClear();
    await user.tab();
    expect(box()).toHaveValue(typed);
    expect(onValue).not.toHaveBeenCalled();
  });

  it('shows a credit memo amount below zero, typed with or without the minus', async () => {
    const user = userEvent.setup();
    render(<Box creditMemo />);
    await user.type(box(), '250');
    await user.tab();
    expect(box()).toHaveValue('-250.00');
    await user.clear(box());
    await user.type(box(), '-250');
    await user.tab();
    expect(box()).toHaveValue('-250.00');
  });

  it('never shows a minus for an ordinary amount', async () => {
    const user = userEvent.setup();
    render(<Box />);
    await user.type(box(), '250');
    await user.tab();
    expect(box()).toHaveValue('250.00');
  });

  it('keeps the text input behaviour: decimal keypad for money, plain text for a credit memo', () => {
    const { rerender } = render(<Box />);
    expect(box()).toHaveAttribute('inputmode', 'decimal');
    expect(box()).toHaveAttribute('type', 'text');
    rerender(<Box creditMemo />);
    expect(box()).toHaveAttribute('inputmode', 'text');
  });
});
