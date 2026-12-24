import React from 'react';

const TONES = {
  success: 'bg-emerald-50 text-emerald-800',
  warning: 'bg-amber-50 text-amber-800',
  danger: 'bg-rose-50 text-rose-800',
  info: 'bg-sky-50 text-sky-800',
  neutral: 'bg-slate-100 text-slate-700',
  cyan: 'bg-[#0E141B] text-[#05EAF5]',
};

export function StatusBadge({ label, tone = 'neutral', dot = false, className = '' }) {
  return (
    <span
      style={{
        padding: 'var(--cwp-d-badge-py) var(--cwp-d-badge-px)',
        fontSize: 'var(--cwp-d-badge-font)',
      }}
      className={`cwp-status inline-flex items-center gap-1 rounded font-medium whitespace-nowrap leading-tight ${TONES[tone] || TONES.neutral} ${className}`}
    >
      {dot && <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" aria-hidden="true" />}
      {label}
    </span>
  );
}

export function statusToneFor(status) {
  const s = String(status || '').toLowerCase();
  if (['active', 'completed', 'converted', 'paid', 'verified', 'won', 'installed'].includes(s)) return 'success';
  if (['pending', 'contacted', 'followup', 'follow_up', 'draft', 'in_progress', 'paused'].includes(s)) return 'warning';
  if (['cancelled', 'inactive', 'stopped', 'lost', 'retired', 'failed', 'overdue'].includes(s)) return 'danger';
  if (['new', 'quoted', 'scheduled'].includes(s)) return 'info';
  return 'neutral';
}
