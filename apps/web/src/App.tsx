import { useEffect, useRef } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, RequireRole } from './auth.tsx';
import { AppBar } from './components/AppBar.tsx';
import { Footer } from './components/Footer.tsx';
import { Drawer } from './pages/Drawer.tsx';
import { Folder } from './pages/Folder.tsx';
import { Home } from './pages/Home.tsx';
import { Login } from './pages/Login.tsx';
import { OpenBills } from './pages/OpenBills.tsx';
import { Placeholder } from './pages/Placeholder.tsx';
import { usePageTitle } from './usePageTitle.ts';

function NotFound() {
  usePageTitle('Page not found');
  return <p className="status">That page does not exist.</p>;
}

/** Screens that a later step builds, behind the role that may open them. */
const COMING = [
  { path: '/trash', title: 'Trash', roles: ['admin', 'filer'] },
  { path: '/users', title: 'Users', roles: ['admin'] },
  { path: '/audit', title: 'Audit trail', roles: ['admin'] },
] as const;

export function App() {
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const first = useRef(true);
  // Moving to another screen puts the keyboard and screen reader at the top of the new page.
  useEffect(() => {
    if (first.current) first.current = false;
    else main.current?.focus();
  }, [pathname]);

  return (
    <AuthProvider>
      <div className="page">
        <a
          href="#main"
          className="skip-link"
          onClick={(e) => {
            e.preventDefault();
            main.current?.focus();
          }}
        >
          Skip to main content
        </a>
        <AppBar />
        <main id="main" ref={main} tabIndex={-1} className="main">
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<RequireRole><Home /></RequireRole>} />
            <Route path="/years/:year" element={<RequireRole><Drawer /></RequireRole>} />
            <Route path="/folders/:id" element={<RequireRole><Folder /></RequireRole>} />
            <Route path="/open-bills" element={<RequireRole><OpenBills /></RequireRole>} />
            {COMING.map((p) => (
              <Route
                key={p.path}
                path={p.path}
                element={
                  <RequireRole roles={'roles' in p ? [...p.roles] : undefined}>
                    <Placeholder title={p.title} />
                  </RequireRole>
                }
              />
            ))}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <Footer />
      </div>
    </AuthProvider>
  );
}
