"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Crop, Eraser, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { removeSignatureBackground, TRANSPARENT_CHECKERBOARD } from "@/lib/signature-bg";
import { cn } from "@/lib/utils";

type Rect = { x: number; y: number; w: number; h: number };
type DragMode = "move" | "nw" | "ne" | "sw" | "se";
export type CropAspect = "free" | "2:1" | "5:2" | "1:1" | "4:3" | "16:9";

const MIN_CROP_SIZE = 32;
const MAX_CANVAS_EDGE = 1600;
const ASPECT_VALUES: Record<CropAspect, number | null> = {
  free: null,
  "2:1": 2,
  "5:2": 2.5,
  "1:1": 1,
  "4:3": 4 / 3,
  "16:9": 16 / 9,
};
const ASPECT_LABELS: Record<CropAspect, string> = {
  free: "Free",
  "2:1": "2:1",
  "5:2": "5:2",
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
  description?: string;
  defaultAspect?: CropAspect;
  aspectOptions?: CropAspect[];
  outputFileName?: string;
  /** Export the cropped image at these exact pixel dimensions. */
  standardSize?: { width: number; height: number };
  /** Show background removal controls (transparent PNG output). */
  removeBackground?: boolean;
  defaultRemoveBackground?: boolean;
  standardLabel?: string;
  onCancel: () => void;
  onCrop: (croppedFile: File) => void | Promise<void>;
  onUseOriginal?: () => void | Promise<void>;
}

/** Interactive image cropper: drag/resize the selection, optionally remove background, export a standard PNG. */
export function ImageCropDialog({
  open,
  file,
  busy = false,
  title = "Crop image",
  description = "Drag the box to frame your image, or pull a corner to resize.",
  defaultAspect = "free",
  aspectOptions = ["free", "1:1", "4:3", "16:9"],
  outputFileName = "cropped.png",
  standardSize,
  removeBackground = false,
  defaultRemoveBackground = true,
  standardLabel,
  onCancel,
  onCrop,
  onUseOriginal,
}: ImageCropDialogProps) {
  const [sourceUrl, setSourceUrl] = useState("");
  const [display, setDisplay] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [rect, setRect] = useState<Rect | null>(null);
  const [aspect, setAspect] = useState<CropAspect>(defaultAspect);
  const [bgEnabled, setBgEnabled] = useState(removeBackground && defaultRemoveBackground);
  const [threshold, setThreshold] = useState(55);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");

  const imgRef = useRef<HTMLImageElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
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
    setBgEnabled(removeBackground && defaultRemoveBackground);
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

  function sourceRegion(region: Rect) {
    const sx = clamp(region.x * (natural.w / display.w), 0, natural.w - 1);
    const sy = clamp(region.y * (natural.h / display.h), 0, natural.h - 1);
    const sw = clamp(region.w * (natural.w / display.w), 1, natural.w - sx);
    const sh = clamp(region.h * (natural.h / display.h), 1, natural.h - sy);
    return { sx, sy, sw, sh };
  }

  function outputDimensions(sw: number, sh: number) {
    if (standardSize) return { width: standardSize.width, height: standardSize.height };
    const downscale = Math.min(1, MAX_CANVAS_EDGE / Math.max(sw, sh));
    return {
      width: Math.max(1, Math.round(sw * downscale)),
      height: Math.max(1, Math.round(sh * downscale)),
    };
  }

  function paintRegion(canvas: HTMLCanvasElement, region: Rect): boolean {
    const img = imgRef.current;
    if (!img || natural.w === 0 || display.w === 0) return false;
    const { sx, sy, sw, sh } = sourceRegion(region);
    const { width, height } = outputDimensions(sw, sh);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: bgEnabled });
    if (!ctx) return false;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
    if (bgEnabled) {
      const imageData = ctx.getImageData(0, 0, width, height);
      removeSignatureBackground(imageData, threshold);
      ctx.putImageData(imageData, 0, 0);
    }
    return true;
  }

  // Live preview of the processed (standard-sized, background-removed) result.
  useEffect(() => {
    if (!open || !sourceUrl || !rect || !previewRef.current) return;
    const timer = setTimeout(() => {
      const preview = previewRef.current;
      if (!preview) return;
      if (!paintRegion(preview, rect)) return;
      // Preview is shown at reduced size via CSS; keep pixel work light.
      preview.style.width = "100%";
      preview.style.height = "auto";
    }, 140);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceUrl, rect, bgEnabled, threshold, standardSize?.width, standardSize?.height]);

  async function exportRegion(region: Rect) {
    const canvas = document.createElement("canvas");
    if (!paintRegion(canvas, region)) throw new Error("Could not process the image");
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Could not export the image"))),
        "image/png",
      );
    });
    await onCrop(new File([blob], outputFileName, { type: "image/png" }));
  }

  async function handleConfirm() {
    if (!rect) return;
    setProcessing(true);
    setError("");
    try {
      await exportRegion(rect);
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
          <DialogDescription id="crop-description">{description}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-3">
          {sourceUrl ? (
            <div className="relative inline-block max-w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={imgRef}
                src={sourceUrl}
                alt="Image to crop"
                onLoad={handleImageLoad}
                draggable={false}
                className="block max-h-[45vh] max-w-full select-none"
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
            <div className="flex h-40 items-center justify-center text-sm text-gray-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Loading image...
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2">
            {aspectOptions.length > 1 && (
              <>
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
              </>
            )}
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

          {standardLabel && (
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500 dark:text-gray-400">
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              Standard: {standardLabel}
            </p>
          )}

          {removeBackground && (
            <div className="w-full max-w-md rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60">
              <div className="flex items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-200">
                  <input
                    type="checkbox"
                    checked={bgEnabled}
                    disabled={locked}
                    onChange={(e) => setBgEnabled(e.target.checked)}
                    className="rounded border-gray-300"
                  />
                  <Eraser className="h-3.5 w-3.5" />
                  Remove background (transparent PNG)
                </label>
                {bgEnabled && (
                  <span className="text-[11px] text-gray-500">{threshold}</span>
                )}
              </div>
              {bgEnabled && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-[11px] text-gray-500">Strength</span>
                  <input
                    type="range"
                    min={25}
                    max={110}
                    step={5}
                    value={threshold}
                    disabled={locked}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                    className="h-1.5 flex-1 cursor-pointer accent-primary"
                    aria-label="Background removal strength"
                  />
                </div>
              )}
              {bgEnabled && rect && (
                <div className="mt-2.5 overflow-hidden rounded border border-gray-200 dark:border-gray-700">
                  <p className="bg-white px-2 py-1 text-[10px] font-medium text-gray-500 dark:bg-gray-900">
                    Preview (checkerboard = transparent)
                  </p>
                  <div
                    className="flex max-h-32 items-center justify-center overflow-hidden"
                    style={{ background: TRANSPARENT_CHECKERBOARD }}
                  >
                    <canvas ref={previewRef} className="max-h-32 w-auto object-contain" />
                  </div>
                </div>
              )}
            </div>
          )}
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={locked}>
            <X className="h-4 w-4" />
            Cancel
          </Button>
          {onUseOriginal && (
            <Button
              type="button"
              variant="ghost"
              disabled={locked || !rect}
              onClick={async () => {
                setProcessing(true);
                setError("");
                try {
                  await exportRegion({ x: 0, y: 0, w: display.w, h: display.h });
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Could not process the image");
                } finally {
                  setProcessing(false);
                }
              }}
            >
              Use full image
            </Button>
          )}
          <Button type="button" onClick={handleConfirm} disabled={locked || !rect}>
            {locked ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crop className="h-4 w-4" />}
            {locked ? "Processing..." : "Crop & Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
