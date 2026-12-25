import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { restRequest, formatIstDateTime } from '../lib/apiClient';

const PANELS = [
  { id: 'activity', label: 'Activity & Recovery', key: 'activities', path: '/activity?limit=50' },
  { id: 'requirements', label: 'Missing Features', key: 'requirements', path: '/requirements?limit=50' },
  { id: 'agents', label: 'Connected Agents', key: 'agents', path: '/agents' },
  { id: 'capabilities', label: 'Available Capabilities', key: 'capabilities', path: '/capabilities' },
];
const card = 'rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900';
const muted = 'text-slate-500 dark:text-slate-400';
const tag = 'inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200';
function DateStamp({ value }) {
  return <span className="text-xs text-slate-500 dark:text-slate-400">{value ? formatIstDateTime(value) + ' IST' : 'Not recorded'}</span>;
}
function Empty({ children }) {
  return <div className={card + ' px-5 py-10 text-center text-sm ' + muted}>{children}</div>;
}
function Item({ title, subtitle, badge, when, children }) {
  return <article className={card + ' p-4 space-y-3'}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-1"><h3 className="break-words font-semibold text-slate-900 dark:text-slate-100">{title}</h3>{subtitle && <p className={'text-sm ' + muted}>{subtitle}</p>}</div>
      {badge && <span className={tag}>{badge.replaceAll('_', ' ')}</span>}
    </div>
    {children}
    {when && <DateStamp value={when}/>}
  </article>;
}
export default function AiProductIntelligencePage() {
  const [active, setActive] = useState('activity');
  const [expanded, setExpanded] = useState(null);
  const client = useQueryClient();
  const panel = useMemo(() => PANELS.find(x => x.id === active) || PANELS[0], [active]);
  const security = useQuery({queryKey:['cwp-ai-governance','security'],queryFn:()=>restRequest('/api/v1/ai/security'),refetchInterval:60_000,retry:false});
  const lockdown = useMutation({
    mutationFn:()=>restRequest('/api/v1/ai/security/lockdown',{method:'POST',body:{}}),
    onSuccess:()=>client.invalidateQueries({queryKey:['cwp-ai-governance']}),
  });
  const overview = useQuery({queryKey:['cwp-ai-governance','overview'],queryFn:()=>restRequest('/api/v1/ai/overview'),refetchInterval:60_000,retry:false});
  const listing = useQuery({queryKey:['cwp-ai-governance',panel.id],queryFn:()=>restRequest('/api/v1/ai'+panel.path),refetchInterval:60_000,retry:false});
  const rows = Array.isArray(listing.data?.[panel.key]) ? listing.data[panel.key] : [];
  const refresh = () => client.invalidateQueries({queryKey:['cwp-ai-governance']});
  const error = overview.error || listing.error;
  return <div className="space-y-5 pb-12 text-slate-900 dark:text-slate-100">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">AI & Product Intelligence</h1>
        <p className={'text-sm max-w-2xl ' + muted}>Business actions, missing features and agent access in one owner-controlled workspace.</p>
      </div>
      <button type="button" onClick={refresh} disabled={overview.isFetching || listing.isFetching} className="rounded-xl border border-cyan-300 bg-cyan-50 px-4 py-2.5 text-sm font-semibold text-cyan-950 shadow-sm hover:bg-cyan-100 disabled:opacity-60 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-100 dark:hover:bg-cyan-900">Refresh records</button>
    </header>
    <section className={card + ' p-4 space-y-3'} aria-label="AI emergency protection">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-semibold">AI Emergency Security</h2>
          <p className={'text-sm ' + muted}>{security.isError ? 'Security status unavailable: treat AI access as locked.' : security.isLoading ? 'Checking cloud security status...' : security.data?.locked ? 'AI emergency lock is active.' : 'Emergency lock is not active. AI business writes remain disabled.'}</p>
          <p className={'text-xs ' + muted}>Passkey enrollment and independent owner approval are not yet available.</p>
        </div>
        <button type="button" disabled={lockdown.isPending || security.isLoading || security.isError || security.data?.locked}
          onClick={() => {if(window.confirm('Activate the emergency AI lock and invalidate any previously issued AI security challenges? This action cannot be unlocked from this screen.'))lockdown.mutate();}}
          className="rounded-xl border border-rose-400 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-900 shadow-sm hover:bg-rose-100 disabled:opacity-50 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-200">
          {lockdown.isPending ? 'Locking...' : 'Emergency AI Lockdown'}
        </button>
      </div>
      {lockdown.isError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Lockdown could not be confirmed. AI operations remain disabled by default.</p>}
    </section>
    <section aria-label="AI security state" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/30">
      <p className="font-semibold text-amber-950 dark:text-amber-200">Protected setup: AI business changes are locked</p>
      <p className="mt-1 text-sm text-amber-900 dark:text-amber-300">No AI provider has permission to create jobs, edit customers or record payments through this gateway. Independent owner verification and audited approvals must be implemented before enabling writes.</p>
    </section>
    {error && <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
      {error.code === 'AI_SCHEMA_PENDING' ? 'AI foundation migration has not been applied to this database. No records are displayed.' : 'Live AI records could not be loaded. No demo data has been substituted.'}
      <div className="mt-1 text-xs">{error.message}</div>
    </div>}
    {!error && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[
        ['Active agents',overview.data?.agentCounts?.find(x=>x.status==='active')?.count ?? 0],
        ['Available capabilities',overview.data?.capabilityCounts?.find(x=>x.lifecycle==='available')?.count ?? 0],
        ['Pending approvals',overview.data?.operationCounts?.find(x=>x.status==='pending_approval')?.count ?? 0],
        ['Open business gaps',(overview.data?.requirementCounts||[]).filter(x=>x.status!=='verified_resolved' && x.status!=='rejected').reduce((s,x)=>s+Number(x.count||0),0)]
      ].map(([label,value])=><div key={label} className={card+' p-4'}><div className={'text-xs font-medium ' +muted}>{label}</div><div className="mt-2 text-2xl font-bold tabular-nums">{value}</div></div>)}
    </div>}
    <nav aria-label="AI governance sections" className="flex gap-2 overflow-x-auto pb-1">
      {PANELS.map(x=><button type="button" key={x.id} onClick={()=>{setActive(x.id);setExpanded(null);}} aria-current={active===x.id?'page':undefined} className={'shrink-0 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors '+(active===x.id?'border-cyan-400 bg-cyan-50 text-cyan-950 dark:border-cyan-600 dark:bg-cyan-950 dark:text-cyan-100':'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800')}>{x.label}</button>)}
    </nav>
    <section aria-label={panel.label} className="space-y-3">
      {listing.isLoading ? <Empty>Loading live records...</Empty> : error ? null : rows.length===0 ? <Empty>
        {active==='activity'?'No AI operations have been recorded yet. This does not include activity outside the new gateway.':active==='requirements'?'No business capability gaps have been captured yet.':active==='agents'?'No external AI agents have been connected or authorized.':'No AI capabilities have been verified and published yet.'}
      </Empty> : rows.map((row,index)=>{
        const key=row.id||row.capability_key||row.provider_code||index;
        if(active==='activity')return <Item key={key} title={row.business_summary} subtitle={[row.provider_name||'Unspecified source',row.authorized_user?'Approved by '+row.authorized_user:null,row.business_unit].filter(Boolean).join(' · ')} badge={row.status} when={row.occurred_at}>
          <div className={'text-xs '+muted}>Risk: {row.risk_level}. Recovery is not enabled until dependency checks, owner verification and reverse-action rules are live.</div>
          <button type="button" onClick={()=>setExpanded(expanded===key?null:key)} aria-expanded={expanded===key} className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700">{expanded===key?'Hide':'View'} activity details</button>
          {expanded===key && <ActivityEvents operationId={row.id}/>}
        </Item>;
        if(active==='requirements')return <Item key={key} title={row.business_title} subtitle={row.department} badge={row.priority+' · '+row.status} when={row.updated_at}>
          <p className="text-sm"><strong>Business objective:</strong> {row.business_objective}</p>
          <p className="text-sm"><strong>Why it is missing:</strong> {row.current_limitation}</p>
          <p className="text-sm"><strong>Expected result:</strong> {row.expected_outcome}</p>
          {row.example_scenario && <p className="text-sm"><strong>Example:</strong> {row.example_scenario}</p>}
          <p className={'text-xs '+muted}>Related incidents: {row.occurrence_count}</p>
        </Item>;
        if(active==='agents')return <Item key={key} title={row.display_name} subtitle={'Provider: '+row.provider_code} badge={row.status} when={row.updated_at}>
          <p className={'text-sm '+muted}>Read access: {row.read_enabled?'Enabled':'Disabled'} · Write access: {row.write_enabled?'Enabled':'Disabled'} · Independent owner verification: {row.verified_owner_auth?'Verified':'Not verified'}</p>
        </Item>;
        return <Item key={key} title={row.business_title} subtitle={row.department+' · '+row.business_description} badge={row.lifecycle} when={row.last_verified_at}>
          <p className={'text-xs '+muted}>Business impact risk: {row.risk_level}. Execution {row.execution_enabled?'enabled':'locked'}.</p>
        </Item>;
      })}
    </section>
    <p className={'text-xs '+muted}>Times shown in India Standard Time. This screen is read-only; no reversal or access-granting buttons are available until secure approval is implemented.</p>
  </div>;
}
function ActivityEvents({operationId}) {
  const query=useQuery({queryKey:['cwp-ai-governance','events',operationId],queryFn:()=>restRequest('/api/v1/ai/activity/'+encodeURIComponent(operationId)+'/events'),retry:false});
  if(query.isLoading)return <p className="text-xs">Loading recorded actions...</p>;
  if(query.isError)return <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">Unable to load activity history.</p>;
  const events=query.data?.events||[];
  if(!events.length)return <p className="text-xs text-slate-500 dark:text-slate-400">No detailed events have been recorded.</p>;
  return <ol className="space-y-2 border-l-2 border-slate-200 pl-3 dark:border-slate-700">{events.map(e=><li key={e.id}><p className="text-sm font-medium">{e.business_description}</p><p className="text-xs text-slate-500 dark:text-slate-400">{e.event_kind} · <DateStamp value={e.recorded_at}/></p></li>)}</ol>;
}
