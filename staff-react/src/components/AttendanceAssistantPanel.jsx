import React, { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useAttendanceReminders } from '../lib/attendanceReminders';
import { Button, StatusBadge, useToast } from './ui';

export function AttendanceAssistantPanel() {
  const { t } = useI18n();
  const { staff } = useStaffAuth();
  const { assistantStatus, testVoice } = useAttendanceReminders();
  const toast = useToast();
  const [testing, setTesting] = useState(false);

  const shiftFromStatus = assistantStatus?.shift;
  const hasShift = Boolean(
    (shiftFromStatus?.configured && shiftFromStatus.startTime && shiftFromStatus.endTime) ||
    (staff?.shiftStartTime && staff?.shiftEndTime)
  );
  const startTime = shiftFromStatus?.startTime || staff?.shiftStartTime || '';
  const endTime = shiftFromStatus?.endTime || staff?.shiftEndTime || '';

  async function handleTestVoice() {
    setTesting(true);
    try {
      const res = await testVoice();
      if (res?.played) {
        toast.success(t('attVoice.testPlayed'));
      } else if (
        res?.reason === 'no_hindi_female_voice' ||
        res?.reason === 'no_hindi_voice' ||
        res?.reason === 'no_voices_exposed'
      ) {
        toast.info(t('attVoice.voiceUnavailableToast'));
      } else if (res?.reason === 'autoplay_blocked') {
        toast.info(t('attVoice.autoplayBlocked'));
      } else {
        toast.info(t('attVoice.testFailed'));
      }
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="pt-3 border-t border-slate-100 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold text-slate-700">{t('attVoice.title')}</div>
        <StatusBadge label={t('attVoice.enabledBadge')} tone="success" />
      </div>

      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">{t('attVoice.shiftLabel')}</span>
          <span className="font-semibold text-slate-900">
            {hasShift ? `${startTime} – ${endTime}` : t('attVoice.shiftMissing')}
          </span>
        </div>
        <div className="text-[11px] text-slate-600 leading-relaxed">
          {t('attVoice.scheduleInfo')}
        </div>
      </div>

      <div>
        <Button size="sm" variant="secondary" icon="play_arrow" loading={testing} onClick={handleTestVoice}>
          {t('attVoice.testVoiceBtn')}
        </Button>
      </div>
    </div>
  );
}
