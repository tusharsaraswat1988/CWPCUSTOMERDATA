import React from 'react';
import { AppIcon } from './AppIcon';

const VARIANTS = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800 border-transparent',
  secondary: 'bg-white text-slate-700 hover:bg-slate-50 active:bg-slate-100 border-slate-300',
  outline: 'bg-white text-slate-700 hover:bg-slate-50 active:bg-slate-100 border-slate-300',
  tonal: 'bg-slate-100 text-slate-800 hover:bg-slate-200/80 border-slate-200',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 active:bg-rose-800 border-transparent',
  dangerOutline: 'bg-white text-rose-700 hover:bg-rose-50 active:bg-rose-100 border-rose-300',
  ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 border-transparent',
};

const SIZE_STYLES = {
  xs: {
    height: 'var(--cwp-d-btn-xs-h)',
    paddingLeft: 'var(--cwp-d-btn-xs-px)',
    paddingRight: 'var(--cwp-d-btn-xs-px)',
    fontSize: 'var(--cwp-d-btn-xs-font)',
  },
  sm: {
    height: 'var(--cwp-d-btn-sm-h)',
    paddingLeft: 'var(--cwp-d-btn-sm-px)',
    paddingRight: 'var(--cwp-d-btn-sm-px)',
    fontSize: 'var(--cwp-d-btn-xs-font)',
  },
  md: {
    height: 'var(--cwp-d-btn-md-h)',
    paddingLeft: 'var(--cwp-d-btn-md-px)',
    paddingRight: 'var(--cwp-d-btn-md-px)',
    fontSize: 'var(--cwp-d-btn-font)',
  },
  lg: {
    height: 'var(--cwp-d-btn-lg-h)',
    paddingLeft: 'var(--cwp-d-btn-lg-px)',
    paddingRight: 'var(--cwp-d-btn-lg-px)',
    fontSize: 'var(--cwp-d-btn-font)',
  },
};

const ICON_SIZES = {
  xs: 14,
  sm: 15,
  md: 16,
  lg: 18,
};

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  icon,
  type = 'button',
  className = '',
  style,
  ...rest
}) {
  const isDisabled = disabled || loading;
  const sizeStyle = SIZE_STYLES[size] || SIZE_STYLES.md;
  const iconSize = ICON_SIZES[size] || 16;
  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      style={{ ...sizeStyle, ...style }}
      data-cwp-variant={variant}
      className={`cwp-action inline-flex items-center justify-center rounded-md gap-1.5 whitespace-nowrap font-medium border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${VARIANTS[variant] || VARIANTS.primary} ${className}`}
      {...rest}
    >
      {loading ? (
        <AppIcon name="progress_activity" size={iconSize} className="animate-spin" />
      ) : icon ? (
        <AppIcon name={icon} size={iconSize} />
      ) : null}
      {children}
    </button>
  );
}
