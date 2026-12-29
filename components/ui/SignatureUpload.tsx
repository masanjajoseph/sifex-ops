"use client";

import { useRef, useState } from "react";
import { Camera, Loader2, Upload, X } from "lucide-react";
import { ImageCropDialog } from "@/components/ui/ImageCropDialog";
import { SIGNATURE_STANDARD } from "@/lib/signature-standard";
import { TRANSPARENT_CHECKERBOARD } from "@/lib/signature-bg";
import { cn } from "@/lib/utils";
import { uploadFileToServer } from "@/lib/upload-client";

interface SignatureUploadProps {
  value: string;
  onChange: (url: string) => void | Promise<void>;
  onRemove?: () => void;
  maxSizeMB?: number;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}

const ALLOWED_MIME = ["image/png", "image/jpeg", "image/webp"];
const ALLOWED_EXT = /\.(png|jpe?g|webp)$/i;

/** Signature uploader: camera or file -> crop -> sanitized PNG on private server disk. */
export function SignatureUpload({
  value,
  onChange,
  onRemove,
  maxSizeMB = 10,
  disabled = false,
  className,
  placeholder = "Upload Signature",
}: SignatureUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function resetInputs() {
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function selectFile(file: File | undefined | null) {
    if (!file || disabled || uploading) return;
    setError("");
    const allowed =
      ALLOWED_MIME.includes(file.type) ||
      (!file.type && ALLOWED_EXT.test(file.name));
    if (!allowed) {
      setError("Only PNG, JPG or WebP images are allowed");
      resetInputs();
      return;
    }
    if (file.size === 0) {
      setError("The selected file is empty");
      resetInputs();
      return;
    }
    if (file.size > maxSizeMB * 1024 * 1024) {
      setError(`File must be under ${maxSizeMB}MB`);
      resetInputs();
      return;
    }
    setPendingFile(file);
    setCropOpen(true);
  }

  function cancelCrop() {
    if (uploading) return;
    setCropOpen(false);
    setPendingFile(null);
    setError("");
    resetInputs();
  }

  async function uploadSelected(file: File) {
    setUploading(true);
    try {
      const url = await uploadFileToServer(file, "signatures", "signature");
      await onChange(url);
      setCropOpen(false);
      setPendingFile(null);
    } finally {
      setUploading(false);
      resetInputs();
    }
  }

  const openCamera = () => cameraInputRef.current?.click();
  const openPicker = () => fileInputRef.current?.click();

  return (
    <div className={cn("space-y-2", className)}>
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => selectFile(e.target.files?.[0])}
        disabled={disabled || uploading}
        aria-label="Take signature photo with camera"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => selectFile(e.target.files?.[0])}
        disabled={disabled || uploading}
        aria-label="Choose signature image"
      />

      {value ? (
        <div className="space-y-2">
          <div
            className="relative overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700"
            style={{ background: TRANSPARENT_CHECKERBOARD }}
          >
            <img
              src={value}
              alt="Signature"
              className="mx-auto aspect-[5/2] w-full object-contain"
            />
            {!disabled && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  onChange("");
                  onRemove?.();
                }}
                className="absolute right-2 top-2 rounded-full bg-black/50 p-1 text-white hover:bg-black/70 disabled:opacity-50"
                aria-label="Remove signature"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {!disabled && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={openCamera}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                <Camera className="h-3.5 w-3.5" />
                Retake Photo
              </button>
              <button
                type="button"
                onClick={openPicker}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Replace Image
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled && !uploading) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            selectFile(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            "flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 px-4 py-5 text-center transition-colors dark:border-gray-600 dark:bg-gray-800/50",
            dragging && "border-primary bg-primary/5",
            (disabled || uploading) && "opacity-50",
          )}
        >
          {uploading ? (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
              <span className="text-sm text-gray-500">Uploading...</span>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center gap-1">
                <Camera className="mb-1 h-7 w-7 text-gray-400" />
                <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{placeholder}</span>
                <span className="text-xs text-gray-400">
                  Crop to the standard {SIGNATURE_STANDARD.width} × {SIGNATURE_STANDARD.height} px (5:2) signing size
                </span>
                <span className="text-xs text-gray-400">
                  Remove paper background automatically · PNG/JPG/WebP, max {maxSizeMB}MB
                </span>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={openCamera}
                  disabled={disabled}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Take Photo
                </button>
                <button
                  type="button"
                  onClick={openPicker}
                  disabled={disabled}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Choose Image
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}

      <ImageCropDialog
        open={cropOpen}
        file={pendingFile}
        busy={uploading}
        title="Crop your signature"
        description="Frame only your signature — it is standardised to fit the signing slots on vouchers and documents."
        defaultAspect={SIGNATURE_STANDARD.aspect}
        aspectOptions={[SIGNATURE_STANDARD.aspect]}
        standardSize={SIGNATURE_STANDARD}
        standardLabel={`${SIGNATURE_STANDARD.width} × ${SIGNATURE_STANDARD.height} px · ${SIGNATURE_STANDARD.aspect}`}
        removeBackground
        defaultRemoveBackground
        outputFileName="signature.png"
        onCancel={cancelCrop}
        onCrop={uploadSelected}
        onUseOriginal={() => undefined}
      />
    </div>
  );
}
