import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { restStaffRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';
import { useStaffNotifications } from '../lib/staffNotifications';
import { useIsCameraOverlayOpen } from '../lib/modalGuard';
import { cleanStaffLocationText, formatStaffSchedule } from '../lib/staffPresentation';
import { vibrateSuccess } from '../lib/haptics';
import { Button, useToast } from './ui';

/**
 * Actionable New Booking Popup
 * - Appears automatically whenever a genuinely new unaccepted job arrives.
 * - Never auto-dismisses on a timer or route change.
 * - Never interrupts an active live camera session (defers cleanly until camera closes).
 * - Supports multiple queued bookings, deduplication, and 30-second sound silence.
 */
export function NewBookingAlertModal() {
  const { lang } = useI18n();
  const {
    activeBookingPopup,
    pendingBookingQueue,
    acknowledgeBookingAlert,
    silenceBookingAlert,
    isSilenced,
  } = useStaffNotifications();
  const cameraOpen = useIsCameraOverlayOpen();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');

  // Never interrupt active camera capture or destroy user's photo session.
  if (!activeBookingPopup || cameraOpen) return null;

  const isHi = lang === 'hi';
  const isEn = lang === 'en';
  const pick = (hinglish, hi, en) => (isHi ? hi : isEn ? en : hinglish);

  const d = activeBookingPopup;
  const serviceName = d.serviceType || d.serviceCategory || pick('Nayi Service', 'नई सर्विस', 'New Service');
  const scheduleLabel = formatStaffSchedule(d.scheduledDate, d.scheduledTime, lang);
  const locationText = cleanStaffLocationText(d.address || d.locality || '', lang);
  const queueCount = pendingBookingQueue.length;
  const jobId = d.jobId || d.id || '';
  const assignmentId = d.assignmentId || '';

  async function handleAccept() {
    if (accepting) return;
    setError('');
    setAccepting(true);
    try {
      if (assignmentId) {
        await restStaffRequest(`/api/v1/workforce/me/assignments/${encodeURIComponent(assignmentId)}/accept`, {
          method: 'POST',
          body: {},
        });
      } else if (jobId) {
        await restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jobId)}/enroll`, {
          method: 'POST',
          body: { jobId },
        });
      }
      vibrateSuccess();
      acknowledgeBookingAlert(d.eventId || jobId);
      await queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      await queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
      await queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
      toast.success(pick('Kaam accept ho gaya hai!', 'काम स्वीकार हो गया है!', 'Job accepted!'));
    } catch (/** @type {any} */ err) {
      setError(
        err?.message ||
          pick('Kaam accept nahi hua. Internet check karke dobara try karein.', 'काम स्वीकार नहीं हुआ। इंटरनेट जांच कर फिर कोशिश करें।', 'Could not accept job. Please retry.')
      );
    } finally {
      setAccepting(false);
    }
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="cwp-new-booking-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-3 sm:p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#16202C] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
        {/* Urgent Header */}
        <div className="bg-[#0E141B] text-white px-4 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex size-8 rounded-full bg-[#05EAF5]/20 text-[#05EAF5] items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">notifications_active</span>
            </span>
            <div className="min-w-0">
              <h2 id="cwp-new-booking-title" className="text-base font-bold leading-tight">
                {pick('Naya kaam aaya hai!', 'नया काम आया है!', 'New Job Assigned!')}
              </h2>
              {queueCount > 1 && (
                <div className="text-[11px] font-semibold text-[#05EAF5]">
                  {pick(`${queueCount} naye kaam baaki hain`, `${queueCount} नए काम बाकी हैं`, `${queueCount} new jobs waiting`)}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 space-y-2.5 text-sm text-slate-900 dark:text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full bg-sky-100 text-sky-900 px-2.5 py-0.5 text-xs font-bold">
              {serviceName}
            </span>
            {scheduleLabel && (
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                {scheduleLabel}
              </span>
            )}
          </div>

          <div className="text-lg font-bold leading-snug">{d.customerName || pick('Customer', 'कस्टमर', 'Customer')}</div>

          {(d.panelCount || d.vehicle) && (
            <div className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
              {d.panelCount ? `${d.panelCount} Solar Panels` : d.vehicle}
            </div>
          )}

          {locationText && (
            <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 flex items-start gap-1.5">
              <span className="material-symbols-outlined text-[15px] text-slate-500 shrink-0 mt-0.5" aria-hidden="true">location_on</span>
              <span className="break-words">{locationText}</span>
            </div>
          )}

          {d.instructions && (
            <div className="text-xs text-amber-950 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              {d.instructions}
            </div>
          )}

          {error && (
            <div role="alert" className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {error}
            </div>
          )}

          <div className="pt-1 space-y-2">
            <Button
              type="button"
              variant="action"
              size="lg"
              loading={accepting}
              icon="check_circle"
              className="w-full"
              onClick={handleAccept}
            >
              {pick('Kaam accept karne ke liye dabayein', 'काम स्वीकार करने के लिए दबाएँ', 'Accept Job')}
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                icon={isSilenced ? 'volume_off' : 'notifications_paused'}
                disabled={accepting}
                className="flex-1 !min-h-11 !text-xs"
                onClick={() => silenceBookingAlert(30)}
              >
                {isSilenced
                  ? pick('Sound 30s band hai', 'आवाज़ 30s बंद है', 'Sound muted (30s)')
                  : pick('30 second ke liye sound band karein', '30 सेकंड के लिए आवाज़ बंद करें', 'Mute sound 30s')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
