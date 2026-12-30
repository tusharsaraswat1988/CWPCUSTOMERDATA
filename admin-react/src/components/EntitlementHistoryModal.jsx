import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { AppIcon, Button, DatePicker, Dialog, Input, Select, StatusBadge, statusToneFor } from './ui';

const EVENT_TYPE_OPTIONS = [
  { value: 'all', label: 'All Events' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'rescheduled', label: 'Rescheduled' },
  { value: 'consumption', label: 'Consumption' },
  { value: 'reservation', label: 'Reservation' },
];

const DCC_EVENT_TYPE_OPTIONS = [
  { value: 'all', label: 'All DCC Events' },
  { value: 'scheduled', label: 'Scheduled (Auto)' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Missed / Car Not Available' },
];

function toneClass(tone) {
  switch (tone) {
    case 'success':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'warning':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'info':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function DetailField({ label, value }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="space-y-0.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-xs font-medium text-slate-900 break-words">{String(value)}</p>
    </div>
  );
}

export function EntitlementHistoryModal({ open, bookingId, consumable, onClose }) {
  const [eventType, setEventType] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedEventId, setSelectedEventId] = useState(null);

  useEffect(() => {
    if (open) {
      setEventType('all');
      setStartDate('');
      setEndDate('');
      setSearch('');
      setPage(1);
      setSelectedEventId(null);
    }
  }, [open, bookingId, consumable?.id]);

  const historyQuery = useQuery({
    queryKey: ['entitlement-history', bookingId, consumable?.id, eventType, startDate, endDate, search, page],
    enabled: Boolean(open && bookingId && consumable?.id),
    queryFn: () => {
      const params = new URLSearchParams();
      if (eventType && eventType !== 'all') params.set('eventType', eventType);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (search.trim()) params.set('search', search.trim());
      params.set('page', String(page));
      params.set('pageSize', '20');
      return restRequest(
        `/api/v1/bookings/${encodeURIComponent(bookingId)}/consumables/${encodeURIComponent(consumable.id)}/history?${params.toString()}`
      );
    },
  });

  const detailQuery = useQuery({
    queryKey: ['entitlement-event-detail', bookingId, consumable?.id, selectedEventId],
    enabled: Boolean(open && bookingId && consumable?.id && selectedEventId),
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/${encodeURIComponent(bookingId)}/consumables/${encodeURIComponent(consumable.id)}/history/${encodeURIComponent(selectedEventId)}`
      ),
  });

  const summary = historyQuery.data?.summary || null;
  const events = historyQuery.data?.events || [];
  const pagination = historyQuery.data?.pagination || { page: 1, pageSize: 20, total: 0, totalPages: 1 };
  const integrityWarnings = historyQuery.data?.integrityWarnings || [];
  const isDcc = Boolean(summary?.isDcc ?? (consumable?.service_category === 'dcc' || consumable?.cadence_mode === 'dcc_recurring'));
  const titleService = summary?.serviceName || consumable?.service_name || 'Service Entitlement';

  const hasActiveFilters = eventType !== 'all' || Boolean(startDate) || Boolean(endDate) || Boolean(search.trim());

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={`${titleService} — Consumption & Visit History`}
      subtitle={
        summary
          ? `${summary.customerName} · ${summary.bookingRef} · ${summary.packageName}`
          : 'Read-only entitlement audit & operational visit timeline'
      }
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <AppIcon name="lock" size={14} className="text-slate-400" />
            Read-only audit view (balances and ledger entries cannot be altered here)
          </span>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {historyQuery.isLoading ? (
          <div className="py-12 text-center space-y-2">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" />
            <p className="text-sm text-slate-600">Loading entitlement ledger and service visit history…</p>
          </div>
        ) : historyQuery.isError ? (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold">Unable to load entitlement history</p>
              <p className="text-xs text-red-700 mt-0.5">{historyQuery.error?.message || 'Unexpected server error'}</p>
            </div>
            <Button size="sm" variant="secondary" icon="refresh" onClick={() => historyQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : summary ? (
          <>
            {/* Summary Cards */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 text-xs flex-1">
                  <DetailField label="Customer" value={summary.customerName} />
                  <DetailField label="Booking Ref" value={summary.bookingRef} />
                  <DetailField label="Package" value={summary.packageName} />
                  <DetailField label="Service" value={`${summary.serviceName}${summary.serviceCategory ? ` (${String(summary.serviceCategory).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())})` : ''}`} />
                  <DetailField label="Purchase Date" value={formatIstDateDisplay(summary.purchaseDate) || '—'} />
                  <DetailField
                    label="Entitlement Validity"
                    value={`${formatIstDateDisplay(summary.validFrom) || '—'} to ${formatIstDateDisplay(summary.validUntil) || 'Open-ended'}`}
                  />
                  <DetailField label="Schedule Type" value={[summary.frequency, summary.cadenceMode].filter(Boolean).map((v) => String(v).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())).join(' · ') || '—'} />
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Status</p>
                    <StatusBadge
                      label={summary.status ? String(summary.status).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Unknown'}
                      tone={statusToneFor(summary.status)}
                      dot
                    />
                  </div>
                </div>
              </div>

              {isDcc ? (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-200/80">
                  <div className="rounded-xl bg-white border border-slate-200 p-2.5">
                    <p className="text-[11px] text-slate-500">Entitlement Model</p>
                    <p className="text-sm font-bold text-slate-900">Recurring DCC</p>
                  </div>
                  <div className="rounded-xl bg-white border border-slate-200 p-2.5">
                    <p className="text-[11px] text-slate-500">Logged Daily Jobs</p>
                    <p className="text-sm font-bold tabular-nums text-slate-900">{summary.dccStats?.totalJobs ?? 0}</p>
                  </div>
                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5">
                    <p className="text-[11px] text-emerald-700">Completed Cleans</p>
                    <p className="text-sm font-bold tabular-nums text-emerald-900">{summary.dccStats?.completedJobs ?? 0}</p>
                  </div>
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5">
                    <p className="text-[11px] text-amber-800">Missed / Car N/A</p>
                    <p className="text-sm font-bold tabular-nums text-amber-900">
                      {(summary.dccStats?.missedJobs ?? 0) + (summary.dccStats?.carNotAvailableJobs ?? 0)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-blue-50/70 border border-blue-200 p-2.5">
                    <p className="text-[11px] text-blue-700">Auto-Scheduled</p>
                    <p className="text-sm font-bold tabular-nums text-blue-900">{summary.dccStats?.autoGeneratedJobs ?? 0}</p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200/80">
                  <div className="rounded-xl bg-white border border-slate-200 p-2.5">
                    <p className="text-[11px] text-slate-500">Total Quantity</p>
                    <p className="text-base font-bold tabular-nums text-slate-900">{summary.totalQty}</p>
                  </div>
                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5">
                    <p className="text-[11px] text-emerald-700">Consumed</p>
                    <p className="text-base font-bold tabular-nums text-emerald-900">{summary.consumedQty}</p>
                  </div>
                  <div className="rounded-xl bg-blue-50/70 border border-blue-200 p-2.5">
                    <p className="text-[11px] text-blue-700">Reserved (Scheduled)</p>
                    <p className="text-base font-bold tabular-nums text-blue-900">{summary.reservedQty}</p>
                  </div>
                  <div className="rounded-xl bg-slate-900 text-white p-2.5">
                    <p className="text-[11px] text-slate-300">Available</p>
                    <p className="text-base font-bold tabular-nums">{summary.availableQty}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Integrity Warnings */}
            {integrityWarnings.length > 0 ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <AppIcon name="warning" size={14} className="text-amber-700" />
                  Data Integrity Notice
                </p>
                {integrityWarnings.map((w, idx) => (
                  <p key={idx} className="text-amber-800">
                    {w}
                  </p>
                ))}
              </div>
            ) : null}

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
              <Select
                label="Event Filter"
                value={eventType}
                onChange={(e) => {
                  setEventType(e.target.value);
                  setPage(1);
                  setSelectedEventId(null);
                }}
              >
                {(isDcc ? DCC_EVENT_TYPE_OPTIONS : EVENT_TYPE_OPTIONS).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
              <DatePicker
                label="From Date (IST)"
                value={startDate}
                compact
                onChange={(val) => {
                  setStartDate(val);
                  setPage(1);
                }}
              />
              <DatePicker
                label="To Date (IST)"
                value={endDate}
                minDate={startDate}
                compact
                onChange={(val) => {
                  setEndDate(val);
                  setPage(1);
                }}
              />
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Search"
                    placeholder="Staff, ref, or notes..."
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                {hasActiveFilters ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEventType('all');
                      setStartDate('');
                      setEndDate('');
                      setSearch('');
                      setPage(1);
                    }}
                  >
                    Clear
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Event Detail Drill-down OR Timeline Table */}
            {selectedEventId ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" icon="arrow_back" onClick={() => setSelectedEventId(null)}>
                      Back to Timeline
                    </Button>
                    <h4 className="text-sm font-semibold text-slate-900">Event &amp; Visit Detail</h4>
                  </div>
                  {detailQuery.data?.event?.eventRef ? (
                    <span className="text-xs font-mono text-slate-500">{detailQuery.data.event.eventRef}</span>
                  ) : null}
                </div>

                {detailQuery.isLoading ? (
                  <p className="text-xs text-slate-500 py-6 text-center">Loading event details…</p>
                ) : detailQuery.isError ? (
                  <p className="text-xs text-red-600 py-4">{detailQuery.error?.message || 'Failed to load event detail'}</p>
                ) : detailQuery.data ? (
                  <div className="space-y-4">
                    {detailQuery.data.serviceVisitDetails ? (
                      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Service Visit Details</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <DetailField label="Visit Ref" value={detailQuery.data.serviceVisitDetails.visitRef} />
                          <DetailField label="Booking Ref" value={detailQuery.data.serviceVisitDetails.bookingRef} />
                          <DetailField label="Service" value={detailQuery.data.serviceVisitDetails.serviceName} />
                          <DetailField label="Visit Status" value={detailQuery.data.serviceVisitDetails.visitStatus} />
                          <DetailField
                            label="Scheduled"
                            value={[
                              formatIstDateDisplay(detailQuery.data.serviceVisitDetails.scheduledDate),
                              detailQuery.data.serviceVisitDetails.scheduledTime,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          />
                          <DetailField
                            label="Actual Start"
                            value={formatIstDateTime(detailQuery.data.serviceVisitDetails.actualStartTime)}
                          />
                          <DetailField
                            label="Completed At"
                            value={formatIstDateTime(detailQuery.data.serviceVisitDetails.completionTime)}
                          />
                          <DetailField label="Assigned Staff" value={detailQuery.data.serviceVisitDetails.assignedStaff || 'Unassigned'} />
                          <DetailField
                            label="Duration"
                            value={
                              detailQuery.data.serviceVisitDetails.durationMinutes
                                ? `${detailQuery.data.serviceVisitDetails.durationMinutes} min`
                                : null
                            }
                          />
                          <DetailField
                            label="GPS Verified"
                            value={
                              detailQuery.data.serviceVisitDetails.gpsVerified === null
                                ? null
                                : detailQuery.data.serviceVisitDetails.gpsVerified
                                  ? 'Yes'
                                  : 'No'
                            }
                          />
                        </div>
                        {detailQuery.data.serviceVisitDetails.customerInstructions ? (
                          <DetailField
                            label="Customer Instructions"
                            value={detailQuery.data.serviceVisitDetails.customerInstructions}
                          />
                        ) : null}
                        {detailQuery.data.serviceVisitDetails.operationalRemarks ? (
                          <DetailField
                            label="Operational Remarks"
                            value={detailQuery.data.serviceVisitDetails.operationalRemarks}
                          />
                        ) : null}
                      </div>
                    ) : null}

                    {detailQuery.data.consumptionDetails ? (
                      <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Consumption Details</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <DetailField label="Entitlement Ref" value={detailQuery.data.consumptionDetails.consumableRef} />
                          <DetailField label="Quantity Consumed" value={detailQuery.data.consumptionDetails.quantityConsumed} />
                          <DetailField label="Consumption Event" value={detailQuery.data.consumptionDetails.consumptionEvent} />
                          <DetailField label="Ledger Entry Ref" value={detailQuery.data.consumptionDetails.ledgerEntryRef} />
                          <DetailField
                            label="Timestamp"
                            value={formatIstDateTime(detailQuery.data.consumptionDetails.eventTimestamp)}
                          />
                          <DetailField label="Actor" value={detailQuery.data.consumptionDetails.actor} />
                          <DetailField label="Source Visit" value={detailQuery.data.consumptionDetails.sourceVisitRef} />
                        </div>
                      </div>
                    ) : null}

                    {detailQuery.data.cancellationDetails ? (
                      <div className="rounded-xl bg-amber-50/60 border border-amber-200 p-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Cancellation Details</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <DetailField label="Cancelled By" value={detailQuery.data.cancellationDetails.cancelledBy} />
                          <DetailField
                            label="Cancellation Time"
                            value={formatIstDateTime(detailQuery.data.cancellationDetails.cancellationTimestamp)}
                          />
                          <DetailField
                            label="Reservation Released"
                            value={detailQuery.data.cancellationDetails.reservationReleased ? 'Yes' : 'No'}
                          />
                          <DetailField
                            label="Entitlement Consumed"
                            value={detailQuery.data.cancellationDetails.entitlementConsumed ? 'Yes' : 'No'}
                          />
                        </div>
                        <DetailField label="Cancellation Reason" value={detailQuery.data.cancellationDetails.cancellationReason} />
                      </div>
                    ) : null}

                    {detailQuery.data.rescheduleDetails ? (
                      <div className="rounded-xl bg-blue-50/60 border border-blue-200 p-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-blue-800">Reschedule Details</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <DetailField
                            label="Original Scheduled Time"
                            value={detailQuery.data.rescheduleDetails.originalScheduledTime || 'Not recorded'}
                          />
                          <DetailField label="New Scheduled Time" value={detailQuery.data.rescheduleDetails.newScheduledTime} />
                          <DetailField label="Actor" value={detailQuery.data.rescheduleDetails.actor} />
                          <DetailField label="Slot Ref" value={detailQuery.data.rescheduleDetails.slotReservationRef} />
                          <DetailField label="Slot Status" value={detailQuery.data.rescheduleDetails.slotReservationStatus} />
                          <DetailField label="Reason" value={detailQuery.data.rescheduleDetails.rescheduleReason} />
                        </div>
                      </div>
                    ) : null}

                    {detailQuery.data.dccDetails ? (
                      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">DCC Daily Job Details</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <DetailField label="DCC Job Ref" value={detailQuery.data.dccDetails.dccJobRef} />
                          <DetailField label="Entitlement Ref" value={detailQuery.data.dccDetails.entitlementRef} />
                          <DetailField label="Service Date" value={formatIstDateDisplay(detailQuery.data.dccDetails.serviceDate)} />
                          <DetailField label="Job Status" value={detailQuery.data.dccDetails.jobStatus} />
                          <DetailField label="Assigned Staff" value={detailQuery.data.dccDetails.assignedStaff || 'Unassigned'} />
                          <DetailField label="Actual Staff" value={detailQuery.data.dccDetails.actualStaff} />
                          <DetailField label="Verification" value={detailQuery.data.dccDetails.verificationStatus} />
                          <DetailField label="Route" value={detailQuery.data.dccDetails.routeName} />
                          <DetailField label="Completed At" value={formatIstDateTime(detailQuery.data.dccDetails.completionTime)} />
                          <DetailField label="Missed / Skipped" value={detailQuery.data.dccDetails.missedOrSkippedStatus} />
                        </div>
                        <DetailField label="Staff Notes" value={detailQuery.data.dccDetails.notes} />
                        <DetailField label="Admin Notes" value={detailQuery.data.dccDetails.adminNotes} />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : events.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 py-10 text-center space-y-1.5">
                <AppIcon name="history" size={30} className="text-slate-400" />
                <p className="text-sm font-medium text-slate-700">No service consumption or visit history found</p>
                <p className="text-xs text-slate-500">
                  {hasActiveFilters
                    ? 'Try clearing your filters to view all recorded events.'
                    : 'No visits or consumption events have been logged for this entitlement yet.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase tracking-wide border-b border-slate-200">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Date</th>
                        <th className="px-3.5 py-2.5 font-semibold">Event</th>
                        <th className="px-3.5 py-2.5 font-semibold">Staff / Actor</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Quantity</th>
                        <th className="px-3.5 py-2.5 font-semibold">Status</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {events.map((ev) => (
                        <tr
                          key={ev.eventId}
                          className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                          onClick={() => setSelectedEventId(ev.eventId)}
                        >
                          <td className="px-3.5 py-2.5 whitespace-nowrap text-slate-700">
                            <div className="font-medium">
                              {ev.eventDate ? formatIstDateDisplay(ev.eventDate, { compact: true }) : formatIstDateTime(ev.eventTimestamp) || '—'}
                            </div>
                            {ev.scheduledTime ? <div className="text-[11px] text-slate-400">{ev.scheduledTime}</div> : null}
                            {ev.timestampFallback ? (
                              <div className="text-[10px] text-amber-700">Date-ordered (no exact time)</div>
                            ) : null}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{ev.eventLabel}</span>
                              {ev.isLegacyRecord ? (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium">
                                  Legacy
                                </span>
                              ) : null}
                            </div>
                            {ev.visitRef ? <div className="text-[11px] text-slate-400">{ev.visitRef}</div> : null}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-700">{ev.staffName || ev.actor || '—'}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                            {isDcc ? 'Recurring' : ev.quantityDelta ?? 0}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium ${toneClass(ev.tone)}`}>
                              {ev.statusLabel}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEventId(ev.eventId);
                              }}
                            >
                              View
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                {pagination.totalPages > 1 ? (
                  <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                    <span>
                      Page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pagination.page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pagination.page >= pagination.totalPages}
                        onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
