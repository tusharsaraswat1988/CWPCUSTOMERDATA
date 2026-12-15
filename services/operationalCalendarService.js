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
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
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
    openTime = '08:00',
    closeTime = '18:00',
    slotStepMinutes = 15,
    hourlyCapacity = 8,
    weeklyOffDays = [], // e.g., [0] or [2] or []
    workingDays = [0, 1, 2, 3, 4, 5, 6],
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
        openTime: '08:00',
        closeTime: '18:00',
        slotStepMinutes: 15,
        hourlyCapacity: 8,
        weeklyOffDays: [],
        workingDays: [0, 1, 2, 3, 4, 5, 6],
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

module.exports = {
  CLOSURE_POLICIES,
  DEFAULT_TIMEZONE,
  formatIstDate,
  getDayOfWeekIst,
  addDaysIst,
  parseTimeMinutes,
  createInMemoryCalendarStore,
  createCalendarEngine
};
