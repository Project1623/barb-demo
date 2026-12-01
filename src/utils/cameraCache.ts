import {
  computeBoundedCanvasSize,
  computeCoverCrop,
  getCameraTierConfig,
  hasSequentialTimestamps,
  MAX_CAMERA_FRAMES,
  MAX_DECODED_BITMAPS,
  packCameraFrames,
  subsampleArrayUniform,
  unpackCameraFrames,
} from './cameraConfig';
import { getTier, subscribeTierChange, type Tier } from './quality';
import { decodeMp4WithWebCodecs } from './webCodecsDecode';

interface CachedFrameBlob {
  timestampUs: number;
  blob: Blob;
}

export type CameraPassStage = 'idle' | 'cache' | 'pass1' | 'waiting-pass2' | 'pass2' | 'done' | 'error';
export type CameraCacheStatus = 'unknown' | 'hit' | 'miss' | 'saved' | 'unavailable';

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
const flush = (list: Array<() => void>) => list.splice(0).forEach((fn) => fn());
const toAbsUrl = (url: string) => {
  try {
    return typeof window === 'undefined' ? url : new URL(url, window.location.href).href;
  } catch {
    return url;
  }
};

export class CameraFrameCache {
  private frames: CachedFrameBlob[] = [];
  private bitmaps = new Map<number, ImageBitmap>();
  private decodedKeys: number[] = [];
  private inFlight = new Set<number>();

  private lastDir: 1 | -1 = 1;
  private lastIndex = 0;
  private lastDrawnBestKey: number | null = null;
  private scrubCounter = 0;
  private expectedFrameCount = 0;
  private pass1Completed = false;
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
  private visWaiters: Array<() => void> = [];
  private pass2Allowed = false;
  private pass2Waiters: Array<() => void> = [];
  private readyListeners = new Set<() => void>();
  private onVis: (() => void) | null = null;
  private worker: Worker | null = null;

  private activeVideoUrl = '';
  private activeTier: Tier = getTier();
  private cacheSaveSeq = 0;
  private cacheSaveChain: Promise<void> = Promise.resolve();
  private destroyed = false;
  private loadingStarted = false;

  constructor() {
    this.unsubTier = subscribeTierChange((_, disabled) => {
      if (this.destroyed) return;
      if (disabled) this.releaseAllBitmaps();
      else this.scheduleCanvasResize(true);
    });
    if (typeof document !== 'undefined') {
      this.onVis = () => {
        this.worker?.postMessage({ type: 'hidden', hidden: document.hidden });
        if (!document.hidden) flush(this.visWaiters);
      };
      document.addEventListener('visibilitychange', this.onVis);
    }
  }

  public attachCanvas(canvas: HTMLCanvasElement | null) {
    this.detachResize();
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.lastDrawnBestKey = null;
    if (!canvas || !this.ctx) return;

    this.applyCanvasSmoothing();
    this.applyCanvasResolution();
    if (this.frames.length > 0 && this.isReady()) this.decodeBitmapAtIndex(0, true);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleCanvasResize(false));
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
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    if (immediate) {
      this.resizeTimer = null;
      this.applyCanvasResolution();
      return;
    }
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      this.applyCanvasResolution();
    }, 150);
  }

  private applyCanvasResolution() {
    if (this.destroyed || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const rawW = rect.width || window.innerWidth || 1280;
    const rawH = rect.height || window.innerHeight || 720;
    if (rawW <= 0 || rawH <= 0) return;

    const cfg = getCameraTierConfig(getTier());
    const { width, height } = computeBoundedCanvasSize(
      rawW,
      rawH,
      Math.min(window.devicePixelRatio || 1, cfg.dprCap),
      cfg.width,
      cfg.height
    );

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.applyCanvasSmoothing();
      this.lastDrawnBestKey = null;
      if (this.bitmaps.size > 0 && this.frames.length > 0) {
        this.drawNearestDecoded(Math.min(this.frames.length - 1, Math.max(0, this.lastIndex)));
      }
    }
  }

  private detachResize() {
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private waitIfHidden(): Promise<void> {
    if (this.destroyed || typeof document === 'undefined' || !document.hidden) return Promise.resolve();
    return new Promise((r) => this.visWaiters.push(r));
  }

  private waitForPass2(): Promise<void> {
    return this.destroyed || this.pass2Allowed ? Promise.resolve() : new Promise((r) => this.pass2Waiters.push(r));
  }

  public allowPass2() {
    if (this.pass2Allowed || this.destroyed) return;
    this.pass2Allowed = true;
    this.worker?.postMessage({ type: 'allow-pass2' });
    flush(this.pass2Waiters);
  }

  public isReady(): boolean {
    return this.frames.length >= 20 && hasSequentialTimestamps(this.frames.map((f) => f.timestampUs), 20);
  }

  public waitUntilReady(timeoutMs: number): Promise<boolean> {
    if (this.isReady()) return Promise.resolve(true);
    if (this.destroyed || timeoutMs <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: boolean) => {
        if (settled) return;
        settled = true;
        this.readyListeners.delete(onReady);
        window.clearTimeout(timer);
        resolve(val);
      };
      const onReady = () => this.isReady() && done(true);
      const timer = window.setTimeout(() => done(this.isReady()), timeoutMs);
      this.readyListeners.add(onReady);
    });
  }

  private notifyReadyListeners() {
    if (!this.isReady() || this.readyListeners.size === 0) return;
    for (const fn of Array.from(this.readyListeners)) fn();
  }

  public getFrameCount = () => this.frames.length;
  public isCameraActive = () => this.isReady() && !this.destroyed;
  public getLastTransitionDrawnCount = () => this.lastTransitionDrawnCount;

  public beginTransitionTracking() {
    this.lastTransitionDrawnKeys.clear();
    this.lastTransitionDrawnCount = 0;
    this.lastDrawnBestKey = null;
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
    let lo = 0;
    let hi = len - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const mts = this.frames[mid].timestampUs;
      if (mts === timestampUs) {
        this.frames[mid] = { timestampUs, blob };
        return;
      }
      if (mts < timestampUs) lo = mid + 1;
      else hi = mid - 1;
    }
    this.frames.splice(lo, 0, { timestampUs, blob });
  }

  private async loadFromCacheStorage(url: string, tier: Tier) {
    if (typeof caches === 'undefined') {
      this.cacheStatus = 'unavailable';
      return { hit: false, needsPass2: false };
    }
    try {
      const cache = await caches.open(CAMERA_CACHE_NAME);
      const key = (await cache.keys()).find((r) => r.url === url || r.url.startsWith(`${url}#`));
      const res = key ? await cache.match(key) : null;
      const resTier = res?.headers.get('X-Camera-Tier');
      if (!res || (resTier && resTier !== tier)) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }
      const unpacked = unpackCameraFrames(await res.arrayBuffer());
      if (!unpacked || !hasSequentialTimestamps(unpacked.frames.map((f) => f.timestampUs), 20)) {
        this.cacheStatus = 'miss';
        return { hit: false, needsPass2: false };
      }
      this.expectedFrameCount = unpacked.totalFrames;
      this.frames = unpacked.frames.map((f) => ({
        timestampUs: f.timestampUs,
        blob: new Blob([f.buffer], { type: 'image/jpeg' }),
      }));
      this.cacheStatus = 'hit';
      const done = unpacked.pass >= 2 || tier === 'low';
      this.passStage = done ? 'done' : 'waiting-pass2';
      this.decoding = !done;
      this.onPass1Ready(false);
      return { hit: true, needsPass2: !done && unpacked.totalFrames > this.frames.length };
    } catch {
      this.cacheStatus = 'unavailable';
      return { hit: false, needsPass2: false };
    }
  }

  private saveToCacheStorage(url: string, totalFrames: number, pass: 1 | 2, tier: Tier) {
    if (this.destroyed || typeof caches === 'undefined' || this.frames.length === 0) return Promise.resolve();
    const seq = ++this.cacheSaveSeq;
    const task = async () => {
      if (this.destroyed || seq !== this.cacheSaveSeq || this.frames.length === 0) return;
      try {
        const snap = this.frames.slice();
        const inputs = [];
        for (let i = 0; i < snap.length; i++) {
          if (this.destroyed || seq !== this.cacheSaveSeq) return;
          inputs.push({ timestampUs: snap[i].timestampUs, bytes: new Uint8Array(await snap[i].blob.arrayBuffer()) });
          if ((i & 15) === 15) await new Promise((r) => setTimeout(r, 0));
        }
        if (this.destroyed || seq !== this.cacheSaveSeq) return;
        const payload = packCameraFrames(pass, totalFrames, inputs);
        const cache = await caches.open(CAMERA_CACHE_NAME);
        const cacheKey = `${url}#${totalFrames}`;
        for (const req of await cache.keys()) {
          if ((req.url === url || req.url.startsWith(`${url}#`)) && req.url !== cacheKey) {
            await cache.delete(req);
          }
        }
        if (this.destroyed || seq !== this.cacheSaveSeq) return;
        await cache.put(
          cacheKey,
          new Response(payload, {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream', 'X-Camera-Tier': tier },
          })
        );
        if (this.cacheStatus !== 'hit') this.cacheStatus = 'saved';
      } catch {
        if (this.cacheStatus === 'unknown' || this.cacheStatus === 'miss') this.cacheStatus = 'unavailable';
      }
    };
    this.cacheSaveChain = this.cacheSaveChain.then(task, task);
    return this.cacheSaveChain;
  }

  public async preload(videoUrl: string): Promise<void> {
    if (this.loadingStarted || this.destroyed) return;
    this.loadingStarted = true;
    this.activeTier = getTier();
    this.activeVideoUrl = toAbsUrl(videoUrl);
    this.passStage = 'cache';

    const cached = await this.loadFromCacheStorage(this.activeVideoUrl, this.activeTier);
    if (this.destroyed) return;
    if (cached.hit && !cached.needsPass2) {
      this.decoding = false;
      this.passStage = 'done';
      return;
    }
    if (cached.hit && cached.needsPass2) {
      await this.waitForPass2();
      if (this.destroyed) return;
    }

    this.decoding = true;
    this.passStage = this.pass1Completed ? 'pass2' : 'pass1';

    let buffer: ArrayBuffer | undefined;
    try {
      const res = await fetch(this.activeVideoUrl, { mode: 'cors' });
      if (res.ok && !this.destroyed) buffer = await res.arrayBuffer();
    } catch {
      buffer = undefined;
    }
    if (this.destroyed) return;

    const finalize = async () => {
      this.pass1Completed = true;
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
    };

    try {
      if (typeof Worker !== 'undefined' && buffer) {
        if ((await this.decodeViaWorker(this.activeTier, buffer.slice(0))) && this.isReady()) {
          await finalize();
          return;
        }
      }
      if (buffer && !this.destroyed) {
        const ok = await decodeMp4WithWebCodecs(buffer, this.activeTier, {
          isDestroyed: () => this.destroyed,
          waitIfPaused: () => this.waitIfHidden(),
          waitForPass2: () => this.waitForPass2(),
          onMeta: (exp) => {
            this.expectedFrameCount = exp;
            this.passStage = 'pass1';
          },
          onFrame: (pass, ts, blob) => {
            this.insertSortedFrame(ts, blob);
            if (pass === 1 && !this.primed && this.isReady()) {
              this.primed = true;
              this.primeInitialBitmaps();
              this.notifyReadyListeners();
            }
          },
          onPass1Done: () => {
            this.passStage = this.pass2Allowed ? 'pass2' : 'waiting-pass2';
            this.onPass1Ready(true);
          },
          onStagePass2: () => {
            this.passStage = 'pass2';
          },
        });
        if (ok && this.isReady()) {
          await finalize();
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
          this.decoding = false;
          this.passStage = 'done';
          this.onPass1Ready(true);
          return;
        }
      }
    } catch {
      // Gracefully leave cache unready
    }

    this.decoding = false;
    if (!this.isReady()) this.passStage = 'error';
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
    if (this.canvas && this.ctx) this.decodeBitmapAtIndex(0, true);
    const last = this.frames.length - 1;
    for (const frac of [0.45, 0.5, 0.55]) {
      const idx = Math.round(frac * last);
      if (idx > 0 && idx < this.frames.length) this.decodeBitmapAtIndex(idx, false);
    }
  }

  private decodeBitmapAtIndex(idx: number, drawNow: boolean) {
    const frame = this.frames[idx];
    if (!frame) return;
    const key = frame.timestampUs;
    const cached = this.bitmaps.get(key);
    if (cached) {
      if (drawNow) this.drawBitmapToCanvas(key, cached);
      return;
    }
    if (this.inFlight.has(key)) return;

    this.inFlight.add(key);
    createImageBitmap(frame.blob)
      .then((bmp) => {
        if (this.destroyed) return bmp.close();
        if (!this.bitmaps.has(key)) this.decodedKeys.push(key);
        this.bitmaps.set(key, bmp);
        if (drawNow || this.frames[this.lastIndex]?.timestampUs === key) {
          this.drawBitmapToCanvas(key, bmp);
        }
      })
      .catch(() => undefined)
      .finally(() => this.inFlight.delete(key));
  }

  private decodeViaWorker(tier: Tier, buffer: ArrayBuffer): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.destroyed) return resolve(false);
      let worker: Worker;
      try {
        worker = new Worker(new URL('./cameraWorker.ts', import.meta.url), { type: 'module' });
      } catch {
        return resolve(false);
      }

      this.worker = worker;
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        worker.terminate();
        if (this.worker === worker) this.worker = null;
        resolve(ok);
      };

      worker.onmessage = ({ data }: MessageEvent<
        | { type: 'meta'; expectedFrameCount: number }
        | { type: 'frame'; pass: 1 | 2; timestampUs: number; buffer: ArrayBuffer }
        | { type: 'pass1-done' | 'done' | 'fallback' }
      >) => {
        if (this.destroyed) return finish(false);
        if (data.type === 'meta') {
          this.expectedFrameCount = data.expectedFrameCount;
          this.passStage = 'pass1';
        } else if (data.type === 'frame') {
          this.insertSortedFrame(data.timestampUs, new Blob([data.buffer], { type: 'image/jpeg' }));
          if (data.pass === 1 && !this.primed && this.isReady()) {
            this.primed = true;
            this.primeInitialBitmaps();
            this.notifyReadyListeners();
          }
        } else if (data.type === 'pass1-done') {
          this.passStage = this.pass2Allowed ? 'pass2' : 'waiting-pass2';
          this.onPass1Ready(true);
        } else {
          finish(data.type === 'done' && this.frames.length > 0);
        }
      };

      worker.onerror = () => finish(false);
      worker.postMessage({ type: 'start', buffer, tier }, [buffer]);
      if (this.pass2Allowed) worker.postMessage({ type: 'allow-pass2' });
      if (typeof document !== 'undefined' && document.hidden) {
        worker.postMessage({ type: 'hidden', hidden: true });
      }
    });
  }

  private async decodeViaRvfcFallback(videoUrl: string): Promise<void> {
    if (this.destroyed) return;
    const cfg = getCameraTierConfig(getTier());
    const video = Object.assign(document.createElement('video'), {
      crossOrigin: 'anonymous',
      muted: true,
      playsInline: true,
      preload: 'auto',
      src: videoUrl,
    });
    const offscreen = Object.assign(document.createElement('canvas'), {
      width: cfg.width,
      height: cfg.height,
    });
    const octx = offscreen.getContext('2d');
    if (!octx) return;
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'low';

    const collected: CachedFrameBlob[] = [];
    let chain = Promise.resolve();
    let seen = 0;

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

      const rvfc = (video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
      }).requestVideoFrameCallback;

      if (typeof rvfc !== 'function') {
        cleanup();
        return resolve();
      }

      const onFrame = (_: number, meta: { mediaTime: number }) => {
        if (this.destroyed || video.ended) return;
        if (seen++ % cfg.frameStep === 0 && !document.hidden) {
          octx.drawImage(video, 0, 0, cfg.width, cfg.height);
          const ts = Math.round(meta.mediaTime * 1_000_000);
          chain = chain.then(async () => {
            const blob = await new Promise<Blob | null>((r) =>
              offscreen.toBlob((b) => r(b), 'image/jpeg', cfg.quality)
            );
            if (blob) collected.push({ timestampUs: ts, blob });
          });
        }
        rvfc.call(video, onFrame);
      };
      rvfc.call(video, onFrame);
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
    if (!this.isReady() || !this.ctx || !this.canvas || this.frames.length === 0) return;
    const total = this.frames.length;
    const target = Math.max(0, Math.min(total - 1, Math.round(progress * (total - 1))));
    if (target !== this.lastIndex) this.lastDir = target > this.lastIndex ? 1 : -1;
    this.lastIndex = target;

    const targetKey = this.frames[target]?.timestampUs;
    if (
      (targetKey !== undefined && !this.bitmaps.has(targetKey)) ||
      (this.scrubCounter++ & 1) === 0 ||
      target === 0 ||
      target === total - 1
    ) {
      for (let step = 0; step <= 3 && this.inFlight.size < 4; step++) {
        const idx = target + step * this.lastDir;
        if (idx >= 0 && idx < total) this.decodeBitmapAtIndex(idx, false);
      }
    }

    this.drawNearestDecoded(target);
    this.evictFarBitmaps(targetKey ?? null);
  }

  private removeDecodedBitmap(key: number) {
    this.bitmaps.get(key)?.close();
    this.bitmaps.delete(key);
    const pos = this.decodedKeys.indexOf(key);
    if (pos !== -1) this.decodedKeys.splice(pos, 1);
  }

  private drawBitmapToCanvas(key: number, bmp: ImageBitmap) {
    if (!this.ctx || !this.canvas) return;
    if (this.canvas.width <= 0 || this.canvas.height <= 0) this.applyCanvasResolution();
    const { width: cw, height: ch } = this.canvas;
    if (cw <= 0 || ch <= 0) return;

    this.lastDrawnBestKey = key;
    this.lastTransitionDrawnKeys.add(key);
    this.lastTransitionDrawnCount = this.lastTransitionDrawnKeys.size;
    const c = computeCoverCrop(bmp.width, bmp.height, cw, ch);
    this.ctx.drawImage(bmp, c.sx, c.sy, c.sw, c.sh, 0, 0, cw, ch);
  }

  private drawNearestDecoded(targetIdx: number) {
    if (!this.ctx || !this.canvas || this.frames.length === 0) return;
    const targetKey = this.frames[Math.min(this.frames.length - 1, Math.max(0, targetIdx))].timestampUs;
    let bestKey: number | null = this.bitmaps.has(targetKey) ? targetKey : null;

    if (bestKey === null) {
      let bestDist = Infinity;
      for (const key of this.decodedKeys) {
        const delta = (targetKey - key) * this.lastDir;
        if (delta >= 0 && delta < bestDist) {
          bestDist = delta;
          bestKey = key;
        }
      }
      if (bestKey === null) {
        for (const key of this.decodedKeys) {
          const dist = Math.abs(targetKey - key);
          if (dist < bestDist) {
            bestDist = dist;
            bestKey = key;
          }
        }
      }
    }

    if (bestKey !== null && bestKey !== this.lastDrawnBestKey) {
      const bmp = this.bitmaps.get(bestKey);
      if (bmp) this.drawBitmapToCanvas(bestKey, bmp);
    }
  }

  private evictFarBitmaps(targetKey: number | null) {
    while (this.bitmaps.size > MAX_DECODED_BITMAPS) {
      let furthest: number | null = null;
      let maxDist = -1;
      for (const key of this.decodedKeys) {
        if (targetKey !== null && key === targetKey) continue;
        const dist = targetKey === null ? 0 : Math.abs(key - targetKey);
        if (dist > maxDist) {
          maxDist = dist;
          furthest = key;
        }
      }
      if (furthest === null) break;
      this.removeDecodedBitmap(furthest);
    }
  }

  public releaseBitmapsExceptCurrent() {
    const targetKey = this.frames[this.lastIndex]?.timestampUs ?? null;
    const keepKey = targetKey !== null && this.bitmaps.has(targetKey) ? targetKey : this.lastDrawnBestKey;
    for (let i = this.decodedKeys.length - 1; i >= 0; i--) {
      if (this.decodedKeys[i] !== keepKey) this.removeDecodedBitmap(this.decodedKeys[i]);
    }
  }

  private releaseAllBitmaps() {
    this.bitmaps.forEach((bmp) => bmp.close());
    this.bitmaps.clear();
    this.decodedKeys = [];
    this.lastDrawnBestKey = null;
  }

  public destroy() {
    this.destroyed = true;
    this.detachResize();
    this.unsubTier?.();
    this.unsubTier = null;
    if (this.onVis && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVis);
      this.onVis = null;
    }
    flush(this.visWaiters);
    flush(this.pass2Waiters);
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
