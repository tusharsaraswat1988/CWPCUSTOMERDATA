import React from 'react';
import { useAuth } from '../lib/authContext';
import { Button, AppIcon } from './ui';

function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function IdleWarningBanner() {
  const { isAuthenticated, isIdleWarning, idleSecondsLeft, extendSession, logout } = useAuth();
  if (!isAuthenticated || !isIdleWarning) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 max-w-sm bg-[#0E141B] text-white rounded-2xl shadow-2xl border border-amber-400/50 p-3.5 flex items-center gap-3"
    >
      <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
        <AppIcon name="timer" size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold">Session expiring soon</p>
        <p className="text-[11px] text-slate-300">
          Auto-lock in <strong className="text-amber-300 tabular-nums">{formatCountdown(idleSecondsLeft)}</strong> due to inactivity.
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <Button size="xs" variant="primary" onClick={() => extendSession({ forcePing: true })}>
          Stay
        </Button>
        <Button size="xs" variant="secondary" onClick={logout}>
          Exit
        </Button>
      </div>
    </div>
  );
}
