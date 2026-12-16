import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { postStaffAction } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { useStaffRoster } from '../hooks/useStaffRoster';
import { Button, Card, Dialog, Input, Select, StatusBadge, useToast } from '../components/ui';

export default function JobsPage() {
  const { staff } = useStaffAuth();
  const { roster, isLoading, refetch } = useStaffRoster();
  const { executeOrQueue, queue, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [segment, setSegment] = useState('dcc'); // 'dcc' | 'special'
  const [search, setSearch] = useState('');
  const [busyJobId, setBusyJobId] = useState(null);

  // DCC proof modal state
  const [dccTarget, setDccTarget] = useState(null);
  const [dccPhotoBase64, setDccPhotoBase64] = useState('');
  const [dccMimeType, setDccMimeType] = useState('image/jpeg');
  const [carNotPresent, setCarNotPresent] = useState(false);
  const [dccReason, setDccReason] = useState('car_not_present');
  const [dccNotes, setDccNotes] = useState('');

  // Special job complete modal state
  const [specialCompleteTarget, setSpecialCompleteTarget] = useState(null);
  const [specialPhotoBase64, setSpecialPhotoBase64] = useState('');
  const [specialMimeType, setSpecialMimeType] = useState('image/jpeg');
  const [specialNotes, setSpecialNotes] = useState('');

  // Exception / Customer Unavailable / Reschedule request modal state
  const [exceptionTarget, setExceptionTarget] = useState(null);
  const [excReason, setExcReason] = useState('customer_unavailable');
  const [excRemarks, setExcRemarks] = useState('');

  const dccJobs = roster?.dailyCarCleaning || [];
  const otherJobs = roster?.otherJobs || [];
  const hasOtherRoles = (staff?.serviceCapabilities || []).some((c) =>
    ['car_washing', 'solar_cleaning', 'detailing', 'car_wash', 'solar'].includes(String(c).toLowerCase())
  ) || otherJobs.length > 0;

  const queueByVehicle = useMemo(() => {
    const m = new Map();
    for (const q of queue) {
      if (q.payload?.vehicleId) m.set(String(q.payload.vehicleId), q);
    }
    return m;
  }, [queue]);

  const queueByJob = useMemo(() => {
    const m = new Map();
    for (const q of queue) {
      if (q.payload?.jobId) m.set(String(q.payload.jobId), q);
    }
    return m;
  }, [queue]);

  const filteredDcc = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dccJobs;
    return dccJobs.filter((j) =>
      `${j.customerName || ''} ${j.vehicle || ''} ${j.address || ''}`.toLowerCase().includes(q)
    );
  }, [dccJobs, search]);

  const filteredOther = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return otherJobs;
    return otherJobs.filter((j) =>
      `${j.customerName || ''} ${j.serviceType || ''} ${j.vehicle || ''} ${j.address || ''}`.toLowerCase().includes(q)
    );
  }, [otherJobs, search]);

  function handleFileRead(file, onDone) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      onDone(dataUrl.split(',')[1] || '', file.type || 'image/jpeg');
    };
    reader.readAsDataURL(file);
  }

  async function submitDccCompletion(e) {
    e.preventDefault();
    if (!dccTarget || busyJobId) return;
    const vehKey = String(dccTarget.vehicleId || dccTarget.id || '');
    if (queueByVehicle.has(vehKey)) {
      toast.warning('This stop is already queued for sync.');
      return;
    }
    if (!dccPhotoBase64) {
      toast.warning('Please capture or select a photo first.');
      return;
    }

    setBusyJobId(vehKey);
    try {
      const completedAtDevice = new Date().toISOString();
      const notes = [carNotPresent ? dccReason : '', dccNotes.trim()].filter(Boolean).join(': ');
      const payload = {
        vehicleId: dccTarget.vehicleId,
        customerId: dccTarget.customerId,
        staffId: staff.staffId,
        photoBase64: dccPhotoBase64,
        mimeType: dccMimeType,
        completedAtDevice,
        carNotPresent,
        tag: carNotPresent ? 'car_not_present' : null,
        status: carNotPresent ? 'car_not_present' : 'completed',
        notes,
      };

      const outcome = await executeOrQueue({
        kind: 'daily_clean',
        label: `${dccTarget.customerName} (${dccTarget.vehicle || 'DCC'})`,
        payload,
        onlineExecutor: (clientMutationId) =>
          postStaffAction('recordDailyCleanWithPhoto', { ...payload, clientMutationId }),
      });

      setDccTarget(null);
      setDccPhotoBase64('');
      setCarNotPresent(false);
      setDccNotes('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(carNotPresent ? 'Exception confirmed by server.' : 'Daily clean confirmed by server!');
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info('Saved locally — waiting for sync when online.');
      }
    } catch (err) {
      toast.error(err.message || 'Could not save stop.');
    } finally {
      setBusyJobId(null);
    }
  }

  async function transitionSpecialJob(job, actionName, successMsg) {
    const jId = String(job.jobId || job.id);
    if (busyJobId) return;
    setBusyJobId(jId);
    try {
      await postStaffAction(actionName, { jobId: jId, staffId: staff.staffId });
      toast.success(successMsg);
      queryClient.invalidateQueries({ queryKey: ['staff-data'] });
    } catch (err) {
      toast.error(err.message || 'Action failed.');
    } finally {
      setBusyJobId(null);
    }
  }

  async function submitSpecialCompletion(e) {
    e.preventDefault();
    if (!specialCompleteTarget || busyJobId) return;
    const jId = String(specialCompleteTarget.jobId || specialCompleteTarget.id);
    if (queueByJob.has(jId)) {
      toast.warning('This job completion is already queued for sync.');
      return;
    }
    if (!specialPhotoBase64) {
      toast.warning('Add at least one after-service photo.');
      return;
    }
    setBusyJobId(jId);
    try {
      const completedAtDevice = new Date().toISOString();
      const payload = {
        jobId: jId,
        staffId: staff.staffId,
        outcome: 'completed',
        photoBase64: specialPhotoBase64,
        mimeType: specialMimeType,
        photos: [{ base64: specialPhotoBase64, mimeType: specialMimeType }],
        notes: specialNotes.trim(),
        completedAtDevice,
      };

      const outcome = await executeOrQueue({
        kind: 'special_complete',
        label: `${specialCompleteTarget.customerName} (${specialCompleteTarget.serviceType || 'Job'})`,
        payload,
        onlineExecutor: (clientMutationId) =>
          postStaffAction('completeSpecialJob', { ...payload, clientMutationId }),
      });

      setSpecialCompleteTarget(null);
      setSpecialPhotoBase64('');
      setSpecialNotes('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success('Job completed and confirmed by server!');
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info('Completion saved locally — waiting for sync.');
      }
    } catch (err) {
      toast.error(err.message || 'Could not complete job.');
    } finally {
      setBusyJobId(null);
    }
  }

  async function submitException(e) {
    e.preventDefault();
    if (!exceptionTarget || busyJobId) return;
    const jId = String(exceptionTarget.jobId || exceptionTarget.id);
    if (queueByJob.has(jId)) {
      toast.warning('An exception for this job is already queued for sync.');
      return;
    }
    setBusyJobId(jId);
    try {
      const payload = {
        jobId: jId,
        staffId: staff.staffId,
        reason: excReason,
        failureReason: excReason,
        remarks: excRemarks.trim(),
        failureRemarks: excRemarks.trim(),
      };

      const outcome = await executeOrQueue({
        kind: 'special_fail',
        label: `Exception: ${exceptionTarget.customerName}`,
        payload,
        onlineExecutor: () => postStaffAction('failServiceJob', payload),
      });

      setExceptionTarget(null);
      setExcRemarks('');
      if (outcome.syncState === 'server_confirmed') {
        toast.info('Exception reported to server.');
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info('Exception saved locally — waiting for sync.');
      }
    } catch (err) {
      toast.error(err.message || 'Could not report exception.');
    } finally {
      setBusyJobId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Segment Filter + Refresh */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-2xl bg-slate-200/80 gap-1">
          <button
            type="button"
            onClick={() => setSegment('dcc')}
            className={`min-h-11 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              segment === 'dcc' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
            }`}
          >
            Daily Route ({dccJobs.length})
          </button>
          {hasOtherRoles && (
            <button
              type="button"
              onClick={() => setSegment('special')}
              className={`min-h-11 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                segment === 'special' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
              }`}
            >
              Service Jobs ({otherJobs.length})
            </button>
          )}
        </div>
        <Button size="sm" variant="secondary" icon="refresh" onClick={() => refetch()} disabled={!isOnline}>
          Refresh
        </Button>
      </div>

      <Input
        placeholder="Search customer, vehicle number, address..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((i) => <div key={i} className="h-28 rounded-2xl bg-slate-200 animate-pulse" />)}
        </div>
      ) : segment === 'dcc' ? (
        filteredDcc.length === 0 ? (
          <Card title="No DCC stops assigned" subtitle="Only vehicles assigned to your route appear here." />
        ) : (
          <div className="space-y-3">
            {filteredDcc.map((job, idx) => {
              const vehKey = String(job.vehicleId || job.id || idx);
              const queued = queueByVehicle.get(vehKey);
              const st = String(job.status || '').toLowerCase();
              const isDone = st === 'completed' || st === 'verified' || job.completedToday;
              const isCarMissing = st === 'car_not_available' || job.carNotAvailable;

              const badgeLabel = queued
                ? queued.syncStatus === 'sync_failed'
                  ? 'Sync failed'
                  : 'Waiting for sync'
                : isCarMissing
                ? 'Car Not Present'
                : isDone
                ? 'Server confirmed'
                : 'Pending';

              const badgeTone = queued
                ? queued.syncStatus === 'sync_failed'
                  ? 'danger'
                  : 'warning'
                : isCarMissing
                ? 'warning'
                : isDone
                ? 'success'
                : 'info';

              return (
                <Card key={vehKey}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-500">Stop #{job.stopOrder ?? idx + 1}</div>
                      <h3 className="text-base font-bold text-slate-900 truncate">{job.customerName}</h3>
                      <div className="text-xs font-semibold text-blue-700 mt-0.5">
                        {job.vehicle || 'Vehicle'} {job.carMake ? `· ${job.carMake}` : ''}
                      </div>
                    </div>
                    <StatusBadge label={badgeLabel} tone={badgeTone} />
                  </div>

                  {job.address && <p className="text-xs text-slate-600 mt-2">{job.address}</p>}
                  {job.instructions && (
                    <p className="text-xs text-slate-500 mt-1 bg-slate-50 p-2 rounded-xl border border-slate-100">
                      {job.instructions}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant={isDone || queued ? 'secondary' : 'primary'}
                      size="md"
                      icon="photo_camera"
                      className="flex-1"
                      disabled={Boolean(queued || isDone)}
                      onClick={() => {
                        setDccTarget(job);
                        setDccPhotoBase64('');
                        setCarNotPresent(false);
                        setDccNotes('');
                      }}
                    >
                      {queued ? 'Queued for Sync' : isDone ? 'Completed' : 'Capture Proof'}
                    </Button>
                    {job.googleMapsUrl && /^https?:\/\//i.test(job.googleMapsUrl) && (
                      <a href={job.googleMapsUrl} target="_blank" rel="noopener noreferrer">
                        <Button variant="secondary" size="md" icon="directions" aria-label="Open map" />
                      </a>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : filteredOther.length === 0 ? (
        <Card title="No service jobs assigned" subtitle="Assigned car wash, solar, and detailing jobs appear here." />
      ) : (
        <div className="space-y-3">
          {filteredOther.map((job) => {
            const jId = String(job.jobId || job.id);
            const queued = queueByJob.get(jId);
            const st = String(job.status || 'assigned').toLowerCase();
            const isFinal = st === 'completed' || st === 'verified' || st === 'cancelled' || st === 'failed';

            return (
              <Card key={jId}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">{job.serviceType || 'Service'}</div>
                    <h3 className="text-base font-bold text-slate-900">{job.customerName}</h3>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {job.panelCount ? `${job.panelCount} Solar Panels` : job.vehicle || '—'}
                    </div>
                  </div>
                  <StatusBadge
                    label={queued ? 'Waiting for sync' : st}
                    tone={queued ? 'warning' : st === 'completed' || st === 'verified' ? 'success' : st === 'in_progress' ? 'info' : 'neutral'}
                  />
                </div>

                {job.address && <p className="text-xs text-slate-600 mt-2">{job.address}</p>}

                {!isFinal && !queued && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(st === 'assigned' || st === 'pending' || st === 'scheduled') && (
                      <Button
                        variant="secondary"
                        size="md"
                        loading={busyJobId === jId}
                        disabled={!isOnline}
                        onClick={() => transitionSpecialJob(job, 'enrollSpecialJob', 'Job accepted!')}
                      >
                        Accept
                      </Button>
                    )}
                    {(st === 'assigned' || st === 'enrolled' || st === 'pending' || st === 'scheduled') && (
                      <Button
                        variant="action"
                        size="md"
                        icon="play_arrow"
                        loading={busyJobId === jId}
                        disabled={!isOnline}
                        onClick={() => transitionSpecialJob(job, 'startSpecialJob', 'Job started!')}
                      >
                        Start Job
                      </Button>
                    )}
                    {st === 'in_progress' && (
                      <Button
                        variant="success"
                        size="md"
                        icon="check_circle"
                        className="flex-1"
                        onClick={() => {
                          setSpecialCompleteTarget(job);
                          setSpecialPhotoBase64('');
                          setSpecialNotes('');
                        }}
                      >
                        Complete
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      size="md"
                      icon="report_problem"
                      onClick={() => {
                        setExceptionTarget(job);
                        setExcReason('customer_unavailable');
                        setExcRemarks('');
                      }}
                    >
                      Exception
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* DCC Proof Capture / Car Not Present Dialog */}
      <Dialog
        open={Boolean(dccTarget)}
        onClose={() => setDccTarget(null)}
        title={dccTarget?.customerName || 'Capture Proof'}
        subtitle={dccTarget?.vehicle || 'Daily Car Cleaning'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDccTarget(null)}>Cancel</Button>
            <Button type="submit" form="dcc-proof-form" variant="primary" loading={Boolean(busyJobId)}>
              {isOnline ? 'Confirm & Save' : 'Save Offline'}
            </Button>
          </>
        }
      >
        <form id="dcc-proof-form" onSubmit={submitDccCompletion} className="space-y-4">
          <label className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 cursor-pointer text-center">
            {dccPhotoBase64 ? (
              <img
                src={`data:${dccMimeType || 'image/jpeg'};base64,${dccPhotoBase64}`}
                alt="Cleaning proof preview"
                className="w-full max-h-40 object-cover rounded-xl mb-2 border border-slate-200"
              />
            ) : (
              <span className="material-symbols-outlined text-3xl text-slate-500">add_a_photo</span>
            )}
            <span className="text-xs font-semibold text-slate-700 mt-1">
              {dccPhotoBase64 ? 'Photo Attached — Tap to Change' : 'Take / Select Cleaning Photo'}
            </span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) =>
                handleFileRead(e.target.files?.[0], (b64, mime) => {
                  setDccPhotoBase64(b64);
                  setDccMimeType(mime);
                })
              }
              className="sr-only"
            />
          </label>

          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={carNotPresent}
              onChange={(e) => setCarNotPresent(e.target.checked)}
              className="w-4 h-4"
            />
            <span className="text-xs font-semibold text-slate-800">
              Car Not Present / Customer Unavailable
            </span>
          </label>

          {carNotPresent && (
            <Select
              label="Exception Reason"
              value={dccReason}
              onChange={(e) => setDccReason(e.target.value)}
              options={[
                { value: 'car_not_present', label: 'Car Not Present in Parking' },
                { value: 'customer_unavailable', label: 'Customer Unavailable' },
                { value: 'parking_locked', label: 'Parking Locked / No Access' },
                { value: 'reschedule_requested', label: 'Customer Requested Reschedule' },
              ]}
            />
          )}

          <Input
            label="Notes (Optional)"
            value={dccNotes}
            onChange={(e) => setDccNotes(e.target.value)}
            placeholder="Remarks for supervisor..."
          />
        </form>
      </Dialog>

      {/* Special Job Complete Dialog */}
      <Dialog
        open={Boolean(specialCompleteTarget)}
        onClose={() => setSpecialCompleteTarget(null)}
        title="Complete Service Job"
        subtitle={specialCompleteTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" onClick={() => setSpecialCompleteTarget(null)}>Cancel</Button>
            <Button type="submit" form="special-complete-form" variant="success" loading={Boolean(busyJobId)}>
              {isOnline ? 'Confirm Completion' : 'Queue Offline'}
            </Button>
          </>
        }
      >
        <form id="special-complete-form" onSubmit={submitSpecialCompletion} className="space-y-4">
          <label className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 cursor-pointer text-center">
            {specialPhotoBase64 ? (
              <img
                src={`data:${specialMimeType || 'image/jpeg'};base64,${specialPhotoBase64}`}
                alt="After-service photo preview"
                className="w-full max-h-40 object-cover rounded-xl mb-2 border border-slate-200"
              />
            ) : (
              <span className="material-symbols-outlined text-3xl text-slate-500">add_a_photo</span>
            )}
            <span className="text-xs font-semibold text-slate-700 mt-1">
              {specialPhotoBase64 ? 'After Photo Attached' : 'Capture / Select After-Service Photo'}
            </span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) =>
                handleFileRead(e.target.files?.[0], (b64, mime) => {
                  setSpecialPhotoBase64(b64);
                  setSpecialMimeType(mime);
                })
              }
              className="sr-only"
            />
          </label>
          <Input
            label="Completion Notes"
            value={specialNotes}
            onChange={(e) => setSpecialNotes(e.target.value)}
            placeholder="Service remarks..."
          />
        </form>
      </Dialog>

      {/* Exception / Reschedule Request Dialog */}
      <Dialog
        open={Boolean(exceptionTarget)}
        onClose={() => setExceptionTarget(null)}
        title="Report Job Exception"
        subtitle={exceptionTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" onClick={() => setExceptionTarget(null)}>Cancel</Button>
            <Button type="submit" form="exception-form" variant="danger" loading={Boolean(busyJobId)}>
              Submit Exception
            </Button>
          </>
        }
      >
        <form id="exception-form" onSubmit={submitException} className="space-y-4">
          <Select
            label="Reason"
            value={excReason}
            onChange={(e) => setExcReason(e.target.value)}
            options={[
              { value: 'customer_unavailable', label: 'Customer Unavailable' },
              { value: 'reschedule_requested', label: 'Reschedule Requested' },
              { value: 'vehicle_not_found', label: 'Vehicle / Asset Not Available' },
              { value: 'water_power_issue', label: 'Water / Power Unavailable' },
              { value: 'access_denied', label: 'Society / Gate Access Denied' },
            ]}
          />
          <Input
            label="Details / Preferred Reschedule Time"
            value={excRemarks}
            onChange={(e) => setExcRemarks(e.target.value)}
            placeholder="Describe issue or requested reschedule slot..."
          />
        </form>
      </Dialog>
    </div>
  );
}
