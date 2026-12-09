import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Amount } from './Amount.tsx';

const spoken = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('*'))
    .filter((n) => n.childElementCount === 0 && !n.closest('[aria-hidden="true"]'))
    .map((n) => n.textContent)
    .join('');

describe('Amount', () => {
  it('shows a credit with a minus sign, and says "credit of" to a screen reader instead', () => {
    const { container } = render(
      <p>
        <Amount cents={-12500} />
      </p>,
    );
    expect(container.textContent).toContain('-$125.00');
    expect(container.querySelector('[aria-hidden="true"]')).toHaveTextContent('-$125.00');
    expect(container.querySelector('.sr-only')).toHaveTextContent('credit of $125.00');
    expect(spoken(container.firstElementChild as HTMLElement)).toBe('credit of $125.00');
  });

  it('shows an amount of zero or above as it is', () => {
    const { container } = render(
      <p>
        <Amount cents={421050} /> <Amount cents={0} />
      </p>,
    );
    expect(container.textContent).toBe('$4,210.50 $0.00');
    expect(container.querySelector('.sr-only, [aria-hidden]')).toBeNull();
  });

  it('shows a plain note for an amount that is not whole cents', () => {
    const { container } = render(
      <p>
        <Amount cents={-1.5} />
      </p>,
    );
    expect(container.textContent).toBe('Amount unavailable');
  });
});
