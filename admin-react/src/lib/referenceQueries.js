import { useQuery } from '@tanstack/react-query';
import { restRequest } from './apiClient';

export const REF_STALE_TIME = 5 * 60_000;

export function orgBusinessUnitsKey() {
  return ['org', 'business-units'];
}

export function orgCitiesKey(businessUnitId = '') {
  return ['org', 'cities', businessUnitId || ''];
}

export function orgZonesKey(cityId = '') {
  return ['org', 'zones', cityId || ''];
}

export function useBusinessUnitsQuery({ enabled = true } = {}) {
  return useQuery({
    queryKey: orgBusinessUnitsKey(),
    queryFn: () => restRequest('/api/v1/org/business-units'),
    enabled,
    staleTime: REF_STALE_TIME,
  });
}

export function useCitiesQuery({ businessUnitId = '', enabled = true } = {}) {
  const qs = businessUnitId ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : '';
  return useQuery({
    queryKey: orgCitiesKey(businessUnitId),
    queryFn: () => restRequest(`/api/v1/org/cities${qs}`),
    enabled,
    staleTime: REF_STALE_TIME,
  });
}

export function useZonesQuery({ cityId = '', enabled = true } = {}) {
  const qs = cityId ? `?cityId=${encodeURIComponent(cityId)}` : '';
  return useQuery({
    queryKey: orgZonesKey(cityId),
    queryFn: () => restRequest(`/api/v1/org/zones${qs}`),
    enabled: Boolean(enabled && cityId),
    staleTime: REF_STALE_TIME,
  });
}
