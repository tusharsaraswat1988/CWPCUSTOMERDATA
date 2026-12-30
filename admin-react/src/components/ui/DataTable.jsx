import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon } from './AppIcon';
import { Button } from './Button';
import { EmptyState, ErrorState, LoadingState } from './AsyncStates';

export function DataTable({
  columns = [],
  rows = [],
  keyField = 'id',
  selectedRowKey = null,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your search or filter criteria.',
  pageSize = 20,
  hidePagination = false,
  onRowClick,
  externalSortKey = null,
  externalSortDir = null,
  onSortChange = null,
  ariaLabel = 'Data table',
}) {
  const [internalSortKey, setInternalSortKey] = useState(null);
  const [internalSortDir, setInternalSortDir] = useState('asc');
  const [page, setPage] = useState(1);

  const isExternalSort = typeof onSortChange === 'function';
  const sortKey = isExternalSort ? externalSortKey : internalSortKey;
  const sortDir = isExternalSort ? (externalSortDir || 'asc') : internalSortDir;

  const sortedRows = useMemo(() => {
    if (isExternalSort || !sortKey) return rows;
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
  }, [rows, columns, sortKey, sortDir, isExternalSort]);

  const effectivePageSize = hidePagination ? Math.max(1, sortedRows.length) : pageSize;
  const totalPages = hidePagination ? 1 : Math.max(1, Math.ceil(sortedRows.length / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const pageRows = useMemo(() => {
    if (hidePagination) return sortedRows;
    const start = (safePage - 1) * effectivePageSize;
    return sortedRows.slice(start, start + effectivePageSize);
  }, [sortedRows, safePage, effectivePageSize, hidePagination]);

  function toggleSort(key) {
    if (isExternalSort) {
      const nextDir = sortKey === key && sortDir === 'asc' ? 'desc' : 'asc';
      onSortChange(key, nextDir);
      return;
    }
    if (internalSortKey === key) {
      setInternalSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setInternalSortKey(key);
      setInternalSortDir('asc');
    }
    setPage(1);
  }

  if (loading) {
    return <LoadingState rows={4} label={`Loading ${ariaLabel.toLowerCase()}...`} />;
  }

  if (error) {
    return <ErrorState error={error} onRetry={onRetry} />;
  }

  if (!rows.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div>
      {/* Mobile Card List (< 768px): zero horizontal scroll, all columns & actions accessible */}
      <div
        role="region"
        aria-label={ariaLabel}
        className="md:hidden divide-y divide-slate-200"
      >
        {pageRows.map((row, idx) => {
          const rowKey = typeof keyField === 'function' ? keyField(row, idx) : (row[keyField] ?? idx);
          const isSelected = selectedRowKey !== null && selectedRowKey !== undefined && String(rowKey) === String(selectedRowKey);
          const primaryCol = columns[0];
          const actionCol = columns.find((c) => {
            const k = String(c.key || '').toLowerCase();
            const l = String(c.label || '').toLowerCase();
            return k === 'actions' || k === 'action' || k === 'assign' || l === 'actions' || l === 'action' || l.startsWith('add stop');
          });
          const detailCols = columns.slice(1).filter((c) => c !== actionCol);

          return (
            <div
              key={rowKey}
              data-selected={isSelected ? 'true' : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              data-interactive={onRowClick ? 'true' : undefined}
              className={`cwp-mobile-card flex flex-col transition-colors ${
                isSelected
                  ? 'bg-blue-50/80 ring-1 ring-inset ring-blue-200'
                  : onRowClick
                    ? 'bg-white active:bg-slate-50 cursor-pointer'
                    : 'bg-white'
              }`}
            >
              {/* Primary header row */}
              {primaryCol && (
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1 text-[13px] font-medium text-slate-900 break-words">
                    {primaryCol.render ? primaryCol.render(row) : (row[primaryCol.key] ?? '—')}
                  </div>
                </div>
              )}

              {/* Secondary key-value grid */}
              {detailCols.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11.5px]">
                  {detailCols.map((col) => (
                    <div key={col.key} className="min-w-0">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 truncate">
                        {col.label || col.key}
                      </dt>
                      <dd className="text-slate-700 break-words mt-0.5 leading-snug">
                        {col.render ? col.render(row) : (row[col.key] ?? '—')}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              {/* Action bar */}
              {actionCol && (
                <div
                  className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-100"
                  onClick={(e) => e.stopPropagation()}
                >
                  {actionCol.render ? actionCol.render(row) : (row[actionCol.key] ?? null)}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Desktop / Tablet Data Table (>= 768px) */}
      <div
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        className="hidden md:block overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-2 rounded-md"
      >
        <table aria-label={ariaLabel} style={{ fontSize: 'var(--cwp-d-table-font)' }} className="cwp-data-table w-full text-left border-collapse">
          <thead>
            <tr
              style={{ fontSize: 'var(--cwp-d-th-font)' }}
              className="border-b border-slate-200 bg-slate-50 sticky top-0 z-10 font-semibold tracking-wide text-slate-600"
            >
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={col.sortable ? (isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                    style={{ padding: 'var(--cwp-d-th-py) var(--cwp-d-th-px)' }}
                    className={`whitespace-nowrap ${col.headerClassName || ''}`}
                  >
                    {col.sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 min-h-[28px] py-1 -my-1 px-1 -mx-1 hover:text-[var(--cwp-ink)] cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                      >
                        <span>{col.label}</span>
                        <AppIcon
                          name={isSorted ? (sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'}
                          size={14}
                        />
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
            {pageRows.map((row, idx) => {
              const rowKey = typeof keyField === 'function' ? keyField(row, idx) : (row[keyField] ?? idx);
              const isSelected = selectedRowKey !== null && selectedRowKey !== undefined && String(rowKey) === String(selectedRowKey);
              return (
                <tr
                  key={rowKey}
                  data-selected={isSelected ? 'true' : undefined}
                  aria-selected={isSelected ? 'true' : undefined}
                  data-interactive={onRowClick ? 'true' : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={
                    isSelected
                      ? 'bg-blue-50/80 hover:bg-blue-50 cursor-pointer transition-colors ring-1 ring-inset ring-blue-200'
                      : onRowClick
                        ? 'hover:bg-slate-50 cursor-pointer transition-colors'
                        : 'hover:bg-slate-50/60'
                  }
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      style={{ padding: 'var(--cwp-d-td-py) var(--cwp-d-td-px)' }}
                      className={`align-middle leading-snug ${col.cellClassName || ''}`}
                    >
                      {col.render ? col.render(row) : (row[col.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!hidePagination && totalPages > 1 && (
        <div
          style={{ padding: 'var(--cwp-d-table-foot-py) var(--cwp-d-table-foot-px)' }}
          className="cwp-pagination flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 text-[11px] text-slate-600"
        >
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
