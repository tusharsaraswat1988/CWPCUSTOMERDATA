import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restStaffRequest, getTodayIst } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { formatStaffTimeDisplay, formatStaffDateDisplay } from '../lib/dateTime';
import { Card, Button } from './ui';

const STATES = {
  present: ['Present','हाज़िर','P','bg-emerald-100 text-emerald-900'],
  half: ['Half day','आधा दिन','H','bg-orange-100 text-orange-900'],
  absent: ['Absent','गैरहाज़िर','A','bg-rose-100 text-rose-900'],
  weekly_off: ['Weekly off','साप्ताहिक छुट्टी','W','bg-blue-100 text-blue-900'],
  paid_leave: ['Paid leave','वेतन सहित छुट्टी','L','bg-blue-100 text-blue-900'],
  unpaid_leave: ['Unpaid leave','बिना वेतन छुट्टी','U','bg-amber-100 text-amber-900'],
  holiday: ['Holiday','छुट्टी','O','bg-blue-100 text-blue-900'],
  training: ['Training','ट्रेनिंग','T','bg-cyan-100 text-cyan-900'],
  remaining: ['Upcoming','आने वाला दिन','–','bg-slate-100 text-slate-500'],
  missing_punch: ['Incomplete attendance','अधूरी हाज़िरी','!','bg-amber-100 text-amber-900'],
  pending_verification: ['Awaiting verification','जाँच बाकी','?','bg-amber-100 text-amber-900'],
  rejected: ['Rejected','नामंज़ूर','R','bg-rose-100 text-rose-900'],
  shift_unconfigured: ['Shift not set','ड्यूटी का समय तय नहीं','!','bg-amber-100 text-amber-900'],
  today_pending: ['Today in progress','आज की ड्यूटी जारी है','•','bg-cyan-100 text-cyan-900'],
  outside_employment: ['Outside employment period','नौकरी की अवधि से बाहर','–','bg-slate-100 text-slate-500'],
  unknown: ['Status unavailable','जानकारी नहीं मिली','?','bg-slate-100 text-slate-700'],
};
export function MonthlyAttendanceCalendar() {
  const { staff } = useStaffAuth();
  const { lang } = useI18n();
  const { isOnline } = useSync();
  const hi = lang === 'hi';
  const current = getTodayIst().slice(0,7);
  const [month,setMonth] = useState(current);
  const [selected,setSelected] = useState('');
  const query = useQuery({
    queryKey: ['staff-attendance-month',staff?.staffId,month],
    queryFn: () => restStaffRequest('/api/v1/workforce/me/attendance/month?month='+encodeURIComponent(month)),
    enabled: Boolean(staff?.staffId && isOnline), staleTime: 0, retry: 1,
  });
  const days = Array.isArray(query.data?.days) ? query.data.days : [];
  const info = d => STATES[d.halfDay ? 'half' : d.category] || STATES.unknown;
  const label = d => info(d)[hi ? 1 : 0];
  const chosen = days.find(d=>d.date===selected);
  const offset = (new Date(month+'-01T00:00:00Z').getUTCDay()+6)%7;
  const counts = days.reduce((a,d)=>{const k=d.halfDay?'half':d.category;a[k]=(a[k]||0)+1;return a;},{});
  return <Card title={hi?'महीने की हाज़िरी':'Monthly attendance'} subtitle={hi?'दिन पर टैप करके जानकारी देखें':'Tap a date to see details'}>
    <input type="month" aria-label={hi?'महीना':'Month'} value={month} max={current} onChange={e=>{if(e.target.value && e.target.value<=current){setMonth(e.target.value);setSelected('')}}} className="w-full min-h-12 rounded-xl border border-slate-300 p-2 text-base mb-3"/>
    {!isOnline ? <p role="status">{hi?'हाज़िरी देखने के लिए इंटरनेट चालू करें।':'Connect to the internet to view attendance.'}</p> : query.isError ? <div role="alert"><p>{hi?'हाज़िरी की जानकारी नहीं मिली।':'Attendance could not be loaded.'}</p><Button onClick={()=>query.refetch()}>{hi?'फिर कोशिश करें':'Try again'}</Button></div> : query.isPending ? <p aria-live="polite">{hi?'जानकारी आ रही है...':'Loading attendance...'}</p> : <>
      <div className="grid grid-cols-3 gap-2 mb-3 text-center">
        {['present','half','absent'].map(k=><div key={k} className={'rounded-xl p-2 '+STATES[k][3]}><div className="text-xl font-bold">{counts[k]||0}</div><div className="text-xs">{STATES[k][hi?1:0]}</div></div>)}
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {(hi?['सोम','मंगल','बुध','गुरु','शुक्र','शनि','रवि']:['Mon','Tue','Wed','Thu','Fri','Sat','Sun']).map(x=><span key={x} className="text-[11px] text-slate-600">{x}</span>)}
        {Array.from({length:offset},(_,i)=><span key={'gap'+i}/>)}
        {days.map(d=><button key={d.date} type="button" aria-label={d.date+' '+label(d)} aria-pressed={selected===d.date} onClick={()=>setSelected(d.date)} className={'min-h-12 rounded-lg text-sm font-semibold flex flex-col items-center justify-center '+info(d)[3]+(selected===d.date?' ring-2 ring-slate-900':'')}><span>{Number(d.date.slice(-2))}</span><span className="text-[10px]">{info(d)[2]}</span></button>)}
      </div>
      <div className="flex flex-wrap gap-2 mt-3">{[...new Set(days.map(d=>d.halfDay?'half':d.category))].map(k=><span key={k} className={'rounded px-2 py-1 text-xs '+(STATES[k]||STATES.unknown)[3]}>{(STATES[k]||STATES.unknown)[2]} · {(STATES[k]||STATES.unknown)[hi?1:0]}</span>)}</div>
      {chosen && <div className="mt-3 border-t border-slate-200 pt-3 space-y-2 text-sm"><div className="font-bold">{formatStaffDateDisplay(chosen.date,lang)} · {label(chosen)}</div><div>{hi?'आने का समय':'Check-in'}: {chosen.checkinAt?formatStaffTimeDisplay(chosen.checkinAt,lang):'—'}</div><div>{hi?'जाने का समय':'Check-out'}: {chosen.checkoutAt?formatStaffTimeDisplay(chosen.checkoutAt,lang):'—'}</div>{chosen.shiftStart&&chosen.shiftEnd&&<div>{hi?'ड्यूटी':'Shift'}: {chosen.shiftStart} – {chosen.shiftEnd}</div>}{chosen.workedMinutes!=null&&<div>{hi?'दर्ज काम का समय':'Counted work time'}: {Math.floor(chosen.workedMinutes/60)}h {chosen.workedMinutes%60}m</div>}</div>}
      <p className="text-xs text-slate-500 mt-3">{hi?'यह मौजूदा हाज़िरी का रिकॉर्ड है, अंतिम वेतन का हिसाब नहीं।':'Current attendance record, not a final salary statement.'}</p>
    </>}
  </Card>;
}
