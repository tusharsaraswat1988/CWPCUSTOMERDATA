import React from 'react';
import { AppIcon } from './AppIcon';

export function Card({ title, subtitle, actions, children, className = '', padding = 'p-4' }) {
  return (
    <section className={`bg-white rounded-md border border-slate-200 ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200">
          <div>
            {title && <h2 className="text-[13px] font-semibold text-slate-900 leading-tight">{title}</h2>}
            {subtitle && <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>}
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
    blue: 'text-blue-700',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
    rose: 'text-rose-700',
    cyan: 'text-slate-900',
  };
  return (
    <div className="bg-white rounded-md border border-slate-200 px-3.5 py-2.5 flex items-start justify-between gap-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-slate-500 leading-tight">{label}</p>
        <p className={`text-xl font-semibold mt-0.5 tracking-tight tabular-nums ${tone === 'rose' ? toneClasses.rose : 'text-slate-900'}`}>{value}</p>
        {hint && <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">{hint}</p>}
      </div>
      {icon && <AppIcon name={icon} size={18} className={`shrink-0 mt-0.5 ${toneClasses[tone] || 'text-slate-400'}`} />}
    </div>
  );
}
