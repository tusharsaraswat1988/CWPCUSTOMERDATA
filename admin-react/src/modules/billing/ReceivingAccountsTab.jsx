import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  Dialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  useToast,
} from '../../components/ui';
import { formatCurrency, restRequest } from '../../lib/apiClient';

const ACCOUNT_TYPE_OPTIONS = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank', label: 'Bank' },
  { value: 'upi', label: 'UPI' },
  { value: 'wallet', label: 'Wallet' },
];

const ACCOUNT_TYPE_LABELS = {
  cash: 'Cash',
  bank: 'Bank',
  upi: 'UPI',
  wallet: 'Wallet',
};

const EMPTY_FORM = {
  businessUnitId: '',
  name: '',
  accountType: 'bank',
  accountIdentifier: '',
  ifscCode: '',
  upiId: '',
  isDefault: false,
  isActive: true,
};

function getAccountTypeTone(type) {
  const t = String(type || '').toLowerCase();
  if (t === 'upi') return 'info';
  if (t === 'bank') return 'neutral';
  if (t === 'cash') return 'success';
  if (t === 'wallet') return 'warning';
  return 'neutral';
}

export function ReceivingAccountsTab({
  businessUnitId = 'all',
  businessUnits = [],
  canManage = false,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [showInactive, setShowInactive] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [addAnotherAfterSave, setAddAnotherAfterSave] = useState(false);

  const accountsReportQuery = useQuery({
    queryKey: ['admin-finance-receiving-report', businessUnitId],
    queryFn: () =>
      restRequest(
        `/api/v1/finance/reports/receiving-accounts?includeInactiveAccounts=true${
          businessUnitId !== 'all' ? `&businessUnitId=${encodeURIComponent(businessUnitId)}` : ''
        }`
      ),
  });

  const buById = useMemo(() => {
    const map = new Map();
    for (const bu of businessUnits) {
      map.set(String(bu.id), bu);
    }
    return map;
  }, [businessUnits]);

  const accounts = useMemo(() => {
    const raw = accountsReportQuery.data?.accounts || [];
    return raw.map((acc) => {
      const bu = buById.get(String(acc.businessUnitId));
      return {
        ...acc,
        id: acc.receivingAccountId || acc.id,
        businessUnitName: acc.businessUnitName || bu?.name || '—',
        businessUnitCode: acc.businessUnitCode || bu?.code || '',
      };
    });
  }, [accountsReportQuery.data, buById]);

  const activeBuOptions = useMemo(
    () =>
      businessUnits.map((b) => ({
        value: b.id,
        label: b.code ? `${b.name || b.code} (${b.code})` : b.name || b.id,
      })),
    [businessUnits]
  );

  // Active BUs that currently have ZERO active receiving accounts
  const businessUnitsMissingAccounts = useMemo(() => {
    if (accountsReportQuery.isLoading || accountsReportQuery.isError) return [];
    const scopedBus = businessUnits.filter(
      (bu) => bu.is_active !== false && (businessUnitId === 'all' || String(bu.id) === String(businessUnitId))
    );
    const activeBuIdsWithAccounts = new Set(
      accounts.filter((a) => a.isActive).map((a) => String(a.businessUnitId))
    );
    return scopedBus.filter((bu) => !activeBuIdsWithAccounts.has(String(bu.id)));
  }, [businessUnits, businessUnitId, accounts, accountsReportQuery.isLoading, accountsReportQuery.isError]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (!showInactive && !acc.isActive) return false;
      if (typeFilter !== 'all' && String(acc.accountType || '').toLowerCase() !== typeFilter) return false;
      if (!q) return true;
      const haystack = [
        acc.name,
        acc.accountType,
        acc.businessUnitName,
        acc.businessUnitCode,
        acc.accountIdentifier,
        acc.ifscCode,
        acc.upiId,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [accounts, search, typeFilter, showInactive]);

  const summary = useMemo(() => {
    const activeCount = accounts.filter((a) => a.isActive).length;
    const inactiveCount = accounts.length - activeCount;
    const coveredBuCount = new Set(accounts.filter((a) => a.isActive).map((a) => String(a.businessUnitId))).size;
    const totalConfirmed = accounts.reduce((sum, a) => sum + Number(a.confirmedTotal || 0), 0);
    return {
      total: accounts.length,
      activeCount,
      inactiveCount,
      coveredBuCount,
      totalConfirmed,
    };
  }, [accounts]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-finance-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-finance-receiving-report'] }),
      queryClient.invalidateQueries({ queryKey: ['finance', 'receiving-accounts'] }),
    ]);
  };

  const openCreateModal = (presetBuId = '') => {
    setEditingAccount(null);
    setFormError('');
    setAddAnotherAfterSave(false);
    const defaultBu =
      presetBuId ||
      (businessUnitId !== 'all' ? businessUnitId : businessUnits.find((b) => b.is_active !== false)?.id || businessUnits[0]?.id || '');
    setForm({
      ...EMPTY_FORM,
      businessUnitId: defaultBu,
    });
    setModalOpen(true);
  };

  const openEditModal = (acc) => {
    setEditingAccount(acc);
    setFormError('');
    setAddAnotherAfterSave(false);
    setForm({
      businessUnitId: acc.businessUnitId || '',
      name: acc.name || '',
      accountType: String(acc.accountType || 'bank').toLowerCase(),
      accountIdentifier: acc.accountIdentifier || '',
      ifscCode: acc.ifscCode || '',
      upiId: acc.upiId || '',
      isDefault: Boolean(acc.isDefault),
      isActive: Boolean(acc.isActive),
    });
    setModalOpen(true);
  };

  const createMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/finance/receiving-accounts', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async (_res, variables) => {
      await invalidateAll();
      toast.success(`Receiving account "${variables.name}" added.`);
      if (addAnotherAfterSave) {
        setForm({
          ...EMPTY_FORM,
          businessUnitId: variables.businessUnitId,
          accountType: variables.accountType,
        });
        setFormError('');
        setAddAnotherAfterSave(false);
      } else {
        setModalOpen(false);
      }
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to add receiving account.';
      setFormError(msg);
      toast.error(msg);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) =>
      restRequest(`/api/v1/finance/receiving-accounts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: payload,
      }),
    onSuccess: async (_res, { payload, successMessage }) => {
      await invalidateAll();
      toast.success(successMessage || `Updated "${payload.name || 'receiving account'}".`);
      setModalOpen(false);
      setEditingAccount(null);
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to update receiving account.';
      setFormError(msg);
      toast.error(msg);
    },
  });

  const isSaving = createMutation.isPending || updateMutation.isPending;

  const submitForm = (keepOpenForAnother = false) => {
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setFormError('Account name is required.');
      return;
    }
    if (!editingAccount && !form.businessUnitId) {
      setFormError('Select a Business Unit.');
      return;
    }
    setFormError('');
    setAddAnotherAfterSave(keepOpenForAnother);

    const payload = {
      name: trimmedName,
      accountType: form.accountType,
      accountIdentifier: form.accountIdentifier.trim() || null,
      ifscCode: form.accountType === 'bank' ? (form.ifscCode.trim().toUpperCase() || null) : null,
      upiId: form.upiId.trim() || null,
      isDefault: form.isActive ? Boolean(form.isDefault) : false,
    };

    if (editingAccount) {
      updateMutation.mutate({
        id: editingAccount.id,
        payload: { ...payload, isActive: Boolean(form.isActive) },
        successMessage: `Receiving account "${trimmedName}" updated.`,
      });
    } else {
      createMutation.mutate({
        ...payload,
        businessUnitId: form.businessUnitId,
      });
    }
  };

  const handleSetDefault = (acc) => {
    updateMutation.mutate({
      id: acc.id,
      payload: { isDefault: true, isActive: true },
      successMessage: `"${acc.name}" set as default ${ACCOUNT_TYPE_LABELS[acc.accountType] || acc.accountType} account.`,
    });
  };

  const handleToggleActive = (acc) => {
    const nextActive = !acc.isActive;
    updateMutation.mutate({
      id: acc.id,
      payload: { isActive: nextActive, ...(nextActive ? {} : { isDefault: false }) },
      successMessage: nextActive
        ? `"${acc.name}" reactivated.`
        : `"${acc.name}" deactivated and hidden from new payment recording.`,
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Total Accounts"
          value={summary.total}
          hint={`${summary.inactiveCount} inactive`}
          icon="account_balance"
        />
        <KpiCard
          label="Active Accounts"
          value={summary.activeCount}
          hint="Available for payment recording"
          icon="check_circle"
          tone={summary.activeCount > 0 ? 'success' : 'warning'}
        />
        <KpiCard
          label="Business Units Covered"
          value={`${summary.coveredBuCount} / ${
            businessUnitId === 'all'
              ? businessUnits.filter((b) => b.is_active !== false).length
              : 1
          }`}
          hint="BUs with >= 1 active account"
          icon="domain"
          tone={businessUnitsMissingAccounts.length > 0 ? 'warning' : 'success'}
        />
        <KpiCard
          label="Confirmed Collections"
          value={formatCurrency(summary.totalConfirmed)}
          hint="Across listed accounts"
          icon="payments"
        />
      </div>

      {businessUnitsMissingAccounts.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AppIcon name="warning" size={18} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {businessUnitsMissingAccounts.length === 1
                  ? `No active receiving account configured for "${businessUnitsMissingAccounts[0].name}".`
                  : `${businessUnitsMissingAccounts.length} Business Units have no active receiving account.`}
              </p>
              <p className="text-amber-800 mt-0.5">
                Payments for customers/bookings in{' '}
                <strong>{businessUnitsMissingAccounts.map((b) => b.name || b.code).join(', ')}</strong>{' '}
                cannot be recorded until at least one active Cash, Bank, UPI, or Wallet account is added for that Business Unit.
              </p>
            </div>
          </div>
          {canManage ? (
            <Button
              size="sm"
              variant="primary"
              icon="add"
              onClick={() => openCreateModal(businessUnitsMissingAccounts[0].id)}
            >
              Add for {businessUnitsMissingAccounts[0].name || businessUnitsMissingAccounts[0].code}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Card
        title="Receiving Accounts & Collection Report"
        subtitle="Manage multiple Cash, Bank, UPI, and Wallet accounts per Business Unit. Totals aggregate via v_payments_effective so corrections preserve audit history."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon="refresh"
              loading={accountsReportQuery.isFetching}
              onClick={() => accountsReportQuery.refetch()}
            >
              Refresh
            </Button>
            {canManage ? (
              <Button size="sm" variant="primary" icon="add" onClick={() => openCreateModal()}>
                Add Receiving Account
              </Button>
            ) : null}
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Input
            placeholder="Search name, BU, UPI ID, IFSC…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:w-64"
          />
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Types' },
              ...ACCOUNT_TYPE_OPTIONS,
            ]}
            className="w-36"
          />
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none px-2">
            <input
              type="checkbox"
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            Show inactive ({summary.inactiveCount})
          </label>
        </div>

        <DataTable
          columns={[
            {
              key: 'name',
              label: 'Account',
              render: (a) => (
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{a.name}</span>
                    {a.isDefault ? <StatusBadge label="Default" tone="success" /> : null}
                  </div>
                  <div className="text-[11px] text-slate-500 space-x-2">
                    {a.upiId ? <span>UPI: {a.upiId}</span> : null}
                    {a.accountIdentifier && a.accountIdentifier !== a.name && a.accountIdentifier !== a.upiId ? (
                      <span>Ref: {a.accountIdentifier}</span>
                    ) : null}
                    {a.ifscCode ? <span>IFSC: {a.ifscCode}</span> : null}
                  </div>
                </div>
              ),
            },
            {
              key: 'businessUnit',
              label: 'Business Unit',
              render: (a) => (
                <div>
                  <div className="text-xs font-medium text-slate-800">{a.businessUnitName}</div>
                  {a.businessUnitCode ? <div className="text-[11px] text-slate-500">{a.businessUnitCode}</div> : null}
                </div>
              ),
            },
            {
              key: 'accountType',
              label: 'Type',
              render: (a) => (
                <StatusBadge
                  label={ACCOUNT_TYPE_LABELS[a.accountType] || String(a.accountType || '').toUpperCase()}
                  tone={getAccountTypeTone(a.accountType)}
                />
              ),
            },
            {
              key: 'isActive',
              label: 'Status',
              render: (a) => (
                <StatusBadge label={a.isActive ? 'Active' : 'Inactive'} tone={a.isActive ? 'success' : 'neutral'} dot />
              ),
            },
            {
              key: 'confirmedTotal',
              label: 'Confirmed',
              align: 'right',
              render: (a) => <span className="font-semibold text-emerald-700 tabular-nums">{formatCurrency(a.confirmedTotal)}</span>,
            },
            {
              key: 'pendingTotal',
              label: 'Pending',
              align: 'right',
              render: (a) => <span className="tabular-nums">{formatCurrency(a.pendingTotal)}</span>,
            },
            {
              key: 'reversedTotal',
              label: 'Reversed',
              align: 'right',
              render: (a) => <span className="tabular-nums">{formatCurrency(a.reversedTotal)}</span>,
            },
            {
              key: 'transactionCount',
              label: 'Txns',
              align: 'right',
              render: (a) => <span className="tabular-nums">{a.transactionCount}</span>,
            },
            ...(canManage
              ? [
                  {
                    key: 'actions',
                    label: 'Actions',
                    align: 'right',
                    render: (a) => (
                      <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                        {a.isActive && !a.isDefault ? (
                          <Button
                            size="xs"
                            variant="secondary"
                            disabled={updateMutation.isPending}
                            onClick={() => handleSetDefault(a)}
                          >
                            Set Default
                          </Button>
                        ) : null}
                        <Button
                          size="xs"
                          variant="secondary"
                          icon="edit"
                          disabled={updateMutation.isPending}
                          onClick={() => openEditModal(a)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="xs"
                          variant={a.isActive ? 'ghost' : 'tonal'}
                          disabled={updateMutation.isPending}
                          onClick={() => handleToggleActive(a)}
                        >
                          {a.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
          rows={filteredAccounts}
          loading={accountsReportQuery.isLoading}
          keyField="id"
          emptyTitle={
            accounts.length === 0
              ? 'No receiving accounts configured yet'
              : 'No receiving accounts match your filters'
          }
          emptyDescription={
            accounts.length === 0 && canManage
              ? 'Add at least one active Cash, Bank, UPI, or Wallet account per Business Unit so payments can be recorded.'
              : undefined
          }
        />

        {!canManage ? (
          <p className="mt-3 text-[11px] text-slate-500">
            Adding or editing receiving accounts requires <code>finance.gst.policy.manage</code> permission.
          </p>
        ) : null}
      </Card>

      <Dialog
        open={modalOpen}
        onClose={() => !isSaving && setModalOpen(false)}
        title={editingAccount ? 'Edit Receiving Account' : 'Add Receiving Account'}
        subtitle={
          editingAccount
            ? `Business Unit: ${editingAccount.businessUnitName}`
            : 'Multiple accounts of any type can be created per Business Unit.'
        }
        size="md"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2 w-full">
            <Button variant="secondary" disabled={isSaving} onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            {!editingAccount ? (
              <Button
                variant="tonal"
                icon="add"
                loading={createMutation.isPending && addAnotherAfterSave}
                disabled={isSaving}
                onClick={() => submitForm(true)}
              >
                Save &amp; Add Another
              </Button>
            ) : null}
            <Button
              variant="primary"
              loading={isSaving && !addAnotherAfterSave}
              disabled={isSaving}
              onClick={() => submitForm(false)}
            >
              {editingAccount ? 'Save Changes' : 'Save Account'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {formError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {formError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Business Unit *"
              value={form.businessUnitId}
              disabled={Boolean(editingAccount)}
              onChange={(e) => setForm((f) => ({ ...f, businessUnitId: e.target.value }))}
              options={[
                { value: '', label: 'Select Business Unit…' },
                ...activeBuOptions,
              ]}
            />
            <Select
              label="Account Type *"
              value={form.accountType}
              onChange={(e) => setForm((f) => ({ ...f, accountType: e.target.value }))}
              options={ACCOUNT_TYPE_OPTIONS}
            />
            <div className="sm:col-span-2">
              <Input
                label="Account Name *"
                placeholder={
                  form.accountType === 'cash'
                    ? 'e.g. Office Cash Drawer'
                    : form.accountType === 'upi'
                      ? 'e.g. HDFC Business UPI'
                      : form.accountType === 'wallet'
                        ? 'e.g. Paytm Business Wallet'
                        : 'e.g. SBI Current Account'
                }
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>

            {form.accountType === 'upi' ? (
              <Input
                label="UPI ID"
                placeholder="e.g. cwp@hdfcbank"
                value={form.upiId}
                onChange={(e) => setForm((f) => ({ ...f, upiId: e.target.value }))}
              />
            ) : null}

            <Input
              label={form.accountType === 'bank' ? 'Account Number / Identifier' : 'Account Reference / Code'}
              placeholder={
                form.accountType === 'cash'
                  ? 'e.g. CASH-MAIN'
                  : form.accountType === 'bank'
                    ? 'e.g. XXXX-XXXX-1234'
                    : 'Optional reference'
              }
              value={form.accountIdentifier}
              onChange={(e) => setForm((f) => ({ ...f, accountIdentifier: e.target.value }))}
            />

            {form.accountType === 'bank' ? (
              <Input
                label="IFSC Code"
                placeholder="e.g. SBIN0001234"
                value={form.ifscCode}
                onChange={(e) => setForm((f) => ({ ...f, ifscCode: e.target.value.toUpperCase() }))}
              />
            ) : null}
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                checked={form.isActive ? form.isDefault : false}
                disabled={!form.isActive}
                onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))}
              />
              <span>
                <span className="font-semibold text-slate-900">
                  Set as default {ACCOUNT_TYPE_LABELS[form.accountType] || form.accountType} account for this Business Unit
                </span>
                <span className="block text-[11px] text-slate-500">
                  Multiple accounts of the same type are allowed. Only one active account per type &amp; BU can be marked default — checking this replaces any previous default automatically.
                </span>
              </span>
            </label>

            {editingAccount ? (
              <label className="flex items-start gap-2 cursor-pointer select-none pt-1 border-t border-slate-200">
                <input
                  type="checkbox"
                  className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  checked={form.isActive}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      isActive: e.target.checked,
                      isDefault: e.target.checked ? f.isDefault : false,
                    }))
                  }
                />
                <span>
                  <span className="font-semibold text-slate-900">Active account</span>
                  <span className="block text-[11px] text-slate-500">
                    Deactivated accounts remain in collection reports for historical audit, but cannot be used for new payments.
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
