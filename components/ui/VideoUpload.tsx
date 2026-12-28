'use client';

import { useState, useRef } from 'react';
import { X, Video, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { uploadFileToServer } from '@/lib/upload-client';

interface VideoUploadProps {
  value: string;
  onChange: (url: string) => void | Promise<void>;
  onRemove?: () => void;
  folder?: string;
  maxSizeMB?: number;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}

export function VideoUpload({
  value,
  onChange,
  onRemove,
  folder = 'videos',
  maxSizeMB = 100,
  disabled = false,
  className,
  placeholder = 'Upload Video',
}: VideoUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');

    if (file.type && !['video/mp4', 'video/webm'].includes(file.type)) {
      setError('Only MP4 or WebM videos are allowed');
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
      const url = await uploadFileToServer(file, folder || 'videos', 'video');
      await onChange(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className={cn('space-y-2', className)}>
      {value ? (
        <div className="relative overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700">
          <video src={value} controls className="w-full max-h-64 rounded-lg bg-black" />
          {!disabled && (
            <button
              type="button"
              onClick={() => { onChange(''); onRemove?.(); }}
              className="absolute right-2 top-2 rounded-full bg-black/50 p-1 text-white hover:bg-black/70"
              aria-label="Remove video"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ) : (
        <label className={cn(
          'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 transition-colors hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800/50 dark:hover:bg-gray-800',
          'h-40',
          (disabled || uploading) && 'cursor-not-allowed opacity-50',
        )}>
          {uploading ? (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
              <span className="text-sm text-gray-500">Uploading...</span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <Video className="h-8 w-8 text-gray-400" />
              <span className="text-sm font-medium text-gray-500 dark:text-gray-400">{placeholder}</span>
              <span className="text-xs text-gray-400">MP4 / WebM &bull; Max {maxSizeMB}MB</span>
            </div>
          )}
          <input ref={inputRef} type="file" accept="video/mp4,video/webm" className="hidden" onChange={handleUpload} disabled={disabled || uploading} />
        </label>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
