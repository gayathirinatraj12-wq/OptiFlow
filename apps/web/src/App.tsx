import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { RequireRole } from './components/RequireRole';
import { Empty } from './components/states';
import LoginPage from './pages/LoginPage';
import { appRoutes, homeFor } from './routes';

export function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      {appRoutes.map(({ path, roles, component: Page }) => (
        <Route
          key={path}
          path={path}
          element={
            // The home route redirects roles without an overview to their own landing page.
            <RequireRole roles={path === '/' ? undefined : roles}>
              {path === '/' && user && !roles.includes(user.role) ? (
                <Navigate to={homeFor(user.role)} replace />
              ) : (
                <Layout>
                  <Page />
                </Layout>
              )}
            </RequireRole>
          }
        />
      ))}
      <Route
        path="*"
        element={
          <RequireRole>
            <Layout>
              <Empty title="Page not found." />
            </Layout>
          </RequireRole>
        }
      />
    </Routes>
  );
}
