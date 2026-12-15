import React from 'react';
import { Card, Button, StatusBadge } from '../components/ui';

export function VanillaBridgePage({ route }) {
  const targetUrl = `/admin?tab=${encodeURIComponent(route.vanillaTab || 'records')}`;

  return (
    <Card
      title={route.title}
      subtitle={route.subtitle}
      actions={
        <StatusBadge label="Vanilla Coexistence" tone="info" dot />
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-2">
        <div className="space-y-1.5 max-w-xl">
          <p className="text-sm text-slate-700">
            <strong>{route.title}</strong> is currently served by the production Vanilla Admin V2 module (
            <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">tab={route.vanillaTab}</code>
            ) under CWP&apos;s controlled incremental migration strategy.
          </p>
          <p className="text-xs text-slate-500">
            Your authentication session (<code className="text-[11px]">cwp_adm_sess</code>) and CSRF state are shared seamlessly.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a href={targetUrl}>
            <Button variant="primary" icon="open_in_new">
              Open {route.title} in Classic V2
            </Button>
          </a>
        </div>
      </div>

      {route.quickLinks?.length > 0 && (
        <div className="mt-5 pt-4 border-t border-slate-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2.5">
            Direct Deep Links (Classic Admin V2)
          </p>
          <div className="flex flex-wrap gap-2">
            {route.quickLinks.map((ql) => (
              <a
                key={ql.tab}
                href={`/admin?tab=${encodeURIComponent(ql.tab)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 transition-colors"
              >
                <span className="material-symbols-outlined text-[15px] text-slate-500">arrow_forward</span>
                {ql.label}
              </a>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
