import { useQuery } from '@tanstack/react-query';
import { restStaffRequest, getTodayIst, isNetworkOfflineError } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { loadAuthorizedRoster, saveAuthorizedRoster } from '../lib/offlineStore';

export function useStaffRoster() {
  const { staff, isAuthenticated } = useStaffAuth();
  const today = getTodayIst();

  const rosterQuery = useQuery({
    queryKey: ['staff-data', staff?.staffId, today],
    enabled: Boolean(isAuthenticated && staff?.staffId),
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: 1,
    queryFn: async () => {
      try {
        const data = await restStaffRequest(`/api/v1/workforce/me/roster?date=${encodeURIComponent(today)}`);
        const clean = await saveAuthorizedRoster(staff.staffId, data);
        return { ...clean, source: 'server' };
      } catch (err) {
        if (isNetworkOfflineError(err)) {
          const cached = await loadAuthorizedRoster(staff.staffId);
          if (cached) {
            return { ...cached, source: 'offline_cache' };
          }
        }
        throw err;
      }
    },
  });

  const meTodayQuery = useQuery({
    queryKey: ['staff-today-v1', staff?.staffId, today],
    enabled: Boolean(isAuthenticated && staff?.staffId),
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        return await restStaffRequest(`/api/v1/workforce/me/today?date=${encodeURIComponent(today)}`, {
          skipAuthRevokedHandler: true,
        });
      } catch {
        return null;
      }
    },
  });

  return {
    roster: rosterQuery.data,
    isLoading: rosterQuery.isLoading,
    error: rosterQuery.error,
    refetch: rosterQuery.refetch,
    dataUpdatedAt: rosterQuery.dataUpdatedAt,
    meToday: meTodayQuery.data,
  };
}
