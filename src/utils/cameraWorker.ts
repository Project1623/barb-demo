import { computeEffectiveSampleStep, getCameraTierConfig } from './cameraConfig';
import { parseMp4VideoTrack } from './mp4Parser';
import type { Tier } from './quality';

type WorkerInMessage =
  | { type: 'start'; videoUrl: string; tier: Tier }
  | { type: 'pause'; paused: boolean }
  | { type: 'destroy' };

let destroyed = false;
let encodingPaused = false;
const pauseResolvers: Array<() => void> = [];

function waitIfPaused(): Promise<void> {
  if (destroyed || !encodingPaused) return Promise.resolve();
  return new Promise<void>((resolve) => {
    pauseResolvers.push(resolve);
  });
}

async function runDecode(videoUrl: string, tier: Tier): Promise<void> {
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
    const res = await fetch(videoUrl, { mode: 'cors' });
    if (!res.ok || destroyed) {
      if (!destroyed) self.postMessage({ type: 'fallback' });
      return;
    }

    const buffer = await res.arrayBuffer();
    if (destroyed) return;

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
    const expectedFrameCount = Math.ceil(track.samples.length / step);
    self.postMessage({ type: 'meta', expectedFrameCount });

    const offscreen = new OffscreenCanvas(cfg.width, cfg.height);
    const octx = offscreen.getContext('2d');
    if (!octx) {
      self.postMessage({ type: 'fallback' });
      return;
    }
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'low';

    let encodeChain = Promise.resolve();
    let decoderError: Error | null = null;
    let decodedOutputIndex = 0;
    let pendingEncodes = 0;
    let emittedCount = 0;

    const decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        const currentOutputIdx = decodedOutputIndex++;
        if (currentOutputIdx % step !== 0 || destroyed) {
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
            if (encodingPaused && emittedCount >= Math.max(8, Math.ceil(expectedFrameCount * 0.4))) {
              await waitIfPaused();
              if (destroyed) {
                frame.close();
                return;
              }
            }

            octx.drawImage(frame, 0, 0, cfg.width, cfg.height);
            frame.close();

            const blob = await offscreen.convertToBlob({
              type: 'image/jpeg',
              quality: cfg.quality,
            });
            if (destroyed) return;
            const ab = await blob.arrayBuffer();
            if (destroyed) return;

            emittedCount++;
            self.postMessage(
              { type: 'frame', timestampUs: ts, buffer: ab },
              // @ts-expect-error DedicatedWorkerGlobalScope transfer array
              [ab]
            );
            await new Promise((r) => setTimeout(r, 12));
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
      if (encodingPaused && emittedCount >= Math.max(8, Math.ceil(expectedFrameCount * 0.4))) {
        await waitIfPaused();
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
        (decoder.decodeQueueSize > 2 || pendingEncodes >= 2)
      ) {
        await new Promise((r) => setTimeout(r, 8));
      }
    }

    await decoder.flush();
    decoder.close();
    await encodeChain;

    if (destroyed) return;
    if (decoderError || emittedCount === 0) {
      self.postMessage({ type: 'fallback' });
      return;
    }

    self.postMessage({ type: 'done' });
  } catch {
    if (!destroyed) {
      self.postMessage({ type: 'fallback' });
    }
  }
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === 'start') {
    void runDecode(msg.videoUrl, msg.tier);
  } else if (msg.type === 'pause') {
    encodingPaused = msg.paused;
    if (!msg.paused && pauseResolvers.length > 0) {
      const resolvers = pauseResolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  } else if (msg.type === 'destroy') {
    destroyed = true;
    const resolvers = pauseResolvers.splice(0);
    for (const resolve of resolvers) resolve();
    self.close();
  }
};
