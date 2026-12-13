import { Suspense, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../hooks/useRealtime';
import { appRoutes } from '../routes';
import { Loading } from './states';

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const live = useRealtime();
  const links = appRoutes.filter((r) => r.label && user && r.roles.includes(user.role));
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <span className="brand">OptiFlow</span>
        <nav aria-label="Main">
          {links.map((r) => (
            <NavLink key={r.path} to={r.path} end={r.path === '/'}>
              {r.label}
            </NavLink>
          ))}
        </nav>
        <div className="session">
          <span className={`live ${live ? 'on' : ''}`} title={live ? 'Live updates connected' : 'Live updates offline'}>
            ●
          </span>
          <span>
            {user?.name} · {user?.role.replace('_', ' ').toLowerCase()}
          </span>
          <button
            type="button"
            className="link"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <main id="main" className="content">
        <Suspense fallback={<Loading />}>{children}</Suspense>
      </main>
    </div>
  );
}
