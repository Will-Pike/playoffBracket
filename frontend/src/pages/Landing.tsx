import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';

type Mode = 'login' | 'request';

export function Landing() {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'login'
          ? await api<{ message: string }>('/auth/login', { body: { email } })
          : await api<{ message: string }>('/auth/request-access', { body: { email, firstName, lastName } });
      setMessage(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const switchTo = (m: Mode) => {
    setMode(m);
    setMessage(null);
    setError(null);
  };

  return (
    <div className="auth-screen">
      <div className="card auth-card">
        <div className="auth-logo">🏈</div>
        <h1>Playoff Bracket</h1>

        {message ? (
          <>
            <p className="notice">{message}</p>
            <button className="link" onClick={() => setMessage(null)}>
              ← Back
            </button>
          </>
        ) : (
          <>
            <div className="tabs">
              <button className={mode === 'login' ? 'active' : ''} onClick={() => switchTo('login')}>
                Sign in
              </button>
              <button className={mode === 'request' ? 'active' : ''} onClick={() => switchTo('request')}>
                Request access
              </button>
            </div>

            <form onSubmit={submit} className="stack">
              {mode === 'request' && (
                <div className="row">
                  <label>
                    First name
                    <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required maxLength={50} autoComplete="given-name" />
                  </label>
                  <label>
                    Last name
                    <input value={lastName} onChange={(e) => setLastName(e.target.value)} required maxLength={50} autoComplete="family-name" />
                  </label>
                </div>
              )}
              <label>
                Email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" autoFocus />
              </label>
              {error && <p className="error">{error}</p>}
              <button className="primary" disabled={busy}>
                {busy ? 'Sending…' : mode === 'login' ? 'Email me a sign-in link' : 'Request access'}
              </button>
            </form>

            <p className="muted small">
              {mode === 'login' ? (
                <>
                  New here?{' '}
                  <button className="link" onClick={() => switchTo('request')}>
                    Request access
                  </button>{' '}
                  and an admin will approve you.
                </>
              ) : (
                'An admin will review your request. Once approved you’ll get an email with a sign-in link.'
              )}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
