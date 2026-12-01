import {
  computeEffectiveSampleStep,
  computePass1SampleSet,
  getCameraTierConfig,
} from './cameraConfig';
import { parseMp4VideoTrack, type ParsedMp4VideoTrack } from './mp4Parser';
import type { Tier } from './quality';

export const PASS1_TARGET_COUNT = 25;

export interface WebCodecsDecodeCallbacks {
  isDestroyed: () => boolean;
  waitIfPaused: () => Promise<void>;
  waitForPass2: () => Promise<void>;
  onMeta?: (expectedFrameCount: number, pass1Count: number) => void;
  onFrame: (pass: 1 | 2, timestampUs: number, blob: Blob) => Promise<void> | void;
  onPass1Done?: () => void;
  onStagePass2?: () => void;
}

const yieldMacrotask = () => new Promise<void>((r) => setTimeout(r, 0));

async function runDecodePass(
  pass: 1 | 2,
  targets: Set<number>,
  batchYield: number,
  buffer: ArrayBuffer,
  track: ParsedMp4VideoTrack,
  drawAndEncode: (frame: VideoFrame) => Promise<Blob | null>,
  cb: WebCodecsDecodeCallbacks
): Promise<{ emitted: number; failed: boolean }> {
  if (targets.size === 0 || cb.isDestroyed()) return { emitted: 0, failed: false };

  let chain = Promise.resolve();
  let decodeErr: Error | null = null;
  let outIdx = 0;
  let pending = 0;
  let inBatch = 0;
  let emitted = 0;

  const decoder = new VideoDecoder({
    output: (frame: VideoFrame) => {
      const idx = outIdx++;
      if (!targets.has(idx) || cb.isDestroyed()) {
        frame.close();
        return;
      }
      const ts = frame.timestamp;
      pending++;
      chain = chain.then(async () => {
        try {
          if (cb.isDestroyed()) {
            frame.close();
            return;
          }
          await cb.waitIfPaused();
          if (cb.isDestroyed()) {
            frame.close();
            return;
          }
          const blob = await drawAndEncode(frame);
          if (blob && !cb.isDestroyed()) {
            emitted++;
            await cb.onFrame(pass, ts, blob);
            if (++inBatch >= batchYield) {
              inBatch = 0;
              await yieldMacrotask();
            }
          }
        } finally {
          pending = Math.max(0, pending - 1);
        }
      });
    },
    error: (err) => {
      decodeErr = err instanceof Error ? err : new Error(String(err));
    },
  });

  decoder.configure({ codec: track.codec, description: track.description });
  const bytes = new Uint8Array(buffer);

  for (let i = 0; i < track.samples.length; i++) {
    if (cb.isDestroyed() || decodeErr) break;
    await cb.waitIfPaused();
    if (cb.isDestroyed() || decodeErr) break;

    const s = track.samples[i];
    decoder.decode(
      new EncodedVideoChunk({
        type: s.isKey ? 'key' : 'delta',
        timestamp: s.timestampUs,
        duration: s.durationUs,
        data: bytes.subarray(s.offset, s.offset + s.size),
      })
    );

    while (
      !cb.isDestroyed() &&
      !decodeErr &&
      (decoder.decodeQueueSize > batchYield || pending >= batchYield)
    ) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  try {
    await decoder.flush();
  } catch (err) {
    decodeErr = decodeErr ?? (err instanceof Error ? err : new Error(String(err)));
  }
  try {
    decoder.close();
  } catch {
    // Ignore close errors
  }
  await chain;
  return { emitted, failed: Boolean(decodeErr) };
}

export async function decodeMp4WithWebCodecs(
  buffer: ArrayBuffer,
  tier: Tier,
  cb: WebCodecsDecodeCallbacks
): Promise<boolean> {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    return false;
  }

  const track = parseMp4VideoTrack(buffer);
  const support = await VideoDecoder.isConfigSupported({
    codec: track.codec,
    description: track.description,
  });
  if (!support.supported || cb.isDestroyed()) return false;

  const cfg = getCameraTierConfig(tier);
  const step = computeEffectiveSampleStep(track.samples.length, cfg.frameStep);
  const pass1Set = computePass1SampleSet(track.samples.length, PASS1_TARGET_COUNT);
  const pass2Set = new Set<number>();
  if (tier !== 'low') {
    for (let i = 0; i < track.samples.length; i += step) {
      if (!pass1Set.has(i)) pass2Set.add(i);
    }
  }

  cb.onMeta?.(pass1Set.size + pass2Set.size, pass1Set.size);

  const canOffscreen =
    typeof OffscreenCanvas !== 'undefined' &&
    typeof OffscreenCanvas.prototype.convertToBlob === 'function';
  if (!canOffscreen && typeof document === 'undefined') return false;

  const surface = canOffscreen
    ? new OffscreenCanvas(cfg.width, cfg.height)
    : Object.assign(document.createElement('canvas'), {
        width: cfg.width,
        height: cfg.height,
      });

  const ctx = surface.getContext('2d', { willReadFrequently: true, alpha: false }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return false;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';

  const drawAndEncode = (frame: VideoFrame): Promise<Blob | null> => {
    ctx.drawImage(frame, 0, 0, cfg.width, cfg.height);
    frame.close();
    if (canOffscreen && surface instanceof OffscreenCanvas) {
      return surface.convertToBlob({ type: 'image/jpeg', quality: cfg.quality }).catch(() => null);
    }
    return new Promise((res) =>
      (surface as HTMLCanvasElement).toBlob((b) => res(b), 'image/jpeg', cfg.quality)
    );
  };

  const p1 = await runDecodePass(1, pass1Set, 4, buffer, track, drawAndEncode, cb);
  if (cb.isDestroyed() || p1.failed || p1.emitted === 0) return false;

  cb.onPass1Done?.();

  if (pass2Set.size > 0) {
    await cb.waitForPass2();
    if (cb.isDestroyed()) return false;
    await cb.waitIfPaused();
    if (cb.isDestroyed()) return false;
    cb.onStagePass2?.();
    await runDecodePass(2, pass2Set, 6, buffer, track, drawAndEncode, cb);
  }

  return !cb.isDestroyed();
}
