import React from 'react';
import { AppIcon } from './AppIcon';
import { defaultStatusTone, getDomainStatusMeta } from '../../lib/businessLanguage';

const TONE_ICONS = {
  success: 'check_circle',
  warning: 'schedule',
  danger: 'error',
  info: 'info',
  neutral: null,
  cyan: 'verified',
};

export function StatusBadge({ label, status, domain, tone, dot = false, icon, className = '' }) {
  const hasLabel = label !== undefined && label !== null && String(label).trim() !== '';
  const fallbackMeta = !hasLabel && status !== undefined && status !== null
    ? getDomainStatusMeta(status, domain || 'generic', 'Unknown')
    : null;
  const resolvedLabel = hasLabel ? label : (fallbackMeta?.label || 'Unknown');
  const resolvedTone = tone || fallbackMeta?.tone || 'neutral';
  const safeTone = ['success', 'warning', 'danger', 'info', 'neutral', 'cyan'].includes(resolvedTone) ? resolvedTone : 'neutral';
  const resolvedIcon = icon || (dot ? TONE_ICONS[safeTone] : null);
  return (
    <span
      data-tone={safeTone}
      style={{
        padding: 'var(--cwp-d-badge-py) var(--cwp-d-badge-px)',
        fontSize: 'var(--cwp-d-badge-font)',
      }}
      className={`cwp-status inline-flex items-center gap-1 rounded font-medium whitespace-nowrap leading-tight ${className}`}
    >
      {resolvedIcon ? (
        <AppIcon name={resolvedIcon} size={11} strokeWidth={2.2} />
      ) : dot ? (
        <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" aria-hidden="true" />
      ) : null}
      {resolvedLabel}
    </span>
  );
}

export function statusToneFor(status) {
  return defaultStatusTone(status);
}
