import BrandLogo from '../lib/BrandLogo';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/authContext';
import { useDensity } from '../lib/densityContext';
import { useTheme } from '../lib/themeContext';
import { restRequest, formatIstDateTime } from '../lib/apiClient';
import { NAV_GROUPS, ROUTE_REGISTRY, preloadRouteModule } from './routeRegistry';
import { Button, Dialog, Drawer, Input, SeverityIndicator, StatusBadge, useToast, AppIcon } from '../components/ui';

export function AdminShell({ activeRoute, children }) {
  const { user, logout, hasPermission } = useAuth();
  const isServiceWorkspace = ['customers', 'leads', 'catalogue', 'pricing', 'solar', 'contracts', 'bookings'].includes(activeRoute?.id);
  const { density, setDensity, presets: densityPresets } = useDensity();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const themeOptions = [
    { id: 'light', label: 'Light', icon: 'light_mode' },
    { id: 'dark', label: 'Dark', icon: 'dark_mode' },
    { id: 'system', label: 'System', icon: 'monitor' },
  ];
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const canReadNotifications = hasPermission('org.read');
  const isOwnerApprovalViewer = hasPermission('admin.users.manage');

  const pendingApprovalsQuery = useQuery({
    queryKey: ['cwp-ai-pending-count'],
    queryFn: () => restRequest('/api/v1/ai/approvals/pending-count', { skipUnauthorizedHandler: true }),
    enabled: isOwnerApprovalViewer,
    staleTime: 25_000,
    refetchInterval: 45_000,
    retry: false,
  });
  const pendingApprovalsCount = Number(pendingApprovalsQuery.data?.pendingCount || 0);

  const notificationsQuery = useQuery({
    queryKey: ['admin-notifications'],
    queryFn: () => restRequest('/api/v1/notifications?unreadOnly=false&limit=20', { skipUnauthorizedHandler: true }),
    enabled: canReadNotifications,
    staleTime: 30_000,
    retry: false,
  });

  const notifications = useMemo(
    () => (Array.isArray(notificationsQuery.data?.notifications) ? notificationsQuery.data.notifications : []),
    [notificationsQuery.data]
  );
  const unreadCount = Number(notificationsQuery.data?.unreadCount ?? notifications.filter((n) => !n.is_read).length);

  const markReadMutation = useMutation({
    mutationFn: (id) => restRequest(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to mark notification read.'),
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => restRequest('/api/v1/notifications/read-all', { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('All notifications marked as read.');
      queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to mark all notifications read.'),
  });

  // Close mobile drawer on navigation
  useEffect(() => {
    setSidebarOpen(false);
  }, [activeRoute?.path]);

  // Prevent background scrolling when mobile navigation drawer is open
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (sidebarOpen) {
      document.body.classList.add('cwp-drawer-open');
    } else {
      document.body.classList.remove('cwp-drawer-open');
    }
    return () => {
      document.body.classList.remove('cwp-drawer-open');
    };
  }, [sidebarOpen]);

  // Connect to existing Admin SSE stream for live status indicator & notifications
  useEffect(() => {
    if (typeof window.EventSource !== 'function') return undefined;
    let es;
    let disconnectTimer = null;
    let hasConnectedOnce = false;
    let wasDisconnected = false;
    const handleNotificationEvent = () => {
      queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
      if (isOwnerApprovalViewer) {
        queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
      }
    };
    const clearDisconnectTimer = () => {
      if (disconnectTimer) {
        clearTimeout(disconnectTimer);
        disconnectTimer = null;
      }
    };
    const markDisconnectedDebounced = () => {
      clearDisconnectTimer();
      // Debounce transient blips so the Live indicator doesn't flicker on short drops
      disconnectTimer = setTimeout(() => {
        wasDisconnected = true;
        setSseConnected(false);
      }, 1500);
    };
    const onOffline = () => {
      clearDisconnectTimer();
      wasDisconnected = true;
      setSseConnected(false);
    };
    const onOnline = () => {
      if (wasDisconnected) {
        queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
        if (isOwnerApprovalViewer) queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
        window.dispatchEvent(new CustomEvent('cwp:sse-reconnected'));
      }
    };
    try {
      es = new window.EventSource('/api/admin-realtime-stream', { withCredentials: true });
      es.onopen = () => {
        clearDisconnectTimer();
        setSseConnected(true);
        if (hasConnectedOnce && wasDisconnected) {
          wasDisconnected = false;
          queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
          if (isOwnerApprovalViewer) queryClient.invalidateQueries({ queryKey: ['cwp-ai-pending-count'] });
          window.dispatchEvent(new CustomEvent('cwp:sse-reconnected'));
        }
        hasConnectedOnce = true;
      };
      es.onerror = markDisconnectedDebounced;
      es.addEventListener('ADMIN_NOTIFICATION', handleNotificationEvent);
      es.onmessage = (evt) => {
        try {
          const parsed = evt?.data ? JSON.parse(evt.data) : null;
          if (parsed?.type === 'ADMIN_NOTIFICATION' || parsed?.event === 'ADMIN_NOTIFICATION') {
            handleNotificationEvent();
          }
        } catch {
          // ignore non-JSON heartbeat payloads
        }
      };
    } catch {
      setSseConnected(false);
    }
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      clearDisconnectTimer();
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      try {
        es?.removeEventListener('ADMIN_NOTIFICATION', handleNotificationEvent);
        es?.close();
      } catch {
        // ignore
      }
    };
  }, [queryClient]);

  // Keyboard shortcut Ctrl+K / Cmd+K for Global Search
  const canSearchCustomers = hasPermission('crm.customers.read');
  const canSearchLeads = hasPermission('crm.leads.read');
  const canBook = hasPermission('ops.bookings.manage');
  const canViewFinance = hasPermission('finance.ar.view');
  const canViewOps = hasPermission('ops.work.verify') || canBook;
  const canGlobalSearch = true;
  const searchInputRef = React.useRef(null);

  useEffect(() => {
    if (!searchOpen) return undefined;
    const focusInput = () => {
      const el = searchInputRef.current;
      if (el && typeof el.focus === 'function') {
        el.focus({ preventScroll: true });
        if (el.value) el.select();
      }
    };
    const raf = requestAnimationFrame(focusInput);
    const timer = setTimeout(focusInput, 40);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [searchOpen]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (canGlobalSearch && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canGlobalSearch, sidebarOpen]);

  async function runGlobalSearch(q) {
    setSearchTerm(q);
    const clean = q.trim().toLowerCase();
    if (clean.length < 2 || !canGlobalSearch) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const [custRes, leadRes] = await Promise.all([
        canSearchCustomers ? restRequest(`/api/v1/crm/customers?search=${encodeURIComponent(clean)}&limit=6&includeSummary=false`).catch(() => ({ customers: [] })) : Promise.resolve({ customers: [] }),
        canSearchLeads ? restRequest('/api/v1/crm/leads').catch(() => ({ leads: [] })) : Promise.resolve({ leads: [] }),
      ]);
      const customers = canSearchCustomers
        ? (custRes.customers || custRes.data || [])
            .map((c) => {
              const name = c.customerName || c.name || c.full_name || 'Unnamed Customer';
              const phone = c.phone || c.customerNumber || c.customer_phone || '—';
              const regList = Array.isArray(c.vehicles)
                ? c.vehicles.map((v) => v?.registrationNo || v?.registration_no || '').filter(Boolean)
                : [];
              const vehicleText = regList.length > 0
                ? regList.join(', ')
                : (c.vehicleNo || (c.vehicle && c.vehicle !== '—' ? String(c.vehicle) : '') || 'No vehicle');
              return { raw: c, name, phone, vehicleText };
            })
            .filter(({ raw, name, phone, vehicleText }) =>
              `${name} ${phone} ${vehicleText} ${raw.customerCode || raw.customer_code || ''}`.toLowerCase().includes(clean)
            )
            .slice(0, 6)
            .map(({ raw, name, phone, vehicleText }) => {
              const searchKey = phone && phone !== '—' ? phone : name;
              const encodedKey = encodeURIComponent(searchKey);
              const encodedId = encodeURIComponent(raw.id);
              return {
                id: `cust-${raw.id}`,
                customerId: raw.id,
                type: 'Customer',
                title: name,
                code: raw.customerCode || raw.customer_code || '',
                subtitle: `${phone} · ${vehicleText}`,
                href: `/customers?customerId=${encodedId}&tab=overview`,
                actions: [
                  {
                    key: 'details',
                    label: 'Customer Details',
                    icon: 'person',
                    href: `/customers?customerId=${encodedId}&tab=overview`,
                  },
                  {
                    key: 'plans',
                    label: 'Plans & Assigned',
                    icon: 'loyalty',
                    href: `/customers?customerId=${encodedId}&tab=plans`,
                  },
                  {
                    key: 'bookings',
                    label: 'Existing Bookings',
                    icon: 'event_note',
                    href: `/bookings?tab=list&search=${encodedKey}`,
                  },
                  ...(canViewOps
                    ? [{
                        key: 'jobs',
                        label: 'Service Work',
                        icon: 'build',
                        href: `/operations?tab=jobs&search=${encodedKey}`,
                      }]
                    : []),
                  ...(canBook && Number(raw.assetCount ?? ((Number(raw.vehicleCount) || 0) + (Number(raw.solarCount) || 0))) > 0
                    ? [{
                        key: 'new_booking',
                        label: 'New Booking',
                        icon: 'add_circle',
                        tone: 'primary',
                        href: `/bookings?tab=list&newBooking=1&customerId=${encodedId}`,
                      }]
                    : []),
                  ...(canViewFinance
                    ? [{
                        key: 'payments',
                        label: 'Payments & Dues',
                        icon: 'payments',
                        href: `/finance?search=${encodedKey}`,
                      }]
                    : []),
                ],
              };
            })
        : [];
      const leads = canSearchLeads
        ? (leadRes.leads || leadRes.data || [])
            .filter((l) => `${l.name || ''} ${l.phone || ''} ${l.source || ''}`.toLowerCase().includes(clean))
            .slice(0, 4)
            .map((l) => ({
              id: `lead-${l.id}`,
              type: 'Lead',
              title: l.name || 'Unnamed Lead',
              subtitle: `${l.phone || '—'} · ${l.stage || 'new'}`,
              href: '/leads',
            }))
        : [];
      setSearchResults([...customers, ...leads]);
    } finally {
      setSearching(false);
    }
  }

  const visibleRoutesByGroup = useMemo(() => {
    const map = {};
    for (const grp of NAV_GROUPS) map[grp] = [];
    for (const r of ROUTE_REGISTRY) {
      if (!hasPermission(r.permission)) continue;
      if (!map[r.group]) map[r.group] = [];
      map[r.group].push(r);
    }
    return map;
  }, [hasPermission]);

  return (
    <div className="cwp-admin-shell min-h-dvh flex bg-[#F5F7FB] text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[#0E141B] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to content
      </a>
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar: Midnight Navy #0E141B + Electric Cyan #05EAF5 */}
      <aside
        aria-label="Admin Navigation"
        data-collapsed={sidebarCollapsed ? 'true' : 'false'}
        className={`cwp-admin-sidebar fixed lg:sticky top-0 left-0 z-40 h-dvh bg-[#0E141B] text-slate-300 border-r border-white/10 flex flex-col transition-all duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div
          style={{ height: 'var(--cwp-d-header-h)' }}
          className="px-3 flex items-center justify-between border-b border-white/10 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <BrandLogo slot={sidebarCollapsed?"compactMark":"darkLogo"} alt="CWP" className="w-6 h-6 rounded-md object-contain shrink-0" />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold text-white truncate leading-tight">CWP Detailers</div>
                <div className="text-[10px] font-medium text-[#05EAF5]/90 leading-none truncate mt-0.5">
                  Operations Portal
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <AppIcon name={sidebarCollapsed ? 'chevron_right' : 'chevron_left'} size={16} />
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
          >
            <AppIcon name="close" size={18} />
          </button>
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label="Admin sections"
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--cwp-d-nav-group-gap)' }}
          className="flex-1 overflow-y-auto overscroll-contain px-2 py-2"
        >
          {NAV_GROUPS.map((group) => {
            const items = visibleRoutesByGroup[group] || [];
            if (!items.length) return null;
            return (
              <div key={group}>
                {!sidebarCollapsed && (
                  <div
                    style={{ fontSize: 'var(--cwp-d-nav-group-font)' }}
                    className="px-2 mb-1 font-bold uppercase tracking-wider text-slate-500"
                  >
                    {group}
                  </div>
                )}
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const isActive = activeRoute?.id === item.id;
                    return (
                      <Link
                        key={item.id}
                        href={item.path}
                        onMouseEnter={() => preloadRouteModule(item.path)}
                        onFocus={() => preloadRouteModule(item.path)}
                        aria-current={isActive ? 'page' : undefined}
                        title={item.title}
                        style={{
                          padding: 'var(--cwp-d-nav-py) var(--cwp-d-nav-px)',
                          gap: 'var(--cwp-d-nav-gap)',
                          fontSize: 'var(--cwp-d-nav-font)',
                        }}
                        className={`flex items-center min-h-[40px] lg:min-h-0 rounded-lg font-medium transition-colors leading-tight ${
                          isActive
                            ? 'bg-[#05EAF5]/15 text-[#05EAF5] border border-[#05EAF5]/30'
                            : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
                        }`}
                      >
                        <AppIcon name={item.icon} size={17} />
                        {!sidebarCollapsed && (
                          <span className="truncate flex-1">{item.title}</span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Footer: Appearance, Mobile Density Switcher, Account Sign Out & Status */}
        <div className="p-2 border-t border-white/10 shrink-0 space-y-2 cwp-safe-bottom">
          {/* Color theme switcher inside mobile drawer (header theme switcher handles sm+) */}
          {!sidebarCollapsed && (
            <div className="sm:hidden px-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Appearance
              </div>
              <div
                role="group"
                aria-label="Color theme"
                className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-white/5 border border-white/10"
              >
                {[
                  { id: 'system', label: 'Auto' },
                  { id: 'light', label: 'Light' },
                  { id: 'dark', label: 'Dark' },
                ].map((opt) => {
                  const isSelected = themeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setThemeMode(opt.id)}
                      aria-pressed={isSelected}
                      className={`min-h-[36px] lg:min-h-[28px] rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#05EAF5] text-[#0E141B]'
                          : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Density switcher inside mobile drawer (since header switcher hides on < sm) */}
          <div className="sm:hidden px-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
              Display Density
            </div>
            <div
              role="group"
              aria-label="Mobile display density"
              className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-white/5 border border-white/10"
            >
              {densityPresets.map((preset) => {
                const isSelected = density === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDensity(preset.id)}
                    aria-pressed={isSelected}
                    className={`min-h-[40px] rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#05EAF5]/20 text-[#05EAF5] ring-1 ring-[#05EAF5]/40'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mobile account & sign out row */}
          <div className="sm:hidden flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-white/5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{user?.username || 'admin'}</div>
              <div className="text-[10px] text-slate-400 truncate">{user?.role || 'superadmin'}</div>
            </div>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1 px-3 min-h-[44px] rounded-md bg-rose-500/15 text-rose-300 text-xs font-medium hover:bg-rose-500/25 cursor-pointer shrink-0"
            >
              <AppIcon name="logout" size={15} />
              <span>Sign out</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg bg-white/5 text-[10px] text-slate-300">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-[#05EAF5] shrink-0" />
              {!sidebarCollapsed && <span className="truncate">CWP Ops · IST</span>}
            </span>
            {!sidebarCollapsed && (
              <a href="/" className="text-[#05EAF5] hover:underline shrink-0">
                Public Site
              </a>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header
          style={{ height: 'var(--cwp-d-header-h)' }}
          className="cwp-admin-header cwp-safe-top sticky top-0 z-20 min-h-[48px] lg:min-h-0 bg-[var(--cwp-surface-card)]/95 backdrop-blur border-b border-[var(--cwp-border)] px-2 sm:px-3 lg:px-4 flex items-center justify-between gap-1.5 sm:gap-2"
        >
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden w-11 h-11 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <AppIcon name="menu" size={22} />
            </button>
            <BrandLogo slot="headerLogo"
              alt="CWP"
              className="lg:hidden w-6 h-6 rounded-md object-contain shrink-0"
            />
            <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[11px] text-slate-500 truncate min-w-0">
              <span className="hidden sm:inline">Admin</span>
              <span className="hidden sm:inline">/</span>
              {activeRoute?.group && activeRoute.group !== activeRoute.title && (
                <>
                  <span className="hidden md:inline truncate">{activeRoute.group}</span>
                  <span className="hidden md:inline">/</span>
                </>
              )}
              <span className="font-semibold text-slate-900 truncate text-[12px] sm:text-[11px]">
                {activeRoute?.title || 'Overview'}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {canGlobalSearch && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                title="Search customers, leads, and pages (Ctrl+K)"
                className="inline-flex items-center justify-center gap-1.5 w-10 h-10 sm:w-auto sm:h-7 sm:px-2.5 rounded-lg sm:rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                <AppIcon name="search" size={16} />
                <span className="sr-only sm:hidden">Search</span>
                <span className="hidden sm:inline lg:hidden">Search</span>
                <span className="hidden lg:inline">Search customers, leads...</span>
                <kbd className="hidden xl:inline px-1 py-0 text-[9.5px] bg-white border border-slate-200 rounded">
                  Ctrl K
                </kbd>
              </button>
            )}

            {/* Global Theme Switcher (Light / Dark / System) */}
            <div
              role="group"
              aria-label="Color theme"
              className="hidden sm:inline-flex items-center p-0.5 rounded-md border border-slate-200 bg-slate-100/80"
            >
              {themeOptions.map((opt) => {
                const isSelected = themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setThemeMode(opt.id)}
                    aria-pressed={isSelected}
                    aria-label={`${opt.label} theme`}
                    title={`${opt.label} theme`}
                    className={`w-6 h-6 inline-flex items-center justify-center rounded transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    <AppIcon name={opt.icon} size={13} />
                  </button>
                );
              })}
            </div>

            {/* Global Density Switcher (desktop/tablet header; also in mobile drawer) */}
            <div
              role="group"
              aria-label="Display density"
              className="hidden sm:inline-flex items-center p-0.5 rounded-md border border-slate-200 bg-slate-100/80"
            >
              {densityPresets.map((preset) => {
                const isSelected = density === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDensity(preset.id)}
                    aria-pressed={isSelected}
                    title={`${preset.label} density — ${preset.description}`}
                    className={`px-1.5 h-6 rounded text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            <span
              title={sseConnected ? 'Realtime stream connected' : 'Realtime stream standby'}
              className={`hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                sseConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${sseConnected ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              {sseConnected ? 'Live' : 'Sync'}
            </span>

            {isOwnerApprovalViewer && pendingApprovalsCount > 0 && (
              <Link
                href="/ai-intelligence?tab=approvals"
                title="Open AI Approval Inbox"
                aria-label={`${pendingApprovalsCount} pending AI approval${pendingApprovalsCount === 1 ? '' : 's'} — open Approval Inbox`}
                className="inline-flex items-center gap-1 h-8 sm:h-7 px-2 rounded-lg sm:rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                <AppIcon name="assignment_turned_in" size={14} />
                <span className="tabular-nums">{pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}</span>
                <span className="hidden md:inline">
                  Approval{pendingApprovalsCount === 1 ? '' : 's'}
                </span>
              </Link>
            )}

            {canReadNotifications && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(true);
                    notificationsQuery.refetch();
                    if (isOwnerApprovalViewer) pendingApprovalsQuery.refetch();
                  }}
                  aria-label={unreadCount > 0 ? `Open notifications (${unreadCount > 99 ? '99+' : unreadCount} unread)` : 'Open notifications'}
                  title="Notifications"
                  className="w-10 h-10 sm:w-7 sm:h-7 inline-flex items-center justify-center rounded-lg sm:rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
                >
                  <AppIcon name="notifications" size={18} />
                </button>
                {unreadCount > 0 && (
                  <span aria-hidden="true" className="pointer-events-none absolute -top-1 -right-1 min-w-[16px] h-[16px] px-0.5 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </div>
            )}

            <div className="hidden sm:flex items-center gap-1.5 pl-1.5 border-l border-slate-200">
              <div className="hidden md:block text-right">
                <div className="text-[11px] font-semibold text-slate-800 leading-none">{user?.username || 'admin'}</div>
                <div className="text-[9.5px] text-slate-500 mt-0.5 leading-none">{user?.role || 'superadmin'}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
              >
                <AppIcon name="logout" size={16} />
              </button>
            </div>
          </div>
        </header>

        {/* Page Header + Body */}
        <main id="main-content" className={`cwp-main-content flex-1 w-full max-w-none ${isServiceWorkspace ? 'cwp-service-workspace' : ''}`}>
          {activeRoute && (
            <div
              style={{ marginBottom: 'var(--cwp-d-page-head-mb)' }}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <h1
                  style={{ fontSize: 'var(--cwp-d-page-title)' }}
                  className="font-bold text-[var(--cwp-ink)] tracking-tight leading-tight"
                >
                  {activeRoute.title}
                </h1>
                <p
                  style={{ fontSize: 'var(--cwp-d-page-subtitle)' }}
                  className="text-slate-500 mt-0.5 leading-tight"
                >
                  {activeRoute.subtitle}
                </p>
              </div>
              {activeRoute.id === 'not-found' ? (
                <StatusBadge label="404 Not Found" tone="warning" />
              ) : null}
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Global Search Dialog */}
      <Dialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Quick Customer & Lead Search"
        subtitle="Type name, mobile, or vehicle number — then jump straight to any action"
        size="lg"
      >
        <div className="space-y-4">
          <div className="relative">
            <Input
              ref={searchInputRef}
              placeholder="Type name, phone, customer code, or vehicle number..."
              value={searchTerm}
              onChange={(e) => runGlobalSearch(e.target.value)}
              leadingIcon="search"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  runGlobalSearch('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-700 px-1.5 py-0.5 rounded cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          {searching && <p className="text-xs text-slate-500">Searching...</p>}
          {!searching && searchTerm.trim().length >= 2 && searchResults.length === 0 && (
            <p className="text-xs text-slate-500">No matching customers or leads found.</p>
          )}
          <div className="space-y-2.5">
            {searchTerm.trim().length < 2 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Quick Jump — Authorized Pages &amp; Actions
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {ROUTE_REGISTRY.filter((r) => hasPermission(r.permission)).slice(0, 12).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        navigate(r.path);
                      }}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-left text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      <AppIcon name={r.icon} size={15} className="text-slate-500" />
                      <span className="truncate">{r.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {searchTerm.trim().length >= 2 && ROUTE_REGISTRY.filter((r) => hasPermission(r.permission) && `${r.title} ${r.subtitle} ${r.group}`.toLowerCase().includes(searchTerm.trim().toLowerCase())).slice(0, 4).map((r) => (
              <button
                key={`route-${r.id}`}
                type="button"
                onClick={() => {
                  setSearchOpen(false);
                  navigate(r.path);
                }}
                className="w-full text-left rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AppIcon name={r.icon} size={16} className="text-slate-500" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">{r.title}</div>
                    <div className="text-[11px] text-slate-500 truncate">{r.group}</div>
                  </div>
                </div>
                <StatusBadge label="Page" tone="neutral" />
              </button>
            ))}
            {searchResults.map((item) => {
              const go = (href) => {
                setSearchOpen(false);
                navigate(href);
              };
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200 bg-white p-3 hover:border-slate-300 transition-colors space-y-2.5"
                >
                  <button
                    type="button"
                    onClick={() => go(item.href)}
                    className="w-full text-left flex items-center justify-between gap-3 cursor-pointer group"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 group-hover:text-blue-700">
                          {item.title}
                        </span>
                        {item.code && (
                          <span className="text-[11px] font-mono text-slate-500">{item.code}</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{item.subtitle}</div>
                    </div>
                    <StatusBadge label={item.type} tone={item.type === 'Customer' ? 'info' : 'warning'} />
                  </button>

                  {Array.isArray(item.actions) && item.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                      {item.actions.map((act) => (
                        <button
                          key={act.key}
                          type="button"
                          onClick={() => go(act.href)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            act.tone === 'primary'
                              ? 'bg-blue-600 text-white hover:bg-blue-700'
                              : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200'
                          }`}
                        >
                          <AppIcon name={act.icon} size={14} />
                          <span>{act.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </Dialog>
      {/* Notifications Drawer */}
      <Drawer
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        title="Notifications"
        subtitle={`${unreadCount} unread · Filtered to your assigned branches`}
        widthClass="max-w-md"
        footer={
          <div className="w-full flex items-center justify-between gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => notificationsQuery.refetch()}
              disabled={notificationsQuery.isFetching}
            >
              Refresh
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={unreadCount === 0 || markAllReadMutation.isPending}
              loading={markAllReadMutation.isPending}
              onClick={() => markAllReadMutation.mutate()}
            >
              Mark All Read
            </Button>
          </div>
        }
      >
        {isOwnerApprovalViewer && (
          <div
            className={`mb-3 rounded-xl border p-3 flex items-center justify-between gap-2 text-xs ${
              pendingApprovalsCount > 0
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            <div className="min-w-0">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AppIcon name="assignment_turned_in" size={15} />
                <span>
                  {pendingApprovalsCount > 0
                    ? `${pendingApprovalsCount} Owner Approval${pendingApprovalsCount === 1 ? '' : 's'} Pending`
                    : 'Owner Approval Inbox'}
                </span>
              </div>
              <p className="text-[11px] opacity-80 mt-0.5">
                {pendingApprovalsCount > 0
                  ? 'Dismissed push notifications remain available here.'
                  : 'All AI requests awaiting review or receipts live here.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setNotificationsOpen(false);
                navigate('/ai-intelligence?tab=approvals');
              }}
              className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 font-semibold text-[11px] hover:bg-slate-100 cursor-pointer"
            >
              Open Inbox
            </button>
          </div>
        )}

        {notificationsQuery.isLoading ? (
          <p className="text-xs text-slate-500">Loading notifications...</p>
        ) : notificationsQuery.isError ? (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
            Unable to load notifications: {notificationsQuery.error?.message || 'Service unavailable'}
          </div>
        ) : notifications.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No notifications in your scope.</p>
        ) : (
          <div className="space-y-2.5">
            {notifications.map((n) => {
              const isRead = Boolean(n.is_read);
              const sev = String(n.severity || 'info').toLowerCase();
              const showCategory = n.category && String(n.category).toLowerCase() !== sev;
              return (
                <div
                  key={n.id}
                  className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                    isRead ? 'bg-white border-slate-200 opacity-80' : 'bg-sky-50/50 border-sky-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">{n.title || 'Notification'}</div>
                      {showCategory && (
                        <div className="text-[11px] text-slate-500 mt-0.5 capitalize">
                          {String(n.category).replace(/[_-]+/g, ' ')}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                      <SeverityIndicator level={sev} size="sm" />
                      {!isRead && <span className="w-2 h-2 rounded-full bg-sky-600" title="Unread" />}
                    </div>
                  </div>
                  {n.message && <p className="text-slate-700 leading-relaxed">{n.message}</p>}
                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                    <span className="font-mono">{formatIstDateTime(n.created_at || n.createdAt)}</span>
                    {!isRead && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={markReadMutation.isPending}
                        onClick={() => markReadMutation.mutate(n.id)}
                      >
                        Mark Read
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Drawer>
    </div>
  );
}
