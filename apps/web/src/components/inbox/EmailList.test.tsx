import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeEmail } from '../../test/inbox.ts';
import { EmailList } from './EmailList.tsx';

describe('EmailList', () => {
  it('puts each tick box inside a label that is the tap target, so a thumb can hit it', () => {
    const { seen: _s, ...email } = fakeEmail({ uid: 1, subject: 'Invoice PC-1' });
    render(
      <EmailList
        emails={[{ ...email, seen: true }]}
        ticked={new Set()}
        openKey={null}
        onTick={() => {}}
        onOpen={() => {}}
        onLabel={() => {}}
      />,
    );
    const box = screen.getByRole('checkbox', { name: /Select email/ });
    expect(box.closest('label')).toHaveClass('mail-row__tick');
  });
});
