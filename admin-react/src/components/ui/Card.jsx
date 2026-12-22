import React from 'react';

export function Card({ title, subtitle, actions, children, className = '', padding = 'p-5' }) {
  return (
    <section className={`bg-white rounded-2xl border border-slate-200/80 shadow-xs ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
          <div>
            {title && <h2 className="text-base font-semibold text-slate-900 leading-tight">{title}</h2>}
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padding}>{children}</div>
    </section>
  );
}

export function KpiCard({ label, value, hint, icon, tone = 'blue' }) {
  const toneClasses = {
    blue: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
    cyan: 'bg-[#0E141B] text-[#05EAF5]',
  };
  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-slate-500 leading-snug">{label}</p>
        <p className="text-2xl font-bold text-slate-900 mt-1 tracking-tight tabular-nums">{value}</p>
        {hint && <p className="text-xs text-slate-500 mt-1 leading-snug">{hint}</p>}
      </div>
      {icon && (
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${toneClasses[tone] || toneClasses.blue}`}>
          <span className="material-symbols-outlined text-[20px]" aria-hidden="true">{icon}</span>
        </div>
      )}
    </div>
  );
}
