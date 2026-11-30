import {
  computeEffectiveSampleStep,
  computePass1SampleSet,
  getCameraTierConfig,
} from './cameraConfig';
import { parseMp4VideoTrack } from './mp4Parser';
import type { Tier } from './quality';

type WorkerInMessage =
  | { type: 'start'; buffer?: ArrayBuffer; videoUrl?: string; tier: Tier }
  | { type: 'allow-pass2' }
  | { type: 'hidden'; hidden: boolean }
  | { type: 'destroy' };

const PASS1_TARGET_COUNT = 25;
const PASS1_BATCH_YIELD = 4;
const PASS2_BATCH_YIELD = 6;

let destroyed = false;
let hiddenPaused = false;
let pass2Allowed = false;

const hiddenResolvers: Array<() => void> = [];
const pass2Resolvers: Array<() => void> = [];

function waitIfHidden(): Promise<void> {
  if (destroyed || !hiddenPaused) return Promise.resolve();
  return new Promise<void>((resolve) => {
    hiddenResolvers.push(resolve);
  });
}

function waitUntilPass2Allowed(): Promise<void> {
  if (destroyed || pass2Allowed) return Promise.resolve();
  return new Promise<void>((resolve) => {
    pass2Resolvers.push(resolve);
  });
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function decodePass(options: {
  pass: 1 | 2;
  targetIndices: Set<number>;
  batchYieldSize: number;
  buffer: ArrayBuffer;
  track: ReturnType<typeof parseMp4VideoTrack>;
  offscreen: OffscreenCanvas;
  octx: OffscreenCanvasRenderingContext2D;
  quality: number;
  width: number;
  height: number;
}): Promise<{ emittedCount: number; failed: boolean }> {
  const {
    pass,
    targetIndices,
    batchYieldSize,
    buffer,
    track,
    offscreen,
    octx,
    quality,
    width,
    height,
  } = options;

  if (targetIndices.size === 0 || destroyed) {
    return { emittedCount: 0, failed: false };
  }

  let encodeChain = Promise.resolve();
  let decoderError: Error | null = null;
  let decodedOutputIndex = 0;
  let pendingEncodes = 0;
  let encodedInBatch = 0;
  let emittedCount = 0;

  const decoder = new VideoDecoder({
    output: (frame: VideoFrame) => {
      const currentOutputIdx = decodedOutputIndex++;
      if (!targetIndices.has(currentOutputIdx) || destroyed) {
        frame.close();
        return;
      }

      const ts = frame.timestamp;
      pendingEncodes++;
      encodeChain = encodeChain.then(async () => {
        try {
          if (destroyed) {
            frame.close();
            return;
          }
          octx.drawImage(frame, 0, 0, width, height);
          frame.close();

          if (hiddenPaused) {
            await waitIfHidden();
            if (destroyed) return;
          }

          const blob = await offscreen.convertToBlob({
            type: 'image/jpeg',
            quality,
          });
          if (destroyed) return;
          const ab = await blob.arrayBuffer();
          if (destroyed) return;

          emittedCount++;
          self.postMessage(
            { type: 'frame', pass, timestampUs: ts, buffer: ab },
            // @ts-expect-error DedicatedWorkerGlobalScope transfer array
            [ab]
          );

          encodedInBatch++;
          if (encodedInBatch >= batchYieldSize) {
            encodedInBatch = 0;
            await yieldMacrotask();
          }
        } finally {
          pendingEncodes = Math.max(0, pendingEncodes - 1);
        }
      });
    },
    error: (err) => {
      decoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  decoder.configure({
    codec: track.codec,
    description: track.description,
  });

  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < track.samples.length; i++) {
    if (destroyed || decoderError) break;
    if (hiddenPaused) {
      await waitIfHidden();
      if (destroyed || decoderError) break;
    }

    const sample = track.samples[i];
    const chunk = new EncodedVideoChunk({
      type: sample.isKey ? 'key' : 'delta',
      timestamp: sample.timestampUs,
      duration: sample.durationUs,
      data: bytes.subarray(sample.offset, sample.offset + sample.size),
    });
    decoder.decode(chunk);

    while (
      !destroyed &&
      !decoderError &&
      (decoder.decodeQueueSize > batchYieldSize || pendingEncodes >= batchYieldSize)
    ) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  try {
    await decoder.flush();
  } catch {
    decoderError = decoderError ?? new Error('VideoDecoder flush failed');
  }
  try {
    decoder.close();
  } catch {
    // Ignore
  }
  await encodeChain;

  return {
    emittedCount,
    failed: Boolean(decoderError),
  };
}

async function runDecode(
  input: { buffer?: ArrayBuffer; videoUrl?: string },
  tier: Tier
): Promise<void> {
  if (
    typeof VideoDecoder === 'undefined' ||
    typeof EncodedVideoChunk === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof OffscreenCanvas.prototype.convertToBlob !== 'function'
  ) {
    self.postMessage({ type: 'fallback' });
    return;
  }

  try {
    let buffer = input.buffer;
    if (!buffer && input.videoUrl) {
      const res = await fetch(input.videoUrl, { mode: 'cors' });
      if (!res.ok || destroyed) {
        if (!destroyed) self.postMessage({ type: 'fallback' });
        return;
      }
      buffer = await res.arrayBuffer();
    }
    if (!buffer || destroyed) {
      if (!destroyed) self.postMessage({ type: 'fallback' });
      return;
    }

    const track = parseMp4VideoTrack(buffer);
    const support = await VideoDecoder.isConfigSupported({
      codec: track.codec,
      description: track.description,
    });
    if (!support.supported || destroyed) {
      if (!destroyed) self.postMessage({ type: 'fallback' });
      return;
    }

    const cfg = getCameraTierConfig(tier);
    const step = computeEffectiveSampleStep(track.samples.length, cfg.frameStep);
    const pass1Set = computePass1SampleSet(track.samples.length, PASS1_TARGET_COUNT);
    const pass2Set = new Set<number>();

    if (tier !== 'low') {
      for (let i = 0; i < track.samples.length; i += step) {
        if (!pass1Set.has(i)) {
          pass2Set.add(i);
        }
      }
    }

    const expectedFrameCount = pass1Set.size + pass2Set.size;
    self.postMessage({
      type: 'meta',
      expectedFrameCount,
      pass1TargetCount: pass1Set.size,
    });

    const offscreen = new OffscreenCanvas(cfg.width, cfg.height);
    const octx = offscreen.getContext('2d', {
      willReadFrequently: true,
      alpha: false,
    });
    if (!octx) {
      self.postMessage({ type: 'fallback' });
      return;
    }
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'low';

    // Pass 1: priority uniformly-spaced keyframes covering 0..100%
    const pass1Result = await decodePass({
      pass: 1,
      targetIndices: pass1Set,
      batchYieldSize: PASS1_BATCH_YIELD,
      buffer,
      track,
      offscreen,
      octx,
      quality: cfg.quality,
      width: cfg.width,
      height: cfg.height,
    });

    if (destroyed) return;
    if (pass1Result.failed || pass1Result.emittedCount === 0) {
      self.postMessage({ type: 'fallback' });
      return;
    }

    self.postMessage({ type: 'pass1-done' });

    if (pass2Set.size > 0) {
      await waitUntilPass2Allowed();
      if (destroyed) return;

      if (hiddenPaused) {
        await waitIfHidden();
        if (destroyed) return;
      }

      await decodePass({
        pass: 2,
        targetIndices: pass2Set,
        batchYieldSize: PASS2_BATCH_YIELD,
        buffer,
        track,
        offscreen,
        octx,
        quality: cfg.quality,
        width: cfg.width,
        height: cfg.height,
      });
    }

    if (!destroyed) {
      self.postMessage({ type: 'done' });
    }
  } catch {
    if (!destroyed) {
      self.postMessage({ type: 'fallback' });
    }
  }
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === 'start') {
    void runDecode({ buffer: msg.buffer, videoUrl: msg.videoUrl }, msg.tier);
  } else if (msg.type === 'allow-pass2') {
    pass2Allowed = true;
    if (pass2Resolvers.length > 0) {
      const resolvers = pass2Resolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  } else if (msg.type === 'hidden') {
    hiddenPaused = msg.hidden;
    if (!msg.hidden && hiddenResolvers.length > 0) {
      const resolvers = hiddenResolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  } else if (msg.type === 'destroy') {
    destroyed = true;
    for (const resolve of hiddenResolvers.splice(0)) resolve();
    for (const resolve of pass2Resolvers.splice(0)) resolve();
    self.close();
  }
};
