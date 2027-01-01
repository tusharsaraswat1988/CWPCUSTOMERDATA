import React, { useState } from 'react';
import { Link } from 'wouter';
import { AppIcon, StatusBadge } from '../../components/ui';
import { asArray, customerOverviewHref } from './aiHelpers';

export function formatRelativeAge(isoValue) {
  if (!isoValue) return '';
  const ts = Date.parse(isoValue);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export function formatExpiryHint(expiresAt) {
  if (!expiresAt) return '';
  const ts = Date.parse(expiresAt);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.floor((ts - Date.now()) / 1000);
  if (diffSec <= 0) return 'Expired';
  const min = Math.floor(diffSec / 60);
  if (min < 1) return 'Expires in <1 min';
  if (min < 60) return `Expires in ${min} min`;
  const hr = Math.floor(min / 60);
  return `Expires in ${hr} hr`;
}

export function ApprovalEntityBlock({ entity, businessUnitName }) {
  if (!entity?.name && !businessUnitName) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-semibold text-slate-900 break-words">
            {entity?.name || businessUnitName}
          </span>
          {entity?.code && (
            <span className="font-mono text-[11px] font-medium px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
              {entity.code}
            </span>
          )}
        </div>
        <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {entity?.type && <span>{entity.type}</span>}
          {entity?.status && (
            <>
              <span aria-hidden="true">·</span>
              <span>{entity.status}</span>
            </>
          )}
          {businessUnitName && (
            <>
              <span aria-hidden="true">·</span>
              <span>{businessUnitName}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function NotesChangeBlock({ noteChange }) {
  if (!noteChange) return null;
  const toneClass =
    noteChange.mode === 'clear'
      ? 'border-rose-200 bg-rose-50/70'
      : noteChange.mode === 'replace'
        ? 'border-amber-200 bg-amber-50/70'
        : 'border-sky-200 bg-sky-50/70';

  return (
    <div className={`rounded-lg border p-2.5 space-y-2 text-xs ${toneClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="font-semibold text-slate-900">Notes Update</span>
        <StatusBadge
          label={noteChange.modeLabel}
          tone={noteChange.mode === 'clear' ? 'danger' : noteChange.mode === 'replace' ? 'warning' : 'info'}
        />
      </div>

      {noteChange.existingNotes && (
        <div className="space-y-0.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
            Current Notes
          </div>
          <p className="rounded bg-white/90 border border-slate-200 px-2 py-1.5 text-slate-700 whitespace-pre-wrap break-words">
            {noteChange.existingNotes}
          </p>
        </div>
      )}

      {noteChange.mode === 'append' && noteChange.addedText && (
        <div className="space-y-0.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-700">
            Added Text (Existing notes preserved)
          </div>
          <p className="rounded bg-emerald-50 border border-emerald-200 px-2 py-1.5 text-slate-900 font-medium whitespace-pre-wrap break-words">
            {noteChange.addedText}
          </p>
        </div>
      )}

      {(noteChange.mode === 'replace' || noteChange.mode === 'add') && noteChange.proposedNotes && (
        <div className="space-y-0.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-sky-700">
            {noteChange.mode === 'replace' ? 'New Notes (Replaces above)' : 'New Notes'}
          </div>
          <p className="rounded bg-white border border-sky-200 px-2 py-1.5 text-slate-900 font-medium whitespace-pre-wrap break-words">
            {noteChange.proposedNotes}
          </p>
        </div>
      )}

      {noteChange.warning && (
        <p className="text-[11px] font-medium text-amber-900">{noteChange.warning}</p>
      )}
    </div>
  );
}

export function CommunicationReviewBlock({ communication }) {
  const [showAllRecipients, setShowAllRecipients] = useState(false);
  if (!communication) return null;

  const recipients = asArray(communication.recipients);
  const excluded = asArray(communication.excluded);
  const visibleRecipients = showAllRecipients ? recipients : recipients.slice(0, 3);

  return (
    <div className="space-y-2.5 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-500">Purpose</span>
          <span className="font-semibold text-slate-900">{communication.purpose}</span>
        </div>
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-500">Recipients</span>
          <span className="font-semibold text-slate-900 tabular-nums">
            {communication.eligibleCount} eligible
            {communication.excludedCount > 0 ? ` · ${communication.excludedCount} excluded` : ''}
          </span>
        </div>
        <div className="px-3 py-2 flex flex-wrap items-start justify-between gap-2">
          <span className="text-slate-500 shrink-0">Audience</span>
          <span className="text-slate-800 text-right break-words max-w-[260px]">
            {communication.audienceDescription}
          </span>
        </div>
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-500">Delivery method</span>
          <span className="text-slate-800">{communication.deliveryMethod}</span>
        </div>
      </div>

      {recipients.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-700 flex items-center justify-between gap-2">
            <span>Approved Messages ({recipients.length})</span>
            <span className="font-normal text-slate-500">{communication.languageLabel}</span>
          </div>
          <div className="divide-y divide-slate-100">
            {visibleRecipients.map((r, idx) => (
              <div key={`${r.customerCode}-${idx}`} className="px-3 py-2 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-semibold text-slate-900 break-words">
                    {r.name}
                    {r.customerCode ? (
                      <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500">
                        {r.customerCode}
                      </span>
                    ) : null}
                  </span>
                  {r.amount && (
                    <span className="font-semibold text-emerald-700 tabular-nums">{r.amount}</span>
                  )}
                </div>
                <p className="rounded bg-emerald-50/60 border border-emerald-100 px-2 py-1.5 text-[11.5px] text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                  {r.messagePreview}
                </p>
              </div>
            ))}
          </div>
          {recipients.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllRecipients((v) => !v)}
              className="w-full px-3 py-2 text-[11px] font-semibold text-sky-700 hover:bg-slate-50 border-t border-slate-100 cursor-pointer"
            >
              {showAllRecipients
                ? 'Show fewer recipients'
                : `Show all ${recipients.length} recipients (${recipients.length - 3} more)`}
            </button>
          )}
        </div>
      )}

      {excluded.length > 0 && (
        <details className="rounded-lg border border-amber-200 bg-amber-50/60 overflow-hidden">
          <summary className="px-3 py-2 text-[11px] font-semibold text-amber-900 cursor-pointer select-none">
            {excluded.length} customer{excluded.length === 1 ? '' : 's'} excluded from this send
          </summary>
          <ul className="px-3 pb-2.5 space-y-1 text-[11px] text-amber-950 border-t border-amber-100 pt-2">
            {excluded.map((ex, idx) => (
              <li key={`${ex.customerCode}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-medium">{ex.customerCode}</span>
                <span className="text-right break-words">{ex.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function ApprovalChangesList({ businessReview, fallbackChanges = [] }) {
  const changes = asArray(businessReview?.changes);
  const nonNoteChanges = changes.filter((c) => c.fieldKey !== 'notes');
  const noteChange = businessReview?.noteChange;

  if (businessReview?.communication) {
    return <CommunicationReviewBlock communication={businessReview.communication} />;
  }

  return (
    <div className="space-y-2.5">
      {nonNoteChanges.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[10.5px] font-semibold uppercase tracking-wide text-slate-600">
            What Will Change
          </div>
          <div className="divide-y divide-slate-100">
            {nonNoteChanges.map((row, idx) => {
              const showBefore = row.before !== null && row.before !== undefined && row.mode !== 'new' && row.mode !== 'info';
              return (
                <div key={`${row.fieldKey || row.label}-${idx}`} className="px-3 py-2 text-xs space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">{row.label}</div>
                  {showBefore ? (
                    <div className="grid grid-cols-1 gap-1">
                      <div className="rounded bg-slate-50 px-2 py-1 text-slate-500 line-through break-words">
                        <span className="sr-only">Current: </span>
                        {row.before}
                      </div>
                      <div className="rounded bg-sky-50 border border-sky-100 px-2 py-1 text-slate-900 font-semibold break-words">
                        <span className="sr-only">Proposed: </span>
                        {row.after}
                      </div>
                    </div>
                  ) : (
                    <div className="font-semibold text-slate-900 break-words">{row.after}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {noteChange && <NotesChangeBlock noteChange={noteChange} />}

      {changes.length === 0 && !noteChange && fallbackChanges.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100 text-xs">
          {fallbackChanges.map((row, idx) => (
            <div key={`${row.label}-${idx}`} className="px-3 py-2 flex flex-wrap justify-between gap-2">
              <span className="text-slate-500">{row.label}</span>
              <span className="font-medium text-slate-900 break-words">{row.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ApprovalReceiptView({ receipt, backHref = '/ai-intelligence?tab=approvals' }) {
  if (!receipt) return null;
  const isCompleted = receipt.outcome === 'completed';
  const changedItems = asArray(receipt.changedItems);

  return (
    <section
      role="status"
      className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
        isCompleted
          ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
          : 'border-rose-200 bg-rose-50 text-rose-950'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold inline-flex items-center gap-1.5">
          <AppIcon name={isCompleted ? 'verified' : 'error'} size={17} />
          <span>{receipt.outcomeLabel || (isCompleted ? 'Successfully Completed' : 'Not Executed')}</span>
        </div>
        <StatusBadge
          label={receipt.dataChanged ? 'Record updated' : 'No data changed'}
          tone={receipt.dataChanged ? 'success' : 'neutral'}
        />
      </div>

      {receipt.headline && <p className="font-semibold text-sm leading-snug">{receipt.headline}</p>}
      {receipt.summary && <p className="leading-relaxed opacity-90">{receipt.summary}</p>}
      {receipt.rollbackNotice && (
        <p className="font-medium rounded bg-white/70 border border-rose-200 px-2.5 py-1.5">
          {receipt.rollbackNotice}
        </p>
      )}

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5 pt-2 border-t border-black/10 text-[11.5px]">
        {receipt.entityName && (
          <div>
            <dt className="opacity-70">Record</dt>
            <dd className="font-semibold break-words">
              {receipt.entityName}
              {receipt.entityCode ? ` · ${receipt.entityCode}` : ''}
            </dd>
          </div>
        )}
        {receipt.executedAtIst && receipt.executedAtIst !== '—' && (
          <div>
            <dt className="opacity-70">Timestamp</dt>
            <dd className="font-medium">{receipt.executedAtIst}</dd>
          </div>
        )}
        {receipt.agentName && (
          <div>
            <dt className="opacity-70">Requested by</dt>
            <dd className="font-medium">{receipt.agentName}</dd>
          </div>
        )}
        {receipt.authorizationMode && (
          <div>
            <dt className="opacity-70">Authorization</dt>
            <dd className="font-medium">{receipt.authorizationMode}</dd>
          </div>
        )}
        {receipt.deliveryState && (
          <div className="sm:col-span-2">
            <dt className="opacity-70">Delivery Status</dt>
            <dd className="font-medium">{receipt.deliveryState}</dd>
          </div>
        )}
      </dl>

      {changedItems.length > 0 && (
        <div className="rounded-lg bg-white/80 border border-black/10 divide-y divide-black/5">
          {changedItems.slice(0, 10).map((it, idx) => (
            <div key={`${it.label}-${idx}`} className="px-2.5 py-1.5 flex flex-wrap justify-between gap-2 text-[11px]">
              <span className="opacity-75">{it.label}</span>
              <span className="font-medium break-words text-right">{it.value}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {receipt.customerId && (
          <Link
            href={customerOverviewHref(receipt.customerId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-medium text-xs hover:bg-emerald-800"
          >
            <AppIcon name="folder_shared" size={14} />
            <span>{receipt.nextActionLabel || 'Open Record'}</span>
          </Link>
        )}
        {receipt.nextActionHref && (
          <Link
            href={receipt.nextActionHref}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-medium text-xs hover:bg-emerald-800"
          >
            <AppIcon name="open_in_new" size={14} />
            <span>{receipt.nextActionLabel || 'View Details'}</span>
          </Link>
        )}
        {backHref && (
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 font-medium text-xs hover:bg-slate-50"
          >
            <AppIcon name="inbox" size={14} />
            <span>Back to Approval Inbox</span>
          </Link>
        )}
      </div>
    </section>
  );
}

export function TechnicalDetailsDisclosure({ details }) {
  if (!details) return null;
  const rows = [
    { label: 'Reference ID', value: details.operationId },
    { label: 'Capability', value: details.capabilityKey },
    { label: 'Risk Tier', value: details.riskTier },
    { label: 'Policy Version', value: details.policyVersion },
    { label: 'Action Digest (prefix)', value: details.actionDigestPrefix },
    { label: 'Backend Status', value: details.status },
  ].filter((r) => r.value !== null && r.value !== undefined && r.value !== '');

  if (rows.length === 0) return null;

  return (
    <details className="rounded-lg border border-slate-200 bg-white overflow-hidden text-xs">
      <summary className="px-3 py-2 font-medium text-slate-600 cursor-pointer select-none flex items-center justify-between gap-2 hover:bg-slate-50">
        <span className="inline-flex items-center gap-1.5">
          <AppIcon name="code" size={14} />
          <span>Technical Details</span>
        </span>
        <span className="text-[11px] text-slate-400">Diagnostics only</span>
      </summary>
      <dl className="px-3 py-2.5 border-t border-slate-100 space-y-1.5 text-[11px] bg-slate-50/50">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-wrap justify-between gap-2">
            <dt className="text-slate-500">{r.label}</dt>
            <dd className="font-mono text-slate-700 break-all text-right">{String(r.value)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function ApprovalBusinessReview({ businessReview, fallbackChanges = [] }) {
  if (!businessReview) return null;
  const warnings = asArray(businessReview.warnings);
  const impacts = asArray(businessReview.impacts);

  return (
    <div className="space-y-3">
      {/* Affected Entity */}
      <ApprovalEntityBlock
        entity={businessReview.entity}
        businessUnitName={businessReview.businessUnitName}
      />

      {/* Warnings (duplicate / stale / overwrite) */}
      {warnings.length > 0 && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-1">
          <div className="font-semibold inline-flex items-center gap-1.5">
            <AppIcon name="warning" size={15} />
            <span>Please Check Before Approving</span>
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-[11.5px]">
            {warnings.map((w, idx) => (
              <li key={idx} className="break-words">{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Exact Proposed Changes */}
      <ApprovalChangesList businessReview={businessReview} fallbackChanges={fallbackChanges} />

      {/* Material Business Impact */}
      {impacts.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 space-y-1">
          <div className="font-semibold inline-flex items-center gap-1.5 text-slate-900">
            <AppIcon name="info" size={15} />
            <span>Business Impact</span>
          </div>
          <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-slate-700">
            {impacts.map((imp, idx) => (
              <li key={idx} className="break-words">{imp}</li>
            ))}
          </ul>
          {businessReview.reversibleLabel && (
            <p className="text-[11px] text-slate-500 pt-0.5">{businessReview.reversibleLabel}</p>
          )}
        </section>
      )}
    </div>
  );
}
