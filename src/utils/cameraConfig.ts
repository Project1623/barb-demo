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

/**
 * Selects uniformly distributed sample indices from 0..(totalSamples-1)
 * covering the entire camera trajectory [0%..100%] in Pass 1.
 */
export function computePass1SampleSet(
  totalSamples: number,
  targetCount = 25
): Set<number> {
  const result = new Set<number>();
  if (totalSamples <= 0) return result;
  if (totalSamples <= targetCount) {
    for (let i = 0; i < totalSamples; i++) result.add(i);
    return result;
  }
  const safeCount = Math.max(2, targetCount);
  for (let k = 0; k < safeCount; k++) {
    const idx = Math.round((k * (totalSamples - 1)) / (safeCount - 1));
    result.add(idx);
  }
  return result;
}

/**
 * Verifies there are at least `minCount` frames and the first `minCount`
 * timestamps are monotonically non-decreasing.
 */
export function hasSequentialTimestamps(
  timestampsUs: ReadonlyArray<number>,
  minCount = 20
): boolean {
  if (timestampsUs.length < minCount) return false;
  for (let i = 1; i < minCount; i++) {
    if (timestampsUs[i] < timestampsUs[i - 1]) {
      return false;
    }
  }
  return true;
}

const CACHE_PACK_MAGIC = 0x4b434631; // "KCF1"

export interface PackedCameraFrameInput {
  timestampUs: number;
  bytes: Uint8Array;
}

export interface UnpackedCameraCache {
  pass: number;
  totalFrames: number;
  frames: Array<{ timestampUs: number; buffer: ArrayBuffer }>;
}

export function packCameraFrames(
  pass: number,
  totalFrames: number,
  frames: ReadonlyArray<PackedCameraFrameInput>
): ArrayBuffer {
  const headerSize = 20 + frames.length * 12;
  let payloadSize = 0;
  for (let i = 0; i < frames.length; i++) {
    payloadSize += frames[i].bytes.byteLength;
  }
  const out = new ArrayBuffer(headerSize + payloadSize);
  const view = new DataView(out);
  const outBytes = new Uint8Array(out);

  view.setUint32(0, CACHE_PACK_MAGIC);
  view.setUint32(4, 1); // format version
  view.setUint32(8, pass);
  view.setUint32(12, totalFrames);
  view.setUint32(16, frames.length);

  let metaOffset = 20;
  let dataOffset = headerSize;
  for (let i = 0; i < frames.length; i++) {
    const item = frames[i];
    view.setFloat64(metaOffset, item.timestampUs);
    view.setUint32(metaOffset + 8, item.bytes.byteLength);
    metaOffset += 12;
    outBytes.set(item.bytes, dataOffset);
    dataOffset += item.bytes.byteLength;
  }
  return out;
}

export function unpackCameraFrames(buffer: ArrayBuffer): UnpackedCameraCache | null {
  if (buffer.byteLength < 20) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0) !== CACHE_PACK_MAGIC) return null;
  if (view.getUint32(4) !== 1) return null;

  const pass = view.getUint32(8);
  const totalFrames = view.getUint32(12);
  const count = view.getUint32(16);
  const headerSize = 20 + count * 12;
  if (buffer.byteLength < headerSize) return null;

  const frames: Array<{ timestampUs: number; buffer: ArrayBuffer }> = [];
  let metaOffset = 20;
  let dataOffset = headerSize;
  for (let i = 0; i < count; i++) {
    const timestampUs = view.getFloat64(metaOffset);
    const len = view.getUint32(metaOffset + 8);
    metaOffset += 12;
    if (dataOffset + len > buffer.byteLength) return null;
    frames.push({
      timestampUs,
      buffer: buffer.slice(dataOffset, dataOffset + len),
    });
    dataOffset += len;
  }

  return { pass, totalFrames, frames };
}

