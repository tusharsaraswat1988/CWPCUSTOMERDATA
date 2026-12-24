import React, { useId } from 'react';
import { AppIcon } from './AppIcon';

function FieldShell({ id, label, required, error, hint, children, className = '' }) {
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-xs font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-rose-600 font-medium">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const CONTROL_BASE =
  'w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600/20 disabled:bg-slate-100 disabled:text-slate-500 transition-colors';

export const Input = React.forwardRef(function Input(
  { label, error, hint, required, leadingIcon, className = '', id: propId, ...rest },
  ref
) {
  const autoId = useId();
  const id = propId || autoId;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <FieldShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <div className="relative flex items-center">
        {leadingIcon && (
          <AppIcon name={leadingIcon} size={18} className="text-slate-400 absolute left-3 pointer-events-none" />
        )}
        <input
          ref={ref}
          id={id}
          required={required}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={`${CONTROL_BASE} ${leadingIcon ? 'pl-9' : ''} ${error ? 'border-rose-500' : ''}`}
          {...rest}
        />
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
        className={`${CONTROL_BASE} ${error ? 'border-rose-500' : ''}`}
        {...rest}
      >
        {children ||
          options.map((opt) => (
            <option key={opt.value} value={opt.value}>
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
        className={`${CONTROL_BASE} ${error ? 'border-rose-500' : ''}`}
        {...rest}
      />
    </FieldShell>
  );
}

export function DateTimeInput(props) {
  return <Input type={props.type || 'date'} {...props} />;
}
