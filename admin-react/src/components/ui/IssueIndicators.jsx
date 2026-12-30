import React from 'react';
import { Link } from 'wouter';
import { AppIcon } from './AppIcon';

const SEVERITY_META = Object.freeze({
  critical: { level: 'critical', bars: 4, label: 'Critical', srLevel: 'Critical severity (4 of 4)' },
  error: { level: 'critical', bars: 4, label: 'Critical', srLevel: 'Critical severity (4 of 4)' },
  high: { level: 'high', bars: 3, label: 'High', srLevel: 'High severity (3 of 4)' },
  warning: { level: 'high', bars: 3, label: 'High', srLevel: 'High severity (3 of 4)' },
  medium: { level: 'medium', bars: 2, label: 'Medium', srLevel: 'Medium severity (2 of 4)' },
  low: { level: 'low', bars: 1, label: 'Low', srLevel: 'Low severity (1 of 4)' },
  watch: { level: 'low', bars: 1, label: 'Watch', srLevel: 'Watch severity (1 of 4)' },
  info: { level: 'low', bars: 1, label: 'Info', srLevel: 'Informational severity (1 of 4)' },
  standard: { level: 'low', bars: 1, label: 'Standard', srLevel: 'Standard level (1 of 4)' },
});

const SEVERITY_COMPACT_ICON = Object.freeze({
  critical: 'error',
  high: 'warning',
  medium: 'info',
  low: 'flag',
});

const ISSUE_TONE_ICON = Object.freeze({
  danger: 'error',
  warning: 'warning',
  info: 'info',
  success: 'check_circle',
  neutral: 'info',
});

const VALID_TONES = new Set(['danger', 'warning', 'info', 'success', 'neutral']);

function normalizeTone(tone, fallback = 'neutral') {
  const t = String(tone || '').toLowerCase();
  if (VALID_TONES.has(t)) return t;
  if (t === 'critical' || t === 'error' || t === 'rose') return 'danger';
  if (t === 'high' || t === 'amber') return 'warning';
  if (t === 'medium' || t === 'blue') return 'info';
  if (t === 'emerald') return 'success';
  return fallback;
}

function toSentenceCase(value, fallback = '') {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback;
  const spaced = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

export function formatIssueCountLabel(count, singular, plural) {
  const n = Number(count || 0);
  const unit = n === 1 ? singular : (plural || `${singular}s`);
  return `${n} ${unit}`;
}

export function getSeverityMeta(level, labelOverride) {
  const key = String(level || 'low').trim().toLowerCase();
  const base = SEVERITY_META[key] || {
    level: 'low',
    bars: 1,
    label: toSentenceCase(key, 'Low'),
    srLevel: `${toSentenceCase(key, 'Low')} severity (1 of 4)`,
  };
  return {
    ...base,
    label: labelOverride !== undefined && labelOverride !== null && String(labelOverride).trim() !== ''
      ? String(labelOverride).trim()
      : base.label,
  };
}

/**
 * Compact 4-bar enterprise severity / priority indicator (no enclosing border).
 * Use variant="compact" for ultra-dense table cells where the 4-bar rail cannot fit.
 */
export function SeverityIndicator({
  level = 'low',
  label,
  prefix,
  variant = 'rail',
  size = 'md',
  className = '',
  title,
}) {
  const meta = getSeverityMeta(level, label);
  const iconSize = size === 'sm' ? 12 : 13;

  return (
    <span
      data-severity={meta.level}
      data-size={size}
      data-variant={variant}
      title={title || meta.srLevel}
      className={`cwp-severity inline-flex items-center align-middle whitespace-nowrap leading-none font-medium ${className}`}
    >
      {variant === 'compact' ? (
        <AppIcon
          name={SEVERITY_COMPACT_ICON[meta.level] || 'info'}
          size={iconSize}
          strokeWidth={2}
          className="cwp-severity-icon"
        />
      ) : (
        <span className="cwp-severity-rail" aria-hidden="true">
          {[1, 2, 3, 4].map((slot) => (
            <span
              key={slot}
              className="cwp-severity-bar"
              data-active={slot <= meta.bars ? 'true' : 'false'}
            />
          ))}
        </span>
      )}
      <span className="cwp-severity-text">
        {prefix ? <span className="cwp-severity-prefix">{prefix}: </span> : null}
        <span>{meta.label}</span>
      </span>
      <span className="sr-only"> ({meta.bars} of 4 severity level)</span>
    </span>
  );
}

/**
 * Non-interactive inline indicator for issues, alerts, warnings, or resolved states.
 * Borderless and subtle so it never competes with primary controls or suggests clickability.
 */
export function IssueIndicator({
  label,
  tone = 'neutral',
  icon,
  size = 'md',
  className = '',
  title,
}) {
  const safeTone = normalizeTone(tone);
  const resolvedIcon = icon === false ? null : (icon || ISSUE_TONE_ICON[safeTone]);
  const iconSize = size === 'sm' ? 12 : 14;

  return (
    <span
      data-tone={safeTone}
      data-size={size}
      title={title}
      className={`cwp-issue inline-flex items-center align-middle whitespace-nowrap leading-tight font-medium ${className}`}
    >
      {resolvedIcon ? (
        <AppIcon name={resolvedIcon} size={iconSize} strokeWidth={2} className="cwp-issue-icon" />
      ) : null}
      <span>{label}</span>
    </span>
  );
}

/**
 * Issue / alert / exception counter.
 * - Without onClick or href: renders a static, borderless inline metric indicator.
 * - With onClick or href: renders a refined interactive control with subtle surface fill,
 *   integrated tabular count, hover/pressed/focus states, and optional chevron affordance.
 */
export function IssueCountIndicator({
  count = 0,
  label,
  singular,
  plural,
  tone = 'neutral',
  icon,
  onClick,
  href,
  showArrow,
  countPosition,
  size = 'md',
  fullWidth = false,
  className = '',
  title,
  ariaLabel,
}) {
  const numericCount = Number(count ?? 0);
  const safeTone = normalizeTone(tone);
  const isInteractive = Boolean(href || typeof onClick === 'function');
  const resolvedIcon = icon === false ? null : (icon || ISSUE_TONE_ICON[safeTone]);
  const iconSize = size === 'sm' ? 12 : 14;
  const resolvedCountPos = countPosition || (isInteractive ? 'end' : 'start');
  const resolvedShowArrow = showArrow !== undefined ? Boolean(showArrow) : isInteractive;

  const displayLabel = singular
    ? (numericCount === 1 ? singular : (plural || `${singular}s`))
    : label;

  const content = (
    <>
      {resolvedIcon ? (
        <AppIcon name={resolvedIcon} size={iconSize} strokeWidth={2} className="cwp-issue-icon shrink-0" />
      ) : null}
      {resolvedCountPos === 'start' ? (
        <span className="cwp-issue-count-num tabular-nums">{numericCount}</span>
      ) : null}
      {displayLabel ? <span className="cwp-issue-count-label">{displayLabel}</span> : null}
      {resolvedCountPos === 'end' ? (
        <span className="cwp-issue-count-num tabular-nums">{numericCount}</span>
      ) : null}
      {isInteractive && resolvedShowArrow ? (
        <AppIcon name="chevron_right" size={size === 'sm' ? 13 : 14} strokeWidth={2} className="cwp-issue-count-arrow shrink-0" />
      ) : null}
    </>
  );

  const classes = [
    'cwp-issue-count',
    isInteractive ? 'cwp-issue-count--interactive' : 'cwp-issue-count--static',
    fullWidth ? 'w-full justify-between' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (href) {
    return (
      <Link
        href={href}
        data-tone={safeTone}
        data-size={size}
        data-count-pos={resolvedCountPos}
        title={title}
        aria-label={ariaLabel}
        className={classes}
      >
        {content}
      </Link>
    );
  }

  if (typeof onClick === 'function') {
    return (
      <button
        type="button"
        onClick={onClick}
        data-tone={safeTone}
        data-size={size}
        data-count-pos={resolvedCountPos}
        title={title}
        aria-label={ariaLabel}
        className={classes}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      data-tone={safeTone}
      data-size={size}
      data-count-pos={resolvedCountPos}
      title={title}
      className={classes}
    >
      {content}
    </span>
  );
}

/**
 * Compact segmented filter control with integrated counts for mutually exclusive
 * issue/approval/capability filters.
 */
export function IssueFilterControl({
  options = [],
  value,
  onChange,
  ariaLabel = 'Filter items',
  size = 'md',
  className = '',
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-size={size}
      className={`cwp-issue-filter ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const safeTone = opt.tone ? normalizeTone(opt.tone) : undefined;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            data-active={active ? 'true' : 'false'}
            data-tone={safeTone}
            onClick={() => onChange?.(opt.value)}
            className="cwp-issue-filter-btn"
          >
            {opt.icon ? (
              <AppIcon name={opt.icon} size={size === 'sm' ? 12 : 13} strokeWidth={2} className="shrink-0" />
            ) : null}
            <span>{opt.label}</span>
            {opt.count !== undefined && opt.count !== null ? (
              <span className="cwp-issue-filter-count tabular-nums">{opt.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
