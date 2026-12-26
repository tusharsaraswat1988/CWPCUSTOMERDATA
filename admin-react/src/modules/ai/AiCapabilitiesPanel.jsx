import React, { useMemo, useState } from 'react';
import { BusinessReadInventory } from './BusinessReadInventory';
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
  CAPABILITY_STATE_META,
  formatIst,
  formatIstCompact,
  getCapabilityStateMeta,
  humanize,
  useAiQuery,
} from './aiHelpers';

function buildDefaultExplanation(cap, locked) {
  if (cap.permissionExplanation) return cap.permissionExplanation;
  switch (cap.state) {
    case 'read_ready':
      return 'Implemented, registered, configured, and authorized for scoped read access.';
    case 'approval_required':
      return 'Can be proposed by AI, then requires Step 1 passkey approval and Step 2 execution by the owner.';
    case 'proposal_only':
      return 'AI can submit proposals for review, but direct execution or approval UI is not enabled yet.';
    case 'authorization_required':
      return 'Capability is configured, but the ChatGPT connection does not currently hold an active grant or scope for it.';
    case 'configuration_required':
      return 'Environment feature flag for this capability class is currently disabled.';
    case 'migration_required':
      return 'Adapter exists in code, but the capability row is missing from public.ai_capabilities (run DB migrations).';
    case 'emergency_locked':
      return locked
        ? 'Emergency security lock is active. Restore owner protection before using this capability.'
        : 'Security policy currently blocks this capability.';
    case 'registry_disabled':
      return 'Capability is registered in PostgreSQL but currently disabled or unverified (`execution_enabled = false`).';
    case 'not_implemented':
    default:
      return 'No verified backend adapter is implemented for this capability yet.';
  }
}

function CapabilityDetailDrawer({ cap, locked, onClose, onNavigate }) {
  const meta = cap ? getCapabilityStateMeta(cap.state) : null;

  return (
    <Drawer
      open={Boolean(cap)}
      onClose={onClose}
      title={cap?.business_title || 'Capability Details'}
      subtitle={cap ? `${cap.department || 'General'} · ${cap.capability_key}` : ''}
      widthClass="max-w-xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          {cap?.state === 'authorization_required' ? (
            <Button
              size="sm"
              variant="primary"
              icon="extension"
              onClick={() => {
                onClose();
                onNavigate?.('agents');
              }}
            >
              Authorize in Connections
            </Button>
          ) : cap?.state === 'emergency_locked' ? (
            <Button
              size="sm"
              variant="danger"
              icon="lock"
              onClick={() => {
                onClose();
                onNavigate?.('security');
              }}
            >
              Open Owner Security
            </Button>
          ) : (
            <span />
          )}
          <Button size="sm" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {cap && (
        <div className="space-y-4">
          <Card title="Permission Explanation" actions={<StatusBadge label={meta.label} tone={meta.tone} dot />}>
            <p className="text-xs text-slate-700 leading-relaxed cwp-ai-wrap-text">
              {buildDefaultExplanation(cap, locked)}
            </p>
            {cap.business_description && (
              <p className="text-xs text-slate-500 mt-2 cwp-ai-wrap-text">{cap.business_description}</p>
            )}
          </Card>

          <Card title="Independent Evaluation Matrix" subtitle="All 7 governance layers must align for live execution">
            <dl className="divide-y divide-slate-200 text-xs">
              {[
                ['1. Implemented Adapter', cap.implemented ? 'Yes' : 'No', cap.implemented ? 'success' : 'neutral'],
                ['2. Database Registry', cap.registered ? 'Registered' : 'Missing', cap.registered ? 'success' : 'danger'],
                ['3. Registry Enabled', cap.registryEnabled ? 'Enabled' : 'Disabled', cap.registryEnabled ? 'success' : 'neutral'],
                ['4. Gateway Configured', cap.configured ? 'Configured' : 'Off in env', cap.configured ? 'success' : 'neutral'],
                ['5. Connection Permission', cap.authorized ? 'Authorized' : 'Not granted', cap.authorized ? 'success' : 'warning'],
                ['6. Owner Security Policy', locked ? 'Emergency Locked' : 'Unlocked', locked ? 'danger' : 'success'],
                ['7. Execution Mode', cap.canExecute ? 'Passkey Approval + Execute' : cap.kind === 'proposal' ? 'Proposal Only' : 'Read Only', 'info'],
              ].map(([label, val, tone]) => (
                <div key={label} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                  <dt className="font-medium text-slate-700">{label}</dt>
                  <dd>
                    <StatusBadge label={val} tone={tone} />
                  </dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card title="Historical Execution">
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Risk Level</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{humanize(cap.risk_level, 'Standard')}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Successful Operations</dt>
                <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">{cap.success_count ?? 0}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Last Successful Use (IST)</dt>
                <dd className="mt-0.5 text-slate-800">{formatIst(cap.last_success_at, 'Not used yet')}</dd>
              </div>
            </dl>
          </Card>
        </div>
      )}
    </Drawer>
  );
}

export function AiCapabilitiesPanel({ onNavigate }) {
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [selectedCap, setSelectedCap] = useState(null);

  const capQuery = useAiQuery('capabilities', '/capability-status');
  const readinessQuery = useAiQuery('readiness', '/readiness');

  const capabilities = asArray(capQuery.data?.capabilities);
  const readiness = asObject(readinessQuery.data);

  const departments = useMemo(() => {
    const set = new Set(capabilities.map((c) => c?.department).filter(Boolean));
    return [...set].sort();
  }, [capabilities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return capabilities.filter((c) => {
      if (department && c.department !== department) return false;
      if (stateFilter && c.state !== stateFilter) return false;
      if (!q) return true;
      return [c.business_title, c.capability_key, c.department, c.business_description]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [capabilities, department, stateFilter, search]);

  const columns = [
    {
      key: 'business_title',
      label: 'Capability',
      render: (r) => (
        <div className="min-w-0">
          <div className="font-medium text-slate-900 cwp-ai-wrap-text">{r.business_title || r.capability_key}</div>
          <div className="text-[11px] font-mono text-slate-500">{r.capability_key}</div>
        </div>
      ),
    },
    {
      key: 'department',
      label: 'Department',
      render: (r) => <span>{r.department || 'General'}</span>,
    },
    {
      key: 'state',
      label: 'Operational State',
      render: (r) => {
        const meta = getCapabilityStateMeta(r.state);
        return <StatusBadge label={meta.label} tone={meta.tone} dot />;
      },
    },
    {
      key: 'last_success_at',
      label: 'Last Successful Use (IST)',
      render: (r) => <span className="whitespace-nowrap">{formatIstCompact(r.last_success_at, 'Not used yet')}</span>,
    },
    {
      key: 'success_count',
      label: 'Uses',
      render: (r) => <span className="tabular-nums font-medium">{r.success_count ?? 0}</span>,
    },
    {
      key: 'actions',
      label: 'Details',
      render: (r) => (
        <Button size="xs" variant="secondary" onClick={() => setSelectedCap(r)}>
          Inspect
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <Card
        title="Capabilities & Permissions"
        subtitle="Independently tracks code implementation, database registry, env configuration, connection grant, and security policy"
        actions={
          <Button size="xs" variant="secondary" icon="extension" onClick={() => onNavigate?.('agents')}>
            Manage Connection Permissions
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <AppIcon name="info" size={15} />
              <span>
                Registry availability alone does not grant AI access. Currently{' '}
                <strong>{readiness.authorizedReadTools ?? 0}</strong> read tool(s) are authorized on ChatGPT.
              </span>
            </span>
          </div>

          {/* Department Filter Pills */}
          {departments.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by Business Department">
              <Button
                size="xs"
                variant={!department ? 'primary' : 'secondary'}
                aria-pressed={!department}
                onClick={() => setDepartment('')}
              >
                All Departments ({capabilities.length})
              </Button>
              {departments.map((dept) => {
                const count = capabilities.filter((c) => c.department === dept).length;
                const active = department === dept;
                return (
                  <Button
                    key={dept}
                    size="xs"
                    variant={active ? 'primary' : 'secondary'}
                    aria-pressed={active}
                    onClick={() => setDepartment(dept)}
                  >
                    {dept} ({count})
                  </Button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              label="Search Capabilities"
              leadingIcon="search"
              placeholder="Search capability title, key, or purpose..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              label="Filter by Operational State"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
            >
              <option value="">All 9 operational states</option>
              {Object.entries(CAPABILITY_STATE_META).map(([key, meta]) => (
                <option key={key} value={key}>
                  {meta.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      <Card padding="p-0">
        <AiQueryState query={capQuery} label="Loading capabilities & permissions..." rows={5}>
          {() => (
            <DataTable
              ariaLabel="AI Capabilities and Permissions"
              columns={columns}
              rows={filtered}
              keyField="capability_key"
              pageSize={25}
              onRowClick={(r) => setSelectedCap(r)}
              emptyTitle="No matching capabilities"
              emptyDescription="Adjust your search, department, or operational state filter."
            />
          )}
        </AiQueryState>
      </Card>

      <BusinessReadInventory />
      <CapabilityDetailDrawer
        cap={selectedCap}
        locked={Boolean(readiness.locked)}
        onClose={() => setSelectedCap(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
