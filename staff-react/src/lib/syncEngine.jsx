import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, isNetworkOfflineError, isTransientServerError } from './apiClient';
import { useStaffAuth } from './staffAuthContext';
import {
  createMutationId,
  enqueueSyncItem,
  getSyncQueue,
  removeSyncItem,
  updateSyncItem,
} from './offlineStore';

const SyncContext = createContext(null);

export function SyncProvider({ children }) {
  const { staff, isAuthenticated } = useStaffAuth();
  const queryClient = useQueryClient();
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [queue, setQueue] = useState([]);
  const [recentConfirmed, setRecentConfirmed] = useState([]);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const flushingRef = useRef(false);

  const staffId = staff?.staffId || null;

  useEffect(() => {
    if (!staffId) {
      setLastSyncedAt(null);
      return;
    }
    try {
      const saved = localStorage.getItem(`cwp_staff_last_sync_${staffId}`);
      setLastSyncedAt(saved || null);
    } catch {
      setLastSyncedAt(null);
    }
  }, [staffId]);

  const recordLastSynced = useCallback((isoTs) => {
    setLastSyncedAt(isoTs);
    if (!staffId) return;
    try {
      localStorage.setItem(`cwp_staff_last_sync_${staffId}`, isoTs);
    } catch {
      // ignore storage quota errors
    }
  }, [staffId]);

  const refreshQueue = useCallback(async () => {
    if (!staffId) {
      setQueue([]);
      return [];
    }
    const items = await getSyncQueue(staffId);
    setQueue(items);
    return items;
  }, [staffId]);

  useEffect(() => {
    refreshQueue();
  }, [refreshQueue]);

  const flushQueue = useCallback(async () => {
    if (!staffId || !isAuthenticated || flushingRef.current) return { synced: 0, failed: 0 };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { synced: 0, failed: 0 };

    flushingRef.current = true;
    setSyncing(true);
    let syncedCount = 0;
    let failedCount = 0;

    try {
      const items = await getSyncQueue(staffId);
      const pending = items.filter((i) => i.syncStatus !== 'server_confirmed');
      if (!pending.length) return { synced: 0, failed: 0 };
      // 1. Non-batch actions first (attendance, special_start, failServiceJob) so starts precede completions
      const otherItems = pending.filter((i) => i.kind !== 'daily_clean' && i.kind !== 'special_complete');
      const routeMap = {
        attendance_checkin: '/api/v1/workforce/me/attendance/checkin',
        attendance_checkout: '/api/v1/workforce/me/attendance/checkout',
        special_start: (item) => `/api/v1/bookings/special-jobs/${encodeURIComponent(item.payload?.jobId || item.payload?.id)}/start`,
        special_fail: (item) => `/api/v1/bookings/special-jobs/${encodeURIComponent(item.payload?.jobId || item.payload?.id)}/fail`,
        solar_visit_complete: (item) => `/api/v1/workforce/me/solar-visits/${encodeURIComponent(item.payload?.visitId || item.payload?.id)}/complete`,
        solar_visit_outcome: (item) => `/api/v1/workforce/me/solar-visits/${encodeURIComponent(item.payload?.visitId || item.payload?.id)}/outcome`,
      };
      let checkinBlocked = false;
      for (const item of otherItems) {
        if (item.kind === 'attendance_checkout' && checkinBlocked) {
          failedCount++;
          await updateSyncItem(item.clientMutationId, {
            syncStatus: 'sync_failed',
            attempts: (item.attempts || 0) + 1,
            errorCode: 'CHECKIN_REQUIRED',
            lastError: 'Check-in must be saved before check-out can sync.',
          });
          continue;
        }
        const target = routeMap[item.kind];
        const endpoint = typeof target === 'function' ? target(item) : target;
        if (!endpoint) {
          failedCount++;
          await updateSyncItem(item.clientMutationId, {
            syncStatus: 'sync_failed',
            attempts: (item.attempts || 0) + 1,
            lastError: `Unsupported offline action: ${item.kind || 'unknown'}`,
          });
          continue;
        }
        try {
          await restStaffRequest(endpoint, {
            method: 'POST',
            body: { ...item.payload, clientMutationId: item.clientMutationId },
          });
          await removeSyncItem(item.clientMutationId);
          syncedCount++;
          const confirmedAt = new Date().toISOString();
          recordLastSynced(confirmedAt);
          setRecentConfirmed((prev) => [
            { id: item.clientMutationId, label: item.label, confirmedAt },
            ...prev.slice(0, 9),
          ]);
        } catch (err) {
          if (isNetworkOfflineError(err) || isTransientServerError(err)) {
            await updateSyncItem(item.clientMutationId, {
              syncStatus: 'waiting_sync',
              attempts: (item.attempts || 0) + 1,
              lastError: isTransientServerError(err) ? 'Service temporarily busy. Will try again automatically.' : null,
            });
            break;
          }
          if (err?.unauthorized || Number(err?.status) === 401) {
            await updateSyncItem(item.clientMutationId, {
              syncStatus: 'waiting_sync',
              lastError: 'Please sign in again to send pending updates.',
            });
            break;
          }
          if (item.kind === 'attendance_checkin') {
            checkinBlocked = true;
          }
          const errCode = err?.code || err?.data?.error?.code || null;
          const errDetails = err?.data?.error?.details || null;
          const httpStatus = Number(err?.status || err?.statusCode || 0);
          const isConflict =
            httpStatus === 409 ||
            /CONFLICT|ALREADY_|INVALID_STATE|VERSION_MISMATCH|STALE_/i.test(String(errCode || err?.message || ''));
          failedCount++;
          await updateSyncItem(item.clientMutationId, {
            syncStatus: isConflict ? 'sync_conflict' : 'sync_failed',
            isConflict,
            httpStatus: httpStatus || (isConflict ? 409 : 0),
            attempts: (item.attempts || 0) + 1,
            errorCode: errCode,
            errorDetails: errDetails,
            lastError: isConflict
              ? 'This update conflicts with newer changes on the office server. Refresh to check the latest status.'
              : (err.message || 'Update could not be saved.'),
          });
        }
      }

      // 2. Batch daily_clean and special_complete sequentially in small chunks (1-2 items per request)
      // to protect low-end devices and stay well within mobile upload limits.
      const batchItems = pending.filter((i) => i.kind === 'daily_clean' || i.kind === 'special_complete');
      for (let idx = 0; idx < batchItems.length; idx += 1) {
        const chunk = [batchItems[idx]];
        try {
          const completions = chunk.map((i) => ({
            ...i.payload,
            clientMutationId: i.clientMutationId,
          }));
          const batchRes = await restStaffRequest('/api/v1/workforce/me/sync-completions', {
            method: 'POST',
            body: { completions },
          });
          const results = Array.isArray(batchRes?.results) ? batchRes.results : [];
          for (const item of chunk) {
            const match = results.find((r) => r.mutationId === item.clientMutationId);
            if (match && match.status === 'synced') {
              await removeSyncItem(item.clientMutationId);
              syncedCount++;
              const confirmedAt = new Date().toISOString();
              recordLastSynced(confirmedAt);
              setRecentConfirmed((prev) => [
                { id: item.clientMutationId, label: item.label, confirmedAt, idempotent: Boolean(match.idempotent) },
                ...prev.slice(0, 9),
              ]);
            } else {
              const matchStatus = Number(match?.httpStatus || match?.statusCode || 0);
              const isConflict =
                matchStatus === 409 ||
                /CONFLICT|ALREADY|INVALID STATE|NOT ASSIGNED/i.test(String(match?.code || match?.error || ''));
              failedCount++;
              await updateSyncItem(item.clientMutationId, {
                syncStatus: isConflict ? 'sync_conflict' : 'sync_failed',
                isConflict,
                httpStatus: matchStatus || (isConflict ? 409 : 0),
                errorCode: match?.code || null,
                attempts: (item.attempts || 0) + 1,
                lastError: isConflict
                  ? 'Updated already on server. Refresh your job list or discard this outdated phone draft.'
                  : (match?.error || 'Update could not be saved.'),
              });
            }
          }
        } catch (batchErr) {
          if (isNetworkOfflineError(batchErr) || isTransientServerError(batchErr)) {
            for (const item of chunk) {
              await updateSyncItem(item.clientMutationId, {
                syncStatus: 'waiting_sync',
                attempts: (item.attempts || 0) + 1,
                lastError: isTransientServerError(batchErr) ? 'Service temporarily busy. Will try again automatically.' : null,
              });
            }
            break;
          } else if (batchErr?.unauthorized || Number(batchErr?.status) === 401) {
            for (const item of chunk) {
              await updateSyncItem(item.clientMutationId, {
                syncStatus: 'waiting_sync',
                lastError: 'Please sign in again to send pending updates.',
              });
            }
            break;
          } else {
            const batchStatus = Number(batchErr?.status || batchErr?.statusCode || 0);
            const isConflict =
              batchStatus === 409 ||
              /CONFLICT|ALREADY|INVALID STATE/i.test(String(batchErr?.code || batchErr?.message || ''));
            for (const item of chunk) {
              failedCount++;
              await updateSyncItem(item.clientMutationId, {
                syncStatus: isConflict ? 'sync_conflict' : 'sync_failed',
                isConflict,
                httpStatus: batchStatus || (isConflict ? 409 : 0),
                attempts: (item.attempts || 0) + 1,
                lastError: isConflict
                  ? 'Updated already on server. Refresh your job list or discard this outdated phone draft.'
                  : (batchErr.message || 'Update could not be saved.'),
              });
            }
          }
        }
      }

      await refreshQueue();
      if (syncedCount > 0) {
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
        queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
        queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
        queryClient.invalidateQueries({ queryKey: ['staff-history'] });
        queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
        queryClient.invalidateQueries({ queryKey: ['staff-attendance-month'] });
        queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
        queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
      }
      return { synced: syncedCount, failed: failedCount };
    } finally {
      flushingRef.current = false;
      setSyncing(false);
    }
  }, [staffId, isAuthenticated, refreshQueue, queryClient]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      flushQueue();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushQueue]);

  useEffect(() => {
    if (isAuthenticated && isOnline) {
      flushQueue();
    }
  }, [isAuthenticated, isOnline, flushQueue]);

  const executeOrQueue = useCallback(
    async ({ kind, label, payload, onlineExecutor, clientMutationId: providedMutationId = null }) => {
      if (!staffId) throw new Error('Staff session required.');
      const clientMutationId = providedMutationId || createMutationId();
      const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine : isOnline;

      if (onlineNow && typeof onlineExecutor === 'function') {
        try {
          const res = await onlineExecutor(clientMutationId);
          const confirmedAt = new Date().toISOString();
          recordLastSynced(confirmedAt);
          setRecentConfirmed((prev) => [
            { id: clientMutationId, label, confirmedAt },
            ...prev.slice(0, 9),
          ]);
          return { syncState: 'server_confirmed', clientMutationId, res };
        } catch (err) {
          if (!isNetworkOfflineError(err) && !isTransientServerError(err)) {
            throw err;
          }
          // Network dropped or transient 5xx mid-request -> queue offline for retry
        }
      }

      const queued = await enqueueSyncItem({
        clientMutationId,
        staffId,
        kind,
        label,
        payload,
        syncStatus: onlineNow ? 'waiting_sync' : 'saved_locally',
      });
      await refreshQueue();
      return { syncState: queued.syncStatus, clientMutationId, queued };
    },
    [staffId, isOnline, refreshQueue]
  );

  const retryItem = useCallback(
    async (clientMutationId) => {
      await updateSyncItem(clientMutationId, { syncStatus: 'waiting_sync', lastError: null, errorCode: null });
      await refreshQueue();
      return flushQueue();
    },
    [refreshQueue, flushQueue]
  );

  const confirmOutsidePunch = useCallback(
    async (clientMutationId) => {
      const items = await getSyncQueue(staffId);
      const target = items.find((i) => i.clientMutationId === clientMutationId);
      if (!target) return { synced: 0, failed: 0 };
      await updateSyncItem(clientMutationId, {
        payload: { ...(target.payload || {}), outsideConfirmed: true },
        syncStatus: 'waiting_sync',
        lastError: null,
        errorCode: null,
        errorDetails: null,
      });
      await refreshQueue();
      return flushQueue();
    },
    [staffId, refreshQueue, flushQueue]
  );

  const dismissFailedItem = useCallback(
    async (clientMutationId) => {
      await removeSyncItem(clientMutationId);
      await refreshQueue();
    },
    [refreshQueue]
  );

  const value = useMemo(
    () => ({
      isOnline,
      queue,
      pendingCount: queue.filter((i) => i.syncStatus !== 'server_confirmed').length,
      failedCount: queue.filter((i) => i.syncStatus === 'sync_failed' || i.syncStatus === 'sync_conflict').length,
      conflictCount: queue.filter((i) => i.syncStatus === 'sync_conflict').length,
      recentConfirmed,
      lastSyncedAt,
      syncing,
      executeOrQueue,
      flushQueue,
      retryItem,
      confirmOutsidePunch,
      dismissFailedItem,
      refreshQueue,
    }),
    [isOnline, queue, recentConfirmed, lastSyncedAt, syncing, executeOrQueue, flushQueue, retryItem, confirmOutsidePunch, dismissFailedItem, refreshQueue]
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync() {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync must be used within SyncProvider');
  return ctx;
}
