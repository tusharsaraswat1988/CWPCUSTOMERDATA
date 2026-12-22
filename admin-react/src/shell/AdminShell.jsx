import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/authContext';
import { restRequest, formatIstDateTime } from '../lib/apiClient';
import { NAV_GROUPS, ROUTE_REGISTRY } from './routeRegistry';
import { Button, Dialog, Drawer, Input, StatusBadge, useToast } from '../components/ui';

export function AdminShell({ activeRoute, children }) {
  const { user, logout, hasPermission } = useAuth();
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

  // Connect to existing Admin SSE stream for live status indicator & notifications
  useEffect(() => {
    if (typeof window.EventSource !== 'function') return undefined;
    let es;
    const handleNotificationEvent = () => {
      queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
    };
    try {
      es = new window.EventSource('/api/admin-realtime-stream', { withCredentials: true });
      es.onopen = () => setSseConnected(true);
      es.onerror = () => setSseConnected(false);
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
    return () => {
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
  const canGlobalSearch = canSearchCustomers || canSearchLeads;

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
            .map(({ raw, name, phone, vehicleText }) => ({
              id: `cust-${raw.id}`,
              type: 'Customer',
              title: name,
              subtitle: `${phone} · ${vehicleText}`,
              href: '/customers',
            }))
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
    <div className="min-h-dvh flex bg-[#F5F7FB] text-slate-900">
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
        className={`fixed lg:sticky top-0 left-0 z-40 h-dvh bg-[#0E141B] text-slate-300 border-r border-white/10 flex flex-col transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[264px]'
        } w-[264px] ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Header */}
        <div className="h-14 px-4 flex items-center justify-between border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/cwp-logo.png" alt="CWP" className="w-8 h-8 rounded-lg object-contain shrink-0" />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate leading-tight">CWP Detailers</div>
                <div className="text-[11px] font-medium text-[#05EAF5]/90 mt-0.5 truncate">
                  Operations Portal
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              {sidebarCollapsed ? 'chevron_right' : 'chevron_left'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {NAV_GROUPS.map((group) => {
            const items = visibleRoutesByGroup[group] || [];
            if (!items.length) return null;
            return (
              <div key={group}>
                {!sidebarCollapsed && (
                  <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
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
                        aria-current={isActive ? 'page' : undefined}
                        title={item.title}
                        className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-medium transition-colors ${
                          isActive
                            ? 'bg-[#05EAF5]/15 text-[#05EAF5] border border-[#05EAF5]/30'
                            : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[19px] shrink-0" aria-hidden="true">
                          {item.icon}
                        </span>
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

        {/* Footer Status & Public Site Link */}
        <div className="p-3 border-t border-white/10 shrink-0">
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white/5 text-[11px] text-slate-300">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-[#05EAF5] shrink-0" />
              {!sidebarCollapsed && <span className="truncate">CWP Operations · IST</span>}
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
        <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined">menu</span>
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
              <span className="hidden sm:inline">Admin</span>
              <span className="hidden sm:inline">/</span>
              {activeRoute?.group && activeRoute.group !== activeRoute.title && (
                <>
                  <span className="hidden md:inline truncate">{activeRoute.group}</span>
                  <span className="hidden md:inline">/</span>
                </>
              )}
              <span className="font-semibold text-slate-900 truncate">{activeRoute?.title || 'Overview'}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canGlobalSearch && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Open global search"
                className="inline-flex items-center gap-2 px-3 py-2 min-h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs text-slate-600 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">search</span>
                <span className="hidden sm:inline lg:hidden">Search</span>
                <span className="hidden lg:inline">Search customers, leads...</span>
                <kbd className="hidden xl:inline px-1.5 py-0.5 text-[10px] bg-white border border-slate-200 rounded">
                  Ctrl K
                </kbd>
              </button>
            )}

            <span
              title={sseConnected ? 'Realtime stream connected' : 'Realtime stream standby'}
              className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium ${
                sseConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${sseConnected ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              {sseConnected ? 'Live' : 'Sync'}
            </span>

            {canReadNotifications && (
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen(true);
                  notificationsQuery.refetch();
                }}
                aria-label="Open notifications"
                title="Notifications"
                className="relative min-w-10 min-h-10 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[19px]">notifications</span>
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
            )}

            <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
              <div className="hidden md:block text-right">
                <div className="text-xs font-semibold text-slate-800 leading-none">{user?.username || 'admin'}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{user?.role || 'superadmin'}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl text-slate-600 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[19px]">logout</span>
              </button>
            </div>
          </div>
        </header>

        {/* Page Header + Body */}
        <main id="main-content" className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeRoute && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">{activeRoute.title}</h1>
                <p className="text-xs text-slate-500 mt-0.5">{activeRoute.subtitle}</p>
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
        title="Global Search"
        subtitle="Search across Customers and Leads"
        size="md"
      >
        <div className="space-y-4">
          <Input
            placeholder="Type name, phone, or vehicle number..."
            value={searchTerm}
            onChange={(e) => runGlobalSearch(e.target.value)}
            leadingIcon="search"
            autoFocus
          />
          {searching && <p className="text-xs text-slate-500">Searching...</p>}
          {!searching && searchTerm.trim().length >= 2 && searchResults.length === 0 && (
            <p className="text-xs text-slate-500">No matching customers or leads found.</p>
          )}
          <div className="divide-y divide-slate-100">
            {searchResults.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSearchOpen(false);
                  navigate(item.href);
                }}
                className="w-full text-left py-2.5 px-2 hover:bg-slate-50 rounded-xl flex items-center justify-between gap-3 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900">{item.title}</div>
                  <div className="text-xs text-slate-500">{item.subtitle}</div>
                </div>
                <StatusBadge label={item.type} tone={item.type === 'Customer' ? 'info' : 'warning'} />
              </button>
            ))}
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
              const tone = sev === 'critical' || sev === 'error' ? 'danger' : sev === 'warning' ? 'warning' : 'info';
              return (
                <div
                  key={n.id}
                  className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                    isRead ? 'bg-white border-slate-200 opacity-80' : 'bg-sky-50/50 border-sky-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-slate-900">{n.title || 'Notification'}</div>
                    <div className="flex items-center gap-1 shrink-0">
                      <StatusBadge label={n.category || sev} tone={tone} />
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
