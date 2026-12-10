import { useEffect, useRef } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, RequireRole } from './auth.tsx';
import { AppBar } from './components/AppBar.tsx';
import { Footer } from './components/Footer.tsx';
import { Drawer } from './pages/Drawer.tsx';
import { Folder } from './pages/Folder.tsx';
import { Home } from './pages/Home.tsx';
import { Inbox } from './pages/Inbox.tsx';
import { Login } from './pages/Login.tsx';
import { OpenBills } from './pages/OpenBills.tsx';
import { Audit } from './pages/Audit.tsx';
import { Trash } from './pages/Trash.tsx';
import { Users } from './pages/Users.tsx';
import { usePageTitle } from './usePageTitle.ts';

function NotFound() {
  usePageTitle('Page not found');
  return <p className="status">That page does not exist.</p>;
}

export function App() {
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const first = useRef(true);
  // Moving to another screen puts the keyboard and screen reader at the top of the new page, and the page itself too:
  // focus() alone would scroll the page to the main area and clip the top of the demo banner.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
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
            <Route
              path="/"
              element={
                <RequireRole>
                  <Home />
                </RequireRole>
              }
            />
            <Route
              path="/years/:year"
              element={
                <RequireRole>
                  <Drawer />
                </RequireRole>
              }
            />
            <Route
              path="/folders/:id"
              element={
                <RequireRole>
                  <Folder />
                </RequireRole>
              }
            />
            <Route
              path="/open-bills"
              element={
                <RequireRole>
                  <OpenBills />
                </RequireRole>
              }
            />
            <Route
              path="/inbox"
              element={
                <RequireRole roles={['admin', 'filer']}>
                  <Inbox />
                </RequireRole>
              }
            />
            <Route
              path="/trash"
              element={
                <RequireRole roles={['admin', 'filer']}>
                  <Trash />
                </RequireRole>
              }
            />
            <Route
              path="/users"
              element={
                <RequireRole roles={['admin']}>
                  <Users />
                </RequireRole>
              }
            />
            <Route
              path="/audit"
              element={
                <RequireRole roles={['admin']}>
                  <Audit />
                </RequireRole>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <Footer />
      </div>
    </AuthProvider>
  );
}
