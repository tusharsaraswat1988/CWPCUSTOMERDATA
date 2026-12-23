import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../../lib/apiClient';
import { Card, DataTable, Select, StatusBadge } from '../../components/ui';
import { formatCommAuditEntry } from './commLabels';

export default function CommAuditHistorySection({
  canReadRouting,
  canReadConsent,
  canReadOtpSecurity,
}) {
  const [categoryFilter, setCategoryFilter] = useState('');

  const msgTypesQuery = useQuery({
    queryKey: ['comm-message-types'],
    queryFn: () => restRequest('/api/v1/communications/message-types'),
    enabled: canReadRouting,
  });

  const routingAuditQuery = useQuery({
    queryKey: ['comm-routing-audit'],
    queryFn: () => restRequest('/api/v1/communications/routing/audit?limit=40'),
    enabled: canReadRouting,
  });

  const consentAuditQuery = useQuery({
    queryKey: ['comm-consent-audit-history'],
    queryFn: () => restRequest('/api/v1/communications/consent/audit?limit=40'),
    enabled: canReadConsent,
  });

  const otpSecurityQuery = useQuery({
    queryKey: ['comm-otp-security'],
    queryFn: () => restRequest('/api/v1/communications/otp/security'),
    enabled: canReadOtpSecurity,
  });

  const messageTypeMap = useMemo(() => {
    const map = {};
    for (const mt of msgTypesQuery.data?.messageTypes || []) {
      map[mt.message_type] = mt;
    }
    return map;
  }, [msgTypesQuery.data]);

  const mergedRows = useMemo(() => {
    const items = [];
    if (canReadRouting) {
      for (const a of routingAuditQuery.data?.auditLogs || []) {
        items.push({
          id: `routing-${a.id}`,
          ...formatCommAuditEntry({ ...a, sourceCategory: 'routing' }, messageTypeMap),
        });
      }
    }
    if (canReadConsent) {
      for (const a of consentAuditQuery.data?.auditLogs || []) {
        items.push({
          id: `consent-${a.id}`,
          ...formatCommAuditEntry({ ...a, sourceCategory: 'consent' }, messageTypeMap),
        });
      }
    }
    if (canReadOtpSecurity) {
      for (const a of otpSecurityQuery.data?.auditLogs || []) {
        items.push({
          id: `otp-${a.id}`,
          ...formatCommAuditEntry({ ...a, sourceCategory: 'otp' }, messageTypeMap),
        });
      }
    }

    items.sort((x, y) => new Date(y.createdAt || 0).getTime() - new Date(x.createdAt || 0).getTime());

    if (!categoryFilter) return items;
    return items.filter((item) => item.category === categoryFilter);
  }, [
    canReadRouting,
    canReadConsent,
    canReadOtpSecurity,
    routingAuditQuery.data,
    consentAuditQuery.data,
    otpSecurityQuery.data,
    messageTypeMap,
    categoryFilter,
  ]);

  const isLoading =
    (canReadRouting && routingAuditQuery.isLoading) ||
    (canReadConsent && consentAuditQuery.isLoading) ||
    (canReadOtpSecurity && otpSecurityQuery.isLoading);

  return (
    <Card
      title="Configuration Audit History"
      subtitle="Chronological record of administrative changes to delivery routing, customer consent, and OTP protection."
      actions={
        <Select
          aria-label="Filter audit category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          options={[
            { value: '', label: 'All Categories' },
            ...(canReadRouting ? [{ value: 'Delivery Routing', label: 'Delivery Routing' }] : []),
            ...(canReadConsent ? [{ value: 'Customer Consent', label: 'Customer Consent' }] : []),
            ...(canReadOtpSecurity ? [{ value: 'OTP Security', label: 'OTP Security' }] : []),
          ]}
        />
      }
    >
      <DataTable
        ariaLabel="Communication configuration audit history"
        loading={isLoading}
        rows={mergedRows}
        pageSize={12}
        emptyTitle="No configuration changes recorded"
        emptyDescription="Updates to delivery channels, customer preferences, and security controls will appear here."
        columns={[
          {
            key: 'category',
            label: 'Area',
            render: (r) => <StatusBadge label={r.category} tone={r.tone} />,
          },
          {
            key: 'summary',
            label: 'Change Description',
            render: (r) => (
              <div className="space-y-0.5">
                <div className="font-medium text-slate-900">{r.summary}</div>
                {r.detail && <div className="text-xs text-slate-500">Note: {r.detail}</div>}
              </div>
            ),
          },
          {
            key: 'actor',
            label: 'Changed By',
            render: (r) => <span className="text-xs font-medium text-slate-700">{r.actor}</span>,
          },
          {
            key: 'createdAt',
            label: 'Time (IST)',
            render: (r) => (
              <span className="text-xs text-slate-600 whitespace-nowrap">
                {formatIstDateTime(r.createdAt)}
              </span>
            ),
          },
        ]}
      />
    </Card>
  );
}
