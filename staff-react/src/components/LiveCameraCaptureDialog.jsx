import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { captureFreshGps } from '../lib/geolocation';
import { restStaffRequest } from '../lib/apiClient';
import { registerCameraOverlay } from '../lib/modalGuard';
import { useI18n } from '../lib/i18n';
import { isNativeAlertsAvailable, openDeviceAppSettings, openDeviceLocationSettings, requestNativeLocationPermission } from '../lib/staffAlerts';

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

function hasLiveVideoTrack(stream) {
  if (!stream || typeof stream.getVideoTracks !== 'function') return false;
  return stream.getVideoTracks().some((t) => t && t.readyState === 'live');
}

function stopEventPropagation(e) {
  e.stopPropagation();
}

/**
 * Centralized Live-Camera-Only Service Evidence Capture Dialog.
 *
 * Modal architecture:
 * - Rendered via React createPortal into document.body as its own dedicated native
 *   HTML <dialog> opened with showModal().
 * - Lives in the browser's top layer above parent job/attendance <dialog> modals,
 *   making all underlying controls (forms, bottom navigation, banners) strictly inert.
 * - Stops React synthetic event propagation so interactions never reach parent
 *   <dialog> outside-click handlers.
 * - Registers with modalGuard so Escape and Android hardware back close only this
 *   camera dialog first and restore focus to the opener.
 *
 * Security invariants:
 * - Strictly uses navigator.mediaDevices.getUserMedia() — NO <input type="file">,
 *   NO gallery picker, NO drag-and-drop, NO clipboard paste.
 * - Acquires fresh GPS (maximumAge: 0) alongside the live capture and refreshes
 *   in the background after shutter WITHOUT delaying or losing the captured frame.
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

  const dialogRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const mountedRef = useRef(true);
  const captureLockRef = useRef(false);
  const capturedAtMsRef = useRef(0);
  const gpsReqSeqRef = useRef(0);
  const sessionReqSeqRef = useRef(0);
  const sessionActiveKeyRef = useRef('');
  const cameraActiveForOpenRef = useRef(false);
  const previousFocusRef = useRef(null);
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
  const [videoReady, setVideoReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [captureError, setCaptureError] = useState('');

  const [gpsState, setGpsState] = useState('idle'); // idle | acquiring | ready | warning | error
  const [gpsData, setGpsData] = useState(null);
  const [gpsMessage, setGpsMessage] = useState('');
  const [gpsRefreshing, setGpsRefreshing] = useState(false);

  const [sessionState, setSessionState] = useState('idle'); // idle | requesting | ready | offline | error
  const [sessionData, setSessionData] = useState(null);
  const [sessionError, setSessionError] = useState('');
  const [sessionErrorKind, setSessionErrorKind] = useState(''); // network | auth | security | ''

  const [captured, setCaptured] = useState(null);
  const [capturing, setCapturing] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.onended = null;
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
    setVideoReady(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const restoreFocus = useCallback(() => {
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && typeof prev.focus === 'function' && prev.isConnected) {
      try {
        prev.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
  }, []);

  const handleClose = useCallback(() => {
    captureLockRef.current = false;
    stopStream();
    onCloseRef.current?.();
    setTimeout(restoreFocus, 0);
  }, [stopStream, restoreFocus]);

  const checkVideoReadiness = useCallback(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    const ready = Boolean(
      video &&
      stream &&
      hasLiveVideoTrack(stream) &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    );
    setVideoReady(ready);
    return ready;
  }, []);

  const requestFreshGpsFix = useCallback(async ({ timeoutMs = 10000, markRefreshing = false } = {}) => {
    const reqSeq = ++gpsReqSeqRef.current;
    const hi = isHiRef.current;
    setGpsState('acquiring');
    if (markRefreshing) setGpsRefreshing(true);
    setGpsMessage(
      markRefreshing
        ? (hi ? 'ताज़ा GPS सत्यापित हो रहा है...' : 'Verifying fresh GPS...')
        : (hi ? 'GPS लोकेशन ले रहे हैं...' : 'Getting live GPS...')
    );
    const res = await captureFreshGps({ timeoutMs });
    if (!mountedRef.current || reqSeq !== gpsReqSeqRef.current) return res;
    if (markRefreshing) setGpsRefreshing(false);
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
      setCaptured((prev) => (prev ? { ...prev, gps: res } : prev));
    } else {
      setGpsData((prev) => (prev?.ok ? prev : res));
      setGpsState((prev) => (prev === 'ready' || prev === 'warning' ? prev : 'error'));
      setGpsMessage((prevMsg) => {
        if (markRefreshing && res.permissionStatus !== 'denied') {
          return isHiRef.current ? 'GPS सिग्नल धीमा — पुनः कोशिश करें या आगे बढ़ें' : 'GPS timed out — retry or continue';
        }
        return res.permissionStatus === 'denied'
          ? (isHiRef.current ? 'लोकेशन की परमिशन बंद है।' : 'Location ki permission band hai.')
          : (prevMsg && markRefreshing ? prevMsg : (isHiRef.current ? 'GPS सिग्नल नहीं मिला' : 'Location abhi nahi mili'));
      });
    }
    return res;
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
    setCaptureError('');
    setVideoReady(false);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraState('error');
      setCameraError(
        isHiRef.current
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
      if (!mountedRef.current || !cameraActiveForOpenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          if (!mountedRef.current || !cameraActiveForOpenRef.current) return;
          setVideoReady(false);
          setCameraState((prev) => {
            if (prev === 'captured') return prev;
            setCameraError(
              isHiRef.current
                ? 'कैमरा स्ट्रीम बंद हो गई। कृपया पुनः प्रयास करें।'
                : 'Camera stream ended unexpectedly. Tap Retry Camera.'
            );
            return 'error';
          });
        };
        if (typeof videoTrack.getCapabilities === 'function') {
          try {
            const caps = /** @type {any} */ (videoTrack.getCapabilities());
            setTorchSupported(Boolean(caps && caps.torch));
          } catch {
            setTorchSupported(false);
          }
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        checkVideoReadiness();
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
      let message = isHiRef.current
        ? 'कैमरा शुरू नहीं हो सका। कृपया दोबारा प्रयास करें।'
        : 'Could not start live camera. Please try again.';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        message = isHiRef.current
          ? 'कैमरा परमिशन बंद है। कृपया ब्राउज़र/फोन सेटिंग्स में कैमरा अनुमति दें। सेवा फोटो के लिए गैलरी अपलोड बंद है।'
          : 'Camera permission is denied. Enable Camera permission in your browser/device settings. Gallery upload is disabled for service evidence.';
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        message = isHiRef.current
          ? 'इस डिवाइस पर कैमरा नहीं मिला। गैलरी अपलोड उपलब्ध नहीं है।'
          : 'No camera was found on this device. Gallery upload is not permitted for service evidence.';
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        message = isHiRef.current
          ? 'कैमरा किसी अन्य ऐप में उपयोग हो रहा है। कृपया उसे बंद करके पुनः प्रयास करें।'
          : 'Camera is busy in another app. Close other camera apps and tap Retry.';
      }
      setCameraState('error');
      setCameraError(message);
    }
  }, [stopStream, checkVideoReadiness]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopStream();
    };
  }, [stopStream]);

  // Open/close the dedicated native top-layer <dialog> and register with modalGuard
  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unregister = registerCameraOverlay(handleClose);
    const el = dialogRef.current;
    if (el && !el.open) {
      try {
        el.showModal();
      } catch {
        // Fallback if already open
      }
    }
    const onCancel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleClose();
    };
    el?.addEventListener('cancel', onCancel);
    return () => {
      el?.removeEventListener('cancel', onCancel);
      if (el && el.open) {
        try {
          el.close();
        } catch {
          // ignore
        }
      }
      unregister();
    };
  }, [open, handleClose]);

  // 1) Camera & GPS lifecycle: strictly keyed on `open` so parent re-renders,
  //    inline evidenceContext objects, or language changes NEVER restart camera or wipe photos.
  useEffect(() => {
    if (!open) {
      cameraActiveForOpenRef.current = false;
      sessionActiveKeyRef.current = '';
      sessionReqSeqRef.current += 1;
      gpsReqSeqRef.current += 1;
      captureLockRef.current = false;
      stopStream();
      setCaptured(null);
      setCameraState('idle');
      setVideoReady(false);
      setCameraError('');
      setCaptureError('');
      setGpsRefreshing(false);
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
    setCaptureError('');
    setGpsData(null);
    setGpsRefreshing(false);
    startCamera(defaultFacingMode);
    requestFreshGpsFix({ timeoutMs: 10000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultFacingMode]);

  // 2) Evidence capture session lifecycle: keyed strictly on primitive identity.
  //    Never stops the camera stream or clears a captured photo when session refreshes.
  useEffect(() => {
    if (!open) return;
    requestCaptureSession({ force: false });
  }, [open, evidenceKey, requestCaptureSession]);

  // Clean up live camera stream when app moves to background
  useEffect(() => {
    if (!open) return undefined;
    const onVisibility = () => {
      if (document.hidden && cameraState === 'live') {
        stopStream();
        setCameraState('error');
        setCameraError(
          isHiRef.current
            ? 'ऐप बैकग्राउंड में जाने से कैमरा बंद हो गया। पुनः प्रयास करें।'
            : 'Camera paused when app went to background. Tap Retry to resume.'
        );
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [open, cameraState, stopStream]);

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

  const handleCapture = () => {
    const video = videoRef.current;
    if (cameraState !== 'live' || captureLockRef.current || capturing) return;
    if (!video || !hasLiveVideoTrack(streamRef.current) || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setCaptureError(
        isHiRef.current
          ? 'कैमरा अभी तैयार हो रहा है। कृपया 1 सेकंड रुकें और दोबारा दबाएँ।'
          : 'Camera feed is still warming up. Wait a moment and tap again.'
      );
      return;
    }

    captureLockRef.current = true;
    setCapturing(true);
    setCaptureError('');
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
        throw new Error(isHiRef.current ? 'फोटो कैप्चर कैनवास शुरू नहीं हो सका।' : 'Could not initialize capture canvas.');
      }
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      const base64 = dataUrl.split(',')[1] || '';
      if (!base64) {
        throw new Error(isHiRef.current ? 'फोटो एन्कोड नहीं हो सकी। पुनः प्रयास करें।' : 'Failed to encode captured frame. Please retry.');
      }
      const perceptualHash = computeDHashHex(canvas);
      const compressedBytes = estimateBase64Bytes(base64);
      const clientCapturedAt = new Date().toISOString();

      // Immediately preserve the frame and display preview (never freeze shutter waiting for GPS!)
      const initialGps = gpsData;
      const capturedPhoto = {
        base64,
        mimeType: 'image/jpeg',
        previewUrl: dataUrl,
        originalBytes: compressedBytes,
        compressedBytes,
        imageWidth: width,
        imageHeight: height,
        perceptualHash,
        clientCapturedAt,
        gps: initialGps,
        captureSessionId: sessionData?.captureSessionId || null,
        captureSessionToken: sessionData?.captureSessionToken || null,
        evidenceSource: sessionState === 'offline' ? 'offline_live_camera' : 'live_camera_pwa',
      };

      // Stop live stream right after extracting frame to save battery & privacy
      stopStream();
      capturedAtMsRef.current = Date.now();
      setCaptured(capturedPhoto);
      setCameraState('captured');

      // Refresh GPS asynchronously in the background if missing or older than 12s at shutter time
      const gpsAgeMs = initialGps?.capturedAt ? (Date.now() - Date.parse(initialGps.capturedAt)) : Infinity;
      if (!initialGps?.ok || gpsAgeMs > 12_000) {
        requestFreshGpsFix({ timeoutMs: 4000, markRefreshing: true }).catch(() => {});
      }
    } catch (err) {
      setCaptureError(
        err?.message || (isHiRef.current ? 'फोटो कैप्चर नहीं हो सकी। पुनः प्रयास करें।' : 'Could not capture photo from camera. Please retry.')
      );
    } finally {
      captureLockRef.current = false;
      setCapturing(false);
    }
  };

  const handleRetake = () => {
    // Guard against rapid shutter double-tap immediately triggering Retake on the newly rendered button.
    if (Date.now() - capturedAtMsRef.current < 400) return;
    captureLockRef.current = false;
    setCaptured(null);
    setCaptureError('');
    setGpsRefreshing(false);
    startCamera(facingMode);
    requestFreshGpsFix({ timeoutMs: 10000 });
    if (sessionState !== 'ready' && sessionState !== 'offline') {
      requestCaptureSession({ force: true });
    }
  };

  const handleContinueOffline = () => {
    if (!captured || Date.now() - capturedAtMsRef.current < 400) return;
    stopStream();
    onConfirm({
      ...captured,
      gps: gpsData || captured.gps || null,
      captureSessionId: null,
      captureSessionToken: null,
      evidenceSource: 'offline_live_camera',
    });
    setTimeout(restoreFocus, 0);
  };

  const handleConfirm = () => {
    if (!captured || Date.now() - capturedAtMsRef.current < 400) return;
    stopStream();
    onConfirm({
      ...captured,
      gps: gpsData || captured.gps || null,
      captureSessionId: sessionData?.captureSessionId || captured.captureSessionId || null,
      captureSessionToken: sessionData?.captureSessionToken || captured.captureSessionToken || null,
    });
    setTimeout(restoreFocus, 0);
  };

  if (!open || typeof document === 'undefined') return null;

  const shutterDisabled = cameraState !== 'live' || !videoReady || capturing;

  return createPortal(
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="cwp-camera-dialog"
      className="cwp-camera-dialog fixed inset-0 m-0 h-dvh w-screen max-h-none max-w-none border-0 bg-black p-0 text-white select-none overflow-hidden overscroll-contain flex flex-col"
      onPointerDown={stopEventPropagation}
      onPointerUp={stopEventPropagation}
      onMouseDown={stopEventPropagation}
      onMouseUp={stopEventPropagation}
      onTouchStart={stopEventPropagation}
      onTouchEnd={stopEventPropagation}
      onClick={stopEventPropagation}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
      onPaste={(e) => e.preventDefault()}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-gradient-to-b from-black/90 to-black/40">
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
          className="shrink-0 w-10 h-10 rounded-full bg-white/15 active:bg-white/25 flex items-center justify-center touch-manipulation cursor-pointer"
        >
          <span className="material-symbols-outlined text-[22px]" aria-hidden="true">close</span>
        </button>
      </div>

      {/* Status Chips */}
      <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-black/40 text-[11px] font-semibold">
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
          <span className={`material-symbols-outlined text-[13px] ${gpsState === 'acquiring' ? 'animate-spin' : ''}`} aria-hidden="true">
            {gpsState === 'ready' ? 'my_location' : gpsState === 'error' ? 'location_off' : gpsState === 'acquiring' ? 'progress_activity' : 'location_searching'}
          </span>
          {gpsMessage || (isHi ? 'GPS जांच रहे हैं...' : 'Checking GPS...')}
        </span>

        {gpsState === 'error' && (
          <button
            type="button"
            onClick={async () => {
              if (isNativeAlertsAvailable()) {
                await requestNativeLocationPermission();
              }
              requestFreshGpsFix({ timeoutMs: 8000, markRefreshing: true });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/15 active:bg-white/25 border border-white/30 text-white touch-manipulation cursor-pointer"
          >
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">refresh</span>
            {isHi ? 'दोबारा लोकेशन लें' : lang === 'en' ? 'Retry location' : 'Dobara location lein'}
          </button>
        )}

        {gpsState === 'error' && isNativeAlertsAvailable() && (
          <button
            type="button"
            onClick={() => openDeviceLocationSettings()}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/25 active:bg-amber-500/40 border border-amber-300/50 text-amber-100 touch-manipulation cursor-pointer"
          >
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">location_on</span>
            {isHi ? 'GPS चालू करें' : lang === 'en' ? 'Turn on GPS' : 'GPS chalu karein'}
          </button>
        )}

        {gpsState === 'error' && isNativeAlertsAvailable() && (
          <button
            type="button"
            onClick={() => openDeviceAppSettings()}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-500/25 active:bg-sky-500/40 border border-sky-300/50 text-sky-100 touch-manipulation cursor-pointer"
          >
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">settings</span>
            {isHi ? 'सेटिंग्स खोलें' : lang === 'en' ? 'Open settings' : 'Settings kholein'}
          </button>
        )}

        {sessionState === 'ready' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200">
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">photo_camera</span>
            {isHi ? 'कैमरा फोटो के लिए तैयार है' : lang === 'en' ? 'Camera ready' : 'Camera photo lene ke liye taiyar hai'}
          </span>
        )}
        {sessionState === 'requesting' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200">
            <span className="material-symbols-outlined text-[13px] animate-spin" aria-hidden="true">progress_activity</span>
            {isHi ? 'कैमरा तैयार हो रहा है...' : lang === 'en' ? 'Preparing camera...' : 'Camera taiyar ho raha hai...'}
          </span>
        )}
        {sessionState === 'offline' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200">
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">cloud_off</span>
            {isHi ? 'इंटरनेट नहीं — फ़ोन में सेव होगा' : lang === 'en' ? 'Offline — will save on phone' : 'Internet nahi — phone mein save hoga'}
          </span>
        )}
        {sessionState === 'error' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-200">
            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">error</span>
            {isHi ? 'कनेक्शन दिक्कत — दोबारा कोशिश करें' : lang === 'en' ? 'Connection issue — retry' : 'Camera connect nahi hua — dobara try karein'}
          </span>
        )}
      </div>

      {/* Viewport */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-black overflow-hidden touch-none">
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
            onLoadedMetadata={checkVideoReadiness}
            onLoadedData={checkVideoReadiness}
            onCanPlay={checkVideoReadiness}
            onPlaying={checkVideoReadiness}
            onResize={checkVideoReadiness}
            className={`w-full h-full object-cover ${cameraState === 'live' ? 'opacity-100' : 'opacity-0'}`}
          />
        )}

        {(cameraState === 'starting' || (cameraState === 'live' && !videoReady)) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90">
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
                className="px-4 py-2.5 rounded-xl bg-white/15 text-white text-sm font-semibold touch-manipulation cursor-pointer"
              >
                {isHi ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  startCamera(facingMode);
                  requestFreshGpsFix({ timeoutMs: 10000 });
                  requestCaptureSession({ force: true });
                }}
                className="px-5 py-2.5 rounded-xl bg-sky-500 text-white text-sm font-semibold touch-manipulation cursor-pointer"
              >
                {isHi ? 'पुनः प्रयास करें' : 'Retry Camera'}
              </button>
            </div>
          </div>
        )}

        {captureError && cameraState === 'live' && (
          <div role="alert" className="absolute top-3 left-3 right-3 rounded-xl bg-rose-950/95 border border-rose-400/50 px-3 py-2 text-xs text-rose-100 flex items-center justify-between gap-2">
            <span>{captureError}</span>
            <button
              type="button"
              onClick={() => setCaptureError('')}
              aria-label={isHi ? 'बंद करें' : 'Dismiss error'}
              className="shrink-0 text-rose-200 font-bold px-1.5 py-0.5 touch-manipulation cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {sessionState === 'error' && sessionError && cameraState === 'live' && (
          <div className="absolute bottom-3 left-3 right-3 rounded-xl bg-rose-950/90 border border-rose-400/40 px-3 py-2 text-xs text-rose-100">
            {sessionError}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-gradient-to-t from-black/95 to-black/70">
        {cameraState === 'captured' ? (
          <div className="space-y-2.5">
            {sessionState === 'error' && (
              <div className="rounded-xl bg-rose-950/90 border border-rose-400/40 px-3 py-2.5 text-xs text-rose-100 space-y-2">
                <p className="font-medium leading-relaxed">{sessionError || (isHi ? 'कैमरा सेशन सत्यापित नहीं हो सका।' : 'Could not authorize capture session.')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => requestCaptureSession({ force: true })}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 active:bg-sky-600 text-white font-semibold touch-manipulation cursor-pointer"
                  >
                    {isHi ? 'सेशन पुनः प्रयास करें' : 'Retry Session'}
                  </button>
                  {sessionErrorKind === 'network' && (
                    <button
                      type="button"
                      onClick={handleContinueOffline}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 active:bg-amber-600 text-slate-950 font-semibold touch-manipulation cursor-pointer"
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
                className="flex-1 min-h-[48px] rounded-xl bg-white/15 active:bg-white/25 text-white text-sm font-bold inline-flex items-center justify-center gap-2 touch-manipulation cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">replay</span>
                {isHi ? 'दोबारा लें' : 'Retake Photo'}
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={sessionState === 'error' || sessionState === 'requesting' || gpsRefreshing}
                className="flex-1 min-h-[48px] rounded-xl bg-emerald-500 active:bg-emerald-600 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 touch-manipulation cursor-pointer"
              >
                <span className={`material-symbols-outlined text-[20px] ${(sessionState === 'requesting' || gpsRefreshing) ? 'animate-spin' : ''}`} aria-hidden="true">
                  {(sessionState === 'requesting' || gpsRefreshing) ? 'progress_activity' : 'check_circle'}
                </span>
                {gpsRefreshing
                  ? (isHi ? 'GPS सत्यापित...' : 'Verifying GPS...')
                  : sessionState === 'requesting'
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
              className="w-12 h-12 rounded-full bg-white/15 disabled:opacity-30 flex items-center justify-center touch-manipulation cursor-pointer"
            >
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                {torchOn ? 'flash_on' : 'flash_off'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleCapture}
              disabled={shutterDisabled}
              aria-label={isHi ? 'फोटो खींचें' : 'Capture live photo'}
              className="w-18 h-18 rounded-full border-4 border-white bg-white/20 active:bg-white/40 disabled:opacity-40 flex items-center justify-center transition-transform active:scale-95 touch-manipulation cursor-pointer"
            >
              <span className="w-13 h-13 rounded-full bg-white block" />
            </button>

            <button
              type="button"
              onClick={toggleCamera}
              disabled={!hasMultipleCameras || cameraState !== 'live'}
              aria-label={isHi ? 'कैमरा बदलें' : 'Switch camera'}
              className="w-12 h-12 rounded-full bg-white/15 disabled:opacity-30 flex items-center justify-center touch-manipulation cursor-pointer"
            >
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">cameraswitch</span>
            </button>
          </div>
        )}
      </div>
    </dialog>,
    document.body
  );
}
