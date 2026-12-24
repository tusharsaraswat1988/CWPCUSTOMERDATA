import React from 'react';

const VALUE_TONE_MAP = {
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-rose-700',
  info: 'text-slate-900',
  neutral: 'text-slate-900',
};

/**
 * Compact enterprise horizontal KPI summary bar (no decorative borders/icon boxes).
 */
export function CompactKpiStrip({ items = [], columnsClass = 'grid-cols-2 lg:grid-cols-4' }) {
  return (
    <div
      className={`grid ${columnsClass} rounded-md border border-slate-200 bg-white overflow-hidden divide-y sm:divide-y-0 lg:divide-x divide-slate-200`}
      role="group"
      aria-label="Key operational metrics"
    >
      {items.map((item) => {
        const clickable = typeof item.onClick === 'function';
        const Tag = clickable ? 'button' : 'div';
        const valueColor =
          item.tone === 'danger'
            ? VALUE_TONE_MAP.danger
            : item.tone === 'warning'
              ? VALUE_TONE_MAP.warning
              : item.tone === 'success'
                ? VALUE_TONE_MAP.success
                : VALUE_TONE_MAP.neutral;

        return (
          <Tag
            key={item.id || item.label}
            type={clickable ? 'button' : undefined}
            onClick={clickable ? item.onClick : undefined}
            aria-pressed={clickable ? Boolean(item.active) : undefined}
            className={`text-left px-3.5 py-2 transition-colors border-b-2 ${
              item.active
                ? 'border-b-blue-600 bg-slate-50'
                : 'border-b-transparent bg-white'
            } ${
              clickable
                ? 'cursor-pointer hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600'
                : ''
            }`}
          >
            <p className="text-[11px] font-medium text-slate-500 truncate leading-tight">
              {item.label}
            </p>
            <div className="flex items-baseline gap-2 mt-0.5 min-w-0">
              <span className={`text-lg font-semibold tabular-nums leading-tight ${valueColor}`}>
                {item.value}
              </span>
              {item.hint ? (
                <span className="text-[11px] text-slate-500 truncate">{item.hint}</span>
              ) : null}
            </div>
          </Tag>
        );
      })}
    </div>
  );
}
