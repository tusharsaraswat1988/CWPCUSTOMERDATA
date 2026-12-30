import React, { useId } from 'react';
import { AppIcon } from './AppIcon';

export function FieldShell({ id, label, required, error, hint, children, className = '' }) {
  return (
    <div style={{ gap: 'var(--cwp-d-field-gap)' }} className={`flex flex-col min-w-0 ${className}`}>
      {label && (
        <label htmlFor={id} style={{ fontSize: 'var(--cwp-d-label-font)' }} className="font-semibold text-slate-700 leading-tight">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[11px] text-rose-600 font-medium leading-tight">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[11px] text-slate-500 leading-tight">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const CONTROL_BASE =
  'cwp-field w-full rounded-md border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600/20 disabled:bg-slate-100 disabled:text-slate-500 transition-colors';

const CONTROL_STYLE = {
  padding: 'var(--cwp-d-input-py) var(--cwp-d-input-px)',
  minHeight: 'var(--cwp-d-input-min-h)',
  fontSize: 'var(--cwp-d-input-font)',
};

export const Input = React.forwardRef(function Input(
  { label, error, hint, required, leadingIcon, trailingAction = null, className = '', id: propId, ...rest },
  ref
) {
  const autoId = useId();
  const id = propId || autoId;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const inputStyle = {
    ...CONTROL_STYLE,
    ...(leadingIcon ? { paddingLeft: '1.9rem' } : null),
    ...(trailingAction ? { paddingRight: '2.75rem' } : null),
  };
  return (
    <FieldShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <div className="relative flex items-center min-w-0">
        {leadingIcon && (
          <AppIcon name={leadingIcon} size={15} className="text-slate-600 absolute left-2 pointer-events-none" />
        )}
        <input
          ref={ref}
          id={id}
          required={required}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          style={inputStyle}
          className={`${CONTROL_BASE} ${error ? 'border-rose-500' : ''}`}
          {...rest}
        />
        {trailingAction && (
          <div className="absolute right-1 inset-y-0 flex items-center">
            {trailingAction}
          </div>
        )}
      </div>
    </FieldShell>
  );
});

export function Select({ label, error, hint, required, options = [], children, className = '', id: propId, ...rest }) {
  const autoId = useId();
  const id = propId || autoId;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <FieldShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <select
        id={id}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        style={CONTROL_STYLE}
        className={`${CONTROL_BASE} min-w-0 max-w-full ${error ? 'border-rose-500' : ''}`}
        {...rest}
      >
        {children ||
          options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={Boolean(opt.disabled)}>
              {opt.label}
            </option>
          ))}
      </select>
    </FieldShell>
  );
}

export function Textarea({ label, error, hint, required, rows = 3, className = '', id: propId, ...rest }) {
  const autoId = useId();
  const id = propId || autoId;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <FieldShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <textarea
        id={id}
        rows={rows}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        style={{ padding: 'var(--cwp-d-input-py) var(--cwp-d-input-px)', fontSize: 'var(--cwp-d-input-font)' }}
        className={`${CONTROL_BASE} ${error ? 'border-rose-500' : ''}`}
        {...rest}
      />
    </FieldShell>
  );
}

export function DateTimeInput(props) {
  return <Input type={props.type || 'date'} {...props} />;
}
