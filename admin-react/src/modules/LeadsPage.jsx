import React, { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { CustomerSearchSelector } from '../components/CustomerSearchSelector';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
import {
  CustomerAddressForm,
  createEmptyAddressDraft,
  draftToLocationPayload,
  locationRecordToDraft,
  validateAddressDraft,
} from '../components/CustomerAddressForm';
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
  open: 'Open',
  new: 'New',
  contacted: 'Contacted',
  quoted: 'Quoted',
  followup: 'Follow-up',
  won: 'Won',
  lost: 'Lost',
  converted: 'Converted',
};

function toTitleCase(str) {
  return String(str || '')
    .trim()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function getIstDateKey(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatShortDate(value) {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatInrAmount(amount) {
  if (amount === null || amount === undefined || amount === '') return null;
  const num = Number(amount);
  if (!Number.isFinite(num)) return null;
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

const LEAD_SOURCE_OPTIONS = [
  { value: '', label: '— Select Source —' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'google', label: 'Google' },
  { value: 'justdial', label: 'Justdial' },
  { value: 'reference', label: 'Reference' },
  { value: 'other', label: 'Other' },
];

const LEAD_SOURCE_LABELS = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  google: 'Google',
  justdial: 'Justdial',
  reference: 'Reference',
  other: 'Other',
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
  businessUnitId: '',
  leadSource: '',
  referenceMode: 'existing',
  referrerCustomerId: '',
  referrerNameSnapshot: '',
  otherSourceName: '',
  quotationDiscussed: false,
  quotedAmount: '',
  includeAddress: false,
  addressDraft: createEmptyAddressDraft(),
};

function hasAddressDraftContent(draft) {
  if (!draft) return false;
  return Boolean(
    String(draft.houseUnitDetails || '').trim() ||
    String(draft.locality || '').trim() ||
    String(draft.buildingSociety || '').trim() ||
    String(draft.streetRoad || '').trim() ||
    String(draft.landmark || '').trim() ||
    String(draft.gateEntryInstructions || '').trim() ||
    String(draft.parkingDetails || '').trim() ||
    String(draft.addressNotes || '').trim() ||
    String(draft.onsiteContactName || '').trim() ||
    String(draft.onsiteContactMobile || '').trim() ||
    String(draft.googleMapsUrl || '').trim() ||
    (draft.latitude != null && draft.longitude != null)
  );
}

export default function LeadsPage() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { hasPermission } = useAuth();
  const canWriteLeads = hasPermission('crm.leads.write');
  const canConvertLeads = hasPermission('crm.leads.convert');
  const canReadCustomers = hasPermission('crm.customers.read');

  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState(EMPTY_LEAD);
  const [formErrors, setFormErrors] = useState({});
  const [noteTarget, setNoteTarget] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [convertTarget, setConvertTarget] = useState(null);
  const [convertForm, setConvertForm] = useState({
    name: '',
    phone: '',
    email: '',
    serviceCategory: 'dcc',
    vehicle: '',
    notes: '',
    includeAddress: false,
    addressDraft: createEmptyAddressDraft(),
  });
  const [convertErrors, setConvertErrors] = useState({});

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
    const todayKey = getIstDateKey(new Date());
    const daysAgoKey = (days) => {
      const d = new Date();
      d.setDate(d.getDate() - days);
      return getIstDateKey(d);
    };

    return leads.filter((l) => {
      const rawStage = String(l.stage || l.leadStatus || 'new').toLowerCase();
      const normalizedStage = rawStage === 'open' ? 'new' : rawStage;
      if (stageFilter !== 'all' && normalizedStage !== stageFilter && rawStage !== stageFilter) return false;

      const src = String(l.leadSource || l.lead_source || '').toLowerCase();
      if (sourceFilter === 'unspecified' && src) return false;
      if (sourceFilter !== 'all' && sourceFilter !== 'unspecified' && src !== sourceFilter) return false;

      if (dateFilter !== 'all') {
        const createdKey = getIstDateKey(l.createdAt || l.created_at);
        if (!createdKey) return false;
        if (dateFilter === 'today' && createdKey !== todayKey) return false;
        if (dateFilter === '7d' && createdKey < daysAgoKey(6)) return false;
        if (dateFilter === '30d' && createdKey < daysAgoKey(29)) return false;
        if (dateFilter === 'custom') {
          if (customDateFrom && createdKey < customDateFrom) return false;
          if (customDateTo && createdKey > customDateTo) return false;
        }
      }

      if (!q) return true;
      return `${l.name || l.customerName || ''} ${l.phone || l.customerNumber || ''} ${l.address || ''} ${l.referrerNameSnapshot || l.referrer_name_snapshot || ''} ${l.otherSourceName || l.other_source_name || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [leads, search, stageFilter, sourceFilter, dateFilter, customDateFrom, customDateTo]);

  const saveLeadMutation = useMutation({
    mutationFn: async (data) => {
      const cleanPhone = String(data.phone || '').replace(/\D/g, '').slice(-10);
      const isSolar = data.serviceCategory === 'solar_cleaning';
      const parsedPanelCount = isSolar ? parseSolarPanelCount(data.vehicle) : null;
      const includeStructuredAddr = Boolean(data.includeAddress && hasAddressDraftContent(data.addressDraft));
      const locationPayload = includeStructuredAddr ? draftToLocationPayload(data.addressDraft) : null;
      const leadData = {
        id: data.id || undefined,
        customerName: data.name.trim(),
        name: data.name.trim(),
        customerNumber: cleanPhone,
        phone: cleanPhone,
        address: locationPayload ? locationPayload.addressText : (data.address || '').trim(),
        ...(locationPayload ? { locations: [locationPayload] } : {}),
        vehicle: data.vehicle.trim(),
        ...(parsedPanelCount ? { panelCount: parsedPanelCount } : {}),
        serviceCategory: data.serviceCategory,
        isLead: true,
        tag: 'lead',
        leadStatus: data.stage,
        stage: data.stage,
        notes: data.notes.trim(),
        leadSource: data.leadSource || null,
        referrerCustomerId:
          data.leadSource === 'reference' && data.referenceMode === 'existing'
            ? (data.referrerCustomerId || null)
            : null,
        referrerNameSnapshot:
          data.leadSource === 'reference'
            ? (data.referrerNameSnapshot.trim() || null)
            : null,
        otherSourceName:
          data.leadSource === 'other'
            ? (data.otherSourceName.trim() || null)
            : null,
        quotationDiscussed: Boolean(data.quotationDiscussed),
        quotedAmount:
          data.quotationDiscussed && String(data.quotedAmount ?? '').trim() !== ''
            ? Number(data.quotedAmount)
            : null,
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
    mutationFn: ({ leadId, payload }) =>
      restRequest(`/api/v1/crm/leads/${encodeURIComponent(leadId)}/convert`, {
        method: 'POST',
        body: payload,
      }),
    onSuccess: (result, variables) => {
      toast.success(result?.idempotentReplay ? 'This lead was already converted. Showing the existing customer.' : 'Lead converted to customer!');
      setConvertTarget(null);
      setConvertErrors({});
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      const customerId = result?.customer?.id;
      if (variables.openCustomer && canReadCustomers && customerId) {
        navigate(`/customers?customerId=${encodeURIComponent(customerId)}&tab=overview`);
      }
    },
    onError: (err) => {
      toast.error(err.message || 'Could not convert lead.');
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  function openConvertReview(l) {
    setConvertErrors({});
    const primaryLoc = Array.isArray(l.locations) && l.locations.length > 0
      ? (l.locations.find((loc) => loc.isPrimary || loc.is_primary) || l.locations[0])
      : null;
    const hasExistingAddress = Boolean(primaryLoc || String(l.address || '').trim());
    const addressDraft = primaryLoc
      ? locationRecordToDraft(primaryLoc)
      : createEmptyAddressDraft({
          legacyAddressText: l.address || '',
          needsAddressReview: Boolean(String(l.address || '').trim()),
          googleMapsUrl: l.googleMapsUrl || '',
          latitude: l.latitude ?? null,
          longitude: l.longitude ?? null,
        });
    setConvertTarget(l);
    setConvertForm({
      name: l.name || l.customerName || '',
      phone: l.phone || l.customerNumber || '',
      email: l.email || '',
      serviceCategory: normalizeLeadCategory(l.serviceCategory || l.interestedService),
      vehicle: l.vehicle || l.vehicleDetails || (l.panelCount ? `${l.panelCount} panels` : ''),
      notes: '',
      includeAddress: hasExistingAddress,
      addressDraft,
    });
  }

  function handleConfirmConvert(e) {
    e.preventDefault();
    if (!convertTarget) return;
    const errs = {};
    if (!convertForm.name.trim()) errs.name = 'Customer name is required.';
    const cleanPhone = String(convertForm.phone || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      errs.phone = 'Valid 10-digit Indian mobile number (starting with 6-9) is required.';
    }
    const useStructuredAddr = Boolean(convertForm.includeAddress && hasAddressDraftContent(convertForm.addressDraft));
    if (useStructuredAddr) {
      const addrErrs = validateAddressDraft(convertForm.addressDraft);
      if (Object.keys(addrErrs).length > 0) {
        errs.address = addrErrs;
      }
    }
    setConvertErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const isSolar = convertForm.serviceCategory === 'solar_cleaning';
    const parsedPanelCount = isSolar ? parseSolarPanelCount(convertForm.vehicle) : null;
    const locationPayload = useStructuredAddr ? draftToLocationPayload(convertForm.addressDraft) : null;
    const payload = {
      name: convertForm.name.trim(),
      customerName: convertForm.name.trim(),
      phone: cleanPhone,
      email: convertForm.email.trim() || null,
      serviceCategory: CATEGORY_LABELS[convertForm.serviceCategory] || convertForm.serviceCategory,
      interestedService: CATEGORY_LABELS[convertForm.serviceCategory] || convertForm.serviceCategory,
      vehicle: convertForm.vehicle.trim(),
      ...(parsedPanelCount ? { panelCount: parsedPanelCount } : {}),
      ...(locationPayload
        ? { locations: [locationPayload], addressText: locationPayload.addressText, address: locationPayload.addressText }
        : (convertTarget.address ? { addressText: convertTarget.address } : {})),
      ...(convertForm.notes.trim() ? { notes: convertForm.notes.trim() } : {}),
    };

    convertMutation.mutate({ leadId: convertTarget.id, payload, openCustomer: e.nativeEvent?.submitter?.value === 'open_customer' });
  }

  function openCreate() {
    setFormErrors({});
    setFormState({ ...EMPTY_LEAD, addressDraft: createEmptyAddressDraft() });
    setFormOpen(true);
  }

  function openEdit(l) {
    setFormErrors({});
    const rawStage = String(l.stage || l.leadStatus || 'new').toLowerCase();
    const src = String(l.leadSource || l.lead_source || '').toLowerCase();
    const refId = l.referrerCustomerId || l.referrer_customer_id || '';
    const refName = l.referrerNameSnapshot || l.referrer_name_snapshot || '';
    const qDiscussed = Boolean(l.quotationDiscussed ?? l.quotation_discussed);
    const qAmt = l.quotedAmount ?? l.quoted_amount;
    const primaryLoc = Array.isArray(l.locations) && l.locations.length > 0
      ? (l.locations.find((loc) => loc.isPrimary || loc.is_primary) || l.locations[0])
      : null;
    const hasExistingAddress = Boolean(primaryLoc || String(l.address || '').trim());
    const addressDraft = primaryLoc
      ? locationRecordToDraft(primaryLoc)
      : createEmptyAddressDraft({
          legacyAddressText: l.address || '',
          needsAddressReview: Boolean(String(l.address || '').trim()),
          googleMapsUrl: l.googleMapsUrl || '',
          latitude: l.latitude ?? null,
          longitude: l.longitude ?? null,
        });
    setFormState({
      id: l.id,
      name: l.name || l.customerName || '',
      phone: l.phone || l.customerNumber || '',
      address: l.address || '',
      vehicle: l.vehicle || l.vehicleDetails || (l.panelCount ? `${l.panelCount} panels` : ''),
      serviceCategory: normalizeLeadCategory(l.serviceCategory || l.interestedService),
      stage: rawStage === 'open' ? 'new' : (STAGES.includes(rawStage) ? rawStage : 'new'),
      notes: l.notes || l.leadNotes || '',
      businessUnitId: l.businessUnitId || l.business_unit_id || '',
      leadSource: src,
      referenceMode: src === 'reference' && !refId && refName ? 'manual' : 'existing',
      referrerCustomerId: refId,
      referrerNameSnapshot: refName,
      otherSourceName: l.otherSourceName || l.other_source_name || '',
      quotationDiscussed: qDiscussed,
      quotedAmount: qDiscussed && qAmt !== null && qAmt !== undefined ? String(qAmt) : '',
      includeAddress: hasExistingAddress,
      addressDraft,
    });
    setFormOpen(true);
  }

  function handleSave(e) {
    e.preventDefault();
    const errs = {};
    if (!formState.name.trim()) errs.name = 'Name is required.';
    if (String(formState.phone || '').replace(/\D/g, '').length < 10) errs.phone = 'Valid 10-digit phone required.';
    if (formState.leadSource === 'reference') {
      if (formState.referenceMode === 'existing' && !formState.referrerCustomerId) {
        errs.referrerCustomerId = 'Select an existing customer or switch to manual referrer name.';
      } else if (formState.referenceMode === 'manual' && !formState.referrerNameSnapshot.trim()) {
        errs.referrerNameSnapshot = 'Referrer name is required.';
      }
    }
    if (formState.leadSource === 'other' && !formState.otherSourceName.trim()) {
      errs.otherSourceName = 'Please specify the source name.';
    }
    if (formState.quotationDiscussed && String(formState.quotedAmount ?? '').trim() !== '') {
      const amt = Number(formState.quotedAmount);
      if (!Number.isFinite(amt) || amt < 0) {
        errs.quotedAmount = 'Quoted amount must be a valid non-negative number.';
      }
    }
    if (formState.includeAddress && hasAddressDraftContent(formState.addressDraft)) {
      const addrErrs = validateAddressDraft(formState.addressDraft);
      if (Object.keys(addrErrs).length > 0) {
        errs.address = addrErrs;
      }
    }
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
          <div className="text-xs text-slate-500 mt-0.5">{r.phone || r.customerNumber || '—'}</div>
        </div>
      ),
    },
    {
      key: 'serviceCategory',
      label: 'Interest',
      render: (r) => {
        const normCat = normalizeLeadCategory(r.serviceCategory || r.interestedService);
        const catLabel = CATEGORY_LABELS[normCat] || toTitleCase(r.serviceCategory || 'Daily Car Cleaning');
        return (
          <div>
            <div className="text-xs font-semibold text-slate-800">{catLabel}</div>
            <div className="text-xs text-slate-500 truncate max-w-[200px]">
              {r.vehicle || (r.panelCount ? `${r.panelCount} panels` : '') || r.address || '—'}
            </div>
          </div>
        );
      },
    },
    {
      key: 'leadSource',
      label: 'Source',
      render: (r) => {
        const src = String(r.leadSource || r.lead_source || '').toLowerCase();
        const otherName = r.otherSourceName || r.other_source_name || '';
        const refName = r.referrerNameSnapshot || r.referrer_name_snapshot || '';
        const srcLabel = src === 'other' && otherName
          ? toTitleCase(otherName)
          : (LEAD_SOURCE_LABELS[src] || (src ? toTitleCase(src) : ''));
        if (!srcLabel) {
          return <span className="text-xs text-slate-400">—</span>;
        }
        return (
          <div>
            <StatusBadge
              label={srcLabel}
              tone={src === 'reference' ? 'info' : 'neutral'}
              className="text-[11px] px-2 py-0.5"
            />
            {src === 'reference' && refName && (
              <div className="text-[11px] text-slate-500 truncate max-w-[160px] mt-0.5">
                Ref: {refName}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'quotedAmount',
      label: 'Quote & Added',
      render: (r) => {
        const qDiscussed = Boolean(r.quotationDiscussed ?? r.quotation_discussed);
        const formattedAmt = formatInrAmount(r.quotedAmount ?? r.quoted_amount);
        const createdLabel = formatShortDate(r.createdAt || r.created_at);
        return (
          <div>
            <div className="text-xs font-semibold text-slate-800">
              {formattedAmt ? (
                <span className="text-emerald-700">{formattedAmt}</span>
              ) : qDiscussed ? (
                <span className="text-amber-700">Quoted</span>
              ) : (
                <span className="text-slate-400 font-normal">No quote</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{createdLabel}</div>
          </div>
        );
      },
    },
    {
      key: 'stage',
      label: 'Stage',
      sortable: true,
      render: (r) => {
        const rawSt = String(r.stage || r.leadStatus || 'new').toLowerCase();
        const badgeLabel = STAGE_LABELS[rawSt] || toTitleCase(rawSt);
        const selectValue = rawSt === 'open' ? 'new' : (STAGES.includes(rawSt) ? rawSt : 'new');
        if (!canWriteLeads || rawSt === 'converted') {
          return <StatusBadge label={badgeLabel} tone={statusToneFor(rawSt)} dot />;
        }
        return (
          <div className="flex items-center gap-2">
            <StatusBadge label={badgeLabel} tone={statusToneFor(rawSt)} dot />
            <select
              aria-label={`Change stage for ${r.name || 'lead'}`}
              value={selectValue}
              onChange={(e) => stageMutation.mutate({ leadId: r.id, stage: e.target.value })}
              className="text-xs font-medium rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-700"
            >
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABELS[s] || toTitleCase(s)}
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
              <Button variant="secondary" size="sm" icon="edit" aria-label={`Edit ${r.name || 'lead'}`} onClick={() => openEdit(r)} title="Edit lead">
                Edit
              </Button>
            </>
          )}
          {canConvertLeads && String(r.stage || r.leadStatus || '').toLowerCase() !== 'converted' && (
            <Button
              variant="tonal"
              size="sm"
              onClick={() => openConvertReview(r)}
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
      {!leadsQuery.isLoading && !leadsQuery.isError && (
        <CompactKpiStrip columnsClass="grid-cols-2 sm:grid-cols-4 lg:grid-cols-7" items={['all', ...STAGES].map((stage) => ({ id: stage, label: stage === 'all' ? 'All leads' : STAGE_LABELS[stage] || stage, value: stage === 'all' ? leads.length : leads.filter((l) => { const s = String(l.stage || l.leadStatus || 'new').toLowerCase(); return (s === 'open' ? 'new' : s) === stage; }).length, active: stageFilter === stage, onClick: () => setStageFilter(stage) }))} />
      )}
      <Card
        padding="p-0"
        title="Lead directory"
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
              placeholder="Search lead name, phone, address, referrer..."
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
          <Select
            aria-label="Filter by lead source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Sources' },
              { value: 'facebook', label: 'Facebook' },
              { value: 'instagram', label: 'Instagram' },
              { value: 'google', label: 'Google' },
              { value: 'justdial', label: 'Justdial' },
              { value: 'reference', label: 'Reference' },
              { value: 'other', label: 'Other' },
              { value: 'unspecified', label: 'No Source' },
            ]}
          />
          <Select
            aria-label="Filter by date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Dates' },
              { value: 'today', label: 'Today' },
              { value: '7d', label: 'Last 7 Days' },
              { value: '30d', label: 'Last 30 Days' },
              { value: 'custom', label: 'Custom Range' },
            ]}
          />
          {dateFilter === 'custom' && (
            <div className="flex items-center gap-2">
              <Input
                type="date"
                aria-label="From date"
                value={customDateFrom}
                onChange={(e) => setCustomDateFrom(e.target.value)}
              />
              <span className="text-xs text-slate-400">to</span>
              <Input
                type="date"
                aria-label="To date"
                value={customDateTo}
                onChange={(e) => setCustomDateTo(e.target.value)}
              />
            </div>
          )}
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
        size={formState.includeAddress ? 'lg' : 'md'}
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
          <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-xs font-semibold text-slate-700">Service Address (Optional)</span>
                <p className="text-[11px] text-slate-500">
                  Structured to match customer addresses for seamless conversion; not required to save a lead.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={formState.includeAddress ? 'close' : 'add_location_alt'}
                onClick={() => setFormState((s) => ({
                  ...s,
                  includeAddress: !s.includeAddress,
                  ...(s.includeAddress ? { address: '', addressDraft: createEmptyAddressDraft() } : {}),
                }))}
              >
                {formState.includeAddress ? 'Skip Address' : 'Add Address'}
              </Button>
            </div>
            {formState.includeAddress && (
              <CustomerAddressForm
                value={formState.addressDraft}
                onChange={(nextDraft) => setFormState((s) => ({ ...s, addressDraft: nextDraft }))}
                errors={formErrors.address || {}}
                showErrors={Boolean(formErrors.address)}
              />
            )}
          </div>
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
          <Select
            label="Lead Source"
            value={formState.leadSource}
            onChange={(e) => {
              const nextSrc = e.target.value;
              setFormState((s) => ({
                ...s,
                leadSource: nextSrc,
                ...(nextSrc !== 'reference' ? { referrerCustomerId: '', referrerNameSnapshot: '' } : {}),
                ...(nextSrc !== 'other' ? { otherSourceName: '' } : {}),
              }));
            }}
            options={LEAD_SOURCE_OPTIONS}
          />
          <Select
            label="Quotation Discussed"
            value={formState.quotationDiscussed ? 'yes' : 'no'}
            onChange={(e) => {
              const discussed = e.target.value === 'yes';
              setFormState((s) => ({
                ...s,
                quotationDiscussed: discussed,
                quotedAmount: discussed ? s.quotedAmount : '',
              }));
            }}
            options={[
              { value: 'no', label: 'No' },
              { value: 'yes', label: 'Yes' },
            ]}
          />
          {formState.quotationDiscussed && (
            <Input
              label="Quoted Amount (INR)"
              type="number"
              min="0"
              step="0.01"
              placeholder="e.g. 2500"
              className="sm:col-span-2"
              value={formState.quotedAmount}
              error={formErrors.quotedAmount}
              onChange={(e) => setFormState((s) => ({ ...s, quotedAmount: e.target.value }))}
            />
          )}
          {formState.leadSource === 'other' && (
            <Input
              label="Specify Source"
              required
              placeholder="Enter source name..."
              className="sm:col-span-2"
              value={formState.otherSourceName}
              error={formErrors.otherSourceName}
              onChange={(e) => setFormState((s) => ({ ...s, otherSourceName: e.target.value }))}
            />
          )}
          {formState.leadSource === 'reference' && (
            <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-700">Referral Attribution</span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFormState((s) => ({ ...s, referenceMode: 'existing' }))}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      formState.referenceMode === 'existing' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Existing Customer
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormState((s) => ({
                      ...s,
                      referenceMode: 'manual',
                      referrerCustomerId: '',
                    }))}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      formState.referenceMode === 'manual' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    New Referrer Name
                  </button>
                </div>
              </div>
              {formState.referenceMode === 'existing' ? (
                <div className="space-y-1">
                  <CustomerSearchSelector
                    label="Referrer Customer"
                    placeholder="Search customer by name or phone number..."
                    selectedCustomerId={formState.referrerCustomerId}
                    selectedCustomer={
                      formState.referrerCustomerId
                        ? { id: formState.referrerCustomerId, name: formState.referrerNameSnapshot || formState.referrerCustomerId }
                        : null
                    }
                    businessUnitId={formState.businessUnitId || 'all'}
                    onSelect={(cust) => setFormState((s) => ({
                      ...s,
                      referrerCustomerId: cust ? cust.id : '',
                      referrerNameSnapshot: cust ? (cust.customerName || cust.name || '') : '',
                    }))}
                  />
                  {formErrors.referrerCustomerId && (
                    <p role="alert" className="text-xs text-rose-600 font-medium">{formErrors.referrerCustomerId}</p>
                  )}
                </div>
              ) : (
                <Input
                  label="Referrer Name"
                  required
                  placeholder="Enter referrer's name (no customer record will be created)"
                  value={formState.referrerNameSnapshot}
                  error={formErrors.referrerNameSnapshot}
                  onChange={(e) => setFormState((s) => ({ ...s, referrerNameSnapshot: e.target.value, referrerCustomerId: '' }))}
                />
              )}
            </div>
          )}
          <Textarea
            label="Notes"
            className="sm:col-span-2"
            value={formState.notes}
            onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Convert Lead to Customer Review & Edit Dialog */}
      <Dialog
        open={Boolean(convertTarget)}
        onClose={() => !convertMutation.isPending && setConvertTarget(null)}
        title={`Convert Lead to Customer — ${convertTarget?.name || convertTarget?.customerName || ''}`}
        size="lg"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={convertMutation.isPending}
              onClick={() => setConvertTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="convert-lead-form"
              variant={canReadCustomers ? 'secondary' : 'primary'}
              icon="check_circle"
              loading={convertMutation.isPending}
            >
              Convert customer
            </Button>
            {canReadCustomers && (
              <Button type="submit" form="convert-lead-form" value="open_customer" variant="primary" icon="arrow_forward" loading={convertMutation.isPending}>
                Convert &amp; open customer
              </Button>
            )}
          </>
        }
      >
        {convertTarget && (
          <form id="convert-lead-form" noValidate onSubmit={handleConfirmConvert} className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  Summary of Lead Data Going to Customer Profile
                  {convertTarget.customerCode ? ` (${convertTarget.customerCode})` : ''}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const src = String(convertTarget.leadSource || convertTarget.lead_source || '').toLowerCase();
                    const otherName = convertTarget.otherSourceName || convertTarget.other_source_name || '';
                    const lbl = src === 'other' && otherName ? toTitleCase(otherName) : (LEAD_SOURCE_LABELS[src] || '');
                    return lbl ? <StatusBadge label={`Source: ${lbl}`} tone="info" /> : null;
                  })()}
                  {formatInrAmount(convertTarget.quotedAmount ?? convertTarget.quoted_amount) && (
                    <StatusBadge
                      label={`Quote: ${formatInrAmount(convertTarget.quotedAmount ?? convertTarget.quoted_amount)}`}
                      tone="success"
                    />
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Review or edit the customer details below before converting. Lead source, referral, and quotation records stay preserved on the original lead for reporting and are not copied to the customer operational profile.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Customer Name"
                required
                value={convertForm.name}
                error={convertErrors.name}
                onChange={(e) => setConvertForm((s) => ({ ...s, name: e.target.value }))}
              />
              <Input
                label="Mobile Number"
                required
                type="tel"
                value={convertForm.phone}
                error={convertErrors.phone}
                onChange={(e) => setConvertForm((s) => ({ ...s, phone: e.target.value }))}
              />
              <Input
                label="Email (Optional)"
                type="email"
                value={convertForm.email}
                onChange={(e) => setConvertForm((s) => ({ ...s, email: e.target.value }))}
              />
              <Select
                label="Service Category"
                value={convertForm.serviceCategory}
                onChange={(e) => setConvertForm((s) => ({ ...s, serviceCategory: e.target.value }))}
                options={[
                  { value: 'dcc', label: 'Daily Car Cleaning' },
                  { value: 'car_washing', label: 'Car Washing' },
                  { value: 'solar_cleaning', label: 'Solar Cleaning' },
                  { value: 'detailing', label: 'Detailing' },
                ]}
              />
              <Input
                label={convertForm.serviceCategory === 'solar_cleaning' ? 'Solar Panels / Asset Info' : 'Vehicle / Asset Info'}
                placeholder={convertForm.serviceCategory === 'solar_cleaning' ? 'e.g. 8 panels' : 'e.g. UP 65 AB 1234'}
                className="sm:col-span-2"
                value={convertForm.vehicle}
                onChange={(e) => setConvertForm((s) => ({ ...s, vehicle: e.target.value }))}
              />
              <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <span className="text-xs font-semibold text-slate-700">Customer Service Address</span>
                    <p className="text-[11px] text-slate-500">
                      Review or add structured address details for this customer.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon={convertForm.includeAddress ? 'close' : 'add_location_alt'}
                    onClick={() => setConvertForm((s) => ({
                      ...s,
                      includeAddress: !s.includeAddress,
                      ...(s.includeAddress ? { addressDraft: createEmptyAddressDraft() } : {}),
                    }))}
                  >
                    {convertForm.includeAddress ? 'Skip Address' : 'Add / Edit Address'}
                  </Button>
                </div>
                {convertForm.includeAddress && (
                  <CustomerAddressForm
                    value={convertForm.addressDraft}
                    onChange={(nextDraft) => setConvertForm((s) => ({ ...s, addressDraft: nextDraft }))}
                    errors={convertErrors.address || {}}
                    showErrors={Boolean(convertErrors.address)}
                  />
                )}
              </div>
              <Textarea
                label="Conversion Note (Optional)"
                placeholder="Any onboarding note to append on conversion..."
                className="sm:col-span-2"
                value={convertForm.notes}
                onChange={(e) => setConvertForm((s) => ({ ...s, notes: e.target.value }))}
              />
            </div>
          </form>
        )}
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
