import React, { useRef } from 'react';
import { AppIcon } from './AppIcon';

export function Tabs({ tabs, activeId, onChange, ariaLabel = 'Sections', compact = false }) {
  const tabRefs = useRef([]);

  function handleKeyDown(e, index) {
    if (!tabs.length) return;
    let nextIdx = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (index + 1) % tabs.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (index - 1 + tabs.length) % tabs.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = tabs.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = tabs[nextIdx];
      if (targetTab) {
        onChange(targetTab.id);
        tabRefs.current[nextIdx]?.focus();
      }
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`cwp-section-tabs flex items-center border-b border-slate-200 overflow-x-auto overflow-y-hidden max-w-full cwp-no-scrollbar snap-x ${
        compact ? 'gap-0.5' : 'gap-0.5 sm:gap-1'
      }`}
    >
      {tabs.map((tab, idx) => {
        const selected = tab.id === activeId;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            onClick={() => onChange(tab.id)}
            style={
              compact
                ? undefined
                : {
                    padding: 'var(--cwp-d-tab-py) var(--cwp-d-tab-px)',
                    fontSize: 'var(--cwp-d-tab-font)',
                  }
            }
            className={`relative inline-flex items-center whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${
              compact ? 'gap-1 px-2 py-1.5 text-[11px] font-medium' : 'gap-1.5 font-medium max-sm:!px-2.5 max-sm:!py-2 max-sm:!text-xs max-sm:!gap-1'
            } ${
              selected
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            {tab.icon && !compact && <AppIcon name={tab.icon} size={15} />}
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null && (
              <span
                className={`rounded tabular-nums ${
                  compact ? 'px-1 py-0 text-[10px]' : 'px-1.5 py-0.5 text-[11px]'
                } ${
                  selected ? 'bg-slate-100 text-slate-900 font-semibold' : 'text-slate-500'
                }`}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
