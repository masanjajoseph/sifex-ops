'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ImageIcon,
  Loader2,
  Save,
  ShieldCheck,
  Stamp,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ImageCropDialog } from '@/components/ui/ImageCropDialog';
import { cn } from '@/lib/utils';

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 10 * 1024 * 1024;

const checkerboardStyle = {
  backgroundColor: '#ffffff',
  backgroundImage:
    'linear-gradient(45deg,#e5e7eb 25%,transparent 25%),linear-gradient(-45deg,#e5e7eb 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e5e7eb 75%),linear-gradient(-45deg,transparent 75%,#e5e7eb 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function PaymentSeal() {
  const [savedImage, setSavedImage] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewDims, setPreviewDims] = useState<{ w: number; h: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef('');

  function setLocalPreview(url: string) {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = '';
    }
    if (url) objectUrlRef.current = url;
    setPreviewUrl(url);
  }

  useEffect(() => {
    let live = true;
    fetch('/api/settings/seal', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        setSavedImage(d.image || '');
      })
      .catch(() => {
        if (live) setError('Unable to load the current stamp.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  function chooseFile(file: File | undefined | null) {
    if (!file || busy) return;
    setNotice('');
    setConfirmRemove(false);
    const looksAllowed =
      ALLOWED_TYPES.includes(file.type) ||
      (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name));
    if (!looksAllowed) {
      setError('Only PNG, JPG or WebP images are allowed (SVG is not supported).');
      return;
    }
    if (file.size === 0) {
      setError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Stamp image must be smaller than 10 MB.');
      return;
    }
    setError('');
    setCropFile(file);
    setCropOpen(true);
  }

  function applySelectedImage(file: File) {
    setPreviewDims(null);
    setPendingFile(file);
    setLocalPreview(URL.createObjectURL(file));
    setCropFile(null);
    setCropOpen(false);
    setConfirmRemove(false);
    if (inputRef.current) inputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  function cancelCrop() {
    setCropOpen(false);
    setCropFile(null);
    if (inputRef.current) inputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  function clearSelection() {
    setPendingFile(null);
    setPreviewDims(null);
    setLocalPreview('');
    setConfirmRemove(false);
    if (inputRef.current) inputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingFile || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const fd = new FormData();
      fd.append('image', pendingFile);
      const r = await fetch('/api/settings/seal', { method: 'PUT', body: fd });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d?.image) {
        throw new Error(d?.error || 'Could not save stamp. Please try another image.');
      }
      setSavedImage(d.image);
      clearSelection();
      setNotice('Stamp saved. Signed vouchers retain their original stamp.');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Failed to save stamp.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fetch('/api/settings/seal', { method: 'DELETE' });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'Could not remove stamp.');
      clearSelection();
      setSavedImage('');
      setNotice('Company stamp removed. Previously signed vouchers are unchanged.');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Failed to remove stamp.');
      setConfirmRemove(false);
    } finally {
      setBusy(false);
    }
  }

  const shownSrc = previewUrl || savedImage;

  return (
    <form
      onSubmit={handleSave}
      className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900"
    >
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Stamp className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
              Company stamp · Staff payments
            </h3>
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Applied to staff payment vouchers after executive and accountant signatures.
            </p>
          </div>
        </div>
        {loading ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-500 dark:bg-gray-800">
            <Loader2 className="h-3 w-3 animate-spin" /> Loading
          </span>
        ) : savedImage ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-[11px] font-medium text-green-700 dark:bg-green-950/40 dark:text-green-400">
            <span className="h-1.5 w-1.5 rounded-full bg-green-500" /> Stamp active
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Not configured
          </span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-[150px_1fr]">
        <div className="flex flex-col items-center gap-1.5">
          <div
            className="relative flex h-36 w-36 items-center justify-center overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700"
            style={checkerboardStyle}
          >
            {shownSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={shownSrc}
                alt="Company stamp preview"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setPreviewDims({ w: img.naturalWidth, h: img.naturalHeight });
                }}
                className="max-h-32 max-w-32 object-contain"
              />
            ) : (
              <div className="px-2 text-center text-[11px] text-gray-400">
                <ImageIcon className="mx-auto mb-1 h-6 w-6 opacity-60" />
                No stamp
              </div>
            )}
            {(busy || loading) && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/70 dark:bg-gray-900/70">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            )}
          </div>
          <span
            className={cn(
              'text-[11px] font-medium',
              pendingFile
                ? 'text-blue-600 dark:text-blue-400'
                : savedImage
                  ? 'text-gray-500 dark:text-gray-400'
                  : 'text-gray-400',
            )}
          >
            {pendingFile ? 'New preview (unsaved)' : savedImage ? 'Current stamp' : 'Preview'}
          </span>
          {previewDims && (
            <span className="text-[10px] text-gray-400">
              {previewDims.w} x {previewDims.h} px
            </span>
          )}
        </div>

        <div className="space-y-2.5">
          <div
            role="button"
            tabIndex={0}
            aria-label="Upload company stamp"
            onClick={() => !busy && inputRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !busy) {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!busy) chooseFile(e.dataTransfer.files?.[0]);
            }}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              dragging
                ? 'border-primary bg-primary/5'
                : 'border-gray-300 bg-gray-50/70 hover:border-primary/50 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800/40 dark:hover:bg-gray-800/70',
              busy && 'pointer-events-none opacity-60',
            )}
          >
            <UploadCloud
              className={cn('mb-2 h-7 w-7', dragging ? 'text-primary' : 'text-gray-400')}
            />
            <p className="text-xs font-medium text-gray-800 dark:text-gray-200">
              {pendingFile
                ? 'Click or drop to choose a different image'
                : savedImage
                  ? 'Drop a new stamp here or click to replace'
                  : 'Drop your stamp image here or click to browse'}
            </p>
            <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
              PNG, JPG or WebP (no SVG) · Max 10 MB
            </p>
            <p className="mt-0.5 text-[11px] text-gray-400">
              Crop before saving · Automatically resized to max 440 x 440 PNG
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!busy) cameraInputRef.current?.click();
              }}
              disabled={busy}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-[11px] font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
            >
              <Camera className="h-3.5 w-3.5" />
              Take Photo
            </button>
            <input
              ref={cameraInputRef}
              name="cameraImage"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              capture="environment"
              aria-label="Take stamp photo with camera"
              className="sr-only"
              onChange={(e) => {
                chooseFile(e.target.files?.[0]);
                e.target.value = '';
              }}
              disabled={busy}
            />
            <input
              ref={inputRef}
              name="image"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Stamp image file"
              className="sr-only"
              onChange={(e) => {
                chooseFile(e.target.files?.[0]);
                e.target.value = '';
              }}
              disabled={busy}
            />
          </div>

          {pendingFile && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
              <span className="truncate font-medium text-gray-700 dark:text-gray-200">
                {pendingFile.name}{' '}
                <span className="font-normal text-gray-500">({formatBytes(pendingFile.size)})</span>
              </span>
              <button
                type="button"
                onClick={clearSelection}
                disabled={busy}
                aria-label="Clear selected stamp"
                className="shrink-0 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mt-4 flex items-start justify-between gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-700 dark:border-green-900/50 dark:bg-green-950/30 dark:text-green-400"
        >
          <span className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice('')}
            aria-label="Dismiss message"
            className="opacity-60 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={busy || !pendingFile || loading}>
            {busy && pendingFile ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Save className="mr-1 h-3 w-3" />
            )}
            {busy && pendingFile ? 'Saving...' : savedImage ? 'Save new stamp' : 'Save stamp'}
          </Button>
          {pendingFile && (
            <Button type="button" size="sm" variant="ghost" onClick={clearSelection} disabled={busy}>
              Cancel
            </Button>
          )}
          {!pendingFile && savedImage && !confirmRemove && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
            >
              <UploadCloud className="mr-1 h-3 w-3" />
              Replace
            </Button>
          )}
        </div>

        {!pendingFile && savedImage && (
          confirmRemove ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-red-600 dark:text-red-400">Remove current stamp?</span>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={handleRemove}
                disabled={busy}
              >
                {busy ? 'Removing...' : 'Confirm'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirmRemove(false)}
                disabled={busy}
              >
                Keep
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/30"
              onClick={() => setConfirmRemove(true)}
              disabled={busy}
            >
              <Trash2 className="mr-1 h-3 w-3" />
              Remove
            </Button>
          )
        )}
      </div>

      <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-gray-500 dark:text-gray-400">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-600" />
        <span>
          Stored privately on the SIFEX server. Replacing or removing this stamp never alters vouchers
          that were already signed.
        </span>
      </p>

      <ImageCropDialog
        open={cropOpen}
        file={cropFile}
        busy={busy}
        title="Crop company stamp"
        defaultAspect="1:1"
        aspectOptions={['1:1', 'free', '4:3']}
        outputFileName="stamp.png"
        onCancel={cancelCrop}
        onCrop={applySelectedImage}
        onUseOriginal={() => {
          if (cropFile) applySelectedImage(cropFile);
        }}
      />
    </form>
  );
}
