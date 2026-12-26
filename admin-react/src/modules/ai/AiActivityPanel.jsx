import React, { useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  Drawer,
  Input,
  Select,
  StatusBadge,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  asObject,
  customerOverviewHref,
  formatIst,
  formatIstCompact,
  getApprovalStateMeta,
  humanize,
  useAiQuery,
} from './aiHelpers';

function ActivityDetailDrawer({ item, onClose }) {
  const eventsQuery = useAiQuery(
    ['events', item?.id],
    `/activity/${encodeURIComponent(item?.id || '')}/events`,
    { enabled: Boolean(item?.id), refetchInterval: false }
  );

  const events = asArray(eventsQuery.data?.events);
  const executedEvent = events.find((e) => e?.event_kind === 'crm_executed');
  const readEvent = events.find((e) => e?.event_kind === 'read_completed');
  const errorEvent = [...events]
    .reverse()
    .find((e) =>
      ['crm_execution_failed', 'owner_rejected', 'approval_expired', 'read_denied', 'proposal_rejected'].includes(
        e?.event_kind
      )
    );

  const affectedId =
    executedEvent?.change_summary?.customerId ||
    executedEvent?.affected_entity_id ||
    item?.affected_entity_id ||
    null;
  const affectedCode =
    executedEvent?.change_summary?.customerCode ||
    item?.affected_customer_code ||
    item?.customer_code ||
    null;

  const statusMeta = getApprovalStateMeta(item?.status);

  return (
    <Drawer
      open={Boolean(item)}
      onClose={onClose}
      title={item?.business_summary || 'AI Activity Details'}
      subtitle={`${item?.provider_name || 'AI Connector'} · ${item?.business_unit || 'Business Unit'}`}
      widthClass="max-w-2xl"
      footer={
        <Button size="sm" variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {item && (
        <div className="space-y-4">
          {/* Summary Grid */}
          <Card title="Operation Overview">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Status</dt>
                <dd className="mt-1">
                  <StatusBadge label={statusMeta.label} tone={statusMeta.tone} dot />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Authorized By</dt>
                <dd className="mt-1 font-medium text-slate-900">{item.authorized_user || 'System / Token'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">AI Provider</dt>
                <dd className="mt-1 text-slate-800">{item.provider_name || item.provider_code || 'Not recorded'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Business Unit</dt>
                <dd className="mt-1 text-slate-800">{item.business_unit || 'Not recorded'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Requested (IST)</dt>
                <dd className="mt-1 text-slate-800">{formatIst(item.occurred_at)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Completed (IST)</dt>
                <dd className="mt-1 text-slate-800">{formatIst(item.finished_at, 'Not completed')}</dd>
              </div>
            </dl>
          </Card>

          {/* Verified Outcome & Receipt */}
          {(executedEvent || readEvent || affectedId) && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 space-y-2 text-xs text-emerald-900">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AppIcon name="verified" size={16} />
                <span>Verified Outcome & Receipt Summary</span>
              </div>
              <p className="cwp-ai-wrap-text">
                {executedEvent?.business_description ||
                  readEvent?.business_description ||
                  'Operation completed and audited in PostgreSQL.'}
              </p>
              {affectedId && (
                <div>
                  <Link
                    href={customerOverviewHref(affectedId)}
                    onClick={onClose}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white font-medium hover:bg-emerald-800"
                  >
                    <AppIcon name="folder_shared" size={15} />
                    <span>Open Customer Record {affectedCode || ''}</span>
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Error / Rejection Reason */}
          {(errorEvent || ['failed', 'blocked', 'rejected'].includes(item.status)) && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 space-y-1 text-xs text-rose-900">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AppIcon name="error" size={16} />
                <span>{errorEvent ? humanize(errorEvent.event_kind) : 'Outcome Details'}</span>
              </div>
              <p className="cwp-ai-wrap-text">
                {errorEvent?.business_description ||
                  item.latest_event_summary ||
                  item.failure_reason ||
                  'The action did not complete. Check the timeline below for audit details.'}
              </p>
            </div>
          )}

          {/* Execution Timeline */}
          <Card title="Execution Timeline" subtitle="Step-by-step audit events recorded for this request">
            <AiQueryState query={eventsQuery} label="Loading execution timeline..." rows={3}>
              {() =>
                events.length === 0 ? (
                  <p className="text-xs text-slate-500">No detailed execution events recorded.</p>
                ) : (
                  <ol className="space-y-2.5 border-l-2 border-slate-200 pl-3.5">
                    {events.map((evt) => (
                      <li key={evt.id} className="space-y-0.5 text-xs">
                        <p className="font-medium text-slate-900 cwp-ai-wrap-text">
                          {evt.business_description || humanize(evt.event_kind)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {humanize(evt.event_kind)} · {formatIst(evt.recorded_at)}
                        </p>
                      </li>
                    ))}
                  </ol>
                )
              }
            </AiQueryState>
          </Card>

          {/* Raw JSON collapsed by default */}
          <details className="cwp-ai-details">
            <summary>
              <span>Technical Audit Payload (JSON)</span>
              <span className="text-xs font-normal text-slate-500">Expand raw data</span>
            </summary>
            <div className="cwp-ai-details-body">
              <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-words text-slate-700 bg-slate-50 p-2.5 rounded border border-slate-200">
                {JSON.stringify({ activity: item, events }, null, 2)}
              </pre>
            </div>
          </details>
        </div>
      )}
    </Drawer>
  );
}

const DEFAULT_FILTERS = {
  search: '',
  status: '',
  department: '',
  providerCode: '',
  businessUnitId: '',
  fromDate: '',
  toDate: '',
};

export function AiActivityPanel() {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [selectedActivity, setSelectedActivity] = useState(null);

  const queryPath = useMemo(() => {
    const sp = new URLSearchParams();
    sp.set('page', String(page));
    sp.set('pageSize', String(pageSize));
    sp.set('limit', String(pageSize));
    if (appliedFilters.search.trim()) sp.set('search', appliedFilters.search.trim());
    if (appliedFilters.status) sp.set('status', appliedFilters.status);
    if (appliedFilters.department) sp.set('department', appliedFilters.department);
    if (appliedFilters.providerCode) sp.set('providerCode', appliedFilters.providerCode);
    if (appliedFilters.businessUnitId) sp.set('businessUnitId', appliedFilters.businessUnitId);
    if (appliedFilters.fromDate) sp.set('fromDate', appliedFilters.fromDate);
    if (appliedFilters.toDate) sp.set('toDate', appliedFilters.toDate);
    return `/activity?${sp.toString()}`;
  }, [appliedFilters, page]);

  const activityQuery = useAiQuery(['activity', queryPath], queryPath);
  const previewQuery = useAiQuery('business-preview-units', '/business-preview/customer-records', {
    refetchInterval: false,
  });

  const payload = asObject(activityQuery.data);
  const rows = asArray(payload.activities);
  const totalCount = Number(payload.totalCount ?? rows.length);
  const serverPage = Number(payload.page ?? page);
  const serverPageSize = Number(payload.pageSize ?? pageSize);
  const totalPages = Math.max(1, Math.ceil(totalCount / Math.max(1, serverPageSize)));

  const filterOptions = asObject(payload.filterOptions);
  const unitOptions = useMemo(() => {
    const serverUnits = asArray(filterOptions.businessUnits);
    if (serverUnits.length > 0) return serverUnits;
    return asArray(previewQuery.data?.rows).map((u) => ({
      id: u.business_unit_id,
      name: u.business_unit,
    }));
  }, [filterOptions.businessUnits, previewQuery.data]);

  const providerOptions = useMemo(() => {
    const serverProviders = asArray(filterOptions.providers);
    if (serverProviders.length > 0) return serverProviders;
    return [{ code: 'openai_chatgpt', name: 'ChatGPT' }];
  }, [filterOptions.providers]);

  const departmentOptions = useMemo(() => {
    const serverDepts = asArray(filterOptions.departments);
    if (serverDepts.length > 0) return serverDepts;
    return ['CRM', 'Operations'];
  }, [filterOptions.departments]);

  const statusOptions = useMemo(() => {
    const serverStatuses = asArray(filterOptions.statuses);
    if (serverStatuses.length > 0) return serverStatuses;
    return ['completed', 'pending_approval', 'approved', 'blocked', 'failed'];
  }, [filterOptions.statuses]);

  function applyFilters(e) {
    e?.preventDefault?.();
    setPage(1);
    setAppliedFilters(filters);
  }

  function resetFilters() {
    setFilters(DEFAULT_FILTERS);
    setAppliedFilters(DEFAULT_FILTERS);
    setPage(1);
  }

  const hasActiveFilters = Object.values(appliedFilters).some((v) => String(v || '').trim() !== '');

  const columns = [
    {
      key: 'business_summary',
      label: 'Business Action',
      render: (r) => (
        <div className="min-w-0">
          <div className="font-medium text-slate-900 cwp-ai-wrap-text">{r.business_summary || 'AI operation'}</div>
          {r.capability_key && (
            <div className="text-[11px] font-mono text-slate-500">{r.capability_key}</div>
          )}
        </div>
      ),
    },
    {
      key: 'provider_name',
      label: 'AI Provider',
      render: (r) => <span>{r.provider_name || r.provider_code || 'ChatGPT'}</span>,
    },
    {
      key: 'business_unit',
      label: 'Business Unit',
      render: (r) => <span>{r.business_unit || '—'}</span>,
    },
    {
      key: 'affected_entity_id',
      label: 'Affected Record',
      render: (r) =>
        r.affected_entity_id ? (
          <Link
            href={customerOverviewHref(r.affected_entity_id)}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
          >
            <AppIcon name="folder_shared" size={14} />
            <span>{r.affected_customer_code || r.customer_code || 'Open record'}</span>
          </Link>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'occurred_at',
      label: 'Requested / Completed (IST)',
      render: (r) => (
        <div className="whitespace-nowrap">
          <div>{formatIstCompact(r.occurred_at)}</div>
          {r.finished_at && (
            <div className="text-[11px] text-slate-500">Done: {formatIstCompact(r.finished_at)}</div>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        const meta = getApprovalStateMeta(r.status);
        return <StatusBadge label={meta.label} tone={meta.tone} dot />;
      },
    },
    {
      key: 'actions',
      label: 'Details',
      render: (r) => (
        <Button size="xs" variant="secondary" onClick={() => setSelectedActivity(r)}>
          View details
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      {/* Server-side Filter Bar */}
      <Card title="Activity Filters" subtitle="Filter recorded AI read, proposal, and execution history (IST)">
        <form onSubmit={applyFilters} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <Input
              label="Search"
              leadingIcon="search"
              placeholder="Action, customer code, provider..."
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
            />
            <Select
              label="Status"
              value={filters.status}
              onChange={(e) => setFilters((prev) => ({ ...prev, status: e.target.value }))}
            >
              <option value="">All statuses</option>
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {getApprovalStateMeta(st).label}
                </option>
              ))}
            </Select>
            <Select
              label="Business Department"
              value={filters.department}
              onChange={(e) => setFilters((prev) => ({ ...prev, department: e.target.value }))}
            >
              <option value="">All departments</option>
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </Select>
            <Select
              label="AI Provider"
              value={filters.providerCode}
              onChange={(e) => setFilters((prev) => ({ ...prev, providerCode: e.target.value }))}
            >
              <option value="">All providers</option>
              {providerOptions.map((p) => {
                const code = p.provider_code || p.code || p;
                const label = p.display_name || p.name || humanize(code);
                return (
                  <option key={code} value={code}>
                    {label}
                  </option>
                );
              })}
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
            <Select
              label="Business Unit"
              value={filters.businessUnitId}
              onChange={(e) => setFilters((prev) => ({ ...prev, businessUnitId: e.target.value }))}
            >
              <option value="">All business units</option>
              {unitOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
            <Input
              label="From Date (IST)"
              type="date"
              value={filters.fromDate}
              onChange={(e) => setFilters((prev) => ({ ...prev, fromDate: e.target.value }))}
            />
            <Input
              label="To Date (IST)"
              type="date"
              value={filters.toDate}
              onChange={(e) => setFilters((prev) => ({ ...prev, toDate: e.target.value }))}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" variant="primary" icon="filter_alt">
                Apply Filters
              </Button>
              {hasActiveFilters && (
                <Button type="button" size="sm" variant="secondary" icon="replay" onClick={resetFilters}>
                  Reset
                </Button>
              )}
            </div>
          </div>
        </form>
      </Card>

      {/* Activity Table + Server Pagination */}
      <Card padding="p-0">
        <AiQueryState query={activityQuery} label="Loading AI activity log..." rows={5}>
          {() => (
            <>
              <DataTable
                ariaLabel="AI Activity Log"
                columns={columns}
                rows={rows}
                keyField="id"
                hidePagination={true}
                onRowClick={(r) => setSelectedActivity(r)}
                emptyTitle={hasActiveFilters ? 'No matching activity records' : 'No AI activity recorded yet'}
                emptyDescription={
                  hasActiveFilters
                    ? 'Try clearing or broadening your filter criteria.'
                    : 'Authorize and test your ChatGPT connection to record real operations.'
                }
              />
              {totalCount > 0 && (
                <div className="cwp-pagination flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-200 text-xs text-slate-600">
                  <span>
                    Showing {Math.min(totalCount, (serverPage - 1) * serverPageSize + 1)}–
                    {Math.min(totalCount, (serverPage - 1) * serverPageSize + rows.length)} of {totalCount} records
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={serverPage <= 1 || activityQuery.isFetching}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="px-2 font-medium tabular-nums">
                      Page {serverPage} / {totalPages}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={serverPage >= totalPages || activityQuery.isFetching}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </AiQueryState>
      </Card>

      <ActivityDetailDrawer
        item={selectedActivity}
        onClose={() => setSelectedActivity(null)}
      />
    </div>
  );
}
