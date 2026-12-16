import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '../lib/authContext';
import { postAction } from '../lib/apiClient';
import { NAV_GROUPS, ROUTE_REGISTRY } from './routeRegistry';
import { Dialog, Input, StatusBadge } from '../components/ui';

export function AdminShell({ activeRoute, children }) {
  const { user, logout, hasPermission } = useAuth();
  const [, navigate] = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  // Close mobile drawer on navigation
  useEffect(() => {
    setSidebarOpen(false);
  }, [activeRoute?.path]);

  // Connect to existing Admin SSE stream for live status indicator
  useEffect(() => {
    if (typeof window.EventSource !== 'function') return undefined;
    let es;
    try {
      es = new window.EventSource('/api/admin-realtime-stream', { withCredentials: true });
      es.onopen = () => setSseConnected(true);
      es.onerror = () => setSseConnected(false);
    } catch {
      setSseConnected(false);
    }
    return () => {
      try {
        es?.close();
      } catch {
        // ignore
      }
    };
  }, []);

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
        canSearchCustomers ? postAction('getAllCustomers', {}).catch(() => ({ customers: [] })) : Promise.resolve({ customers: [] }),
        canSearchLeads ? postAction('getLeads', {}).catch(() => ({ leads: [] })) : Promise.resolve({ leads: [] }),
      ]);
      const customers = canSearchCustomers
        ? (custRes.customers || custRes.data || [])
            .filter((c) => `${c.name || ''} ${c.phone || ''} ${c.vehicleNo || ''}`.toLowerCase().includes(clean))
            .slice(0, 6)
            .map((c) => ({
              id: `cust-${c.id}`,
              type: 'Customer',
              title: c.name || 'Unnamed Customer',
              subtitle: `${c.phone || '—'} · ${c.vehicleNo || 'No vehicle'}`,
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
              {!sidebarCollapsed && <span className="truncate">Admin V2 · IST</span>}
            </span>
            {!sidebarCollapsed && (
              <a href="/" className="text-[#05EAF5] hover:underline shrink-0">
                Site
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
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeRoute && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">{activeRoute.title}</h1>
                <p className="text-xs text-slate-500 mt-0.5">{activeRoute.subtitle}</p>
              </div>
              <StatusBadge
                label={activeRoute.id === 'not-found' ? '404 Not Found' : 'Live Operations'}
                tone={activeRoute.id === 'not-found' ? 'warning' : 'cyan'}
              />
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
    </div>
  );
}
