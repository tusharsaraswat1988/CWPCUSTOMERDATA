import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import {
  Button,
  DatePicker,
  Dialog,
  Input,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui';
import { KycFileDropBox } from './StaffKycPanel';

const WEEKLY_OFF_OPTIONS = [
  { value: '', label: 'No fixed weekly off' },
  { value: 'Sunday', label: 'Sunday' },
  { value: 'Monday', label: 'Monday' },
  { value: 'Tuesday', label: 'Tuesday' },
  { value: 'Wednesday', label: 'Wednesday' },
  { value: 'Thursday', label: 'Thursday' },
  { value: 'Friday', label: 'Friday' },
  { value: 'Saturday', label: 'Saturday' },
];

const EMPLOYMENT_TYPE_OPTIONS = [
  { value: 'full_time', label: 'Full Time' },
  { value: 'part_time', label: 'Part Time' },
  { value: 'contract', label: 'Contract' },
  { value: 'trainee', label: 'Trainee' },
  { value: 'daily_wage', label: 'Daily Wage' },
];

const EMPLOYMENT_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'training', label: 'Training' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'terminated', label: 'Terminated' },
];

function buildInitialForm(staff) {
  if (!staff) {
    return {
      staffCode: '',
      name: '',
      phone: '',
      joiningDate: '',
      address: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      emergencyContactRelation: '',
      designationId: 'cleaner',
      employmentStatus: 'active',
      active: true,
      pin: '',
      confirmPin: '',
      can_dcc: false,
      can_car_wash: false,
      can_solar: false,
      can_detailing: false,
      businessUnitId: '',
      cityId: '',
      zoneId: '',
      reportsToId: '',
      teamName: '',
      employmentType: 'full_time',
      weeklyOff: '',
      shiftStartTime: '',
      shiftEndTime: '',
      salary: '',
      aadharNumber: '',
      panNumber: '',
      drivingLicenseNumber: '',
      aadharFile: null,
      aadhaarBackFile: null,
      panFile: null,
      drivingLicenseFile: null,
      bankPassbookFile: null,
    };
  }
  return {
    staffCode: staff.staffCode || '',
    name: staff.name || '',
    phone: staff.phone || '',
    joiningDate: staff.dateOfJoining || '',
    address: staff.address || '',
    emergencyContactName: staff.emergencyContactName || '',
    emergencyContactPhone: staff.emergencyContactPhone || '',
    emergencyContactRelation: staff.emergencyContactRelation || '',
    designationId: staff.designationId || staff.role || 'cleaner',
    employmentStatus: staff.employmentStatus || (staff.active ? 'active' : 'inactive'),
    active: Boolean(staff.active),
    pin: '',
    confirmPin: '',
    can_dcc: Boolean(staff.can_dcc),
    can_car_wash: Boolean(staff.can_car_wash),
    can_solar: Boolean(staff.can_solar),
    can_detailing: Boolean(staff.can_detailing),
    businessUnitId: staff.businessUnitId || '',
    cityId: staff.cityId || '',
    zoneId: staff.zoneId || '',
    reportsToId: staff.reportsToId || '',
    teamName: staff.teamName || '',
    employmentType: staff.employmentType || 'full_time',
    weeklyOff: staff.weeklyOff || '',
    shiftStartTime: staff.shiftStartTime || '',
    shiftEndTime: staff.shiftEndTime || '',
    salary: staff.salary !== undefined && staff.salary !== null && staff.salary !== '' ? String(staff.salary) : '',
    aadharNumber: '',
    panNumber: '',
    drivingLicenseNumber: '',
    aadharFile: null,
    aadhaarBackFile: null,
    panFile: null,
    drivingLicenseFile: null,
    bankPassbookFile: null,
  };
}

export default function StaffFormDialog({
  open,
  mode = 'add', // 'add' | 'edit'
  staff = null,
  allStaff = [],
  onClose,
  onSaved,
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isEdit = mode === 'edit' && Boolean(staff);

  const [section, setSection] = useState('basic');
  const [form, setForm] = useState(() => buildInitialForm(staff));
  const [dirty, setDirty] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (open) {
      setForm(buildInitialForm(isEdit ? staff : null));
      setSection('basic');
      setDirty(false);
      setShowPin(false);
      setErrors({});
    }
  }, [open, isEdit, staff]);

  const designationsQuery = useQuery({
    queryKey: ['admin-staff-designations'],
    queryFn: () => restRequest('/api/v1/workforce/designations'),
    enabled: open,
  });

  const buQuery = useQuery({
    queryKey: ['admin-org-bus'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    enabled: open,
  });

  const citiesQuery = useQuery({
    queryKey: ['admin-org-cities', form.businessUnitId || 'all'],
    queryFn: () => {
      const qs = form.businessUnitId ? `?businessUnitId=${encodeURIComponent(form.businessUnitId)}` : '';
      return restRequest(`/api/v1/org/cities${qs}`);
    },
    enabled: open,
  });

  const zonesQuery = useQuery({
    queryKey: ['admin-org-zones', form.cityId || 'all'],
    queryFn: () => {
      const qs = form.cityId ? `?cityId=${encodeURIComponent(form.cityId)}` : '';
      return restRequest(`/api/v1/org/zones${qs}`);
    },
    enabled: open,
  });

  const designationOptions = useMemo(() => {
    const raw = designationsQuery.data?.designations || [];
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.map((d) => ({ value: d.id, label: d.name || d.id }));
    }
    return [
      { value: 'cleaner', label: 'Cleaner' },
      { value: 'supervisor', label: 'Supervisor' },
    ];
  }, [designationsQuery.data]);

  const businessUnits = buQuery.data?.businessUnits || [];
  const cities = citiesQuery.data?.cities || [];
  const zones = zonesQuery.data?.zones || [];

  const supervisorOptions = useMemo(() => {
    return allStaff
      .filter((s) => s.active && (s.isSupervisory || s.designationId === 'supervisor' || s.role === 'supervisor'))
      .filter((s) => !isEdit || String(s.dbId || s.id) !== String(staff?.dbId || staff?.id))
      .map((s) => ({ value: s.dbId || s.id, label: `${s.name} (${s.staffCode || s.id})` }));
  }, [allStaff, isEdit, staff]);

  const isSupervisor = form.designationId === 'supervisor';

  function updateField(key, value) {
    setDirty(true);
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'businessUnitId' && value !== prev.businessUnitId) {
        next.cityId = '';
        next.zoneId = '';
      }
      if (key === 'cityId' && value !== prev.cityId) {
        next.zoneId = '';
      }
      if (key === 'designationId' && value === 'supervisor') {
        next.can_dcc = false;
        next.can_car_wash = false;
        next.can_solar = false;
        next.can_detailing = false;
        next.reportsToId = '';
      }
      if (key === 'employmentStatus') {
        next.active = value === 'active' || value === 'training';
      }
      return next;
    });
  }

  function validateAll() {
    const nextErrors = {};
    if (!form.name.trim()) nextErrors.name = 'Full name is required.';
    const digits = form.phone.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      nextErrors.phone = 'Enter a valid 10-digit Indian mobile number.';
    }
    if (form.emergencyContactPhone.trim()) {
      const emgDigits = form.emergencyContactPhone.replace(/\D/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(emgDigits)) {
        nextErrors.emergencyContactPhone = 'Emergency phone must be a valid 10-digit mobile number.';
      }
    }
    if (form.salary.trim() !== '') {
      const parsedSalary = Number(form.salary);
      if (!Number.isFinite(parsedSalary) || parsedSalary < 0) {
        nextErrors.salary = 'Salary must be a non-negative number.';
      }
    }
    if (!isEdit) {
      if (!/^\d{4,6}$/.test(form.pin.trim())) {
        nextErrors.pin = 'Initial PIN must be 4 to 6 numeric digits.';
      } else if (form.pin.trim() !== form.confirmPin.trim()) {
        nextErrors.confirmPin = 'PIN and Confirm PIN do not match.';
      }
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      if (nextErrors.name || nextErrors.phone || nextErrors.emergencyContactPhone) {
        setSection('basic');
      } else if (nextErrors.pin || nextErrors.confirmPin) {
        setSection('role');
      } else if (nextErrors.salary) {
        setSection('work');
      }
      return false;
    }
    return true;
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const digits = form.phone.replace(/\D/g, '').slice(-10);
      const staffData = {
        name: form.name.trim(),
        phone: digits,
        active: form.active,
        status: form.active ? 'Active' : 'Inactive',
        employmentType: form.employmentType,
        employmentStatus: form.employmentStatus,
        joining_date: form.joiningDate || null,
        address: form.address.trim() || null,
        emergencyContactName: form.emergencyContactName.trim() || null,
        emergencyContactPhone: form.emergencyContactPhone.trim()
          ? form.emergencyContactPhone.replace(/\D/g, '').slice(-10)
          : null,
        emergencyContactRelation: form.emergencyContactRelation.trim() || null,
        designationId: form.designationId,
        reportsToId: isSupervisor ? null : (form.reportsToId || null),
        teamName: form.teamName.trim() || null,
        businessUnitId: form.businessUnitId || null,
        cityId: form.cityId || null,
        zoneId: form.zoneId || null,
        weeklyOff: form.weeklyOff || null,
        shiftStartTime: form.shiftStartTime || null,
        shiftEndTime: form.shiftEndTime || null,
        salary_amount: form.salary.trim() === '' ? null : Number(form.salary),
        can_dcc: isSupervisor ? false : Boolean(form.can_dcc),
        can_car_wash: isSupervisor ? false : Boolean(form.can_car_wash),
        can_solar: isSupervisor ? false : Boolean(form.can_solar),
        can_detailing: isSupervisor ? false : Boolean(form.can_detailing),
      };

      if (isEdit) {
        staffData.id = staff.dbId || staff.id;
        staffData.staffCode = staff.staffCode;
      } else {
        if (form.staffCode.trim()) {
          staffData.staffCode = form.staffCode.trim().toUpperCase();
        }
        staffData.pin = form.pin.trim();
      }

      if (form.aadharNumber.trim()) staffData.aadhar = form.aadharNumber.trim();
      if (form.panNumber.trim()) staffData.pan = form.panNumber.trim().toUpperCase();
      if (form.drivingLicenseNumber.trim()) staffData.drivingLicense = form.drivingLicenseNumber.trim().toUpperCase();
      if (form.aadharFile) staffData.aadharFile = form.aadharFile;
      if (form.aadhaarBackFile) staffData.aadhaarBackFile = form.aadhaarBackFile;
      if (form.panFile) staffData.panFile = form.panFile;
      if (form.drivingLicenseFile) staffData.drivingLicenseFile = form.drivingLicenseFile;
      if (form.bankPassbookFile) staffData.bankPassbookFile = form.bankPassbookFile;

      return restRequest('/api/v1/workforce/staff/save', { method: 'POST', body: { staffData } });
    },
    onSuccess: (res) => {
      toast.success(res?.message || (isEdit ? 'Staff profile updated.' : 'Staff member created.'));
      queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
      queryClient.invalidateQueries({ queryKey: ['admin-staff-hierarchy'] });
      queryClient.invalidateQueries({ queryKey: ['admin-staff-audit'] });
      setDirty(false);
      onSaved?.(res);
    },
    onError: (err) => {
      toast.error(err?.message || 'Failed to save staff member.');
    },
  });

  function handleSafeClose() {
    if (dirty && !saveMutation.isPending) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose?.();
  }

  function handleSubmit(e) {
    e?.preventDefault();
    if (!validateAll()) return;
    saveMutation.mutate();
  }

  const buLabel = businessUnits.find((b) => String(b.id) === String(form.businessUnitId))?.name || 'Unassigned';
  const cityLabel = cities.find((c) => String(c.id) === String(form.cityId))?.name || 'Unassigned';
  const zoneLabel = zones.find((z) => String(z.id) === String(form.zoneId))?.name || 'Unassigned';
  const desigLabel = designationOptions.find((d) => d.value === form.designationId)?.label || form.designationId;
  const supLabel = supervisorOptions.find((s) => String(s.value) === String(form.reportsToId))?.label || 'None';

  const sectionTabs = [
    { id: 'basic', label: '1. Basic Info' },
    { id: 'role', label: '2. Role & Access' },
    { id: 'capabilities', label: '3. Capabilities' },
    { id: 'assignment', label: '4. Assignment' },
    { id: 'work', label: '5. Work & KYC' },
    ...(!isEdit ? [{ id: 'review', label: '6. Review & Create' }] : []),
  ];

  return (
    <Dialog
      open={open}
      onClose={handleSafeClose}
      size="lg"
      title={isEdit ? `Edit Staff: ${staff?.name}` : 'Add New Staff Member'}
      subtitle={
        isEdit
          ? `${staff?.staffCode || staff?.id} · Update profile, capabilities, assignment, and employment settings`
          : 'Complete essential details to onboard a staff member with secure PIN authentication'
      }
      footer={
        <div className="w-full flex items-center justify-between gap-3">
          <div className="text-xs text-slate-500">
            {isEdit
              ? (dirty ? 'Unsaved changes' : 'All changes saved')
              : (dirty ? 'Draft — not yet created' : 'Fill required details to onboard')}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={handleSafeClose} disabled={saveMutation.isPending}>
              Cancel
            </Button>
            {!isEdit && section !== 'review' ? (
              <Button
                variant="primary"
                onClick={() => {
                  const idx = sectionTabs.findIndex((t) => t.id === section);
                  if (idx >= 0 && idx < sectionTabs.length - 1) {
                    setSection(sectionTabs[idx + 1].id);
                  }
                }}
              >
                Next Section
              </Button>
            ) : (
              <Button
                type="button"
                loading={saveMutation.isPending}
                onClick={handleSubmit}
              >
                {isEdit ? 'Save Changes' : 'Create Staff Member'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <Tabs activeId={section} onChange={setSection} tabs={sectionTabs} />

        {section === 'basic' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Full Name"
              required
              placeholder="e.g., Ramesh Kumar"
              value={form.name}
              error={errors.name}
              onChange={(e) => updateField('name', e.target.value)}
            />
            <Input
              label="Primary Mobile Number"
              required
              placeholder="10-digit Indian mobile"
              value={form.phone}
              error={errors.phone}
              onChange={(e) => updateField('phone', e.target.value)}
            />
            <DatePicker
              label="Joining Date (IST)"
              value={form.joiningDate}
              onChange={(val) => updateField('joiningDate', val)}
            />
            <Input
              label="Emergency Contact Name"
              placeholder="Optional contact person"
              value={form.emergencyContactName}
              onChange={(e) => updateField('emergencyContactName', e.target.value)}
            />
            <Input
              label="Emergency Contact Phone"
              placeholder="Optional 10-digit mobile"
              value={form.emergencyContactPhone}
              error={errors.emergencyContactPhone}
              onChange={(e) => updateField('emergencyContactPhone', e.target.value)}
            />
            <Input
              label="Emergency Contact Relation"
              placeholder="e.g., Spouse, Father, Brother"
              value={form.emergencyContactRelation}
              onChange={(e) => updateField('emergencyContactRelation', e.target.value)}
            />
            <Textarea
              label="Residential Address"
              className="md:col-span-2"
              placeholder="Street, locality, city..."
              value={form.address}
              onChange={(e) => updateField('address', e.target.value)}
            />
          </div>
        ) : null}

        {section === 'role' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select
                label="Designation / Staff Role"
                required
                value={form.designationId}
                options={designationOptions}
                onChange={(e) => updateField('designationId', e.target.value)}
              />
              <Input
                label="Staff ID / Employee Code"
                placeholder={isEdit ? '' : 'Auto-generated (e.g., STF05) if blank'}
                value={form.staffCode}
                disabled={isEdit}
                hint={
                  isEdit
                    ? 'Staff ID is immutable after onboarding to preserve audit & route history.'
                    : 'Leave blank to auto-assign next sequential code.'
                }
                onChange={(e) => updateField('staffCode', e.target.value.toUpperCase())}
              />
              <Select
                label="Employment Status"
                value={form.employmentStatus}
                options={EMPLOYMENT_STATUS_OPTIONS}
                onChange={(e) => updateField('employmentStatus', e.target.value)}
              />
              <Select
                label="Staff App Login Access"
                value={form.active ? 'active' : 'inactive'}
                options={[
                  { value: 'active', label: 'Enabled (Active)' },
                  { value: 'inactive', label: 'Disabled (Inactive)' },
                ]}
                onChange={(e) => updateField('active', e.target.value === 'active')}
              />
            </div>

            {!isEdit ? (
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">Initial Staff App PIN Setup</div>
                    <div className="text-[11px] text-slate-500">
                      Hashed immediately with scrypt. Never stored or returned in plaintext.
                    </div>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setShowPin((v) => !v)}>
                    {showPin ? 'Hide PIN' : 'Show PIN'}
                  </Button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <Input
                    label="Initial PIN (4–6 digits)"
                    required
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 4–6 digit PIN"
                    value={form.pin}
                    error={errors.pin}
                    onChange={(e) => updateField('pin', e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                  <Input
                    label="Confirm PIN"
                    required
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Re-enter PIN"
                    value={form.confirmPin}
                    error={errors.confirmPin}
                    onChange={(e) => updateField('confirmPin', e.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50/70 text-xs text-amber-900">
                <strong>PIN Security Policy:</strong> Existing PINs are never displayed or edited inline. Use the dedicated{' '}
                <strong>Reset PIN</strong> action in Staff Details (Superadmin only).
              </div>
            )}
          </div>
        ) : null}

        {section === 'capabilities' ? (
          <div className="space-y-4">
            {isSupervisor ? (
              <div className="p-3.5 rounded-2xl border border-blue-200 bg-blue-50 text-xs text-blue-900">
                Supervisors strictly supervise operations and cannot hold cleaning service capabilities.
              </div>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { key: 'can_dcc', title: 'Daily Car Cleaning (DCC)', desc: 'Eligible for recurring daily route stops' },
                { key: 'can_car_wash', title: 'Car Washing', desc: 'Eligible for on-demand & package washes' },
                { key: 'can_solar', title: 'Solar Panel Cleaning', desc: 'Eligible for solar AMC & cleaning jobs' },
                { key: 'can_detailing', title: 'Detailing', desc: 'Eligible for interior/exterior detailing jobs' },
              ].map((cap) => (
                <label
                  key={cap.key}
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-colors cursor-pointer ${
                    form[cap.key] ? 'border-blue-500 bg-blue-50/50' : 'border-slate-200 bg-white'
                  } ${isSupervisor ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                    disabled={isSupervisor}
                    checked={Boolean(form[cap.key])}
                    onChange={(e) => updateField(cap.key, e.target.checked)}
                  />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{cap.title}</div>
                    <div className="text-xs text-slate-500">{cap.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {section === 'assignment' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Business Unit"
              value={form.businessUnitId}
              options={[
                { value: '', label: buQuery.isLoading ? 'Loading Business Units...' : 'Unassigned / Org Default' },
                ...businessUnits.map((b) => ({ value: b.id, label: `${b.name}${b.code ? ` (${b.code})` : ''}` })),
              ]}
              onChange={(e) => updateField('businessUnitId', e.target.value)}
            />
            <Select
              label="City"
              value={form.cityId}
              options={[
                { value: '', label: citiesQuery.isLoading ? 'Loading Cities...' : 'Unassigned City' },
                ...cities.map((c) => ({ value: c.id, label: c.name })),
              ]}
              onChange={(e) => updateField('cityId', e.target.value)}
            />
            <Select
              label="Zone"
              value={form.zoneId}
              options={[
                { value: '', label: zonesQuery.isLoading ? 'Loading Zones...' : 'Unassigned Zone' },
                ...zones.map((z) => ({ value: z.id, label: z.name })),
              ]}
              onChange={(e) => updateField('zoneId', e.target.value)}
            />
            <Select
              label="Reporting Supervisor"
              disabled={isSupervisor}
              value={form.reportsToId}
              options={[
                { value: '', label: isSupervisor ? 'Top-level Supervisor' : 'No Supervisor Assigned' },
                ...supervisorOptions,
              ]}
              onChange={(e) => updateField('reportsToId', e.target.value)}
            />
            <Input
              label="Team Name (Optional)"
              placeholder="e.g., Morning Route Alpha"
              value={form.teamName}
              onChange={(e) => updateField('teamName', e.target.value)}
            />
          </div>
        ) : null}

        {section === 'work' ? (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select
                label="Employment Type"
                value={form.employmentType}
                options={EMPLOYMENT_TYPE_OPTIONS}
                onChange={(e) => updateField('employmentType', e.target.value)}
              />
              <Select
                label="Weekly Off"
                value={form.weeklyOff}
                options={WEEKLY_OFF_OPTIONS}
                onChange={(e) => updateField('weeklyOff', e.target.value)}
              />
              <Input
                label="Shift Start (IST)"
                type="time"
                value={form.shiftStartTime}
                onChange={(e) => updateField('shiftStartTime', e.target.value)}
              />
              <Input
                label="Shift End (IST)"
                type="time"
                value={form.shiftEndTime}
                onChange={(e) => updateField('shiftEndTime', e.target.value)}
              />
              <Input
                label="Current Monthly Salary (₹)"
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g., 14000"
                value={form.salary}
                error={errors.salary}
                onChange={(e) => updateField('salary', e.target.value)}
              />
            </div>

            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Private KYC Documents (Optional — Not an Onboarding Blocker)
                </div>
                <div className="text-[11px] text-slate-500">
                  You may skip this and upload documents later from Staff Profile → Documents. Stored privately (never public URLs). JPEG, PNG, WEBP, PDF (max 5 MB).
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Input
                    label="Aadhaar Number"
                    placeholder={isEdit && staff?.aadharMasked ? `Saved: ${staff.aadharMasked}` : '12-digit Aadhaar'}
                    value={form.aadharNumber}
                    onChange={(e) => updateField('aadharNumber', e.target.value)}
                  />
                  <KycFileDropBox
                    label="Upload Aadhaar Front"
                    value={form.aadharFile}
                    existingMeta={isEdit ? staff?.kycFiles?.aadhaarFront : null}
                    onSelectFile={(payload) => updateField('aadharFile', payload)}
                    onError={(msg) => toast.error(msg)}
                    disabled={saveMutation.isPending}
                  />
                </div>
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700">Aadhaar Card (Back)</div>
                  <KycFileDropBox
                    label="Upload Aadhaar Back"
                    value={form.aadhaarBackFile}
                    existingMeta={isEdit ? staff?.kycFiles?.aadhaarBack : null}
                    onSelectFile={(payload) => updateField('aadhaarBackFile', payload)}
                    onError={(msg) => toast.error(msg)}
                    disabled={saveMutation.isPending}
                  />
                </div>
                <div className="space-y-2">
                  <Input
                    label="PAN Number"
                    placeholder={isEdit && staff?.panMasked ? `Saved: ${staff.panMasked}` : '10-char PAN'}
                    value={form.panNumber}
                    onChange={(e) => updateField('panNumber', e.target.value.toUpperCase())}
                  />
                  <KycFileDropBox
                    label="Upload PAN Card"
                    value={form.panFile}
                    existingMeta={isEdit ? staff?.kycFiles?.panCard : null}
                    onSelectFile={(payload) => updateField('panFile', payload)}
                    onError={(msg) => toast.error(msg)}
                    disabled={saveMutation.isPending}
                  />
                </div>
                <div className="space-y-2">
                  <Input
                    label="Driving License"
                    placeholder={isEdit && staff?.drivingLicenseMasked ? `Saved: ${staff.drivingLicenseMasked}` : 'DL Number'}
                    value={form.drivingLicenseNumber}
                    onChange={(e) => updateField('drivingLicenseNumber', e.target.value.toUpperCase())}
                  />
                  <KycFileDropBox
                    label="Upload Driving License"
                    value={form.drivingLicenseFile}
                    existingMeta={isEdit ? staff?.kycFiles?.drivingLicense : null}
                    onSelectFile={(payload) => updateField('drivingLicenseFile', payload)}
                    onError={(msg) => toast.error(msg)}
                    disabled={saveMutation.isPending}
                  />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <div className="text-xs font-medium text-slate-700">Bank Passbook / Cancelled Cheque</div>
                  <KycFileDropBox
                    label="Upload Bank Passbook"
                    value={form.bankPassbookFile}
                    existingMeta={isEdit ? staff?.kycFiles?.bankPassbook : null}
                    onSelectFile={(payload) => updateField('bankPassbookFile', payload)}
                    onError={(msg) => toast.error(msg)}
                    disabled={saveMutation.isPending}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {section === 'review' && !isEdit ? (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div><span className="text-slate-500">Full Name:</span> <strong className="text-slate-900">{form.name || '—'}</strong></div>
              <div><span className="text-slate-500">Mobile:</span> <strong className="text-slate-900">{form.phone || '—'}</strong></div>
              <div><span className="text-slate-500">Staff Code:</span> <strong className="text-slate-900">{form.staffCode || 'Auto-assigned'}</strong></div>
              <div><span className="text-slate-500">Designation:</span> <strong className="text-slate-900">{desigLabel}</strong></div>
              <div><span className="text-slate-500">PIN:</span> <strong className="text-slate-900">{form.pin ? '•••••• (Configured)' : 'Missing'}</strong></div>
              <div><span className="text-slate-500">Status:</span> <StatusBadge label={form.active ? 'Active' : 'Inactive'} tone={form.active ? 'success' : 'neutral'} /></div>
              <div><span className="text-slate-500">Business Unit:</span> <strong className="text-slate-900">{buLabel}</strong></div>
              <div><span className="text-slate-500">City / Zone:</span> <strong className="text-slate-900">{cityLabel} / {zoneLabel}</strong></div>
              <div><span className="text-slate-500">Supervisor:</span> <strong className="text-slate-900">{supLabel}</strong></div>
              <div><span className="text-slate-500">Employment:</span> <strong className="text-slate-900">{form.employmentType} · {form.weeklyOff || 'No weekly off'}</strong></div>
              <div><span className="text-slate-500">Current Salary:</span> <strong className="text-slate-900">{form.salary.trim() ? `₹${Number(form.salary).toLocaleString('en-IN')}/mo` : 'Not set'}</strong></div>
              <div className="sm:col-span-2">
                <span className="text-slate-500">Capabilities:</span>{' '}
                <strong className="text-slate-900">
                  {[
                    form.can_dcc && 'DCC',
                    form.can_car_wash && 'Car Wash',
                    form.can_solar && 'Solar',
                    form.can_detailing && 'Detailing',
                  ].filter(Boolean).join(', ') || 'None'}
                </strong>
              </div>
            </div>
          </div>
        ) : null}
      </form>
      <Dialog
        open={discardConfirmOpen}
        onClose={() => setDiscardConfirmOpen(false)}
        title="Discard Unsaved Changes?"
        subtitle="Any edits you made to this staff profile will be lost."
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDiscardConfirmOpen(false)}>Keep Editing</Button>
            <Button
              variant="danger"
              onClick={() => {
                setDiscardConfirmOpen(false);
                setDirty(false);
                onClose?.();
              }}
            >
              Discard Changes
            </Button>
          </div>
        }
      >
        <p className="text-sm text-slate-700">Are you sure you want to close without saving?</p>
      </Dialog>
    </Dialog>
  );
}
