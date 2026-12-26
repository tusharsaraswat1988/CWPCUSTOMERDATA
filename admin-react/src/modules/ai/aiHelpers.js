import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest, formatIstDateTime, formatIstDate } from '../../lib/apiClient';
import { formatIstDateTimeCompact } from '../../lib/dateTime';
import { LoadingState, ErrorState } from '../../components/ui';

export function asArray(value) {
  return Array.isArray(value) ? value : [];
}

export function asObject(value, fallback = {}) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback;
}

export function safeText(value, fallback = '—') {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

export function humanize(value, fallback = 'Not recorded') {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value)
    .replaceAll('_', ' ')
    .replace(/^./, (ch) => ch.toUpperCase());
}

export function formatIst(value, fallback = 'Not recorded') {
  if (!value) return fallback;
  const formatted = formatIstDateTime(value, { showTz: true, fallback: '' });
  return formatted || fallback;
}

export function formatIstCompact(value, fallback = 'Not recorded') {
  if (!value) return fallback;
  const formatted = formatIstDateTimeCompact(value, { fallback: '' });
  return formatted || fallback;
}

export function todayIstYmd() {
  return formatIstDate();
}

export function customerOverviewHref(customerId) {
  if (!customerId) return '';
  return `/customers?customerId=${encodeURIComponent(String(customerId))}&tab=overview`;
}

export function getAiErrorMessage(error, fallback = 'Unable to load AI governance records.') {
  if (!error) return fallback;
  if (error.code === 'AI_SCHEMA_PENDING') {
    return 'AI governance database setup is pending migration. Run DB-DEV migrations to initialize this view.';
  }
  if (error.status === 401) {
    return 'Your admin session has expired. Sign in again to continue.';
  }
  if (error.status === 403) {
    return error.message || 'Owner (superadmin) permission is required for AI governance actions.';
  }
  if (error.status === 404) {
    return error.message || 'The requested AI governance record or endpoint was not found.';
  }
  if (error.status >= 500) {
    return error.message || 'The AI governance service is temporarily unavailable. Please retry.';
  }
  return error.message || fallback;
}

export function useAiQuery(key, path, { enabled = true, refetchInterval = 60_000 } = {}) {
  return useQuery({
    queryKey: ['cwp-ai-governance', ...(Array.isArray(key) ? key : [key])],
    queryFn: () => restRequest(`/api/v1/ai${path}`),
    enabled,
    retry: false,
    refetchInterval,
  });
}

export function AiQueryState({ query, label = 'Loading records...', rows = 3, children }) {
  if (query.isPending) {
    return React.createElement(LoadingState, { rows, label });
  }
  if (query.isError || query.data == null) {
    return React.createElement(ErrorState, {
      title: query.error?.code === 'AI_SCHEMA_PENDING' ? 'Database Migration Pending' : 'Live Records Unavailable',
      error: { message: getAiErrorMessage(query.error) },
      onRetry: () => query.refetch(),
    });
  }
  return typeof children === 'function' ? children(query.data) : children;
}

/**
 * Preserved P1 WebAuthn owner authentication helper for passkey-protected AI actions.
 */
export async function verifyPasskeyAction(path, body = {}) {
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const start = await restRequest(`/api/v1/ai${path}/start`, {
    method: 'POST',
    body,
  });
  const response = await startAuthentication({ optionsJSON: start.options });
  return restRequest(`/api/v1/ai${path}/finish`, {
    method: 'POST',
    body: {
      ...body,
      challenge: start.challenge,
      response,
    },
  });
}

/**
 * Preserved P1 WebAuthn passkey registration helper.
 */
export async function registerPasskeyAction(proof) {
  const { startRegistration } = await import('@simplewebauthn/browser');
  const start = await restRequest('/api/v1/ai/security/enrollment/start', {
    method: 'POST',
    body: { proof },
  });
  const response = await startRegistration({ optionsJSON: start.options });
  return restRequest('/api/v1/ai/security/enrollment/finish', {
    method: 'POST',
    body: {
      grant: start.grant,
      challenge: start.challenge,
      response,
    },
  });
}

export const CAPABILITY_STATE_META = {
  read_ready: { label: 'Read ready', tone: 'success' },
  approval_required: { label: 'Approval required', tone: 'info' },
  proposal_only: { label: 'Proposal only', tone: 'warning' },
  authorization_required: { label: 'Authorization required', tone: 'warning' },
  configuration_required: { label: 'Configuration required', tone: 'neutral' },
  migration_required: { label: 'Migration required', tone: 'danger' },
  emergency_locked: { label: 'Emergency locked', tone: 'danger' },
  registry_disabled: { label: 'Registry disabled', tone: 'neutral' },
  not_implemented: { label: 'Not implemented', tone: 'neutral' },
};

export function getCapabilityStateMeta(state) {
  return CAPABILITY_STATE_META[state] || { label: humanize(state, 'Unknown'), tone: 'neutral' };
}

export const APPROVAL_STATE_META = {
  pending_approval: { label: 'Awaiting approval', tone: 'warning' },
  approved: { label: 'Approved', tone: 'info' },
  expired: { label: 'Expired', tone: 'danger' },
  completed: { label: 'Completed', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  blocked: { label: 'Closed / Blocked', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
};

export function getApprovalStateMeta(status) {
  return APPROVAL_STATE_META[status] || { label: humanize(status, 'Unknown'), tone: 'neutral' };
}

export const READINESS_STATE_META = {
  oauth_authorization_active: { label: 'OAuth 2.1 Connected', tone: 'success' },
  temporary_authorization_active: { label: 'Temporary Bearer Active', tone: 'info' },
  authorization_required: { label: 'Authorization Required', tone: 'warning' },
  authorization_expired: { label: 'Authorization Expired', tone: 'danger' },
  connection_revoked: { label: 'Connection Revoked', tone: 'danger' },
  emergency_locked: { label: 'Emergency Locked', tone: 'danger' },
  owner_passkey_unavailable: { label: 'Owner Passkey Required', tone: 'warning' },
  gateway_not_configured: { label: 'Gateway Not Configured', tone: 'neutral' },
  gateway_configured: { label: 'Gateway Configured', tone: 'info' },
};

export function getReadinessMeta(readiness) {
  const data = asObject(readiness);
  if (data.readinessState && READINESS_STATE_META[data.readinessState]) {
    return READINESS_STATE_META[data.readinessState];
  }
  if (data.locked) return READINESS_STATE_META.emergency_locked;
  if (!data.gatewayConfigured) return READINESS_STATE_META.gateway_not_configured;
  if ((data.activePasskeys ?? 0) === 0) return READINESS_STATE_META.owner_passkey_unavailable;
  if (data.connectionAuthorized) {
    return data.connectionMode === 'oauth_2_1'
      ? READINESS_STATE_META.oauth_authorization_active
      : READINESS_STATE_META.temporary_authorization_active;
  }
  return READINESS_STATE_META.authorization_required;
}

export const REQUIREMENT_STATUS_OPTIONS = [
  { value: 'identified', label: 'Identified' },
  { value: 'under_review', label: 'Under review' },
  { value: 'approved', label: 'Approved' },
  { value: 'planned', label: 'Planned' },
  { value: 'in_development', label: 'In development' },
  { value: 'testing', label: 'Testing' },
  { value: 'deployed', label: 'Deployed' },
  { value: 'verified_resolved', label: 'Verified resolved' },
  { value: 'rejected', label: 'Rejected' },
];

export const REQUIREMENT_PRIORITY_OPTIONS = [
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

export function getRequirementStatusTone(status) {
  const s = String(status || '').toLowerCase();
  if (['verified_resolved', 'deployed'].includes(s)) return 'success';
  if (['approved', 'in_development', 'testing', 'planned'].includes(s)) return 'info';
  if (['under_review', 'identified'].includes(s)) return 'warning';
  if (s === 'rejected') return 'danger';
  return 'neutral';
}

export function getPriorityTone(priority) {
  const p = String(priority || '').toLowerCase();
  if (p === 'critical') return 'danger';
  if (p === 'high') return 'warning';
  if (p === 'medium') return 'info';
  return 'neutral';
}

export const VALID_TABS = new Set([
  'overview',
  'approvals',
  'activity',
  'requirements',
  'agents',
  'capabilities',
  'security',
]);

export function readAiUrlState() {
  if (typeof window === 'undefined') return { tab: 'overview', status: '' };
  const sp = new URLSearchParams(window.location.search || '');
  const rawTab = sp.get('tab') || 'overview';
  const tab = VALID_TABS.has(rawTab) ? rawTab : 'overview';
  const status = sp.get('status') || '';
  const oauthAuthorize = sp.get('oauth_authorize') === '1';
  return { tab, status, oauthAuthorize, rawSearch: window.location.search || '' };
}

export function writeAiUrlState({ tab, status, clearOAuth = false } = {}) {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  const sp = new URLSearchParams(window.location.search || '');
  if (tab && VALID_TABS.has(tab)) {
    sp.set('tab', tab);
  }
  if (status !== undefined) {
    if (!status || status === 'all') sp.delete('status');
    else sp.set('status', status);
  }
  if (clearOAuth === true || tab !== 'agents') {
    sp.delete('oauth_authorize');
  }
  const qs = sp.toString();
  const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
  window.history.replaceState(null, '', next);
}
