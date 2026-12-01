import { useState, type FormEvent } from 'react';
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useNavigate,
  useParams,
} from 'react-router';
import type { Role } from '@certiflow/shared';
import { Alert, Button, Field, Page, Skeleton } from '../components/index.js';
import { AdminCredentials } from '../features/credentials/AdminCredentials.js';
import { Wallet } from '../features/credentials/Wallet.js';
import { ApiError } from './api.js';
import { SessionProvider, useSession } from './session.js';

const NAV: Partial<Record<Role, [label: string, path: string][]>> = {
  learner: [
    ['My learning', 'learn'],
    ['My credentials', 'learn/credentials'],
  ],
  tenant_admin: [
    ['Workspace', 'admin'],
    ['Credentials', 'admin/credentials'],
  ],
};

/** Where each role lands. Instructors have no v1 interface (R17). */
const HOME: Record<Role, string> = {
  learner: 'learn',
  tenant_admin: 'admin',
  super_admin: 'platform',
  instructor: 'login',
};

function Login() {
  const { api, base, state } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (state.status === 'signed-in')
    return <Navigate to={`${base}/${HOME[state.user.role]}`} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api.login(String(form.get('email')), String(form.get('password')));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto mt-16 max-w-sm p-6">
      <title>Sign in · CertiFlow</title>
      <h1 className="mb-6 text-2xl font-semibold">Sign in</h1>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <Button type="submit" busy={busy}>
          Sign in
        </Button>
      </form>
    </main>
  );
}

function Shell({ role }: { role: Role }) {
  const { api, base } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const signOut = () =>
    api.logout().then(
      () => navigate(`${base}/login`),
      (e: unknown) => setError(e instanceof ApiError ? e.message : 'Could not sign out.'),
    );
  return (
    <>
      <header className="flex items-center justify-between bg-brand px-6 py-3 text-on-brand">
        <span className="font-semibold">CertiFlow</span>
        <nav aria-label="Main" className="flex gap-4">
          {(NAV[role] ?? []).map(([label, path]) => (
            <NavLink
              key={path}
              to={`${base}/${path}`}
              end
              className="underline aria-[current=page]:font-semibold"
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <button type="button" className="underline" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      {error && <Alert>{error}</Alert>}
      <Outlet />
    </>
  );
}

/** Convenience only. The API enforces the same rule on every request. */
function RequireRole({ role }: { role: Role }) {
  const { state, base } = useSession();
  if (state.status !== 'signed-in') return <Navigate to={`${base}/login`} replace />;
  if (state.user.role !== role) return <Navigate to={`${base}/${HOME[state.user.role]}`} replace />;
  return <Shell role={role} />;
}

function Ready() {
  const { state } = useSession();
  if (state.status === 'loading') return <Skeleton label="Loading" />;
  if (state.status === 'error') {
    return (
      <Page title="Cannot connect">
        <Button onClick={state.retry}>Try again</Button>
      </Page>
    );
  }
  return <Outlet />;
}

function Workspace() {
  const { slug } = useParams();
  const base = slug ? `/t/${slug}` : '';
  return (
    <SessionProvider key={base} base={base}>
      <Ready />
    </SessionProvider>
  );
}

// Stories replace these home pages with theirs.
const pages = (
  <>
    <Route index element={<Navigate to="login" replace />} />
    <Route path="login" element={<Login />} />
    <Route element={<RequireRole role="learner" />}>
      <Route path="learn" element={<Page title="My learning" />} />
      <Route path="learn/credentials" element={<Wallet />} />
    </Route>
    <Route element={<RequireRole role="tenant_admin" />}>
      <Route path="admin" element={<Page title="Workspace" />} />
      <Route path="admin/credentials" element={<AdminCredentials />} />
    </Route>
    <Route element={<RequireRole role="super_admin" />}>
      <Route path="platform" element={<Page title="Platform" />} />
    </Route>
  </>
);

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/t/:slug" element={<Workspace />}>
          {pages}
        </Route>
        <Route path="/" element={<Workspace />}>
          {pages}
        </Route>
        <Route path="*" element={<Page title="Page not found" />} />
      </Routes>
    </BrowserRouter>
  );
}
