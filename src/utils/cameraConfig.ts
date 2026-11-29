import type { Tier } from './quality';

export interface CameraTierConfig {
  frameStep: number;
  width: number;
  height: number;
  quality: number;
  dprCap: number;
}

export const MAX_CAMERA_FRAMES = 240;
export const MAX_DECODED_BITMAPS = 12;

export function getCameraTierConfig(tier: Tier): CameraTierConfig {
  switch (tier) {
    case 'high':
      return { frameStep: 1, width: 1280, height: 720, quality: 0.84, dprCap: 2 };
    case 'mid':
      return { frameStep: 2, width: 960, height: 540, quality: 0.76, dprCap: 1.5 };
    case 'low':
      return { frameStep: 3, width: 720, height: 405, quality: 0.72, dprCap: 1.5 };
  }
}

/**
 * Computes effective integer sample stride so that `tierStep` is respected
 * and total retained frames stay <= MAX_CAMERA_FRAMES (240).
 */
export function computeEffectiveSampleStep(
  totalSamples: number,
  tierStep: number,
  maxFrames = MAX_CAMERA_FRAMES
): number {
  if (totalSamples <= 0) return tierStep;
  const safeTierStep = Math.max(1, tierStep);
  const afterTier = Math.ceil(totalSamples / safeTierStep);
  if (afterTier <= maxFrames) {
    return safeTierStep;
  }
  return Math.max(safeTierStep, Math.ceil(totalSamples / maxFrames));
}

export function subsampleArrayUniform<T>(items: T[], maxCount = MAX_CAMERA_FRAMES): T[] {
  if (items.length <= maxCount) return items;
  const stride = Math.ceil(items.length / maxCount);
  const result: T[] = [];
  for (let i = 0; i < items.length; i += stride) {
    result.push(items[i]);
  }
  return result;
}

export interface CoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Computes source crop rectangle matching CSS `object-fit: cover; object-position: center`
 * when drawing a bitmap of size (srcW, srcH) into a canvas of size (dstW, dstH).
 */
export function computeCoverCrop(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): CoverCropRect {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  }
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;

  if (Math.abs(srcAspect - dstAspect) < 1e-4) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  }

  if (srcAspect > dstAspect) {
    const sw = srcH * dstAspect;
    const sx = (srcW - sw) * 0.5;
    return { sx, sy: 0, sw, sh: srcH };
  }

  const sh = srcW / dstAspect;
  const sy = (srcH - sh) * 0.5;
  return { sx: 0, sy, sw: srcW, sh };
}

/**
 * Caps canvas backing store dimensions to the tier's pixel budget while preserving
 * the container's aspect ratio for both landscape and portrait viewports.
 */
export function computeBoundedCanvasSize(
  rectWidth: number,
  rectHeight: number,
  dpr: number,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  const safeDpr = Math.max(1, dpr);
  const rawW = Math.max(1, Math.round(rectWidth * safeDpr));
  const rawH = Math.max(1, Math.round(rectHeight * safeDpr));
  const maxPixels = Math.max(1, maxWidth * maxHeight);
  const rawPixels = rawW * rawH;

  if (rawPixels <= maxPixels) {
    return { width: rawW, height: rawH };
  }

  const scale = Math.sqrt(maxPixels / rawPixels);
  return {
    width: Math.max(1, Math.round(rawW * scale)),
    height: Math.max(1, Math.round(rawH * scale)),
  };
}
