import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import type { Role, SessionUser } from '@manila/shared';
import { api, ApiError, onUnauthorized } from './api.ts';

type Session = {
  /** The signed-in person, or null when nobody is signed in. */
  user: SessionUser | null;
  /** True until the server has said whether anybody is signed in. */
  loading: boolean;
  signIn(username: string, password: string): Promise<void>;
  signOut(): Promise<void>;
};

const SESSION_KEY = ['session'] as const;
const SessionContext = createContext<Session | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: SESSION_KEY,
    queryFn: async (): Promise<SessionUser | null> => {
      try {
        return (await api.get<{ user: SessionUser }>('/api/auth/me')).user;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: Infinity,
  });

  // Forget the session and everything fetched under it. Screens then send the person to sign in.
  const endSession = useCallback(async () => {
    // Cancel first, so an answer still on its way cannot put the previous person's data back.
    await client.cancelQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
    client.setQueryData(SESSION_KEY, null);
  }, [client]);

  useEffect(() => {
    onUnauthorized(() => void endSession());
    return () => onUnauthorized(null);
  }, [endSession]);

  const signIn = useCallback(
    async (username: string, password: string) => {
      const { user } = await api.post<{ user: SessionUser }>('/api/auth/login', { username, password });
      // A "who is signed in" answer asked before sign-in must not overwrite this one when it arrives.
      await client.cancelQueries({ queryKey: SESSION_KEY });
      client.setQueryData(SESSION_KEY, user);
    },
    [client],
  );

  const signOut = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Whatever the server answered, or if it could not be reached, this browser is signed out.
    }
    await endSession();
  }, [endSession]);

  const value = useMemo<Session>(
    () => ({ user: query.data ?? null, loading: query.isPending, signIn, signOut }),
    [query.data, query.isPending, signIn, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside AuthProvider');
  return session;
}

/** Signed-out people go to sign in. People in the wrong role are told so; the server still enforces every rule. */
export function RequireRole({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, loading } = useSession();
  if (loading)
    return (
      <p className="status" role="status">
        Loading…
      </p>
    );
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) {
    return (
      <p className="status" role="alert">
        You do not have access to this page.
      </p>
    );
  }
  return <>{children}</>;
}
