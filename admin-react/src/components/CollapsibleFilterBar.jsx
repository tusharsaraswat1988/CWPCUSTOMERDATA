import React, { useState } from 'react';
import { AppIcon, Button } from './ui';

/**
 * Reusable progressive-disclosure filter bar for dense enterprise tables.
 * Keeps primary search/controls inline, collapses secondary filters into an
 * expandable panel (default closed on narrow screens), and surfaces active
 * filter chips with one-click remove and Clear All.
 */
export function CollapsibleFilterBar({
  primary = null,
  secondary = null,
  activeFilters = [], // [{ key, label, onRemove }]
  onClearAll = null,
  defaultExpanded = false,
  className = '',
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const activeCount = activeFilters.length;
  const hasSecondary = Boolean(secondary);

  return (
    <div
      className={`rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface)] px-3 py-2.5 space-y-2 ${className}`}
      role="search"
      aria-label="Filter controls"
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-0">{primary}</div>
        {hasSecondary ? (
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              variant={expanded || activeCount > 0 ? 'tonal' : 'secondary'}
              icon={expanded ? 'expand_less' : 'filter_alt'}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              Filters{activeCount > 0 ? ` (${activeCount})` : ''}
            </Button>
            {activeCount > 0 && onClearAll ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                icon="filter_alt_off"
                onClick={onClearAll}
              >
                Clear
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasSecondary && expanded ? (
        <div className="pt-2 border-t border-[var(--cwp-border)]">{secondary}</div>
      ) : null}

      {activeCount > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-1" aria-label="Active filters">
          {activeFilters.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.onRemove}
              aria-label={`Remove filter ${chip.label}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--cwp-interactive)] text-[var(--cwp-interactive-ink)] border border-[var(--cwp-interactive-border)] hover:bg-[var(--cwp-interactive-hover)] cursor-pointer"
            >
              <span>{chip.label}</span>
              <AppIcon name="close" size={12} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
