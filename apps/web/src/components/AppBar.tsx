import { useEffect, useId, useRef, useState } from 'react';
import { Logo } from './Logo.tsx';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import type { Role } from '@manila/shared';
import { useSession } from '../auth.tsx';
import { PRODUCT_NAME } from '../config.ts';
import { useOpenBillsCount } from '../openBills.ts';
import { hasEarlierPageInApp, isStandalone } from '../standalone.ts';

type NavItem = { to: string; label: string; roles?: Role[]; end?: boolean };

// Links only decide what to show. The server refuses anything a role may not do.
const NAV: NavItem[] = [
  { to: '/', label: 'Home', end: true },
  { to: '/open-bills', label: 'Open Bills' },
  { to: '/inbox', label: 'Inbox', roles: ['admin', 'filer'] },
  { to: '/trash', label: 'Trash', roles: ['admin', 'filer'] },
  { to: '/users', label: 'Users', roles: ['admin'] },
  { to: '/audit', label: 'Audit', roles: ['admin'] },
];

export function AppBar() {
  const { user, signOut } = useSession();
  // A viewer sees the link only once the server has said Open Bills is allowed for them.
  const openBills = useOpenBillsCount(user?.role === 'viewer');
  const showOpenBills = user?.role !== 'viewer' || openBills.isSuccess;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // The full-screen iPhone app has no browser bar, so Back is here: on every page except Home and Sign in.
  const showBack = isStandalone() && pathname !== '/' && pathname !== '/login';
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Opening the Menu puts focus on its first link, so a keyboard or screen reader starts inside it.
  useEffect(() => {
    if (open) panel.current?.querySelector('a')?.focus();
  }, [open]);

  // Escape and a tap outside close the Menu. Only listening while it is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      menuButton.current?.focus();
    };
    const onPress = (e: Event) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPress);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
    };
  }, [open]);

  return (
    <header className="app-bar" ref={bar}>
      {showBack && (
        // Back through Manila's own pages; with none before this one (opened from a link, or after leaving the app), Home.
        <button
          type="button"
          className="button button--quiet app-bar__back"
          onClick={() => (hasEarlierPageInApp() ? navigate(-1) : navigate('/', { replace: true }))}
        >
          <span aria-hidden="true" className="app-bar__chevron">
            ‹
          </span>{' '}
          Back
        </button>
      )}
      <NavLink to="/" className="app-bar__name">
        <Logo size={26} />
        {PRODUCT_NAME}
      </NavLink>
      {user && (
        <>
          <button
            type="button"
            ref={menuButton}
            className="button button--quiet app-bar__menu"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((was) => !was)}
          >
            Menu
          </button>
          {/* One set of links. Below 720 px the stylesheet shows it as a panel under the bar, only while the Menu is open. */}
          <div
            id={panelId}
            ref={panel}
            className="app-bar__panel"
            data-open={open}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('a')) setOpen(false);
            }}
          >
            <nav aria-label="Main" className="app-bar__nav">
              {NAV.filter((item) => (item.to === '/open-bills' ? showOpenBills : !item.roles || item.roles.includes(user.role))).map(
                (item) => (
                  <NavLink key={item.to} to={item.to} end={item.end} className="app-bar__link">
                    {item.label}
                  </NavLink>
                ),
              )}
            </nav>
            <div className="app-bar__user">
              <span className="app-bar__who">{user.displayName}</span>
              <button type="button" className="button button--quiet" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </>
      )}
    </header>
  );
}
