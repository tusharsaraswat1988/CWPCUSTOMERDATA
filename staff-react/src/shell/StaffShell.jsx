import React from 'react';
import { Link, useLocation } from 'wouter';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { StatusBadge } from '../components/ui';

const NAV_ITEMS = [
  { path: '/today', label: 'Today', icon: 'today' },
  { path: '/jobs', label: 'Jobs', icon: 'directions_car' },
  { path: '/attendance', label: 'Attendance', icon: 'how_to_reg' },
  { path: '/profile', label: 'Profile', icon: 'person' },
];

export function StaffShell({ children }) {
  const { staff, logout } = useStaffAuth();
  const { isOnline, pendingCount, failedCount, syncing, flushQueue } = useSync();
  const [location] = useLocation();

  return (
    <div className="min-h-dvh flex flex-col bg-[#F5F7FB] text-slate-900 pb-20">
      {/* Top App Bar */}
      <header className="sticky top-0 z-20 bg-[#0E141B] text-white px-4 py-3 shadow-sm">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/cwp-logo.png" alt="CWP" className="w-8 h-8 rounded-lg object-contain shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate leading-tight">
                {staff?.staffName || 'Field Staff'}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {staff?.staffId || 'CWP'} · {staff?.designationName || 'Field Crew'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => isOnline && pendingCount > 0 && flushQueue()}
              className="min-h-11 inline-flex items-center cursor-pointer"
              title={isOnline ? 'Tap to sync pending items' : 'Offline mode'}
            >
              <StatusBadge
                label={
                  syncing
                    ? 'Sending...'
                    : !isOnline
                    ? `Offline${pendingCount ? ` (${pendingCount})` : ''}`
                    : failedCount > 0
                    ? `${failedCount} Need attention`
                    : pendingCount > 0
                    ? `${pendingCount} Pending`
                    : 'Connected'
                }
                tone={
                  !isOnline
                    ? 'warning'
                    : failedCount > 0
                    ? 'danger'
                    : pendingCount > 0
                    ? 'info'
                    : 'cyan'
                }
              />
            </button>
            <button
              type="button"
              onClick={logout}
              aria-label="Sign out"
              title="Sign out"
              className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Offline / Queue Alert Banner */}
      {(!isOnline || pendingCount > 0 || failedCount > 0) && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-950">
          <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
            <span>
              {!isOnline
                ? 'You are offline. Completed stops and attendance are saved on this phone and will send when connected.'
                : failedCount > 0
                ? `${failedCount} update(s) could not be saved. Review and try again.`
                : `${pendingCount} pending update(s) waiting to send.`}
            </span>
            {isOnline && pendingCount > 0 && (
              <button
                type="button"
                onClick={() => flushQueue()}
                disabled={syncing}
                className="min-h-11 inline-flex items-center px-2 font-bold text-blue-700 underline shrink-0 cursor-pointer"
              >
                {syncing ? 'Sending…' : 'Sync Now'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-lg mx-auto px-4 py-4 space-y-4">
        {children}
      </main>

      {/* Bottom Mobile Navigation */}
      <nav
        aria-label="Staff navigation"
        className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-2 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="max-w-lg mx-auto grid grid-cols-4 h-16">
          {NAV_ITEMS.map((item) => {
            const active = location === item.path || (location === '/' && item.path === '/today');
            return (
              <Link
                key={item.path}
                href={item.path}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#0E141B]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span
                  className={`px-3 py-0.5 rounded-full flex items-center justify-center ${
                    active ? 'bg-[#05EAF5]/25 text-[#0E141B]' : ''
                  }`}
                >
                  <span className="material-symbols-outlined text-[21px]" aria-hidden="true">
                    {item.icon}
                  </span>
                </span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
