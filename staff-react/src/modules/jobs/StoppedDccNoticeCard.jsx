import React, { useState } from 'react';
import { Button } from '../../components/ui';
import { restStaffRequest, getTodayIst } from '../../lib/apiClient';
import { useI18n } from '../../lib/i18n';

export default function StoppedDccNoticeCard({ notice, onAcknowledged, isOnline }) {
  const { lang } = useI18n();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const hi=lang==='hi',hing=lang==='hinglish';
  const expired=notice.reasonType==='expired';
  const message=hi
    ? (expired?'इस गाड़ी की सफाई की बुकिंग समाप्त हो गई है। कृपया अब इस गाड़ी को साफ न करें।':'इस गाड़ी की सफाई की बुकिंग रद्द कर दी गई है। कृपया अब इस गाड़ी को साफ न करें।')
    : hing
      ? (expired?'Is gaadi ki cleaning booking khatam ho gayi hai. Kripya ab is gaadi ko saaf na karein.':'Is gaadi ki cleaning booking cancel ho gayi hai. Kripya ab is gaadi ko saaf na karein.')
      : (expired?'This vehicle’s cleaning booking has expired. Do not clean this vehicle anymore.':'This vehicle’s cleaning booking has been cancelled. Do not clean this vehicle anymore.');
  async function acknowledge(){
    if(busy||notice.acknowledged||!isOnline||notice.serviceDate!==getTodayIst())return;
    setBusy(true);setError(false);
    try{
      await restStaffRequest('/api/v1/workforce/me/dcc-stop-notices/'+encodeURIComponent(notice.id)+'/ack',{method:'POST',body:{serviceDate:notice.serviceDate}});
      await onAcknowledged();
    }catch(e){setError(true);}finally{setBusy(false);}
  }
  return <section data-testid="dcc-stop-notice" aria-label={hi?'गाड़ी साफ न करें':hing?'Gaadi saaf na karein':'Do not clean'} className="rounded-2xl border-2 border-rose-500 bg-rose-50 p-3 text-rose-950 dark:bg-rose-950 dark:text-rose-50 dark:border-rose-400">
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-semibold">{hi?'स्टॉप':hing?'Stop':'Stop'} #{notice.sequenceOrder} · {hi?'दिन':hing?'Din':'Day'} {notice.dayNumber}/3</span>
      <span className="text-xs font-bold uppercase rounded-full bg-rose-700 text-white px-2 py-1">{hi?'साफ न करें':hing?'Saaf na karein':'DO NOT CLEAN'}</span>
    </div>
    <h3 className="mt-2 text-lg font-bold break-words">{notice.customerName}</h3>
    <p className="font-semibold tabular-nums">{notice.vehicle}</p>
    <p className="mt-2 text-sm font-semibold">{message}</p>
    {notice.acknowledged ? <p role="status" className="mt-3 text-sm font-bold">{hi?'आज की सूचना समझ ली गई है ✓':hing?'Aaj ki soochna samajh li ✓':'Acknowledged today ✓'}</p> : <>
      <Button className="mt-3 w-full" size="md" variant="secondary" disabled={!isOnline||notice.serviceDate!==getTodayIst()} loading={busy} onClick={acknowledge}>OK · {hi?'समझ गया':hing?'Samajh gaya':'Understood'}</Button>
      {(!isOnline||notice.serviceDate!==getTodayIst())&&<p className="mt-2 text-xs">{hi?'ऑनलाइन होने पर आज का रूट रीफ़्रेश करें।':hing?'Online aane par aaj ka route refresh karein.':'Refresh today’s route when online.'}</p>}
      {error&&<p role="alert" className="mt-2 text-xs">{hi?'सूचना दर्ज नहीं हुई। फिर कोशिश करें।':hing?'Soochna save nahi hui. Dobara try karein.':'Not saved. Please retry.'}</p>}
    </>}
  </section>;
}
