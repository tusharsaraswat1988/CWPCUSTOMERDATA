import React, { useEffect, useId, useRef } from 'react';
import { AppIcon } from './AppIcon';
import { Button } from './Button';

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
      className={`cwp-dialog-sheet m-auto w-[calc(100%-2rem)] ${SIZES[size] || SIZES.md} rounded-lg bg-white p-0 shadow-xl border border-slate-200 text-slate-900 overflow-hidden`}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      <div
        style={{ padding: 'var(--cwp-d-modal-head-py) var(--cwp-d-modal-head-px)' }}
        className="flex items-start justify-between gap-3 border-b border-slate-200 shrink-0"
      >
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-semibold text-slate-900 leading-tight">
            {title}
          </h2>
          {subtitle && <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close dialog"
          className="cwp-icon-action w-11 h-11 sm:w-7 sm:h-7 -mr-1.5 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
        >
          <AppIcon name="close" size={18} />
        </button>
      </div>
      <div
        style={{ padding: 'var(--cwp-d-modal-body-py) var(--cwp-d-modal-body-px)' }}
        className="max-h-[65dvh] sm:max-h-[76vh] overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
      {footer && (
        <div
          style={{ padding: 'var(--cwp-d-modal-foot-py) var(--cwp-d-modal-foot-px)' }}
          className="cwp-safe-bottom border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-1.5 shrink-0"
        >
          {footer}
        </div>
      )}
    </dialog>
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer, widthClass = 'max-w-2xl', fullContent = false, suspended = false }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !suspended && !el.open) {
      el.showModal();
      window.dispatchEvent(new Event('cwp:dialog-opened'));
    } else if ((!open || suspended) && el.open) {
      el.close();
    }
  }, [open, suspended]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = '';
      if (!suspended) onClose?.();
    };
    const handleCancel = (e) => {
      e.preventDefault();
      if (!suspended) onClose?.();
    };
    el.addEventListener('close', handleClose);
    el.addEventListener('cancel', handleCancel);
    return () => {
      el.removeEventListener('close', handleClose);
      el.removeEventListener('cancel', handleCancel);
    };
  }, [open, suspended, onClose]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-hidden={suspended ? 'true' : undefined}
      style={suspended ? { display: 'none' } : undefined}
      className={`cwp-drawer-sheet ml-auto mr-0 my-0 h-dvh max-h-dvh w-full ${widthClass} bg-white p-0 shadow-2xl border-l border-slate-200 text-slate-900 flex flex-col`}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      <div
        style={{ padding: 'var(--cwp-d-drawer-head-py) var(--cwp-d-drawer-head-px)' }}
        className="cwp-safe-top flex items-start justify-between gap-3 border-b border-slate-200 shrink-0 bg-[#0E141B] text-white"
      >
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-semibold leading-tight">
            {title}
          </h2>
          {subtitle && <p className="text-[11px] text-slate-300 mt-0.5 leading-tight">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          aria-label="Close drawer"
          className="w-11 h-11 sm:w-8 sm:h-8 -mr-1.5 inline-flex items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer shrink-0"
        >
          <AppIcon name="close" size={19} />
        </button>
      </div>
      <div
        style={fullContent ? undefined : { padding: 'var(--cwp-d-drawer-body-py) var(--cwp-d-drawer-body-px)' }}
        className={fullContent ? 'flex-1 min-h-0 overflow-hidden' : 'flex-1 min-h-0 overflow-y-auto overscroll-contain'}
      >
        {children}
      </div>
      {footer && (
        <div
          style={{ padding: 'var(--cwp-d-modal-foot-py) var(--cwp-d-drawer-head-px)' }}
          className="cwp-safe-bottom border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-1.5 shrink-0"
        >
          {footer}
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title = 'Confirm action',
  description = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  onConfirm,
  onClose,
}) {
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!loading) onClose?.();
      }}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="sm" disabled={loading} onClick={() => onClose?.()}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            size="sm"
            loading={loading}
            onClick={() => onConfirm?.()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-xs text-slate-700 leading-relaxed">{description}</p>
    </Dialog>
  );
}
