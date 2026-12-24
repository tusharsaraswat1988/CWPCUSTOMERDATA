import React from 'react';
import { AppIcon } from './ui';

const TONE_MAP = {
  success: {
    bar: 'border-emerald-200 hover:border-emerald-400',
    active: 'border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-50/40',
    icon: 'bg-emerald-50 text-emerald-700',
    value: 'text-emerald-800',
  },
  warning: {
    bar: 'border-amber-200 hover:border-amber-400',
    active: 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/40',
    icon: 'bg-amber-50 text-amber-700',
    value: 'text-amber-800',
  },
  danger: {
    bar: 'border-rose-200 hover:border-rose-400',
    active: 'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/40',
    icon: 'bg-rose-50 text-rose-700',
    value: 'text-rose-800',
  },
  info: {
    bar: 'border-sky-200 hover:border-sky-400',
    active: 'border-sky-500 ring-2 ring-sky-500/20 bg-sky-50/40',
    icon: 'bg-sky-50 text-sky-700',
    value: 'text-sky-800',
  },
  neutral: {
    bar: 'border-slate-200 hover:border-slate-300',
    active: 'border-slate-500 ring-2 ring-slate-500/15 bg-slate-50',
    icon: 'bg-slate-100 text-slate-600',
    value: 'text-slate-900',
  },
};

/**
 * Slim, high-density clickable KPI strip for Bookings & Operations dashboards.
 */
export function CompactKpiStrip({ items = [], columnsClass = 'grid-cols-2 lg:grid-cols-4' }) {
  return (
    <div className={`grid ${columnsClass} gap-2.5`} role="group" aria-label="Key operational metrics">
      {items.map((item) => {
        const tone = TONE_MAP[item.tone] || TONE_MAP.neutral;
        const clickable = typeof item.onClick === 'function';
        const Tag = clickable ? 'button' : 'div';
        return (
          <Tag
            key={item.id || item.label}
            type={clickable ? 'button' : undefined}
            onClick={clickable ? item.onClick : undefined}
            aria-pressed={clickable ? Boolean(item.active) : undefined}
            className={`text-left rounded-xl border bg-white px-3 py-2 flex items-center justify-between gap-2.5 transition-all ${
              item.active ? tone.active : tone.bar
            } ${clickable ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600' : ''}`}
          >
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium text-slate-500 truncate leading-tight">
                {item.label}
              </p>
              <div className="flex items-baseline gap-2 mt-0.5">
                <span className={`text-lg font-bold tabular-nums leading-none ${item.active || item.tone === 'danger' ? tone.value : 'text-slate-900'}`}>
                  {item.value}
                </span>
                {item.hint ? (
                  <span className="text-[11px] text-slate-500 truncate">{item.hint}</span>
                ) : null}
              </div>
            </div>
            {item.icon ? (
              <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${tone.icon}`}>
                <AppIcon name={item.icon} size={17} />
              </span>
            ) : null}
          </Tag>
        );
      })}
    </div>
  );
}
