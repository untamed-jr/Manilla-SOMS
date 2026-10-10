import type { FocusEvent, InputHTMLAttributes } from 'react';
import { formatMoneyText } from '../format.ts';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  /** What is typed, in dollars. Kept as text so a half-typed amount is never changed under the person's fingers. */
  value: string;
  /** Told the new text: on every keystroke, and once more with the tidied text when the person leaves the box. */
  onValueChange: (text: string) => void;
  /** A credit memo amount, which is always below zero ("250" is shown as "-250.00"). */
  creditMemo?: boolean;
};

/**
 * The one dollar-amount box. It tidies what was typed ("11" becomes "11.00") only when the person leaves it, never
 * while typing. An empty or invalid entry is left as typed, so the form's usual message appears.
 */
export function MoneyInput({ value, onValueChange, creditMemo = false, onBlur, ...rest }: Props) {
  const leave = (e: FocusEvent<HTMLInputElement>) => {
    const tidy = formatMoneyText(e.target.value, creditMemo);
    if (tidy !== e.target.value) onValueChange(tidy);
    onBlur?.(e);
  };
  return (
    <input
      autoComplete="off"
      {...rest}
      type="text"
      inputMode={creditMemo ? 'text' : 'decimal'}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      onBlur={leave}
    />
  );
}
