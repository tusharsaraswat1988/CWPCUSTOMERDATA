import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import {
  AppIcon,
  Button,
  Card,
  Dialog,
  IssueCountIndicator,
  IssueIndicator,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstDateTimeCompact } from '../lib/dateTime';
import {
  formatActivityLabel,
  formatDisplayCustomerCode,
  formatIndianPhone,
  formatTruthfulLocationHeading,
  getCustomerStatusMeta,
  getTelHref,
  getWhatsAppHref,
  normalizeServiceOutcome,
} from '../lib/customerDisplay';
import { CustomerGstPanel } from '../components/CustomerGstPanel';
import {
  DEFAULT_SOLAR_PANEL_WATTS,
  formatSolarPanelsLabel,
  resolveSolarPanelInfo,
} from '../lib/serviceClassification';
import {
  EntitlementAssignDialog,
  getEntitlementKindMeta,
  getTodayIstYmd,
  groupEntitlementsByPackage,
  toIstYmd,
} from '../components/EntitlementAssignDialog';
import { EntitlementExceptionDialog } from '../components/EntitlementExceptionDialog';
import { SharedContractAssetsDialog } from '../components/SharedContractAssetsDialog';
import {
  CustomerAddressForm,
  createEmptyAddressDraft,
  draftToLocationPayload,
  formatStructuredAddressLines,
  locationRecordToDraft,
  validateAddressDraft,
} from '../components/CustomerAddressForm';
import {
  QuickAddVehicleModal,
  QuickLogServiceModal,

} from './CustomerQuickModals';

function fmtDate(val) {
  return formatIstDateDisplay(val);
}

function fmtDateTime(val) {
  return formatIstDateTimeCompact(val);
}

function fmtMoney(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function safeIsoDay(val) {
  if (!val) return '';
  return toIstYmd(val) || String(val).slice(0, 10);
}

/**
 * Contextual Customer Detail Panel:
 * - On desktop: persistent right-side split-view panel (~38% width)
 * - On mobile/tablet: responsive full-height drawer overlay
 * Displays ONLY authoritative backend data — zero fabricated metrics or schedules.
 */
export function CustomerDetailPanel({
  customerSummary,
  initialTab = 'overview',
  canWrite = false,
  canDeleteAsset = false,
  canViewFinance = false,
  canViewContracts = false,
  canBook = false,
  onClose,
  onEditCustomer,
  onArchiveCustomer,
  onAssignJob,
  onProfileMutated,
  bookingRefreshVersion = 0,
  hideCloseButton = false,
  isSuspended = false,
}) {
  const [, navigate] = useLocation();
  const toast = useToast();
  const bodyScrollRef = useRef(null);
  const savedScrollTopRef = useRef(0);

  // Preserve & restore Customer 360 scroll position when booking dialog suspends/closes
  useEffect(() => {
    const el = bodyScrollRef.current;
    if (isSuspended) {
      if (el) savedScrollTopRef.current = el.scrollTop;
    } else if (el && savedScrollTopRef.current > 0) {
      requestAnimationFrame(() => {
        if (bodyScrollRef.current) bodyScrollRef.current.scrollTop = savedScrollTopRef.current;
      });
    }
  }, [isSuspended]);

  const customerId = customerSummary?.id || null;
  const [activeTab, setActiveTab] = useState(initialTab || 'overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState(null);
  const [expandedVehicleId, setExpandedVehicleId] = useState(null);

  // Lazy secondary data states
  const [entitlementData, setEntitlementData] = useState({ loaded: false, loading: false, entitlements: [], consumables: [], error: '' });
  const [contractData, setContractData] = useState({ loaded: false, loading: false, contracts: [], error: '' });
  const [financeData, setFinanceData] = useState({ loaded: false, loading: false, summary: null, error: '' });
  const [auditData, setAuditData] = useState({ loaded: false, loading: false, logs: [], error: '' });

  // Modals
  const [vehModal, setVehModal] = useState({ open: false, editing: null });
  const [logModalOpen, setLogModalOpen] = useState(false);

  const [locModal, setLocModal] = useState({
    open: false,
    editing: null,
    draft: createEmptyAddressDraft(),
    showErrors: false,
    saving: false,
    error: '',
  });
  const [solarModal, setSolarModal] = useState({ open: false, editing: null, locationId: '', siteLabel: '', panelCount: '', kwLoad: '', notes: '', saving: false, error: '' });
  const [deleteConfirm, setDeleteConfirm] = useState({ open: false, kind: '', item: null, deleting: false, error: '' });
  const [assignEntModal, setAssignEntModal] = useState({ open: false, account: null });
  const [exceptionModal, setExceptionModal] = useState({ open: false, entitlement: null });
  const [sharedAssetsModal, setSharedAssetsModal] = useState({ open: false, contract: null });
  const [plansView, setPlansView] = useState('current');
  const [expandedPkgKeys, setExpandedPkgKeys] = useState(() => new Set());
  const [ledgerModal, setLedgerModal] = useState({ open: false, account: null, loading: false, entries: [], error: '' });

  const loadProfile = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    setError('');
    try {
      const res = await restRequest(`/api/v1/crm/customers/${encodeURIComponent(customerId)}/profile`);
      if (!res || res.success === false || !res.profile) {
        throw new Error(res?.error || 'Failed to load customer profile.');
      }
      setProfile(res.profile);
    } catch (err) {
      setError(err.message || 'Failed to load customer profile.');
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    if (!customerId) {
      setProfile(null);
      return;
    }
    setActiveTab(initialTab || 'overview');
    setExpandedVehicleId(null);
    setEntitlementData({ loaded: false, loading: false, entitlements: [], consumables: [], error: '' });
    setContractData({ loaded: false, loading: false, contracts: [], error: '' });
    setFinanceData({ loaded: false, loading: false, summary: null, error: '' });
    setAuditData({ loaded: false, loading: false, logs: [], error: '' });
    loadProfile();
  }, [customerId, initialTab, loadProfile]);

  const refreshEntitlements = useCallback(async () => {
    if (!customerId) return;
    setEntitlementData((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const res = await restRequest(`/api/v1/catalogue/entitlements/customer/${encodeURIComponent(customerId)}`);
      setEntitlementData({
        loaded: true,
        loading: false,
        entitlements: res?.entitlements || [],
        consumables: res?.consumables || [],
        error: '',
      });
    } catch (err) {
      setEntitlementData({ loaded: true, loading: false, entitlements: [], consumables: [], error: err.message || 'Unable to load entitlements.' });
    }
  }, [customerId]);

  useEffect(() => {
    if (!bookingRefreshVersion || !customerId) return;
    setEntitlementData((p) => ({ ...p, loaded: false }));
    setContractData((p) => ({ ...p, loaded: false }));
    setFinanceData((p) => ({ ...p, loaded: false }));
    setAuditData((p) => ({ ...p, loaded: false }));
    loadProfile();
  }, [bookingRefreshVersion, customerId, loadProfile]);

  // Lazy load secondary tabs + audit feed for overview Recent Activity
  useEffect(() => {
    if (!customerId) return;
    if ((activeTab === 'plans' || activeTab === 'overview') && !entitlementData.loaded && !entitlementData.loading) {
      refreshEntitlements();
    }
    if ((activeTab === 'plans' || activeTab === 'overview') && canViewContracts && !contractData.loaded && !contractData.loading) {
      setContractData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/contracts?customerId=${encodeURIComponent(customerId)}`)
        .then((res) => {
          setContractData({ loaded: true, loading: false, contracts: res?.contracts || [], error: '' });
        })
        .catch((err) => {
          setContractData({ loaded: true, loading: false, contracts: profile?.contracts || [], error: err.message || 'Unable to load contracts.' });
        });
    }
    if ((activeTab === 'financial' || activeTab === 'overview') && canViewFinance && !financeData.loaded && !financeData.loading) {
      setFinanceData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/finance/customer/${encodeURIComponent(customerId)}/summary`)
        .then((res) => {
          setFinanceData({ loaded: true, loading: false, summary: res || null, error: '' });
        })
        .catch((err) => {
          setFinanceData({ loaded: true, loading: false, summary: null, error: err.message || 'Unable to load financial summary.' });
        });
    }
    if ((activeTab === 'audit' || activeTab === 'overview') && !auditData.loaded && !auditData.loading) {
      setAuditData((prev) => ({ ...prev, loading: true, error: '' }));
      restRequest(`/api/v1/org/audit-logs?entityType=customer&entityId=${encodeURIComponent(customerId)}&limit=25`)
        .then((res) => {
          const rows = Array.isArray(res?.logs) ? res.logs : (Array.isArray(res) ? res : []);
          setAuditData({ loaded: true, loading: false, logs: rows, error: '' });
        })
        .catch((err) => {
          setAuditData({ loaded: true, loading: false, logs: [], error: err.message || 'Unable to load audit history.' });
        });
    }
  }, [
    customerId,
    activeTab,
    canViewContracts,
    canViewFinance,
    entitlementData.loaded,
    entitlementData.loading,
    contractData.loaded,
    contractData.loading,
    financeData.loaded,
    financeData.loading,
    auditData.loaded,
    auditData.loading,
    profile?.contracts,
    refreshEntitlements,
  ]);

  const customer = profile?.customer || customerSummary || {};
  const addresses = useMemo(() => (Array.isArray(profile?.addresses) ? profile.addresses : []), [profile?.addresses]);
  const vehicles = useMemo(() => (Array.isArray(profile?.vehicles) ? profile.vehicles : []), [profile?.vehicles]);
  const solars = useMemo(() => (Array.isArray(profile?.solarInstallations) ? profile.solarInstallations : []), [profile?.solarInstallations]);
  const bookings = useMemo(() => (Array.isArray(profile?.bookings) ? profile.bookings : []), [profile?.bookings]);
  const serviceJobs = useMemo(() => (Array.isArray(profile?.serviceJobs) ? profile.serviceJobs : []), [profile?.serviceJobs]);
  const workOccurrences = useMemo(() => (Array.isArray(profile?.workOccurrences) ? profile.workOccurrences : []), [profile?.workOccurrences]);
  const contracts = contractData.loaded ? contractData.contracts : (Array.isArray(profile?.contracts) ? profile.contracts : []);

  const primaryAddress = addresses.find((a) => a.is_primary) || addresses[0] || null;
  const addressById = useMemo(() => {
    const m = new Map();
    for (const a of addresses) m.set(String(a.id), a);
    return m;
  }, [addresses]);

  const statusMeta = getCustomerStatusMeta(customer);
  const displayCode = formatDisplayCustomerCode(customer.customer_code || customer.customerCode, customer.phone || customer.customerNumber);
  const phoneRaw = customer.phone || customer.customerNumber || '';
  const telHref = getTelHref(phoneRaw);
  const waHref = getWhatsAppHref(phoneRaw);
  const locationHeading = formatTruthfulLocationHeading({
    ...customerSummary,
    ...customer,
    locations: addresses,
  });

  const activeBookings = useMemo(
    () => bookings.filter((b) => String(b.status || '').toLowerCase() === 'active'),
    [bookings]
  );
  const activeContracts = useMemo(
    () => contracts.filter((c) => String(c.status || '').toLowerCase() === 'active'),
    [contracts]
  );
  const upcomingRenewalContracts = useMemo(
    () => contracts.filter((c) => String(c.status || '').toLowerCase() === 'renewal_pending'),
    [contracts]
  );

  const allScheduledVisits = useMemo(() => {
    const sjRows = serviceJobs.map((j) => ({
      ...j,
      _kind: 'service_job',
      _statusNorm: String(j.status || '').toLowerCase(),
      _title: j.service_name_snapshot || j.service_name || j.service_type || 'Service Visit',
    }));
    const woRows = workOccurrences.map((wo) => ({
      ...wo,
      _kind: 'solar_visit',
      status: wo.work_status || 'unassigned',
      _statusNorm: String(wo.work_status || 'unassigned').toLowerCase(),
      _title: `${wo.package_name || 'Solar AMC'} — Visit #${wo.contract_visit_number || 1}`,
    }));
    return [...sjRows, ...woRows];
  }, [serviceJobs, workOccurrences]);

  const openServiceJobs = useMemo(
    () =>
      allScheduledVisits.filter((j) =>
        ['pending', 'requested', 'booked', 'assigned', 'unassigned', 'rescheduled', 'scheduled', 'enrolled', 'in_progress'].includes(
          j._statusNorm
        )
      ),
    [allScheduledVisits]
  );

  const hasAddress = addresses.length > 0;
  const totalAssets = vehicles.length + solars.length;
  const hasAsset = totalAssets > 0;

  const canShowAssignJob = canBook && hasAddress && hasAsset;
  const canShowLogService = (canBook || canWrite) && openServiceJobs.length > 0;
  const canShowPlanAction = canBook && !!onAssignJob && hasAddress && hasAsset;
  const hasSetupGap = !hasAddress || !hasAsset;
  const activeCategories = useMemo(() => {
    const set = new Set();
    if (customerSummary?.serviceCategory && customerSummary.serviceCategory !== 'None') {
      set.add(customerSummary.serviceCategory);
    }
    for (const b of activeBookings) {
      if (b.asset_type === 'solar') set.add('Solar Panel Cleaning');
      else if (b.service_category === 'dcc' || b.frequency === 'daily') set.add('Daily Car Cleaning');
      else if (b.service_category === 'detailing') set.add('Detailing');
      else if (b.service_category === 'car_wash') set.add('Car Washing');
    }
    for (const c of activeContracts) {
      if (c.contract_type === 'solar_amc') set.add('Solar AMC');
      else if (c.contract_type === 'dcc') set.add('Daily Car Cleaning');
    }
    return Array.from(set);
  }, [customerSummary?.serviceCategory, activeBookings, activeContracts]);

  // Real next scheduled service across both service_jobs and Solar AMC work_occurrences (NEVER fabricated)
  const todayIst = getTodayIstYmd();
  const nextScheduledJob = useMemo(() => {
    return openServiceJobs
      .filter((j) => j.scheduled_date && safeIsoDay(j.scheduled_date) >= todayIst)
      .sort((a, b) => safeIsoDay(a.scheduled_date).localeCompare(safeIsoDay(b.scheduled_date)) || String(a.scheduled_time || '23:59').localeCompare(String(b.scheduled_time || '23:59')))[0] || null;
  }, [openServiceJobs, todayIst]);

  // Authoritative progress rows ONLY when backend provides real total & consumed/remaining
  const authoritativeProgress = useMemo(() => {
    const rows = [];
    for (const ea of entitlementData.entitlements || []) {
      const total = Number(ea.purchased_qty || 0);
      const consumed = Number(ea.consumed_qty || 0);
      if (total > 0 && String(ea.status || '').toLowerCase() === 'active') {
        rows.push({
          id: `ent-${ea.id}`,
          label: ea.service_name || ea.package_name || 'Package Service',
          completed: consumed,
          expected: total,
          remaining: Math.max(0, Number(ea.remaining_qty ?? (total - consumed))),
          status: ea.status,
        });
      }
    }
    if (rows.length === 0) {
      for (const b of activeBookings) {
        const total = Number(b.total_count ?? 0);
        if (total > 0) {
          const rem = Number(b.remaining_count ?? 0);
          rows.push({
            id: `bk-${b.id}`,
            label: b.package_name || b.service_type || 'Active Plan',
            completed: Math.max(0, total - rem),
            expected: total,
            remaining: Math.max(0, rem),
            status: b.status,
          });
        }
      }
    }
    return rows;
  }, [entitlementData.entitlements, activeBookings]);

  // Recent Activity feed strictly from real backend sources (IST)
  const recentActivity = useMemo(() => {
    const items = [];
    for (const j of allScheduledVisits.slice(0, 6)) {
      const outcome = normalizeServiceOutcome(j.status);
      items.push({
        id: `${j._kind}-${j.id}`,
        ts: j.completed_at || j.verified_at || j.updated_at || j.scheduled_date || j.created_at,
        label: `${outcome.label}: ${j._title}`,
        meta: j.assigned_staff_name || j.staff_name || (j.assigned_staff_id ? 'Assigned' : 'Unassigned'),
        tone: outcome.tone,
      });
    }
    for (const b of bookings.slice(0, 4)) {
      items.push({
        id: `bk-${b.id}`,
        ts: b.created_at || b.start_date,
        label: `Booking: ${b.package_name || b.service_name || b.service_type || b.booking_mode || 'Service Booking'}`,
        meta: b.registration_no ? `Vehicle ${b.registration_no}` : (b.panel_count ? `Solar (${b.panel_count} panels)` : ''),
        tone: statusToneFor(b.status),
      });
    }
    for (const log of (auditData.logs || []).slice(0, 6)) {
      items.push({
        id: `audit-${log.id}`,
        ts: log.changed_at || log.created_at,
        label: formatActivityLabel(log.action),
        meta: log.changed_by || '',
        tone: 'neutral',
      });
    }
    return items
      .filter((it) => it.ts)
      .sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime())
      .slice(0, 10);
  }, [allScheduledVisits, bookings, auditData.logs]);

  const groupedPackages = groupEntitlementsByPackage(entitlementData.entitlements);

  // Build unified commercial package cards keyed by canonical purchase/contract identity
  // (NEVER merges unrelated purchases sharing a name or calendar month, and NEVER duplicates DCC Gold!)
  const unifiedPackages = useMemo(() => {
    const contractById = new Map((contracts || []).map((c) => [String(c.id), c]));
    const byKey = new Map();

    for (const ea of entitlementData.entitlements || []) {
      const cId = ea.contract_id ? String(ea.contract_id) : null;
      const key = cId
        ? `contract:${cId}`
        : (ea.purchase_snapshot_id ? `snap:${ea.purchase_snapshot_id}` : `ref:${ea.sale_reference || ea.id}`);
      const linkedContract = cId ? contractById.get(cId) : null;
      if (!byKey.has(key)) {
        const contractAssets = Array.isArray(linkedContract?.contract_assets) && linkedContract.contract_assets.length > 0
          ? linkedContract.contract_assets
          : [];
        const assetLabels = contractAssets.length > 0
          ? contractAssets.map((a) => a.registration_no || a.car_model || 'Vehicle')
          : (ea.vehicle_registration_no ? [ea.vehicle_registration_no] : []);
        byKey.set(key, {
          key,
          contractId: cId,
          contractNumber: linkedContract?.contract_number || ea.contract_number || null,
          contractStatus: linkedContract?.status ? String(linkedContract.status).toLowerCase() : null,
          packageName: linkedContract?.package_name || ea.package_name || ea.snapshot_package_name || ea.service_name || 'Package',
          validFrom: toIstYmd(linkedContract?.start_date || ea.valid_from) || null,
          validTo: toIstYmd(linkedContract?.end_date || ea.valid_to || ea.valid_until) || null,
          purchasedAt: ea.snapshot_purchased_at || ea.purchased_at || linkedContract?.created_at || ea.created_at || null,
          cycleNumber: Number(linkedContract?.cycle_number || ea.cycle_number || 1),
          assetSharingMode: linkedContract?.asset_sharing_mode || 'single',
          dailySlotCount: Number(linkedContract?.daily_slot_count || 1),
          rotationPolicy: linkedContract?.rotation_policy || 'none',
          assetLabels,
          assignedStaffName: linkedContract?.assigned_staff_name || null,
          routeName: linkedContract?.route_name || null,
          serviceFrequency: linkedContract?.service_frequency || null,
          items: [],
        });
      }
      const card = byKey.get(key);
      if (ea.vehicle_registration_no && !card.assetLabels.includes(ea.vehicle_registration_no)) {
        card.assetLabels.push(ea.vehicle_registration_no);
      }
      const f = toIstYmd(ea.valid_from);
      const t = toIstYmd(ea.valid_to || ea.valid_until);
      if (f && (!card.validFrom || f < card.validFrom)) card.validFrom = f;
      if (t && (!card.validTo || t > card.validTo)) card.validTo = t;
      card.items.push(ea);
    }

    // Include any contracts that have NO entitlement accounts yet (e.g., upcoming renewal_pending cycles)
    for (const c of contracts || []) {
      const key = `contract:${c.id}`;
      if (byKey.has(key)) continue;
      const contractAssets = Array.isArray(c.contract_assets) && c.contract_assets.length > 0
        ? c.contract_assets
        : [];
      byKey.set(key, {
        key,
        contractId: String(c.id),
        contractNumber: c.contract_number || null,
        contractStatus: String(c.status || '').toLowerCase(),
        packageName: c.package_name || c.plan_name || (c.contract_type === 'solar_amc' ? 'Solar AMC' : 'DCC Plan'),
        validFrom: toIstYmd(c.start_date) || null,
        validTo: toIstYmd(c.end_date) || null,
        purchasedAt: c.created_at || null,
        cycleNumber: Number(c.cycle_number || 1),
        assetSharingMode: c.asset_sharing_mode || 'single',
        dailySlotCount: Number(c.daily_slot_count || 1),
        rotationPolicy: c.rotation_policy || 'none',
        assetLabels: contractAssets.map((a) => a.registration_no || a.car_model || 'Vehicle'),
        assignedStaffName: c.assigned_staff_name || null,
        routeName: c.route_name || null,
        serviceFrequency: c.service_frequency || null,
        items: [],
      });
    }

    return Array.from(byKey.values()).map((card) => {
      const st = card.contractStatus;
      const itemStatuses = card.items.map((i) => String(i.status || '').toLowerCase());
      const isFuture = Boolean(card.validFrom && card.validFrom > todayIst);
      const isPast = Boolean(card.validTo && card.validTo < todayIst);

      let lifecycleBucket = 'current';
      let displayStatus = 'active';

      if (st === 'renewal_pending' || (isFuture && st !== 'cancelled')) {
        lifecycleBucket = 'upcoming';
        displayStatus = st === 'renewal_pending' ? 'renewal_scheduled' : 'upcoming';
      } else if (['expired', 'renewed', 'completed', 'cancelled'].includes(st)) {
        lifecycleBucket = 'history';
        displayStatus = st;
      } else if (isPast && !itemStatuses.includes('active')) {
        lifecycleBucket = 'history';
        displayStatus = 'expired';
      } else if (card.items.length > 0 && !itemStatuses.includes('active')) {
        lifecycleBucket = 'history';
        displayStatus = itemStatuses.includes('expired') ? 'expired' : (itemStatuses[0] || 'expired');
      }

      const periodLabel = card.validFrom
        ? new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(`${card.validFrom}T12:00:00+05:30`))
        : 'Earlier';

      return { ...card, lifecycleBucket, displayStatus, periodLabel };
    }).sort((a, b) => String(b.validFrom || b.purchasedAt || '').localeCompare(String(a.validFrom || a.purchasedAt || '')));
  }, [entitlementData.entitlements, contracts, todayIst]);

  const currentPackages = useMemo(() => unifiedPackages.filter((p) => p.lifecycleBucket === 'current'), [unifiedPackages]);
  const upcomingPackages = useMemo(() => unifiedPackages.filter((p) => p.lifecycleBucket === 'upcoming'), [unifiedPackages]);
  const historyPackages = useMemo(() => unifiedPackages.filter((p) => p.lifecycleBucket === 'history'), [unifiedPackages]);
  const historyByPeriod = useMemo(() => {
    const groups = new Map();
    for (const pkg of historyPackages) {
      const k = pkg.periodLabel || 'Earlier';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(pkg);
    }
    return Array.from(groups.entries());
  }, [historyPackages]);

  const overdueVisits = openServiceJobs.filter(j => j.scheduled_date && safeIsoDay(j.scheduled_date) < todayIst && j._statusNorm !== 'in_progress');
  const unassignedVisits = openServiceJobs.filter(j => !j.assigned_staff_id && !j.assigned_staff_name && !j.staff_name && ['pending','requested','booked','scheduled','unassigned'].includes(j._statusNorm));
  const expiringBookings = activeBookings.filter(b => b.end_date && safeIsoDay(b.end_date) >= todayIst && (Date.parse(safeIsoDay(b.end_date)) - Date.parse(todayIst)) / 86400000 <= 7);

  // Strictly count genuinely ACTIVE periods only (upcoming renewals are shown separately!)
  const activeCommercialCount = currentPackages.length;
  const tabs = [
    { id: 'overview', label: 'Overview', icon: 'person' },
    { id: 'assets', label: 'Assets', icon: 'directions_car', badge: totalAssets || null },
    { id: 'locations', label: 'Locations', icon: 'location_on', badge: addresses.length || null },
    { id: 'plans', label: 'Packages & Services', icon: 'loyalty', badge: activeCommercialCount || null },
    { id: 'history', label: 'Bookings & visits', icon: 'history', badge: (bookings.length + allScheduledVisits.length) || null },
    ...(canViewFinance ? [{ id: 'financial', label: 'Financials', icon: 'account_balance_wallet' }] : []),
    { id: 'audit', label: 'Audit', icon: 'fact_check' },
  ];

  // Location Save
  const openAddLocation = () => setLocModal({
    open: true,
    editing: null,
    draft: createEmptyAddressDraft({
      identityPreset: addresses.length === 0 ? 'Home' : 'Office',
      addressType: addresses.length === 0 ? 'house' : 'commercial',
      isPrimary: addresses.length === 0,
    }),
    showErrors: false,
    saving: false,
    error: '',
  });
  const openEditLocation = (loc) => setLocModal({
    open: true,
    editing: loc,
    draft: locationRecordToDraft(loc),
    showErrors: false,
    saving: false,
    error: '',
  });

  const handleSaveLocation = async (e) => {
    e.preventDefault();
    if (locModal.saving) return;
    const errs = validateAddressDraft(locModal.draft);
    if (Object.keys(errs).length > 0) {
      setLocModal((p) => ({ ...p, showErrors: true, error: Object.values(errs)[0] }));
      return;
    }
    setLocModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      const res = await restRequest('/api/v1/crm/locations', {
        method: 'POST',
        body: {
          location: draftToLocationPayload(locModal.draft, {
            id: locModal.editing?.id || undefined,
            customerId,
          }),
        },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to save location.');
      toast.success(locModal.editing ? 'Location updated' : 'Location added');
      setLocModal((p) => ({ ...p, open: false, saving: false }));
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setLocModal((p) => ({ ...p, saving: false, error: err.message || 'Failed to save location.' }));
    }
  };

  const handleSetPrimaryLocation = async (loc) => {
    try {
      const res = await restRequest('/api/v1/crm/locations', {
        method: 'POST',
        body: { location: { id: loc.id, customerId, isPrimary: true } },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to set primary location.');
      toast.success(`${loc.label || 'Location'} set as primary`);
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      toast.error(err.message || 'Could not set primary location.');
    }
  };

  // Solar Save
  const openAddSolar = () => {
    const defaultLoc = primaryAddress?.id || '';
    setSolarModal({ open: true, editing: null, locationId: defaultLoc, siteLabel: '', panelCount: '', kwLoad: '', notes: '', saving: false, error: '' });
  };
  const openEditSolar = (s) => setSolarModal({
    open: true,
    editing: s,
    locationId: s.location_id || primaryAddress?.id || '',
    siteLabel: s.site_label || '',
    panelCount: String(s.panel_count || ''),
    kwLoad: s.kw_load !== null && s.kw_load !== undefined ? String(s.kw_load) : '',
    notes: s.notes || '',
    saving: false,
    error: '',
  });
  const handleSaveSolar = async (e) => {
    e.preventDefault();
    if (!solarModal.locationId) {
      setSolarModal((p) => ({ ...p, error: 'Select a service location.' }));
      return;
    }
    const rawPanels = String(solarModal.panelCount ?? '').trim();
    if (rawPanels !== '') {
      const parsedPanels = Number(rawPanels);
      if (!Number.isInteger(parsedPanels) || parsedPanels <= 0) {
        setSolarModal((p) => ({ ...p, error: 'Panel count must be a positive whole number.' }));
        return;
      }
    }
    const rawKw = String(solarModal.kwLoad ?? '').trim();
    if (rawKw !== '') {
      const parsedKw = Number(rawKw);
      if (!Number.isFinite(parsedKw) || parsedKw <= 0) {
        setSolarModal((p) => ({ ...p, error: 'Capacity (kW) must be greater than 0.' }));
        return;
      }
    }
    const pInfo = resolveSolarPanelInfo({ panelCount: solarModal.panelCount, kwLoad: solarModal.kwLoad });
    if (!pInfo.panelCount) {
      setSolarModal((p) => ({ ...p, error: 'Enter Panel Count or Capacity (kW) to estimate panels.' }));
      return;
    }
    const estMarker = pInfo.isEstimated && pInfo.kwLoad
      ? `Est. ~${pInfo.panelCount} panels from ${pInfo.kwLoad} kW (@ ${DEFAULT_SOLAR_PANEL_WATTS}W) — verify on-site`
      : '';
    const baseNotes = solarModal.notes.trim();
    const finalNotes = estMarker && !baseNotes.includes('verify on-site')
      ? [baseNotes, estMarker].filter(Boolean).join(' · ')
      : baseNotes;
    setSolarModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      const res = await restRequest('/api/v1/crm/solar-installations', {
        method: 'POST',
        body: {
          solarInstallation: {
            id: solarModal.editing?.id || undefined,
            customerId,
            locationId: solarModal.locationId,
            siteLabel: solarModal.siteLabel.trim() || null,
            panelCount: pInfo.panelCount,
            kwLoad: pInfo.kwLoad,
            notes: finalNotes || null,
          },
        },
      });
      if (!res || res.success === false) throw new Error(res?.error || 'Failed to save solar site.');
      toast.success(solarModal.editing ? 'Solar site updated' : 'Solar site added');
      setSolarModal((p) => ({ ...p, open: false, saving: false }));
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setSolarModal((p) => ({ ...p, saving: false, error: err.message || 'Failed to save solar site.' }));
    }
  };

  const handleConfirmDelete = async () => {
    setDeleteConfirm((p) => ({ ...p, deleting: true, error: '' }));
    try {
      let res = null;
      if (deleteConfirm.kind === 'vehicle') {
        res = await restRequest(`/api/v1/crm/vehicles/${encodeURIComponent(deleteConfirm.item.id)}`, { method: 'DELETE' });
      } else if (deleteConfirm.kind === 'location') {
        res = await restRequest(`/api/v1/crm/locations/${encodeURIComponent(deleteConfirm.item.id)}`, { method: 'DELETE' });
      } else if (deleteConfirm.kind === 'solar') {
        res = await restRequest(`/api/v1/crm/solar-installations/${encodeURIComponent(deleteConfirm.item.id)}`, { method: 'DELETE' });
      }
      if (!res || res.success === false) throw new Error(res?.error || 'Removal blocked.');
      toast.success('Record removed safely');
      setDeleteConfirm({ open: false, kind: '', item: null, deleting: false, error: '' });
      setAuditData((p) => ({ ...p, loaded: false }));
      await loadProfile();
      onProfileMutated?.();
    } catch (err) {
      setDeleteConfirm((p) => ({ ...p, deleting: false, error: err.message || 'Removal failed.' }));
    }
  };

  const openEntitlementLedger = async (account) => {
    setLedgerModal({ open: true, account, loading: true, entries: [], error: '' });
    try {
      const res = await restRequest(`/api/v1/catalogue/entitlements/${encodeURIComponent(account.id)}/ledger`);
      setLedgerModal((p) => ({ ...p, loading: false, entries: res?.ledger || [] }));
    } catch (err) {
      setLedgerModal((p) => ({ ...p, loading: false, error: err.message || 'Unable to load service usage history.' }));
    }
  };

  if (!customerId) {
    return (
      <div className="h-full rounded-xl border border-dashed border-slate-300 bg-slate-50/70 flex flex-col items-center justify-center p-8 text-center">
        <AppIcon name="person_search" size={36} className="text-slate-400 mb-2" />
        <p className="text-sm font-semibold text-slate-800">Select a customer</p>
        <p className="text-xs text-slate-500 mt-1 max-w-xs">
          Click any row in the directory to inspect vehicles, service schedule, locations, and quick actions without leaving this view.
        </p>
      </div>
    );
  }

  return (
    <div className="cwp-customer-workspace flex flex-col h-full min-h-0 bg-[var(--cwp-surface-card)] overflow-hidden">
      {/* Section A: Customer Identity (Sticky Header) */}
      <div className="border-b border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-4 sm:px-6 py-3 space-y-3 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold text-[var(--cwp-ink)] break-words">
                {customer.name || customerSummary?.customerName || 'Customer'}
              </h2>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} dot />
              {displayCode && (
                <span className="text-[11px] font-mono text-slate-500 bg-white border border-slate-200 rounded px-1.5 py-0.5">
                  {displayCode}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 mt-1">
              {telHref ? (
                <a href={telHref} className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline">
                  <AppIcon name="call" size={14} />
                  {formatIndianPhone(phoneRaw)}
                </a>
              ) : (
                <span className="text-slate-500">No phone</span>
              )}
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                >
                  <AppIcon name="chat" size={14} />
                  WhatsApp
                </a>
              )}
              {customer.email && (
                <span className="inline-flex items-center gap-1 truncate">
                  <AppIcon name="mail" size={14} className="text-slate-400" />
                  {customer.email}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 mt-1 flex items-start gap-1">
              <AppIcon name="location_on" size={13} className="text-slate-400 shrink-0" />
              <span className="font-medium text-slate-700">{locationHeading}</span>
              {(primaryAddress?.address_text || customerSummary?.address) && (
                <span className="break-words">— {primaryAddress?.address_text || customerSummary?.address}</span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canWrite && (
              <Button
                size="sm"
                variant="secondary"
                icon="edit"
                aria-label="Edit customer"
                onClick={() => onEditCustomer?.(customerSummary || customer)}
              >
                Edit
              </Button>
            )}
            {!hideCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close customer detail panel"
                className="cwp-icon-action h-8 w-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
              >
                <AppIcon name="close" size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Section G: Context-Aware Operational Quick Actions (never show actions whose prerequisites don't exist) */}
        {loading && !profile ? null : (
          <div className="space-y-1.5">
            {hasSetupGap && canWrite && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-950 flex items-center gap-1.5">
                <AppIcon name="info" size={14} className="text-amber-700 shrink-0" />
                <span>
                  {!hasAddress
                    ? 'Add a service location first before registering vehicles or creating bookings.'
                    : 'No vehicle or solar site registered yet — add an asset before assigning jobs or selling a plan.'}
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {!hasAddress && canWrite ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="add_location_alt"
                  onClick={openAddLocation}
                  className="justify-center text-xs px-2.5 whitespace-nowrap col-span-2"
                >
                  Add Service Location
                </Button>
              ) : null}

              {hasAddress && !hasAsset && canWrite ? (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="directions_car"
                    onClick={() => setVehModal({ open: true, editing: null })}
                    className="justify-center text-xs px-2.5 whitespace-nowrap"
                  >
                    Add Vehicle
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="solar_power"
                    onClick={openAddSolar}
                    className="justify-center text-xs px-2.5 whitespace-nowrap"
                  >
                    Add Solar Site
                  </Button>
                </>
              ) : null}

              {canShowAssignJob ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="calendar_add_on"
                  onClick={() => onAssignJob?.(customerSummary || customer)}
                  className="justify-center text-xs px-2.5 whitespace-nowrap"
                >
                  Book a Service
                </Button>
              ) : null}

              {canShowLogService ? (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="task_alt"
                  onClick={() => setLogModalOpen(true)}
                  className="justify-center text-xs px-2.5 whitespace-nowrap"
                >
                  Log Service ({openServiceJobs.length})
                </Button>
              ) : null}

              {hasAddress && hasAsset && canWrite && !canShowAssignJob ? (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="directions_car"
                  onClick={() => setVehModal({ open: true, editing: null })}
                  className="justify-center text-xs px-2.5 whitespace-nowrap"
                >
                  Add Vehicle
                </Button>
              ) : null}

              {canShowPlanAction ? (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="inventory_2"
                  onClick={() => onAssignJob(customerSummary || customer, 'package')}
                  className="justify-center text-xs px-2.5 whitespace-nowrap"
                >
                  Purchase a Package
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="bg-white px-2.5 shrink-0">
        <div className="hidden sm:block"><Tabs tabs={tabs} activeId={activeTab} onChange={setActiveTab} ariaLabel="Customer detail tabs" /></div><div className="sm:hidden py-2"><Select label="Customer section" value={activeTab} onChange={e => setActiveTab(e.target.value)} options={tabs.map(t => ({value:t.id,label:t.label}))} /></div>
      </div>

      {/* Body (Scrolls independently inside the pinned panel) */}
      <div ref={bodyScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4 bg-slate-50/50">
        {loading && !profile ? (
          <div className="py-10 text-center text-xs text-slate-500">Loading customer details...</div>
        ) : error && !profile ? (
          <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-2">
            <p>{error}</p>
            <Button size="sm" variant="secondary" onClick={loadProfile}>Retry</Button>
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <div className="space-y-4">
                {/* Management overview: only recorded operational evidence */}
                <section aria-label="Management overview" className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="cwp-surface rounded-lg border border-slate-200 bg-white p-4 space-y-2"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Next service</h3><Button size="sm" variant="ghost" onClick={() => setActiveTab('history')}>Bookings & visits</Button></div>{nextScheduledJob ? <><p className="text-lg font-semibold text-slate-900">{nextScheduledJob._title}</p><p className="text-sm text-slate-700">{fmtDate(nextScheduledJob.scheduled_date)} {nextScheduledJob.scheduled_time || ''}</p><p className="text-xs text-slate-600">Staff: {nextScheduledJob.assigned_staff_name || nextScheduledJob.staff_name || (nextScheduledJob.assigned_staff_id ? 'Assigned' : 'Pending assignment')}</p></> : <p className="text-sm text-slate-600">No upcoming dated visit recorded.</p>}</div>
                  <div className="cwp-surface rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                    <h3 className="text-sm font-semibold">Attention required</h3>
                    <div className="space-y-1.5">
                      <IssueCountIndicator
                        fullWidth
                        count={overdueVisits.length}
                        label="Open visits before today"
                        tone={overdueVisits.length > 0 ? 'danger' : 'neutral'}
                        icon={overdueVisits.length > 0 ? 'error' : 'check_circle'}
                        onClick={() => setActiveTab('history')}
                      />
                      <IssueCountIndicator
                        fullWidth
                        count={unassignedVisits.length}
                        label="Visits without recorded assignee"
                        tone={unassignedVisits.length > 0 ? 'warning' : 'neutral'}
                        icon={unassignedVisits.length > 0 ? 'warning' : 'check_circle'}
                        onClick={() => setActiveTab('history')}
                      />
                      <IssueCountIndicator
                        fullWidth
                        count={expiringBookings.length}
                        label="Active bookings ending within 7 days"
                        tone={expiringBookings.length > 0 ? 'info' : 'neutral'}
                        icon="schedule"
                        onClick={() => setActiveTab('plans')}
                      />
                    </div>
                    {hasSetupGap && (
                      <div className="pt-1">
                        <IssueIndicator
                          label={`Customer setup incomplete: ${!hasAddress ? 'service location required' : 'asset required'}.`}
                          tone="warning"
                          size="sm"
                        />
                      </div>
                    )}
                  </div>
                  <div className="cwp-surface rounded-lg border border-slate-200 bg-white p-4 space-y-2"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Active bookings & contracts</h3><Button size="sm" variant="ghost" onClick={() => setActiveTab('plans')}>Packages &amp; Services</Button></div>{activeBookings.length + activeContracts.length === 0 ? <p className="text-xs text-slate-600">No active bookings or contracts recorded.</p> : <ul className="space-y-2">{activeBookings.slice(0,4).map(b => <li key={'b'+b.id} className="flex justify-between gap-2 text-sm"><span>{b.package_name || b.service_name || b.service_type || 'Booking'}</span><span className="text-xs text-slate-600">{b.end_date ? fmtDate(b.end_date) : 'Active'}</span></li>)}{activeContracts.slice(0,4).map(c => <li key={'c'+c.id} className="text-sm">{c.contract_number || c.contract_type || 'Active contract'}</li>)}</ul>}</div>
                  {canViewFinance && <div className="cwp-surface rounded-lg border border-slate-200 bg-white p-4 space-y-2"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Financial position</h3><Button size="sm" variant="ghost" onClick={() => setActiveTab('financial')}>Financials</Button></div>{financeData.loading ? <p className="text-xs text-slate-500">Loading balance...</p> : financeData.error ? <div role="alert" className="text-xs text-rose-700 space-y-1"><p>Unable to load balance: {financeData.error}</p><Button size="xs" variant="secondary" onClick={() => setFinanceData((p) => ({ ...p, loaded: false }))}>Retry</Button></div> : financeData.summary?.totalOutstanding == null ? <p className="text-xs text-slate-600">Balance unavailable</p> : <><p className="text-xs text-slate-600">Outstanding</p><p className="text-xl font-semibold tabular-nums">{fmtMoney(financeData.summary.totalOutstanding)}</p></>}</div>}
                </section>
                {/* Customer summary: one destination per entity */}
                <section aria-label="Customer records" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[{label:'Vehicles',count:vehicles.length,tab:'assets'},{label:'Solar installations',count:solars.length,tab:'assets'},{label:'Active packages',count:activeCommercialCount,tab:'plans'},{label:'Locations',count:addresses.length,tab:'locations'}].map(item => (
                    <button key={item.label} type="button" onClick={() => setActiveTab(item.tab)} className="cwp-metric-link rounded-lg border border-slate-200 bg-white px-3 py-3 text-left hover:border-blue-400 focus-visible:outline-2 focus-visible:outline-blue-600">
                      <span className="block text-xs font-medium text-slate-600">{item.label}</span>
                      <span className="flex items-center justify-between gap-2"><strong className="text-xl font-semibold tabular-nums text-slate-900">{item.count}</strong><AppIcon name="chevron_right" size={16} /></span>
                    </button>
                  ))}
                </section>

                {activeCategories.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeCategories.map((cat) => (
                      <StatusBadge key={cat} label={cat} tone="info" />
                    ))}
                    {customerSummary?.routeName && (
                      <StatusBadge label={`Route: ${customerSummary.routeName}`} tone="neutral" />
                    )}
                  </div>
                )}

                {/* Section E: Service Schedule & Authoritative Progress */}
                <section className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-800">Service progress & remaining visits</h3>
                  {/* Authoritative progress ONLY when backend provides real expected/completed counts */}
                  {authoritativeProgress.length === 0 && <p className="text-xs text-slate-600">No quantified visit balance available.</p>}
                  {authoritativeProgress.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      {authoritativeProgress.map((p) => {
                        const pct = p.expected > 0 ? Math.min(100, Math.round((p.completed / p.expected) * 100)) : 0;
                        return (
                          <div key={p.id} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-medium text-slate-700 truncate">{p.label}</span>
                              <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                                {p.completed} / {p.expected}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                              <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${pct}%` }} />
                            </div>
                            <p className="text-[10px] text-slate-500 tabular-nums">
                              {p.remaining} remaining
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Section F: Recent Activity (Real backend events in Asia/Kolkata) */}
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Recent Activity
                  </h3>
                  {recentActivity.length === 0 ? (
                    <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 px-3 py-2.5">
                      No operational activity recorded yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                      {recentActivity.map((act) => (
                        <div key={act.id} className="px-3 py-2 flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800 truncate">{act.label}</p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {fmtDateTime(act.ts)}
                              {act.meta ? ` · ${act.meta}` : ''}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Lifecycle + GST */}
                <CustomerGstPanel customerId={customer.id} customerName={customer.name} onChanged={onProfileMutated} />

                {canWrite && (
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">Account lifecycle</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="inventory_2"
                      onClick={() => onArchiveCustomer?.(customerSummary || customer)}
                    >
                      {statusMeta.key === 'active' ? 'Deactivate / Archive' : 'Reactivate / Lifecycle'}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'assets' && (
              <div className="space-y-5">
                <div><h3 className="text-lg font-semibold text-slate-900">Customer assets</h3><p className="text-sm text-slate-600">Manage vehicles and solar installations linked to this customer.</p></div>
                {!hasAddress && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Add a service location before registering an asset. <Button size="sm" variant="secondary" onClick={() => setActiveTab('locations')}>View locations</Button></div>}
                {/* Section C: Vehicle Cards */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-800">
                      Registered Vehicles ({vehicles.length})
                    </h3>
                    {canWrite && hasAddress && (
                      <Button size="sm" variant="ghost" icon="add" onClick={() => setVehModal({ open: true, editing: null })}>
                        Add Vehicle
                      </Button>
                    )}
                  </div>
                  {vehicles.length === 0 ? (
                    <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 px-3 py-2.5">
                      No vehicles registered.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {vehicles.map((v, idx) => {
                        const isPrimary = idx === 0 || Boolean(v.is_primary);
                        const isExpanded = expandedVehicleId === v.id;
                        const loc = addressById.get(String(v.location_id));
                        return (
                          <div key={v.id} className="cwp-surface rounded-lg border border-slate-200 bg-white overflow-hidden">
                            <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-bold font-mono text-slate-900">
                                    {v.registration_no || 'Number Plate Pending'}
                                  </span>
                                  {(!v.registration_no || v.verification_status === 'pending_registration') && (
                                    <StatusBadge label="Number Plate Pending" tone="warning" />
                                  )}
                                  {v.verification_status === 'verified' && (
                                    <StatusBadge label="Verified" tone="success" />
                                  )}
                                  {v.verification_status === 'recheck_required' && (
                                    <StatusBadge label="Recheck Required" tone="warning" />
                                  )}
                                  {v.verification_status === 'exception_pending' && (
                                    <StatusBadge label="Plate Exception Pending" tone="danger" />
                                  )}
                                  {isPrimary && <StatusBadge label="Primary" tone="success" />}
                                  <StatusBadge
                                    label={v.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater'}
                                    tone="info"
                                  />
                                </div>
                                <p className="text-xs text-slate-600 break-words mt-1">
                                  {[v.car_model, v.car_color].filter(Boolean).join(' · ') || 'Model not specified'}
                                  {loc?.label ? ` · ${loc.label}` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() => setExpandedVehicleId(isExpanded ? null : v.id)}
                                  className="cwp-inline-action h-7 px-2 rounded text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                                >
                                  {isExpanded ? 'Hide' : 'Details'}
                                </button>
                                {canWrite && (
                                  <button
                                    type="button"
                                    aria-label={`Edit vehicle ${v.registration_no || v.car_model || 'pending'}`}
                                    onClick={() => setVehModal({ open: true, editing: v })}
                                    className="cwp-icon-action h-7 w-7 rounded inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                                  >
                                    <AppIcon name="edit" size={15} />
                                  </button>
                                )}
                              </div>
                            </div>
                            {isExpanded && (
                              <div className="border-t border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600 space-y-1">
                                <p>
                                  <strong className="text-slate-700">Service Location:</strong>{' '}
                                  {loc ? `${loc.label || 'Location'} — ${loc.address_text}` : (v.address_text || 'Not linked')}
                                </p>
                                {(loc?.parking_details || v.parking_details) && (
                                  <p>
                                    <strong className="text-slate-700">Parking:</strong> {loc?.parking_details || v.parking_details}
                                  </p>
                                )}
                                {loc?.gate_entry_instructions && (
                                  <p>
                                    <strong className="text-slate-700">Access / Gate:</strong> {loc.gate_entry_instructions}
                                  </p>
                                )}
                                {canDeleteAsset && (
                                  <div className="pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setDeleteConfirm({ open: true, kind: 'vehicle', item: v, deleting: false, error: '' })}
                                      className="text-rose-700 hover:underline font-medium cursor-pointer"
                                    >
                                      Remove Vehicle
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Section D: Solar Assets (Kept strictly separate from vehicles) */}
                {(solars.length > 0 || canWrite) && (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-slate-800">
                        Solar Assets ({solars.length})
                      </h3>
                      {canWrite && hasAddress && (
                        <Button size="sm" variant="ghost" icon="solar_power" onClick={openAddSolar}>
                          Add Solar Site
                        </Button>
                      )}
                    </div>
                    {solars.length === 0 ? null : (
                      <div className="space-y-2">
                        {solars.map((s) => (
                          <div key={s.id} className="cwp-surface rounded-lg border border-amber-200/80 bg-amber-50/30 px-3 py-2.5 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {s.site_label && <span className="text-xs font-semibold text-amber-900">{s.site_label} ·</span>}
                                <span className="text-xs font-bold text-slate-900">{formatSolarPanelsLabel(s)}</span>
                                {(s.is_estimated || s.verification_status === 'estimated') && (
                                  <StatusBadge label="Estimated – Verify on Site" tone="warning" />
                                )}
                                {s.verification_status === 'verified' && (
                                  <StatusBadge label="Verified" tone="success" />
                                )}
                                {s.verification_status === 'recheck_required' && (
                                  <StatusBadge label="Recheck Required" tone="warning" />
                                )}
                                {s.kw_load && <StatusBadge label={`${s.kw_load} kW`} tone="warning" />}
                                <StatusBadge label={s.is_active === false ? 'Inactive' : 'Active'} tone={s.is_active === false ? 'danger' : 'success'} />
                              </div>
                              <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                                {s.location_label || s.address_text || 'Location not specified'}
                                {s.notes ? ` · ${s.notes}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {canWrite && (
                                <button
                                  type="button"
                                  aria-label="Edit solar site"
                                  onClick={() => openEditSolar(s)}
                                  className="cwp-icon-action h-7 w-7 rounded inline-flex items-center justify-center text-slate-500 hover:bg-amber-100 cursor-pointer"
                                >
                                  <AppIcon name="edit" size={15} />
                                </button>
                              )}
                              {canDeleteAsset && (
                                <button
                                  type="button"
                                  aria-label="Remove solar site"
                                  onClick={() => setDeleteConfirm({ open: true, kind: 'solar', item: s, deleting: false, error: '' })}
                                  className="cwp-icon-action cwp-icon-danger h-7 w-7 rounded inline-flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <AppIcon name="delete" size={15} />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

              </div>
            )}

            {activeTab === 'locations' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-800">Service Locations ({addresses.length})</h3>
                  {canWrite && (
                    <Button size="sm" icon="add_location_alt" onClick={openAddLocation}>
                      Add Location
                    </Button>
                  )}
                </div>
                {addresses.length === 0 ? (
                  <p className="text-xs text-slate-500">No service locations saved.</p>
                ) : (
                  <div className="space-y-2.5">
                    {addresses.map((loc) => {
                      const lines = formatStructuredAddressLines(loc);
                      const linkedVehicles = vehicles.filter((v) => String(v.location_id) === String(loc.id));
                      return (
                        <div key={loc.id} className="rounded-lg border border-slate-200 p-3 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-900">{lines.header || loc.label || 'Location'}</span>
                              {loc.is_primary && <StatusBadge label="Primary" tone="success" dot />}
                            </div>
                            <div className="flex items-center gap-1">
                              {canWrite && !loc.is_primary && (
                                <Button size="sm" variant="ghost" onClick={() => handleSetPrimaryLocation(loc)}>
                                  Set Primary
                                </Button>
                              )}
                              {canWrite && (
                                <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditLocation(loc)}>
                                  Edit
                                </Button>
                              )}
                              {canDeleteAsset && !loc.is_primary && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon="delete"
                                  onClick={() => setDeleteConfirm({ open: true, kind: 'location', item: loc, deleting: false, error: '' })}
                                />
                              )}
                            </div>
                          </div>
                          {lines.primaryLine && <p className="text-xs text-slate-800">{lines.primaryLine}</p>}
                          {lines.areaLine && <p className="text-[11px] text-slate-600">{lines.areaLine}</p>}
                          {linkedVehicles.length > 0 && (
                            <p className="text-[11px] text-blue-700 font-medium">
                              Vehicles here: {linkedVehicles.map((v) => v.registration_no).join(', ')}
                            </p>
                          )}
                          {solars.some((solar) => String(solar.location_id) === String(loc.id)) && <p className="text-xs text-blue-700">Solar installations here: {solars.filter((solar) => String(solar.location_id) === String(loc.id)).length}</p>}
                          {(loc.gate_entry_instructions || loc.parking_details) && (
                            <p className="text-[11px] text-slate-500">
                              {[
                                loc.gate_entry_instructions ? `Entry: ${loc.gate_entry_instructions}` : null,
                                loc.parking_details ? `Parking: ${loc.parking_details}` : null,
                              ].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'plans' && (() => {
              const toggleExpanded = (key) => {
                setExpandedPkgKeys((prev) => {
                  const next = new Set(prev);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  return next;
                });
              };

              const renderPackageCard = (pkg, { isHistory = false } = {}) => {
                const isExpanded = expandedPkgKeys.has(pkg.key);
                const dccItem = pkg.items.find((ea) => getEntitlementKindMeta(ea).key === 'dcc_daily');
                const nonDccItems = pkg.items.filter((ea) => getEntitlementKindMeta(ea).key !== 'dcc_daily');
                const statusLabel = pkg.displayStatus === 'renewal_scheduled'
                  ? 'Renewal scheduled'
                  : pkg.displayStatus === 'upcoming'
                    ? 'Upcoming'
                    : formatActivityLabel(pkg.displayStatus);
                const statusTone = pkg.displayStatus === 'renewal_scheduled' || pkg.displayStatus === 'upcoming'
                  ? 'info'
                  : statusToneFor(pkg.displayStatus);
                const periodStr = [pkg.validFrom ? fmtDate(pkg.validFrom) : null, pkg.validTo ? fmtDate(pkg.validTo) : null].filter(Boolean).join(' – ');

                return (
                  <div key={pkg.key} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <div className="px-3 py-2.5 flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-slate-900">{pkg.packageName}</span>
                          <StatusBadge label={statusLabel} tone={statusTone} dot={pkg.displayStatus === 'active'} />
                          {pkg.assetSharingMode === 'shared_multi_asset' && (
                            <StatusBadge label={`Shared · ${pkg.assetLabels.length || 2} vehicles`} tone="info" />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-600">
                          {periodStr && <span className="tabular-nums">{periodStr}</span>}
                          {pkg.assetLabels.length > 0 && (
                            <span className="font-mono text-slate-700">
                              {pkg.assetLabels.join(', ')}
                            </span>
                          )}
                          {(dccItem || pkg.serviceFrequency) && (
                            <span className="text-indigo-700 font-medium">
                              {pkg.serviceFrequency === 'alternate' ? 'Alternate-day clean' : 'Daily cleaning'}
                              {pkg.assignedStaffName ? ` · ${pkg.assignedStaffName}` : ''}
                              {pkg.routeName ? ` (${pkg.routeName})` : ''}
                            </span>
                          )}
                        </div>

                        {/* Compact credit summary chips on the card */}
                        {nonDccItems.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {nonDccItems.map((ea) => {
                              const meta = getEntitlementKindMeta(ea);
                              const purchased = Number(ea.purchased_qty ?? 0);
                              const used = Number(ea.consumed_qty ?? 0);
                              const reserved = Number(ea.reserved_qty ?? 0);
                              const expired = Number(ea.expired_qty ?? 0);
                              const avail = Number(ea.remaining_qty ?? 0);
                              const unconsumedExpired = expired > 0 ? expired : (isHistory ? Math.max(0, purchased - used - reserved) : 0);
                              const canBookCredit = !isHistory && meta.isOneTimeConsumable && canBook && String(ea.status || '').toLowerCase() === 'active' && avail > 0;
                              const canException = isHistory && canBook && meta.key !== 'dcc_daily' && unconsumedExpired > 0 && String(ea.status || '').toLowerCase() !== 'cancelled';

                              return (
                                <div key={ea.id} className="inline-flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] tabular-nums">
                                  <span className="font-semibold text-slate-800">{meta.headLabel}:</span>
                                  <span className="text-slate-600">
                                    {[
                                      `Purchased: ${purchased}`,
                                      `Used: ${used}`,
                                      reserved > 0 ? `Reserved: ${reserved}` : null,
                                      isHistory && unconsumedExpired > 0 ? `Unused/Expired: ${unconsumedExpired}` : null,
                                      `Available: ${avail}`,
                                    ].filter(Boolean).join(' · ')}
                                  </span>
                                  {canBookCredit && (
                                    <button
                                      type="button"
                                      onClick={() => setAssignEntModal({ open: true, account: ea })}
                                      className="font-semibold text-blue-700 hover:underline cursor-pointer"
                                    >
                                      Schedule
                                    </button>
                                  )}
                                  {canException && (
                                    <button
                                      type="button"
                                      onClick={() => setExceptionModal({
                                        open: true,
                                        entitlement: {
                                          ...ea,
                                          package_name: pkg.packageName,
                                          contract_number: pkg.contractNumber,
                                          exception_eligible_qty: unconsumedExpired,
                                          eligible_asset_ids: pkg.assetLabels.length > 0 && linkedVehiclesFromPkg(pkg, vehicles) || [],
                                        },
                                      })}
                                      className="font-semibold text-amber-800 hover:underline cursor-pointer"
                                    >
                                      Use Previous-Period Credit
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isHistory && pkg.displayStatus === 'active' && canShowAssignJob && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => onAssignJob?.(customerSummary || customer, 'existing')}
                          >
                            Book Service
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => toggleExpanded(pkg.key)}
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? 'Hide Details' : 'View Details'}
                        </Button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-slate-200 bg-slate-50/70 px-3 py-2.5 space-y-2 text-[11px]">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                          {pkg.contractNumber && (
                            <span><strong className="text-slate-800">Contract Ref:</strong> <span className="font-mono">{pkg.contractNumber}</span></span>
                          )}
                          <span><strong className="text-slate-800">Cycle:</strong> #{pkg.cycleNumber}</span>
                          {pkg.purchasedAt && <span><strong className="text-slate-800">Purchased:</strong> {fmtDate(pkg.purchasedAt)}</span>}
                          {pkg.assetSharingMode === 'shared_multi_asset' && (
                            <span className="inline-flex items-center gap-2">
                              <span><strong className="text-slate-800">Rotation:</strong> {pkg.rotationPolicy.replace(/_/g, ' ')} ({pkg.dailySlotCount} daily slot{pkg.dailySlotCount === 1 ? '' : 's'})</span>
                              {!isHistory && pkg.contractId && canBook && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const full = (contracts || []).find((c) => String(c.id) === String(pkg.contractId));
                                    if (full) setSharedAssetsModal({ open: true, contract: full });
                                  }}
                                  className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                                >
                                  Manage Shared Vehicles
                                </button>
                              )}
                            </span>
                          )}
                        </div>
                        {pkg.items.length > 0 ? (
                          <div className="divide-y divide-slate-200/70 rounded-md border border-slate-200 bg-white">
                            {pkg.items.map((ea) => {
                              const meta = getEntitlementKindMeta(ea);
                              const purchased = Number(ea.purchased_qty ?? 0);
                              const used = Number(ea.consumed_qty ?? 0);
                              const reserved = Number(ea.reserved_qty ?? 0);
                              const expired = Number(ea.expired_qty ?? 0);
                              const avail = Number(ea.remaining_qty ?? 0);
                              return (
                                <div key={ea.id} className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-medium text-slate-900">{meta.headLabel}</p>
                                    <p className="text-slate-500 tabular-nums">
                                      {meta.key === 'dcc_daily'
                                        ? `Recurring daily cycle · Logged credits: ${used}/${purchased} used · ${avail} left`
                                        : `Purchased: ${purchased} · Used: ${used}${reserved > 0 ? ` · Reserved: ${reserved}` : ''}${expired > 0 ? ` · Expired: ${expired}` : ''} · Available: ${avail}`}
                                    </p>
                                  </div>
                                  <Button size="xs" variant="ghost" onClick={() => openEntitlementLedger(ea)}>
                                    Usage history
                                  </Button>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-slate-500">
                            {pkg.displayStatus === 'renewal_scheduled'
                              ? `Entitlements activate automatically on ${pkg.validFrom ? fmtDate(pkg.validFrom) : 'cycle start'}.`
                              : 'No separate entitlement rows linked to this contract.'}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              };

              const linkedVehiclesFromPkg = (pkg, allVehs) => {
                const labelSet = new Set(pkg.assetLabels || []);
                return (allVehs || []).filter((v) => labelSet.has(v.registration_no) || labelSet.has(v.car_model)).map((v) => v.id);
              };

              return (
                <div className="space-y-3">
                  {/* Segmented Current / History tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setPlansView('current')}
                        className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
                          plansView === 'current' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Current ({currentPackages.length}){upcomingPackages.length > 0 ? ` + ${upcomingPackages.length} Upcoming` : ''}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlansView('history')}
                        className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
                          plansView === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        History ({historyPackages.length})
                      </button>
                    </div>
                  </div>

                  {entitlementData.loading ? (
                    <p className="text-xs text-slate-500">Loading packages &amp; services...</p>
                  ) : entitlementData.error ? (
                    <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                      Unable to load packages &amp; services.{' '}
                      <Button size="xs" variant="secondary" onClick={refreshEntitlements}>Retry</Button>
                    </div>
                  ) : plansView === 'current' ? (
                    <div className="space-y-3">
                      {currentPackages.length === 0 && upcomingPackages.length === 0 ? (
                        <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 p-4 text-center">
                          No active or upcoming packages. Use <strong>Purchase a Package</strong> in the header to get started.
                        </p>
                      ) : (
                        <>
                          {currentPackages.map((pkg) => renderPackageCard(pkg, { isHistory: false }))}
                          {upcomingPackages.length > 0 && (
                            <section aria-label="Upcoming scheduled packages" className="space-y-2 pt-2">
                              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-blue-800">
                                Upcoming ({upcomingPackages.length})
                              </h4>
                              {upcomingPackages.map((pkg) => renderPackageCard(pkg, { isHistory: false }))}
                            </section>
                          )}
                        </>
                      )}
                      {canViewContracts && contractData.error && (
                        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                          Contracts could not be refreshed. Showing available customer data.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {historyByPeriod.length === 0 ? (
                        <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 p-4 text-center">
                          No previous package periods recorded.
                        </p>
                      ) : (
                        historyByPeriod.map(([periodLabel, pkgs]) => (
                          <section key={periodLabel} aria-label={periodLabel} className="space-y-2">
                            <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                              {periodLabel}
                            </h4>
                            {pkgs.map((pkg) => renderPackageCard(pkg, { isHistory: true }))}
                          </section>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {activeTab === 'history' && (
              <div className="space-y-4 text-xs">
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-800">Customer bookings ({bookings.length})</h3>
                  {bookings.length === 0 ? (
                    <p className="text-slate-500">No bookings recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {bookings.map((b) => {
                        const bkRef = b.booking_code || (b.id ? `BK-${String(b.id).slice(0, 8).toUpperCase()}` : '');
                        const isSolar = b.asset_type === 'solar';
                        const linkedJobs = allScheduledVisits.filter((j) => String(j.booking_id || '') === String(b.id));
                        const hasTimedVisit = linkedJobs.some((j) => Boolean(j.scheduled_time));
                        const isDcc = b.resolved_category === 'dcc' || b.frequency === 'daily' || b.frequency === 'alternate';
                        const needsScheduling = b.status === 'active' && !isDcc && !hasTimedVisit && !b.package_id;
                        const needsAssignment = b.status === 'active' && !b.assigned_dcc_staff_id && !linkedJobs.some((j) => Boolean(j.assigned_staff_id));
                        return (
                          <div key={b.id} className="rounded-lg border border-slate-200 bg-white p-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-semibold text-slate-900 truncate">
                                  {b.package_name || b.service_name || b.service_type || b.booking_mode || 'Booking'}
                                </p>
                                {bkRef && <span className="text-[10px] font-mono text-slate-500 bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5">{bkRef}</span>}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {fmtDate(b.start_date || b.booking_date || b.created_at)}
                                {isSolar
                                  ? (b.panel_count ? ` · Solar (${b.panel_count} panels)` : ' · Solar')
                                  : (b.registration_no ? ` · ${b.registration_no}` : '')}
                                {b.total_amount != null && Number(b.total_amount) > 0 ? ` · ${fmtMoney(b.total_amount)}` : ''}
                              </p>
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {needsScheduling && <StatusBadge label="Pending scheduling" tone="warning" />}
                                {needsAssignment && <StatusBadge label="Pending assignment" tone="neutral" />}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <StatusBadge label={b.status || 'active'} tone={statusToneFor(b.status)} />
                              {canBook && b.id && (
                                <Button size="xs" variant="secondary" onClick={() => navigate(`/bookings?bookingId=${encodeURIComponent(b.id)}`)}>
                                  Manage booking
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-800">Service appointments &amp; job history ({allScheduledVisits.length})</h3>
                  {allScheduledVisits.length === 0 ? (
                    <p className="text-slate-500">No service visits logged.</p>
                  ) : (
                    <div className="space-y-2">
                      {allScheduledVisits.map((j) => {
                        const st = normalizeServiceOutcome(j.status);
                        return (
                          <div key={`${j._kind}-${j.id}`} className="rounded-lg border border-slate-200 bg-white p-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-semibold text-slate-900 truncate">{j._title}</p>
                                {j._kind === 'solar_visit' && <StatusBadge label="Solar AMC Visit" tone="info" />}
                                {!j.scheduled_time && j._kind === 'service_job' && <StatusBadge label="Pending slot" tone="warning" />}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {fmtDate(j.scheduled_date || j.created_at)}
                                {j.scheduled_time ? ` · ${String(j.scheduled_time).slice(0, 5)}` : ''}
                                {j.assigned_staff_name || j.staff_name ? ` · ${j.assigned_staff_name || j.staff_name}` : ' · Unassigned'}
                                {j.contract_number ? ` · ${j.contract_number}` : ''}
                              </p>
                            </div>
                            <StatusBadge label={st.label} tone={st.tone} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeTab === 'financial' && canViewFinance && (
              <div className="space-y-3 text-xs">
                {financeData.loading ? (
                  <p className="text-slate-500">Loading financial summary...</p>
                ) : financeData.error ? (
                  <p className="text-rose-700">{financeData.error}</p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                        <p className="text-[10px] font-medium text-emerald-800">Confirmed Payments</p>
                        <p className="text-base font-bold text-emerald-900 tabular-nums">{financeData.summary?.confirmedPaymentsTotal == null ? 'Unavailable' : fmtMoney(financeData.summary.confirmedPaymentsTotal)}</p>
                      </div>
                      <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-2.5">
                        <p className="text-[10px] font-medium text-rose-800">Outstanding</p>
                        <p className="text-base font-bold text-rose-900 tabular-nums">{financeData.summary?.totalOutstanding == null ? 'Unavailable' : fmtMoney(financeData.summary.totalOutstanding)}</p>
                      </div>
                    </div>
                    <Button size="sm" variant="secondary" icon="account_balance_wallet" onClick={() => navigate('/finance?tab=billing&search=' + encodeURIComponent(customer.name || customer.customerName || customer.phone || ''))}>
                      Open finance records
                    </Button>
                  </>
                )}
              </div>
            )}

            {activeTab === 'audit' && (
              <div className="space-y-2 text-xs">
                {auditData.loading ? (
                  <p className="text-slate-500">Loading audit events...</p>
                ) : auditData.error ? (
                  <div role="alert" className="text-sm text-rose-700">{auditData.error} <Button size="sm" variant="secondary" onClick={() => setAuditData((p) => ({...p, loaded: false}))}>Retry</Button></div>
                ) : auditData.logs.length === 0 ? (
                  <p className="text-slate-500">No customer account changes recorded.</p>
                ) : (
                  auditData.logs.map((log, idx) => (
                    <div key={log.id || idx} className="rounded-lg border border-slate-200 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{formatActivityLabel(log.action)}</span>
                        <span className="text-[11px] text-slate-500">{fmtDateTime(log.changed_at || log.created_at)}</span>
                      </div>
                      {log.changed_by && <p className="text-[11px] text-slate-500 mt-0.5">By: {log.changed_by}</p>}
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Quick Modals */}
      <QuickAddVehicleModal
        open={vehModal.open}
        customer={customer}
        addresses={addresses}
        editingVehicle={vehModal.editing}
        onClose={() => setVehModal({ open: false, editing: null })}
        onSaved={async (_veh, wasEdit) => {
          setVehModal({ open: false, editing: null });
          toast.success(wasEdit ? 'Vehicle updated' : 'Vehicle registered');
          setAuditData((p) => ({ ...p, loaded: false }));
          await loadProfile();
          onProfileMutated?.();
        }}
      />

      <QuickLogServiceModal
        open={logModalOpen}
        customer={customer}
        serviceJobs={serviceJobs}
        onClose={() => setLogModalOpen(false)}
        onAssignNewJob={() => onAssignJob?.(customerSummary || customer)}
        onLogged={async () => {
          setLogModalOpen(false);
          toast.success('Service outcome recorded');
          setAuditData((p) => ({ ...p, loaded: false }));
          await loadProfile();
          onProfileMutated?.();
        }}
      />

{/* Location Modal */}
      <Dialog
        open={locModal.open}
        onClose={() => !locModal.saving && setLocModal((p) => ({ ...p, open: false }))}
        title={locModal.editing ? 'Edit Service Location' : 'Add Service Location'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLocModal((p) => ({ ...p, open: false }))} disabled={locModal.saving}>Cancel</Button>
            <Button type="submit" form="panel-location-form" loading={locModal.saving}>Save Location</Button>
          </>
        }
      >
        <form id="panel-location-form" onSubmit={handleSaveLocation} className="space-y-3" noValidate>
          {locModal.error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{locModal.error}</p>}
          <CustomerAddressForm
            value={locModal.draft}
            onChange={(nextDraft) => setLocModal((p) => ({ ...p, draft: nextDraft }))}
            errors={validateAddressDraft(locModal.draft)}
            showErrors={locModal.showErrors}
            disabled={locModal.saving}
          />
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={locModal.draft.isPrimary}
              onChange={(e) => setLocModal((p) => ({ ...p, draft: { ...p.draft, isPrimary: e.target.checked } }))}
            />
            <span>Set as Primary Location</span>
          </label>
        </form>
      </Dialog>

      {/* Solar Modal */}
      <Dialog
        open={solarModal.open}
        onClose={() => !solarModal.saving && setSolarModal((p) => ({ ...p, open: false }))}
        title={solarModal.editing ? 'Edit Solar Installation' : 'Add Solar Installation'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSolarModal((p) => ({ ...p, open: false }))} disabled={solarModal.saving}>Cancel</Button>
            <Button type="submit" form="panel-solar-form" loading={solarModal.saving}>Save Solar Site</Button>
          </>
        }
      >
        <form id="panel-solar-form" onSubmit={handleSaveSolar} className="space-y-3">
          {solarModal.error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{solarModal.error}</p>}
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">Service Location</label>
            <select
              required
              value={solarModal.locationId}
              onChange={(e) => setSolarModal((p) => ({ ...p, locationId: e.target.value }))}
              className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
            >
              <option value="">Select Location</option>
              {addresses.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.label || 'Location'} — {loc.address_text}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">Site Label (optional)</label>
            <input
              type="text"
              placeholder="e.g. Rooftop Main, Shed B"
              value={solarModal.siteLabel}
              onChange={(e) => setSolarModal((p) => ({ ...p, siteLabel: e.target.value }))}
              className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
            />
          </div>
          {(() => {
            const pInfo = resolveSolarPanelInfo({ panelCount: solarModal.panelCount, kwLoad: solarModal.kwLoad });
            return (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">Panel Count</label>
                    <input
                      type="number"
                      min="1"
                      placeholder={pInfo.isEstimated ? `~${pInfo.panelCount} (est.)` : 'e.g. 12'}
                      value={solarModal.panelCount}
                      onChange={(e) => setSolarModal((p) => ({ ...p, panelCount: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">Capacity (kW)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      placeholder="e.g. 5.5"
                      value={solarModal.kwLoad}
                      onChange={(e) => setSolarModal((p) => ({ ...p, kwLoad: e.target.value }))}
                      className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
                {pInfo.isEstimated && pInfo.panelCount && (
                  <p className="text-[11px] text-amber-800 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5">
                    Auto-estimated: <strong>~{pInfo.panelCount} panels</strong> from {pInfo.kwLoad} kW (@ {DEFAULT_SOLAR_PANEL_WATTS}W avg). Will be saved as an estimate pending on-site verification — enter exact count if known.
                  </p>
                )}
              </div>
            );
          })()}
          <Textarea
            label="Site Access / Notes (optional)"
            rows={2}
            value={solarModal.notes}
            onChange={(e) => setSolarModal((p) => ({ ...p, notes: e.target.value }))}
          />
        </form>
      </Dialog>

      {/* Delete Confirm */}
      <Dialog
        open={deleteConfirm.open}
        onClose={() => !deleteConfirm.deleting && setDeleteConfirm((p) => ({ ...p, open: false }))}
        title="Confirm Removal"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteConfirm((p) => ({ ...p, open: false }))} disabled={deleteConfirm.deleting}>Cancel</Button>
            <Button variant="danger" loading={deleteConfirm.deleting} onClick={handleConfirmDelete}>Remove</Button>
          </>
        }
      >
        <div className="space-y-2 text-xs text-slate-700">
          <p>Are you sure you want to remove this {deleteConfirm.kind}? Active bookings or linked contracts block unsafe removal.</p>
          {deleteConfirm.error && <p role="alert" className="text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">{deleteConfirm.error}</p>}
        </div>
      </Dialog>

      {/* Assign Entitlement */}
      <EntitlementAssignDialog
        open={assignEntModal.open}
        customerId={customerId}
        customerName={customer.name || customerSummary?.customerName || ''}
        account={assignEntModal.account}
        addresses={addresses}
        vehicles={vehicles}
        solars={solars}
        onClose={() => setAssignEntModal({ open: false, account: null })}
        onAssigned={async () => {
          setAuditData((p) => ({ ...p, loaded: false }));
          await Promise.all([refreshEntitlements(), loadProfile()]);
          onProfileMutated?.();
        }}
      />

      {/* Shared Multi-Asset Vehicle Management Dialog */}
      <SharedContractAssetsDialog
        open={sharedAssetsModal.open}
        contract={sharedAssetsModal.contract}
        customerVehicles={vehicles}
        onClose={() => setSharedAssetsModal({ open: false, contract: null })}
        onChanged={async () => {
          setContractData((p) => ({ ...p, loaded: false }));
          setAuditData((p) => ({ ...p, loaded: false }));
          await Promise.all([refreshEntitlements(), loadProfile()]);
          onProfileMutated?.();
        }}
      />

      {/* Previous-Period Entitlement Exception Dialog */}
      <EntitlementExceptionDialog
        open={exceptionModal.open}
        customerId={customerId}
        customerName={customer.name || customerSummary?.customerName || ''}
        entitlement={exceptionModal.entitlement}
        addresses={addresses}
        vehicles={vehicles}
        solars={solars}
        onClose={() => setExceptionModal({ open: false, entitlement: null })}
        onSuccess={async () => {
          setAuditData((p) => ({ ...p, loaded: false }));
          await Promise.all([refreshEntitlements(), loadProfile()]);
          onProfileMutated?.();
        }}
      />

      {/* Ledger Modal */}
      <Dialog
        open={ledgerModal.open}
        onClose={() => setLedgerModal({ open: false, account: null, loading: false, entries: [], error: '' })}
        title="Service usage history"
        size="lg"
        footer={<Button variant="secondary" onClick={() => setLedgerModal({ open: false, account: null, loading: false, entries: [], error: '' })}>Close</Button>}
      >
        {ledgerModal.loading ? (
          <p className="text-xs text-slate-500">Loading service activity...</p>
        ) : ledgerModal.error ? (<p role="alert" className="text-sm text-red-700">{ledgerModal.error}</p>) : ledgerModal.entries.length === 0 ? (
          <p className="text-xs text-slate-500">No service activity recorded.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {ledgerModal.entries.map((entry) => (
              <div key={entry.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-900">{formatActivityLabel(entry.event_type)} ({entry.quantity})</p>
                  <p className="text-slate-500">{entry.reason || entry.actor || 'System'} · {fmtDateTime(entry.created_at)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
