"use client";

import { useRef, useState } from "react";
import { ImageIcon, Loader2, X } from "lucide-react";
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

/** Signature uploader: stores sanitized PNG on private server disk (never data URLs or ImageKit). */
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
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");

    const allowedMime = ["image/png", "image/jpeg", "image/webp"];
    if (file.type && !allowedMime.includes(file.type)) {
      setError("Only PNG, JPG or WebP images are allowed");
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (file.size > maxSizeMB * 1024 * 1024) {
      setError(`File must be under ${maxSizeMB}MB`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    setUploading(true);
    try {
      const url = await uploadFileToServer(file, "signatures", "signature");
      await onChange(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className={cn("space-y-2", className)}>
      {value ? (
        <div className="relative overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700">
          <img src={value} alt="Signature" className="h-full w-full object-contain bg-white p-2 dark:bg-gray-950" />
          {!disabled && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => { onChange(""); onRemove?.(); }}
              className="absolute right-2 top-2 rounded-full bg-black/50 p-1 text-white hover:bg-black/70 disabled:opacity-50"
              aria-label="Remove signature"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ) : (
        <label className={cn(
          "flex h-40 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 transition-colors hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800/50 dark:hover:bg-gray-800",
          (disabled || uploading) && "cursor-not-allowed opacity-50",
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
              <span className="text-xs text-gray-400">PNG/JPG/WebP, max {maxSizeMB}MB (stored securely)</span>
            </div>
          )}
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleUpload} disabled={disabled || uploading} />
        </label>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
