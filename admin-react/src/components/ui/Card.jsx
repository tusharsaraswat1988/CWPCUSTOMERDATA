import React from 'react';
import { AppIcon } from './AppIcon';

export function Card({ title, subtitle, actions, children, className = '', padding }) {
  return (
    <section
      style={{ borderRadius: 'var(--cwp-d-card-radius)' }}
      className={`cwp-surface bg-white border border-slate-200 ${className}`}
    >
      {(title || actions) && (
        <header
          style={{ padding: 'var(--cwp-d-card-head-py) var(--cwp-d-card-head-px)' }}
          className="cwp-section-header flex flex-wrap items-center justify-between gap-2 border-b border-slate-200"
        >
          <div>
            {title && (
              <h2 style={{ fontSize: 'var(--cwp-d-card-title)' }} className="font-semibold text-slate-900 leading-tight">
                {title}
              </h2>
            )}
            {subtitle && (
              <p style={{ fontSize: 'var(--cwp-d-card-subtitle)' }} className="text-slate-500 mt-0.5 leading-tight">
                {subtitle}
              </p>
            )}
          </div>
          {actions && <div className="flex items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div
        className={padding || ''}
        style={padding ? undefined : { padding: 'var(--cwp-d-card-py) var(--cwp-d-card-px)' }}
      >
        {children}
      </div>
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
    <div
      style={{
        padding: 'var(--cwp-d-kpi-py) var(--cwp-d-kpi-px)',
        borderRadius: 'var(--cwp-d-card-radius)',
      }}
      className="cwp-surface bg-white border border-slate-200 flex items-start justify-between gap-2"
    >
      <div className="min-w-0 flex-1">
        <p style={{ fontSize: 'var(--cwp-d-kpi-label)' }} className="font-medium text-slate-500 leading-tight truncate">
          {label}
        </p>
        <p
          style={{ fontSize: 'var(--cwp-d-kpi-value)' }}
          className={`font-semibold mt-0.5 tracking-tight tabular-nums leading-tight ${tone === 'rose' ? toneClasses.rose : 'text-slate-900'}`}
        >
          {value}
        </p>
        {hint && (
          <p style={{ fontSize: 'var(--cwp-d-kpi-hint)' }} className="text-slate-500 mt-0.5 leading-tight truncate">
            {hint}
          </p>
        )}
      </div>
      {icon && <AppIcon name={icon} size={16} className={`shrink-0 mt-0.5 ${toneClasses[tone] || 'text-slate-400'}`} />}
    </div>
  );
}
