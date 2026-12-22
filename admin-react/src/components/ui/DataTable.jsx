import React, { useMemo, useState } from 'react';
import { Button } from './Button';

export function DataTable({
  columns = [],
  rows = [],
  keyField = 'id',
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your search or filter criteria.',
  pageSize = 20,
  hidePagination = false,
  onRowClick,
  ariaLabel = 'Data table',
}) {
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(1);

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    const getVal = col?.sortValue || ((r) => r[sortKey]);
    return [...rows].sort((a, b) => {
      const va = getVal(a);
      const vb = getVal(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      return sortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }, [rows, columns, sortKey, sortDir]);

  const effectivePageSize = hidePagination ? Math.max(1, sortedRows.length) : pageSize;
  const totalPages = hidePagination ? 1 : Math.max(1, Math.ceil(sortedRows.length / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(() => {
    if (hidePagination) return sortedRows;
    const start = (safePage - 1) * effectivePageSize;
    return sortedRows.slice(start, start + effectivePageSize);
  }, [sortedRows, safePage, effectivePageSize, hidePagination]);

  function toggleSort(key) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  }

  if (loading) {
    return (
      <div className="p-8 space-y-3" aria-busy="true">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-10 rounded-xl bg-slate-100 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 text-center">
        <span className="material-symbols-outlined text-rose-500 text-3xl mb-2">cloud_off</span>
        <p className="text-sm font-semibold text-slate-900">Failed to load data</p>
        <p className="text-xs text-slate-500 mt-1 mb-4">{error.message || String(error)}</p>
        {onRetry && (
          <Button variant="secondary" size="sm" icon="refresh" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (!rows.length) {
    return (
      <div className="p-10 text-center">
        <span className="material-symbols-outlined text-slate-300 text-4xl mb-2">inbox</span>
        <p className="text-sm font-semibold text-slate-800">{emptyTitle}</p>
        <p className="text-xs text-slate-500 mt-1">{emptyDescription}</p>
      </div>
    );
  }

  return (
    <div>
      <div
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-2 rounded-xl"
      >
        <table aria-label={ariaLabel} className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/95 sticky top-0 z-10 text-xs font-semibold uppercase tracking-wider text-slate-500">
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={col.sortable ? (isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                    className={`px-4 py-3 whitespace-nowrap ${col.headerClassName || ''}`}
                  >
                    {col.sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                      >
                        <span>{col.label}</span>
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                          {isSorted ? (sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                        </span>
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pageRows.map((row, idx) => (
              <tr
                key={typeof keyField === 'function' ? keyField(row, idx) : (row[keyField] ?? idx)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={onRowClick ? 'hover:bg-blue-50/40 cursor-pointer transition-colors' : 'hover:bg-slate-50/60'}
              >
                {columns.map((col) => (
                  <td key={col.key} className={`px-4 py-3 align-middle ${col.cellClassName || ''}`}>
                    {col.render ? col.render(row) : (row[col.key] ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!hidePagination && totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 text-xs text-slate-600">
          <span>
            Showing {(safePage - 1) * effectivePageSize + 1}–{Math.min(safePage * effectivePageSize, sortedRows.length)} of {sortedRows.length}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span className="px-2 font-medium">
              Page {safePage} / {totalPages}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
