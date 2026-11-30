export type Tier = 'high' | 'mid' | 'low';

export interface TierDetectionEnv {
  cores?: number;
  memory?: number;
  reducedMotion?: boolean;
  saveData?: boolean;
  effectiveType?: string;
  isMobile?: boolean;
  dpr?: number;
  queryTier?: string | null;
}

const VALID_TIERS: ReadonlySet<string> = new Set(['high', 'mid', 'low']);

export function readBrowserEnv(): TierDetectionEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { cores: 8, memory: 8, reducedMotion: false, saveData: false, isMobile: false, dpr: 2 };
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };

  const params = new URLSearchParams(window.location.search);
  const queryTier = params.get('tier');

  return {
    cores: navigator.hardwareConcurrency || 8,
    memory: nav.deviceMemory ?? 8,
    reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    saveData: nav.connection?.saveData ?? false,
    effectiveType: nav.connection?.effectiveType,
    isMobile: window.matchMedia?.('(max-width: 820px)').matches ?? false,
    dpr: window.devicePixelRatio || 1,
    queryTier,
  };
}

export function hasExplicitQueryTier(env: TierDetectionEnv = readBrowserEnv()): boolean {
  return Boolean(env.queryTier && VALID_TIERS.has(env.queryTier));
}

export function isExplicitLowTier(env: TierDetectionEnv = readBrowserEnv()): boolean {
  return env.queryTier === 'low';
}

export function isPerfHudEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('perf') === '1';
}

export function isCamDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('camdebug') === '1';
}

export function detectTier(env: TierDetectionEnv = readBrowserEnv()): Tier {
  if (env.queryTier && VALID_TIERS.has(env.queryTier)) {
    return env.queryTier as Tier;
  }

  const cores = env.cores ?? 8;
  const memory = env.memory ?? 8;
  const reducedMotion = Boolean(env.reducedMotion);
  const saveData = Boolean(env.saveData);
  const effectiveType = env.effectiveType;
  const isMobile = Boolean(env.isMobile);
  const dpr = env.dpr ?? 1;

  if (
    reducedMotion ||
    saveData ||
    effectiveType === '2g' ||
    effectiveType === 'slow-2g' ||
    cores <= 2 ||
    memory <= 2
  ) {
    return 'low';
  }

  if (cores <= 4 || memory <= 4 || (isMobile && dpr <= 2)) {
    return 'mid';
  }

  return 'high';
}

export function evaluateWatchdogWindow(
  avgFrameMs: number,
  tier: Tier,
  env: TierDetectionEnv = readBrowserEnv()
): { nextTier: Tier; disableCamera: boolean } {
  const isMobile = Boolean(env.isMobile);
  const memory = env.memory ?? 8;
  const cores = env.cores ?? 8;
  const isStrongDesktop = !isMobile && memory >= 8 && cores >= 8;
  const allowCrossfade = isMobile || memory <= 4;

  if (tier === 'low') {
    return {
      nextTier: 'low',
      disableCamera: allowCrossfade && avgFrameMs > 34,
    };
  }

  if (avgFrameMs > 22) {
    if (tier === 'high') {
      return {
        nextTier: 'mid',
        disableCamera: false,
      };
    }

    // tier === 'mid': strong desktops never drop below 'mid'
    return {
      nextTier: isStrongDesktop ? 'mid' : 'low',
      disableCamera: false,
    };
  }

  return {
    nextTier: tier,
    disableCamera: false,
  };
}

let currentTier: Tier = detectTier();
let cameraDisabled = false;
let cameraTransitionPlayed = false;
let watchdogStarted = false;
let watchdogCompleted = false;
const listeners = new Set<(tier: Tier, cameraDisabled: boolean) => void>();

function applyTierToDom(tier: Tier) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.tier = tier;
  }
}

applyTierToDom(currentTier);

export const TIER: Tier = currentTier;

export function getTier(): Tier {
  return currentTier;
}

export function isCameraDisabled(): boolean {
  return cameraDisabled || isExplicitLowTier();
}

export function markCameraTransitionPlayed(): void {
  cameraTransitionPlayed = true;
}

export function hasCameraTransitionPlayed(): boolean {
  return cameraTransitionPlayed;
}

export function setTier(nextTier: Tier, disableCamera = cameraDisabled): void {
  const changed = nextTier !== currentTier || disableCamera !== cameraDisabled;
  currentTier = nextTier;
  cameraDisabled = disableCamera;
  applyTierToDom(nextTier);
  if (changed) {
    for (const listener of listeners) {
      listener(currentTier, cameraDisabled);
    }
  }
}

export function subscribeTierChange(
  listener: (tier: Tier, cameraDisabled: boolean) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Starts after hero-entrance completes.
 * Ignores the first 10 warmup frames of each window, then measures 90 frames.
 * Downgrades once ONLY if two consecutive 90-frame windows are slow.
 * Disabled completely when URL explicitly specifies ?tier=high|mid|low.
 */
export function startFpsWatchdog(): () => void {
  if (
    watchdogStarted ||
    watchdogCompleted ||
    hasExplicitQueryTier() ||
    typeof window === 'undefined' ||
    typeof performance === 'undefined'
  ) {
    return () => undefined;
  }

  const initialEnv = readBrowserEnv();
  const isStrongDesktop = !initialEnv.isMobile && (initialEnv.cores ?? 8) >= 8;
  if (isStrongDesktop) {
    watchdogCompleted = true;
    return () => undefined;
  }

  watchdogStarted = true;
  const WARMUP_FRAMES = 10;
  const WINDOW_FRAMES = 90;
  const REQUIRED_SLOW_WINDOWS = 2;
  const REQUIRED_MOBILE_DISABLE_WINDOWS = 3;

  let rafId: number | null = null;
  let warmupCount = 0;
  let frameCount = 0;
  let sumDt = 0;
  let slowWindows = 0;
  let disableCameraWindows = 0;
  let lastTime: number | null = null;
  let stopped = false;

  const onVisibility = () => {
    if (!document.hidden) {
      lastTime = null;
    }
  };

  document.addEventListener('visibilitychange', onVisibility);

  const stop = (completed = false) => {
    if (stopped) return;
    stopped = true;
    watchdogStarted = false;
    if (completed) watchdogCompleted = true;
    document.removeEventListener('visibilitychange', onVisibility);
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const tick = (now: number) => {
    if (stopped) return;

    if (document.hidden) {
      lastTime = null;
      rafId = window.requestAnimationFrame(tick);
      return;
    }

    if (lastTime !== null) {
      if (warmupCount < WARMUP_FRAMES) {
        warmupCount++;
      } else {
        const dt = now - lastTime;
        sumDt += dt;
        frameCount++;

        if (frameCount >= WINDOW_FRAMES) {
          const avg = sumDt / frameCount;
          const result = evaluateWatchdogWindow(avg, currentTier);
          const wantsTierDrop = result.nextTier !== currentTier;
          const wantsDisable =
            result.disableCamera && cameraTransitionPlayed;

          if (!wantsTierDrop && !wantsDisable) {
            slowWindows = 0;
            disableCameraWindows = 0;
            stop(true);
            return;
          }

          if (wantsTierDrop) {
            slowWindows++;
            if (slowWindows >= REQUIRED_SLOW_WINDOWS) {
              setTier(result.nextTier, cameraDisabled);
              if (!result.disableCamera) {
                stop(true);
                return;
              }
            }
          }

          if (wantsDisable) {
            disableCameraWindows++;
            if (disableCameraWindows >= REQUIRED_MOBILE_DISABLE_WINDOWS) {
              setTier(result.nextTier, true);
              stop(true);
              return;
            }
          }

          // Start consecutive confirmation window (with 10 warmup frames)
          warmupCount = 0;
          frameCount = 0;
          sumDt = 0;
        }
      }
    }

    lastTime = now;
    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);
  return () => stop(false);
}
