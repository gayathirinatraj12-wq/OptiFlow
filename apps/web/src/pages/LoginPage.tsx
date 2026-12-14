import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Loading } from '../components/states';
import { homeFor } from '../routes';
import { Icon } from '../components/Icon';

export default function LoginPage() {
  const { login, user, restoring } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [tenant, setTenant] = useState('optiflow');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (restoring) return <Loading label="Restoring session…" />;
  if (user) return <Navigate to={homeFor(user.role)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(tenant.trim(), email.trim(), password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/login' ? from : '/', { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? 'Too many attempts. Wait a few minutes and try again.'
          : err instanceof ApiError
            ? err.message
            : 'Cannot reach the server.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login card">
      <div className="login-brand">
        <Icon name="route" size={30} />
        OptiFlow
      </div>
      <h1>Sign in to OptiFlow</h1>
      <p className="muted">Access your orders, inventory, and delivery plans</p>
      <form className="form" onSubmit={submit} aria-describedby={error ? 'login-error' : undefined}>
        <label>
          Organization
          <input
            value={tenant}
            onChange={(e) => setTenant(e.target.value)}
            autoComplete="organization"
            required
          />
        </label>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {error ? (
          <div id="login-error" className="notice bad" role="alert">
            {error}
          </div>
        ) : null}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="login-hint">
        First time here? A guided tour will introduce your workspace after sign-in.
      </p>
    </main>
  );
}
