import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest } from './apiClient';

export function normalizeOpsRoutesResponse(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.routes)) return payload.routes;
  return [];
}

export function normalizeUnassignedVehiclesResponse(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.unassigned)) return payload.unassigned;
  if (Array.isArray(payload?.vehicles)) return payload.vehicles;
  return [];
}

export function useOpsRoutesQueries({
  activeOnly = false,
  queryKeySuffix = 'shared',
  routesStaleTime = 30_000,
  unassignedStaleTime = 25_000,
} = {}) {
  const routesEndpoint = activeOnly
    ? '/api/v1/ops/routes'
    : '/api/v1/ops/routes?activeOnly=false';

  const routesQuery = useQuery({
    queryKey: ['routes', queryKeySuffix],
    queryFn: () => restRequest(routesEndpoint),
    staleTime: routesStaleTime,
  });

  const unassignedDccQuery = useQuery({
    queryKey: ['unassigned-dcc-vehicles'],
    queryFn: () => restRequest('/api/v1/ops/routes/unassigned-vehicles'),
    staleTime: unassignedStaleTime,
  });

  const routes = useMemo(
    () => normalizeOpsRoutesResponse(routesQuery.data),
    [routesQuery.data]
  );

  const routesPersistence =
    routesQuery.data?.persistenceMode ||
    (routesQuery.isSuccess ? 'postgresql' : 'unknown');

  const unassignedVehicles = useMemo(
    () => normalizeUnassignedVehiclesResponse(unassignedDccQuery.data),
    [unassignedDccQuery.data]
  );

  return {
    routesQuery,
    unassignedDccQuery,
    routes,
    routesPersistence,
    unassignedVehicles,
    unassignedCount: unassignedVehicles.length,
  };
}
