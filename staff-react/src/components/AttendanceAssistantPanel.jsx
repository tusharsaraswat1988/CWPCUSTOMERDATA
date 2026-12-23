import React, { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { usePwa } from '../lib/pwa';
import { useAttendanceReminders } from '../lib/attendanceReminders';
import { Button, Card, StatusBadge, useToast } from './ui';

export function AttendanceAssistantPanel() {
  const { t } = useI18n();
  const { notificationPermission, requestNotificationPermission } = usePwa();
  const {
    assistantStatus,
    activeReminder,
    muted,
    toggleMute,
    testVoice,
    dismissActiveReminder,
  } = useAttendanceReminders();
  const toast = useToast();
  const [testing, setTesting] = useState(false);

  const shift = assistantStatus?.shift || null;
  const needsNotifSetup = notificationPermission !== 'granted' && notificationPermission !== 'unsupported';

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
    <Card
      title={t('attVoice.title')}
      subtitle={
        shift?.configured
          ? t('attVoice.shiftInfo', { start: shift.startTime, end: shift.endTime })
          : t('attVoice.shiftMissing')
      }
      actions={
        <StatusBadge
          label={muted ? t('attVoice.mutedBadge') : t('attVoice.readyBadge')}
          tone={muted ? 'warning' : 'success'}
        />
      }
    >
      <div className="space-y-3 text-xs">
        {activeReminder && (
          <div role="status" className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold">
                {activeReminder.reminderType === 'morning_checkin'
                  ? t('attVoice.morningReminderLabel')
                  : t('attVoice.checkoutReminderLabel')}
              </div>
              <div className="mt-0.5 text-[12px] leading-snug">{activeReminder.message}</div>
            </div>
            <Button size="sm" variant="ghost" onClick={dismissActiveReminder}>
              {t('attVoice.dismiss')}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={muted ? 'primary' : 'secondary'}
            icon={muted ? 'volume_off' : 'volume_up'}
            onClick={toggleMute}
          >
            {muted ? t('attVoice.unmuteBtn') : t('attVoice.muteBtn')}
          </Button>
          <Button size="sm" variant="secondary" icon="play_arrow" loading={testing} onClick={handleTestVoice}>
            {t('attVoice.testVoiceBtn')}
          </Button>
          {needsNotifSetup && (
            <Button size="sm" variant="primary" icon="notifications_active" onClick={() => requestNotificationPermission()}>
              {t('attVoice.setupNotifBtn')}
            </Button>
          )}
        </div>

        {notificationPermission === 'denied' && (
          <p className="text-[11px] text-amber-800">{t('attVoice.notifDeniedHint')}</p>
        )}
      </div>
    </Card>
  );
}
