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

const SIZES = {
  xs: 'h-7 px-2.5 text-xs rounded-md gap-1 whitespace-nowrap',
  sm: 'h-8 px-3 text-xs rounded-md gap-1.5 whitespace-nowrap',
  md: 'h-9 px-3.5 text-[13px] rounded-md gap-1.5 whitespace-nowrap',
  lg: 'h-10 px-4 text-sm rounded-md gap-2 whitespace-nowrap',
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
  ...rest
}) {
  const isDisabled = disabled || loading;
  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center font-medium border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${VARIANTS[variant] || VARIANTS.primary} ${SIZES[size] || SIZES.md} ${className}`}
      {...rest}
    >
      {loading ? (
        <AppIcon name="progress_activity" size={18} className="animate-spin" />
      ) : icon ? (
        <AppIcon name={icon} size={18} />
      ) : null}
      {children}
    </button>
  );
}
