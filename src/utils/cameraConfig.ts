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

const TIER_CONFIGS: Record<Tier, CameraTierConfig> = {
  high: { frameStep: 1, width: 1280, height: 720, quality: 0.84, dprCap: 2 },
  mid: { frameStep: 2, width: 960, height: 540, quality: 0.76, dprCap: 1.5 },
  low: { frameStep: 3, width: 720, height: 405, quality: 0.72, dprCap: 1.5 },
};

export const getCameraTierConfig = (tier: Tier): CameraTierConfig => TIER_CONFIGS[tier];

export function computeEffectiveSampleStep(
  totalSamples: number,
  tierStep: number,
  maxFrames = MAX_CAMERA_FRAMES
): number {
  const safe = Math.max(1, tierStep);
  if (totalSamples <= 0 || Math.ceil(totalSamples / safe) <= maxFrames) return safe;
  return Math.max(safe, Math.ceil(totalSamples / maxFrames));
}

export function subsampleArrayUniform<T>(items: T[], maxCount = MAX_CAMERA_FRAMES): T[] {
  if (items.length <= maxCount) return items;
  const stride = Math.ceil(items.length / maxCount);
  const out: T[] = [];
  for (let i = 0; i < items.length; i += stride) out.push(items[i]);
  return out;
}

export interface CoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function computeCoverCrop(srcW: number, srcH: number, dstW: number, dstH: number): CoverCropRect {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  const srcA = srcW / srcH;
  const dstA = dstW / dstH;
  if (Math.abs(srcA - dstA) < 1e-4) return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  if (srcA > dstA) {
    const sw = srcH * dstA;
    return { sx: (srcW - sw) * 0.5, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / dstA;
  return { sx: 0, sy: (srcH - sh) * 0.5, sw: srcW, sh };
}

export function computeBoundedCanvasSize(
  rectW: number,
  rectH: number,
  dpr: number,
  maxW: number,
  maxH: number
): { width: number; height: number } {
  const safeDpr = Math.max(1, dpr);
  const rawW = Math.max(1, Math.round(rectW * safeDpr));
  const rawH = Math.max(1, Math.round(rectH * safeDpr));
  const maxPx = Math.max(1, maxW * maxH);
  if (rawW * rawH <= maxPx) return { width: rawW, height: rawH };
  const s = Math.sqrt(maxPx / (rawW * rawH));
  return { width: Math.max(1, Math.round(rawW * s)), height: Math.max(1, Math.round(rawH * s)) };
}

export function computePass1SampleSet(totalSamples: number, targetCount = 25): Set<number> {
  const out = new Set<number>();
  if (totalSamples <= 0) return out;
  if (totalSamples <= targetCount) {
    for (let i = 0; i < totalSamples; i++) out.add(i);
    return out;
  }
  const n = Math.max(2, targetCount);
  for (let k = 0; k < n; k++) out.add(Math.round((k * (totalSamples - 1)) / (n - 1)));
  return out;
}

export function hasSequentialTimestamps(timestampsUs: ReadonlyArray<number>, minCount = 20): boolean {
  if (timestampsUs.length < minCount) return false;
  for (let i = 1; i < minCount; i++) if (timestampsUs[i] < timestampsUs[i - 1]) return false;
  return true;
}

const CACHE_PACK_MAGIC = 0x4b434631;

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
  const hdr = 20 + frames.length * 12;
  const payload = frames.reduce((sum, f) => sum + f.bytes.byteLength, 0);
  const out = new ArrayBuffer(hdr + payload);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);
  view.setUint32(0, CACHE_PACK_MAGIC);
  view.setUint32(4, 1);
  view.setUint32(8, pass);
  view.setUint32(12, totalFrames);
  view.setUint32(16, frames.length);

  for (let i = 0, meta = 20, data = hdr; i < frames.length; i++, meta += 12) {
    view.setFloat64(meta, frames[i].timestampUs);
    view.setUint32(meta + 8, frames[i].bytes.byteLength);
    bytes.set(frames[i].bytes, data);
    data += frames[i].bytes.byteLength;
  }
  return out;
}

export function unpackCameraFrames(buffer: ArrayBuffer): UnpackedCameraCache | null {
  if (buffer.byteLength < 20) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0) !== CACHE_PACK_MAGIC || view.getUint32(4) !== 1) return null;

  const pass = view.getUint32(8);
  const totalFrames = view.getUint32(12);
  const count = view.getUint32(16);
  const hdr = 20 + count * 12;
  if (buffer.byteLength < hdr) return null;

  const frames: Array<{ timestampUs: number; buffer: ArrayBuffer }> = [];
  for (let i = 0, meta = 20, data = hdr; i < count; i++, meta += 12) {
    const timestampUs = view.getFloat64(meta);
    const len = view.getUint32(meta + 8);
    if (data + len > buffer.byteLength) return null;
    frames.push({ timestampUs, buffer: buffer.slice(data, data + len) });
    data += len;
  }
  return { pass, totalFrames, frames };
}
