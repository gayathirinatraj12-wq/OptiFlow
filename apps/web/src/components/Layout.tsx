import { Suspense, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../hooks/useRealtime';
import { appRoutes } from '../routes';
import { Loading } from './states';
import { Icon } from './Icon';
import { ProductTour } from './ProductTour';

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const live = useRealtime();
  const location = useLocation();
  const roleLabel = user?.role.replaceAll('_', ' ').toLowerCase() ?? '';
  const roleTitle = roleLabel.replace(/\b\w/g, (letter) => letter.toUpperCase());
  const roleSuffix = roleLabel.split(' ').at(-1) ?? '';
  const displayName = user
    ? user.name.replace(new RegExp(`\\s+${roleSuffix}$`, 'i'), '').trim() || user.name
    : '';
  const links = appRoutes.filter((r) => r.label && user && r.roles.includes(user.role));
  const section =
    links.find((r) => r.path !== '/' && location.pathname.startsWith(r.path))?.label ??
    (location.pathname.startsWith('/plans/') ? 'Planning' : 'Overview');
  const iconFor = (path: string) =>
    path === '/' ? 'overview' : path.slice(1).replace('my-trips', 'fleet');
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link className="brand" to="/">
          <span className="brand-symbol">
            <Icon name="route" size={25} />
          </span>
          <span>
            OptiFlow<small>Logistics workspace</small>
          </span>
        </Link>
        <div className="workspace-label">Workspace</div>
        <nav aria-label="Main">
          {links.map((r) => (
            <NavLink key={r.path} to={r.path} end={r.path === '/'} data-tour={r.path}>
              <Icon name={iconFor(r.path)} />
              <span>{r.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-note">
          <span>
            {user?.role.replaceAll('_', ' ').toLowerCase()}
            <small>Delivery operations</small>
          </span>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <span aria-hidden="true">/</span>
            <strong>{section}</strong>
          </div>
          <div className="session">
            <span
              className={`live ${live ? 'on' : ''}`}
              title={live ? 'Live updates connected' : 'Live updates offline'}
            >
              ●
            </span>
            <span className="live-label">{live ? 'Live updates' : 'Connecting'}</span>
            <details className="account-menu">
              <summary className="account-menu-trigger" aria-label={`Open ${displayName}'s account menu`}>
                <span className="avatar" aria-hidden="true">
                  {displayName.slice(0, 1)}
                </span>
              </summary>
              <div className="account-popover">
                <div className="account-identity">
                  <strong>{displayName}</strong>
                  <span>{roleTitle}</span>
                </div>
                <button
                  type="button"
                  className="account-sign-out"
                  onClick={async () => {
                    await logout();
                    navigate('/login');
                  }}
                >
                  <Icon name="logout" size={16} />
                  Sign out
                </button>
              </div>
            </details>
          </div>
        </header>
        <main id="main" className="content">
          <Suspense fallback={<Loading />}>
            <div key={location.pathname} className="route-transition">
              {children}
            </div>
          </Suspense>
        </main>
        <footer className="workspace-footer">
          <span>OptiFlow</span>
          <span>All delivery times are UTC</span>
        </footer>
      </div>
      <ProductTour key={`${user?.tenantId}:${user?.id}:${user?.role}`} />
    </div>
  );
}
