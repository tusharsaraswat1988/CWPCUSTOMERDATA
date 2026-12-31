import React, { useCallback, useEffect, useRef, useState } from 'react';
import { captureFreshGps } from '../lib/geolocation';
import { restStaffRequest } from '../lib/apiClient';
import { useI18n } from '../lib/i18n';

/**
 * Computes a 64-bit perceptual difference hash (dHash) as a 16-char hex string
 * from an HTMLVideoElement or HTMLCanvasElement.
 */
function computeDHashHex(sourceEl) {
  try {
    const w = 9;
    const h = 8;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(sourceEl, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = [];
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      gray.push(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    }
    let bits = '';
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w - 1; x++) {
        bits += gray[y * w + x] < gray[y * w + x + 1] ? '1' : '0';
      }
    }
    let hex = '';
    for (let i = 0; i < 64; i += 4) {
      hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
    return hex;
  } catch {
    return null;
  }
}

function estimateBase64Bytes(b64) {
  if (!b64) return 0;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/**
 * Centralized Live-Camera-Only Service Evidence Capture Dialog.
 *
 * Security invariants:
 * - Strictly uses navigator.mediaDevices.getUserMedia() — NO <input type="file">,
 *   NO gallery picker, NO drag-and-drop, NO clipboard paste.
 * - Acquires fresh GPS (maximumAge: 0) alongside the live capture.
 * - Requests a short-lived single-use server capture session when online.
 * - Stops all MediaStreamTracks on close, unmount, confirm, cancel, or expiry.
 * - Never displays a Gallery Upload fallback on camera failure.
 */
export function LiveCameraCaptureDialog({
  open = false,
  onClose = () => {},
  onConfirm = /** @type {(photo: any) => void} */ (() => {}),
  title = 'Live Photo Capture',
  subtitle = '',
  evidenceLabel = 'Service Evidence',
  defaultFacingMode = 'environment',
  evidenceContext = null,
}) {
  const { lang } = useI18n();
  const isHi = lang === 'hi';

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const mountedRef = useRef(true);
  const sessionReqSeqRef = useRef(0);
  const sessionActiveKeyRef = useRef('');
  const cameraActiveForOpenRef = useRef(false);
  const isHiRef = useRef(isHi);
  isHiRef.current = isHi;

  // Primitive identity extracted from evidenceContext so inline object literals
  // passed by parent components NEVER restart the camera or wipe captured photos.
  const evTargetType = evidenceContext?.targetType ? String(evidenceContext.targetType) : '';
  const evTargetId = evidenceContext?.targetId ? String(evidenceContext.targetId) : '';
  const evType = evidenceContext?.evidenceType ? String(evidenceContext.evidenceType) : '';
  const hasEvidenceContext = Boolean(evTargetType && evTargetId && evType);
  const evidenceKey = hasEvidenceContext ? `${evTargetType}:${evTargetId}:${evType}` : '';

  const [facingMode, setFacingMode] = useState(defaultFacingMode);
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [cameraState, setCameraState] = useState('idle'); // idle | starting | live | captured | error
  const [cameraError, setCameraError] = useState('');

  const [gpsState, setGpsState] = useState('idle'); // idle | acquiring | ready | warning | error
  const [gpsData, setGpsData] = useState(null);
  const [gpsMessage, setGpsMessage] = useState('');

  const [sessionState, setSessionState] = useState('idle'); // idle | requesting | ready | offline | error
  const [sessionData, setSessionData] = useState(null);
  const [sessionError, setSessionError] = useState('');
  const [sessionErrorKind, setSessionErrorKind] = useState(''); // network | auth | security | ''

  const [captured, setCaptured] = useState(null);
  const [capturing, setCapturing] = useState(false);

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const requestFreshGpsFix = useCallback(async () => {
    const hi = isHiRef.current;
    setGpsState('acquiring');
    setGpsMessage(hi ? 'GPS लोकेशन ले रहे हैं...' : 'Getting live GPS...');
    const res = await captureFreshGps({ timeoutMs: 10000 });
    if (!mountedRef.current) return;
    if (res.ok) {
      setGpsData(res);
      const acc = res.accuracyMeters != null ? Math.round(res.accuracyMeters) : null;
      if (acc != null && acc <= 30) {
        setGpsState('ready');
        setGpsMessage(isHiRef.current ? `GPS लॉक (±${acc}m)` : `GPS locked (±${acc}m)`);
      } else {
        setGpsState('warning');
        setGpsMessage(
          acc != null
            ? (isHiRef.current ? `GPS कमजोर (±${acc}m)` : `Weak GPS (±${acc}m)`)
            : (isHiRef.current ? 'GPS मिला' : 'GPS captured')
        );
      }
    } else {
      setGpsData(res);
      setGpsState('error');
      setGpsMessage(
        res.permissionStatus === 'denied'
          ? (isHiRef.current ? 'लोकेशन परमिशन बंद है' : 'Location permission denied')
          : (isHiRef.current ? 'GPS उपलब्ध नहीं है' : 'GPS unavailable')
      );
    }
  }, []);

  const requestCaptureSession = useCallback(async ({ force = false } = {}) => {
    if (!hasEvidenceContext) {
      setSessionState('idle');
      setSessionData(null);
      setSessionError('');
      setSessionErrorKind('');
      sessionActiveKeyRef.current = '';
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSessionState('offline');
      setSessionData(null);
      setSessionError('');
      setSessionErrorKind('');
      sessionActiveKeyRef.current = evidenceKey;
      return;
    }
    if (!force && sessionActiveKeyRef.current === evidenceKey) {
      return;
    }
    sessionActiveKeyRef.current = evidenceKey;
    const reqSeq = ++sessionReqSeqRef.current;
    setSessionState('requesting');
    setSessionError('');
    setSessionErrorKind('');
    try {
      const res = await restStaffRequest('/api/v1/workforce/me/evidence/sessions', {
        method: 'POST',
        body: {
          targetType: evTargetType,
          targetId: evTargetId,
          evidenceType: evType,
        },
      });
      if (!mountedRef.current || reqSeq !== sessionReqSeqRef.current) return;
      setSessionData(res);
      setSessionState('ready');
    } catch (err) {
      if (!mountedRef.current || reqSeq !== sessionReqSeqRef.current) return;
      // Allow explicit retry for the same key after failure
      sessionActiveKeyRef.current = '';
      setSessionData(null);
      const status = Number(err?.status || 0);
      const isNet = Boolean(err?.isNetworkError || (typeof navigator !== 'undefined' && navigator.onLine === false));
      const isAuth = Boolean(err?.unauthorized || status === 401);
      if (isNet) {
        setSessionErrorKind('network');
        setSessionError(
          isHiRef.current
            ? 'इंटरनेट कनेक्शन नहीं है। आप ऑफलाइन मोड में जारी रख सकते हैं या दोबारा कोशिश करें।'
            : 'Network unavailable. You can save in offline mode or retry session.'
        );
      } else if (isAuth) {
        setSessionErrorKind('auth');
        setSessionError(
          isHiRef.current
            ? 'सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।'
            : 'Session expired. Please sign in again.'
        );
      } else {
        setSessionErrorKind('security');
        setSessionError(
          err?.message ||
            (isHiRef.current ? 'कैमरा सेशन शुरू नहीं हो सका।' : 'Could not authorize capture session.')
        );
      }
      setSessionState('error');
    }
  }, [hasEvidenceContext, evidenceKey, evTargetType, evTargetId, evType]);

  const startCamera = useCallback(async (requestedFacing) => {
    stopStream();
    setCameraState('starting');
    setCameraError('');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraState('error');
      setCameraError(
        isHi
          ? 'यह ब्राउज़र लाइव कैमरा सपोर्ट नहीं करता। कृपया Chrome या Safari का उपयोग करें।'
          : 'This browser does not support live camera capture. Please use Android Chrome or iOS Safari.'
      );
      return;
    }

    try {
      const constraints = {
        audio: false,
        video: {
          facingMode: { ideal: requestedFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = /** @type {any} */ (videoTrack.getCapabilities());
          setTorchSupported(Boolean(caps && caps.torch));
        } catch {
          setTorchSupported(false);
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      if (navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (!mountedRef.current) return;
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            setHasMultipleCameras(videoInputs.length > 1);
          })
          .catch(() => {});
      }

      setCameraState('live');
    } catch (err) {
      if (!mountedRef.current) return;
      const errName = String(err?.name || '');
      let message = isHi
        ? 'कैमरा शुरू नहीं हो सका। कृपया दोबारा प्रयास करें।'
        : 'Could not start live camera. Please try again.';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        message = isHi
          ? 'कैमरा परमिशन बंद है। कृपया ब्राउज़र/फोन सेटिंग्स में कैमरा अनुमति दें। सेवा फोटो के लिए गैलरी अपलोड बंद है।'
          : 'Camera permission is denied. Enable Camera permission in your browser/device settings. Gallery upload is disabled for service evidence.';
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        message = isHi
          ? 'इस डिवाइस पर कैमरा नहीं मिला। गैलरी अपलोड उपलब्ध नहीं है।'
          : 'No camera was found on this device. Gallery upload is not permitted for service evidence.';
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        message = isHi
          ? 'कैमरा किसी अन्य ऐप में उपयोग हो रहा है। कृपया उसे बंद करके पुनः प्रयास करें।'
          : 'Camera is busy in another app. Close other camera apps and tap Retry.';
      }
      setCameraState('error');
      setCameraError(message);
    }
  }, [isHi, stopStream]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopStream();
    };
  }, [stopStream]);

  // 1) Camera & GPS lifecycle: strictly keyed on `open` so parent re-renders,
  //    inline evidenceContext objects, or language changes NEVER restart camera or wipe photos.
  useEffect(() => {
    if (!open) {
      cameraActiveForOpenRef.current = false;
      sessionActiveKeyRef.current = '';
      sessionReqSeqRef.current += 1;
      stopStream();
      setCaptured(null);
      setCameraState('idle');
      setCameraError('');
      setSessionData(null);
      setSessionState('idle');
      setSessionError('');
      setSessionErrorKind('');
      return;
    }
    if (cameraActiveForOpenRef.current) {
      return;
    }
    cameraActiveForOpenRef.current = true;
    setFacingMode(defaultFacingMode);
    setCaptured(null);
    startCamera(defaultFacingMode);
    requestFreshGpsFix();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultFacingMode]);

  // 2) Evidence capture session lifecycle: keyed strictly on primitive identity.
  //    Never stops the camera stream or clears a captured photo when session refreshes.
  useEffect(() => {
    if (!open) return;
    requestCaptureSession({ force: false });
  }, [open, evidenceKey, requestCaptureSession]);

  // Prevent Escape-free leaks & clean up when page visibility changes
  useEffect(() => {
    if (!open) return;
    const onVisibility = () => {
      if (document.hidden && cameraState === 'live') {
        stopStream();
        setCameraState('error');
        setCameraError(isHi ? 'ऐप बैकग्राउंड में जाने से कैमरा बंद हो गया। पुनः प्रयास करें।' : 'Camera paused when app went to background. Tap Retry to resume.');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [open, cameraState, stopStream, isHi]);

  const toggleCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    startCamera(next);
  };

  const toggleTorch = async () => {
    const stream = streamRef.current;
    const track = stream?.getVideoTracks?.()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      // device rejected torch toggle
    }
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || cameraState !== 'live' || capturing) return;
    if (!video.videoWidth || !video.videoHeight) {
      setCameraError(isHi ? 'कैमरा अभी तैयार हो रहा है। कृपया 1 सेकंड रुकें।' : 'Camera feed is still warming up. Wait a moment and tap again.');
      return;
    }
    setCapturing(true);
    try {
      const origW = video.videoWidth;
      const origH = video.videoHeight;
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(origW, origH));
      const width = Math.max(1, Math.round(origW * scale));
      const height = Math.max(1, Math.round(origH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize capture canvas.');
      }
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      const base64 = dataUrl.split(',')[1] || '';
      if (!base64) {
        throw new Error('Failed to encode captured frame.');
      }
      const perceptualHash = computeDHashHex(canvas);
      const compressedBytes = estimateBase64Bytes(base64);
      const clientCapturedAt = new Date().toISOString();

      // Refresh GPS if the cached fix is older than 12 seconds at actual shutter time
      let captureGps = gpsData;
      const gpsAgeMs = captureGps?.capturedAt ? (Date.now() - Date.parse(captureGps.capturedAt)) : Infinity;
      if (!captureGps?.ok || gpsAgeMs > 12_000) {
        const refreshed = await captureFreshGps({ timeoutMs: 4000 });
        if (mountedRef.current && refreshed.ok) {
          captureGps = refreshed;
          setGpsData(refreshed);
        }
      }

      // Stop live stream immediately after capturing to preserve battery & privacy
      stopStream();

      setCaptured({
        base64,
        mimeType: 'image/jpeg',
        previewUrl: dataUrl,
        originalBytes: compressedBytes,
        compressedBytes,
        imageWidth: width,
        imageHeight: height,
        perceptualHash,
        clientCapturedAt,
        gps: captureGps,
        captureSessionId: sessionData?.captureSessionId || null,
        captureSessionToken: sessionData?.captureSessionToken || null,
        evidenceSource: sessionState === 'offline' ? 'offline_live_camera' : 'live_camera_pwa',
      });
      setCameraState('captured');
    } catch (err) {
      setCameraError(err?.message || (isHi ? 'फोटो कैप्चर नहीं हो सकी।' : 'Could not capture photo from camera.'));
    } finally {
      setCapturing(false);
    }
  };

  const handleRetake = () => {
    setCaptured(null);
    startCamera(facingMode);
    requestFreshGpsFix();
    if (sessionState !== 'ready' && sessionState !== 'offline') {
      requestCaptureSession({ force: true });
    }
  };

  const handleContinueOffline = () => {
    if (!captured) return;
    stopStream();
    onConfirm({
      ...captured,
      gps: gpsData || captured.gps || null,
      captureSessionId: null,
      captureSessionToken: null,
      evidenceSource: 'offline_live_camera',
    });
  };

  const handleConfirm = () => {
    if (!captured) return;
    stopStream();
    onConfirm({
      ...captured,
      gps: gpsData || captured.gps || null,
      captureSessionId: sessionData?.captureSessionId || captured.captureSessionId || null,
      captureSessionToken: sessionData?.captureSessionToken || captured.captureSessionToken || null,
    });
  };

  const handleClose = () => {
    stopStream();
    onClose();
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[100] flex flex-col bg-black text-white select-none"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
      onPaste={(e) => e.preventDefault()}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 bg-gradient-to-b from-black/90 to-black/40">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-300">
              {isHi ? 'लाइव कैमरा मात्र' : 'Live Camera Only'}
            </span>
          </div>
          <h2 className="text-sm font-bold truncate">{title}</h2>
          {(subtitle || evidenceLabel) && (
            <p className="text-[11px] text-white/75 truncate">
              {[subtitle, evidenceLabel].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label={isHi ? 'बंद करें' : 'Close camera'}
          className="shrink-0 w-10 h-10 rounded-full bg-white/15 active:bg-white/25 flex items-center justify-center"
        >
          <span className="material-symbols-outlined text-[22px]" aria-hidden="true">close</span>
        </button>
      </div>

      {/* Status Chips */}
      <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2 bg-black/40 text-[11px] font-semibold">
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
            gpsState === 'ready'
              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
              : gpsState === 'warning'
              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
              : gpsState === 'error'
              ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
              : 'bg-white/10 border-white/20 text-white/80'
          }`}
        >
          <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
            {gpsState === 'ready' ? 'my_location' : gpsState === 'error' ? 'location_off' : 'location_searching'}
          </span>
          {gpsMessage || (isHi ? 'GPS जांच रहे हैं...' : 'Checking GPS...')}
        </span>

        {sessionState === 'ready' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/50 text-sky-200">
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">verified_user</span>
            {isHi ? 'सेशन सुरक्षित' : 'Session Ready'}
          </span>
        )}
        {sessionState === 'offline' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200">
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">cloud_off</span>
            {isHi ? 'ऑफलाइन कैप्चर (सत्यापन बाकी)' : 'Offline Capture'}
          </span>
        )}
        {sessionState === 'error' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-200">
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">error</span>
            {isHi ? 'सेशन त्रुटि' : 'Session Error'}
          </span>
        )}
      </div>

      {/* Viewport */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-black overflow-hidden">
        {cameraState === 'captured' && captured?.previewUrl ? (
          <img
            src={captured.previewUrl}
            alt={evidenceLabel}
            className="w-full h-full object-contain bg-black"
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${cameraState === 'live' ? 'opacity-100' : 'opacity-0'}`}
          />
        )}

        {cameraState === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90">
            <span className="material-symbols-outlined animate-spin text-4xl" aria-hidden="true">progress_activity</span>
            <span className="text-sm font-medium">{isHi ? 'कैमरा खुल रहा है...' : 'Opening live camera...'}</span>
          </div>
        )}

        {cameraState === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-slate-950/95">
            <span className="material-symbols-outlined text-5xl text-rose-400" aria-hidden="true">no_photography</span>
            <p className="text-sm font-semibold text-white max-w-sm leading-relaxed">{cameraError}</p>
            <p className="text-xs text-white/60 max-w-xs">
              {isHi
                ? 'सेवा प्रमाण के लिए गैलरी से पुरानी फोटो अपलोड करने की अनुमति नहीं है।'
                : 'Gallery upload is disabled for service evidence to ensure operational integrity.'}
            </p>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2.5 rounded-xl bg-white/15 text-white text-sm font-semibold"
              >
                {isHi ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  startCamera(facingMode);
                  requestFreshGpsFix();
                  requestCaptureSession({ force: true });
                }}
                className="px-5 py-2.5 rounded-xl bg-sky-500 text-white text-sm font-semibold"
              >
                {isHi ? 'पुनः प्रयास करें' : 'Retry Camera'}
              </button>
            </div>
          </div>
        )}

        {sessionState === 'error' && sessionError && cameraState === 'live' && (
          <div className="absolute bottom-3 left-3 right-3 rounded-xl bg-rose-950/90 border border-rose-400/40 px-3 py-2 text-xs text-rose-100">
            {sessionError}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/95 to-black/70">
        {cameraState === 'captured' ? (
          <div className="space-y-2.5">
            {sessionState === 'error' && (
              <div className="rounded-xl bg-rose-950/90 border border-rose-400/40 px-3 py-2.5 text-xs text-rose-100 space-y-2">
                <p className="font-medium leading-relaxed">{sessionError || (isHi ? 'कैमरा सेशन सत्यापित नहीं हो सका।' : 'Could not authorize capture session.')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => requestCaptureSession({ force: true })}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 active:bg-sky-600 text-white font-semibold"
                  >
                    {isHi ? 'सेशन पुनः प्रयास करें' : 'Retry Session'}
                  </button>
                  {sessionErrorKind === 'network' && (
                    <button
                      type="button"
                      onClick={handleContinueOffline}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 active:bg-amber-600 text-slate-950 font-semibold"
                    >
                      {isHi ? 'ऑफलाइन सेव करें (रिव्यू)' : 'Save Offline (Review)'}
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleRetake}
                className="flex-1 min-h-[48px] rounded-xl bg-white/15 active:bg-white/25 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">replay</span>
                {isHi ? 'दोबारा लें' : 'Retake Photo'}
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={sessionState === 'error' || sessionState === 'requesting'}
                className="flex-1 min-h-[48px] rounded-xl bg-emerald-500 active:bg-emerald-600 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">check_circle</span>
                {sessionState === 'requesting'
                  ? (isHi ? 'सत्यापित हो रहा...' : 'Authorizing...')
                  : (isHi ? 'कन्फर्म और सेव करें' : 'Confirm & Save')}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-around">
            <button
              type="button"
              onClick={toggleTorch}
              disabled={!torchSupported || cameraState !== 'live'}
              aria-label={isHi ? 'फ्लैश लाइट' : 'Toggle flash'}
              className="w-12 h-12 rounded-full bg-white/15 disabled:opacity-30 flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                {torchOn ? 'flash_on' : 'flash_off'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleCapture}
              disabled={cameraState !== 'live' || capturing}
              aria-label={isHi ? 'फोटो खींचें' : 'Capture live photo'}
              className="w-18 h-18 rounded-full border-4 border-white bg-white/20 active:bg-white/40 disabled:opacity-40 flex items-center justify-center transition-transform active:scale-95"
            >
              <span className="w-13 h-13 rounded-full bg-white block" />
            </button>

            <button
              type="button"
              onClick={toggleCamera}
              disabled={!hasMultipleCameras || cameraState !== 'live'}
              aria-label={isHi ? 'कैमरा बदलें' : 'Switch camera'}
              className="w-12 h-12 rounded-full bg-white/15 disabled:opacity-30 flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">cameraswitch</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
