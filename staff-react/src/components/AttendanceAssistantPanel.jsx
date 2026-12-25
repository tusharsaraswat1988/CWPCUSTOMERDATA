import React, { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { usePwa } from '../lib/pwa';
import { useAttendanceReminders } from '../lib/attendanceReminders';
import { formatStaffTimeDisplay } from '../lib/dateTime';
import { Button, Card, StatusBadge, useToast } from './ui';

export function AttendanceAssistantPanel({ attendanceLabel = '' }) {
  const { lang, t } = useI18n();
  const { notificationPermission, pushSubscribed, requestNotificationPermission } = usePwa();
  const {
    voiceCaps,
    assistantStatus,
    activeReminder,
    lastVoiceResult,
    muted,
    toggleMute,
    testVoice,
    dismissActiveReminder,
  } = useAttendanceReminders();
  const toast = useToast();
  const [testing, setTesting] = useState(false);

  const lastReminder = assistantStatus?.lastReminder || null;
  const pushSchemaPending = Boolean(assistantStatus?.pushInfrastructure?.schemaPending);
  const shift = assistantStatus?.shift || null;

  async function handleTestVoice() {
    setTesting(true);
    try {
      const res = await testVoice();
      if (res?.played) {
        toast.success(t('attVoice.testPlayed'));
      } else if (res?.reason === 'no_hindi_female_voice' || res?.reason === 'no_hindi_voice' || res?.reason === 'no_voices_exposed') {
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

  return <div className="border-t border-slate-200 pt-3 space-y-2">
    <div className="flex items-center gap-2">
      <span className="material-symbols-outlined text-emerald-700" aria-hidden="true">notifications_active</span>
      <div className="flex-1"><div className="text-sm font-semibold">{t('prof.reminders')}</div><p className="text-xs text-slate-600">{t('prof.managedByCwp')}</p></div>
      <StatusBadge label={notificationPermission==='granted' && pushSubscribed ? t('prof.remindersOn') : t('prof.remindersAttention')} tone={notificationPermission==='granted' && pushSubscribed ? 'success':'warning'}/>
    </div>
    <details className="text-sm"><summary className="cursor-pointer min-h-12 flex items-center font-medium text-slate-700">{t('prof.notificationHelp')}</summary>
      <div className="space-y-2 pb-2">
        <p className="text-xs text-slate-600">{t('attVoice.backgroundLimitNote')}</p>
        <p className="text-xs text-slate-600">{voiceCaps?.hindiFemaleVoiceAvailable?t('attVoice.hindiVoiceAvailable'):t('attVoice.hindiVoiceMissing')}</p>
        {pushSchemaPending && <p className="text-xs text-amber-900">{t('attVoice.pushSchemaPendingNote')}</p>}
        <Button size="sm" variant="secondary" icon="volume_up" loading={testing} onClick={handleTestVoice}>{t('attVoice.testVoiceBtn')}</Button>
      </div>
    </details>
  </div>;
}
