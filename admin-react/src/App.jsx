import React, { Suspense } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, Route, Router, Switch, useLocation, Link } from 'wouter';
import { AuthProvider, useAuth } from './lib/authContext';
import { ToastProvider, ErrorBoundary, Card } from './components/ui';
import { AdminShell } from './shell/AdminShell';
import { LoginGate } from './shell/LoginGate';
import { ROUTE_REGISTRY } from './shell/routeRegistry';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ModuleFallback() {
  return (
    <div className="p-8 space-y-3" aria-busy="true">
      <div className="h-8 w-48 rounded-xl bg-slate-200 animate-pulse" />
      <div className="h-36 rounded-2xl bg-slate-100 animate-pulse" />
    </div>
  );
}

function AccessDenied({ route }) {
  return (
    <Card title="Access Restricted" subtitle="D-17 Role & Permission Enforcement">
      <p className="text-sm text-slate-600">
        Your current role does not have permission to access <strong>{route.title}</strong>.
      </p>
    </Card>
  );
}

function NotFoundPage() {
  return (
    <Card title="404 — Admin Page Not Found" subtitle="The requested admin route does not exist">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Please check the URL or choose an authorized workspace from the sidebar.
        </p>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0E141B] text-white text-sm font-medium hover:bg-slate-800"
        >
          <span className="material-symbols-outlined text-[18px]">dashboard</span>
          Go to Command Centre
        </Link>
      </div>
    </Card>
  );
}

function AuthenticatedWorkspace() {
  const [location] = useLocation();
  const { hasPermission } = useAuth();

  const isAliasHome = location === '/' || location === '' || location === '/command-centre';
  const activeRoute = isAliasHome
    ? ROUTE_REGISTRY[0]
    : ROUTE_REGISTRY.find((r) => location === r.path || location.startsWith(`${r.path}/`)) || {
        id: 'not-found',
        path: location,
        group: 'Admin',
        title: 'Page Not Found',
        subtitle: 'No admin workspace matches this URL',
      };

  return (
    <AdminShell activeRoute={activeRoute}>
      <ErrorBoundary key={activeRoute.id}>
        <Suspense fallback={<ModuleFallback />}>
          <Switch>
            <Route path="/">
              <Redirect to="/dashboard" />
            </Route>
            <Route path="/command-centre">
              <Redirect to="/dashboard" />
            </Route>
            {ROUTE_REGISTRY.map((route) => {
              const PageComponent = route.component;
              return (
                <Route key={route.id} path={route.path}>
                  {() => {
                    if (!hasPermission(route.permission)) {
                      return <AccessDenied route={route} />;
                    }
                    if (!PageComponent) {
                      return <NotFoundPage />;
                    }
                    return <PageComponent />;
                  }}
                </Route>
              );
            })}
            <Route>
              {() => <NotFoundPage />}
            </Route>
          </Switch>
        </Suspense>
      </ErrorBoundary>
    </AdminShell>
  );
}

function AuthGate() {
  const { status } = useAuth();

  if (status === 'checking') {
    return (
      <div className="min-h-dvh bg-[#0E141B] flex items-center justify-center text-slate-300 text-sm gap-2">
        <span className="material-symbols-outlined animate-spin text-[#05EAF5]">progress_activity</span>
        <span>Verifying admin session...</span>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return <LoginGate />;
  }

  return <AuthenticatedWorkspace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <Router base="/admin">
            <AuthGate />
          </Router>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
