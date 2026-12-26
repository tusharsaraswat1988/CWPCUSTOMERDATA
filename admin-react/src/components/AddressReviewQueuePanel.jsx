import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { MapPin, AlertTriangle, RefreshCw } from 'lucide-react';
import { restRequest } from '../lib/apiClient';
import { Button, StatusBadge } from './ui';

const FILTERS = [
  { id: 'review', label: 'Needs Address Review' },
  { id: 'missing_zone', label: 'Missing Zone' },
  { id: 'missing_gps', label: 'Missing GPS Pin' },
  { id: 'all', label: 'All Incomplete' },
];

/**
 * Address Serviceability Remediation Queue (F-04)
 * Surfaces existing locations requiring structured review, zone assignment, or GPS pinning
 * without locking out existing customers or fabricating coordinates.
 */
export function AddressReviewQueuePanel() {
  const [filter, setFilter] = useState('review');
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const q = useQuery({
    queryKey: ['serviceability-review-queue', filter, offset],
    queryFn: ({ signal }) =>
      restRequest(`/api/v1/bookings/serviceability/review-queue?filter=${encodeURIComponent(filter)}&limit=${limit}&offset=${offset}`, { signal }),
    staleTime: 15000,
  });

  const rows = q.data?.locations || [];
  const totalCount = q.data?.totalCount || 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-amber-600" />
            Address Serviceability Review Queue
          </h3>
          <p className="text-xs text-slate-500">
            Remediate incomplete addresses, missing zones, or missing GPS pins. Existing contracts remain active.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => q.refetch()} disabled={q.isFetching}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => { setFilter(f.id); setOffset(0); }}
            className={`px-3 py-1 rounded-full text-xs font-medium border ${filter === f.id ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
          >
            {f.label}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-500 self-center tabular-nums">
          {totalCount} location(s)
        </span>
      </div>

      {q.isLoading ? (
        <p className="text-xs text-slate-500 py-4">Loading address remediation queue...</p>
      ) : q.isError ? (
        <div role="alert" className="text-xs text-red-600 py-2">Could not load address review queue.</div>
      ) : rows.length === 0 ? (
        <p className="text-xs text-slate-500 py-4">No addresses match this filter.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {rows.map((loc) => (
            <div key={loc.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-slate-900 flex flex-wrap items-center gap-1.5">
                  <span>{loc.customer_name || 'Customer'}</span>
                  {loc.customer_code && <span className="text-slate-400">({loc.customer_code})</span>}
                  {loc.needsAddressReview && <StatusBadge label="Needs Review" tone="warning" />}
                  {!loc.zone_id && <StatusBadge label="No Zone" tone="neutral" />}
                  {(loc.latitude == null || loc.longitude == null) && <StatusBadge label="No GPS" tone="neutral" />}
                </div>
                <div className="text-slate-600 mt-0.5 break-words">{loc.label ? `${loc.label}: ` : ''}{loc.address_text || 'Address text empty'}</div>
              </div>
              <Link href={`/customers?customerId=${encodeURIComponent(loc.customer_id)}&tab=overview`} className="text-blue-700 hover:underline shrink-0 inline-flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> Edit Address
              </Link>
            </div>
          ))}
        </div>
      )}

      {totalCount > limit && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
          <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous</Button>
          <span className="text-slate-500 tabular-nums">{offset + 1}–{Math.min(totalCount, offset + limit)} of {totalCount}</span>
          <Button size="sm" variant="secondary" disabled={offset + limit >= totalCount} onClick={() => setOffset(offset + limit)}>Next</Button>
        </div>
      )}
    </div>
  );
}

export default AddressReviewQueuePanel;
