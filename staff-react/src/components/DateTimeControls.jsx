import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  MONTH_NAMES,
  MONTH_NAMES_HI,
  WEEKDAY_SHORT,
  WEEKDAY_SHORT_HI,
  formatIstDateDisplay,
  formatStaffDateDisplay,
  formatStaffTimeDisplay,
  formatIstDateKey,
  formatIstDateTime,
  formatIstDateTimeCompact,
  formatIstDateWithRelative,
  formatIstTime,
  getCurrentIstDate,
  getMonthCalendarDays,
} from '../lib/dateTime';
import { useI18n } from '../lib/i18n';

/* ---------------- Display Components ---------------- */

/**
 * @param {{ value: any, compact?: boolean, showRelative?: boolean, fallback?: string, className?: string }} props
 */
export function FormattedDate({ value, compact = false, showRelative = false, fallback = '—', className = '' }) {
  const text = showRelative
    ? formatIstDateWithRelative(value, undefined, { compact, fallback })
    : formatIstDateDisplay(value, { compact, fallback });
  return <span className={className}>{text}</span>;
}

/**
 * @param {{ value: any, includeSeconds?: boolean, compact?: boolean, showTz?: boolean, fallback?: string, className?: string }} props
 */
export function FormattedTime({
  value,
  includeSeconds = true,
  compact = false,
  showTz = false,
  fallback = '—',
  className = '',
}) {
  return <span className={className}>{formatIstTime(value, { includeSeconds, compact, showTz, fallback })}</span>;
}

/**
 * @param {{ value: any, includeSeconds?: boolean, compact?: boolean, showTz?: boolean, fallback?: string, className?: string }} props
 */
export function FormattedDateTime({
  value,
  includeSeconds = true,
  compact = false,
  showTz = false,
  fallback = '—',
  className = '',
}) {
  const text = compact
    ? formatIstDateTimeCompact(value, { fallback })
    : formatIstDateTime(value, { includeSeconds, showTz, fallback });
  return <span className={className}>{text}</span>;
}

/* ---------------- Mobile-First DatePicker ---------------- */

/**
 * @param {{
 *   label?: string,
 *   value?: string,
 *   onChange?: (ymd: string) => void,
 *   placeholder?: string,
 *   required?: boolean,
 *   disabled?: boolean,
 *   minDate?: string,
 *   maxDate?: string,
 *   clearable?: boolean,
 *   compact?: boolean,
 *   className?: string,
 * }} props
 */
export function DatePicker({
  label,
  value = '',
  onChange,
  placeholder = '',
  required = false,
  disabled = false,
  minDate,
  maxDate,
  clearable = false,
  compact = false,
  className = '',
}) {
  const { lang, t } = useI18n();
  const id = useId();
  const dialogRef = useRef(/** @type {HTMLDialogElement | null} */ (null));
  const [open, setOpen] = useState(false);

  const todayYmd = getCurrentIstDate();
  const selectedYmd = formatIstDateKey(value);
  const minYmd = formatIstDateKey(minDate);
  const maxYmd = formatIstDateKey(maxDate);

  const anchor = selectedYmd || todayYmd;
  const [viewYear, setViewYear] = useState(() => Number(anchor.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(anchor.slice(5, 7)));

  useEffect(() => {
    if (open) {
      const nextAnchor = selectedYmd || getCurrentIstDate();
      setViewYear(Number(nextAnchor.slice(0, 4)));
      setViewMonth(Number(nextAnchor.slice(5, 7)));
    }
  }, [open, selectedYmd]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const days = useMemo(() => getMonthCalendarDays(viewYear, viewMonth), [viewYear, viewMonth]);
  const displayValue = selectedYmd ? formatStaffDateDisplay(selectedYmd, lang, { compact }) : '';
  const monthNames = lang === 'hi' ? MONTH_NAMES_HI : MONTH_NAMES;
  const weekdayShort = lang === 'hi' ? WEEKDAY_SHORT_HI : WEEKDAY_SHORT;
  const resolvedPlaceholder = placeholder || t('date.selectPlaceholder');

  const prevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };
  const nextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={id} className="text-xs font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
        </label>
      )}
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen(true)}
        className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 flex items-center justify-between gap-2 text-left focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 disabled:bg-slate-100 disabled:text-slate-500 cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
            calendar_today
          </span>
          <span className={`truncate ${displayValue ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
            {displayValue || resolvedPlaceholder}
          </span>
        </span>
        <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0" aria-hidden="true">
          expand_more
        </span>
      </button>

      <dialog
        ref={dialogRef}
        aria-label={label || 'Choose date'}
        onCancel={(e) => {
          e.preventDefault();
          setOpen(false);
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) setOpen(false);
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-white p-4 shadow-2xl border border-slate-200 text-slate-900"
      >
        {open && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <button
                type="button"
                onClick={prevMonth}
                aria-label="Previous month"
                className="min-h-11 min-w-11 rounded-xl text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined">chevron_left</span>
              </button>
              <div className="text-sm font-bold text-slate-900">
                {monthNames[viewMonth - 1]} {viewYear}
              </div>
              <button
                type="button"
                onClick={nextMonth}
                aria-label="Next month"
                className="min-h-11 min-w-11 rounded-xl text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined">chevron_right</span>
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 mb-1">
              {weekdayShort.map((wd) => (
                <div key={wd} className="text-center text-[11px] font-semibold text-slate-400 py-1">
                  {wd}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {days.map((cell) => {
                const isDisabled = Boolean((minYmd && cell.ymd < minYmd) || (maxYmd && cell.ymd > maxYmd));
                const isSelected = selectedYmd === cell.ymd;
                const isToday = cell.ymd === todayYmd;
                let cls = 'h-10 w-full rounded-xl text-xs font-semibold flex items-center justify-center ';
                if (isDisabled) {
                  cls += 'text-slate-300 cursor-not-allowed ';
                } else if (isSelected) {
                  cls += 'bg-[#0E141B] text-[#05EAF5] cursor-pointer ';
                } else if (!cell.inMonth) {
                  cls += 'text-slate-400 hover:bg-slate-100 cursor-pointer ';
                } else {
                  cls += 'text-slate-800 hover:bg-slate-100 cursor-pointer ';
                }
                if (isToday && !isSelected) {
                  cls += 'ring-1 ring-blue-500 text-blue-700 ';
                }
                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      if (!isDisabled) {
                        onChange?.(cell.ymd);
                        setOpen(false);
                      }
                    }}
                    aria-label={formatIstDateDisplay(cell.ymd)}
                    className={cls}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => {
                  const okMin = !minYmd || todayYmd >= minYmd;
                  const okMax = !maxYmd || todayYmd <= maxYmd;
                  if (okMin && okMax) {
                    onChange?.(todayYmd);
                    setOpen(false);
                  }
                }}
                className="min-h-10 px-3 rounded-xl font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
              >
                {t('date.today')}
              </button>
              <div className="flex items-center gap-1">
                {clearable && !required && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange?.('');
                      setOpen(false);
                    }}
                    className="min-h-10 px-3 rounded-xl font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    {t('date.clear')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="min-h-10 px-3 rounded-xl font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {t('date.close')}
                </button>
              </div>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
