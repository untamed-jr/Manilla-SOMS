import { useEffect, useState } from 'react';

/** The same width the stylesheet uses for the phone layout. */
const PHONE = '(max-width: 719px)';

const asked = (): MediaQueryList | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null;

/** Whether the screen is phone-sized right now. False where the browser cannot be asked (jsdom has no matchMedia). */
export function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(() => asked()?.matches ?? false);
  useEffect(() => {
    const query = asked();
    if (!query) return;
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return phone;
}
