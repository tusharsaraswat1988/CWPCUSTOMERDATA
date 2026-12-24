import React from 'react';
import { AppIcon } from './AppIcon';
import { Button } from './Button';

/**
 * Shared layout-matched skeleton loader with screen-reader announcement.
 */
export function LoadingState({ rows = 4, label = 'Loading data...' }) {
  return (
    <div style={{ padding: 'var(--cwp-d-skeleton-p)' }} className="space-y-2" role="status" aria-busy="true" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{ height: 'var(--cwp-d-skeleton-h)' }} className="rounded-lg bg-slate-100 animate-pulse" />
      ))}
    </div>
  );
}

/**
 * Shared empty state with optional next-action CTA.
 */
export function EmptyState({
  icon = 'inbox',
  title = 'No records found',
  description = 'Try adjusting your search or filter criteria.',
  actionLabel,
  onAction,
}) {
  return (
    <div style={{ padding: 'var(--cwp-d-empty-p)' }} className="text-center">
      <AppIcon name={icon} size={30} className="text-slate-300 mx-auto mb-1.5" />
      <p className="text-xs font-semibold text-slate-800">{title}</p>
      {description && <p className="text-[11px] text-slate-500 mt-0.5">{description}</p>}
      {actionLabel && onAction && (
        <div className="mt-3">
          <Button variant="secondary" size="sm" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Shared error state with safe user-facing message and retry action.
 */
export function ErrorState({
  title = 'Failed to load data',
  error,
  onRetry,
}) {
  const rawMessage = error?.message || (typeof error === 'string' ? error : '');
  const safeMessage = rawMessage && !/stack|sql|postgres|relation |syntax error/i.test(rawMessage)
    ? rawMessage
    : 'Unable to reach the service right now. Please try again.';

  return (
    <div style={{ padding: 'var(--cwp-d-empty-p)' }} className="text-center" role="alert">
      <AppIcon name="cloud_off" size={28} className="text-rose-500 mx-auto mb-1.5" />
      <p className="text-xs font-semibold text-slate-900">{title}</p>
      <p className="text-[11px] text-slate-500 mt-0.5 mb-3 max-w-md mx-auto">{safeMessage}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" icon="refresh" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
