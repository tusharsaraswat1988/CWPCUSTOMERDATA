/**
 * Dynamic Operational Calendar Service (Phase 4 — Objective B)
 *
 * Supports BU/city/zone operating hours, configurable working days & weekly off,
 * special working days, closures (exclude | reschedule | carry_forward),
 * temporary capacity overrides, and Asia/Kolkata date/time resolution.
 */
const crypto = require('crypto');

const CLOSURE_POLICIES = Object.freeze(['exclude', 'reschedule', 'carry_forward']);
const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const GLOBAL_DEFAULT_OPEN_TIME = '06:00';
const GLOBAL_DEFAULT_CLOSE_TIME = '20:00';
const GLOBAL_DEFAULT_SLOT_STEP_MINUTES = 15;
const GLOBAL_DEFAULT_HOURLY_CAPACITY = 8;
const GLOBAL_DEFAULT_WORKING_DAYS = Object.freeze([0, 1, 2, 3, 4, 5, 6]);

const GLOBAL_DEFAULT_OPERATING_HOURS = Object.freeze({
  scopeKey: 'default',
  open_time: GLOBAL_DEFAULT_OPEN_TIME,
  close_time: GLOBAL_DEFAULT_CLOSE_TIME,
  openTime: GLOBAL_DEFAULT_OPEN_TIME,
  closeTime: GLOBAL_DEFAULT_CLOSE_TIME,
  slot_step_minutes: GLOBAL_DEFAULT_SLOT_STEP_MINUTES,
  slotStepMinutes: GLOBAL_DEFAULT_SLOT_STEP_MINUTES,
  hourly_capacity: GLOBAL_DEFAULT_HOURLY_CAPACITY,
  hourlyCapacity: GLOBAL_DEFAULT_HOURLY_CAPACITY,
  weekly_off_days: Object.freeze([]),
  weeklyOffDays: Object.freeze([]),
  working_days: GLOBAL_DEFAULT_WORKING_DAYS,
  workingDays: GLOBAL_DEFAULT_WORKING_DAYS,
  weekly_windows_json: Object.freeze({}),
  timezone: DEFAULT_TIMEZONE,
  is_default_policy: true,
});

function resolveEffectiveOperatingConfig(config) {
  if (!config) {
    return { ...GLOBAL_DEFAULT_OPERATING_HOURS };
  }
  const openTime = String(config.open_time || config.openTime || GLOBAL_DEFAULT_OPEN_TIME).slice(0, 5);
  const closeTime = String(config.close_time || config.closeTime || GLOBAL_DEFAULT_CLOSE_TIME).slice(0, 5);
  return {
    ...config,
    open_time: openTime,
    close_time: closeTime,
    openTime,
    closeTime,
    slot_step_minutes: Math.max(5, Number(config.slot_step_minutes ?? config.slotStepMinutes ?? GLOBAL_DEFAULT_SLOT_STEP_MINUTES)),
    hourly_capacity: Math.max(1, Number(config.hourly_capacity ?? config.hourlyCapacity ?? GLOBAL_DEFAULT_HOURLY_CAPACITY)),
    weekly_off_days: Array.isArray(config.weekly_off_days || config.weeklyOffDays) ? (config.weekly_off_days || config.weeklyOffDays).map(Number) : [],
    working_days: Array.isArray(config.working_days || config.workingDays) ? (config.working_days || config.workingDays).map(Number) : [...GLOBAL_DEFAULT_WORKING_DAYS],
    weekly_windows_json: config.weekly_windows_json || config.weeklyWindows || {},
    timezone: config.timezone || DEFAULT_TIMEZONE,
    is_default_policy: Boolean(config.is_default_policy),
  };
}

function formatIstDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function getDayOfWeekIst(dateStr) {
  // dateStr: YYYY-MM-DD evaluated at noon IST to avoid UTC midnight shift
  const d = new Date(`${dateStr}T12:00:00+05:30`);
  return d.getUTCDay(); // 0=Sun..6=Sat in IST
}

function addDaysIst(dateStr, days) {
  const d = new Date(`${dateStr}T12:00:00+05:30`);
  d.setUTCDate(d.getUTCDate() + Number(days));
  return formatIstDate(d);
}

function parseTimeMinutes(hhmm) {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function validateWorkingWindows(windows = []) {
  if (!Array.isArray(windows)) {
    throw new Error('Working windows must be an array');
  }
  const parsed = windows.map((w, idx) => {
    const startMin = parseTimeMinutes(w.open || w.start);
    const endMin = parseTimeMinutes(w.close || w.end);
    if (startMin === null || endMin === null) {
      throw new Error(`Invalid time format in window #${idx + 1}`);
    }
    if (endMin <= startMin) {
      throw new Error(`Closing time must be later than opening time in window #${idx + 1}`);
    }
    return { startMin, endMin };
  });
  parsed.sort((a, b) => a.startMin - b.startMin);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].startMin < parsed[i - 1].endMin) {
      throw new Error('Overlapping working windows are not allowed');
    }
  }
  return parsed;
}

function subtractUnavailableWindows(openWindows = [], closedWindows = []) {
  let result = openWindows.map((w) => ({ startMin: w.startMin, endMin: w.endMin }));
  for (const cw of closedWindows) {
    const next = [];
    for (const ow of result) {
      if (cw.endMin <= ow.startMin || cw.startMin >= ow.endMin) {
        next.push(ow);
      } else {
        if (cw.startMin > ow.startMin) {
          next.push({ startMin: ow.startMin, endMin: cw.startMin });
        }
        if (cw.endMin < ow.endMin) {
          next.push({ startMin: cw.endMin, endMin: ow.endMin });
        }
      }
    }
    result = next;
  }
  return result.filter((w) => w.endMin > w.startMin);
}

function resolveDayWindows({ dateStr, config, closures = [] }) {
  if (!config) {
    return { isOpen: false, reason: 'NO_OPERATING_HOURS_CONFIGURED', windows: [], closurePolicy: null };
  }
  const dow = getDayOfWeekIst(dateStr);
  const activeClosures = (closures || []).filter(
    (c) => (c.status || 'active') === 'active' && dateStr >= String(c.start_date || c.startDate).slice(0, 10) && dateStr <= String(c.end_date || c.endDate).slice(0, 10)
  );

  const specialDay = activeClosures.find((c) => c.is_special_working_day || c.isSpecialWorkingDay);
  const fullClosure = activeClosures.find(
    (c) => !(c.is_special_working_day || c.isSpecialWorkingDay) && (c.closure_type || c.closureType || 'full_day') !== 'partial_day'
  );

  // Priority 1: Date-specific full-day closure (unless a special working day explicitly overrides a recurring/range closure)
  if (fullClosure && !specialDay) {
    return {
      isOpen: false,
      source: 'full_day_closure',
      reason: fullClosure.reason || fullClosure.closure_name || 'closure',
      closurePolicy: fullClosure.closure_policy || fullClosure.closurePolicy || 'exclude',
      windows: []
    };
  }

  let baseWindows = [];
  let source = 'weekly_default';
  if (specialDay) {
    const sw = specialDay.special_windows_json || specialDay.specialWindows || [];
    if (Array.isArray(sw) && sw.length > 0) {
      baseWindows = validateWorkingWindows(sw);
      source = 'date_override';
    } else {
      const openMin = parseTimeMinutes(config.open_time || config.openTime || GLOBAL_DEFAULT_OPEN_TIME);
      const closeMin = parseTimeMinutes(config.close_time || config.closeTime || GLOBAL_DEFAULT_CLOSE_TIME);
      if (openMin !== null && closeMin !== null && closeMin > openMin) {
        baseWindows = [{ startMin: openMin, endMin: closeMin }];
      }
      source = 'date_override';
    }
  } else {
    const weeklyOff = Array.isArray(config.weekly_off_days || config.weeklyOffDays) ? (config.weekly_off_days || config.weeklyOffDays).map(Number) : [];
    const workingDays = Array.isArray(config.working_days || config.workingDays) ? (config.working_days || config.workingDays).map(Number) : [...GLOBAL_DEFAULT_WORKING_DAYS];
    if (weeklyOff.includes(dow) || !workingDays.includes(dow)) {
      return { isOpen: false, source: 'weekly_off', reason: 'weekly_off', closurePolicy: 'reschedule', windows: [] };
    }
    const wwJson = config.weekly_windows_json || config.weeklyWindows || {};
    const dayWins = wwJson[String(dow)];
    if (Array.isArray(dayWins) && dayWins.length > 0) {
      baseWindows = validateWorkingWindows(dayWins);
    } else {
      const openMin = parseTimeMinutes(config.open_time || config.openTime || GLOBAL_DEFAULT_OPEN_TIME);
      const closeMin = parseTimeMinutes(config.close_time || config.closeTime || GLOBAL_DEFAULT_CLOSE_TIME);
      if (openMin !== null && closeMin !== null && closeMin > openMin) {
        baseWindows = [{ startMin: openMin, endMin: closeMin }];
      }
    }
  }

  const partialClosures = activeClosures.filter(
    (c) => !(c.is_special_working_day || c.isSpecialWorkingDay) && (c.closure_type || c.closureType) === 'partial_day'
  );
  const closedWins = [];
  for (const pc of partialClosures) {
    const pw = pc.partial_windows_json || pc.partialWindows || [];
    for (const w of pw) {
      const s = parseTimeMinutes(w.start || w.open);
      const e = parseTimeMinutes(w.end || w.close);
      if (s !== null && e !== null && e > s) closedWins.push({ startMin: s, endMin: e });
    }
  }

  const remaining = subtractUnavailableWindows(baseWindows, closedWins);
  if (remaining.length === 0) {
    return { isOpen: false, source: 'partial_closure', reason: 'partial_closure_full_day', closurePolicy: 'exclude', windows: [] };
  }

  return {
    isOpen: true,
    source: closedWins.length > 0 ? 'partial_closure' : source,
    reason: specialDay ? 'special_working_day' : 'open',
    closurePolicy: null,
    windows: remaining
  };
}

function createInMemoryCalendarStore() {
  return {
    configs: new Map(), // scopeKey -> config
    closures: [], // { id, businessUnitId, cityId, zoneId, startDate, endDate, policy, reason, isSpecialWorkingDay, tempCapacity }
    tempCapacities: [] // { id, businessUnitId, cityId, zoneId, startDate, endDate, hourlyCapacity }
  };
}

function createCalendarEngine(store = createInMemoryCalendarStore()) {
  function setOperatingConfig({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    openTime = GLOBAL_DEFAULT_OPEN_TIME,
    closeTime = GLOBAL_DEFAULT_CLOSE_TIME,
    slotStepMinutes = GLOBAL_DEFAULT_SLOT_STEP_MINUTES,
    hourlyCapacity = GLOBAL_DEFAULT_HOURLY_CAPACITY,
    weeklyOffDays = [], // e.g., [0] or [2] or []
    workingDays = [...GLOBAL_DEFAULT_WORKING_DAYS],
    timezone = DEFAULT_TIMEZONE
  }) {
    const scopeKey = zoneId ? `zone:${zoneId}` : cityId ? `city:${cityId}` : businessUnitId ? `bu:${businessUnitId}` : 'default';
    const cfg = {
      scopeKey,
      businessUnitId,
      cityId,
      zoneId,
      openTime,
      closeTime,
      slotStepMinutes: Math.max(5, Number(slotStepMinutes) || 15),
      hourlyCapacity: Math.max(1, Number(hourlyCapacity) || 8),
      weeklyOffDays: Array.isArray(weeklyOffDays) ? weeklyOffDays.map(Number) : [],
      workingDays: Array.isArray(workingDays) ? workingDays.map(Number) : [0, 1, 2, 3, 4, 5, 6],
      timezone
    };
    store.configs.set(scopeKey, cfg);
    return cfg;
  }

  function resolveConfig({ businessUnitId = null, cityId = null, zoneId = null } = {}) {
    return (
      (zoneId && store.configs.get(`zone:${zoneId}`)) ||
      (cityId && store.configs.get(`city:${cityId}`)) ||
      (businessUnitId && store.configs.get(`bu:${businessUnitId}`)) ||
      store.configs.get('default') || {
        scopeKey: 'default',
        openTime: GLOBAL_DEFAULT_OPEN_TIME,
        closeTime: GLOBAL_DEFAULT_CLOSE_TIME,
        slotStepMinutes: GLOBAL_DEFAULT_SLOT_STEP_MINUTES,
        hourlyCapacity: GLOBAL_DEFAULT_HOURLY_CAPACITY,
        weeklyOffDays: [],
        workingDays: [...GLOBAL_DEFAULT_WORKING_DAYS],
        timezone: DEFAULT_TIMEZONE
      }
    );
  }

  function addClosure({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    startDate,
    endDate = startDate,
    policy = 'reschedule',
    reason = 'Operational closure',
    isSpecialWorkingDay = false
  }) {
    if (!isSpecialWorkingDay && !CLOSURE_POLICIES.includes(policy)) {
      throw new Error(`Invalid closure policy: ${policy}`);
    }
    const entry = {
      id: crypto.randomUUID(),
      businessUnitId,
      cityId,
      zoneId,
      startDate,
      endDate: endDate || startDate,
      policy: isSpecialWorkingDay ? null : policy,
      reason,
      isSpecialWorkingDay: !!isSpecialWorkingDay
    };
    store.closures.push(entry);
    return entry;
  }

  function addTemporaryCapacity({ businessUnitId = null, cityId = null, zoneId = null, startDate, endDate = startDate, hourlyCapacity }) {
    const entry = {
      id: crypto.randomUUID(),
      businessUnitId,
      cityId,
      zoneId,
      startDate,
      endDate: endDate || startDate,
      hourlyCapacity: Math.max(1, Number(hourlyCapacity))
    };
    store.tempCapacities.push(entry);
    return entry;
  }

  function matchesScope(item, { businessUnitId, cityId, zoneId }) {
    if (item.zoneId && String(item.zoneId) !== String(zoneId)) return false;
    if (item.cityId && String(item.cityId) !== String(cityId)) return false;
    if (item.businessUnitId && String(item.businessUnitId) !== String(businessUnitId)) return false;
    return true;
  }

  function evaluateDate({ dateStr, businessUnitId = null, cityId = null, zoneId = null }) {
    const cfg = resolveConfig({ businessUnitId, cityId, zoneId });
    const dow = getDayOfWeekIst(dateStr);

    const specialDay = store.closures.find(
      (c) => c.isSpecialWorkingDay && dateStr >= c.startDate && dateStr <= c.endDate && matchesScope(c, { businessUnitId, cityId, zoneId })
    );
    const closure = store.closures.find(
      (c) => !c.isSpecialWorkingDay && dateStr >= c.startDate && dateStr <= c.endDate && matchesScope(c, { businessUnitId, cityId, zoneId })
    );
    const tempCap = store.tempCapacities.find(
      (t) => dateStr >= t.startDate && dateStr <= t.endDate && matchesScope(t, { businessUnitId, cityId, zoneId })
    );

    const effectiveCapacity = tempCap ? tempCap.hourlyCapacity : cfg.hourlyCapacity;

    if (closure) {
      return {
        isOpen: false,
        reason: 'closure',
        closurePolicy: closure.policy,
        closureReason: closure.reason,
        config: cfg,
        hourlyCapacity: 0
      };
    }

    const isWeeklyOff = cfg.weeklyOffDays.includes(dow) || !cfg.workingDays.includes(dow);
    if (isWeeklyOff && !specialDay) {
      return {
        isOpen: false,
        reason: 'weekly_off',
        closurePolicy: 'reschedule',
        config: cfg,
        hourlyCapacity: 0
      };
    }

    return {
      isOpen: true,
      reason: specialDay ? 'special_working_day' : 'open',
      closurePolicy: null,
      config: cfg,
      hourlyCapacity: effectiveCapacity
    };
  }

  function findNextOpenDate(startDateStr, scopeArgs = {}, maxLookaheadDays = 30) {
    for (let i = 1; i <= maxLookaheadDays; i++) {
      const candidate = addDaysIst(startDateStr, i);
      const ev = evaluateDate({ dateStr: candidate, ...scopeArgs });
      if (ev.isOpen) return candidate;
    }
    return null;
  }

  return {
    store,
    setOperatingConfig,
    resolveConfig,
    addClosure,
    addTemporaryCapacity,
    evaluateDate,
    findNextOpenDate
  };
}

function validateOperatingHoursConfig({ workingDays = null, weeklyOffDays = null, openTime = null, closeTime = null } = {}) {
  const wd = Array.isArray(workingDays) ? workingDays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : null;
  const wo = Array.isArray(weeklyOffDays) ? weeklyOffDays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : null;
  if (wd && wo) {
    const overlap = wd.filter((d) => wo.includes(d));
    if (overlap.length > 0) {
      const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const err = new Error(`Contradictory operating schedule: ${overlap.map((d) => names[d]).join(', ')} cannot be both a working day and a weekly off day.`);
      err.statusCode = 400;
      err.code = 'CONTRADICTORY_OPERATING_HOURS';
      throw err;
    }
  }
  if (openTime && closeTime) {
    const s = parseTimeMinutes(openTime);
    const e = parseTimeMinutes(closeTime);
    if (s === null || e === null || e <= s) {
      const err = new Error('Close time must be after open time in HH:MM format.');
      err.statusCode = 400;
      err.code = 'INVALID_OPERATING_HOURS';
      throw err;
    }
  }
  return { valid: true };
}

module.exports = {
  CLOSURE_POLICIES,
  DEFAULT_TIMEZONE,
  GLOBAL_DEFAULT_OPEN_TIME,
  GLOBAL_DEFAULT_CLOSE_TIME,
  GLOBAL_DEFAULT_SLOT_STEP_MINUTES,
  GLOBAL_DEFAULT_HOURLY_CAPACITY,
  GLOBAL_DEFAULT_WORKING_DAYS,
  GLOBAL_DEFAULT_OPERATING_HOURS,
  resolveEffectiveOperatingConfig,
  validateOperatingHoursConfig,
  formatIstDate,
  getDayOfWeekIst,
  addDaysIst,
  parseTimeMinutes,
  validateWorkingWindows,
  subtractUnavailableWindows,
  resolveDayWindows,
  createInMemoryCalendarStore,
  createCalendarEngine
};
