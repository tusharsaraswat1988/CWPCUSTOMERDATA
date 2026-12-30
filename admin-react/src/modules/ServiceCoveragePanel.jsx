import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { Button, Card, Input, StatusBadge, useToast } from '../components/ui';

/**
 * Compact Super Admin panel for managing city-wise & service-category-wise
 * operational coverage for the public /book enquiry form.
 */
export default function ServiceCoveragePanel() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [citySearch, setCitySearch] = useState('');
  const [selectedCity, setSelectedCity] = useState(null);
  const [carEnabled, setCarEnabled] = useState(true);
  const [solarEnabled, setSolarEnabled] = useState(true);

  const coverageQuery = useQuery({
    queryKey: ['public-service-coverage'],
    queryFn: () => restRequest('/api/v1/public-enquiry/admin/coverage'),
    staleTime: 30_000,
  });

  const citySearchQuery = useQuery({
    queryKey: ['public-city-search', citySearch],
    queryFn: () => restRequest(`/api/v1/public-enquiry/cities?q=${encodeURIComponent(citySearch.trim())}`),
    enabled: citySearch.trim().length >= 3,
    staleTime: 60_000,
  });

  const updateMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/public-enquiry/admin/coverage', {
        method: 'PUT',
        body: payload,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['public-service-coverage'] });
      toast.success('Service coverage updated.');
      setSelectedCity(null);
      setCitySearch('');
    },
    onError: (err) => {
      toast.error(err?.message || 'Unable to update service coverage.');
    },
  });

  const coverage = coverageQuery.data?.coverage || coverageQuery.data?.data?.coverage || { cities: {} };
  const cityEntries = Object.values(coverage.cities || {});
  const suggestions = citySearchQuery.data?.cities || citySearchQuery.data?.data?.cities || [];

  const handleToggle = (entry, field) => {
    updateMutation.mutate({
      cities: {
        [entry.cityId]: {
          car: field === 'car' ? !entry.car : Boolean(entry.car),
          solar: field === 'solar' ? !entry.solar : Boolean(entry.solar),
        },
      },
    });
  };

  const handleAddCity = () => {
    if (!selectedCity) return;
    if (!carEnabled && !solarEnabled) {
      toast.error('Enable at least one service (Car Care or Solar Care) to activate a city.');
      return;
    }
    updateMutation.mutate({
      cities: {
        [selectedCity.cityId]: {
          car: carEnabled,
          solar: solarEnabled,
        },
      },
    });
  };

  return (
    <Card
      title="Public Service Coverage"
      subtitle="Control which Indian cities and service categories are active on /book. Non-operational cities still accept expansion-interest enquiries."
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Active Cities ({cityEntries.length})
          </div>
          {coverageQuery.isLoading ? (
            <div className="text-sm text-slate-500">Loading coverage settings...</div>
          ) : cityEntries.length === 0 ? (
            <div className="text-sm text-slate-500">No active cities configured.</div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {cityEntries.map((entry) => (
                <div key={entry.cityId} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div>
                    <div className="font-semibold text-sm text-slate-900">{entry.cityName}</div>
                    <div className="text-xs text-slate-500">{entry.stateName}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggle(entry, 'car')}
                      disabled={updateMutation.isPending}
                      className="cursor-pointer"
                    >
                      <StatusBadge
                        label={entry.car ? 'Car Care: ON' : 'Car Care: OFF'}
                        tone={entry.car ? 'success' : 'neutral'}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggle(entry, 'solar')}
                      disabled={updateMutation.isPending}
                      className="cursor-pointer"
                    >
                      <StatusBadge
                        label={entry.solar ? 'Solar Care: ON' : 'Solar Care: OFF'}
                        tone={entry.solar ? 'success' : 'neutral'}
                      />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-slate-200 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Add / Activate City
          </div>
          <div className="max-w-md space-y-2">
            <Input
              placeholder="Search Indian city (min 3 letters, e.g. Lucknow)"
              value={citySearch}
              onChange={(e) => {
                setCitySearch(e.target.value);
                setSelectedCity(null);
              }}
            />
            {citySearch.trim().length >= 3 && !selectedCity && suggestions.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100 max-h-48 overflow-y-auto">
                {suggestions.map((c) => (
                  <button
                    key={c.cityId}
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50 flex items-center justify-between"
                    onClick={() => {
                      setSelectedCity(c);
                      setCitySearch(c.displayLabel);
                    }}
                  >
                    <span>
                      <strong>{c.name}</strong>, {c.state}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {selectedCity && (
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" checked={carEnabled} onChange={(e) => setCarEnabled(e.target.checked)} />
                Car Care enabled
              </label>
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" checked={solarEnabled} onChange={(e) => setSolarEnabled(e.target.checked)} />
                Solar Care enabled
              </label>
              <Button size="sm" variant="primary" onClick={handleAddCity} loading={updateMutation.isPending}>
                Save {selectedCity.name}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
