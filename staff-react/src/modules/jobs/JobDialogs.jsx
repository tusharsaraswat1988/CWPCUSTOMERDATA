import React from 'react';
import { Button, Dialog, Input, PhotoCaptureField, Select } from '../../components/ui';
import { isCarWashJob } from './jobHelpers';

export function PhotoPreviewDialog({ previewPhoto, onClose, t }) {
  return (
    <Dialog
      open={Boolean(previewPhoto)}
      onClose={onClose}
      title={previewPhoto?.title || t('jobs.photoPreview')}
      footer={<Button variant="secondary" onClick={onClose}>{t('jobs.close')}</Button>}
    >
      {previewPhoto?.url && (
        <img
          src={previewPhoto.url}
          alt={previewPhoto.title}
          className="w-full max-h-[60vh] object-contain rounded-2xl border border-slate-200 bg-slate-50"
        />
      )}
    </Dialog>
  );
}

export function DccProofDialog({
  dccTarget,
  busyJobId,
  dccFormError,
  setDccFormError,
  dccPhoto,
  setDccPhoto,
  dccPhotoProcessing,
  setDccPhotoProcessing,
  carNotPresent,
  setCarNotPresent,
  dccReason,
  setDccReason,
  dccNotes,
  setDccNotes,
  isOnline,
  onClose,
  onSubmit,
  t,
}) {
  return (
    <Dialog
      open={Boolean(dccTarget)}
      onClose={onClose}
      busy={Boolean(busyJobId || dccPhotoProcessing)}
      error={dccFormError}
      title={dccTarget?.customerName || t('jobs.captureProofTitle')}
      subtitle={dccTarget?.vehicle || t('today.dcc')}
      footer={
        <>
          <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={onClose}>{t('jobs.cancel')}</Button>
          <Button
            type="submit"
            form="dcc-proof-form"
            variant="primary"
            loading={Boolean(busyJobId)}
            disabled={dccPhotoProcessing}
          >
            {isOnline ? t('jobs.confirmSave') : t('jobs.saveOnPhone')}
          </Button>
        </>
      }
    >
      <form id="dcc-proof-form" onSubmit={onSubmit} className="space-y-4">
        <p className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-950">{t('jobs.dccProofGuide')}</p>
        <PhotoCaptureField
          label={carNotPresent ? t('jobs.emptyParkingPhoto') : t('jobs.cleaningProofPhoto')}
          required
          captureMode="environment"
          photo={dccPhoto}
          evidenceContext={dccTarget?.vehicleId ? {
            targetType: 'dcc_job',
            targetId: String(dccTarget.vehicleId),
            evidenceType: carNotPresent ? 'dcc_car_not_present' : 'dcc_after',
            title: dccTarget?.customerName || 'DCC Proof',
            subtitle: dccTarget?.vehicle || t('today.dcc'),
          } : null}
          onChange={(next) => {
            setDccPhoto(next);
            if (next) setDccFormError('');
          }}
          onProcessingChange={setDccPhotoProcessing}
          emptyHint={carNotPresent ? t('jobs.captureEmptyParkingHint') : t('jobs.captureCleaningHint')}
        />

        <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer min-h-11">
          <input
            type="checkbox"
            checked={carNotPresent}
            onChange={(e) => setCarNotPresent(e.target.checked)}
            className="w-4 h-4"
          />
          <span className="text-xs font-semibold text-slate-800">
            {t('jobs.carNotPresentCheck')}
          </span>
        </label>

        {carNotPresent && (
          <Select
            label={t('jobs.exceptionReason')}
            value={dccReason}
            onChange={(e) => setDccReason(e.target.value)}
            options={[
              { value: 'car_not_present', label: t('jobs.reasonCarMissing') },
              { value: 'customer_unavailable', label: t('jobs.reasonCustUnavail') },
              { value: 'parking_locked', label: t('jobs.reasonParkingLocked') },
              { value: 'reschedule_requested', label: t('jobs.reasonReschedule') },
            ]}
          />
        )}

        <Input
          label={t('jobs.notesOptional')}
          value={dccNotes}
          onChange={(e) => setDccNotes(e.target.value)}
          placeholder={t('jobs.remarksPlaceholder')}
        />
      </form>
    </Dialog>
  );
}

export function SpecialStartDialog({
  specialStartTarget,
  busyJobId,
  specialStartError,
  setSpecialStartError,
  specialBeforePhoto,
  setSpecialBeforePhoto,
  specialBeforePhoto2,
  setSpecialBeforePhoto2,
  showSecondBeforePhoto,
  setShowSecondBeforePhoto,
  specialBeforeProcessing,
  setSpecialBeforeProcessing,
  specialBefore2Processing,
  setSpecialBefore2Processing,
  onClose,
  onSubmit,
  t,
}) {
  return (
    <Dialog
      open={Boolean(specialStartTarget)}
      onClose={onClose}
      busy={Boolean(busyJobId || specialBeforeProcessing || specialBefore2Processing)}
      error={specialStartError}
      title={t('jobs.startServiceTitle')}
      subtitle={specialStartTarget?.customerName}
      footer={
        <>
          <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={onClose}>{t('jobs.cancel')}</Button>
          <Button
            type="submit"
            form="special-start-form"
            variant="action"
            icon="play_arrow"
            loading={Boolean(busyJobId)}
            disabled={specialBeforeProcessing || specialBefore2Processing}
          >
            {t('jobs.startJobNow')}
          </Button>
        </>
      }
    >
      <form id="special-start-form" onSubmit={onSubmit} className="space-y-4">
        <p className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-950">{t('jobs.startGuide')}</p>
        <PhotoCaptureField
          label={isCarWashJob(specialStartTarget) ? t('jobs.beforePhotoRequiredLabel') : t('jobs.beforePhotoLabel')}
          required={isCarWashJob(specialStartTarget)}
          captureMode="environment"
          photo={specialBeforePhoto}
          evidenceContext={specialStartTarget ? {
            targetType: 'service_job',
            targetId: String(specialStartTarget.jobId || specialStartTarget.id),
            evidenceType: 'job_before',
            title: t('jobs.startServiceTitle'),
            subtitle: specialStartTarget.customerName || '',
          } : null}
          onChange={(next) => {
            setSpecialBeforePhoto(next);
            if (next) setSpecialStartError('');
          }}
          onProcessingChange={setSpecialBeforeProcessing}
          emptyHint={isCarWashJob(specialStartTarget) ? t('jobs.beforePhotoRequiredHint') : t('jobs.beforePhotoHint')}
        />

        {isCarWashJob(specialStartTarget) && (
          !showSecondBeforePhoto ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              icon="add_photo_alternate"
              className="w-full"
              onClick={() => setShowSecondBeforePhoto(true)}
            >
              {t('jobs.addSecondBeforePhoto')}
            </Button>
          ) : (
            <PhotoCaptureField
              label={t('jobs.secondBeforePhotoLabel')}
              captureMode="environment"
              photo={specialBeforePhoto2}
              onChange={(next) => {
                setSpecialBeforePhoto2(next);
                if (next) setSpecialStartError('');
              }}
              onProcessingChange={setSpecialBefore2Processing}
              emptyHint={t('jobs.secondBeforePhotoHint')}
            />
          )
        )}
      </form>
    </Dialog>
  );
}

export function SpecialCompleteDialog({
  specialCompleteTarget,
  busyJobId,
  specialFormError,
  setSpecialFormError,
  specialPhoto,
  setSpecialPhoto,
  specialPhoto2,
  setSpecialPhoto2,
  showSecondSpecialPhoto,
  setShowSecondSpecialPhoto,
  specialPhotoProcessing,
  setSpecialPhotoProcessing,
  specialPhoto2Processing,
  setSpecialPhoto2Processing,
  specialNotes,
  setSpecialNotes,
  selectedAddonIds,
  setSelectedAddonIds,
  isOnline,
  lang,
  onClose,
  onSubmit,
  t,
}) {
  return (
    <Dialog
      open={Boolean(specialCompleteTarget)}
      onClose={onClose}
      busy={Boolean(busyJobId || specialPhotoProcessing || specialPhoto2Processing)}
      error={specialFormError}
      title={t('jobs.completeServiceTitle')}
      subtitle={specialCompleteTarget?.customerName}
      footer={
        <>
          <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={onClose}>{t('jobs.cancel')}</Button>
          <Button
            type="submit"
            form="special-complete-form"
            variant="success"
            loading={Boolean(busyJobId)}
            disabled={specialPhotoProcessing || specialPhoto2Processing}
          >
            {isOnline ? t('jobs.completeJob') : t('prof.savedOnPhone')}
          </Button>
        </>
      }
    >
      <form id="special-complete-form" onSubmit={onSubmit} className="space-y-4">
        <PhotoCaptureField
          label={t('jobs.afterPhotoLabel')}
          required
          captureMode="environment"
          photo={specialPhoto}
          evidenceContext={specialCompleteTarget ? {
            targetType: 'service_job',
            targetId: String(specialCompleteTarget.jobId || specialCompleteTarget.id),
            evidenceType: 'job_after',
            title: t('jobs.completeServiceTitle'),
            subtitle: specialCompleteTarget.customerName || '',
          } : null}
          onChange={(next) => {
            setSpecialPhoto(next);
            if (next) setSpecialFormError('');
          }}
          onProcessingChange={setSpecialPhotoProcessing}
          emptyHint={t('jobs.afterPhotoHint')}
        />

        {showSecondSpecialPhoto ? (
          <PhotoCaptureField
            label={t('jobs.secondPhotoLabel')}
            captureMode="environment"
            photo={specialPhoto2}
            onChange={(next) => {
              setSpecialPhoto2(next);
              if (next) setSpecialFormError('');
            }}
            onProcessingChange={setSpecialPhoto2Processing}
            emptyHint={t('jobs.secondPhotoHint')}
          />
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon="add_photo_alternate"
            className="w-full"
            onClick={() => setShowSecondSpecialPhoto(true)}
          >
            {t('jobs.addSecondPhoto')}
          </Button>
        )}

        <Input
          label={t('jobs.completionNotes')}
          value={specialNotes}
          onChange={(e) => setSpecialNotes(e.target.value)}
          placeholder={t('jobs.serviceRemarksPlaceholder')}
        />

        {Array.isArray(specialCompleteTarget?.addons) && specialCompleteTarget.addons.length > 0 && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-bold text-slate-800">
              {lang === 'hi' ? 'अतिरिक्त सेवाएँ (Add-ons)' : 'Add-on Services Performed'}
            </div>
            <div className="space-y-1.5">
              {specialCompleteTarget.addons.map((addon) => {
                const aId = String(addon.addonId || addon.addon_id || '');
                const checked = selectedAddonIds.includes(aId);
                return (
                  <label
                    key={addon.id || aId}
                    className="flex items-center gap-3 min-h-[44px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="w-5 h-5 accent-[#008C99]"
                      checked={checked}
                      disabled={Boolean(addon.isRequired)}
                      onChange={(e) => {
                        if (!aId) return;
                        setSelectedAddonIds((prev) =>
                          e.target.checked
                            ? [...new Set([...prev, aId])]
                            : prev.filter((id) => id !== aId)
                        );
                      }}
                    />
                    <span className="text-sm font-medium text-slate-800 flex-1">{addon.name}</span>
                    {addon.isRequired ? (
                      <span className="text-[11px] text-slate-500">{lang === 'hi' ? 'अनिवार्य' : 'Included'}</span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}

export function JobExceptionDialog({
  exceptionTarget,
  busyJobId,
  exceptionError,
  excReason,
  setExcReason,
  excRemarks,
  setExcRemarks,
  onClose,
  onSubmit,
  t,
}) {
  return (
    <Dialog
      open={Boolean(exceptionTarget)}
      onClose={onClose}
      busy={Boolean(busyJobId)}
      error={exceptionError}
      title={t('jobs.reportExceptionTitle')}
      subtitle={exceptionTarget?.customerName}
      footer={
        <>
          <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={onClose}>{t('jobs.cancel')}</Button>
          <Button type="submit" form="exception-form" variant="danger" loading={Boolean(busyJobId)}>
            {t('jobs.submitException')}
          </Button>
        </>
      }
    >
      <form id="exception-form" onSubmit={onSubmit} className="space-y-4">
        <Select
          label={t('jobs.reasonLabel')}
          value={excReason}
          onChange={(e) => setExcReason(e.target.value)}
          options={[
            { value: 'customer_unavailable', label: t('jobs.reasonCustUnavail') },
            { value: 'reschedule_requested', label: t('jobs.reasonReschedule') },
            { value: 'vehicle_not_found', label: t('jobs.reasonVehicleMissing') },
            { value: 'water_power_issue', label: t('jobs.reasonWaterPower') },
            { value: 'access_denied', label: t('jobs.reasonAccessDenied') },
          ]}
        />
        <Input
          label={t('jobs.notesOptional')}
          value={excRemarks}
          onChange={(e) => setExcRemarks(e.target.value)}
          placeholder={t('jobs.detailsPlaceholder')}
        />
      </form>
    </Dialog>
  );
}
