import BrandLogo from '../lib/BrandLogo';
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { formatStaffTimeDisplay } from '../lib/dateTime';
import { useSync } from '../lib/syncEngine';
import { usePwa } from '../lib/pwa';
import { registerBackButtonHandler } from '../lib/platform';
import { closeTopCameraOverlay, isCameraOverlayOpen, useIsCameraOverlayOpen } from '../lib/modalGuard';
import { useAttendanceReminders } from '../lib/attendanceReminders';
import { useStaffNotifications } from '../lib/staffNotifications';
import { formatStaffSchedule } from '../lib/staffPresentation';
import { NewBookingAlertModal } from '../components/NewBookingAlertModal';
import { Button, Dialog, StatusBadge } from '../components/ui';

const NAV_ITEMS = [
  { path: '/today', labelKey: 'nav.today', icon: 'today' },
  { path: '/jobs', labelKey: 'nav.jobs', icon: 'directions_car' },
  { path: '/attendance', labelKey: 'nav.attendance', icon: 'how_to_reg' },
  { path: '/profile', labelKey: 'nav.profile', icon: 'person' },
];

export function StaffShell({ children }) {
  const { staff, logout } = useStaffAuth();
  const { lang, t } = useI18n();
  const queryClient = useQueryClient();
  const {
    isOnline,
    queue,
    pendingCount,
    failedCount,
    recentConfirmed,
    lastSyncedAt,
    syncing,
    flushQueue,
    retryItem,
    confirmOutsidePunch,
    dismissFailedItem,
  } = useSync();
  const { swUpdateAvailable, applySwUpdate } = usePwa();
  const { activeReminder, dismissActiveReminder } = useAttendanceReminders();
  const { latestBookingAlert, dismissBookingAlert, liveConnected } = useStaffNotifications();
  const [location, setLocation] = useLocation();
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [removeId, setRemoveId] = useState(null);
  const cameraOverlayOpen = useIsCameraOverlayOpen();

  // Android hardware back-button handling: close active camera first, then overlays, then navigate back to /today.
  useEffect(() => {
    return registerBackButtonHandler(() => {
      if (closeTopCameraOverlay()) return;
      if (removeId) { setRemoveId(null); return; }
      if (logoutOpen) { setLogoutOpen(false); return; }
      if (syncSheetOpen) { setSyncSheetOpen(false); return; }
      if (location !== '/' && location !== '/today') {
        setLocation('/today');
      }
    });
  }, [removeId, logoutOpen, syncSheetOpen, location, setLocation]);

  // Listen for SW notification deep-link messages without hard-reloading or interrupting active camera capture.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    const onSwMessage = (ev) => {
      if (ev?.data?.type !== 'CWP_NOTIFICATION_NAVIGATE') return;
      if (isCameraOverlayOpen()) return;
      const rawUrl = String(ev.data.url || '');
      const base = rawUrl.startsWith('/staff/') ? rawUrl.slice('/staff'.length) : rawUrl === '/staff' ? '/today' : rawUrl;
      if (base && base.startsWith('/')) {
        setLocation(base);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [setLocation]);

  async function confirmLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try { await logout(); } finally { setLoggingOut(false); setLogoutOpen(false); }
  }

  return (
    <div className="cwp-staff-shell min-h-dvh flex flex-col bg-[var(--cwp-ground)] text-slate-900 pb-[calc(5rem+env(safe-area-inset-bottom))]">
      {/* Top App Bar */}
      <header className="sticky top-0 z-20 bg-[#0E141B] text-white px-4 py-3 shadow-sm">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo slot="darkLogo" alt="CWP" className="w-8 h-8 rounded-lg object-contain shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate leading-tight">
                {staff?.staffName || t('shell.fieldStaff')}
              </div>

            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSyncSheetOpen(true)}
              className="min-h-11 inline-flex items-center cursor-pointer"
              aria-label={t('today.updatesConnection')}
              title={t('today.updatesConnection')}
            >
              <StatusBadge
                label={
                  syncing
                    ? t('shell.sending')
                    : !isOnline
                    ? `${t('shell.offline')}${pendingCount ? ` (${pendingCount})` : ''}`
                    : failedCount > 0
                    ? t('shell.needAttentionCount', { count: failedCount })
                    : pendingCount > 0
                    ? t('shell.pendingCount', { count: pendingCount })
                    : liveConnected ? t('shell.connected') : t('shell.reconnecting')
                }
                tone={
                  !isOnline
                    ? 'warning'
                    : failedCount > 0
                    ? 'danger'
                    : pendingCount > 0
                    ? 'info'
                    : liveConnected ? 'cyan' : 'warning'
                }
              />
            </button>

          </div>
        </div>
      </header>

      {activeReminder && <div role="status" className="bg-sky-50 border-b border-sky-200 p-3 text-sm text-sky-950"><div className="max-w-lg mx-auto flex items-center gap-2"><span className="flex-1">{activeReminder.message}</span><Button size="sm" variant="secondary" disabled={cameraOverlayOpen} onClick={()=>{if(!isCameraOverlayOpen())setLocation('/attendance')}}>{t('nav.attendance')}</Button><button type="button" aria-label={t('ui.dismiss')} onClick={dismissActiveReminder} className="min-h-12 min-w-12"><span className="material-symbols-outlined">close</span></button></div></div>}
      {/* Offline / Queue Alert Banner */}
      {(!isOnline || pendingCount > 0 || failedCount > 0) && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-950">
          <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
            <span>
              {!isOnline
                ? t('shell.offlineBanner')
                : failedCount > 0
                ? t('shell.failedBanner', { count: failedCount })
                : t('shell.pendingBanner', { count: pendingCount })}
            </span>
            {isOnline && pendingCount > 0 && (
              <button
                type="button"
                onClick={() => flushQueue()}
                disabled={syncing}
                className="min-h-11 inline-flex items-center px-2 font-bold text-blue-700 underline shrink-0 cursor-pointer"
              >
                {syncing ? t('shell.sendingEllipsis') : t('shell.syncNow')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* PWA Update Available Banner */}
      {swUpdateAvailable && (
        <div className="bg-sky-50 border-b border-sky-200 px-4 py-2 text-xs text-sky-950">
          <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
            <span>{t('shell.updateReady')}</span>
            <button
              type="button"
              onClick={applySwUpdate}
              className="min-h-11 inline-flex items-center px-2 font-bold text-sky-700 underline shrink-0 cursor-pointer"
            >
              {t('shell.updateNow')}
            </button>
          </div>
        </div>
      )}

      {/* New Non-DCC Booking Alert Banner */}
      {latestBookingAlert && (
        <div role="status" className="bg-emerald-50 border-b border-emerald-200 px-4 py-2.5 text-xs text-emerald-950">
          <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold truncate">
                {latestBookingAlert.updateType ? t('shell.event.'+latestBookingAlert.updateType) : t('shell.newBooking', { service: latestBookingAlert.serviceType || latestBookingAlert.serviceCategory })}
              </div>
              <div className="text-[11px] text-emerald-900 truncate">
                {[latestBookingAlert.customerName, latestBookingAlert.vehicle, formatStaffSchedule(latestBookingAlert.scheduledDate, latestBookingAlert.scheduledTime, lang)]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (isCameraOverlayOpen()) return;
                  const jobId = latestBookingAlert.jobId;
                  dismissBookingAlert();
                  setLocation(['STAFF_SHIFT_CHANGED','STAFF_LEAVE_REVIEWED'].includes(latestBookingAlert.updateType) ? '/attendance' : latestBookingAlert.updateType ? '/jobs' : jobId ? `/jobs?tab=special&jobId=${encodeURIComponent(jobId)}` : '/jobs?tab=special');
                }}
                className="min-h-11 px-3 rounded-lg bg-emerald-700 text-white font-semibold cursor-pointer"
              >
                {t(latestBookingAlert.updateType?'shell.viewUpdate':'shell.viewJob')}
              </button>
              <button
                type="button"
                onClick={dismissBookingAlert}
                aria-label={t('shell.dismissAlert')}
                className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Actionable New Booking Popup (stays open until accepted; never interrupts camera) */}
      <NewBookingAlertModal />

      {/* Main Content */}
      <main className="flex-1 w-full max-w-lg mx-auto px-3 sm:px-4 py-3 space-y-3">
        {children}
        {location === '/profile' && <div className="rounded-2xl bg-white border border-slate-200 p-2"><button type="button" onClick={()=>setLogoutOpen(true)} className="w-full min-h-12 flex items-center gap-3 px-3 rounded-xl text-rose-700 font-semibold text-sm hover:bg-rose-50"><span className="material-symbols-outlined" aria-hidden="true">logout</span>{t('shell.signOut')}<span className="material-symbols-outlined ml-auto" aria-hidden="true">chevron_right</span></button></div>}
      </main>

      {/* Global Sync & Updates Drawer */}
      <Dialog
        open={syncSheetOpen}
        onClose={() => setSyncSheetOpen(false)}
        title={t('prof.pendingUpdates')}
        subtitle={isOnline ? t('shell.connected') : t('today.offlineSaved')}
        footer={
          <>
            {isOnline && pendingCount > 0 && (
              <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
                {t('shell.syncNow')}
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setSyncSheetOpen(false)}>
              {t('jobs.close')}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          {lastSyncedAt && (
            <div className="text-slate-600">
              {t('today.lastSynced')} <strong>{formatStaffTimeDisplay(lastSyncedAt, lang)}</strong>
            </div>
          )}
          {queue.length === 0 && recentConfirmed.length === 0 ? (
            <p className="text-slate-500">{t('prof.allUpdatesSaved')}</p>
          ) : (
            <div className="space-y-2">
              {queue.map((item) => {
                const isOutsideErr = item.errorCode === 'OUTSIDE_GEOFENCE' && (item.kind === 'attendance_checkin' || item.kind === 'attendance_checkout');
                const isConflict = item.syncStatus === 'sync_conflict' || item.isConflict || Number(item.httpStatus) === 409;
                const isNeedsAction = item.syncStatus === 'sync_failed' || isConflict;
                const statusBadgeLabel = isConflict
                  ? (lang === 'hi' ? 'टकराव — रीफ़्रेश करें' : 'Conflict (409)')
                  : item.syncStatus === 'sync_failed'
                  ? t('prof.needsAttention')
                  : syncing
                  ? t('shell.sending')
                  : item.syncStatus === 'waiting_sync'
                  ? t('prof.pendingSend')
                  : t('prof.savedOnPhone');
                const statusBadgeTone = isConflict
                  ? 'warning'
                  : item.syncStatus === 'sync_failed'
                  ? 'danger'
                  : item.syncStatus === 'waiting_sync'
                  ? 'info'
                  : 'warning';
                return (
                  <div key={item.clientMutationId} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{item.label}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatStaffTimeDisplay(item.createdAt, lang)}
                        </div>
                      </div>
                      <StatusBadge label={statusBadgeLabel} tone={statusBadgeTone} />
                    </div>
                    {isOutsideErr ? (
                      <p className="text-xs text-amber-900 font-medium">{t('att.offlineOutsideNeedsConfirm')}</p>
                    ) : isConflict ? (
                      <p className="text-xs text-amber-900 font-medium">
                        {lang === 'hi'
                          ? 'ऑफिस सर्वर पर यह कार्य पहले से अपडेट हो चुका है। नई स्थिति देखने के लिए रीफ़्रेश करें या यह ड्राफ़्ट हटाएं।'
                          : 'This record was already updated on the office server while you were offline. Refresh to check the latest status, or remove this outdated phone draft.'}
                      </p>
                    ) : item.lastError ? (
                      <p className="text-xs text-rose-700 font-medium">{t('shell.syncErrorSimple')}</p>
                    ) : null}
                    {isNeedsAction && (
                      <div className="flex flex-wrap gap-2">
                        {isOutsideErr ? (
                          <Button size="sm" variant="primary" disabled={!isOnline || syncing} onClick={() => confirmOutsidePunch(item.clientMutationId)}>
                            {t('att.confirmOutsideBtn')}
                          </Button>
                        ) : isConflict ? (
                          <Button
                            size="sm"
                            variant="primary"
                            icon="refresh"
                            disabled={!isOnline}
                            onClick={() => {
                              queryClient.invalidateQueries({ queryKey: ['staff-data'] });
                              queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
                            }}
                          >
                            {lang === 'hi' ? 'डेटा रीफ़्रेश करें' : 'Refresh Status'}
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" disabled={!isOnline || syncing} onClick={() => retryItem(item.clientMutationId)}>
                            {t('att.tryAgain')}
                          </Button>
                        )}
                        <Button size="sm" variant="danger" onClick={() => setRemoveId(item.clientMutationId)}>
                          {t('att.remove')}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
              {recentConfirmed.map((c) => (
                <div key={c.id} className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 flex items-center justify-between gap-2">
                  <span className="font-medium text-emerald-900">{c.label}</span>
                  <StatusBadge label={t('prof.saved')} tone="success" />
                </div>
              ))}
            </div>
          )}
        </div>
      </Dialog>

      <Dialog open={logoutOpen} onClose={() => setLogoutOpen(false)} title={t('shell.logoutTitle')} busy={loggingOut}
        footer={<><Button variant="secondary" disabled={loggingOut} onClick={() => setLogoutOpen(false)}>{t('shell.staySignedIn')}</Button><Button variant="danger" loading={loggingOut} onClick={confirmLogout}>{t('shell.signOut')}</Button></>}>
        <p className="text-sm">{t('shell.logoutBody')}</p>
        {(pendingCount > 0 || failedCount > 0) && <p className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">{t('shell.logoutPending')}</p>}
        {!isOnline && <p className="mt-3 text-sm text-amber-900">{t('shell.logoutOffline')}</p>}
      </Dialog>
      <Dialog open={Boolean(removeId)} onClose={() => setRemoveId(null)} title={t('shell.removeTitle')}
        footer={<><Button variant="secondary" onClick={() => setRemoveId(null)}>{t('jobs.close')}</Button><Button variant="danger" onClick={() => { dismissFailedItem(removeId); setRemoveId(null); }}>{t('att.remove')}</Button></>}>
        <p className="text-sm">{t('shell.removeBody')}</p>
      </Dialog>
      {/* Bottom Mobile Navigation */}
      <nav
        aria-label={t('shell.navigation')}
        aria-hidden={cameraOverlayOpen ? 'true' : undefined}
        className={`fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-2 pb-[env(safe-area-inset-bottom)] ${cameraOverlayOpen ? 'pointer-events-none' : ''}`}
      >
        <div className="max-w-lg mx-auto grid grid-cols-4 min-h-16">
          {NAV_ITEMS.map((item) => {
            const active = location === item.path || (location === '/' && item.path === '/today');
            return (
              <Link
                key={item.path}
                href={item.path}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 text-xs transition-colors ${
                  active
                    ? 'text-[#087C65] dark:text-[#67F2FA] font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-semibold'
                }`}
              >
                <span
                  className={`px-3 py-0.5 rounded-full flex items-center justify-center ${
                    active ? 'bg-[#05EAF5]/25 text-[#0E141B] dark:bg-[#05EAF5]/25 dark:text-[#67F2FA]' : ''
                  }`}
                >
                  <span className="material-symbols-outlined text-[21px]" aria-hidden="true">
                    {item.icon}
                  </span>
                </span>
                <span>{t(item.labelKey)}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
