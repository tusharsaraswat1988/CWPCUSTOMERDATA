import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../../lib/apiClient';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
} from '../../components/ui';
import {
  AiQueryState,
  asArray,
  formatIst,
  formatIstCompact,
  getAiErrorMessage,
  getPriorityTone,
  getRequirementStatusTone,
  humanize,
  REQUIREMENT_PRIORITY_OPTIONS,
  REQUIREMENT_STATUS_OPTIONS,
  useAiQuery,
} from './aiHelpers';

const CAPABILITY_REQUEST_OPTIONS = [
  { value: '', label: 'Choose requested capability' },
  { value: 'crm.leads.create', label: 'Create lead' },
  { value: 'crm.customers.read', label: 'Find customer details' },
  { value: 'ops.staff.assign', label: 'Assign cleaning job to staff' },
  { value: 'finance.dues.view', label: 'Check customer dues' },
  { value: 'finance.payment.record', label: 'Record customer payment' },
  { value: 'other', label: 'Other AI capability request' },
];

function NewFeatureRequestDialog({ open, onClose }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const unitsQuery = useAiQuery('business-units-for-gaps', '/business-preview/customer-records', {
    enabled: open,
    refetchInterval: false,
  });

  const [businessUnitId, setBusinessUnitId] = useState('');
  const [businessObjective, setBusinessObjective] = useState('');
  const [capability, setCapability] = useState('');
  const [priority, setPriority] = useState('medium');
  const [description, setDescription] = useState('');

  const createMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/ai/requirements/record', {
        method: 'POST',
        body: {
          businessUnitId,
          capability,
          businessObjective: businessObjective.trim() || undefined,
          priority,
          description: description.trim(),
        },
      }),
    onSuccess: (data) => {
      toast.success(`Feature request recorded: ${data?.businessTitle || 'Saved'}`);
      setBusinessUnitId('');
      setBusinessObjective('');
      setCapability('');
      setPriority('medium');
      setDescription('');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
      onClose();
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to record feature request.'));
    },
  });

  const trimmedLen = description.trim().length;
  const canSubmit = Boolean(businessUnitId && capability && trimmedLen >= 12 && !createMutation.isPending);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New Feature Request"
      subtitle="Capture a real business workflow that the AI connector cannot complete yet"
      size="md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={createMutation.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon="save"
            disabled={!canSubmit}
            loading={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            Submit Feature Request
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-600">
          Repeated requests for the same business capability and business unit are automatically grouped while preserving every incident.
        </p>

        <AiQueryState query={unitsQuery} label="Loading business units..." rows={2}>
          {(data) => (
            <Select
              label="Business Unit"
              required
              value={businessUnitId}
              onChange={(e) => setBusinessUnitId(e.target.value)}
            >
              <option value="">Choose business unit</option>
              {asArray(data?.rows).map((u) => (
                <option key={u.business_unit_id} value={u.business_unit_id}>
                  {u.business_unit}
                </option>
              ))}
            </Select>
          )}
        </AiQueryState>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Requested Capability"
            required
            value={capability}
            onChange={(e) => setCapability(e.target.value)}
            options={CAPABILITY_REQUEST_OPTIONS}
          />
          <Select
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            options={REQUIREMENT_PRIORITY_OPTIONS}
          />
        </div>

        <Input
          label="Business Objective"
          placeholder="e.g., Speed up daily customer onboarding via ChatGPT"
          maxLength={200}
          value={businessObjective}
          onChange={(e) => setBusinessObjective(e.target.value)}
          hint="Optional short summary of the business outcome desired"
        />

        <Textarea
          label="What should AI do?"
          required
          rows={4}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="For example: Add a lead with their mobile number and preferred detailing package after checking for duplicates."
          hint={`${trimmedLen}/500 characters (minimum 12 characters)`}
        />

        {createMutation.isError && (
          <p role="alert" className="text-xs text-rose-700 font-medium">
            {getAiErrorMessage(createMutation.error, 'Unable to record this feature request.')}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function FeatureRequestDetailDrawer({ item, onClose, onNavigateCapabilities }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState(item?.status || 'identified');
  const [priority, setPriority] = useState(item?.priority || 'medium');

  useEffect(() => {
    if (item) {
      setStatus(item.status || 'identified');
      setPriority(item.priority || 'medium');
    }
  }, [item]);

  const incidentsQuery = useAiQuery(
    ['requirement-incidents', item?.id],
    `/requirements/${encodeURIComponent(item?.id || '')}/incidents`,
    { enabled: Boolean(item?.id), refetchInterval: false }
  );

  const updateMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/ai/requirements/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: { status, priority },
      }),
    onSuccess: () => {
      toast.success('Feature request updated.');
      queryClient.invalidateQueries({ queryKey: ['cwp-ai-governance'] });
    },
    onError: (err) => {
      toast.error(getAiErrorMessage(err, 'Unable to update feature request.'));
    },
  });

  const incidents = asArray(incidentsQuery.data?.incidents);
  const isDirty = item && (status !== item.status || priority !== item.priority);

  return (
    <Drawer
      open={Boolean(item)}
      onClose={onClose}
      title={item?.business_title || 'Feature Request Details'}
      subtitle={`${item?.department || 'General'} · ${item?.business_unit || 'All Units'}`}
      widthClass="max-w-2xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon="tune"
            onClick={() => {
              onClose();
              onNavigateCapabilities?.();
            }}
          >
            View Capabilities
          </Button>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {item && (
        <div className="space-y-4">
          {/* Status & Priority Update Card */}
          <Card title="Triage & Workflow" subtitle="Update review status and priority for this capability request">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={REQUIREMENT_STATUS_OPTIONS}
              />
              <Select
                label="Priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                options={REQUIREMENT_PRIORITY_OPTIONS}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500">
                Incidents: <strong className="text-slate-900 tabular-nums">{item.occurrence_count ?? 1}</strong> · Updated{' '}
                {formatIstCompact(item.updated_at)}
              </span>
              <Button
                size="sm"
                variant="primary"
                icon="save"
                disabled={!isDirty || updateMutation.isPending}
                loading={updateMutation.isPending}
                onClick={() => updateMutation.mutate()}
              >
                Save Changes
              </Button>
            </div>
          </Card>

          {/* Specification Details */}
          <Card title="Business Specification">
            <dl className="grid grid-cols-1 gap-3 text-xs">
              {item.business_objective && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Business Objective</dt>
                  <dd className="mt-0.5 text-slate-900 cwp-ai-wrap-text">{item.business_objective}</dd>
                </div>
              )}
              {item.current_limitation && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Current Limitation</dt>
                  <dd className="mt-0.5 text-slate-700 cwp-ai-wrap-text">{item.current_limitation}</dd>
                </div>
              )}
              {item.expected_outcome && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Expected Outcome</dt>
                  <dd className="mt-0.5 text-slate-700 cwp-ai-wrap-text">{item.expected_outcome}</dd>
                </div>
              )}
              {item.example_scenario && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Example Scenario</dt>
                  <dd className="mt-0.5 text-slate-700 cwp-ai-wrap-text">{item.example_scenario}</dd>
                </div>
              )}
              {item.temporary_workaround && (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Temporary Workaround</dt>
                  <dd className="mt-0.5 text-slate-700 cwp-ai-wrap-text">{item.temporary_workaround}</dd>
                </div>
              )}
            </dl>
          </Card>

          {/* Recorded Incidents */}
          <Card title="Recorded Incidents" subtitle="Individual AI attempts or owner submissions grouped under this request">
            {incidentsQuery.isPending ? (
              <p className="text-xs text-slate-500">Loading recorded incidents...</p>
            ) : incidentsQuery.isError ? (
              <p className="text-xs text-slate-500">
                Incident history unavailable ({incidentsQuery.error?.message || 'endpoint unavailable'}).
              </p>
            ) : incidents.length === 0 ? (
              <p className="text-xs text-slate-500">No individual incidents recorded yet.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {incidents.map((inc) => (
                  <li key={inc.id} className="py-2 first:pt-0 last:pb-0 text-xs space-y-0.5">
                    <p className="font-medium text-slate-900 cwp-ai-wrap-text">
                      {inc.original_intent_summary || inc.incident_summary}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {humanize(inc.failure_classification, 'Capability missing')} ·{' '}
                      {humanize(inc.source_provider, 'ChatGPT')} ·{' '}
                      {formatIst(inc.occurred_at || inc.created_at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </Drawer>
  );
}

export function AiFeatureRequestsPanel({ onNavigateCapabilities }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);

  const reqQuery = useAiQuery('requirements', '/requirements?limit=100');
  const rows = asArray(reqQuery.data?.requirements);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (!q) return true;
      return [r.business_title, r.department, r.business_unit, r.business_objective]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [rows, search, statusFilter]);

  const activeItem = useMemo(() => {
    if (!selectedItem) return null;
    return rows.find((r) => r.id === selectedItem.id) || selectedItem;
  }, [rows, selectedItem]);

  const columns = [
    {
      key: 'business_title',
      label: 'Feature Request',
      render: (r) => (
        <div className="min-w-0">
          <div className="font-medium text-slate-900 cwp-ai-wrap-text">{r.business_title || 'Feature Request'}</div>
          {r.business_objective && (
            <div className="text-[11px] text-slate-500 line-clamp-1 cwp-ai-wrap-text">{r.business_objective}</div>
          )}
        </div>
      ),
    },
    {
      key: 'department',
      label: 'Department / Unit',
      render: (r) => (
        <div>
          <div className="text-slate-800">{r.department || 'General'}</div>
          <div className="text-[11px] text-slate-500">{r.business_unit || 'All Units'}</div>
        </div>
      ),
    },
    {
      key: 'priority',
      label: 'Priority',
      render: (r) => <StatusBadge label={humanize(r.priority, 'Medium')} tone={getPriorityTone(r.priority)} />,
    },
    {
      key: 'occurrence_count',
      label: 'Incidents',
      render: (r) => <span className="tabular-nums font-medium">{r.occurrence_count ?? 1}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge label={humanize(r.status)} tone={getRequirementStatusTone(r.status)} dot />,
    },
    {
      key: 'updated_at',
      label: 'Updated (IST)',
      render: (r) => <span className="whitespace-nowrap">{formatIstCompact(r.updated_at)}</span>,
    },
    {
      key: 'actions',
      label: 'Details',
      render: (r) => (
        <Button size="xs" variant="secondary" onClick={() => setSelectedItem(r)}>
          View
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <Card
        title="Feature Requests"
        subtitle="Track requested AI business capabilities, grouped incidents, and delivery priority"
        actions={
          <Button size="sm" variant="primary" icon="add" onClick={() => setNewDialogOpen(true)}>
            New Feature Request
          </Button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="sm:col-span-2">
            <Input
              label="Search Feature Requests"
              leadingIcon="search"
              placeholder="Search by title, department, or business unit..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            label="Filter by Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            {REQUIREMENT_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      <Card padding="p-0">
        <AiQueryState query={reqQuery} label="Loading feature requests..." rows={4}>
          {() => (
            <DataTable
              ariaLabel="Feature Requests"
              columns={columns}
              rows={filtered}
              keyField="id"
              pageSize={20}
              onRowClick={(r) => setSelectedItem(r)}
              emptyTitle="No feature requests found"
              emptyDescription="Use 'New Feature Request' to record a capability gap for future implementation."
            />
          )}
        </AiQueryState>
      </Card>

      <NewFeatureRequestDialog open={newDialogOpen} onClose={() => setNewDialogOpen(false)} />

      <FeatureRequestDetailDrawer
        item={activeItem}
        onClose={() => setSelectedItem(null)}
        onNavigateCapabilities={onNavigateCapabilities}
      />
    </div>
  );
}
