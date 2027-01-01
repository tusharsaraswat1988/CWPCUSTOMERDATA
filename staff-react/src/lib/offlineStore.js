/**
 * CWP Staff PWA — Durable IndexedDB Offline Store
 * Database: cwp_staff_react_offline_v1
 *
 * Security & Integrity Rules:
 * - Never stores auth tokens, PINs, KYC docs, unassigned customers, or salary/payroll data.
 * - Enforces staffKey ownership on authorizedRoster and syncQueue records.
 * - Never discards syncQueue items on logout, session expiry, or SW activation.
 */

const DB_NAME = 'cwp_staff_react_offline_v1';
const DB_VERSION = 2;
const STORE_ROSTER = 'authorizedRoster';
const STORE_QUEUE = 'syncQueue';
const STORE_LOC_QUEUE = 'locationQueue';
export const MAX_OFFLINE_LOCATION_POINTS = 1000;

// Fallback memory store when IndexedDB is unavailable in constrained environments
const memoryFallback = {
  roster: new Map(),
  queue: new Map(),
  locationQueue: new Map(),
};

export function createMutationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return resolve(null);
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROSTER)) {
        db.createObjectStore(STORE_ROSTER, { keyPath: 'staffKey' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const qStore = db.createObjectStore(STORE_QUEUE, { keyPath: 'clientMutationId' });
        qStore.createIndex('staffKey', 'staffKey', { unique: false });
        qStore.createIndex('syncStatus', 'syncStatus', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_LOC_QUEUE)) {
        const locStore = db.createObjectStore(STORE_LOC_QUEUE, { keyPath: 'clientEventId' });
        locStore.createIndex('staffKey', 'staffKey', { unique: false });
        locStore.createIndex('capturedAt', 'capturedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function normalizeStaffKey(staffId) {
  return String(staffId || '').trim().toUpperCase();
}

/**
 * Scrubs sensitive fields (salary, masked KYC tails, secrets) before caching authorized work.
 */
export function scrubRosterForOffline(rawData, staffKey) {
  if (!rawData || typeof rawData !== 'object') return null;
  const scrubJobs = (list) =>
    (Array.isArray(list) ? list : []).map((j) => ({
      id: j.id || j.jobId || j.job_id || j.dccJobId || null,
      dccJobId: j.dccJobId || null,
      jobId: j.jobId || j.job_id || j.id || null,
      vehicleId: j.vehicleId || j.vehicle_id || null,
      solarId: j.solarId || j.solar_id || null,
      registrationNo: j.registrationNo ?? j.registration_no ?? '',
      vehicleVerificationStatus: j.vehicleVerificationStatus || j.vehicle_verification_status || null,
      vehicleVerifiedAt: j.vehicleVerifiedAt || j.vehicle_verified_at || null,
      solarIsEstimated: Boolean(j.solarIsEstimated ?? j.solar_is_estimated ?? false),
      solarVerificationStatus: j.solarVerificationStatus || j.solar_verification_status || null,
      solarVerifiedAt: j.solarVerifiedAt || j.solar_verified_at || null,
      customerId: j.customerId || j.customer_id || null,
      customerName: j.customerName || j.customer_name || j.name || 'Customer',
      customerPhone: j.customerPhone || j.customerNumber || j.phone || '',
      address: j.address || j.locationAddress || '',
      locationLabel: j.locationLabel || 'Home',
      addressType: j.addressType || null,
      addressTypeLabel: j.addressTypeLabel || '',
      houseUnitDetails: j.houseUnitDetails || null,
      buildingSociety: j.buildingSociety || null,
      streetRoad: j.streetRoad || null,
      locality: j.locality || null,
      landmark: j.landmark || null,
      gateEntryInstructions: j.gateEntryInstructions || null,
      addressNotes: j.addressNotes || null,
      onsiteContactName: j.onsiteContactName || null,
      onsiteContactMobile: j.onsiteContactMobile || null,
      googleMapsUrl: j.googleMapsUrl || j.mapsUrl || '',
      latitude: j.latitude ?? null,
      longitude: j.longitude ?? null,
      parkingDetails: j.parkingDetails || j.parking_details || '',
      vehicle: j.vehicle || j.registration_no || '',
      carMake: j.carMake || j.brand_or_model || '',
      carColor: j.carColor || j.car_color || '',
      vehiclePhotoUrl: j.vehiclePhotoUrl || j.vehicle_photo_url || '',
      photoUrl: j.photoUrl || j.photo_url || '',
      beforePhotos: Array.isArray(j.beforePhotos) ? j.beforePhotos : [],
      afterPhotos: Array.isArray(j.afterPhotos) ? j.afterPhotos : [],
      panelCount: j.panelCount || j.panel_count || null,
      serviceType: j.serviceType || j.service_name || j.service_category || '',
      serviceCategoryId: j.serviceCategoryId || j.service_category || '',
      packageType: j.packageType || '',
      frequency: j.frequency || '',
      instructions: j.instructions || j.specialInstructions || j.notes || j.parkingDetails || '',
      status: j.status || 'pending',
      serviceStatus: j.serviceStatus || j.status || 'pending',
      isStopped: Boolean(j.isStopped),
      stoppedReason: j.stoppedReason || '',
      completedToday: Boolean(j.completedToday),
      completedAt: j.completedAt || j.completed_at || null,
      carNotAvailable: Boolean(j.carNotAvailable || j.status === 'car_not_available'),
      stopOrder: j.stopOrder ?? j.sequenceOrder ?? null,
      scheduledDate: j.scheduledDate || '',
      scheduledTime: j.scheduledTime || j.scheduled_time || '',
      checklistItems: j.checklistItems ?? j.checklist_items ?? null,
      checklist: j.checklist ?? null,
    }));

  return {
    staffKey: normalizeStaffKey(staffKey || rawData.staffId || rawData.staffCode),
    staffId: rawData.staffId || rawData.staffCode || '',
    staffName: rawData.staffName || '',
    staffPhone: rawData.staffPhone || '',
    workType: rawData.workType || '',
    designationName: rawData.designationName || 'Field Staff',
    weeklyOff: rawData.weeklyOff || '',
    shiftStartTime: rawData.shiftStartTime || '',
    shiftEndTime: rawData.shiftEndTime || '',
    reportsToName: rawData.reportsToName || '',
    teamName: rawData.teamName || '',
    dateOfJoining: rawData.dateOfJoining || '',
    email: rawData.email || '',
    photoUrl: rawData.photoUrl || rawData.staffPhotoUrl || '',
    serviceCapabilities: Array.isArray(rawData.serviceCapabilities) ? rawData.serviceCapabilities : [],
    isDccEligible: Boolean(rawData.isDccEligible),
    businessUnitId: rawData.businessUnitId || rawData.business_unit_id || null,
    dailyCarCleaning: scrubJobs(rawData.dailyCarCleaning),
    dccStopNotices: (Array.isArray(rawData.dccStopNotices)?rawData.dccStopNotices:[]).map(n=>({id:String(n.id||''),vehicleId:String(n.vehicleId||''),customerName:String(n.customerName||''),vehicle:String(n.vehicle||''),sequenceOrder:Number(n.sequenceOrder||0),reasonType:n.reasonType==='expired'?'expired':'cancelled',dayNumber:Number(n.dayNumber||0),serviceDate:String(n.serviceDate||''),acknowledged:Boolean(n.acknowledged)})).filter(n=>n.id&&n.dayNumber>=1&&n.dayNumber<=3),
    otherJobs: scrubJobs(rawData.otherJobs),
    serviceDate: rawData.serviceDate || '',
    cachedAt: new Date().toISOString(),
  };
}

export async function saveAuthorizedRoster(staffId, rawData) {
  const staffKey = normalizeStaffKey(staffId);
  if (!staffKey) return null;
  const clean = scrubRosterForOffline(rawData, staffKey);
  if (!clean) return null;

  const db = await openDb().catch(() => null);
  if (!db) {
    memoryFallback.roster.set(staffKey, clean);
    return clean;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ROSTER, 'readwrite');
    tx.objectStore(STORE_ROSTER).put(clean);
    tx.oncomplete = () => resolve(clean);
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAuthorizedRoster(staffId) {
  const staffKey = normalizeStaffKey(staffId);
  if (!staffKey) return null;
  const db = await openDb().catch(() => null);
  if (!db) {
    return memoryFallback.roster.get(staffKey) || null;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_ROSTER, 'readonly');
    const req = tx.objectStore(STORE_ROSTER).get(staffKey);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

export async function clearRosterCacheOnLogout(staffId) {
  const db = await openDb().catch(() => null);
  if (!db) {
    if (staffId) {
      const k = normalizeStaffKey(staffId);
      memoryFallback.roster.delete(k);
      memoryFallback.roster.delete(`SOLAR:${k}`);
    } else {
      memoryFallback.roster.clear();
    }
    return;
  }
  /** @type {Promise<void>} */
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_ROSTER, 'readwrite');
    if (staffId) {
      const k = normalizeStaffKey(staffId);
      tx.objectStore(STORE_ROSTER).delete(k);
      tx.objectStore(STORE_ROSTER).delete(`SOLAR:${k}`);
    } else {
      tx.objectStore(STORE_ROSTER).clear();
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function saveAuthorizedSolarVisits(staffId, visits) {
  const staffKey = normalizeStaffKey(staffId);
  if (!staffKey) return [];
  const cleanVisits = (Array.isArray(visits) ? visits : []).map((v) => ({
    id: v.id,
    contract_id: v.contract_id,
    contract_visit_number: v.contract_visit_number,
    scheduled_date: v.scheduled_date,
    scheduled_time: v.scheduled_time,
    work_status: v.work_status,
    rescheduled_from_date: v.rescheduled_from_date || null,
    reschedule_reason: v.reschedule_reason || null,
    outcome_notes: v.outcome_notes || null,
    completed_at: v.completed_at || null,
    contract_number: v.contract_number || '',
    panel_count_snapshot: v.panel_count_snapshot ?? null,
    customer_name: v.customer_name || 'Solar Customer',
    customer_phone: v.customer_phone || '',
    site_label: v.site_label || '',
    current_panel_count: v.current_panel_count ?? null,
    kw_load: v.kw_load ?? null,
    location_label: v.location_label || '',
    address_text: v.address_text || '',
    google_maps_url: v.google_maps_url || '',
  }));
  const record = {
    staffKey: `SOLAR:${staffKey}`,
    visits: cleanVisits,
    cachedAt: new Date().toISOString(),
  };
  const db = await openDb().catch(() => null);
  if (!db) {
    memoryFallback.roster.set(record.staffKey, record);
    return cleanVisits;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ROSTER, 'readwrite');
    tx.objectStore(STORE_ROSTER).put(record);
    tx.oncomplete = () => resolve(cleanVisits);
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAuthorizedSolarVisits(staffId) {
  const staffKey = normalizeStaffKey(staffId);
  if (!staffKey) return null;
  const key = `SOLAR:${staffKey}`;
  const db = await openDb().catch(() => null);
  if (!db) {
    const rec = memoryFallback.roster.get(key);
    return rec ? rec.visits : null;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_ROSTER, 'readonly');
    const req = tx.objectStore(STORE_ROSTER).get(key);
    req.onsuccess = () => resolve(req.result?.visits || null);
    req.onerror = () => resolve(null);
  });
}

export async function enqueueSyncItem(item) {
  const staffKey = normalizeStaffKey(item.staffId);
  const record = {
    clientMutationId: item.clientMutationId || createMutationId(),
    staffKey,
    staffId: item.staffId,
    kind: item.kind, // 'daily_clean' | 'special_complete' | 'special_fail' | 'attendance_checkin' | 'attendance_checkout'
    label: item.label || item.kind,
    payload: item.payload || {},
    syncStatus: item.syncStatus || 'waiting_sync', // 'saved_locally' | 'waiting_sync' | 'sync_failed' | 'server_confirmed'
    attempts: item.attempts || 0,
    lastError: item.lastError || null,
    createdAt: item.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const db = await openDb().catch(() => null);
  if (!db) {
    memoryFallback.queue.set(record.clientMutationId, record);
    return record;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSyncQueue(staffId = null) {
  const staffKey = staffId ? normalizeStaffKey(staffId) : null;
  const db = await openDb().catch(() => null);
  if (!db) {
    const all = Array.from(memoryFallback.queue.values());
    return (staffKey ? all.filter((r) => r.staffKey === staffKey) : all).sort((a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt))
    );
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => {
      const all = Array.isArray(req.result) ? req.result : [];
      const filtered = staffKey ? all.filter((r) => r.staffKey === staffKey) : all;
      resolve(filtered.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))));
    };
    req.onerror = () => resolve([]);
  });
}

export async function updateSyncItem(clientMutationId, patch) {
  const db = await openDb().catch(() => null);
  if (!db) {
    const cur = memoryFallback.queue.get(clientMutationId);
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    memoryFallback.queue.set(clientMutationId, next);
    return next;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_QUEUE);
    const getReq = store.get(clientMutationId);
    getReq.onsuccess = () => {
      const cur = getReq.result;
      if (!cur) return resolve(null);
      const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
      store.put(next);
      tx.oncomplete = () => resolve(next);
    };
    getReq.onerror = () => resolve(null);
  });
}

export async function removeSyncItem(clientMutationId) {
  const db = await openDb().catch(() => null);
  if (!db) {
    memoryFallback.queue.delete(clientMutationId);
    return;
  }
  /** @type {Promise<void>} */
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(clientMutationId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// =========================================================================
// Durable GPS Location Telemetry Queue (IndexedDB, atomic per-event delete)
// Fixes F-02 (concurrent queue-clear data loss) & F-03 (100-pt localStorage cap)
// =========================================================================

export async function getLocationQueue(staffId) {
  const staffKey = normalizeStaffKey(staffId);
  if (!staffKey) return [];
  const db = await openDb().catch(() => null);
  if (!db) {
    return Array.from(memoryFallback.locationQueue.values())
      .filter((r) => r.staffKey === staffKey)
      .sort((a, b) => String(a.capturedAt || '').localeCompare(String(b.capturedAt || '')));
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_LOC_QUEUE, 'readonly');
    const idx = tx.objectStore(STORE_LOC_QUEUE).index('staffKey');
    const req = idx.getAll(staffKey);
    req.onsuccess = () => {
      const items = Array.isArray(req.result) ? req.result : [];
      resolve(items.sort((a, b) => String(a.capturedAt || '').localeCompare(String(b.capturedAt || ''))));
    };
    req.onerror = () => resolve([]);
  });
}

export async function enqueueLocationPoint(staffId, point) {
  const staffKey = normalizeStaffKey(staffId);
  if (!staffKey || !point || !point.clientEventId) return { record: null, droppedCount: 0 };
  const record = {
    ...point,
    clientEventId: String(point.clientEventId),
    staffKey,
    capturedAt: point.capturedAt || new Date().toISOString(),
  };
  const db = await openDb().catch(() => null);
  if (!db) {
    memoryFallback.locationQueue.set(record.clientEventId, record);
    const mine = Array.from(memoryFallback.locationQueue.values())
      .filter((r) => r.staffKey === staffKey)
      .sort((a, b) => String(a.capturedAt || '').localeCompare(String(b.capturedAt || '')));
    let droppedCount = 0;
    if (mine.length > MAX_OFFLINE_LOCATION_POINTS) {
      const overflow = mine.slice(0, mine.length - MAX_OFFLINE_LOCATION_POINTS);
      droppedCount = overflow.length;
      for (const old of overflow) memoryFallback.locationQueue.delete(old.clientEventId);
    }
    return { record, droppedCount };
  }
  return new Promise((resolve, reject) => {
    let droppedCount = 0;
    const tx = db.transaction(STORE_LOC_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_LOC_QUEUE);
    store.put(record);
    const req = store.index('staffKey').getAll(staffKey);
    req.onsuccess = () => {
      const items = (Array.isArray(req.result) ? req.result : []).sort((a, b) =>
        String(a.capturedAt || '').localeCompare(String(b.capturedAt || ''))
      );
      if (items.length > MAX_OFFLINE_LOCATION_POINTS) {
        const overflow = items.slice(0, items.length - MAX_OFFLINE_LOCATION_POINTS);
        droppedCount = overflow.length;
        for (const old of overflow) store.delete(old.clientEventId);
      }
    };
    tx.oncomplete = () => resolve({ record, droppedCount });
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeLocationPointsByIds(staffId, clientEventIds = []) {
  const staffKey = normalizeStaffKey(staffId);
  const ids = (Array.isArray(clientEventIds) ? clientEventIds : []).filter(Boolean).map(String);
  if (!staffKey || ids.length === 0) return;
  const db = await openDb().catch(() => null);
  if (!db) {
    for (const id of ids) {
      const cur = memoryFallback.locationQueue.get(id);
      if (cur && cur.staffKey === staffKey) memoryFallback.locationQueue.delete(id);
    }
    return;
  }
  /** @type {Promise<void>} */
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_LOC_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_LOC_QUEUE);
    for (const id of ids) {
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        if (getReq.result && getReq.result.staffKey === staffKey) {
          store.delete(id);
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function countLocationQueue(staffId) {
  const items = await getLocationQueue(staffId);
  return items.length;
}
