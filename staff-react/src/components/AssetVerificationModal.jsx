import React, { useEffect, useState } from 'react';
import { Button, Dialog, Input, PhotoCaptureField, Select, useToast } from './ui';
import { restStaffRequest } from '../lib/apiClient';
import { createMutationId } from '../lib/offlineStore';
import { useI18n } from '../lib/i18n';

/** @typedef {import('./ui').PreparedPhoto} PreparedPhoto */

const SOLAR_REASONS = [
  { code: 'extra_panels', hi: 'पैनल ज़्यादा हैं', hinglish: 'Panel zyada hain', en: 'More panels installed', icon: 'add_circle' },
  { code: 'fewer_panels', hi: 'पैनल कम हैं', hinglish: 'Panel kam hain', en: 'Fewer panels installed', icon: 'remove_circle' },
  { code: 'inaccessible_panels', hi: 'कुछ पैनल तक पहुँच नहीं है', hinglish: 'Kuch panel tak pahunch nahi hai', en: 'Some panels inaccessible', icon: 'block' },
  { code: 'previous_count_wrong', hi: 'पहले की गिनती गलत थी', hinglish: 'Pehle ki ginti galat thi', en: 'Previous count was wrong', icon: 'edit' },
];

const VEHICLE_EXC_REASONS = [
  { code: 'plate_missing', hi: 'नंबर प्लेट नहीं लगी है', hinglish: 'Number plate nahi lagi hai', en: 'Plate missing / not installed', icon: 'no_photography' },
  { code: 'plate_unreadable', hi: 'नंबर प्लेट साफ़ नहीं दिख रही', hinglish: 'Number plate saaf nahi dikh rahi', en: 'Plate faded / unreadable', icon: 'blur_on' },
  { code: 'plate_obscured', hi: 'नंबर प्लेट ढकी हुई है', hinglish: 'Number plate dhaki hui hai', en: 'Plate blocked / obscured', icon: 'visibility_off' },
  { code: 'plate_damaged', hi: 'नंबर प्लेट टूटी हुई है', hinglish: 'Number plate tooti hui hai', en: 'Plate damaged', icon: 'broken_image' },
];

const VEHICLE_CORR_REASONS = [
  { code: 'different_number', hi: 'गाड़ी का नंबर अलग है', hinglish: 'Gaadi ka number alag hai', en: 'Vehicle number is different', icon: 'sync_alt' },
  { code: 'previous_typo', hi: 'पहले गलत नंबर लिखा था', hinglish: 'Pehle galat number likha tha', en: 'Previous number had a typo', icon: 'edit' },
];

function pickReasonLabel(opt, lang) {
  return lang === 'hi' ? opt.hi : lang === 'en' ? opt.en : opt.hinglish;
}

export default function AssetVerificationModal({
  open,
  mode, // 'vehicle_capture' | 'vehicle_correction' | 'solar_verify'
  target, // DCC job, special job, or solar AMC visit
  onClose,
  onVerified,
}) {
  const { lang, t } = useI18n();
  const toast = useToast();

  const isSolar = mode === 'solar_verify';
  const isCorrection = mode === 'vehicle_correction';

  const currentReg = String(target?.registrationNo || target?.registration_no || '').trim();
  const currentPanels = Number(target?.panelCount ?? target?.panel_count_snapshot ?? target?.current_panel_count ?? 1) || 1;
  const vehicleId = target?.vehicleId || target?.vehicle_id || null;
  const solarId = target?.solarId || target?.solar_id || target?.solar_installation_id || null;
  const dccDailyJobId = target?.dccJobId || null;
  const serviceJobId = !dccDailyJobId && !target?.contract_visit_number ? (target?.jobId || target?.id || null) : null;
  const workOccurrenceId = target?.contract_visit_number ? (target?.id || null) : null;

  const [regInput, setRegInput] = useState('');
  const [useException, setUseException] = useState(false);
  const [exceptionCode, setExceptionCode] = useState('plate_missing');
  const [selectedReasonCode, setSelectedReasonCode] = useState('');
  const [panelCount, setPanelCount] = useState(String(currentPanels));
  const [extraNote, setExtraNote] = useState('');
  const [customerAck, setCustomerAck] = useState('accepted');
  const [customerAckNotes, setCustomerAckNotes] = useState('');
  /** @type {[PreparedPhoto | null, Function]} */
  const [photo, setPhoto] = useState(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setRegInput('');
    setUseException(false);
    setExceptionCode('plate_missing');
    setSelectedReasonCode('');
    setPanelCount(String(currentPanels));
    setExtraNote('');
    setCustomerAck('accepted');
    setCustomerAckNotes('');
    setPhoto(null);
    setPhotoProcessing(false);
    setSubmitting(false);
    setError('');
  }, [open, mode, currentPanels, isCorrection]);

  const numericPanels = Number(panelCount);
  const panelChanged = isSolar && Number.isInteger(numericPanels) && numericPanels > 0 && numericPanels !== currentPanels;
  const panelIncreased = panelChanged && numericPanels > currentPanels;

  function buildAuditReason() {
    if (isSolar) {
      const opt = SOLAR_REASONS.find((r) => r.code === selectedReasonCode);
      const base = opt ? `${opt.en} (${opt.code})` : '';
      return [base, extraNote.trim()].filter(Boolean).join(' — ');
    }
    if (useException) {
      const opt = VEHICLE_EXC_REASONS.find((r) => r.code === exceptionCode);
      const base = opt ? `${opt.en} (${opt.code})` : exceptionCode;
      return [base, extraNote.trim()].filter(Boolean).join(' — ');
    }
    if (isCorrection) {
      const opt = VEHICLE_CORR_REASONS.find((r) => r.code === selectedReasonCode);
      const base = opt ? `${opt.en} (${opt.code})` : '';
      return [base, extraNote.trim()].filter(Boolean).join(' — ');
    }
    return extraNote.trim();
  }

  async function handleSubmit(e) {
    e?.preventDefault?.();
    if (submitting || photoProcessing) return;
    setError('');

    const mutId = createMutationId();
    const derivedReason = buildAuditReason();

    try {
      if (isSolar) {
        if (!Number.isInteger(numericPanels) || numericPanels <= 0) {
          setError(t('av.errInvalidPanels'));
          return;
        }
        if (panelChanged && !selectedReasonCode) {
          setError(t('av.errReasonRequired'));
          return;
        }
        if (panelChanged && !photo?.base64) {
          setError(t('av.errPhotoRequired'));
          return;
        }
        setSubmitting(true);
        const res = await restStaffRequest('/api/v1/workforce/me/asset-verifications/solar', {
          method: 'POST',
          body: {
            solarId,
            serviceJobId,
            workOccurrenceId,
            observedPanelCount: numericPanels,
            reason: derivedReason || undefined,
            photoBase64: photo?.base64 || undefined,
            mimeType: photo?.mimeType || 'image/jpeg',
            customerAckStatus: panelIncreased ? customerAck : undefined,
            customerAckNotes: customerAckNotes.trim() || undefined,
            idempotencyKey: mutId,
          },
        });
        if (res?.autoVerified) {
          toast.success(t('av.solarConfirmedToast'));
        } else if (res?.requiresNegotiatedQuote || customerAck === 'refused' || customerAck === 'disputed') {
          toast.info(t('av.solarSentAdminHoldToast'));
        } else {
          toast.success(t('av.solarChangeSubmittedToast'));
        }
        onVerified?.(res);
        onClose?.();
        return;
      }

      // Vehicle capture, exception, or correction proposal
      if (useException) {
        if (!exceptionCode) {
          setError(t('av.errReasonRequired'));
          return;
        }
        if (!photo?.base64) {
          setError(t('av.errPhotoRequired'));
          return;
        }
      } else {
        const cleaned = regInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (cleaned.length < 4) {
          setError(t('av.errInvalidReg'));
          return;
        }
        if (!photo?.base64) {
          setError(t('av.errPhotoRequired'));
          return;
        }
        if (isCorrection && !selectedReasonCode) {
          setError(t('av.errReasonRequired'));
          return;
        }
      }

      setSubmitting(true);
      const res = await restStaffRequest('/api/v1/workforce/me/asset-verifications/vehicle', {
        method: 'POST',
        body: {
          vehicleId,
          dccDailyJobId,
          serviceJobId,
          registrationNo: useException ? undefined : regInput.trim().toUpperCase(),
          exceptionCode: useException ? exceptionCode : undefined,
          reason: derivedReason || undefined,
          photoBase64: photo?.base64 || undefined,
          mimeType: photo?.mimeType || 'image/jpeg',
          idempotencyKey: mutId,
        },
      });
      if (res?.autoVerified) {
        toast.success(t('av.vehicleVerifiedToast'));
      } else if (res?.conflictFlaggedForReview) {
        toast.info(t('av.vehicleConflictToast'));
      } else {
        toast.success(t('av.vehicleSubmittedAdminToast'));
      }
      onVerified?.(res);
      onClose?.();
    } catch (/** @type {any} */ err) {
      setError(err?.message || t('av.errSubmitFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  const title = isSolar
    ? t('av.solarTitle')
    : isCorrection
    ? t('av.vehicleCorrectionTitle')
    : t('av.vehicleTitle');

  const promptLine = isSolar
    ? (lang === 'hi'
      ? 'कृपया सोलर पैनल की वास्तविक संख्या जाँच लें।'
      : lang === 'en'
      ? 'Please verify the actual solar panel count on site.'
      : 'Kripya solar panel ki asli ginti jaanch lein.')
    : (lang === 'hi'
      ? 'इस गाड़ी का सही रजिस्ट्रेशन नंबर दर्ज करें।'
      : lang === 'en'
      ? 'Enter the correct registration number for this vehicle.'
      : 'Is gaadi ka sahi number plate number daalein.');

  const platePhotoInstruction = useException
    ? (lang === 'hi'
      ? 'जहाँ नंबर प्लेट लगी होनी चाहिए, उसकी साफ़ फोटो लें।'
      : lang === 'en'
      ? 'Take a clear photo of the area where the plate should be.'
      : 'Jahan number plate lagi honi chahiye, uski saaf photo lein.')
    : (lang === 'hi'
      ? 'गाड़ी की नंबर प्लेट की साफ़ फोटो लें। पूरा नंबर दिखाई देना चाहिए।'
      : lang === 'en'
      ? 'Take a clear photo of the number plate showing the full number.'
      : 'Gaadi ki number plate ki saaf photo lein. Poora number dikhna chahiye.');

  const solarPhotoInstruction = selectedReasonCode === 'inaccessible_panels'
    ? (lang === 'hi'
      ? 'जिन पैनलों तक पहुँच नहीं है, उस रुकावट की साफ़ फोटो लें।'
      : lang === 'en'
      ? 'Take a clear photo showing why those panels cannot be reached.'
      : 'Jin panel tak pahunch nahi hai, us rukawat ki saaf photo lein.')
    : (lang === 'hi'
      ? 'सोलर पैनलों की साफ़ फोटो लें ताकि उनकी संख्या की जाँच हो सके।'
      : lang === 'en'
      ? 'Take a clear photo of the solar panels so the count can be verified.'
      : 'Solar panels ki saaf photo lein taaki unki ginti check ho sake.');

  const platePhotoBtn = lang === 'hi'
    ? 'नंबर प्लेट की फोटो लें'
    : lang === 'en'
    ? 'Take Plate Photo'
    : 'Number plate ki photo lein';

  const solarPhotoBtn = lang === 'hi'
    ? 'सोलर पैनलों की फोटो लें'
    : lang === 'en'
    ? 'Take Panel Photo'
    : 'Solar panels ki photo lein';

  const evidenceContext = isSolar
    ? (solarId ? { targetType: 'asset_verification', targetId: String(solarId), evidenceType: 'solar_panel_proof', title, subtitle: target?.customerName || target?.customer_name || '' } : null)
    : (vehicleId ? { targetType: 'asset_verification', targetId: String(vehicleId), evidenceType: useException ? 'vehicle_plate_exception' : 'vehicle_plate_proof', title, subtitle: target?.customerName || '' } : null);

  const carDesc = [target?.carModel || target?.carMake, target?.carColor].filter(Boolean).join(' · ');

  return (
    <Dialog
      open={open}
      onClose={() => !submitting && !photoProcessing && onClose?.()}
      busy={submitting || photoProcessing}
      error={error}
      title={title}
      subtitle={`${target?.customerName || target?.customer_name || ''}${carDesc && !isSolar ? ` · ${carDesc}` : ''}`}
      footer={
        <>
          <Button variant="secondary" className="min-h-12" disabled={submitting} onClick={onClose}>
            {t('jobs.cancel')}
          </Button>
          <Button
            type="submit"
            form="asset-verify-form"
            variant="primary"
            className="min-h-12"
            loading={submitting}
            disabled={photoProcessing}
          >
            {t('av.confirmBtn')}
          </Button>
        </>
      }
    >
      <form id="asset-verify-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm font-semibold text-amber-950 flex items-start gap-2">
          <span className="material-symbols-outlined text-[20px] text-amber-700 shrink-0 mt-0.5" aria-hidden="true">
            {isSolar ? 'solar_power' : 'directions_car'}
          </span>
          <span>{promptLine}</span>
        </div>

        {isSolar ? (
          <>
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-600">
                {lang === 'hi'
                  ? `दर्ज पैनल संख्या: ${currentPanels}`
                  : lang === 'en'
                  ? `Recorded panel count: ${currentPanels}`
                  : `Pehle ki ginti: ${currentPanels}`}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease panel count"
                  className="min-h-12 min-w-12 rounded-xl border border-slate-300 bg-slate-50 text-xl font-bold text-slate-800 active:bg-slate-200 cursor-pointer"
                  onClick={() => setPanelCount(String(Math.max(1, (Number(panelCount) || currentPanels) - 1)))}
                >
                  −
                </button>
                <div className="flex-1">
                  <Input
                    label={t('av.actualPanelCount')}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    value={panelCount}
                    onChange={(e) => setPanelCount(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  aria-label="Increase panel count"
                  className="min-h-12 min-w-12 rounded-xl border border-slate-300 bg-slate-50 text-xl font-bold text-slate-800 active:bg-slate-200 cursor-pointer"
                  onClick={() => setPanelCount(String((Number(panelCount) || currentPanels) + 1))}
                >
                  +
                </button>
              </div>
              <p className="text-[11px] text-slate-500">{t('av.installedVsCleanedHint')}</p>
            </div>

            {panelChanged && (
              <>
                <div className="space-y-2">
                  <div className="text-sm font-semibold text-slate-800">
                    {t('av.reasonLabel')} <span className="text-rose-600">*</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label={t('av.reasonLabel')}>
                    {SOLAR_REASONS.map((opt) => {
                      const active = selectedReasonCode === opt.code;
                      return (
                        <button
                          key={opt.code}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => { setSelectedReasonCode(opt.code); setError(''); }}
                          className={`min-h-12 px-3 py-2 rounded-xl border text-left text-sm font-semibold flex items-center gap-2.5 cursor-pointer transition-colors ${
                            active
                              ? 'bg-sky-50 border-sky-600 text-sky-950 ring-1 ring-sky-600'
                              : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          <span className={`material-symbols-outlined text-[20px] shrink-0 ${active ? 'text-sky-700' : 'text-slate-500'}`} aria-hidden="true">
                            {active ? 'radio_button_checked' : opt.icon}
                          </span>
                          <span>{pickReasonLabel(opt, lang)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <PhotoCaptureField
                  label={t('av.solarPhotoLabel')}
                  required
                  captureMode="environment"
                  photo={photo}
                  evidenceContext={evidenceContext}
                  onChange={(next) => { setPhoto(next); if (next) setError(''); }}
                  onProcessingChange={setPhotoProcessing}
                  emptyHint={solarPhotoInstruction}
                  buttonLabel={solarPhotoBtn}
                />

                {panelIncreased && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-2">
                    <Select
                      label={t('av.customerAckLabel')}
                      value={customerAck}
                      onChange={(e) => setCustomerAck(e.target.value)}
                      options={[
                        { value: 'accepted', label: t('av.ackAccepted') },
                        { value: 'pending', label: t('av.ackPending') },
                        { value: 'refused', label: t('av.ackRefused') },
                        { value: 'disputed', label: t('av.ackDisputed') },
                      ]}
                    />
                    <Input
                      label={t('jobs.notesOptional')}
                      value={customerAckNotes}
                      onChange={(e) => setCustomerAckNotes(e.target.value)}
                      placeholder={t('av.ackNotesPlaceholder')}
                    />
                  </div>
                )}

                <Input
                  label={t('jobs.notesOptional')}
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder={t('av.ackNotesPlaceholder')}
                />
              </>
            )}
          </>
        ) : (
          <>
            {isCorrection && currentReg && (
              <div className="text-xs rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                {t('av.currentRegLabel')}: <strong className="font-mono">{currentReg}</strong>
              </div>
            )}

            {!isCorrection && (
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer min-h-12">
                <input
                  type="checkbox"
                  checked={useException}
                  onChange={(e) => { setUseException(e.target.checked); setError(''); }}
                  className="w-5 h-5 accent-amber-600"
                />
                <span className="text-sm font-semibold text-slate-800">
                  {t('av.plateUnavailableCheck')}
                </span>
              </label>
            )}

            {useException ? (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-800">
                  {t('av.exceptionTypeLabel')} <span className="text-rose-600">*</span>
                </div>
                <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label={t('av.exceptionTypeLabel')}>
                  {VEHICLE_EXC_REASONS.map((opt) => {
                    const active = exceptionCode === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => { setExceptionCode(opt.code); setError(''); }}
                        className={`min-h-12 px-3 py-2 rounded-xl border text-left text-sm font-semibold flex items-center gap-2.5 cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-50 border-amber-600 text-amber-950 ring-1 ring-amber-600'
                            : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <span className={`material-symbols-outlined text-[20px] shrink-0 ${active ? 'text-amber-700' : 'text-slate-500'}`} aria-hidden="true">
                          {active ? 'radio_button_checked' : opt.icon}
                        </span>
                        <span>{pickReasonLabel(opt, lang)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <Input
                label={isCorrection ? t('av.proposedRegLabel') : t('av.regInputLabel')}
                required
                value={regInput}
                onChange={(e) => setRegInput(e.target.value.toUpperCase())}
                placeholder="UP32AB1234 / 22BH1234AA"
              />
            )}

            {isCorrection && (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-800">
                  {t('av.reasonLabel')} <span className="text-rose-600">*</span>
                </div>
                <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label={t('av.reasonLabel')}>
                  {VEHICLE_CORR_REASONS.map((opt) => {
                    const active = selectedReasonCode === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => { setSelectedReasonCode(opt.code); setError(''); }}
                        className={`min-h-12 px-3 py-2 rounded-xl border text-left text-sm font-semibold flex items-center gap-2.5 cursor-pointer transition-colors ${
                          active
                            ? 'bg-sky-50 border-sky-600 text-sky-950 ring-1 ring-sky-600'
                            : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <span className={`material-symbols-outlined text-[20px] shrink-0 ${active ? 'text-sky-700' : 'text-slate-500'}`} aria-hidden="true">
                          {active ? 'radio_button_checked' : opt.icon}
                        </span>
                        <span>{pickReasonLabel(opt, lang)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <PhotoCaptureField
              label={useException ? t('av.excPhotoLabel') : t('av.platePhotoLabel')}
              required
              captureMode="environment"
              photo={photo}
              evidenceContext={evidenceContext}
              onChange={(next) => { setPhoto(next); if (next) setError(''); }}
              onProcessingChange={setPhotoProcessing}
              emptyHint={platePhotoInstruction}
              buttonLabel={platePhotoBtn}
            />

            {(useException || isCorrection) && (
              <Input
                label={t('jobs.notesOptional')}
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                placeholder={t('av.ackNotesPlaceholder')}
              />
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}
