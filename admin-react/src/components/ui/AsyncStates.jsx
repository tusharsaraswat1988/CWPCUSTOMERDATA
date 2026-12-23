import React from 'react';
import { AppIcon } from './AppIcon';
import { Button } from './Button';

/**
 * Shared layout-matched skeleton loader with screen-reader announcement.
 */
export function LoadingState({ rows = 4, label = 'Loading data...' }) {
  return (
    <div className="p-6 space-y-3" role="status" aria-busy="true" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 rounded-xl bg-slate-100 animate-pulse" />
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
    <div className="p-10 text-center">
      <AppIcon name={icon} size={36} className="text-slate-300 mx-auto mb-2" />
      <p className="text-sm font-semibold text-slate-800">{title}</p>
      {description && <p className="text-xs text-slate-500 mt-1">{description}</p>}
      {actionLabel && onAction && (
        <div className="mt-4">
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
    <div className="p-8 text-center" role="alert">
      <AppIcon name="cloud_off" size={32} className="text-rose-500 mx-auto mb-2" />
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="text-xs text-slate-500 mt-1 mb-4 max-w-md mx-auto">{safeMessage}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" icon="refresh" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
