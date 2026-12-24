import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';

/**
 * Compact embedded slot picker backed strictly by real server availability
 * (GET /api/v1/bookings/slots). Never fabricates fake fallback slots.
 */
export function EmbeddedSlotPicker({
  date,
  serviceId,
  selectedTime = '',
  onSelectTime,
  businessUnitId = '',
  cityId = '',
  zoneId = '',
  allowClear = true,
  label = 'Available Time Slots (IST)',
  emptyHint = 'Select a service and date to check real slot availability.',
}) {
  const slotsQuery = useQuery({
    queryKey: ['embedded-slots', date, serviceId, businessUnitId, cityId, zoneId],
    queryFn: () => {
      const params = new URLSearchParams({ date });
      if (serviceId) params.set('serviceId', serviceId);
      if (businessUnitId) params.set('businessUnitId', businessUnitId);
      if (cityId) params.set('cityId', cityId);
      if (zoneId) params.set('zoneId', zoneId);
      return restRequest(`/api/v1/bookings/slots?${params.toString()}`);
    },
    enabled: Boolean(date && serviceId),
    staleTime: 15_000,
  });

  if (!date || !serviceId) {
    return (
      <div className="text-xs text-slate-500">
        <p className="font-medium text-slate-700 mb-1">{label}</p>
        <p className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2">{emptyHint}</p>
      </div>
    );
  }

  const slots = Array.isArray(slotsQuery.data?.slots) ? slotsQuery.data.slots : [];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-700">{label}</label>
        {allowClear && selectedTime ? (
          <button
            type="button"
            className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            onClick={() => onSelectTime?.('')}
          >
            Clear time
          </button>
        ) : null}
      </div>

      {slotsQuery.isLoading ? (
        <p className="text-xs text-slate-500 px-1 py-2">Checking operating hours &amp; slot capacity…</p>
      ) : slotsQuery.isError ? (
        <p className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-700">
          {slotsQuery.error?.message || 'Unable to load available time slots.'}
        </p>
      ) : !slotsQuery.data?.isOpen ? (
        <p className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-800">
          Closed on {formatIstDateDisplay(date)}: {slotsQuery.data?.reason || 'No operating hours configured.'}
        </p>
      ) : slots.length === 0 ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          {slotsQuery.data?.reason === 'SERVICE_DURATION_NOT_CONFIGURED'
            ? 'Service duration is not configured in Services & Add-ons. Leave time flexible or configure duration first.'
            : 'No available time slots fit within operating hours for this date.'}
        </p>
      ) : (
        <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 max-h-40 overflow-y-auto p-1.5 border border-slate-200 rounded-md bg-slate-50/50">
          {slots.map((slot) => {
            const isSelected = selectedTime === slot.time;
            const disabled = !slot.available;
            return (
              <button
                key={slot.time}
                type="button"
                disabled={disabled}
                onClick={() => onSelectTime?.(allowClear && isSelected ? '' : slot.time)}
                className={`rounded border px-1.5 py-1.5 text-[11px] tabular-nums transition text-center ${
                  disabled
                    ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                    : isSelected
                      ? 'border-slate-900 bg-slate-900 text-white font-semibold cursor-pointer'
                      : 'border-slate-200 bg-white text-slate-800 hover:border-slate-400 cursor-pointer'
                }`}
              >
                <div>{formatIstTime(slot.time, { includeSeconds: false })}</div>
                <div className="text-[9px] opacity-80">
                  {disabled ? 'Full' : `${slot.remainingCapacity} left`}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
