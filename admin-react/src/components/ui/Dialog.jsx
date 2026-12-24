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
      <div className="flex items-start justify-between gap-4 px-5 py-3.5 border-b border-slate-200">
        <div>
          <h2 id={titleId} className="text-[15px] font-semibold text-slate-900 leading-tight">
            {title}
          </h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close dialog"
          className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <AppIcon name="close" size={18} />
        </button>
      </div>
      <div className="px-5 py-4 max-h-[75vh] overflow-y-auto">{children}</div>
      {footer && (
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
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
      <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 shrink-0 bg-[#0E141B] text-white">
        <div>
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          {subtitle && <p className="text-xs text-slate-300 mt-0.5">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close drawer"
          className="p-1.5 rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <AppIcon name="close" size={20} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      {footer && (
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
          {footer}
        </div>
      )}
    </dialog>
  );
}
