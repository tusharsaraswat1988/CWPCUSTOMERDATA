import React, { useCallback, useEffect, useRef, useState } from 'react';
import { restRequest } from '../lib/apiClient';
import { Button, Input, StatusBadge } from './ui';

export const FINANCE_CUSTOMER_PAGE_SIZE = 25;

export function buildFinanceCustomerSearchQuery({
  search = '',
  page = 1,
  limit = FINANCE_CUSTOMER_PAGE_SIZE,
  businessUnitId = '',
} = {}) {
  const sp = new URLSearchParams();
  sp.set('page', String(Math.max(1, Number(page) || 1)));
  sp.set('limit', String(Math.min(200, Math.max(1, Number(limit) || FINANCE_CUSTOMER_PAGE_SIZE))));
  sp.set('includeSummary', 'false');
  const trimmed = String(search || '').trim();
  if (trimmed) sp.set('search', trimmed);
  if (businessUnitId && businessUnitId !== 'all') {
    sp.set('businessUnitId', String(businessUnitId));
  }
  return `/api/v1/crm/customers?${sp.toString()}`;
}

export function formatCustomerOptionSummary(customer) {
  if (!customer) return { name: 'Customer', phone: '', code: '', city: '', vehiclesText: '' };
  const name = customer.customerName || customer.name || customer.full_name || 'Customer';
  const phone = customer.phone || customer.customerNumber || customer.customer_phone || '';
  const code = customer.customerCode || customer.customer_code || '';
  const city = customer.cityName || customer.city_name || '';
  const vehicles = Array.isArray(customer.vehicles) ? customer.vehicles : [];
  const regList = vehicles
    .map((v) => v?.registrationNo || v?.registration_no || '')
    .filter(Boolean);
  const vehiclesText = regList.length > 0
    ? regList.join(', ')
    : (customer.vehicle && customer.vehicle !== '—' ? String(customer.vehicle) : '');
  return { name, phone, code, city, vehiclesText };
}

export function CustomerSearchSelector({
  selectedCustomerId = '',
  selectedCustomer = null,
  businessUnitId = 'all',
  onSelect,
  disabled = false,
  label = 'Customer',
  placeholder = 'Search by name, phone, code, vehicle reg, or Hindi name...',
  initialQuery = '',
  searchOnDemand = false,
}) {
  const [searchInput, setSearchInput] = useState(initialQuery || '');
  const [debouncedSearch, setDebouncedSearch] = useState(String(initialQuery || '').trim());
  const [results, setResults] = useState([]);

  useEffect(() => {
    if (initialQuery && !selectedCustomerId) {
      setSearchInput(initialQuery);
      setDebouncedSearch(String(initialQuery).trim());
    }
  }, [initialQuery, selectedCustomerId]);
  const [pagination, setPagination] = useState({ page: 1, limit: FINANCE_CUSTOMER_PAGE_SIZE, total: 0, hasNext: false });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const seqRef = useRef(0);
  const abortRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchPage = useCallback(async ({ pageToLoad = 1, append = false } = {}) => {
    if (disabled) return;
    if (searchOnDemand && !debouncedSearch) {
      setResults([]);
      setPagination({ page: 1, limit: FINANCE_CUSTOMER_PAGE_SIZE, total: 0, hasNext: false });
      setLoading(false);
      setLoadingMore(false);
      setError('');
      return;
    }
    const mySeq = ++seqRef.current;
    if (abortRef.current) {
      try { abortRef.current.abort(); } catch { /* ignore */ }
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;

    if (append) setLoadingMore(true);
    else setLoading(true);
    setError('');

    try {
      const url = buildFinanceCustomerSearchQuery({
        search: debouncedSearch,
        page: pageToLoad,
        limit: FINANCE_CUSTOMER_PAGE_SIZE,
        businessUnitId,
      });
      const res = await restRequest(url, { signal: controller?.signal });
      if (mySeq !== seqRef.current) return;
      const list = Array.isArray(res) ? res : (Array.isArray(res?.customers) ? res.customers : []);
      const pg = res?.pagination || {
        page: pageToLoad,
        limit: FINANCE_CUSTOMER_PAGE_SIZE,
        total: list.length,
        hasNext: false,
      };
      setResults((prev) => {
        if (!append) return list;
        const seen = new Set(prev.map((c) => String(c.id)));
        const merged = [...prev];
        for (const item of list) {
          if (!seen.has(String(item.id))) {
            seen.add(String(item.id));
            merged.push(item);
          }
        }
        return merged;
      });
      setPagination({
        page: Number(pg.page || pageToLoad),
        limit: Number(pg.limit || FINANCE_CUSTOMER_PAGE_SIZE),
        total: Number(pg.total ?? list.length),
        hasNext: Boolean(pg.hasNext),
      });
    } catch (err) {
      if (err?.name === 'AbortError' || mySeq !== seqRef.current) return;
      setError(err?.message || 'Unable to search customers.');
    } finally {
      if (mySeq === seqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [debouncedSearch, businessUnitId, disabled, searchOnDemand]);

  useEffect(() => {
    fetchPage({ pageToLoad: 1, append: false });
    return () => {
      if (abortRef.current) {
        try { abortRef.current.abort(); } catch { /* ignore */ }
      }
    };
  }, [fetchPage]);

  const activeSelection =
    selectedCustomer && String(selectedCustomer.id) === String(selectedCustomerId)
      ? selectedCustomer
      : results.find((c) => String(c.id) === String(selectedCustomerId)) || null;

  const selectedMeta = activeSelection ? formatCustomerOptionSummary(activeSelection) : null;

  return (
    <div className="md:col-span-2 space-y-2.5">
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Input
            label={label}
            placeholder={placeholder}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            disabled={disabled}
          />
        </div>
        {searchInput && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setSearchInput('')}
            disabled={disabled}
          >
            Clear Search
          </Button>
        )}
      </div>

      {selectedCustomerId && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
          <div className="min-w-0">
            <div className="font-semibold text-emerald-950 truncate">
              Selected: {selectedMeta?.name || selectedCustomerId}
              {selectedMeta?.code ? ` (${selectedMeta.code})` : ''}
            </div>
            <div className="text-emerald-800 truncate">
              {selectedMeta?.phone || '—'}
              {selectedMeta?.city ? ` · ${selectedMeta.city}` : ''}
              {selectedMeta?.vehiclesText ? ` · Vehicles: ${selectedMeta.vehiclesText}` : ''}
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              onSelect?.(null);
              if (searchOnDemand) {
                setSearchInput('');
                setDebouncedSearch('');
                setResults([]);
              }
            }}
            disabled={disabled}
          >
            Change
          </Button>
        </div>
      )}

      {(!searchOnDemand || (debouncedSearch && !selectedCustomerId)) ? (
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[11px] text-slate-600">
          <span>
            {loading
              ? 'Searching scoped customers...'
              : `Showing ${results.length} of ${pagination.total} matching customer${pagination.total === 1 ? '' : 's'}`}
          </span>
          {businessUnitId && businessUnitId !== 'all' && (
            <StatusBadge label="BU Scoped" tone="info" />
          )}
        </div>

        {error ? (
          <div className="p-3 text-xs text-rose-700 flex items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => fetchPage({ pageToLoad: 1, append: false })}>
              Retry
            </Button>
          </div>
        ) : loading && results.length === 0 ? (
          <div className="p-3 text-xs text-slate-500">Searching CRM directory...</div>
        ) : results.length === 0 ? (
          <div className="p-3 text-xs text-slate-500">
            {debouncedSearch
              ? `No scoped customers found for "${debouncedSearch}".`
              : 'No customers available in your current organizational scope.'}
          </div>
        ) : (
          <div role="listbox" aria-label="Customer search results" className="max-h-56 overflow-y-auto divide-y divide-slate-100">
            {results.map((c) => {
              const meta = formatCustomerOptionSummary(c);
              const isSelected = String(c.id) === String(selectedCustomerId);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={disabled}
                  onClick={() => {
                    onSelect?.(c);
                    if (searchOnDemand) {
                      setSearchInput('');
                      setDebouncedSearch('');
                      setResults([]);
                    }
                  }}
                  className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                    isSelected ? 'bg-blue-50/90 text-blue-950' : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {meta.name}
                      {meta.code ? <span className="ml-1.5 font-normal text-slate-500">({meta.code})</span> : null}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {meta.phone || 'No phone'}
                      {meta.city ? ` · ${meta.city}` : ''}
                      {meta.vehiclesText ? ` · ${meta.vehiclesText}` : ''}
                    </div>
                  </div>
                  {isSelected ? (
                    <StatusBadge label="Selected" tone="success" />
                  ) : (
                    <span className="text-[11px] font-medium text-blue-700 shrink-0">Select</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {pagination.hasNext && (
          <div className="px-3 py-2 border-t border-slate-100 bg-slate-50/60 flex justify-center">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={loadingMore}
              onClick={() => fetchPage({ pageToLoad: pagination.page + 1, append: true })}
            >
              Load More Customers ({results.length} / {pagination.total})
            </Button>
          </div>
        )}
      </div>
      ) : null}
    </div>
  );
}
