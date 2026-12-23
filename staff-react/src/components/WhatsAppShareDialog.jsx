import React, { useEffect, useState } from 'react';
import { Button, Dialog, StatusBadge, useToast } from './ui';
import { useI18n } from '../lib/i18n';
import {
  canNativeShareFile,
  copyImageBlobToClipboard,
  copyTextToClipboard,
  fetchPhotoFile,
  isMobileShareEnvironment,
  tryNativeFileShare,
} from '../lib/whatsappShare';

/**
 * @typedef {Object} WhatsAppSharePayload
 * @property {string} photoUrl
 * @property {string} caption
 * @property {boolean} isNotPresent
 * @property {string} customerName
 * @property {string} vehicle
 * @property {Blob | null} [blob]
 * @property {File | null} [file]
 */

/**
 * @param {{ shareData: WhatsAppSharePayload | null, onClose: () => void }} props
 */
export function WhatsAppShareDialog({ shareData = null, onClose }) {
  const toast = useToast();
  const { t } = useI18n();
  const [blob, setBlob] = useState(/** @type {Blob | null} */ (null));
  const [file, setFile] = useState(/** @type {File | null} */ (null));
  const [copiedNotice, setCopiedNotice] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);

  const isMobile = isMobileShareEnvironment();

  useEffect(() => {
    let active = true;
    if (!shareData) {
      setBlob(null);
      setFile(null);
      setCopiedNotice('');
      setLoadingFile(false);
      return;
    }

    setCopiedNotice('');
    if (shareData.file && shareData.blob) {
      setFile(shareData.file);
      setBlob(shareData.blob);
      if (!isMobile) {
        copyImageBlobToClipboard(shareData.blob).then((ok) => {
          if (active && ok) setCopiedNotice('Photo copied to clipboard — paste (Ctrl+V) in your WhatsApp group.');
        });
      }
      return;
    }

    setLoadingFile(true);
    fetchPhotoFile(shareData.photoUrl, shareData.vehicle)
      .then(async (res) => {
        if (!active) return;
        setBlob(res.blob);
        setFile(res.file);
        if (!isMobile) {
          const ok = await copyImageBlobToClipboard(res.blob);
          if (active && ok) setCopiedNotice('Photo copied to clipboard — paste (Ctrl+V) in your WhatsApp group.');
        }
      })
      .catch(() => {
        // Preview image still renders from photoUrl; user can open/download directly
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });

    return () => {
      active = false;
    };
  }, [shareData, isMobile]);

  const nativeCapable = canNativeShareFile(file);

  async function handleNativeShare() {
    if (!shareData) return;
    let activeFile = file;
    if (!activeFile && shareData.photoUrl) {
      try {
        const loaded = await fetchPhotoFile(shareData.photoUrl, shareData.vehicle);
        setBlob(loaded.blob);
        setFile(loaded.file);
        activeFile = loaded.file;
      } catch (/** @type {any} */ err) {
        toast.error(err?.message || 'Unable to load proof photo.');
        return;
      }
    }
    const res = await tryNativeFileShare({ file: activeFile, caption: shareData.caption });
    if (res.status === 'shared') {
      toast.success('Shared to WhatsApp!');
      onClose();
    } else if (res.status === 'cancelled') {
      // User dismissed OS share sheet
    } else {
      toast.warning('Direct share unavailable on this browser. Copy or download the photo and open WhatsApp.');
    }
  }

  async function handleCopyPhoto() {
    const ok = await copyImageBlobToClipboard(blob);
    if (ok) {
      setCopiedNotice('Photo copied! Paste into your WhatsApp group.');
      toast.success('Photo copied to clipboard.');
    } else {
      toast.warning('Clipboard image copy not supported here. Use Download Photo instead.');
    }
  }

  async function handleCopyCaption() {
    if (!shareData?.caption) return;
    const ok = await copyTextToClipboard(shareData.caption);
    if (ok) toast.success('Status caption copied.');
    else toast.warning('Could not copy caption.');
  }

  function handleDownload() {
    if (!shareData?.photoUrl) return;
    const a = document.createElement('a');
    a.href = shareData.photoUrl;
    const safeVeh = String(shareData.vehicle || 'Car').replace(/[^a-z0-9_-]/gi, '_');
    a.download = `CWP_Proof_${safeVeh}_${Date.now()}.jpg`;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function handleOpenWhatsApp() {
    const url = isMobile ? 'https://wa.me/' : 'https://web.whatsapp.com/';
    window.open(url, '_blank', 'noopener,noreferrer');
    toast.info(
      isMobile
        ? 'Opening WhatsApp — select your group and attach the photo.'
        : 'Opening WhatsApp Web — paste (Ctrl+V) the copied photo in your group.'
    );
  }

  return (
    <Dialog
      open={Boolean(shareData)}
      onClose={onClose}
      title={t('wa.title')}
      subtitle={[shareData?.customerName, shareData?.vehicle].filter(Boolean).join(' · ')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('wa.done')}</Button>
          {isMobile && nativeCapable ? (
            <Button variant="success" icon="share" loading={loadingFile} onClick={handleNativeShare}>
              {t('wa.shareWhatsapp')}
            </Button>
          ) : (
            <Button variant="success" icon="open_in_new" onClick={handleOpenWhatsApp}>
              {t('wa.openWhatsapp')}
            </Button>
          )}
        </>
      }
    >
      {shareData && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <StatusBadge
              label={shareData.isNotPresent ? t('wa.carNotAvailable') : t('wa.carCleaned')}
              tone={shareData.isNotPresent ? 'warning' : 'success'}
            />
            {loadingFile && <span className="text-[11px] text-slate-500">{t('wa.preparing')}</span>}
          </div>

          {shareData.photoUrl && (
            <img
              src={shareData.photoUrl}
              alt="Proof photo for WhatsApp"
              className="w-full max-h-48 object-cover rounded-2xl border border-slate-200 bg-slate-50"
            />
          )}

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase text-slate-500">{t('wa.statusCaption')}</span>
              <button
                type="button"
                onClick={handleCopyCaption}
                className="min-h-11 px-2 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                {t('wa.copyStatus')}
              </button>
            </div>
            <pre className="text-xs font-medium text-slate-900 whitespace-pre-wrap font-sans">{shareData.caption}</pre>
          </div>

          {copiedNotice && (
            <p role="status" className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              {copiedNotice}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant="secondary" icon="content_copy" onClick={handleCopyPhoto}>
              Copy Photo
            </Button>
            <Button size="sm" variant="secondary" icon="download" onClick={handleDownload}>
              Download Photo
            </Button>
          </div>

          {isMobile && nativeCapable && (
            <Button size="sm" variant="ghost" icon="open_in_new" className="w-full" onClick={handleOpenWhatsApp}>
              Open WhatsApp App Directly
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
