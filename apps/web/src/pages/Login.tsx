import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { ApiError } from '../api.ts';
import { useSession } from '../auth.tsx';
import { usePageTitle } from '../usePageTitle.ts';
import { Logo } from '../components/Logo.tsx';
import { PRODUCT_NAME } from '../config.ts';
import { isAppleSafari, isStandalone } from '../standalone.ts';

export function Login() {
  const { user, signIn } = useSession();
  usePageTitle('Sign in');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await signIn(username, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      setSubmitting(false);
    }
  }

  return (
    <form className="card login" onSubmit={(e) => void submit(e)}>
      <Logo size={56} />
      <h1>Sign in</h1>
      <p className="muted">Welcome to {PRODUCT_NAME}.</p>
      {error && (
        <p role="alert" className="message message--error">
          {error}
        </p>
      )}
      <label className="field">
        <span>Username</span>
        <input
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button type="submit" className="button" disabled={submitting}>
        {submitting ? 'Signing in…' : 'Sign in'}
      </button>
      {isAppleSafari() && !isStandalone() && (
        <p className="muted login__tip">
          Tip: add {PRODUCT_NAME} to your Home Screen to open it like an app. In Safari, tap the Share button, then Add to Home Screen.
        </p>
      )}
    </form>
  );
}
