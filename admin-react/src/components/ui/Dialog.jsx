import React, { useEffect, useId, useRef } from 'react';
import { AppIcon } from './AppIcon';

const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
};

export function Dialog({ open, onClose, title, subtitle, size = 'md', children, footer }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      window.dispatchEvent(new Event('cwp:dialog-opened'));
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = '';
      onClose?.();
    };
    const handleCancel = (e) => {
      e.preventDefault();
      onClose?.();
    };
    el.addEventListener('close', handleClose);
    el.addEventListener('cancel', handleCancel);
    return () => {
      el.removeEventListener('close', handleClose);
      el.removeEventListener('cancel', handleCancel);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`m-auto w-[calc(100%-2rem)] ${SIZES[size] || SIZES.md} rounded-lg bg-white p-0 shadow-xl border border-slate-200 text-slate-900 overflow-hidden`}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      <div
        style={{ padding: 'var(--cwp-d-modal-head-py) var(--cwp-d-modal-head-px)' }}
        className="flex items-start justify-between gap-3 border-b border-slate-200"
      >
        <div>
          <h2 id={titleId} className="text-sm font-semibold text-slate-900 leading-tight">
            {title}
          </h2>
          {subtitle && <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close dialog"
          className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <AppIcon name="close" size={16} />
        </button>
      </div>
      <div
        style={{ padding: 'var(--cwp-d-modal-body-py) var(--cwp-d-modal-body-px)' }}
        className="max-h-[78vh] overflow-y-auto"
      >
        {children}
      </div>
      {footer && (
        <div
          style={{ padding: 'var(--cwp-d-modal-foot-py) var(--cwp-d-modal-foot-px)' }}
          className="border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-1.5"
        >
          {footer}
        </div>
      )}
    </dialog>
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer, widthClass = 'max-w-2xl' }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      window.dispatchEvent(new Event('cwp:dialog-opened'));
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = '';
      onClose?.();
    };
    const handleCancel = (e) => {
      e.preventDefault();
      onClose?.();
    };
    el.addEventListener('close', handleClose);
    el.addEventListener('cancel', handleCancel);
    return () => {
      el.removeEventListener('close', handleClose);
      el.removeEventListener('cancel', handleCancel);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`ml-auto mr-0 my-0 h-dvh max-h-dvh w-full ${widthClass} bg-white p-0 shadow-2xl border-l border-slate-200 text-slate-900 flex flex-col`}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      <div
        style={{ padding: 'var(--cwp-d-drawer-head-py) var(--cwp-d-drawer-head-px)' }}
        className="flex items-start justify-between gap-3 border-b border-slate-200 shrink-0 bg-[#0E141B] text-white"
      >
        <div>
          <h2 id={titleId} className="text-sm font-semibold leading-tight">
            {title}
          </h2>
          {subtitle && <p className="text-[11px] text-slate-300 mt-0.5 leading-tight">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close drawer"
          className="p-1 rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <AppIcon name="close" size={18} />
        </button>
      </div>
      <div
        style={{ padding: 'var(--cwp-d-drawer-body-py) var(--cwp-d-drawer-body-px)' }}
        className="flex-1 overflow-y-auto"
      >
        {children}
      </div>
      {footer && (
        <div
          style={{ padding: 'var(--cwp-d-modal-foot-py) var(--cwp-d-drawer-head-px)' }}
          className="border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-1.5 shrink-0"
        >
          {footer}
        </div>
      )}
    </dialog>
  );
}
