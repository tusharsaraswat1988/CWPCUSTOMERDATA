import React, { Suspense, useEffect, useRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Router, Switch, useLocation } from 'wouter';
import { StaffAuthProvider, useStaffAuth } from './lib/staffAuthContext';
import { ThemeProvider } from './lib/themeContext';
import { I18nProvider, useI18n } from './lib/i18n';
import { isNativeContainer } from './lib/platform';
import { SyncProvider } from './lib/syncEngine';
import { PwaProvider } from './lib/pwa';
import { StaffNotificationProvider } from './lib/staffNotifications';
import { AttendanceReminderProvider } from './lib/attendanceReminders';
import { TrackingProvider } from './lib/trackingEngine';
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
  const [, setLocation] = useLocation();
  const { t } = useI18n();
  return (
    <Card title={t('app.pageNotFound')} subtitle={t('app.pageNotFoundSub')}>
      <div className="space-y-3">
        <p className="text-xs text-slate-600">{t('app.returnToday')}</p>
        <Button variant="primary" size="md" icon="today" className="w-full" onClick={() => setLocation('/today')}>
          {t('app.goToToday')}
        </Button>
      </div>
    </Card>
  );
}

function StaffAuthGate() {
  const { authState, status, staff } = useStaffAuth();
  const { t, lang } = useI18n();
  const [location] = useLocation();
  const isAuthenticated = authState === 'authenticated' || status === 'authenticated';
  const prevStaffIdRef = useRef(staff?.staffId || null);
  useEffect(() => {
    const currentStaffId = staff?.staffId || null;
    if (!isAuthenticated || (prevStaffIdRef.current && prevStaffIdRef.current !== currentStaffId)) {
      queryClient.cancelQueries().catch(() => {});
      queryClient.clear();
    }
    prevStaffIdRef.current = currentStaffId;
  }, [isAuthenticated, staff?.staffId]);

  // Preload all 4 route chunks once authenticated so offline navigation never hits uncached chunks
  useEffect(() => {
    if (!isAuthenticated) return;
    import('./modules/TodayPage').catch(() => {});
    import('./modules/JobsPage').catch(() => {});
    import('./modules/AttendancePage').catch(() => {});
    import('./modules/ProfilePage').catch(() => {});
  }, [isAuthenticated]);

  if (authState === 'initializing' || status === 'checking') {
    return (
      <div className="min-h-dvh bg-[var(--cwp-surface)] flex items-center justify-center text-slate-600 text-sm gap-2">
        <span className="material-symbols-outlined animate-spin text-[#00A8B5]">progress_activity</span>
        <span>{t('app.checkingSession')}</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <StaffLoginGate />;
  }

  return (
    <StaffShell>
      <ErrorBoundary key={location} language={lang}>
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
      <ThemeProvider>
        <ToastProvider>
          <StaffAuthProvider>
            <I18nProvider>
              <PwaProvider>
                <SyncProvider>
                  <TrackingProvider>
                    <StaffNotificationProvider>
                      <AttendanceReminderProvider>
                        <Router base={isNativeContainer() ? '' : '/staff'}>
                          <StaffAuthGate />
                        </Router>
                      </AttendanceReminderProvider>
                    </StaffNotificationProvider>
                  </TrackingProvider>
                </SyncProvider>
              </PwaProvider>
            </I18nProvider>
          </StaffAuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
