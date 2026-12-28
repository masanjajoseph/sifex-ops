'use client';

import { useState, useRef } from 'react';
import { X, ImageIcon, Loader2 } from 'lucide-react';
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
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const ratioClass = aspectRatio === 'square' ? 'aspect-square' : aspectRatio === '4:3' ? 'aspect-[4/3]' : aspectRatio === '16:9' ? 'aspect-video' : '';

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');

    const allowedMime = ['image/png', 'image/jpeg', 'image/webp'];
    if (file.type && !allowedMime.includes(file.type)) {
      setError('Only PNG, JPG or WebP images are allowed');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (file.size > maxSizeMB * 1024 * 1024) {
      setError(`File must be under ${maxSizeMB}MB`);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    setUploading(true);
    try {
      const kind = folder === 'avatars' ? 'avatar' : 'image';
      const url = await uploadFileToServer(file, folder, kind);
      await onChange(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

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
      {value ? (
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
      ) : (
        <label className={cn(
          'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 transition-colors hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800/50 dark:hover:bg-gray-800',
          ratioClass || 'h-40',
          (disabled || uploading) && 'cursor-not-allowed opacity-50',
          previewClassName,
        )}>
          {uploading ? (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
              <span className="text-sm text-gray-500">Uploading...</span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <ImageIcon className="h-8 w-8 text-gray-400" />
              <span className="text-sm font-medium text-gray-500 dark:text-gray-400">{placeholder}</span>
              <span className="text-xs text-gray-400">PNG/JPG/WebP &bull; Max {maxSizeMB}MB</span>
            </div>
          )}
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleUpload} disabled={disabled || uploading} />
        </label>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
