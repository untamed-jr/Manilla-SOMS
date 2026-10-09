import { NavLink } from 'react-router-dom';
import type { Role } from '@manila/shared';
import { useSession } from '../auth.tsx';
import { PRODUCT_NAME } from '../config.ts';
import { useOpenBillsCount } from '../openBills.ts';

type NavItem = { to: string; label: string; roles?: Role[]; end?: boolean };

// Links only decide what to show. The server refuses anything a role may not do.
const NAV: NavItem[] = [
  { to: '/', label: 'Home', end: true },
  { to: '/open-bills', label: 'Open Bills' },
  { to: '/trash', label: 'Trash', roles: ['admin', 'filer'] },
  { to: '/users', label: 'Users', roles: ['admin'] },
  { to: '/audit', label: 'Audit', roles: ['admin'] },
];

export function AppBar() {
  const { user, signOut } = useSession();
  // A viewer sees the link only once the server has said Open Bills is allowed for them.
  const openBills = useOpenBillsCount(user?.role === 'viewer');
  const showOpenBills = user?.role !== 'viewer' || openBills.isSuccess;
  return (
    <header className="app-bar">
      <NavLink to="/" className="app-bar__name">{PRODUCT_NAME}</NavLink>
      {user && (
        <>
          <nav aria-label="Main" className="app-bar__nav">
            {NAV.filter((item) => (item.to === '/open-bills' ? showOpenBills : !item.roles || item.roles.includes(user.role))).map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className="app-bar__link">{item.label}</NavLink>
            ))}
          </nav>
          <div className="app-bar__user">
            <span className="app-bar__who">{user.displayName}</span>
            <button type="button" className="button button--quiet" onClick={() => void signOut()}>Sign out</button>
          </div>
        </>
      )}
    </header>
  );
}
