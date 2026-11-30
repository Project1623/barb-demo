import {
  computeBoundedCanvasSize,
  computeCoverCrop,
  computeEffectiveSampleStep,
  computePass1SampleSet,
  getCameraTierConfig,
  hasSequentialTimestamps,
  MAX_CAMERA_FRAMES,
  MAX_DECODED_BITMAPS,
  packCameraFrames,
  subsampleArrayUniform,
  unpackCameraFrames,
  type PackedCameraFrameInput,
} from './cameraConfig';
import { parseMp4VideoTrack } from './mp4Parser';
import { getTier, subscribeTierChange, type Tier } from './quality';

interface CachedFrameBlob {
  timestampUs: number;
  blob: Blob;
}

export type CameraPassStage =
  | 'idle'
  | 'cache'
  | 'pass1'
  | 'waiting-pass2'
  | 'pass2'
  | 'done'
  | 'error';

export type CameraCacheStatus =
  | 'unknown'
  | 'hit'
  | 'miss'
  | 'saved'
  | 'unavailable';

export interface CameraDebugSnapshot {
  framesCount: number;
  targetFrames: number;
  ready: boolean;
  decoding: boolean;
  passStage: CameraPassStage;
  canvasWidth: number;
  canvasHeight: number;
  cacheStatus: CameraCacheStatus;
  drawnFrames: number;
}

const CAMERA_CACHE_NAME = 'kuznia-camera-v1';
const PASS1_TARGET_COUNT = 25;
const PASS1_BATCH_YIELD = 4;
const PASS2_BATCH_YIELD = 6;
const RESIZE_DEBOUNCE_MS = 150;

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function toAbsoluteUrl(url: string): string {
  if (typeof window === 'undefined') return url;
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return url;
  }
}

export class CameraFrameCache {
  private frames: CachedFrameBlob[] = [];
  // Keyed by timestampUs so Pass 2 merges never invalidate cached bitmaps
  private bitmaps = new Map<number, ImageBitmap>();
  private decodedKeys: number[] = [];
  private inFlight = new Set<number>();

  private lastDir: 1 | -1 = 1;
  private lastIndex = 0;
  private lastDrawnBestKey: number | null = null;
  private scrubCounter = 0;
  private expectedFrameCount = 0;
  private pass1Completed = false;
  private pass2Completed = false;
  private decoding = false;
  private passStage: CameraPassStage = 'idle';
  private cacheStatus: CameraCacheStatus = 'unknown';
  private primed = false;

  private lastTransitionDrawnKeys = new Set<number>();
  private lastTransitionDrawnCount = 0;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: number | null = null;
  private unsubTier: (() => void) | null = null;
  private visibilityResolvers: Array<() => void> = [];
  private pass2Allowed = false;
  private pass2Resolvers: Array<() => void> = [];
  private readyListeners = new Set<() => void>();
  private onVisibilityBound: (() => void) | null = null;
  private worker: Worker | null = null;

  private activeVideoUrl = '';
  private activeTier: Tier = getTier();
  private cacheSaveSeq = 0;
  private cacheSaveChain: Promise<void> = Promise.resolve();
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
        if (this.worker) {
          this.worker.postMessage({ type: 'hidden', hidden: document.hidden });
        }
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
    this.lastDrawnBestKey = null;

    if (!canvas || !this.ctx) return;
    this.applyCanvasSmoothing();
    this.applyCanvasResolution();

    if (this.frames.length > 0 && this.isReady()) {
      this.drawFirstFrame();
    }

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
    const rawW = rect.width > 0 ? rect.width : window.innerWidth || 1280;
    const rawH = rect.height > 0 ? rect.height : window.innerHeight || 720;
    if (rawW <= 0 || rawH <= 0) return;

    const cfg = getCameraTierConfig(getTier());
    const dpr = Math.min(window.devicePixelRatio || 1, cfg.dprCap);
    const { width: targetW, height: targetH } = computeBoundedCanvasSize(
      rawW,
      rawH,
      dpr,
      cfg.width,
      cfg.height
    );

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.applyCanvasSmoothing();
      this.lastDrawnBestKey = null;
      if (this.bitmaps.size > 0 && this.frames.length > 0) {
        const clampedIdx = Math.max(0, Math.min(this.frames.length - 1, this.lastIndex));
        this.drawNearestDecoded(clampedIdx);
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

  private async waitUntilPass2Allowed(): Promise<void> {
    if (this.destroyed || this.pass2Allowed) return;
    await new Promise<void>((resolve) => {
      this.pass2Resolvers.push(resolve);
    });
  }

  public allowPass2(): void {
    if (this.pass2Allowed || this.destroyed) return;
    this.pass2Allowed = true;
    if (this.worker) {
      this.worker.postMessage({ type: 'allow-pass2' });
    }
    const resolvers = this.pass2Resolvers.splice(0);
    for (const resolve of resolvers) resolve();
  }

  public isReady(): boolean {
    if (this.frames.length < 20) return false;
    const timestamps = this.frames.map((f) => f.timestampUs);
    return hasSequentialTimestamps(timestamps, 20);
  }

  public waitUntilReady(timeoutMs: number): Promise<boolean> {
    if (this.isReady()) return Promise.resolve(true);
    if (this.destroyed || timeoutMs <= 0) return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const cleanup = () => {
        this.readyListeners.delete(onReady);
        window.clearTimeout(timer);
      };
      const onReady = () => {
        if (settled || !this.isReady()) return;
        settled = true;
        cleanup();
        resolve(true);
      };
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(this.isReady());
      }, timeoutMs);

      this.readyListeners.add(onReady);
    });
  }

  private notifyReadyListeners() {
    if (!this.isReady() || this.readyListeners.size === 0) return;
    for (const listener of Array.from(this.readyListeners)) {
      listener();
    }
  }

  public getFrameCount(): number {
    return this.frames.length;
  }

  public isCameraActive(): boolean {
    return this.isReady() && !this.destroyed;
  }

  public beginTransitionTracking(): void {
    this.lastTransitionDrawnKeys.clear();
    this.lastTransitionDrawnCount = 0;
    this.lastDrawnBestKey = null;
  }

  public getLastTransitionDrawnCount(): number {
    return this.lastTransitionDrawnCount;
  }

  public getDebugInfo(): CameraDebugSnapshot {
    return {
      framesCount: this.frames.length,
      targetFrames: this.expectedFrameCount,
      ready: this.isReady(),
      decoding: this.decoding,
      passStage: this.passStage,
      canvasWidth: this.canvas?.width ?? 0,
      canvasHeight: this.canvas?.height ?? 0,
      cacheStatus: this.cacheStatus,
      drawnFrames: this.lastTransitionDrawnCount,
    };
  }

  private insertSortedFrame(timestampUs: number, blob: Blob) {
    const len = this.frames.length;
    if (len === 0 || this.frames[len - 1].timestampUs < timestampUs) {
      this.frames.push({ timestampUs, blob });
      return;
    }
    // Binary search insertion (no duplicate timestamps)
    let lo = 0;
    let hi = len - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const midTs = this.frames[mid].timestampUs;
      if (midTs === timestampUs) {
        this.frames[mid] = { timestampUs, blob };
        return;
      }
      if (midTs < timestampUs) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    this.frames.splice(lo, 0, { timestampUs, blob });
  }

  private async loadFromCacheStorage(
    absoluteUrl: string,
    tier: Tier
  ): Promise<{ hit: boolean; needsPass2: boolean }> {
    if (typeof caches === 'undefined') {
      this.cacheStatus = 'unavailable';
      return { hit: false, needsPass2: false };
    }

    try {
      const cache = await caches.open(CAMERA_CACHE_NAME);
      const keys = await cache.keys();
      const matchingKey = keys.find(
        (req) => req.url === absoluteUrl || req.url.startsWith(`${absoluteUrl}#`)
      );
      if (!matchingKey) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }

      const response = await cache.match(matchingKey);
      if (!response) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }

      const cachedTier = response.headers.get('X-Camera-Tier');
      if (cachedTier && cachedTier !== tier) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }

      const buffer = await response.arrayBuffer();
      const unpacked = unpackCameraFrames(buffer);
      if (!unpacked || unpacked.frames.length < 20) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }

      const tsList = unpacked.frames.map((f) => f.timestampUs);
      if (!hasSequentialTimestamps(tsList, 20)) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }

      this.expectedFrameCount = unpacked.totalFrames;
      this.frames = unpacked.frames.map((f) => ({
        timestampUs: f.timestampUs,
        blob: new Blob([f.buffer], { type: 'image/jpeg' }),
      }));
      this.cacheStatus = 'hit';
      this.pass1Completed = true;
      this.pass2Completed = unpacked.pass >= 2 || tier === 'low';
      this.passStage = this.pass2Completed ? 'done' : 'waiting-pass2';
      this.decoding = !this.pass2Completed;
      this.onPass1Ready(false);

      return {
        hit: true,
        needsPass2: !this.pass2Completed && unpacked.totalFrames > this.frames.length,
      };
    } catch {
      this.cacheStatus = 'unavailable';
      return { hit: false, needsPass2: false };
    }
  }

  private saveToCacheStorage(
    absoluteUrl: string,
    totalFrames: number,
    pass: 1 | 2,
    tier: Tier
  ): Promise<void> {
    if (this.destroyed || typeof caches === 'undefined' || this.frames.length === 0) {
      return Promise.resolve();
    }

    const mySeq = ++this.cacheSaveSeq;
    const task = async () => {
      if (this.destroyed || mySeq !== this.cacheSaveSeq || this.frames.length === 0) {
        return;
      }

      try {
        const snapshot = this.frames.slice();
        const packedInputs: PackedCameraFrameInput[] = [];
        for (let i = 0; i < snapshot.length; i++) {
          if (this.destroyed || mySeq !== this.cacheSaveSeq) return;
          const ab = await snapshot[i].blob.arrayBuffer();
          packedInputs.push({
            timestampUs: snapshot[i].timestampUs,
            bytes: new Uint8Array(ab),
          });
          if ((i & 15) === 15) {
            await yieldMacrotask();
          }
        }
        if (this.destroyed || mySeq !== this.cacheSaveSeq) return;

        const payload = packCameraFrames(pass, totalFrames, packedInputs);
        const cache = await caches.open(CAMERA_CACHE_NAME);
        const cacheKey = `${absoluteUrl}#${totalFrames}`;
        const existingKeys = await cache.keys();
        for (const req of existingKeys) {
          if (req.url === absoluteUrl || req.url.startsWith(`${absoluteUrl}#`)) {
            if (req.url !== cacheKey) {
              await cache.delete(req);
            }
          }
        }

        if (this.destroyed || mySeq !== this.cacheSaveSeq) return;
        await cache.put(
          cacheKey,
          new Response(payload, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Camera-Tier': tier,
            },
          })
        );
        if (this.cacheStatus !== 'hit') {
          this.cacheStatus = 'saved';
        }
      } catch {
        if (this.cacheStatus === 'unknown' || this.cacheStatus === 'miss') {
          this.cacheStatus = 'unavailable';
        }
      }
    };

    this.cacheSaveChain = this.cacheSaveChain.then(task, task);
    return this.cacheSaveChain;
  }

  public async preload(videoUrl: string): Promise<void> {
    if (this.loadingStarted || this.destroyed) return;
    this.loadingStarted = true;
    this.activeTier = getTier();
    this.activeVideoUrl = toAbsoluteUrl(videoUrl);
    this.passStage = 'cache';

    const cached = await this.loadFromCacheStorage(this.activeVideoUrl, this.activeTier);
    if (this.destroyed) return;
    if (cached.hit && !cached.needsPass2) {
      this.decoding = false;
      this.passStage = 'done';
      return;
    }

    if (cached.hit && cached.needsPass2) {
      // Cache had Pass 1 frames; wait until entrance settles, then fill Pass 2 cleanly
      await this.waitUntilPass2Allowed();
      if (this.destroyed) return;
    }

    this.decoding = true;
    this.passStage = this.pass1Completed ? 'pass2' : 'pass1';

    let prefetchedBuffer: ArrayBuffer | undefined;
    try {
      const res = await fetch(this.activeVideoUrl, { mode: 'cors' });
      if (res.ok && !this.destroyed) {
        prefetchedBuffer = await res.arrayBuffer();
      }
    } catch {
      prefetchedBuffer = undefined;
    }

    if (this.destroyed) return;

    try {
      if (typeof Worker !== 'undefined' && prefetchedBuffer) {
        const workerBuffer = prefetchedBuffer.slice(0);
        const ok = await this.decodeViaWorker(
          this.activeVideoUrl,
          this.activeTier,
          workerBuffer
        );
        if (ok && this.isReady()) {
          this.pass1Completed = true;
          this.pass2Completed = true;
          this.decoding = false;
          if (this.frames.length > MAX_CAMERA_FRAMES) {
            this.frames = subsampleArrayUniform(this.frames, MAX_CAMERA_FRAMES);
          }
          await this.saveToCacheStorage(
            this.activeVideoUrl,
            this.expectedFrameCount || this.frames.length,
            2,
            this.activeTier
          );
          this.passStage = 'done';
          return;
        }
      }

      const hasWebCodecs =
        typeof VideoDecoder !== 'undefined' &&
        typeof EncodedVideoChunk !== 'undefined';

      if (hasWebCodecs && !this.destroyed) {
        const ok = await this.decodeViaWebCodecs(
          this.activeVideoUrl,
          this.activeTier,
          prefetchedBuffer
        );
        if (ok && this.isReady()) {
          this.pass1Completed = true;
          this.pass2Completed = true;
          this.decoding = false;
          if (this.frames.length > MAX_CAMERA_FRAMES) {
            this.frames = subsampleArrayUniform(this.frames, MAX_CAMERA_FRAMES);
          }
          await this.saveToCacheStorage(
            this.activeVideoUrl,
            this.expectedFrameCount || this.frames.length,
            2,
            this.activeTier
          );
          this.passStage = 'done';
          return;
        }
      }
    } catch {
      // Fall through to RVFC fallback
    }

    try {
      if (!this.destroyed && !this.pass1Completed) {
        await this.decodeViaRvfcFallback(this.activeVideoUrl);
        if (this.isReady()) {
          this.pass1Completed = true;
          this.pass2Completed = true;
          this.decoding = false;
          this.passStage = 'done';
          this.onPass1Ready(true);
          return;
        }
      }
    } catch {
      // Cache stays not-ready; runCamera gracefully falls back to crossfade
    }

    this.decoding = false;
    if (!this.isReady()) {
      this.passStage = 'error';
    }
  }

  private onPass1Ready(saveToCache: boolean) {
    this.frames.sort((a, b) => a.timestampUs - b.timestampUs);
    this.pass1Completed = true;
    this.primed = true;
    this.primeInitialBitmaps();
    this.notifyReadyListeners();

    if (saveToCache) {
      void this.saveToCacheStorage(
        this.activeVideoUrl,
        this.expectedFrameCount || this.frames.length,
        1,
        this.activeTier
      );
    }
  }

  private primeInitialBitmaps() {
    if (this.destroyed || this.frames.length === 0) return;

    this.drawFirstFrame();

    const midIndices = [
      Math.round(0.45 * (this.frames.length - 1)),
      Math.round(0.5 * (this.frames.length - 1)),
      Math.round(0.55 * (this.frames.length - 1)),
    ];
    for (const idx of midIndices) {
      if (idx > 0 && idx < this.frames.length) {
        this.decodeBitmapAtIndex(idx, false);
      }
    }
  }

  private drawFirstFrame() {
    if (this.destroyed || this.frames.length === 0 || !this.canvas || !this.ctx) {
      return;
    }
    this.decodeBitmapAtIndex(0, true);
  }

  private decodeBitmapAtIndex(idx: number, drawImmediately: boolean) {
    if (idx < 0 || idx >= this.frames.length) return;
    const frame = this.frames[idx];
    const key = frame.timestampUs;

    if (this.bitmaps.has(key)) {
      if (drawImmediately) {
        this.drawBitmapToCanvas(key, this.bitmaps.get(key)!);
      }
      return;
    }
    if (this.inFlight.has(key)) return;

    this.inFlight.add(key);
    createImageBitmap(frame.blob)
      .then((bmp) => {
        if (this.destroyed) {
          bmp.close();
          return;
        }
        this.addDecodedBitmap(key, bmp);
        if (drawImmediately || this.frames[this.lastIndex]?.timestampUs === key) {
          this.drawBitmapToCanvas(key, bmp);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.inFlight.delete(key);
      });
  }

  private decodeViaWorker(
    videoUrl: string,
    tier: Tier,
    prefetchedBuffer?: ArrayBuffer
  ): Promise<boolean> {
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
          | { type: 'meta'; expectedFrameCount: number; pass1TargetCount: number }
          | { type: 'frame'; pass: 1 | 2; timestampUs: number; buffer: ArrayBuffer }
          | { type: 'pass1-done' }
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
          this.passStage = 'pass1';
        } else if (msg.type === 'frame') {
          const blob = new Blob([msg.buffer], { type: 'image/jpeg' });
          this.insertSortedFrame(msg.timestampUs, blob);
          if (msg.pass === 1 && !this.primed && this.isReady()) {
            this.primed = true;
            this.primeInitialBitmaps();
            this.notifyReadyListeners();
          }
        } else if (msg.type === 'pass1-done') {
          this.passStage = this.pass2Allowed ? 'pass2' : 'waiting-pass2';
          this.onPass1Ready(true);
        } else if (msg.type === 'done') {
          finish(this.frames.length > 0);
        } else if (msg.type === 'fallback') {
          finish(false);
        }
      };

      worker.onerror = () => finish(false);

      if (prefetchedBuffer) {
        worker.postMessage(
          { type: 'start', buffer: prefetchedBuffer, tier },
          [prefetchedBuffer]
        );
      } else {
        worker.postMessage({ type: 'start', videoUrl, tier });
      }
      if (this.pass2Allowed) {
        worker.postMessage({ type: 'allow-pass2' });
      }
      if (typeof document !== 'undefined' && document.hidden) {
        worker.postMessage({ type: 'hidden', hidden: true });
      }
    });
  }

  private async decodeViaWebCodecs(
    videoUrl: string,
    tier: Tier,
    existingBuffer?: ArrayBuffer
  ): Promise<boolean> {
    let buffer = existingBuffer;
    if (!buffer) {
      const res = await fetch(videoUrl, { mode: 'cors' });
      if (!res.ok) return false;
      buffer = await res.arrayBuffer();
    }
    if (this.destroyed) return false;

    const track = parseMp4VideoTrack(buffer);
    const support = await VideoDecoder.isConfigSupported({
      codec: track.codec,
      description: track.description,
    });
    if (!support.supported) return false;

    const cfg = getCameraTierConfig(tier);
    const step = computeEffectiveSampleStep(track.samples.length, cfg.frameStep);
    const pass1Set = computePass1SampleSet(track.samples.length, PASS1_TARGET_COUNT);
    const pass2Set = new Set<number>();
    if (tier !== 'low') {
      for (let i = 0; i < track.samples.length; i += step) {
        if (!pass1Set.has(i)) pass2Set.add(i);
      }
    }
    this.expectedFrameCount = pass1Set.size + pass2Set.size;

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

    const octx = offscreen.getContext('2d', {
      willReadFrequently: true,
      alpha: false,
    }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!octx) return false;
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'low';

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

    const runPass = async (targetSet: Set<number>, batchYield: number, pass: 1 | 2) => {
      if (targetSet.size === 0 || this.destroyed) return true;
      let encodeChain = Promise.resolve();
      let decoderError: Error | null = null;
      let decodedOutputIndex = 0;
      let encodedInBatch = 0;
      let pendingEncodes = 0;

      const decoder = new VideoDecoder({
        output: (frame: VideoFrame) => {
          const currentOutputIdx = decodedOutputIndex++;
          if (!targetSet.has(currentOutputIdx) || this.destroyed) {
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

              const blob = await encodeOffscreenBlob();
              if (blob && !this.destroyed) {
                this.insertSortedFrame(ts, blob);
                if (pass === 1 && !this.primed && this.isReady()) {
                  this.primed = true;
                  this.primeInitialBitmaps();
                  this.notifyReadyListeners();
                }
                encodedInBatch++;
                if (encodedInBatch >= batchYield) {
                  encodedInBatch = 0;
                  await yieldMacrotask();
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

        const sample = track.samples[i];
        const chunk = new EncodedVideoChunk({
          type: sample.isKey ? 'key' : 'delta',
          timestamp: sample.timestampUs,
          duration: sample.durationUs,
          data: bytes.subarray(sample.offset, sample.offset + sample.size),
        });
        decoder.decode(chunk);

        while (
          !this.destroyed &&
          !decoderError &&
          (decoder.decodeQueueSize > batchYield || pendingEncodes >= batchYield)
        ) {
          await yieldMacrotask();
        }
      }

      await decoder.flush();
      decoder.close();
      await encodeChain;
      return !decoderError;
    };

    this.passStage = 'pass1';
    const pass1Ok = await runPass(pass1Set, PASS1_BATCH_YIELD, 1);
    if (!pass1Ok || this.frames.length === 0 || this.destroyed) return false;
    this.onPass1Ready(true);

    if (pass2Set.size > 0) {
      this.passStage = this.pass2Allowed ? 'pass2' : 'waiting-pass2';
      await this.waitUntilPass2Allowed();
      if (this.destroyed) return false;
      this.passStage = 'pass2';
      await runPass(pass2Set, PASS2_BATCH_YIELD, 2);
    }

    return this.frames.length > 0;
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
      this.expectedFrameCount = this.frames.length;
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

    const targetKey = this.frames[target]?.timestampUs;
    const shouldPrefetch =
      (targetKey !== undefined && !this.bitmaps.has(targetKey)) ||
      (this.scrubCounter++ & 1) === 0 ||
      target === 0 ||
      target === total - 1;
    if (shouldPrefetch) {
      this.prefetchWindow(target, this.lastDir);
    }

    this.drawNearestDecoded(target);
    this.evictFarBitmaps(targetKey ?? null);
  }

  private addDecodedBitmap(key: number, bmp: ImageBitmap) {
    if (!this.bitmaps.has(key)) {
      this.decodedKeys.push(key);
    }
    this.bitmaps.set(key, bmp);
  }

  private removeDecodedBitmap(key: number) {
    const existing = this.bitmaps.get(key);
    if (existing) {
      existing.close();
      this.bitmaps.delete(key);
    }
    const pos = this.decodedKeys.indexOf(key);
    if (pos !== -1) {
      this.decodedKeys.splice(pos, 1);
    }
  }

  private prefetchWindow(targetIdx: number, dir: 1 | -1) {
    const total = this.frames.length;

    for (let step = 0; step <= 3; step++) {
      const idx = targetIdx + step * dir;
      if (idx < 0 || idx >= total) continue;
      const frame = this.frames[idx];
      const key = frame.timestampUs;
      if (this.bitmaps.has(key) || this.inFlight.has(key)) continue;
      if (this.inFlight.size >= 4) break;

      this.inFlight.add(key);
      createImageBitmap(frame.blob)
        .then((bmp) => {
          if (this.destroyed) {
            bmp.close();
            return;
          }
          this.addDecodedBitmap(key, bmp);
          if (this.frames[this.lastIndex]?.timestampUs === key) {
            this.drawNearestDecoded(this.lastIndex);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.inFlight.delete(key);
        });
    }
  }

  private drawBitmapToCanvas(key: number, bmp: ImageBitmap) {
    if (!this.ctx || !this.canvas) return;
    if (this.canvas.width <= 0 || this.canvas.height <= 0) {
      this.applyCanvasResolution();
    }
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (cw <= 0 || ch <= 0) return;

    this.lastDrawnBestKey = key;
    this.lastTransitionDrawnKeys.add(key);
    this.lastTransitionDrawnCount = this.lastTransitionDrawnKeys.size;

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

  private drawNearestDecoded(targetIdx: number) {
    if (!this.ctx || !this.canvas || this.frames.length === 0) return;
    const targetFrame = this.frames[Math.max(0, Math.min(this.frames.length - 1, targetIdx))];
    const targetKey = targetFrame.timestampUs;
    let bestKey: number | null = null;

    if (this.bitmaps.has(targetKey)) {
      bestKey = targetKey;
    } else {
      let bestDist = Infinity;
      const len = this.decodedKeys.length;
      for (let i = 0; i < len; i++) {
        const key = this.decodedKeys[i];
        const delta = (targetKey - key) * this.lastDir;
        if (delta >= 0 && delta < bestDist) {
          bestDist = delta;
          bestKey = key;
        }
      }
      if (bestKey === null) {
        for (let i = 0; i < len; i++) {
          const key = this.decodedKeys[i];
          const dist = Math.abs(targetKey - key);
          if (dist < bestDist) {
            bestDist = dist;
            bestKey = key;
          }
        }
      }
    }

    if (bestKey === null || bestKey === this.lastDrawnBestKey) return;

    const bmp = this.bitmaps.get(bestKey);
    if (!bmp) return;

    this.drawBitmapToCanvas(bestKey, bmp);
  }

  private evictFarBitmaps(targetKey: number | null) {
    while (this.bitmaps.size > MAX_DECODED_BITMAPS) {
      let furthestKey: number | null = null;
      let maxDist = -1;
      for (let i = 0; i < this.decodedKeys.length; i++) {
        const key = this.decodedKeys[i];
        if (targetKey !== null && key === targetKey) continue;
        const dist = targetKey === null ? 0 : Math.abs(key - targetKey);
        if (dist > maxDist) {
          maxDist = dist;
          furthestKey = key;
        }
      }
      if (furthestKey === null) break;
      this.removeDecodedBitmap(furthestKey);
    }
  }

  public releaseBitmapsExceptCurrent() {
    const targetKey = this.frames[this.lastIndex]?.timestampUs ?? null;
    const keepKey =
      targetKey !== null && this.bitmaps.has(targetKey)
        ? targetKey
        : this.lastDrawnBestKey;

    for (let i = this.decodedKeys.length - 1; i >= 0; i--) {
      const key = this.decodedKeys[i];
      if (key !== keepKey) {
        this.removeDecodedBitmap(key);
      }
    }
  }

  private releaseAllBitmaps() {
    for (const bmp of this.bitmaps.values()) {
      bmp.close();
    }
    this.bitmaps.clear();
    this.decodedKeys = [];
    this.lastDrawnBestKey = null;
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
    for (const resolve of this.visibilityResolvers.splice(0)) resolve();
    for (const resolve of this.pass2Resolvers.splice(0)) resolve();
    this.readyListeners.clear();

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
