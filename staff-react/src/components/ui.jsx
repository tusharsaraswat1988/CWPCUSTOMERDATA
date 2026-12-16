import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';

/* ---------------- Toast Context ---------------- */
const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((p) => p.filter((t) => t.id !== id)), []);
  const show = useCallback((message, type = 'info', ms = 3600) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((p) => [...p.slice(-3), { id, message: String(message || ''), type }]);
    if (ms > 0) setTimeout(() => dismiss(id), ms);
  }, [dismiss]);

  const api = useMemo(
    () => ({
      show,
      success: (m) => show(m, 'success'),
      error: (m) => show(m, 'error', 5000),
      warning: (m) => show(m, 'warning', 4200),
      info: (m) => show(m, 'info'),
    }),
    [show]
  );

  const toneCls = {
    success: 'bg-emerald-950 text-emerald-50 border-emerald-700',
    error: 'bg-rose-950 text-rose-50 border-rose-700',
    warning: 'bg-amber-950 text-amber-50 border-amber-700',
    info: 'bg-[#0E141B] text-white border-slate-700',
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md space-y-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-center justify-between gap-2 px-4 py-3 rounded-2xl border shadow-xl text-sm font-medium ${toneCls[t.type] || toneCls.info}`}
          >
            <span className="flex-1">{t.message}</span>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="p-1 opacity-75 hover:opacity-100">
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/* ---------------- Error Boundary ---------------- */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-5 m-4 rounded-2xl bg-white border border-rose-200 shadow-xs space-y-3">
          <div className="text-rose-700 font-semibold text-sm flex items-center gap-2">
            <span className="material-symbols-outlined">error</span>
            Screen Error
          </div>
          <p className="text-xs text-slate-600">{this.state.error?.message || 'Unexpected error.'}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => this.setState({ hasError: false, error: null })}>
              Retry
            </Button>
            <a href="/staff/today">
              <Button size="sm" variant="secondary">Return to Today</Button>
            </a>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ---------------- Mobile-First Button (min 44px touch target) ---------------- */
export function Button({ children, variant = 'primary', size = 'md', loading = false, disabled = false, icon, type = 'button', className = '', ...rest }) {
  const variants = {
    primary: 'bg-[#0E141B] text-[#05EAF5] hover:bg-slate-900 border-transparent shadow-xs',
    action: 'bg-blue-600 text-white hover:bg-blue-700 border-transparent shadow-xs',
    success: 'bg-emerald-600 text-white hover:bg-emerald-700 border-transparent shadow-xs',
    secondary: 'bg-white text-slate-800 hover:bg-slate-50 border-slate-300 shadow-xs',
    danger: 'bg-rose-600 text-white hover:bg-rose-700 border-transparent shadow-xs',
    ghost: 'bg-transparent text-slate-700 hover:bg-slate-100 border-transparent',
  };
  const sizes = {
    sm: 'min-h-11 px-3.5 text-xs rounded-xl gap-1.5',
    md: 'min-h-11 px-4 text-sm rounded-xl gap-2',
    lg: 'min-h-12 px-5 text-base rounded-2xl gap-2',
  };
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant] || variants.primary} ${sizes[size] || sizes.md} ${className}`}
      {...rest}
    >
      {loading ? (
        <span className="material-symbols-outlined animate-spin text-[18px]" aria-hidden="true">progress_activity</span>
      ) : icon ? (
        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">{icon}</span>
      ) : null}
      {children}
    </button>
  );
}

/* ---------------- Status Badge ---------------- */
export function StatusBadge({ label, tone = 'neutral', className = '' }) {
  const tones = {
    success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    warning: 'bg-amber-50 text-amber-800 border-amber-200',
    danger: 'bg-rose-50 text-rose-800 border-rose-200',
    info: 'bg-sky-50 text-sky-800 border-sky-200',
    cyan: 'bg-[#0E141B] text-[#05EAF5] border-slate-700',
    neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${tones[tone] || tones.neutral} ${className}`}>
      {label}
    </span>
  );
}

/* ---------------- Card ---------------- */
export function Card({ title, subtitle, actions, children, className = '' }) {
  return (
    <section className={`bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 ${className}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-2 mb-3">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-bold text-slate-900">{title}</h2>}
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/* ---------------- Accessible Mobile Input / Select ---------------- */
export function Input({ label, error, required, className = '', id: propId, ...rest }) {
  const autoId = useId();
  const id = propId || autoId;
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-xs font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      <input
        id={id}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        className={`w-full min-h-11 rounded-xl border bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 ${error ? 'border-rose-500' : 'border-slate-300'}`}
        {...rest}
      />
      {error && <p role="alert" className="text-xs text-rose-600 font-medium">{error}</p>}
    </div>
  );
}

export function Select({ label, error, required, options = [], className = '', id: propId, ...rest }) {
  const autoId = useId();
  const id = propId || autoId;
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-xs font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      <select
        id={id}
        required={required}
        className={`w-full min-h-11 rounded-xl border bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:outline-none focus:border-blue-600 ${error ? 'border-rose-500' : 'border-slate-300'}`}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {error && <p role="alert" className="text-xs text-rose-600 font-medium">{error}</p>}
    </div>
  );
}

/* ---------------- Native <dialog> Modal (Mobile Sheet / Dialog) ---------------- */
export function Dialog({ open, onClose, title, subtitle, children, footer }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onCloseEvt = () => {
      el.returnValue = '';
      onClose?.();
    };
    const onCancelEvt = (e) => {
      e.preventDefault();
      onClose?.();
    };
    el.addEventListener('close', onCloseEvt);
    el.addEventListener('cancel', onCancelEvt);
    return () => {
      el.removeEventListener('close', onCloseEvt);
      el.removeEventListener('cancel', onCancelEvt);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-1.5rem)] max-w-md rounded-3xl bg-white p-0 shadow-2xl border border-slate-200 text-slate-900 overflow-hidden"
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 bg-[#0E141B] text-white">
        <div>
          <h2 id={titleId} className="text-base font-bold">{title}</h2>
          {subtitle && <p className="text-xs text-slate-300 mt-0.5">{subtitle}</p>}
        </div>
        <button type="button" onClick={() => onClose?.()} aria-label="Close" className="p-1 rounded-full text-slate-300 hover:text-white cursor-pointer">
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>
      <div className="px-5 py-4 max-h-[70vh] overflow-y-auto">{children}</div>
      {footer && (
        <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
          {footer}
        </div>
      )}
    </dialog>
  );
}
