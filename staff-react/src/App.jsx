import React, { Suspense } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, Route, Router, Switch, useLocation } from 'wouter';
import { StaffAuthProvider, useStaffAuth } from './lib/staffAuthContext';
import { SyncProvider } from './lib/syncEngine';
import { Button, Card, ErrorBoundary, ToastProvider } from './components/ui';
import { StaffLoginGate } from './shell/StaffLoginGate';
import { StaffShell } from './shell/StaffShell';

const TodayPage = React.lazy(() => import('./modules/TodayPage'));
const JobsPage = React.lazy(() => import('./modules/JobsPage'));
const AttendancePage = React.lazy(() => import('./modules/AttendancePage'));
const ProfilePage = React.lazy(() => import('./modules/ProfilePage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ScreenLoading() {
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="h-24 rounded-2xl bg-slate-200 animate-pulse" />
      <div className="h-32 rounded-2xl bg-slate-100 animate-pulse" />
    </div>
  );
}

function StaffNotFound() {
  return (
    <Card title="404 — Screen Not Found" subtitle="This staff route does not exist">
      <div className="space-y-3">
        <p className="text-xs text-slate-600">Return to your daily route overview.</p>
        <Link href="/today" className="block w-full">
          <Button variant="primary" size="md" icon="today" className="w-full">
            Go to Today
          </Button>
        </Link>
      </div>
    </Card>
  );
}

function StaffAuthGate() {
  const { status } = useStaffAuth();
  const [location] = useLocation();

  if (status === 'checking') {
    return (
      <div className="min-h-dvh bg-[#0E141B] flex items-center justify-center text-slate-300 text-sm gap-2">
        <span className="material-symbols-outlined animate-spin text-[#05EAF5]">progress_activity</span>
        <span>Checking staff session...</span>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return <StaffLoginGate />;
  }

  return (
    <StaffShell>
      <ErrorBoundary key={location}>
        <Suspense fallback={<ScreenLoading />}>
          <Switch>
            <Route path="/" component={TodayPage} />
            <Route path="/today" component={TodayPage} />
            <Route path="/jobs" component={JobsPage} />
            <Route path="/attendance" component={AttendancePage} />
            <Route path="/profile" component={ProfilePage} />
            <Route>
              {() => <StaffNotFound />}
            </Route>
          </Switch>
        </Suspense>
      </ErrorBoundary>
    </StaffShell>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <StaffAuthProvider>
          <SyncProvider>
            <Router base="/staff">
              <StaffAuthGate />
            </Router>
          </SyncProvider>
        </StaffAuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
