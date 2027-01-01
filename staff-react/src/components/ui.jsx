import React, { Component, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { LiveCameraCaptureDialog } from './LiveCameraCaptureDialog';
import { isCameraOverlayOpen } from '../lib/modalGuard';
import { useI18n } from '../lib/i18n';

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
      error: (m) => show(m, 'error', 0),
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
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">{({success:'check_circle',error:'error',warning:'warning',info:'info'})[t.type] || 'info'}</span><span className="flex-1 leading-relaxed break-words">{t.message}</span>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="min-w-11 min-h-11 inline-flex items-center justify-center -mr-2 opacity-80 hover:opacity-100 cursor-pointer">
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

/**
 * @typedef {Object} PreparedPhoto
 * @property {true} [ok]
 * @property {string} base64
 * @property {string} mimeType
 * @property {string} previewUrl
 * @property {number} originalBytes
 * @property {number} compressedBytes
 * @property {number | null} [imageWidth]
 * @property {number | null} [imageHeight]
 * @property {string | null} [perceptualHash]
 * @property {string | null} [clientCapturedAt]
 * @property {{ ok?: boolean, latitude?: number | null, longitude?: number | null, accuracyMeters?: number | null, capturedAt?: string | null, permissionStatus?: string } | null} [gps]
 * @property {string | null} [captureSessionId]
 * @property {string | null} [captureSessionToken]
 * @property {string | null} [evidenceSource]
 */

/* ---------------- Error Boundary ---------------- */
export class ErrorBoundary extends Component {
  /** @param {{ children?: any, key?: any, language?: string }} props */
  constructor(props) {
    super(props);
    /** @type {{ hasError: boolean, error: any }} */
    this.state = { hasError: false, error: null };
  }
  /** @param {any} error */
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      const hi = this.props.language === 'hi';
      return (
        <div className="p-5 m-4 rounded-2xl bg-white border border-rose-200 shadow-xs space-y-3">
          <div className="text-rose-700 font-semibold text-sm flex items-center gap-2">
            <span className="material-symbols-outlined">error</span>
            {hi ? "कुछ समस्या आ गई है" : "Something went wrong"}
          </div>
          <p className="text-sm text-slate-600">{hi ? "फिर कोशिश करें। समस्या रहे तो सुपरवाइज़र से बात करें।" : "Try again. If the problem continues, contact your supervisor."}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => this.setState({ hasError: false, error: null })}>
              {hi ? "फिर कोशिश करें" : "Try again"}
            </Button>
            <a
              href="/staff/today"
              className="min-h-12 px-3.5 text-sm rounded-xl inline-flex items-center justify-center font-semibold border bg-white text-slate-800 hover:bg-slate-50 border-slate-300 shadow-xs"
            >
              {hi ? "आज के काम पर जाएँ" : "Back to Today"}
            </a>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ---------------- Mobile-First Button (min 44px touch target) ---------------- */
/**
 * @param {{ children?: any, variant?: string, size?: string, loading?: boolean, disabled?: boolean, icon?: string, type?: 'button' | 'submit' | 'reset', className?: string, [key: string]: any }} props
 */
export function Button({ children = null, variant = 'primary', size = 'md', loading = false, disabled = false, icon = undefined, type = 'button', className = '', ...rest }) {
  const variants = {
    primary: 'bg-[#0E141B] text-[#05EAF5] hover:bg-slate-900 border-transparent shadow-xs',
    action: 'bg-[#1D65B7] text-white hover:bg-blue-800 border-transparent shadow-xs',
    tonal: 'bg-sky-50 text-sky-900 hover:bg-sky-100 border-sky-200 shadow-xs',
    success: 'bg-[#087C65] text-white hover:bg-emerald-800 border-transparent shadow-xs',
    secondary: 'bg-white text-slate-800 hover:bg-slate-50 border-slate-300 shadow-xs',
    danger: 'bg-rose-600 text-white hover:bg-rose-700 border-transparent shadow-xs',
    ghost: 'bg-transparent text-slate-700 hover:bg-slate-100 border-transparent',
  };
  const sizes = {
    sm: 'min-h-12 px-3.5 text-sm rounded-xl gap-1.5',
    md: 'min-h-12 px-4 text-base rounded-xl gap-2',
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
/**
/**
 * @param {{ label: string, tone?: string, icon?: string, pulse?: boolean, className?: string, key?: any }} props
 */
export function StatusBadge({ label, tone = 'neutral', icon = '', pulse = false, className = '' }) {
  const tones = {
    success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    active: 'bg-emerald-50 text-emerald-900 border-emerald-300',
    warning: 'bg-amber-50 text-amber-800 border-amber-200',
    danger: 'bg-rose-50 text-rose-800 border-rose-200',
    info: 'bg-sky-50 text-sky-800 border-sky-200',
    teal: 'bg-teal-50 text-teal-800 border-teal-200',
    cyan: 'bg-[#0E141B] text-[#05EAF5] border-slate-700',
    neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${tones[tone] || tones.neutral} ${className}`}>
      {pulse && (
        <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 motion-safe:animate-pulse shrink-0" aria-hidden="true" />
      )}
      {icon && (
        <span className="material-symbols-outlined text-[14px] leading-none shrink-0" aria-hidden="true">{icon}</span>
      )}
      <span>{label}</span>
    </span>
  );
}

/* ---------------- Card ---------------- */
/**
 * @param {{ title?: any, subtitle?: any, actions?: any, children?: any, className?: string, key?: any }} props
 */
export function Card({ title = null, subtitle = null, actions = null, children = null, className = '' }) {
  return (
    <section className={`bg-white rounded-2xl border border-slate-200 shadow-sm p-4 ${className}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-2 mb-3">
          <div className="min-w-0">
            {title && <h2 className="text-base font-bold leading-snug text-slate-900">{title}</h2>}
            {subtitle && <p className="text-sm leading-relaxed text-slate-600 mt-0.5">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/* ---------------- Accessible Mobile Input / Select ---------------- */
/**
 * @param {{ label?: string, error?: string, required?: boolean, className?: string, id?: string, [key: string]: any }} props
 */
export function Input({ label = '', error = '', required = false, className = '', id: propId = undefined, ...rest }) {
  const autoId = useId();
  const id = propId || autoId;
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-sm font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      <input
        id={id}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        className={`w-full min-h-12 rounded-xl border bg-slate-50 px-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 ${error ? 'border-rose-500' : 'border-slate-300'}`}
        {...rest}
      />
      {error && <p role="alert" className="text-xs text-rose-600 font-medium">{error}</p>}
    </div>
  );
}

/**
 * @param {{ label?: string, error?: string, required?: boolean, options?: Array<{ value: string, label: string }>, className?: string, id?: string, [key: string]: any }} props
 */
export function Select({ label = '', error = '', required = false, options = [], className = '', id: propId = undefined, ...rest }) {
  const autoId = useId();
  const id = propId || autoId;
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-sm font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      <select
        id={id}
        required={required}
        className={`w-full min-h-12 rounded-xl border bg-slate-50 px-3 py-2 text-base text-slate-900 focus:outline-none focus:border-blue-600 ${error ? 'border-rose-500' : 'border-slate-300'}`}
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
/**
 * @param {{ open: boolean, onClose?: () => void, title?: string, subtitle?: string, error?: string, busy?: boolean, children?: any, footer?: any }} props
 */
export function Dialog({ open, onClose = undefined, title = '', subtitle = '', error = '', busy = false, children = null, footer = null }) {
  const ref = useRef(null);
  const titleId = useId();
  const { t } = useI18n();
  const pressedOutsideRef = useRef(false);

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
      // Never dismiss parent form while a top-level camera dialog is active.
      if (isCameraOverlayOpen()) return;
      if (!busy) onClose?.();
    };
    el.addEventListener('close', onCloseEvt);
    el.addEventListener('cancel', onCancelEvt);
    return () => {
      el.removeEventListener('close', onCloseEvt);
      el.removeEventListener('cancel', onCancelEvt);
    };
  }, [open, busy, onClose]);

  if (!open) return null;

  const isBackdropPointer = (e) => {
    const el = ref.current;
    if (!el) return false;
    // Strictly require the event target to be the <dialog> backdrop element itself.
    // Events originating from descendants or React portals (like LiveCameraCaptureDialog)
    // must NEVER be treated as outside clicks on the parent dialog.
    if (e.target !== el) return false;
    if (isCameraOverlayOpen()) return false;
    const r = el.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-1.5rem)] max-w-md rounded-3xl bg-white p-0 shadow-2xl border border-slate-200 text-slate-900 overflow-hidden"
      onPointerDown={(e) => {
        pressedOutsideRef.current = isBackdropPointer(e);
      }}
      onPointerUp={(e) => {
        if (!busy && pressedOutsideRef.current && isBackdropPointer(e)) {
          onClose?.();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 bg-[#0E141B] text-white">
        <div>
          <h2 id={titleId} className="text-base font-bold">{title}</h2>
          {subtitle && <p className="text-xs text-slate-300 mt-0.5">{subtitle}</p>}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => !busy && onClose?.()}
          aria-label={t('ui.close')}
          className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer disabled:opacity-40 -mr-2 -my-1"
        >
          <span className="material-symbols-outlined">close</span>
        </button>
      </div>
      <div className="px-5 py-4 max-h-[60dvh] overflow-y-auto space-y-3">
        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
          >
            <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0" aria-hidden="true">error</span>
            <span className="flex-1">{error}</span>
          </div>
        )}
        {children}
      </div>
      {footer && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
          {footer}
        </div>
      )}
    </dialog>
  );
}

/* ---------------- Live-Camera-Only Service Evidence Capture Field ---------------- */
/**
 * Strictly live-camera-only photo capture field backed by LiveCameraCaptureDialog.
 * No <input type="file">, no gallery picker, no drag-and-drop, no clipboard paste.
 *
 * @param {{
 *   label?: string,
 *   required?: boolean,
 *   captureMode?: string,
 *   photo?: any | null,
 *   onChange?: (photo: any | null) => void,
 *   onProcessingChange?: (processing: boolean) => void,
 *   externalError?: string,
 *   emptyHint?: string,
 *   buttonLabel?: string,
 *   evidenceContext?: { targetType: string, targetId: string, evidenceType: string, title?: string, subtitle?: string } | null
 * }} props
 */
export function PhotoCaptureField({
  label = 'Proof Photo',
  required = false,
  captureMode = 'environment',
  photo = null,
  onChange = undefined,
  onProcessingChange = undefined,
  externalError = '',
  emptyHint = '',
  buttonLabel = '',
  evidenceContext = null,
}) {
  const { t, lang } = useI18n();
  const isHi = lang === 'hi';
  const fieldId = useId();
  const [cameraOpen, setCameraOpen] = useState(false);

  const activeError = externalError;
  const resolvedEmptyHint = emptyHint || (isHi ? 'लाइव कैमरा से फोटो खींचें (गैलरी बंद है)' : 'Capture a live photo (gallery disabled)');
  const defaultFacingMode = captureMode === 'user' ? 'user' : 'environment';

  const openCamera = () => {
    setCameraOpen(true);
    onProcessingChange?.(true);
  };

  const closeCamera = () => {
    setCameraOpen(false);
    onProcessingChange?.(false);
  };

  const handleConfirm = (capturedPhoto) => {
    setCameraOpen(false);
    onProcessingChange?.(false);
    onChange?.(capturedPhoto);
  };

  return (
    <div
      className="space-y-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
      onPaste={(e) => e.preventDefault()}
    >
      <div className="flex items-center justify-between gap-2">
        <label id={fieldId} className="text-sm font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full">
            <span className="material-symbols-outlined text-[12px]" aria-hidden="true">videocam</span>
            {isHi ? 'लाइव मात्र' : 'Live Only'}
          </span>
          {photo?.compressedBytes ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
              <span className="material-symbols-outlined text-[13px]" aria-hidden="true">check_circle</span>
              {t('photo.ready')}
            </span>
          ) : null}
        </div>
      </div>

      <div
        aria-labelledby={fieldId}
        className={`rounded-2xl border-2 border-dashed p-3.5 text-center transition-colors ${
          activeError
            ? 'border-rose-300 bg-rose-50/50'
            : photo?.previewUrl
            ? 'border-emerald-300 bg-emerald-50/30'
            : 'border-slate-300 bg-slate-50'
        }`}
      >
        {photo?.previewUrl ? (
          <div className="space-y-2.5">
            <div className="relative">
              <img
                src={photo.previewUrl}
                alt={`${label}`}
                className="w-full max-h-44 object-cover rounded-xl border border-slate-200 bg-white"
              />
              {photo.gps?.ok && (
                <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-black/70 text-emerald-200">
                  <span className="material-symbols-outlined text-[12px]" aria-hidden="true">my_location</span>
                  {photo.gps.accuracyMeters != null ? `±${Math.round(photo.gps.accuracyMeters)}m` : 'GPS'}
                </span>
              )}
              {photo.evidenceSource === 'offline_live_camera' && (
                <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-600/90 text-white">
                  {isHi ? 'ऑफलाइन' : 'Offline'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon="photo_camera"
                className="flex-1"
                onClick={openCamera}
              >
                {t('photo.retake')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                icon="delete"
                aria-label={t('photo.remove')}
                onClick={() => onChange?.(null)}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-1">
            <div className="flex flex-col items-center">
              <span className="material-symbols-outlined text-3xl text-slate-500" aria-hidden="true">photo_camera</span>
              <span className="text-sm font-semibold text-slate-700 mt-1">{resolvedEmptyHint}</span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="primary"
              icon="photo_camera"
              className="w-full min-h-12"
              onClick={openCamera}
            >
              {buttonLabel || (isHi ? 'लाइव फोटो खींचें' : lang === 'hinglish' ? 'Camera se photo lein' : 'Capture Live Photo')}
            </Button>
          </div>
        )}
      </div>

      {activeError && (
        <p role="alert" className="text-xs font-medium text-rose-700 flex items-center gap-1">
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">error</span>
          <span>{activeError}</span>
        </p>
      )}

      <LiveCameraCaptureDialog
        open={cameraOpen}
        onClose={closeCamera}
        onConfirm={handleConfirm}
        title={evidenceContext?.title || label}
        subtitle={evidenceContext?.subtitle || ''}
        evidenceLabel={label}
        defaultFacingMode={defaultFacingMode}
        evidenceContext={evidenceContext}
      />
    </div>
  );
}
