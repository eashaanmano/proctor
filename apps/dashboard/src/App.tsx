import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Shell } from './components/Shell';
import { Toasts } from './components/Toasts';
import { Link, Notice } from './components/ui';
import { api, ApiError, onUnauthorized } from './lib/api';
import { startLive, stopLive } from './lib/live';
import { match, useLocation } from './lib/router';
import { ApprovalsScreen } from './screens/Approvals';
import { CallDetailScreen } from './screens/CallDetail';
import { LedgerScreen } from './screens/Ledger';
import { LiveScreen } from './screens/Live';
import { PolicyScreen } from './screens/Policy';
import { ReplayScreen } from './screens/Replay';
import { ReportsScreen } from './screens/Reports';
import { SessionsScreen } from './screens/Sessions';
import { SignIn } from './screens/SignIn';

type Auth = { state: 'checking' } | { state: 'out' } | { state: 'in'; name: string } | { state: 'down'; message: string };

export function App() {
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });

  useEffect(() => {
    // A token in the link means "sign in with this"; don't let an older session swallow it.
    if (/(?:^#|&)token=/.test(location.hash)) {
      setAuth({ state: 'out' });
      return;
    }
    api
      .me()
      .then((me) => setAuth({ state: 'in', name: me.name }))
      .catch((err: unknown) =>
        setAuth(err instanceof ApiError && err.status === 0 ? { state: 'down', message: err.message } : { state: 'out' }),
      );
  }, []);

  useEffect(() => onUnauthorized(() => setAuth({ state: 'out' })), []);

  useEffect(() => {
    if (auth.state !== 'in') return;
    startLive().catch(() => undefined);
    return () => stopLive();
  }, [auth.state]);

  if (auth.state === 'checking') return <div className="boot" aria-busy="true" />;
  if (auth.state === 'down')
    return (
      <main className="signin">
        <Notice tone="danger">{auth.message}</Notice>
      </main>
    );
  if (auth.state === 'out') return <SignIn onSignedIn={(name) => setAuth({ state: 'in', name })} />;

  return (
    <>
      <Shell
        user={auth.name}
        onSignOut={() => {
          void api.signOut().finally(() => setAuth({ state: 'out' }));
        }}
      >
        <RoutesWithBoundary />
      </Shell>
      <Toasts />
    </>
  );
}

function RoutesWithBoundary() {
  const { path } = useLocation();
  return (
    <ErrorBoundary key={path}>
      <Routes />
    </ErrorBoundary>
  );
}

function Routes() {
  const { path } = useLocation();
  let params: Record<string, string> | null;
  if (path === '/') return <LiveScreen />;
  if (path === '/approvals') return <ApprovalsScreen />;
  if ((params = match('/calls/:id', path))) return <CallDetailScreen key={params.id} id={params.id!} />;
  if (path === '/sessions') return <SessionsScreen />;
  if ((params = match('/sessions/:id', path))) return <ReplayScreen key={params.id} id={params.id!} />;
  if (path === '/policy') return <PolicyScreen />;
  if (path === '/ledger') return <LedgerScreen />;
  if (path === '/reports') return <ReportsScreen />;
  return (
    <div className="screen">
      <Notice action={<Link to="/">Go to Live</Link>}>There’s no page at {path}.</Notice>
    </div>
  );
}
