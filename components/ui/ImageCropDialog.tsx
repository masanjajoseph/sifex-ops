"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Crop, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Rect = { x: number; y: number; w: number; h: number };
type DragMode = "move" | "nw" | "ne" | "sw" | "se";
export type CropAspect = "free" | "2:1" | "1:1" | "4:3" | "16:9";

const MIN_CROP_SIZE = 32;
const MAX_CANVAS_EDGE = 1600;
const ASPECT_VALUES: Record<CropAspect, number | null> = {
  free: null,
  "2:1": 2,
  "1:1": 1,
  "4:3": 4 / 3,
  "16:9": 16 / 9,
};
const ASPECT_LABELS: Record<CropAspect, string> = {
  free: "Free",
  "2:1": "2:1",
  "1:1": "1:1",
  "4:3": "4:3",
  "16:9": "16:9",
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function initialRect(width: number, height: number, aspect: CropAspect): Rect {
  const maxW = width * 0.86;
  const maxH = height * 0.72;
  const ratio = ASPECT_VALUES[aspect];
  let w = maxW;
  let h = ratio ? w / ratio : maxH;
  if (ratio && h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  w = clamp(w, Math.min(MIN_CROP_SIZE, width), width);
  h = clamp(h, Math.min(MIN_CROP_SIZE, height), height);
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

interface ImageCropDialogProps {
  open: boolean;
  file: File | null;
  busy?: boolean;
  title?: string;
  defaultAspect?: CropAspect;
  aspectOptions?: CropAspect[];
  outputFileName?: string;
  onCancel: () => void;
  onCrop: (croppedFile: File) => void | Promise<void>;
  onUseOriginal?: () => void | Promise<void>;
}

/** Interactive image cropper: drag the selection or its corners, then export a PNG/JPEG for upload. */
export function ImageCropDialog({
  open,
  file,
  busy = false,
  title = "Crop image",
  defaultAspect = "free",
  aspectOptions = ["free", "1:1", "4:3", "16:9"],
  outputFileName = "cropped.png",
  onCancel,
  onCrop,
  onUseOriginal,
}: ImageCropDialogProps) {
  const [sourceUrl, setSourceUrl] = useState("");
  const [display, setDisplay] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [rect, setRect] = useState<Rect | null>(null);
  const [aspect, setAspect] = useState<CropAspect>(defaultAspect);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");

  const imgRef = useRef<HTMLImageElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const displayRef = useRef({ w: 0, h: 0 });
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startRect: Rect;
  } | null>(null);

  useEffect(() => {
    displayRef.current = { w: 0, h: 0 };
    if (!file) {
      setSourceUrl("");
      setDisplay({ w: 0, h: 0 });
      setNatural({ w: 0, h: 0 });
      setRect(null);
      setError("");
      return;
    }
    const url = URL.createObjectURL(file);
    setSourceUrl(url);
    setDisplay({ w: 0, h: 0 });
    setNatural({ w: 0, h: 0 });
    setRect(null);
    setAspect(aspectOptions.includes(defaultAspect) ? defaultAspect : (aspectOptions[0] ?? "free"));
    setError("");
    return () => URL.revokeObjectURL(url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const resetCrop = useCallback(
    (w: number, h: number, nextAspect: CropAspect = aspect) => {
      if (w > 0 && h > 0) setRect(initialRect(w, h, nextAspect));
    },
    [aspect],
  );

  const handleImageLoad = () => {
    const img = imgRef.current;
    if (!img) return;
    const bounds = img.getBoundingClientRect();
    const w = Math.round(bounds.width);
    const h = Math.round(bounds.height);
    displayRef.current = { w, h };
    setDisplay({ w, h });
    setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    resetCrop(w, h);
  };

  // Keep the crop box proportional if the viewport / image display size changes.
  useEffect(() => {
    const img = imgRef.current;
    if (!img || !sourceUrl) return;
    const observer = new ResizeObserver((entries) => {
      const bounds = entries[0]?.contentRect;
      if (!bounds || bounds.width < 1 || bounds.height < 1) return;
      const w = Math.round(bounds.width);
      const h = Math.round(bounds.height);
      const prev = displayRef.current;
      if (prev.w > 0 && prev.h > 0 && (prev.w !== w || prev.h !== h)) {
        const sx = w / prev.w;
        const sy = h / prev.h;
        setRect((current) =>
          current
            ? {
                x: current.x * sx,
                y: current.y * sy,
                w: current.w * sx,
                h: current.h * sy,
              }
            : null,
        );
      }
      displayRef.current = { w, h };
      setDisplay({ w, h });
    });
    observer.observe(img);
    return () => observer.disconnect();
  }, [sourceUrl]);

  function startDrag(e: React.PointerEvent<HTMLElement>, mode: DragMode) {
    if (!rect) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      overlayRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is best-effort; move events still work on the overlay.
    }
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startRect: rect,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || display.w === 0 || display.h === 0) return;
    const s = drag.startRect;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const ratio = ASPECT_VALUES[aspect];

    if (drag.mode === "move") {
      setRect({
        ...s,
        x: clamp(s.x + dx, 0, display.w - s.w),
        y: clamp(s.y + dy, 0, display.h - s.h),
      });
      return;
    }

    const isWest = drag.mode.includes("w");
    const isNorth = drag.mode.includes("n");
    const minW = Math.min(MIN_CROP_SIZE, display.w);
    const minH = Math.min(MIN_CROP_SIZE, display.h);
    const right = isWest ? s.x + s.w : clamp(s.x + s.w + dx, s.x + minW, display.w);
    const bottom = isNorth ? s.y + s.h : clamp(s.y + s.h + dy, s.y + minH, display.h);
    let left = isWest ? clamp(s.x + dx, 0, right - minW) : s.x;
    let top = isNorth ? clamp(s.y + dy, 0, bottom - minH) : s.y;
    let w = right - left;
    let h = bottom - top;

    if (ratio) {
      const maxW = isWest ? s.x + s.w : display.w - s.x;
      const maxH = isNorth ? s.y + s.h : display.h - s.y;
      w = clamp(w, minW, Math.min(maxW, maxH * ratio));
      h = w / ratio;
      left = isWest ? s.x + s.w - w : s.x;
      top = isNorth ? s.y + s.h - h : s.y;
    }

    setRect({ x: left, y: top, w, h });
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    try {
      overlayRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
  }

  async function handleConfirm() {
    const img = imgRef.current;
    if (!img || !rect || natural.w === 0 || display.w === 0) return;
    setProcessing(true);
    setError("");
    try {
      const scaleX = natural.w / display.w;
      const scaleY = natural.h / display.h;
      const sx = clamp(rect.x * scaleX, 0, natural.w - 1);
      const sy = clamp(rect.y * scaleY, 0, natural.h - 1);
      const sw = clamp(rect.w * scaleX, 1, natural.w - sx);
      const sh = clamp(rect.h * scaleY, 1, natural.h - sy);
      const downscale = Math.min(1, MAX_CANVAS_EDGE / Math.max(sw, sh));

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(sw * downscale));
      canvas.height = Math.max(1, Math.round(sh * downscale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not process the image");
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error("Could not crop the image"))),
          "image/png",
        );
      });
      await onCrop(new File([blob], outputFileName, { type: "image/png" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not crop the image");
    } finally {
      setProcessing(false);
    }
  }

  function chooseAspect(next: CropAspect) {
    setAspect(next);
    resetCrop(display.w, display.h, next);
  }

  const locked = busy || processing;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !locked && onCancel()}>
      <DialogContent className="max-w-2xl" aria-describedby="crop-description">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <Crop className="h-5 w-5" />
            {title}
          </DialogTitle>
          <DialogDescription id="crop-description">
            Drag the box to frame your image, or pull a corner to resize.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-3">
          {sourceUrl ? (
            <div className="relative inline-block max-w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={imgRef}
                src={sourceUrl}
                alt="Signature to crop"
                onLoad={handleImageLoad}
                draggable={false}
                className="block max-h-[55vh] max-w-full select-none"
              />
              {rect && display.w > 0 && (
                <div
                  ref={overlayRef}
                  className="absolute inset-0 touch-none select-none"
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                >
                  <div
                    onPointerDown={(e) => startDrag(e, "move")}
                    style={{
                      left: rect.x,
                      top: rect.y,
                      width: rect.w,
                      height: rect.h,
                      boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
                    }}
                    className="absolute cursor-move touch-none border-2 border-white outline outline-1 outline-black/40"
                  >
                    <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                      {Array.from({ length: 9 }).map((_, i) => (
                        <div key={i} className="border border-white/30" />
                      ))}
                    </div>
                    {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                      <div
                        key={corner}
                        onPointerDown={(e) => startDrag(e, corner)}
                        className={cn(
                          "absolute h-5 w-5 touch-none rounded-sm border-2 border-gray-900 bg-white shadow",
                          corner === "nw" && "-left-2.5 -top-2.5 cursor-nwse-resize",
                          corner === "ne" && "-right-2.5 -top-2.5 cursor-nesw-resize",
                          corner === "sw" && "-bottom-2.5 -left-2.5 cursor-nesw-resize",
                          corner === "se" && "-bottom-2.5 -right-2.5 cursor-nwse-resize",
                        )}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center text-sm text-gray-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Loading image...
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">Shape:</span>
            {aspectOptions.map((option) => (
              <button
                key={option}
                type="button"
                disabled={locked}
                onClick={() => chooseAspect(option)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  aspect === option
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800",
                )}
              >
                {ASPECT_LABELS[option]}
              </button>
            ))}
            <button
              type="button"
              disabled={locked}
              onClick={() => resetCrop(display.w, display.h)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={locked}>
            <X className="h-4 w-4" />
            Cancel
          </Button>
          {onUseOriginal && (
            <Button type="button" variant="ghost" onClick={onUseOriginal} disabled={locked}>
              Use as-is
            </Button>
          )}
          <Button type="button" onClick={handleConfirm} disabled={locked || !rect}>
            {locked ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crop className="h-4 w-4" />}
            {locked ? "Uploading..." : "Crop & Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
