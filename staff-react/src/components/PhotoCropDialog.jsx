import React, { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from './ui';

/**
 * Interactive 1:1 square Canvas crop & preview dialog for Staff profile photos.
 * Supports camera capture or gallery selection, zoom, and pan.
 * @param {{ open: boolean, onClose: () => void, onSave: (out: { base64: string, mimeType: string, previewUrl: string }) => void, saving?: boolean, title?: string, subtitle?: string, labels?: Record<string, string> }} props
 */
export function PhotoCropDialog({
  open,
  onClose,
  onSave,
  saving = false,
  title = 'Update Profile Photo',
  subtitle = 'Select from camera or gallery, crop, and preview',
  labels = {},
}) {
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const previewCanvasRef = useRef(null);

  const [imgEl, setImgEl] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [dragState, setDragState] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      setImgEl(null);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setError('');
    }
  }, [open]);

  function handleFile(file) {
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        setImgEl(img);
        setZoom(1);
        setOffsetX(0);
        setOffsetY(0);
      };
      img.onerror = () => setError(labels.decodeError || 'Unable to decode selected image.');
      img.src = String(reader.result || '');
    };
    reader.onerror = () => setError(labels.readError || 'Unable to read selected image.');
    reader.readAsDataURL(file);
  }

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !imgEl) return;
    const size = 240;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, size, size);

    const baseScale = Math.max(size / imgEl.naturalWidth, size / imgEl.naturalHeight);
    const scale = baseScale * zoom;
    const drawW = imgEl.naturalWidth * scale;
    const drawH = imgEl.naturalHeight * scale;
    const dx = (size - drawW) / 2 + offsetX;
    const dy = (size - drawH) / 2 + offsetY;
    ctx.drawImage(imgEl, dx, dy, drawW, drawH);
  }, [imgEl, zoom, offsetX, offsetY]);

  function exportCroppedJpeg() {
    if (!imgEl) return null;
    const outSize = 512;
    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const previewSize = 240;
    const ratio = outSize / previewSize;
    const baseScale = Math.max(outSize / imgEl.naturalWidth, outSize / imgEl.naturalHeight);
    const scale = baseScale * zoom;
    const drawW = imgEl.naturalWidth * scale;
    const drawH = imgEl.naturalHeight * scale;
    const dx = (outSize - drawW) / 2 + offsetX * ratio;
    const dy = (outSize - drawH) / 2 + offsetY * ratio;
    ctx.drawImage(imgEl, dx, dy, drawW, drawH);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64 = dataUrl.split(',')[1] || '';
    return { base64, mimeType: 'image/jpeg', previewUrl: dataUrl };
  }

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose()}
      title={title}
      subtitle={subtitle}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" size="md" className="flex-1" disabled={saving} onClick={onClose}>
            {labels.cancel || 'Cancel'}
          </Button>
          <Button
            variant="primary"
            size="md"
            className="flex-1"
            loading={saving}
            disabled={!imgEl}
            onClick={() => {
              const out = exportCroppedJpeg();
              if (!out || !out.base64) {
                setError(labels.exportError || 'Could not process cropped photo.');
                return;
              }
              onSave(out);
            }}
          >
            {labels.save || 'Save Photo'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && (
          <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        )}

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="user"
          className="hidden"
          onChange={(e) => {
            handleFile(e.target.files?.[0] || null);
            e.target.value = '';
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleFile(e.target.files?.[0] || null);
            e.target.value = '';
          }}
        />

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon="photo_camera"
            onClick={() => cameraInputRef.current?.click()}
          >
            {labels.camera || 'Camera'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon="photo_library"
            onClick={() => galleryInputRef.current?.click()}
          >
            {labels.gallery || 'Gallery'}
          </Button>
        </div>

        {imgEl ? (
          <div className="space-y-3">
            <div className="flex justify-center">
              <canvas
                ref={previewCanvasRef}
                width={240}
                height={240}
                className="w-60 h-60 rounded-full border-2 border-slate-300 shadow-inner touch-none cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  setDragState({ x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY });
                }}
                onPointerMove={(e) => {
                  if (!dragState) return;
                  setOffsetX(dragState.ox + (e.clientX - dragState.x));
                  setOffsetY(dragState.oy + (e.clientY - dragState.y));
                }}
                onPointerUp={() => setDragState(null)}
                onPointerCancel={() => setDragState(null)}
              />
            </div>
            <label className="block text-xs text-slate-600">
              <span>{labels.zoom || 'Zoom'}: {zoom.toFixed(1)}x</span>
              <input
                type="range"
                min="1"
                max="3"
                step="0.1"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full mt-1"
              />
            </label>
          </div>
        ) : (
          <div className="h-40 rounded-2xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-xs text-slate-500 text-center px-4">
            {labels.emptyHint || 'Choose Camera or Gallery to crop and preview your profile photo.'}
          </div>
        )}
      </div>
    </Dialog>
  );
}
