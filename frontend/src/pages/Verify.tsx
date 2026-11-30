import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { PublicUser } from '@bracket/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../hooks';

/**
 * Landing page for magic links. Signing in takes one click rather than happening on page load,
 * because some email providers "pre-click" links to scan them, which would use up the
 * single-use token before the user ever sees it.
 */
export function Verify() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : 'This sign-in link is missing its token.');

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const { user } = await api<{ user: PublicUser }>('/auth/verify', { body: { token } });
      setUser(user);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="card auth-card">
        <div className="auth-logo">🏈</div>
        <h1>Welcome back</h1>
        {error ? (
          <>
            <p className="error">{error}</p>
            <button className="primary" onClick={() => navigate('/', { replace: true })}>
              Get a new link
            </button>
          </>
        ) : (
          <button className="primary big" onClick={signIn} disabled={busy} autoFocus>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        )}
      </div>
    </div>
  );
}
