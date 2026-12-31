import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restStaffRequest, getTodayIst } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { formatStaffTimeDisplay, formatStaffDateDisplay } from '../lib/dateTime';
import { attendanceCategory, summarizeAttendance } from '../lib/attendancePresentation.mjs';
import { Card, Button, Dialog } from './ui';

const STATES = {
  "present": [
    "Present",
    "हाज़िर",
    "check",
    "bg-emerald-100 text-emerald-900"
  ],
  "half": [
    "Half day",
    "आधा दिन",
    "timelapse",
    "bg-orange-100 text-orange-900"
  ],
  "absent": [
    "Absent",
    "गैरहाज़िर",
    "close",
    "bg-rose-100 text-rose-900"
  ],
  "weekly_off": [
    "Weekly off",
    "साप्ताहिक छुट्टी",
    "event",
    "bg-blue-100 text-blue-900"
  ],
  "paid_leave": [
    "Paid leave",
    "वेतन सहित छुट्टी",
    "event_available",
    "bg-purple-100 text-purple-900"
  ],
  "unpaid_leave": [
    "Unpaid leave",
    "बिना वेतन छुट्टी",
    "event_busy",
    "bg-purple-100 text-purple-900"
  ],
  "holiday": [
    "Holiday",
    "छुट्टी",
    "event",
    "bg-blue-100 text-blue-900"
  ],
  "training": [
    "Training",
    "ट्रेनिंग",
    "school",
    "bg-cyan-100 text-cyan-900"
  ],
  "remaining": [
    "Upcoming",
    "आने वाला दिन",
    "remove",
    "bg-slate-50 text-slate-500"
  ],
  "missing_punch": [
    "Incomplete attendance",
    "अधूरी हाज़िरी",
    "help",
    "bg-slate-100 text-slate-700"
  ],
  "pending_verification": [
    "Awaiting verification",
    "जाँच बाकी",
    "help",
    "bg-slate-100 text-slate-700"
  ],
  "rejected": [
    "Rejected",
    "नामंज़ूर",
    "help",
    "bg-slate-100 text-slate-700"
  ],
  "shift_unconfigured": [
    "Duty timing missing",
    "ड्यूटी का समय तय नहीं",
    "help",
    "bg-slate-100 text-slate-700"
  ],
  "today_pending": [
    "On duty",
    "ड्यूटी चालू है",
    "schedule",
    "bg-cyan-100 text-cyan-900"
  ],
  "today_not_started": [
    "Not checked in",
    "हाज़िरी बाकी है",
    "schedule",
    "bg-cyan-100 text-cyan-900"
  ],
  "outside_employment": [
    "Outside employment",
    "नौकरी की अवधि से बाहर",
    "remove",
    "bg-slate-50 text-slate-500"
  ],
  "unresolved": [
    "Needs review",
    "जाँच बाकी",
    "help",
    "bg-slate-100 text-slate-700"
  ],
  "unknown": [
    "Status unavailable",
    "जानकारी नहीं मिली",
    "help",
    "bg-slate-100 text-slate-700"
  ]
};
export function MonthlyAttendanceCalendar() {
  const { staff, isAuthenticated } = useStaffAuth();
  const { lang } = useI18n();
  const { isOnline } = useSync();
  const hi = lang === 'hi';
  const isHinglish = lang === 'hinglish';
  const current = getTodayIst().slice(0,7);
  const [month,setMonth] = useState(current);
  const [selected,setSelected] = useState(getTodayIst());
  const [detailOpen,setDetailOpen] = useState(false);
  const query = useQuery({
    queryKey: ['staff-attendance-month',staff?.staffId,month],
    queryFn: () => restStaffRequest('/api/v1/workforce/me/attendance/month?month='+encodeURIComponent(month)),
    enabled: Boolean(isAuthenticated && staff?.staffId && isOnline), staleTime: 0, retry: 1,
  });
  const days = Array.isArray(query.data?.days) ? query.data.days : [];
  const info = d => STATES[attendanceCategory(d)] || STATES.unknown;
  const HINGLISH_STATE = {
    present: 'Poore din ki haziri',
    half: 'Aadhe din ki haziri',
    absent: 'Gair hazir',
    weekly_off: 'Chhutti (Weekly off)',
    paid_leave: 'Chhutti',
    unpaid_leave: 'Chhutti (Unpaid)',
    holiday: 'Chhutti',
    today_pending: 'Aaj duty chal rahi hai',
    today_not_started: 'Aaj haziri baaki hai',
    unresolved: 'Jaanch baaki hai',
  };
  const label = d => {
    const k = attendanceCategory(d);
    if (isHinglish && HINGLISH_STATE[k]) return HINGLISH_STATE[k];
    return (STATES[k] || STATES.unknown)[hi ? 1 : 0];
  };
  const statLabel = k => (isHinglish && HINGLISH_STATE[k]) ? HINGLISH_STATE[k] : STATES[k][hi ? 1 : 0];
  const chosen = days.find(d=>d.date===selected);
  const offset = (new Date(month+'-01T00:00:00Z').getUTCDay()+6)%7;
  const counts = summarizeAttendance(days);
  const hasTodayPending = Boolean(counts.today_pending > 0);
  return <Card title={hi?'महीने की हाज़िरी':isHinglish?'Is mahine ki haziri':'Monthly attendance'} subtitle={hi?'दिन पर टैप करके जानकारी देखें':isHinglish?'Kisi bhi tareekh par dabakar detail dekhein':'Tap a date to see details'}>
    <input type="month" aria-label={hi?'महीना':'Month'} value={month} max={current} onChange={e=>{if(e.target.value && e.target.value<=current){setMonth(e.target.value);setSelected('');setDetailOpen(false)}}} className="w-full min-h-11 rounded-xl border border-slate-300 p-2 text-sm mb-3"/>
    {!isOnline ? <p role="status" className="text-sm">{hi?'हाज़िरी देखने के लिए इंटरनेट चालू करें।':isHinglish?'Haziri dekhne ke liye internet chalu karein.':'Connect to the internet to view attendance.'}</p> : query.isError ? <div role="alert" className="space-y-2"><p className="text-sm">{hi?'हाज़िरी की जानकारी नहीं मिली।':isHinglish?'Haziri load nahi hui. Dobara try karein.':'Attendance could not be loaded.'}</p><Button size="sm" onClick={()=>query.refetch()}>{hi?'फिर कोशिश करें':isHinglish?'Dobara try karein':'Try again'}</Button></div> : query.isPending ? <p aria-live="polite" className="text-sm">{hi?'जानकारी आ रही है...':isHinglish?'Haziri aa rahi hai...':'Loading attendance...'}</p> : <>
      {hasTodayPending && (
        <div role="status" className="mb-3 rounded-xl border border-cyan-200 bg-cyan-50 px-3 py-2 text-xs font-medium text-cyan-950">
          {hi
            ? 'आज की हाज़िरी लग गई है। ड्यूटी पूरी होने (चेक-आउट) के बाद आज का दिन फ़ाइनल गिना जाएगा।'
            : isHinglish
            ? 'Aaj ki haziri lag gayi hai. Duty poori hone (check-out) ke baad aaj ka attendance final hoga.'
            : 'You are checked in today. Today counts as a finalized present day after check-out.'}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 mb-3 text-center">
        {['present','half','absent','unresolved'].map(k=><div key={k} className={'rounded-xl px-2 py-2 '+STATES[k][3]}><div className="text-lg font-bold tabular-nums">{counts[k]||0}</div><div className="text-[11px] font-semibold leading-tight">{statLabel(k)}</div></div>)}
      </div>
      {counts.unresolved>0 && <div role="status" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{hi?'कुछ दिनों की जाँच बाकी है। इन्हें हाज़िर या गैरहाज़िर नहीं गिना गया है। सुपरवाइज़र से बात करें।':'Some days need review. They are not counted as present or absent. Ask your supervisor.'}{counts.shift_unconfigured>0 && <p className="mt-1">{hi?'ड्यूटी का समय तय नहीं:':'Duty timing missing:'} {counts.shift_unconfigured}</p>}</div>}
      <div className="grid grid-cols-7 gap-1 text-center">
        {(hi?['सोम','मंगल','बुध','गुरु','शुक्र','शनि','रवि']:['Mon','Tue','Wed','Thu','Fri','Sat','Sun']).map(x=><span key={x} className="text-[11px] text-slate-600">{x}</span>)}
        {Array.from({length:offset},(_,i)=><span key={'gap'+i}/>)}
        {days.map(d=><button key={d.date} type="button" aria-label={d.date+' '+label(d)} aria-pressed={selected===d.date} onClick={()=>{setSelected(d.date);setDetailOpen(true)}} className={'min-h-12 rounded-lg text-sm font-semibold flex flex-col items-center justify-center '+info(d)[3]+(selected===d.date?' ring-2 ring-slate-900':'')}><span>{Number(d.date.slice(-2))}</span><span className="material-symbols-outlined text-[16px]" aria-hidden="true">{info(d)[2]}</span></button>)}
      </div>
      <div className="flex flex-wrap gap-2 mt-3">{[...new Set(days.map(attendanceCategory))].map(k=><span key={k} className={'rounded px-2 py-1 text-xs '+(STATES[k]||STATES.unknown)[3]}><span className="material-symbols-outlined text-[14px] align-middle mr-1" aria-hidden="true">{(STATES[k]||STATES.unknown)[2]}</span> · {(STATES[k]||STATES.unknown)[hi?1:0]}</span>)}</div>
      {chosen && <Dialog open={detailOpen} onClose={()=>setDetailOpen(false)} title={formatStaffDateDisplay(chosen.date,lang)} footer={<Button variant="secondary" className="w-full" onClick={()=>setDetailOpen(false)}>{hi?'बंद करें':'Close'}</Button>}>
        <div className={'rounded-xl p-3 flex items-center gap-2 font-semibold '+info(chosen)[3]}><span className="material-symbols-outlined" aria-hidden="true">{info(chosen)[2]}</span>{label(chosen)}</div>
        {['shift_unconfigured','missing_punch','pending_verification','unknown','rejected'].includes(attendanceCategory(chosen)) && <p className="text-sm mt-3 text-slate-700">{hi?'इस दिन की हाज़िरी की जानकारी के लिए सुपरवाइज़र से बात करें।':'Ask your supervisor about the attendance record for this day.'}</p>}
        <dl className="mt-3 divide-y divide-slate-100 text-sm">{[[hi?'आने का समय':'Check-in',chosen.checkinAt?formatStaffTimeDisplay(chosen.checkinAt,lang):'—'],[hi?'जाने का समय':'Check-out',chosen.checkoutAt?formatStaffTimeDisplay(chosen.checkoutAt,lang):'—'],[hi?'ड्यूटी का समय':'Duty timing',chosen.shiftStart&&chosen.shiftEnd?chosen.shiftStart+' – '+chosen.shiftEnd:'—']].map(([k,v])=><div key={k} className="py-3 flex justify-between gap-3"><dt className="text-slate-600">{k}</dt><dd className="font-semibold text-right">{v}</dd></div>)}
        {Number.isFinite(chosen.workedMinutes)&& !['shift_unconfigured','missing_punch','pending_verification','unknown','rejected','today_pending','today_not_started','remaining','outside_employment'].includes(attendanceCategory(chosen)) && <div className="py-3 flex justify-between gap-3"><dt className="text-slate-600">{hi?'गिने गए काम का समय':'Counted work time'}</dt><dd className="font-semibold">{Math.floor(chosen.workedMinutes/60)} {hi?'घंटे':'h'} {chosen.workedMinutes%60} {hi?'मिनट':'m'}</dd></div>}</dl>
        <p className="text-xs text-slate-500">{hi?'यह अंतिम वेतन का हिसाब नहीं है।':'This is not a final salary statement.'}</p>
      </Dialog>}
      <p className="text-xs text-slate-500 mt-3">{hi?'यह मौजूदा हाज़िरी का रिकॉर्ड है, अंतिम वेतन का हिसाब नहीं।':'Current attendance record, not a final salary statement.'}</p>
    </>}
  </Card>;
}
