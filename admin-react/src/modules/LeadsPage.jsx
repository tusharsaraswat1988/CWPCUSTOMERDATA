import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';

const STAGES = ['new', 'contacted', 'quoted', 'followup', 'won', 'lost'];

function normalizeLeadCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'none' || s === 'no service') return 'dcc';
  if (s.includes('solar')) return 'solar_cleaning';
  if (s.includes('wash')) return 'car_washing';
  if (s.includes('detail')) return 'detailing';
  return 'dcc';
}

function parseSolarPanelCount(raw) {
  const str = String(raw || '').trim();
  const match = str.match(/(\d+)\s*(?:panel|panels|p\b)/i)
    || str.match(/(?:panel|panels)\s*[:=-]?\s*(\d+)/i)
    || str.match(/^(\d+)$/);
  if (!match) return null;
  const n = parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const CATEGORY_LABELS = {
  dcc: 'Daily Car Cleaning',
  car_washing: 'Car Washing',
  solar_cleaning: 'Solar Cleaning',
  detailing: 'Detailing',
};

const STAGE_LABELS = {
  new: 'New',
  contacted: 'Contacted',
  quoted: 'Quoted',
  followup: 'Follow-up',
  won: 'Won',
  lost: 'Lost',
  converted: 'Converted',
};

const EMPTY_LEAD = {
  id: '',
  name: '',
  phone: '',
  address: '',
  vehicle: '',
  serviceCategory: 'dcc',
  stage: 'new',
  notes: '',
};

export default function LeadsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { hasPermission } = useAuth();
  const canWriteLeads = hasPermission('crm.leads.write');
  const canConvertLeads = hasPermission('crm.leads.convert');

  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState(EMPTY_LEAD);
  const [formErrors, setFormErrors] = useState({});
  const [noteTarget, setNoteTarget] = useState(null);
  const [noteText, setNoteText] = useState('');

  const leadsQuery = useQuery({
    queryKey: ['leads'],
    queryFn: () => restRequest('/api/v1/crm/leads'),
    staleTime: 30_000,
  });

  const leads = Array.isArray(leadsQuery.data)
    ? leadsQuery.data
    : (leadsQuery.data?.leads || leadsQuery.data?.data || []);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      const stage = String(l.stage || l.leadStatus || 'new').toLowerCase();
      if (stageFilter !== 'all' && stage !== stageFilter) return false;
      if (!q) return true;
      return `${l.name || l.customerName || ''} ${l.phone || l.customerNumber || ''} ${l.address || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [leads, search, stageFilter]);

  const saveLeadMutation = useMutation({
    mutationFn: async (data) => {
      const cleanPhone = String(data.phone || '').replace(/\D/g, '').slice(-10);
      const isSolar = data.serviceCategory === 'solar_cleaning';
      const parsedPanelCount = isSolar ? parseSolarPanelCount(data.vehicle) : null;
      const leadData = {
        id: data.id || undefined,
        customerName: data.name.trim(),
        name: data.name.trim(),
        customerNumber: cleanPhone,
        phone: cleanPhone,
        address: data.address.trim(),
        vehicle: data.vehicle.trim(),
        ...(parsedPanelCount ? { panelCount: parsedPanelCount } : {}),
        serviceCategory: data.serviceCategory,
        isLead: true,
        tag: 'lead',
        leadStatus: data.stage,
        stage: data.stage,
        notes: data.notes.trim(),
      };
      return data.id
        ? restRequest(`/api/v1/crm/leads/${encodeURIComponent(data.id)}`, { method: 'PATCH', body: { leadData } })
        : restRequest('/api/v1/crm/leads', { method: 'POST', body: { customerData: leadData } });
    },
    onSuccess: (_, vars) => {
      toast.success(vars.id ? 'Lead updated.' : 'Lead added to pipeline.');
      setFormOpen(false);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save lead.'),
  });

  const stageMutation = useMutation({
    mutationFn: ({ leadId, stage }) =>
      restRequest(`/api/v1/crm/leads/${encodeURIComponent(leadId)}/transition`, {
        method: 'POST',
        body: { nextStage: stage },
      }),
    onSuccess: () => {
      toast.success('Lead stage updated.');
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to update stage.'),
  });

  const noteMutation = useMutation({
    mutationFn: ({ leadId, note }) =>
      restRequest(`/api/v1/crm/leads/${encodeURIComponent(leadId)}/notes`, {
        method: 'POST',
        body: { note },
      }),
    onSuccess: () => {
      toast.success('Note added.');
      setNoteTarget(null);
      setNoteText('');
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to add note.'),
  });

  const convertMutation = useMutation({
    mutationFn: (lead) =>
      restRequest(`/api/v1/crm/leads/${encodeURIComponent(lead.id)}/convert`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      toast.success('Lead converted to customer!');
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err) => toast.error(err.message || 'Could not convert lead.'),
  });

  function openCreate() {
    setFormErrors({});
    setFormState(EMPTY_LEAD);
    setFormOpen(true);
  }

  function openEdit(l) {
    setFormErrors({});
    const rawStage = String(l.stage || l.leadStatus || 'new').toLowerCase();
    setFormState({
      id: l.id,
      name: l.name || l.customerName || '',
      phone: l.phone || l.customerNumber || '',
      address: l.address || '',
      vehicle: l.vehicle || l.vehicleDetails || (l.panelCount ? `${l.panelCount} panels` : ''),
      serviceCategory: normalizeLeadCategory(l.serviceCategory || l.interestedService),
      stage: rawStage === 'open' ? 'new' : (STAGES.includes(rawStage) ? rawStage : 'new'),
      notes: l.notes || l.leadNotes || '',
    });
    setFormOpen(true);
  }

  function handleSave(e) {
    e.preventDefault();
    const errs = {};
    if (!formState.name.trim()) errs.name = 'Name is required.';
    if (String(formState.phone || '').replace(/\D/g, '').length < 10) errs.phone = 'Valid 10-digit phone required.';
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;
    saveLeadMutation.mutate(formState);
  }

  const columns = [
    {
      key: 'name',
      label: 'Lead',
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name || r.customerName || 'Unnamed'}</div>
          <div className="text-xs text-slate-500">{r.phone || r.customerNumber || '—'}</div>
        </div>
      ),
    },
    {
      key: 'serviceCategory',
      label: 'Interest',
      render: (r) => {
        const cat = String(r.serviceCategory || 'dcc').toLowerCase();
        return (
          <div>
            <div className="text-xs font-semibold text-slate-800">{CATEGORY_LABELS[cat] || cat.replace(/_/g, ' ')}</div>
            <div className="text-xs text-slate-500 truncate max-w-[180px]">
              {r.vehicle || (r.panelCount ? `${r.panelCount} panels` : '') || r.address || '—'}
            </div>
          </div>
        );
      },
    },
    {
      key: 'stage',
      label: 'Stage',
      sortable: true,
      render: (r) => {
        const st = String(r.stage || r.leadStatus || 'new').toLowerCase();
        if (!canWriteLeads || st === 'converted') {
          return <StatusBadge label={STAGE_LABELS[st] || st} tone={statusToneFor(st)} dot />;
        }
        return (
          <div className="flex items-center gap-2">
            <StatusBadge label={STAGE_LABELS[st] || st} tone={statusToneFor(st)} dot />
            <select
              aria-label={`Change stage for ${r.name || 'lead'}`}
              value={st}
              onChange={(e) => stageMutation.mutate({ leadId: r.id, stage: e.target.value })}
              className="text-xs font-medium rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-700"
            >
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABELS[s] || s}
                </option>
              ))}
            </select>
          </div>
        );
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          {canWriteLeads && (
            <>
              <Button variant="ghost" size="sm" icon="note_add" aria-label={`Add note for ${r.name || 'lead'}`} onClick={() => setNoteTarget(r)} title="Add note" />
              <Button variant="ghost" size="sm" icon="edit" aria-label={`Edit ${r.name || 'lead'}`} onClick={() => openEdit(r)} title="Edit lead" />
            </>
          )}
          {canConvertLeads && String(r.stage || r.leadStatus || '').toLowerCase() !== 'converted' && (
            <Button
              variant="tonal"
              size="sm"
              onClick={() => convertMutation.mutate(r)}
              loading={convertMutation.isPending}
            >
              Convert
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <Card
        padding="p-0"
        title="CRM Leads Pipeline"
        subtitle="Track inquiries, update stages, log follow-ups, and convert leads to customers"
        actions={
          canWriteLeads ? (
            <Button variant="primary" icon="add" onClick={openCreate}>
              New Lead
            </Button>
          ) : null
        }
      >
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px]">
            <Input
              placeholder="Search lead name, phone, address..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leadingIcon="search"
            />
          </div>
          <Select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Stages' },
              ...STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] || s })),
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          rows={filteredLeads}
          loading={leadsQuery.isLoading}
          error={leadsQuery.error}
          onRetry={() => leadsQuery.refetch()}
          emptyTitle="No leads found"
          ariaLabel="Leads table"
        />
      </Card>

      {/* Create / Edit Lead Dialog */}
      <Dialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={formState.id ? 'Edit Lead' : 'New Lead'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button type="submit" form="lead-form" variant="primary" loading={saveLeadMutation.isPending}>
              Save Lead
            </Button>
          </>
        }
      >
        <form id="lead-form" noValidate onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Lead Name"
            required
            value={formState.name}
            error={formErrors.name}
            onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
          />
          <Input
            label="Phone"
            required
            type="tel"
            value={formState.phone}
            error={formErrors.phone}
            onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))}
          />
          <Input
            label="Address"
            className="sm:col-span-2"
            value={formState.address}
            onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))}
          />
          <Select
            label="Service Category"
            value={formState.serviceCategory}
            onChange={(e) => setFormState((s) => ({ ...s, serviceCategory: e.target.value }))}
            options={[
              { value: 'dcc', label: 'Daily Car Cleaning' },
              { value: 'car_washing', label: 'Car Washing' },
              { value: 'solar_cleaning', label: 'Solar Cleaning' },
              { value: 'detailing', label: 'Detailing' },
            ]}
          />
          <Select
            label="Stage"
            value={formState.stage}
            onChange={(e) => setFormState((s) => ({ ...s, stage: e.target.value }))}
            options={STAGES.map((s) => ({ value: s, label: STAGE_LABELS[s] || s }))}
          />
          <Input
            label="Vehicle / Asset Info"
            placeholder={formState.serviceCategory === 'solar_cleaning' ? 'e.g. 8 panels' : 'e.g. UP 65 AB 1234 (Swift)'}
            className="sm:col-span-2"
            value={formState.vehicle}
            onChange={(e) => setFormState((s) => ({ ...s, vehicle: e.target.value }))}
          />
          <Textarea
            label="Notes"
            className="sm:col-span-2"
            value={formState.notes}
            onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Add Note Dialog */}
      <Dialog
        open={Boolean(noteTarget)}
        onClose={() => setNoteTarget(null)}
        title={`Add Note — ${noteTarget?.name || noteTarget?.customerName || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNoteTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={noteMutation.isPending}
              onClick={() => {
                if (!noteText.trim()) return;
                noteMutation.mutate({ leadId: noteTarget.id, note: noteText.trim() });
              }}
            >
              Save Note
            </Button>
          </>
        }
      >
        <Textarea
          label="Follow-up Note"
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          placeholder="Call outcome, quote shared, preferred callback time..."
          autoFocus
        />
      </Dialog>
    </div>
  );
}
