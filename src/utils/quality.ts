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
const queryParam = (name: string) =>
  typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(name);

export function readBrowserEnv(): TierDetectionEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { cores: 8, memory: 8, reducedMotion: false, saveData: false, isMobile: false, dpr: 2 };
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return {
    cores: navigator.hardwareConcurrency || 8,
    memory: nav.deviceMemory ?? 8,
    reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    saveData: nav.connection?.saveData ?? false,
    effectiveType: nav.connection?.effectiveType,
    isMobile: window.matchMedia?.('(max-width: 820px)').matches ?? false,
    dpr: window.devicePixelRatio || 1,
    queryTier: queryParam('tier'),
  };
}

export const hasExplicitQueryTier = (env: TierDetectionEnv = readBrowserEnv()) =>
  Boolean(env.queryTier && VALID_TIERS.has(env.queryTier));

export const isExplicitLowTier = (env: TierDetectionEnv = readBrowserEnv()) =>
  env.queryTier === 'low';

export const isPerfHudEnabled = () => queryParam('perf') === '1';
export const isCamDebugEnabled = () => queryParam('camdebug') === '1';

export function isConstrainedConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(conn?.saveData) || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g';
}

export function detectTier(env: TierDetectionEnv = readBrowserEnv()): Tier {
  if (env.queryTier && VALID_TIERS.has(env.queryTier)) return env.queryTier as Tier;
  const cores = env.cores ?? 8;
  const memory = env.memory ?? 8;
  if (
    env.reducedMotion ||
    env.saveData ||
    env.effectiveType === '2g' ||
    env.effectiveType === 'slow-2g' ||
    cores <= 2 ||
    memory <= 2
  ) {
    return 'low';
  }
  if (cores <= 4 || memory <= 4 || (Boolean(env.isMobile) && (env.dpr ?? 1) <= 2)) {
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
  const isStrongDesktop = !isMobile && memory >= 8 && (env.cores ?? 8) >= 8;

  if (tier === 'low') {
    return { nextTier: 'low', disableCamera: (isMobile || memory <= 4) && avgFrameMs > 34 };
  }
  if (avgFrameMs > 22) {
    return {
      nextTier: tier === 'high' ? 'mid' : isStrongDesktop ? 'mid' : 'low',
      disableCamera: false,
    };
  }
  return { nextTier: tier, disableCamera: false };
}

let currentTier: Tier = detectTier();
let cameraDisabled = false;
let cameraTransitionPlayed = false;
let watchdogStarted = false;
let watchdogCompleted = false;
const listeners = new Set<(tier: Tier, cameraDisabled: boolean) => void>();

const syncDomTier = (tier: Tier) => {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.tier = tier;
  }
};
syncDomTier(currentTier);

export const TIER: Tier = currentTier;
export const getTier = (): Tier => currentTier;
export const isCameraDisabled = () => cameraDisabled || isExplicitLowTier();
export const markCameraTransitionPlayed = () => {
  cameraTransitionPlayed = true;
};
export const hasCameraTransitionPlayed = () => cameraTransitionPlayed;

export function setTier(nextTier: Tier, disableCamera = cameraDisabled): void {
  const changed = nextTier !== currentTier || disableCamera !== cameraDisabled;
  currentTier = nextTier;
  cameraDisabled = disableCamera;
  syncDomTier(nextTier);
  if (changed) listeners.forEach((fn) => fn(currentTier, cameraDisabled));
}

export function subscribeTierChange(fn: (tier: Tier, cameraDisabled: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function startFpsWatchdog(): () => void {
  if (watchdogStarted || watchdogCompleted || hasExplicitQueryTier() || typeof window === 'undefined') {
    return () => undefined;
  }
  const env = readBrowserEnv();
  if (!env.isMobile && (env.cores ?? 8) >= 8) {
    watchdogCompleted = true;
    return () => undefined;
  }

  watchdogStarted = true;
  let rafId: number | null = null;
  let warmup = 0;
  let count = 0;
  let sumDt = 0;
  let slowWins = 0;
  let disableWins = 0;
  let lastTime: number | null = null;
  let stopped = false;

  const onVis = () => {
    if (!document.hidden) lastTime = null;
  };
  document.addEventListener('visibilitychange', onVis);

  const stop = (completed = false) => {
    if (stopped) return;
    stopped = true;
    watchdogStarted = false;
    if (completed) watchdogCompleted = true;
    document.removeEventListener('visibilitychange', onVis);
    if (rafId !== null) cancelAnimationFrame(rafId);
  };

  const tick = (now: number) => {
    if (stopped) return;
    if (document.hidden) {
      lastTime = null;
      rafId = requestAnimationFrame(tick);
      return;
    }
    if (lastTime !== null) {
      if (warmup < 10) warmup++;
      else {
        sumDt += now - lastTime;
        if (++count >= 90) {
          const res = evaluateWatchdogWindow(sumDt / count, currentTier);
          const wantsDrop = res.nextTier !== currentTier;
          const wantsDisable = res.disableCamera && cameraTransitionPlayed;
          if (!wantsDrop && !wantsDisable) {
            stop(true);
            return;
          }
          if (wantsDrop && ++slowWins >= 2) {
            setTier(res.nextTier, cameraDisabled);
            if (!res.disableCamera) {
              stop(true);
              return;
            }
          }
          if (wantsDisable && ++disableWins >= 3) {
            setTier(res.nextTier, true);
            stop(true);
            return;
          }
          warmup = 0;
          count = 0;
          sumDt = 0;
        }
      }
    }
    lastTime = now;
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
  return () => stop(false);
}
