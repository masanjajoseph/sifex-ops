/**
 * Background removal for phone photos of handwritten signatures on paper.
 * Estimates the paper colour from the border, then fades pixels close to that
 * colour to transparent while preserving dark/coloured ink with soft edges.
 */

export type RGB = [number, number, number];

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Estimate the paper/background colour using the brighter border pixels. */
function estimateBackground(data: Uint8ClampedArray, width: number, height: number): RGB {
  const samples: Array<{ r: number; g: number; b: number; lum: number }> = [];
  const bandX = Math.max(2, Math.min(12, Math.floor(width * 0.03)));
  const bandY = Math.max(2, Math.min(12, Math.floor(height * 0.03)));
  const step = Math.max(1, Math.floor(Math.max(width, height) / 120));

  const push = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    if (data[i + 3] < 128) return;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    samples.push({ r, g, b, lum: luminance(r, g, b) });
  };

  for (let x = 0; x < width; x += step) {
    push(x, Math.min(bandY - 1, height - 1));
    push(x, Math.max(height - bandY, 0));
  }
  for (let y = 0; y < height; y += step) {
    push(Math.min(bandX - 1, width - 1), y);
    push(Math.max(width - bandX, 0), y);
  }

  if (samples.length === 0) return [255, 255, 255];
  const sorted = samples.slice().sort((a, b) => a.lum - b.lum);
  const cut = sorted[Math.floor(sorted.length * 0.72)].lum;
  const bright = samples.filter((s) => s.lum >= cut);
  const pool = bright.length > 0 ? bright : samples;

  let r = 0;
  let g = 0;
  let b = 0;
  for (const s of pool) {
    r += s.r;
    g += s.g;
    b += s.b;
  }
  return [r / pool.length, g / pool.length, b / pool.length];
}

/** Mutates imageData in place: turns paper/background pixels transparent. */
export function removeSignatureBackground(imageData: ImageData, threshold = 55): void {
  const { data, width, height } = imageData;
  if (width < 2 || height < 2) return;

  const [bgR, bgG, bgB] = estimateBackground(data, width, height);
  const bgLum = luminance(bgR, bgG, bgB);
  const low = Math.max(8, threshold * 0.55);
  const high = low + Math.max(18, threshold * 0.75);

  for (let i = 0; i < data.length; i += 4) {
    const originalAlpha = data[i + 3] / 255;
    if (originalAlpha === 0) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const dr = r - bgR;
    const dg = g - bgG;
    const db = b - bgB;
    const chromaDistance = Math.sqrt(
      0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db,
    );
    const darkerThanPaper = bgLum - luminance(r, g, b);
    const score = Math.max(chromaDistance, darkerThanPaper * 1.15);

    let alpha = (score - low) / (high - low);
    alpha = Math.min(1, Math.max(0, alpha));
    if (alpha === 0) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
      continue;
    }

    // Reduce white/light paper halo on semi-transparent anti-aliased ink edges.
    const denom = Math.max(alpha, 0.18);
    data[i] = Math.min(255, Math.max(0, Math.round((r - (1 - alpha) * bgR) / denom)));
    data[i + 1] = Math.min(255, Math.max(0, Math.round((g - (1 - alpha) * bgG) / denom)));
    data[i + 2] = Math.min(255, Math.max(0, Math.round((b - (1 - alpha) * bgB) / denom)));
    data[i + 3] = Math.round(alpha * originalAlpha * 255);
  }
}

/** Checkerboard CSS used to show transparency in previews. */
export const TRANSPARENT_CHECKERBOARD =
  "repeating-conic-gradient(#e5e7eb 0% 25%, #ffffff 0% 50%) 50% / 16px 16px";
