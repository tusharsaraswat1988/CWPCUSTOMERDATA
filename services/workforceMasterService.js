/**
 * Workforce Master Service (Phase 7 — Objective A)
 *
 * Canonical workforce lifecycle, employment periods, BU/city transfers,
 * private KYC metadata (no public URLs), emergency contacts, and
 * termination access revocation without destroying historical jobs/payroll.
 */
'use strict';

const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');

const EMPLOYMENT_TYPES = Object.freeze(['full_time', 'part_time', 'contract', 'trainee', 'daily_wage']);
const EMPLOYMENT_STATUSES = Object.freeze(['active', 'inactive', 'suspended', 'terminated', 'training']);
const KYC_DOC_TYPES = Object.freeze(['aadhaar', 'pan', 'driving_license', 'police_verification', 'bank_passbook', 'other']);

function createWorkforceError(message, statusCode = 400, code = 'WORKFORCE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryWorkforceStore() {
  return {
    staff: new Map(), // id -> staff profile
    employmentPeriods: new Map(), // id -> period
    kycDocuments: new Map(), // id -> kyc doc
    auditEvents: [],
    revokedStaffSessions: new Set(), // staffIds whose active sessions are revoked
    designations: new Map([
      ['cleaner', { code: 'cleaner', name: 'Cleaner / Field Executive', roleKey: 'cleaner', isActive: true }],
      ['supervisor', { code: 'supervisor', name: 'Zone Supervisor', roleKey: 'supervisor', isActive: true }],
      ['city_manager', { code: 'city_manager', name: 'City Manager', roleKey: 'city_manager', isActive: true }],
      ['business_unit_admin', { code: 'business_unit_admin', name: 'Business Unit Admin', roleKey: 'business_unit_admin', isActive: true }],
      ['finance_admin', { code: 'finance_admin', name: 'Finance Admin', roleKey: 'finance_admin', isActive: true }]
    ])
  };
}

function assertPrivateStorageKey(storageKey) {
  const key = String(storageKey || '').trim();
  if (!key) {
    throw createWorkforceError('Private storageKey is required for KYC document', 400, 'KYC_STORAGE_KEY_REQUIRED');
  }
  if (/^https?:\/\//i.test(key) || key.startsWith('/uploads/') || key.includes('public/')) {
    throw createWorkforceError(
      'KYC documents must use private storage keys and never public URLs',
      400,
      'KYC_PUBLIC_URL_FORBIDDEN'
    );
  }
  return key;
}

function createWorkforceMasterService({ store = createInMemoryWorkforceStore(), sessionRevoker = null } = {}) {
  function recordAudit({ staffId, eventType, beforeState = null, afterState = null, actor = 'system', reason = null }) {
    const evt = {
      id: crypto.randomUUID(),
      staffId,
      eventType,
      beforeState: beforeState ? { ...beforeState } : null,
      afterState: afterState ? { ...afterState } : null,
      actor,
      reason,
      createdAt: new Date().toISOString()
    };
    store.auditEvents.push(evt);
    return evt;
  }

  function assertScopeForStaff(scope, staffRecord) {
    if (!scope) return;
    if (scope.isSuperadmin) return;
    if (scope.role === 'cleaner') {
      if (String(scope.staffId || scope.actorId || '') !== String(staffRecord.id)) {
        throw createWorkforceError('Cleaners can only access their own profile', 403, 'SELF_SCOPE_DENIED');
      }
      return;
    }
    if (staffRecord.businessUnitId) {
      orgScopeService.assertBusinessUnitAccess(scope, staffRecord.businessUnitId);
    }
    if (scope.role === 'city_manager' && staffRecord.cityId) {
      orgScopeService.assertCityAccess(scope, staffRecord.cityId, staffRecord.businessUnitId);
    }
    if (scope.role === 'supervisor' && staffRecord.zoneId) {
      orgScopeService.assertZoneAccess(scope, staffRecord.zoneId);
    }
  }

  function registerStaff({
    id = null,
    staffCode,
    fullName,
    phone,
    email = null,
    businessUnitId,
    cityId = null,
    zoneId = null,
    designationCode = 'cleaner',
    employmentType = 'full_time',
    status = 'active',
    supervisorId = null,
    joiningDate = operationalCalendarService.formatIstDate(),
    emergencyContact = null,
    actor = 'admin',
    scope = null
  }) {
    if (scope) {
      orgScopeService.assertPermission(scope, 'staff.manage');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
    }
    const cleanCode = String(staffCode || '').trim().toUpperCase();
    const cleanName = String(fullName || '').trim();
    const cleanPhone = String(phone || '').trim();
    if (!cleanCode) throw createWorkforceError('staffCode is required', 400, 'STAFF_CODE_REQUIRED');
    if (!cleanName) throw createWorkforceError('fullName is required', 400, 'FULL_NAME_REQUIRED');
    if (!businessUnitId) throw createWorkforceError('businessUnitId is required', 400, 'BU_REQUIRED');
    if (!EMPLOYMENT_TYPES.includes(employmentType)) {
      throw createWorkforceError(`Invalid employmentType: ${employmentType}`, 400, 'INVALID_EMPLOYMENT_TYPE');
    }
    if (!EMPLOYMENT_STATUSES.includes(status)) {
      throw createWorkforceError(`Invalid employment status: ${status}`, 400, 'INVALID_STATUS');
    }
    if (!store.designations.has(designationCode)) {
      throw createWorkforceError(`Unknown designationCode: ${designationCode}`, 400, 'INVALID_DESIGNATION');
    }

    // Prevent duplicate staff code or phone within same BU
    for (const existing of store.staff.values()) {
      if (String(existing.businessUnitId) === String(businessUnitId)) {
        if (existing.staffCode === cleanCode) {
          throw createWorkforceError(`Duplicate staffCode '${cleanCode}' in business unit`, 409, 'DUPLICATE_STAFF_CODE');
        }
        if (cleanPhone && existing.phone === cleanPhone && existing.status !== 'terminated') {
          throw createWorkforceError(`Duplicate active phone '${cleanPhone}' in business unit`, 409, 'DUPLICATE_STAFF_PHONE');
        }
      }
    }

    const staffId = id || crypto.randomUUID();
    const record = {
      id: staffId,
      staffCode: cleanCode,
      fullName: cleanName,
      phone: cleanPhone,
      email,
      businessUnitId,
      cityId,
      zoneId,
      designationCode,
      employmentType,
      status,
      supervisorId,
      joiningDate,
      exitDate: null,
      emergencyContact: emergencyContact ? { ...emergencyContact } : null,
      accessRevoked: status === 'terminated' || status === 'suspended',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.staff.set(staffId, record);

    const periodId = crypto.randomUUID();
    const period = {
      id: periodId,
      staffId,
      businessUnitId,
      cityId,
      zoneId,
      designationCode,
      employmentType,
      supervisorId,
      joiningDate,
      exitDate: null,
      status,
      changeReason: 'Initial onboarding',
      isCurrent: true,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.employmentPeriods.set(periodId, period);
    recordAudit({ staffId, eventType: 'staff_onboarded', afterState: record, actor, reason: 'Initial onboarding' });
    return { staff: { ...record }, employmentPeriod: { ...period } };
  }

  function updateEmploymentState({ staffId, newStatus, exitDate = null, reason = null, actor = 'admin', scope = null }) {
    const staff = store.staff.get(staffId);
    if (!staff) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'staff.manage');
      assertScopeForStaff(scope, staff);
    }
    if (!EMPLOYMENT_STATUSES.includes(newStatus)) {
      throw createWorkforceError(`Invalid status: ${newStatus}`, 400, 'INVALID_STATUS');
    }

    const before = { ...staff };
    staff.status = newStatus;
    staff.updatedAt = new Date().toISOString();

    if (newStatus === 'terminated') {
      staff.exitDate = exitDate || operationalCalendarService.formatIstDate();
      staff.accessRevoked = true;
      store.revokedStaffSessions.add(staffId);
      if (typeof sessionRevoker === 'function') {
        sessionRevoker(staffId);
      }
    } else if (newStatus === 'suspended' || newStatus === 'inactive') {
      staff.accessRevoked = true;
      store.revokedStaffSessions.add(staffId);
    } else if (newStatus === 'active' || newStatus === 'training') {
      staff.accessRevoked = false;
      staff.exitDate = null;
      store.revokedStaffSessions.delete(staffId);
    }

    // Update current employment period
    for (const period of store.employmentPeriods.values()) {
      if (period.staffId === staffId && period.isCurrent) {
        period.status = newStatus;
        if (newStatus === 'terminated') {
          period.exitDate = staff.exitDate;
        }
      }
    }

    recordAudit({
      staffId,
      eventType: newStatus === 'terminated' ? 'staff_terminated' : 'staff_status_changed',
      beforeState: { status: before.status, accessRevoked: before.accessRevoked },
      afterState: { status: staff.status, accessRevoked: staff.accessRevoked, exitDate: staff.exitDate },
      actor,
      reason
    });
    return { ...staff };
  }

  function transferStaff({
    staffId,
    toBusinessUnitId = null,
    toCityId = null,
    toZoneId = null,
    toSupervisorId = undefined,
    toDesignationCode = null,
    effectiveDate = operationalCalendarService.formatIstDate(),
    reason = 'Operational transfer',
    actor = 'admin',
    scope = null
  }) {
    const staff = store.staff.get(staffId);
    if (!staff) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    if (staff.status === 'terminated') {
      throw createWorkforceError('Cannot transfer a terminated staff member', 409, 'STAFF_TERMINATED');
    }
    const targetBu = toBusinessUnitId || staff.businessUnitId;
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.staff.transfer');
      assertScopeForStaff(scope, staff);
      orgScopeService.assertBusinessUnitAccess(scope, targetBu);
      if (toCityId) orgScopeService.assertCityAccess(scope, toCityId, targetBu);
    }
    if (toDesignationCode && !store.designations.has(toDesignationCode)) {
      throw createWorkforceError(`Unknown designationCode: ${toDesignationCode}`, 400, 'INVALID_DESIGNATION');
    }

    // Close current employment period while preserving history
    for (const period of store.employmentPeriods.values()) {
      if (period.staffId === staffId && period.isCurrent) {
        period.isCurrent = false;
        period.exitDate = effectiveDate;
      }
    }

    const before = {
      businessUnitId: staff.businessUnitId,
      cityId: staff.cityId,
      zoneId: staff.zoneId,
      supervisorId: staff.supervisorId,
      designationCode: staff.designationCode
    };

    staff.businessUnitId = targetBu;
    if (toCityId !== null) staff.cityId = toCityId;
    if (toZoneId !== null) staff.zoneId = toZoneId;
    if (toSupervisorId !== undefined) staff.supervisorId = toSupervisorId;
    if (toDesignationCode) staff.designationCode = toDesignationCode;
    staff.updatedAt = new Date().toISOString();

    const newPeriodId = crypto.randomUUID();
    const newPeriod = {
      id: newPeriodId,
      staffId,
      businessUnitId: staff.businessUnitId,
      cityId: staff.cityId,
      zoneId: staff.zoneId,
      designationCode: staff.designationCode,
      employmentType: staff.employmentType,
      supervisorId: staff.supervisorId,
      joiningDate: effectiveDate,
      exitDate: null,
      status: staff.status,
      changeReason: reason,
      isCurrent: true,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.employmentPeriods.set(newPeriodId, newPeriod);

    recordAudit({
      staffId,
      eventType: 'staff_transferred',
      beforeState: before,
      afterState: {
        businessUnitId: staff.businessUnitId,
        cityId: staff.cityId,
        zoneId: staff.zoneId,
        supervisorId: staff.supervisorId,
        designationCode: staff.designationCode
      },
      actor,
      reason
    });

    return { staff: { ...staff }, employmentPeriod: { ...newPeriod } };
  }

  function addKycDocument({
    staffId,
    docType,
    docNumberMasked,
    storageKey,
    expiresAt = null,
    actor = 'admin',
    scope = null
  }) {
    const staff = store.staff.get(staffId);
    if (!staff) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'staff.manage');
      assertScopeForStaff(scope, staff);
    }
    if (!KYC_DOC_TYPES.includes(docType)) {
      throw createWorkforceError(`Invalid KYC docType: ${docType}`, 400, 'INVALID_KYC_TYPE');
    }
    const validKey = assertPrivateStorageKey(storageKey);
    const doc = {
      id: crypto.randomUUID(),
      staffId,
      docType,
      docNumberMasked: String(docNumberMasked || 'XXXX').trim(),
      storageKey: validKey,
      verificationStatus: 'pending',
      verifiedBy: null,
      verifiedAt: null,
      expiresAt,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.kycDocuments.set(doc.id, doc);
    recordAudit({
      staffId,
      eventType: 'kyc_document_added',
      afterState: { id: doc.id, docType: doc.docType },
      actor
    });
    return { ...doc };
  }

  function listKycDocuments({ staffId, scope = null }) {
    const staff = store.staff.get(staffId);
    if (!staff) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.staff.kyc.read');
      assertScopeForStaff(scope, staff);
    }
    return Array.from(store.kycDocuments.values())
      .filter((d) => d.staffId === staffId)
      .map((d) => ({ ...d }));
  }

  function getStaffProfile({ staffId, scope = null }) {
    const staff = store.staff.get(staffId);
    if (!staff) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    if (scope) {
      if (scope.role !== 'cleaner') {
        orgScopeService.assertPermission(scope, 'workforce.staff.read');
      }
      assertScopeForStaff(scope, staff);
    }
    const employmentHistory = Array.from(store.employmentPeriods.values())
      .filter((p) => p.staffId === staffId)
      .map((p) => ({ ...p }));
    const auditHistory = store.auditEvents
      .filter((e) => e.staffId === staffId)
      .map((e) => ({ ...e }));

    return {
      ...staff,
      employmentHistory,
      auditHistory
    };
  }

  function listStaff({ scope = null, businessUnitId = null, cityId = null, zoneId = null, status = null } = {}) {
    if (scope) {
      if (scope.role === 'cleaner') {
        throw createWorkforceError('Cleaners cannot list staff directory', 403, 'DIRECTORY_FORBIDDEN');
      }
      orgScopeService.assertPermission(scope, 'workforce.staff.read');
    }
    return Array.from(store.staff.values())
      .filter((s) => (!businessUnitId || String(s.businessUnitId) === String(businessUnitId)))
      .filter((s) => (!cityId || String(s.cityId) === String(cityId)))
      .filter((s) => (!zoneId || String(s.zoneId) === String(zoneId)))
      .filter((s) => (!status || s.status === status))
      .filter((s) => {
        if (!scope || scope.isSuperadmin) return true;
        if (!scope.businessUnitIds.has(String(s.businessUnitId))) return false;
        if (scope.role === 'city_manager' && s.cityId && !scope.cityIds.has(String(s.cityId))) return false;
        if (scope.role === 'supervisor' && s.zoneId && !scope.zoneIds.has(String(s.zoneId))) return false;
        return true;
      })
      .map((s) => ({ ...s }));
  }

  return {
    store,
    registerStaff,
    updateEmploymentState,
    transferStaff,
    addKycDocument,
    listKycDocuments,
    getStaffProfile,
    listStaff
  };
}

module.exports = {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_STATUSES,
  KYC_DOC_TYPES,
  createWorkforceError,
  createInMemoryWorkforceStore,
  createWorkforceMasterService
};
