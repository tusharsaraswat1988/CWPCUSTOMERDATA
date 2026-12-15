import React from 'react';

const TONES = {
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-700 border-amber-200',
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  info: 'bg-sky-50 text-sky-700 border-sky-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  cyan: 'bg-[#0E141B] text-[#05EAF5] border-slate-800',
};

export function StatusBadge({ label, tone = 'neutral', dot = false, className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${TONES[tone] || TONES.neutral} ${className}`}>
      {dot && <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />}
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
