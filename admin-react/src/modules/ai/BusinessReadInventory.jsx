import React, { useMemo, useState } from 'react';
import { Card, Input } from '../../components/ui';
import manifest from '../../../../services/businessIntelligenceCapabilities.json';

const departments = ['Customer & CRM', 'Vehicles', 'Bookings', 'Operations', 'Service Reports', 'DCC',
  'Packages & Contracts', 'Entitlements', 'Finance', 'Management Intelligence'];

export function BusinessReadInventory() {
  const [search, setSearch] = useState('');
  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return departments.map(department => ({ department, entries: manifest.capabilities.filter(c =>
      c.department === department && (!query || [c.description, c.proposedCapabilityKey, c.department]
        .join(' ').toLowerCase().includes(query))) })).filter(g => g.entries.length);
  }, [search]);
  return <Card title="Internal Business Read Inventory" subtitle="Development capabilities for integration planning. External availability is managed separately.">
    <div className="space-y-3">
      <Input label="Search business reads" placeholder="Search by business capability" value={search} onChange={e => setSearch(e.target.value)} />
      {groups.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No matching business reads.</p>}
      {groups.map(group => <details key={group.department} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
        <summary className="cursor-pointer font-medium text-slate-900 dark:text-slate-100">{group.department} ({group.entries.length})</summary>
        <div className="mt-3 space-y-2">{group.entries.map(entry => <div key={entry.functionName}
          className="rounded-md bg-slate-50 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
          <div className="font-medium">{entry.description}</div>
          <div className="mt-1 text-xs">Implementation · {entry.implementation}</div>
          <div className="text-xs">Verification · {entry.verification}</div>
          <div className="text-xs">External availability · Not established</div>
        </div>)}</div>
      </details>)}
    </div>
  </Card>;
}
