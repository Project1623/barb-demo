import {
  computeBoundedCanvasSize,
  computeCoverCrop,
  computeEffectiveSampleStep,
  getCameraTierConfig,
  MAX_CAMERA_FRAMES,
  MAX_DECODED_BITMAPS,
  subsampleArrayUniform,
} from './cameraConfig';
import { parseMp4VideoTrack } from './mp4Parser';
import { getTier, subscribeTierChange } from './quality';

interface CachedFrameBlob {
  timestampUs: number;
  blob: Blob;
}

const DECODE_BATCH_SIZE = 3;
const ENCODE_YIELD_BATCH = 1;
const RESIZE_DEBOUNCE_MS = 150;

export class CameraFrameCache {
  private frames: CachedFrameBlob[] = [];
  private bitmaps = new Map<number, ImageBitmap>();
  private decodedIndices: number[] = [];
  private inFlight = new Set<number>();
  private lastDir: 1 | -1 = 1;
  private lastIndex = 0;
  private lastDrawnBestIdx = -1;
  private scrubCounter = 0;
  private expectedFrameCount = 0;
  private decodeCompleted = false;
  private primed = false;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: number | null = null;
  private unsubTier: (() => void) | null = null;
  private visibilityResolvers: Array<() => void> = [];
  private pauseResolvers: Array<() => void> = [];
  private encodingPaused = false;
  private onVisibilityBound: (() => void) | null = null;
  private worker: Worker | null = null;

  private destroyed = false;
  private loadingStarted = false;

  constructor() {
    this.unsubTier = subscribeTierChange((_tier, cameraDisabled) => {
      if (this.destroyed) return;
      if (cameraDisabled) {
        this.releaseAllBitmaps();
        return;
      }
      this.scheduleCanvasResize(true);
    });

    if (typeof document !== 'undefined') {
      this.onVisibilityBound = () => {
        if (!document.hidden && this.visibilityResolvers.length > 0) {
          const resolvers = this.visibilityResolvers.splice(0);
          for (const resolve of resolvers) resolve();
        }
      };
      document.addEventListener('visibilitychange', this.onVisibilityBound);
    }
  }

  public attachCanvas(canvas: HTMLCanvasElement | null) {
    this.detachResizeObserver();
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.lastDrawnBestIdx = -1;

    if (!canvas || !this.ctx) return;
    this.applyCanvasSmoothing();
    this.applyCanvasResolution();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleCanvasResize(false);
      });
      this.resizeObserver.observe(canvas);
    }
  }

  private applyCanvasSmoothing() {
    if (!this.ctx) return;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'low';
  }

  private scheduleCanvasResize(immediate: boolean) {
    if (this.destroyed || !this.canvas) return;
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    if (immediate) {
      this.applyCanvasResolution();
      return;
    }
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      this.applyCanvasResolution();
    }, RESIZE_DEBOUNCE_MS);
  }

  private applyCanvasResolution() {
    if (this.destroyed || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const cfg = getCameraTierConfig(getTier());
    const dpr = Math.min(window.devicePixelRatio || 1, cfg.dprCap);
    const { width: targetW, height: targetH } = computeBoundedCanvasSize(
      rect.width,
      rect.height,
      dpr,
      cfg.width,
      cfg.height
    );

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.applyCanvasSmoothing();
      this.lastDrawnBestIdx = -1;
      if (this.bitmaps.size > 0) {
        this.drawNearestDecoded(this.lastIndex);
      }
    }
  }

  private detachResizeObserver() {
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  private async waitUntilVisible(): Promise<void> {
    if (this.destroyed || typeof document === 'undefined' || !document.hidden) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.visibilityResolvers.push(resolve);
    });
  }

  public setEncodingPaused(paused: boolean) {
    if (paused === this.encodingPaused) return;
    this.encodingPaused = paused;
    if (this.worker) {
      this.worker.postMessage({ type: 'pause', paused });
    }
    if (!paused && this.pauseResolvers.length > 0) {
      const resolvers = this.pauseResolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  }

  private async waitIfEncodingPaused(): Promise<void> {
    while (!this.destroyed && this.encodingPaused) {
      await new Promise<void>((resolve) => {
        this.pauseResolvers.push(resolve);
      });
    }
  }

  public isReady(): boolean {
    if (this.frames.length === 0) return false;
    if (this.expectedFrameCount > 0) {
      const threshold = Math.max(8, Math.ceil(this.expectedFrameCount * 0.4));
      if (this.frames.length >= threshold) return true;
    }
    return this.decodeCompleted && this.frames.length > 20;
  }

  public getFrameCount(): number {
    return this.frames.length;
  }

  public isCameraActive(): boolean {
    return this.isReady() && !this.destroyed;
  }

  public async preload(videoUrl: string): Promise<void> {
    if (this.loadingStarted || this.destroyed) return;
    this.loadingStarted = true;

    try {
      if (typeof Worker !== 'undefined') {
        const ok = await this.decodeViaWorker(videoUrl);
        if (ok && this.frames.length > 20) {
          this.decodeCompleted = true;
          this.sortAndPrime();
          return;
        }
      }

      const hasWebCodecs =
        typeof VideoDecoder !== 'undefined' &&
        typeof EncodedVideoChunk !== 'undefined';

      if (hasWebCodecs && !this.destroyed) {
        const ok = await this.decodeViaWebCodecs(videoUrl);
        if (ok && this.frames.length > 20) {
          this.decodeCompleted = true;
          this.sortAndPrime();
          return;
        }
      }
    } catch {
      // Fall through to RVFC fallback
    }

    try {
      await this.decodeViaRvfcFallback(videoUrl);
      this.decodeCompleted = true;
      this.sortAndPrime();
    } catch {
      // Cache stays not-ready; runCamera gracefully falls back to crossfade
    }
  }

  private decodeViaWorker(videoUrl: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (this.destroyed) {
        resolve(false);
        return;
      }

      let worker: Worker;
      try {
        worker = new Worker(new URL('./cameraWorker.ts', import.meta.url), {
          type: 'module',
        });
      } catch {
        resolve(false);
        return;
      }

      this.worker = worker;
      let settled = false;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        worker.terminate();
        if (this.worker === worker) {
          this.worker = null;
        }
        resolve(ok);
      };

      worker.onmessage = (
        ev: MessageEvent<
          | { type: 'meta'; expectedFrameCount: number }
          | { type: 'frame'; timestampUs: number; buffer: ArrayBuffer }
          | { type: 'done' }
          | { type: 'fallback' }
        >
      ) => {
        if (this.destroyed) {
          finish(false);
          return;
        }
        const msg = ev.data;
        if (msg.type === 'meta') {
          this.expectedFrameCount = msg.expectedFrameCount;
        } else if (msg.type === 'frame') {
          const blob = new Blob([msg.buffer], { type: 'image/jpeg' });
          const len = this.frames.length;
          const needsSort = len > 0 && this.frames[len - 1].timestampUs > msg.timestampUs;
          this.frames.push({ timestampUs: msg.timestampUs, blob });
          if (needsSort) {
            this.frames.sort((a, b) => a.timestampUs - b.timestampUs);
          }
          if (!this.primed && this.isReady()) {
            this.primed = true;
            this.prefetchWindow(0, 1);
          }
        } else if (msg.type === 'done') {
          finish(this.frames.length > 0);
        } else if (msg.type === 'fallback') {
          finish(false);
        }
      };

      worker.onerror = () => finish(false);

      const absoluteUrl =
        typeof window !== 'undefined'
          ? new URL(videoUrl, window.location.href).href
          : videoUrl;

      worker.postMessage({ type: 'start', videoUrl: absoluteUrl, tier: getTier() });
      if (this.encodingPaused) {
        worker.postMessage({ type: 'pause', paused: true });
      }
    });
  }

  private sortAndPrime() {
    this.frames.sort((a, b) => a.timestampUs - b.timestampUs);
    if (this.frames.length > MAX_CAMERA_FRAMES) {
      this.frames = subsampleArrayUniform(this.frames, MAX_CAMERA_FRAMES);
    }
    if (this.frames.length > 0 && !this.primed) {
      this.primed = true;
      this.prefetchWindow(0, 1);
    }
  }

  private async decodeViaWebCodecs(videoUrl: string): Promise<boolean> {
    const res = await fetch(videoUrl, { mode: 'cors' });
    if (!res.ok) return false;
    const buffer = await res.arrayBuffer();
    if (this.destroyed) return false;

    const track = parseMp4VideoTrack(buffer);
    const support = await VideoDecoder.isConfigSupported({
      codec: track.codec,
      description: track.description,
    });
    if (!support.supported) return false;

    const cfg = getCameraTierConfig(getTier());
    const step = computeEffectiveSampleStep(track.samples.length, cfg.frameStep);
    this.expectedFrameCount = Math.ceil(track.samples.length / step);

    const canUseOffscreen =
      typeof OffscreenCanvas !== 'undefined' &&
      typeof OffscreenCanvas.prototype.convertToBlob === 'function';

    const offscreen = canUseOffscreen
      ? new OffscreenCanvas(cfg.width, cfg.height)
      : document.createElement('canvas');
    if (!canUseOffscreen) {
      offscreen.width = cfg.width;
      offscreen.height = cfg.height;
    }

    const octx = offscreen.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!octx) return false;
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'low';

    let encodeChain = Promise.resolve();
    let decoderError: Error | null = null;
    let decodedOutputIndex = 0;
    let encodedInBatch = 0;
    let pendingEncodes = 0;

    const encodeOffscreenBlob = (): Promise<Blob | null> => {
      if (canUseOffscreen && offscreen instanceof OffscreenCanvas) {
        return offscreen
          .convertToBlob({ type: 'image/jpeg', quality: cfg.quality })
          .catch(() => null);
      }
      return new Promise<Blob | null>((resolve) =>
        (offscreen as HTMLCanvasElement).toBlob(
          (b) => resolve(b),
          'image/jpeg',
          cfg.quality
        )
      );
    };

    const decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        const currentOutputIdx = decodedOutputIndex++;
        if (currentOutputIdx % step !== 0 || this.destroyed) {
          frame.close();
          return;
        }
        const ts = frame.timestamp;
        pendingEncodes++;
        encodeChain = encodeChain.then(async () => {
          try {
            if (this.destroyed) {
              frame.close();
              return;
            }
            octx.drawImage(frame, 0, 0, cfg.width, cfg.height);
            frame.close();

            if (typeof document !== 'undefined' && document.hidden) {
              await this.waitUntilVisible();
              if (this.destroyed) return;
            }
            if (this.encodingPaused && this.isReady()) {
              await this.waitIfEncodingPaused();
              if (this.destroyed) return;
            }

            const blob = await encodeOffscreenBlob();
            if (blob && !this.destroyed) {
              this.frames.push({ timestampUs: ts, blob });
              encodedInBatch++;
              if (encodedInBatch >= ENCODE_YIELD_BATCH) {
                encodedInBatch = 0;
                this.frames.sort((a, b) => a.timestampUs - b.timestampUs);
                if (!this.primed && this.isReady()) {
                  this.primed = true;
                  this.prefetchWindow(0, 1);
                }
                await new Promise((r) => setTimeout(r, 0));
              }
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
      if (this.destroyed || decoderError) break;
      if (typeof document !== 'undefined' && document.hidden) {
        await this.waitUntilVisible();
        if (this.destroyed || decoderError) break;
      }
      if (this.encodingPaused && this.isReady()) {
        await this.waitIfEncodingPaused();
        if (this.destroyed || decoderError) break;
      }

      const sample = track.samples[i];
      const chunk = new EncodedVideoChunk({
        type: sample.isKey ? 'key' : 'delta',
        timestamp: sample.timestampUs,
        duration: sample.durationUs,
        data: bytes.subarray(sample.offset, sample.offset + sample.size),
      });
      decoder.decode(chunk);

      // Bound both decoder queue and pending main/offscreen encodes cleanly
      while (
        !this.destroyed &&
        !decoderError &&
        (decoder.decodeQueueSize > DECODE_BATCH_SIZE || pendingEncodes >= DECODE_BATCH_SIZE)
      ) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await decoder.flush();
    decoder.close();
    await encodeChain;

    if (decoderError || this.frames.length === 0) return false;
    return true;
  }

  private async decodeViaRvfcFallback(videoUrl: string): Promise<void> {
    if (this.destroyed) return;
    const cfg = getCameraTierConfig(getTier());

    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = videoUrl;

    const offscreen = document.createElement('canvas');
    offscreen.width = cfg.width;
    offscreen.height = cfg.height;
    const octx = offscreen.getContext('2d');
    if (!octx) return;
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'low';

    const collected: CachedFrameBlob[] = [];
    let chain = Promise.resolve();
    let seenFrames = 0;

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        video.pause();
        video.removeAttribute('src');
        video.load();
      };

      video.onerror = () => {
        cleanup();
        reject(new Error('Fallback video failed to load'));
      };

      video.onended = () => {
        cleanup();
        resolve();
      };

      const rvfc = (
        video as HTMLVideoElement & {
          requestVideoFrameCallback?: (
            cb: (now: number, meta: { mediaTime: number }) => void
          ) => number;
        }
      ).requestVideoFrameCallback;

      if (typeof rvfc === 'function') {
        const onFrame = (_now: number, meta: { mediaTime: number }) => {
          if (this.destroyed || video.ended) return;
          const idx = seenFrames++;
          if (idx % cfg.frameStep === 0 && !document.hidden) {
            octx.drawImage(video, 0, 0, cfg.width, cfg.height);
            const ts = Math.round(meta.mediaTime * 1_000_000);
            chain = chain.then(async () => {
              const blob = await new Promise<Blob | null>((res) =>
                offscreen.toBlob((b) => res(b), 'image/jpeg', cfg.quality)
              );
              if (blob) {
                collected.push({ timestampUs: ts, blob });
              }
            });
          }
          rvfc.call(video, onFrame);
        };
        rvfc.call(video, onFrame);
      } else {
        cleanup();
        resolve();
        return;
      }

      video.play().catch(() => {
        cleanup();
        resolve();
      });
    });

    await chain;
    if (collected.length > 0) {
      this.frames = subsampleArrayUniform(collected, MAX_CAMERA_FRAMES);
    }
  }

  public scrub(progress: number) {
    if (!this.isReady() || !this.ctx || !this.canvas) return;
    const total = this.frames.length;
    if (total === 0) return;

    const target = Math.max(
      0,
      Math.min(total - 1, Math.round(progress * (total - 1)))
    );

    if (target > this.lastIndex) this.lastDir = 1;
    else if (target < this.lastIndex) this.lastDir = -1;
    this.lastIndex = target;

    const shouldPrefetch =
      (this.scrubCounter++ & 1) === 0 || target === 0 || target === total - 1;
    if (shouldPrefetch) {
      this.prefetchWindow(target, this.lastDir);
    }

    this.drawNearestDecoded(target);
    this.evictFarBitmaps(target);
  }

  private addDecodedBitmap(idx: number, bmp: ImageBitmap) {
    if (!this.bitmaps.has(idx)) {
      this.decodedIndices.push(idx);
    }
    this.bitmaps.set(idx, bmp);
  }

  private removeDecodedBitmap(idx: number) {
    const existing = this.bitmaps.get(idx);
    if (existing) {
      existing.close();
      this.bitmaps.delete(idx);
    }
    const pos = this.decodedIndices.indexOf(idx);
    if (pos !== -1) {
      this.decodedIndices.splice(pos, 1);
    }
  }

  private prefetchWindow(target: number, dir: 1 | -1) {
    const total = this.frames.length;

    for (let step = 0; step <= 2; step++) {
      const idx = target + step * dir;
      if (idx < 0 || idx >= total) continue;
      if (this.bitmaps.has(idx) || this.inFlight.has(idx)) continue;
      if (this.inFlight.size >= 2) break;

      this.inFlight.add(idx);
      const blob = this.frames[idx].blob;
      createImageBitmap(blob)
        .then((bmp) => {
          if (this.destroyed) {
            bmp.close();
            return;
          }
          this.addDecodedBitmap(idx, bmp);
          if (idx === this.lastIndex) {
            this.drawNearestDecoded(this.lastIndex);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.inFlight.delete(idx);
        });
    }
  }

  private drawNearestDecoded(target: number) {
    if (!this.ctx || !this.canvas) return;
    let bestIdx = -1;

    if (this.bitmaps.has(target)) {
      bestIdx = target;
    } else {
      let bestDist = Infinity;
      const len = this.decodedIndices.length;
      for (let i = 0; i < len; i++) {
        const idx = this.decodedIndices[i];
        const delta = (target - idx) * this.lastDir;
        if (delta >= 0 && delta < bestDist) {
          bestDist = delta;
          bestIdx = idx;
        }
      }
      if (bestIdx === -1) {
        for (let i = 0; i < len; i++) {
          const idx = this.decodedIndices[i];
          const dist = Math.abs(target - idx);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = idx;
          }
        }
      }
    }

    if (bestIdx === -1 || bestIdx === this.lastDrawnBestIdx) return;

    const bmp = this.bitmaps.get(bestIdx);
    if (!bmp) return;

    this.lastDrawnBestIdx = bestIdx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const crop = computeCoverCrop(bmp.width, bmp.height, cw, ch);
    this.ctx.drawImage(
      bmp,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      0,
      0,
      cw,
      ch
    );
  }

  private evictFarBitmaps(target: number) {
    while (this.bitmaps.size > MAX_DECODED_BITMAPS) {
      let furthestIdx = -1;
      let maxDist = -1;
      for (let i = 0; i < this.decodedIndices.length; i++) {
        const idx = this.decodedIndices[i];
        if (idx === target) continue;
        const dist = Math.abs(idx - target);
        if (dist > maxDist) {
          maxDist = dist;
          furthestIdx = idx;
        }
      }
      if (furthestIdx === -1) break;
      this.removeDecodedBitmap(furthestIdx);
    }
  }

  public releaseBitmapsExceptCurrent() {
    const keepIdx = this.bitmaps.has(this.lastIndex)
      ? this.lastIndex
      : this.lastDrawnBestIdx;

    for (let i = this.decodedIndices.length - 1; i >= 0; i--) {
      const idx = this.decodedIndices[i];
      if (idx !== keepIdx) {
        this.removeDecodedBitmap(idx);
      }
    }
  }

  private releaseAllBitmaps() {
    for (const bmp of this.bitmaps.values()) {
      bmp.close();
    }
    this.bitmaps.clear();
    this.decodedIndices = [];
    this.lastDrawnBestIdx = -1;
  }

  public destroy() {
    this.destroyed = true;
    this.detachResizeObserver();
    if (this.unsubTier) {
      this.unsubTier();
      this.unsubTier = null;
    }
    if (this.onVisibilityBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityBound);
      this.onVisibilityBound = null;
    }
    const visResolvers = this.visibilityResolvers.splice(0);
    for (const resolve of visResolvers) resolve();
    const pauseResolvers = this.pauseResolvers.splice(0);
    for (const resolve of pauseResolvers) resolve();

    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'destroy' });
        this.worker.terminate();
      } catch {
        // Ignore
      }
      this.worker = null;
    }

    this.releaseAllBitmaps();
    this.inFlight.clear();
    this.frames = [];
  }
}
