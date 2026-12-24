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

  return (
    <Card
      title={t('attVoice.title')}
      subtitle={
        shift?.configured
          ? t('attVoice.shiftInfo', { start: shift.startTime, end: shift.endTime })
          : t('attVoice.shiftMissing')
      }
      actions={
        <StatusBadge
          label={muted ? t('attVoice.mutedBadge') : voiceCaps?.hindiFemaleVoiceAvailable ? t('attVoice.readyBadge') : t('attVoice.noVoiceBadge')}
          tone={muted ? 'warning' : voiceCaps?.hindiFemaleVoiceAvailable ? 'success' : 'neutral'}
        />
      }
    >
      <div className="space-y-3 text-xs">
        {activeReminder && (
          <div role="status" className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold">
                {activeReminder.reminderType === 'morning_checkin'
                  ? t('attVoice.morningReminderLabel')
                  : t('attVoice.checkoutReminderLabel')}
              </div>
              <div className="mt-0.5 text-[11px]">{activeReminder.message}</div>
            </div>
            <Button size="sm" variant="ghost" onClick={dismissActiveReminder}>
              {t('attVoice.dismiss')}
            </Button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] text-slate-500">{t('attVoice.assistantStatus')}</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {muted ? t('attVoice.muted') : t('attVoice.active')}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] text-slate-500">{t('attVoice.currentAttendance')}</div>
            <div className="font-semibold text-slate-900 mt-0.5">{attendanceLabel || '—'}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] text-slate-500">{t('attVoice.notifPermission')}</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {notificationPermission === 'granted'
                ? pushSubscribed
                  ? t('attVoice.notifGrantedActive')
                  : t('attVoice.notifGrantedPending')
                : notificationPermission === 'denied'
                ? t('attVoice.notifDenied')
                : notificationPermission === 'unsupported'
                ? t('attVoice.notifUnsupported')
                : t('attVoice.notifDefault')}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] text-slate-500">{t('attVoice.hindiVoice')}</div>
            <div className="font-semibold text-slate-900 mt-0.5 truncate" title={voiceCaps?.voiceName || ''}>
              {voiceCaps?.hindiFemaleVoiceAvailable
                ? voiceCaps.voiceName || t('attVoice.hindiVoiceAvailable')
                : t('attVoice.hindiVoiceMissing')}
            </div>
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">{t('attVoice.lastReminder')}</div>
          <div className="font-medium text-slate-900 mt-0.5">
            {lastReminder
              ? `${lastReminder.reminderType === 'morning_checkin' ? t('attVoice.morningReminderLabel') : t('attVoice.checkoutReminderLabel')} · ${formatStaffTimeDisplay(lastReminder.dispatchedAt || lastReminder.updatedAt, lang)} · ${lastReminder.status}`
              : t('attVoice.noReminderYet')}
          </div>
        </div>

        {pushSchemaPending && (
          <div role="note" className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
            {t('attVoice.pushSchemaPendingNote')}
          </div>
        )}

        {lastVoiceResult && !lastVoiceResult.played && lastVoiceResult.reason !== 'muted' && (
          <div role="note" className="p-2 rounded-xl bg-slate-100 border border-slate-200 text-[11px] text-slate-700">
            {t('attVoice.voiceFallbackNote', { reason: lastVoiceResult.reason })}
          </div>
        )}

        <p className="text-[11px] text-slate-500 leading-relaxed">{t('attVoice.backgroundLimitNote')}</p>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon="volume_up" loading={testing} onClick={handleTestVoice}>
            {t('attVoice.testVoiceBtn')}
          </Button>
          {notificationPermission !== 'granted' && notificationPermission !== 'unsupported' && (
            <Button size="sm" variant="primary" icon="notifications_active" onClick={() => requestNotificationPermission()}>
              {t('attVoice.setupNotifBtn')}
            </Button>
          )}
          <Button size="sm" variant={muted ? 'primary' : 'ghost'} icon={muted ? 'volume_off' : 'volume_mute'} onClick={toggleMute}>
            {muted ? t('attVoice.unmuteBtn') : t('attVoice.muteBtn')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
