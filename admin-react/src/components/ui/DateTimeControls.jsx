import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  MONTH_NAMES,
  WEEKDAY_SHORT,
  compareIstDateKeys,
  formatIstDateDisplay,
  formatIstDateKey,
  formatIstDateTime,
  formatIstDateTimeCompact,
  formatIstDateWithRelative,
  formatIstTime,
  getCurrentIstDate,
  getMonthCalendarDays,
  isoToIstDateTimeParts,
  istDateTimeLocalToIso,
  parseTimeTo24Parts,
  shiftIstDate,
} from '../../lib/dateTime';

function pad2(n) {
  return String(n).padStart(2, '0');
}

/* ==========================================================================
   Display Components
   ========================================================================== */

export function FormattedDate({ value, compact = false, showRelative = false, fallback = '—', className = '' }) {
  const text = showRelative
    ? formatIstDateWithRelative(value, undefined, { compact, fallback })
    : formatIstDateDisplay(value, { compact, fallback });
  const title = value ? formatIstDateDisplay(value, { compact: false, fallback }) : undefined;
  return (
    <span className={className} title={title && title !== text ? title : undefined}>
      {text}
    </span>
  );
}

export function FormattedTime({
  value,
  includeSeconds = true,
  compact = false,
  showTz = false,
  fallback = '—',
  className = '',
}) {
  const text = formatIstTime(value, { includeSeconds, compact, showTz, fallback });
  return <span className={className}>{text}</span>;
}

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
  const title = compact && value ? formatIstDateTime(value, { includeSeconds: true, showTz: true, fallback }) : undefined;
  return (
    <span className={className} title={title}>
      {text}
    </span>
  );
}

/* ==========================================================================
   Shared Field Shell & Top-Layer Popover Positioning
   ========================================================================== */

function ControlShell({ id, label, required, error, hint, children, className = '' }) {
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

function useFloatingPopover(open, onClose, preferredWidth = 312) {
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: preferredWidth });

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popEl = popoverRef.current;
    const popW = Math.min(Math.max(preferredWidth, rect.width), vw - 16);
    const popH = popEl ? popEl.offsetHeight || 360 : 360;

    let left = rect.left;
    if (left + popW > vw - 8) {
      left = Math.max(8, vw - popW - 8);
    }
    if (left < 8) left = 8;

    const spaceBelow = vh - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    let top = rect.bottom + 6;
    if (spaceBelow < popH && spaceAbove > spaceBelow) {
      top = Math.max(8, rect.top - popH - 6);
    }
    setCoords({ top, left, width: popW });
  }, [preferredWidth]);

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    if (open) {
      updatePosition();
      try {
        if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) {
          el.showPopover();
        }
      } catch {
        // Fallback to fixed positioning
      }
      const raf = requestAnimationFrame(updatePosition);
      return () => cancelAnimationFrame(raf);
    } else {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
          el.hidePopover();
        }
      } catch {
        // ignore
      }
    }
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      const target = e.target;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      onClose?.();
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
        triggerRef.current?.focus();
      }
    };
    const handleScrollResize = () => updatePosition();
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc, true);
    window.addEventListener('resize', handleScrollResize);
    window.addEventListener('scroll', handleScrollResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc, true);
      window.removeEventListener('resize', handleScrollResize);
      window.removeEventListener('scroll', handleScrollResize, true);
    };
  }, [open, onClose, updatePosition]);

  return { triggerRef, popoverRef, coords };
}

const TRIGGER_BASE =
  'w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 flex items-center justify-between gap-2 text-left focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed transition-shadow cursor-pointer';

/* ==========================================================================
   Calendar Grid Helper
   ========================================================================== */

function CalendarMonthGrid({
  year,
  month,
  selectedYmd,
  rangeStart,
  rangeEnd,
  todayYmd,
  minYmd,
  maxYmd,
  isDateDisabled,
  onSelectDate,
}) {
  const days = useMemo(() => getMonthCalendarDays(year, month), [year, month]);

  return (
    <div className="select-none">
      <div className="grid grid-cols-7 gap-0.5 mb-1">
        {WEEKDAY_SHORT.map((wd) => (
          <div key={wd} className="text-center text-[11px] font-semibold text-slate-400 py-1">
            {wd}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5" role="grid">
        {days.map((cell) => {
          const disabledByMin = minYmd && cell.ymd < minYmd;
          const disabledByMax = maxYmd && cell.ymd > maxYmd;
          const disabledCustom = typeof isDateDisabled === 'function' ? isDateDisabled(cell.ymd) : false;
          const isDisabled = Boolean(disabledByMin || disabledByMax || disabledCustom);

          const isSelected = selectedYmd === cell.ymd;
          const isStart = rangeStart && cell.ymd === rangeStart;
          const isEnd = rangeEnd && cell.ymd === rangeEnd;
          const isInRange = rangeStart && rangeEnd && cell.ymd > rangeStart && cell.ymd < rangeEnd;
          const isToday = cell.ymd === todayYmd;

          let btnCls = 'h-8 w-full rounded-lg text-xs font-medium flex items-center justify-center transition-colors ';
          if (isDisabled) {
            btnCls += 'text-slate-300 cursor-not-allowed ';
          } else if (isSelected || isStart || isEnd) {
            btnCls += 'bg-[#0E141B] text-[#05EAF5] font-bold shadow-xs cursor-pointer ';
          } else if (isInRange) {
            btnCls += 'bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer ';
          } else if (!cell.inMonth) {
            btnCls += 'text-slate-400 hover:bg-slate-100 cursor-pointer ';
          } else {
            btnCls += 'text-slate-800 hover:bg-slate-100 cursor-pointer ';
          }

          if (isToday && !isSelected && !isStart && !isEnd) {
            btnCls += 'ring-1 ring-blue-500 font-semibold text-blue-700 ';
          }

          return (
            <button
              key={cell.ymd}
              type="button"
              disabled={isDisabled}
              onClick={() => !isDisabled && onSelectDate(cell.ymd)}
              aria-label={formatIstDateDisplay(cell.ymd)}
              aria-selected={isSelected || isStart || isEnd ? 'true' : undefined}
              className={btnCls}
            >
              {cell.day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ==========================================================================
   DatePicker
   ========================================================================== */

export function DatePicker({
  label,
  value = '',
  onChange,
  placeholder = 'Select date (IST)',
  required = false,
  disabled = false,
  error,
  hint,
  minDate,
  maxDate,
  disabledDates,
  clearable = true,
  compact = false,
  showRelative = false,
  className = '',
  id: propId,
  'aria-label': ariaLabel,
}) {
  const autoId = useId();
  const id = propId || autoId;
  const [open, setOpen] = useState(false);

  const todayYmd = getCurrentIstDate();
  const selectedYmd = formatIstDateKey(value);
  const minYmd = formatIstDateKey(minDate);
  const maxYmd = formatIstDateKey(maxDate);

  const initialAnchor = selectedYmd || todayYmd;
  const [viewYear, setViewYear] = useState(() => Number(initialAnchor.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(initialAnchor.slice(5, 7)));

  useEffect(() => {
    if (open) {
      const anchor = selectedYmd || getCurrentIstDate();
      setViewYear(Number(anchor.slice(0, 4)));
      setViewMonth(Number(anchor.slice(5, 7)));
    }
  }, [open, selectedYmd]);

  const close = useCallback(() => setOpen(false), []);
  const { triggerRef, popoverRef, coords } = useFloatingPopover(open, close, 304);

  const isDateDisabled = useCallback(
    (ymd) => {
      if (!disabledDates) return false;
      if (typeof disabledDates === 'function') return disabledDates(ymd);
      if (Array.isArray(disabledDates)) return disabledDates.includes(ymd);
      if (disabledDates instanceof Set) return disabledDates.has(ymd);
      return false;
    },
    [disabledDates]
  );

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

  const handleSelect = (ymd) => {
    onChange?.(ymd);
    setOpen(false);
  };

  const displayValue = selectedYmd
    ? showRelative
      ? formatIstDateWithRelative(selectedYmd, todayYmd, { compact })
      : formatIstDateDisplay(selectedYmd, { compact })
    : '';

  const yearOptions = useMemo(() => {
    const cur = Number(todayYmd.slice(0, 4));
    const list = [];
    for (let y = cur - 60; y <= cur + 10; y++) list.push(y);
    return list;
  }, [todayYmd]);

  return (
    <ControlShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <div className="relative">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-invalid={error ? 'true' : undefined}
          aria-label={ariaLabel || label || placeholder}
          onClick={() => !disabled && setOpen((o) => !o)}
          className={`${TRIGGER_BASE} ${error ? 'border-rose-500' : ''}`}
        >
          <span className="flex items-center gap-2 min-w-0 truncate">
            <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
              calendar_today
            </span>
            <span className={`truncate ${displayValue ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
              {displayValue || placeholder}
            </span>
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {clearable && selectedYmd && !disabled && !required && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear date"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange?.('');
                }}
                className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </span>
            )}
            <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
              expand_more
            </span>
          </span>
        </button>

        <div
          ref={popoverRef}
          popover="manual"
          role="dialog"
          aria-label="Choose date"
          style={{
            position: 'fixed',
            top: `${coords.top}px`,
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            margin: 0,
            zIndex: 9999,
          }}
          className={`${open ? 'block' : 'hidden'} rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl text-slate-900`}
        >
          <div className="flex items-center justify-between gap-1 mb-2.5">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Previous month"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_left</span>
            </button>
            <div className="flex items-center gap-1">
              <select
                aria-label="Select month"
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:border-blue-600"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:border-blue-600"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Next month"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_right</span>
            </button>
          </div>

          <CalendarMonthGrid
            year={viewYear}
            month={viewMonth}
            selectedYmd={selectedYmd}
            todayYmd={todayYmd}
            minYmd={minYmd}
            maxYmd={maxYmd}
            isDateDisabled={isDateDisabled}
            onSelectDate={handleSelect}
          />

          <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-100 text-xs">
            <button
              type="button"
              onClick={() => {
                const okMin = !minYmd || todayYmd >= minYmd;
                const okMax = !maxYmd || todayYmd <= maxYmd;
                if (okMin && okMax && !isDateDisabled(todayYmd)) {
                  handleSelect(todayYmd);
                }
              }}
              className="px-2.5 py-1 rounded-lg font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
            >
              Today
            </button>
            <div className="flex items-center gap-1">
              {clearable && !required && (
                <button
                  type="button"
                  onClick={() => {
                    onChange?.('');
                    setOpen(false);
                  }}
                  className="px-2.5 py-1 rounded-lg font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-2.5 py-1 rounded-lg font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      </div>
    </ControlShell>
  );
}

/* ==========================================================================
   TimePicker
   ========================================================================== */

const TIME_PRESETS = ['06:00', '08:00', '09:30', '11:00', '12:30', '14:00', '16:00', '18:00', '20:00'];

export function TimePicker({
  label,
  value = '',
  onChange,
  placeholder = 'Select time (IST)',
  required = false,
  disabled = false,
  error,
  hint,
  includeSeconds = false,
  clearable = true,
  className = '',
  id: propId,
  'aria-label': ariaLabel,
}) {
  const autoId = useId();
  const id = propId || autoId;
  const [open, setOpen] = useState(false);

  const parsed = useMemo(() => parseTimeTo24Parts(value), [value]);
  const [hour12, setHour12] = useState(() => (parsed ? (parsed.hour % 12 === 0 ? 12 : parsed.hour % 12) : 9));
  const [minute, setMinute] = useState(() => (parsed ? parsed.minute : 0));
  const [second, setSecond] = useState(() => (parsed ? parsed.second : 0));
  const [period, setPeriod] = useState(() => (parsed && parsed.hour >= 12 ? 'PM' : 'AM'));

  useEffect(() => {
    if (open && parsed) {
      setHour12(parsed.hour % 12 === 0 ? 12 : parsed.hour % 12);
      setMinute(parsed.minute);
      setSecond(parsed.second);
      setPeriod(parsed.hour >= 12 ? 'PM' : 'AM');
    }
  }, [open, parsed]);

  const close = useCallback(() => setOpen(false), []);
  const { triggerRef, popoverRef, coords } = useFloatingPopover(open, close, 290);

  const emitTime = (h12, min, sec, per) => {
    let h24 = h12 % 12;
    if (per === 'PM') h24 += 12;
    const formatted = includeSeconds
      ? `${pad2(h24)}:${pad2(min)}:${pad2(sec)}`
      : `${pad2(h24)}:${pad2(min)}`;
    onChange?.(formatted);
  };

  const displayValue = parsed ? formatIstTime(value, { includeSeconds }) : '';

  return (
    <ControlShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <div className="relative">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-invalid={error ? 'true' : undefined}
          aria-label={ariaLabel || label || placeholder}
          onClick={() => !disabled && setOpen((o) => !o)}
          className={`${TRIGGER_BASE} ${error ? 'border-rose-500' : ''}`}
        >
          <span className="flex items-center gap-2 min-w-0 truncate">
            <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
              schedule
            </span>
            <span className={`truncate ${displayValue ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
              {displayValue || placeholder}
            </span>
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {clearable && parsed && !disabled && !required && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear time"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange?.('');
                }}
                className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </span>
            )}
            <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
              expand_more
            </span>
          </span>
        </button>

        <div
          ref={popoverRef}
          popover="manual"
          role="dialog"
          aria-label="Choose time"
          style={{
            position: 'fixed',
            top: `${coords.top}px`,
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            margin: 0,
            zIndex: 9999,
          }}
          className={`${open ? 'block' : 'hidden'} rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl text-slate-900`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
            Time (IST · Asia/Kolkata)
          </div>

          <div className={`grid ${includeSeconds ? 'grid-cols-4' : 'grid-cols-3'} gap-2 mb-3`}>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Hour</label>
              <select
                aria-label="Hour"
                value={hour12}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setHour12(next);
                  emitTime(next, minute, second, period);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium focus:outline-none focus:border-blue-600"
              >
                {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                  <option key={h} value={h}>
                    {pad2(h)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Minute</label>
              <select
                aria-label="Minute"
                value={minute}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setMinute(next);
                  emitTime(hour12, next, second, period);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium focus:outline-none focus:border-blue-600"
              >
                {Array.from({ length: 60 }, (_, i) => (
                  <option key={i} value={i}>
                    {pad2(i)}
                  </option>
                ))}
              </select>
            </div>
            {includeSeconds && (
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Sec</label>
                <select
                  aria-label="Second"
                  value={second}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setSecond(next);
                    emitTime(hour12, minute, next, period);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium focus:outline-none focus:border-blue-600"
                >
                  {Array.from({ length: 60 }, (_, i) => (
                    <option key={i} value={i}>
                      {pad2(i)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">AM / PM</label>
              <div className="grid grid-cols-2 rounded-lg border border-slate-300 overflow-hidden">
                {['AM', 'PM'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setPeriod(p);
                      emitTime(hour12, minute, second, p);
                    }}
                    className={`py-1.5 text-xs font-bold cursor-pointer ${
                      period === p ? 'bg-[#0E141B] text-[#05EAF5]' : 'bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1 mb-3">
            {TIME_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  onChange?.(includeSeconds ? `${preset}:00` : preset);
                  setOpen(false);
                }}
                className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 cursor-pointer"
              >
                {formatIstTime(preset, { includeSeconds: false })}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
            {clearable && !required && (
              <button
                type="button"
                onClick={() => {
                  onChange?.('');
                  setOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                emitTime(hour12, minute, second, period);
                setOpen(false);
              }}
              className="px-3 py-1 rounded-lg font-semibold bg-[#0E141B] text-[#05EAF5] cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </ControlShell>
  );
}

/* ==========================================================================
   DateTimePicker (IST Date + IST Time -> ISO-8601 UTC string)
   ========================================================================== */

export function DateTimePicker({
  label,
  value = '',
  onChange,
  required = false,
  disabled = false,
  error,
  hint,
  minDate,
  maxDate,
  clearable = true,
  className = '',
  id: propId,
}) {
  const autoId = useId();
  const id = propId || autoId;
  const parts = useMemo(() => isoToIstDateTimeParts(value), [value]);

  const handleDateChange = (nextDate) => {
    if (!nextDate) {
      onChange?.('');
      return;
    }
    const time = parts.time || '00:00';
    onChange?.(istDateTimeLocalToIso(nextDate, time));
  };

  const handleTimeChange = (nextTime) => {
    const date = parts.date || getCurrentIstDate();
    if (!nextTime) {
      onChange?.(istDateTimeLocalToIso(date, '00:00'));
      return;
    }
    onChange?.(istDateTimeLocalToIso(date, nextTime));
  };

  return (
    <ControlShell id={id} label={label} required={required} error={error} hint={hint} className={className}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <DatePicker
          id={id}
          value={parts.date}
          onChange={handleDateChange}
          minDate={minDate}
          maxDate={maxDate}
          disabled={disabled}
          required={required}
          clearable={clearable}
          compact
          placeholder="Date (IST)"
          aria-label={`${label || 'DateTime'} date`}
        />
        <TimePicker
          value={parts.time}
          onChange={handleTimeChange}
          disabled={disabled}
          required={required}
          clearable={clearable}
          placeholder="Time (IST)"
          aria-label={`${label || 'DateTime'} time`}
        />
      </div>
      {value && (
        <div className="text-[11px] text-slate-500">
          IST Preview: <span className="font-medium text-slate-700">{formatIstDateTime(value, { showTz: true })}</span>
        </div>
      )}
    </ControlShell>
  );
}

/* ==========================================================================
   DateRangePicker (Dual Calendar + Quick Presets)
   ========================================================================== */

export function DateRangePicker({
  label,
  startDate = '',
  endDate = '',
  onChange,
  minDate,
  maxDate,
  disabled = false,
  error,
  hint,
  clearable = true,
  className = '',
  id: propId,
}) {
  const autoId = useId();
  const id = propId || autoId;
  const [open, setOpen] = useState(false);

  const todayYmd = getCurrentIstDate();
  const startKey = formatIstDateKey(startDate);
  const endKey = formatIstDateKey(endDate);
  const minYmd = formatIstDateKey(minDate);
  const maxYmd = formatIstDateKey(maxDate);

  const [draftStart, setDraftStart] = useState(startKey);
  const [draftEnd, setDraftEnd] = useState(endKey);
  const [baseYear, setBaseYear] = useState(() => Number((startKey || todayYmd).slice(0, 4)));
  const [baseMonth, setBaseMonth] = useState(() => Number((startKey || todayYmd).slice(5, 7)));

  useEffect(() => {
    if (open) {
      setDraftStart(startKey);
      setDraftEnd(endKey);
      const anchor = startKey || todayYmd;
      setBaseYear(Number(anchor.slice(0, 4)));
      setBaseMonth(Number(anchor.slice(5, 7)));
    }
  }, [open, startKey, endKey, todayYmd]);

  const close = useCallback(() => setOpen(false), []);
  const { triggerRef, popoverRef, coords } = useFloatingPopover(open, close, 620);

  const secondMonth = baseMonth === 12 ? 1 : baseMonth + 1;
  const secondYear = baseMonth === 12 ? baseYear + 1 : baseYear;

  const prevMonth = () => {
    if (baseMonth === 1) {
      setBaseYear((y) => y - 1);
      setBaseMonth(12);
    } else {
      setBaseMonth((m) => m - 1);
    }
  };
  const nextMonth = () => {
    if (baseMonth === 12) {
      setBaseYear((y) => y + 1);
      setBaseMonth(1);
    } else {
      setBaseMonth((m) => m + 1);
    }
  };

  const handleDayClick = (ymd) => {
    if (!draftStart || (draftStart && draftEnd)) {
      setDraftStart(ymd);
      setDraftEnd('');
      return;
    }
    if (compareIstDateKeys(ymd, draftStart) < 0) {
      setDraftEnd(draftStart);
      setDraftStart(ymd);
    } else {
      setDraftEnd(ymd);
    }
  };

  const applyPreset = (s, e) => {
    setDraftStart(s);
    setDraftEnd(e);
    onChange?.({ startDate: s, endDate: e });
    setOpen(false);
  };

  const presets = useMemo(() => {
    const yesterday = shiftIstDate(todayYmd, -1);
    const curMonthStart = `${todayYmd.slice(0, 7)}-01`;
    const prevMonthEnd = shiftIstDate(curMonthStart, -1);
    const prevMonthStart = `${prevMonthEnd.slice(0, 7)}-01`;
    return [
      { label: 'Today', s: todayYmd, e: todayYmd },
      { label: 'Yesterday', s: yesterday, e: yesterday },
      { label: 'Last 7 days', s: shiftIstDate(todayYmd, -6), e: todayYmd },
      { label: 'Last 30 days', s: shiftIstDate(todayYmd, -29), e: todayYmd },
      { label: 'This month', s: curMonthStart, e: todayYmd },
      { label: 'Previous month', s: prevMonthStart, e: prevMonthEnd },
    ];
  }, [todayYmd]);

  const displayText =
    startKey && endKey
      ? startKey === endKey
        ? formatIstDateDisplay(startKey)
        : `${formatIstDateDisplay(startKey, { compact: true })} → ${formatIstDateDisplay(endKey, { compact: true })}`
      : startKey
      ? `${formatIstDateDisplay(startKey, { compact: true })} → …`
      : 'Select date range (IST)';

  return (
    <ControlShell id={id} label={label} error={error} hint={hint} className={className}>
      <div className="relative">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => !disabled && setOpen((o) => !o)}
          className={`${TRIGGER_BASE} ${error ? 'border-rose-500' : ''}`}
        >
          <span className="flex items-center gap-2 min-w-0 truncate">
            <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
              date_range
            </span>
            <span className={`truncate ${startKey ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
              {displayText}
            </span>
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {clearable && (startKey || endKey) && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear date range"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange?.({ startDate: '', endDate: '' });
                }}
                className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </span>
            )}
            <span className="material-symbols-outlined text-[18px] text-slate-400" aria-hidden="true">
              expand_more
            </span>
          </span>
        </button>

        <div
          ref={popoverRef}
          popover="manual"
          role="dialog"
          aria-label="Choose date range"
          style={{
            position: 'fixed',
            top: `${coords.top}px`,
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            margin: 0,
            zIndex: 9999,
          }}
          className={`${open ? 'block' : 'hidden'} rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl text-slate-900 max-h-[85vh] overflow-y-auto`}
        >
          <div className="flex flex-wrap gap-1.5 mb-3 pb-3 border-b border-slate-100">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p.s, p.e)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Previous month"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_left</span>
            </button>
            <div className="text-xs font-semibold text-slate-700">
              {MONTH_NAMES[baseMonth - 1]} {baseYear} — {MONTH_NAMES[secondMonth - 1]} {secondYear}
            </div>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Next month"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_right</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="text-xs font-semibold text-slate-600 text-center mb-1">
                {MONTH_NAMES[baseMonth - 1]} {baseYear}
              </div>
              <CalendarMonthGrid
                year={baseYear}
                month={baseMonth}
                rangeStart={draftStart}
                rangeEnd={draftEnd || draftStart}
                todayYmd={todayYmd}
                minYmd={minYmd}
                maxYmd={maxYmd}
                onSelectDate={handleDayClick}
              />
            </div>
            <div className="hidden md:block">
              <div className="text-xs font-semibold text-slate-600 text-center mb-1">
                {MONTH_NAMES[secondMonth - 1]} {secondYear}
              </div>
              <CalendarMonthGrid
                year={secondYear}
                month={secondMonth}
                rangeStart={draftStart}
                rangeEnd={draftEnd || draftStart}
                todayYmd={todayYmd}
                minYmd={minYmd}
                maxYmd={maxYmd}
                onSelectDate={handleDayClick}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-100 text-xs">
            <span className="text-slate-500">
              {draftStart
                ? `${formatIstDateDisplay(draftStart, { compact: true })} → ${
                    draftEnd ? formatIstDateDisplay(draftEnd, { compact: true }) : 'Select end date'
                  }`
                : 'Click start date'}
            </span>
            <div className="flex items-center gap-2">
              {clearable && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftStart('');
                    setDraftEnd('');
                    onChange?.({ startDate: '', endDate: '' });
                    setOpen(false);
                  }}
                  className="px-2.5 py-1 rounded-lg font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                disabled={!draftStart}
                onClick={() => {
                  const s = draftStart;
                  const e = draftEnd || draftStart;
                  onChange?.({ startDate: s, endDate: e });
                  setOpen(false);
                }}
                className="px-3 py-1 rounded-lg font-semibold bg-[#0E141B] text-[#05EAF5] disabled:opacity-40 cursor-pointer"
              >
                Apply Range
              </button>
            </div>
          </div>
        </div>
      </div>
    </ControlShell>
  );
}
