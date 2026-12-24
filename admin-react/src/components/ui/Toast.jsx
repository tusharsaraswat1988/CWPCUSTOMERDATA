import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon } from './AppIcon';

const ToastContext = createContext(null);

const VARIANT_STYLES = {
  success: 'bg-emerald-950 text-emerald-50 border-emerald-700',
  error: 'bg-rose-950 text-rose-50 border-rose-700',
  warning: 'bg-amber-950 text-amber-50 border-amber-700',
  info: 'bg-[#0E141B] text-slate-50 border-slate-700',
};

const VARIANT_ICONS = {
  success: 'check_circle',
  error: 'error',
  warning: 'warning',
  info: 'info',
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const containerRef = useRef(null);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const show = useCallback((message, type = 'info', durationMs = 4000) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, message: String(message || ''), type }]);
    if (durationMs > 0) {
      setTimeout(() => dismiss(id), durationMs);
    }
    return id;
  }, [dismiss]);

  // Promote the toast container to the top of the browser Top Layer so it
  // always renders above open native <dialog> modals, drawers, and backdrops.
  const promoteToTopLayer = useCallback((hasToasts) => {
    const el = containerRef.current;
    if (!el || typeof el.showPopover !== 'function') return;

    if (hasToasts) {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover();
        }
        el.showPopover();
      } catch {
        // Ignore transient state errors if popover API isn't ready
      }
    } else {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover();
        }
      } catch {
        // Ignore
      }
    }
  }, []);

  useEffect(() => {
    promoteToTopLayer(toasts.length > 0);
  }, [toasts, promoteToTopLayer]);

  useEffect(() => {
    if (toasts.length === 0) return undefined;
    const handleDialogOpened = () => promoteToTopLayer(true);
    window.addEventListener('cwp:dialog-opened', handleDialogOpened);
    return () => window.removeEventListener('cwp:dialog-opened', handleDialogOpened);
  }, [toasts.length, promoteToTopLayer]);

  const api = useMemo(() => ({
    show,
    success: (msg, ms) => show(msg, 'success', ms),
    error: (msg, ms) => show(msg, 'error', ms ?? 5500),
    warning: (msg, ms) => show(msg, 'warning', ms),
    info: (msg, ms) => show(msg, 'info', ms),
    dismiss,
  }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        ref={containerRef}
        popover="manual"
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-4 right-4 left-auto top-auto m-0 p-0 border-0 bg-transparent overflow-visible z-[9999] max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        <div className="flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              role={t.type === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm ${VARIANT_STYLES[t.type] || VARIANT_STYLES.info}`}
            >
              <AppIcon name={VARIANT_ICONS[t.type] || 'info'} size={18} className="mt-0.5" />
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="opacity-70 hover:opacity-100 rounded p-0.5 cursor-pointer"
              >
                <AppIcon name="close" size={16} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
