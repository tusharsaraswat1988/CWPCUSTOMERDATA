import React, { Suspense, useEffect, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, Route, Router, Switch, useLocation, Link } from 'wouter';
import { AuthProvider, useAuth } from './lib/authContext';
import { DensityProvider } from './lib/densityContext';
import { ThemeProvider } from './lib/themeContext';
import { ToastProvider, ErrorBoundary, Card, AppIcon, LoadingState } from './components/ui';
import { AdminShell } from './shell/AdminShell';
import { LoginGate } from './shell/LoginGate';
import { IdleWarningBanner } from './components/SessionLockModal';
import { ROUTE_REGISTRY, preloadRouteModule } from './shell/routeRegistry';

const AiMobileApprovalPage = React.lazy(() => import('./modules/ai/AiMobileApprovalPage'));
const AiMobileBatchApprovalPage = React.lazy(() => import('./modules/ai/AiMobileBatchApprovalPage'));

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 409, 422]);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 0,
      gcTime: 10 * 60_000,
      retry: (failureCount, error) => {
        if (failureCount >= 1) return false;
        const status = Number(error?.status || 0);
        if (NON_RETRYABLE_STATUSES.has(status)) return false;
        return true;
      },
      refetchOnWindowFocus: false,
    },
  },
});

function ModuleFallback() {
  return <LoadingState rows={5} label="Loading workspace module..." />;
}

function AccessDenied({ route }) {
  return (
    <Card title="Access Restricted" subtitle="Permission Required">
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
          <AppIcon name="dashboard" size={18} />
          Go to Command Centre
        </Link>
      </div>
    </Card>
  );
}

const LEGACY_REDIRECTS = {
  '/': '/dashboard',
  '/command-centre': '/dashboard',
  '/analytics': '/reports',
  '/services': '/catalogue',
  '/enquiries': '/leads',
  '/workforce': '/staff',
};

function AuthenticatedWorkspace() {
  const [location] = useLocation();
  const { hasPermission } = useAuth();

  // Dedicated lightweight mobile-first owner batch approval screen (no full dashboard shell)
  const mobileBatchMatch = String(location || '').match(/^\/approve-batch\/([0-9a-f-]{36})$/i);
  if (mobileBatchMatch) {
    if (!hasPermission('admin.users.manage')) {
      return (
        <div className="min-h-dvh bg-slate-50 p-4 flex items-center justify-center">
          <AccessDenied route={{ title: 'Owner Batch Approval' }} />
        </div>
      );
    }
    return (
      <ErrorBoundary key="mobile-batch-approval">
        <Suspense fallback={<ModuleFallback />}>
          <AiMobileBatchApprovalPage batchId={mobileBatchMatch[1]} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // Dedicated lightweight mobile-first owner approval screen (no full dashboard shell)
  const mobileApproveMatch = String(location || '').match(/^\/approve\/([0-9a-f-]{36})$/i);
  if (mobileApproveMatch) {
    if (!hasPermission('admin.users.manage')) {
      return (
        <div className="min-h-dvh bg-slate-50 p-4 flex items-center justify-center">
          <AccessDenied route={{ title: 'Owner Approval' }} />
        </div>
      );
    }
    return (
      <ErrorBoundary key="mobile-approval">
        <Suspense fallback={<ModuleFallback />}>
          <AiMobileApprovalPage operationId={mobileApproveMatch[1]} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  const normalizedLoc = location === '' ? '/' : location;
  const redirectTarget = LEGACY_REDIRECTS[normalizedLoc];
  const resolvedPath = redirectTarget || normalizedLoc;
  const activeRoute =
    ROUTE_REGISTRY.find((r) => resolvedPath === r.path || resolvedPath.startsWith(`${r.path}/`)) || {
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
            {Object.entries(LEGACY_REDIRECTS).map(([from, to]) => (
              <Route key={from} path={from}>
                <Redirect to={to} />
              </Route>
            ))}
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
  const { authState, status, user } = useAuth();
  const prevUserKeyRef = useRef(user?.username || null);

  useEffect(() => {
    const currentUserKey = user?.username || null;
    if (authState !== 'authenticated' || (prevUserKeyRef.current && prevUserKeyRef.current !== currentUserKey)) {
      queryClient.cancelQueries().catch(() => {});
      queryClient.clear();
    }
    prevUserKeyRef.current = currentUserKey;
  }, [authState, user?.username]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      preloadRouteModule(window.location.pathname);
    }
  }, []);

  if (authState === 'initializing' || status === 'checking') {
    return (
      <div className="min-h-dvh bg-[#0E141B] flex items-center justify-center text-slate-300 text-sm gap-2">
        <AppIcon name="progress_activity" size={18} className="animate-spin text-[#05EAF5]" />
        <span>Verifying admin session...</span>
      </div>
    );
  }

  if (authState !== 'authenticated') {
    return <LoginGate />;
  }

  return (
    <>
      <AuthenticatedWorkspace />
      <IdleWarningBanner />
    </>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <DensityProvider>
          <ToastProvider>
            <AuthProvider>
              <Router base="/admin">
                <AuthGate />
              </Router>
            </AuthProvider>
          </ToastProvider>
        </DensityProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
