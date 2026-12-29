'use client';

import { useRef, useState } from 'react';
import { Camera, ImageIcon, Loader2, Upload, X } from 'lucide-react';
import { ImageCropDialog, type CropAspect } from '@/components/ui/ImageCropDialog';
import { cn } from '@/lib/utils';
import { uploadFileToServer } from '@/lib/upload-client';

interface ImageUploadProps {
  value: string;
  onChange: (url: string) => void | Promise<void>;
  onRemove?: () => void;
  folder?: string;
  aspectRatio?: 'square' | '4:3' | '16:9' | 'free';
  maxSizeMB?: number;
  disabled?: boolean;
  className?: string;
  previewClassName?: string;
  placeholder?: string;
}

const ALLOWED_MIME = ['image/png', 'image/jpeg', 'image/webp'];
const ALLOWED_EXT = /\.(png|jpe?g|webp)$/i;

function cropConfig(aspectRatio: ImageUploadProps['aspectRatio']): {
  defaultAspect: CropAspect;
  options: CropAspect[];
} {
  switch (aspectRatio) {
    case 'square':
      return { defaultAspect: '1:1', options: ['1:1', '4:3', 'free'] };
    case '4:3':
      return { defaultAspect: '4:3', options: ['4:3', '1:1', 'free'] };
    case '16:9':
      return { defaultAspect: '16:9', options: ['16:9', '4:3', 'free'] };
    default:
      return { defaultAspect: 'free', options: ['free', '1:1', '4:3', '16:9'] };
  }
}

export function ImageUpload({
  value,
  onChange,
  onRemove,
  folder = 'images',
  aspectRatio = 'free',
  maxSizeMB = 10,
  disabled = false,
  className,
  previewClassName,
  placeholder = 'Upload Image',
}: ImageUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const ratioClass = aspectRatio === 'square' ? 'aspect-square' : aspectRatio === '4:3' ? 'aspect-[4/3]' : aspectRatio === '16:9' ? 'aspect-video' : '';
  const crop = cropConfig(aspectRatio);

  function resetInputs() {
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function selectFile(file: File | undefined | null) {
    if (!file || disabled || uploading) return;
    setError('');
    const allowed = ALLOWED_MIME.includes(file.type) || (!file.type && ALLOWED_EXT.test(file.name));
    if (!allowed) {
      setError('Only PNG, JPG or WebP images are allowed');
      resetInputs();
      return;
    }
    if (file.size === 0) {
      setError('The selected file is empty');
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
    setError('');
    resetInputs();
  }

  async function uploadSelected(file: File) {
    setUploading(true);
    try {
      const kind = folder === 'avatars' ? 'avatar' : 'image';
      const url = await uploadFileToServer(file, folder, kind);
      await onChange(url);
      setCropOpen(false);
      setPendingFile(null);
    } finally {
      setUploading(false);
      resetInputs();
    }
  }

  const handleRemove = async () => {
    setError('');
    try {
      await onChange('');
      onRemove?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove image');
    }
  };

  return (
    <div className={cn('space-y-2', className)}>
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => selectFile(e.target.files?.[0])}
        disabled={disabled || uploading}
        aria-label="Take photo with camera"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => selectFile(e.target.files?.[0])}
        disabled={disabled || uploading}
        aria-label="Choose image"
      />

      {value ? (
        <div className="space-y-2">
          <div className={cn('relative overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700', ratioClass, previewClassName)}>
            <img src={value} alt="Uploaded" className="h-full w-full object-cover" />
            {!disabled && (
              <button
                type="button"
                onClick={handleRemove}
                disabled={uploading}
                className="absolute right-2 top-2 rounded-full bg-black/50 p-1 text-white hover:bg-black/70 disabled:opacity-50"
                aria-label="Remove image"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {!disabled && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                <Camera className="h-3.5 w-3.5" />
                Take Photo
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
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
            'flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 px-4 py-5 text-center transition-colors hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800/50 dark:hover:bg-gray-800',
            ratioClass || 'h-40',
            dragging && 'border-primary bg-primary/5',
            (disabled || uploading) && 'cursor-not-allowed opacity-50',
            previewClassName,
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
                <ImageIcon className="h-8 w-8 text-gray-400" />
                <span className="text-sm font-medium text-gray-500 dark:text-gray-400">{placeholder}</span>
                <span className="text-xs text-gray-400">Take a photo or choose a file — you can crop it before saving</span>
                <span className="text-xs text-gray-400">PNG/JPG/WebP &bull; Max {maxSizeMB}MB</span>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={disabled}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Take Photo
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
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
        title="Crop image"
        defaultAspect={crop.defaultAspect}
        aspectOptions={crop.options}
        onCancel={cancelCrop}
        onCrop={uploadSelected}
        onUseOriginal={() => {
          if (pendingFile) return uploadSelected(pendingFile);
        }}
      />
    </div>
  );
}
