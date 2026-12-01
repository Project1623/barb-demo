import React, { useEffect, useRef } from 'react';
import type { CameraDebugSnapshot } from '../utils/cameraCache';
import { getTier, isCameraDisabled } from '../utils/quality';

export type CameraFallbackReason = 'none' | 'no-cache' | 'not-ready' | 'reduced-motion' | 'tier-low';

export interface CamDebugState {
  cacheDebug: CameraDebugSnapshot | null;
  camActive: boolean;
  fallbackReason: CameraFallbackReason;
}

const HUD_BASE: React.CSSProperties = {
  position: 'fixed',
  left: 12,
  zIndex: 2147483647,
  pointerEvents: 'none',
  margin: 0,
  padding: '8px 10px',
  borderRadius: 8,
  background: 'rgba(10, 8, 7, 0.85)',
  border: '1px solid rgba(255, 224, 178, 0.24)',
  boxShadow: '0 6px 20px rgba(0, 0, 0, 0.55)',
  color: '#f4ebe1',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: 11,
  lineHeight: 1.4,
  whiteSpace: 'pre',
  userSelect: 'none',
};

function useFpsTracker(
  intervalMs: number,
  trackLongTasks: boolean,
  format: (avgMs: number | null, longTasks: number) => string
) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    const times = new Float64Array(60);
    let idx = 0;
    let filled = 0;
    let lastTs: number | null = null;
    let longTasks = 0;
    let rafId: number | null = null;
    let observer: PerformanceObserver | null = null;

    if (
      trackLongTasks &&
      typeof PerformanceObserver !== 'undefined' &&
      PerformanceObserver.supportedEntryTypes?.includes('longtask')
    ) {
      try {
        observer = new PerformanceObserver((list) => {
          list.getEntries().forEach((e) => {
            if (e.duration > 50) longTasks++;
          });
        });
        observer.observe({ type: 'longtask', buffered: true });
      } catch {
        observer = null;
      }
    }

    const onVis = () => {
      if (!document.hidden) lastTs = null;
    };
    document.addEventListener('visibilitychange', onVis);

    const tick = (now: number) => {
      if (document.hidden) lastTs = null;
      else {
        if (lastTs !== null) {
          const dt = now - lastTs;
          if (dt > 0 && dt < 1000) {
            times[idx] = dt;
            idx = (idx + 1) % 60;
            if (filled < 60) filled++;
          }
        }
        lastTs = now;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    const render = () => {
      if (!preRef.current) return;
      let avg: number | null = null;
      if (filled > 0) {
        let sum = 0;
        for (let i = 0; i < filled; i++) sum += times[i];
        avg = sum / filled;
      }
      preRef.current.textContent = formatRef.current(avg, longTasks);
    };

    render();
    const timer = window.setInterval(render, intervalMs);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [intervalMs, trackLongTasks]);

  return preRef;
}

export const CamDebugOverlay: React.FC<{ getState: () => CamDebugState }> = ({ getState }) => {
  const preRef = useFpsTracker(120, false, (avg) => {
    const s = getState();
    const d = s.cacheDebug;
    return [
      `frames: ${d ? `${d.framesCount}/${d.targetFrames > 0 ? d.targetFrames : '?'}` : '0/?'}`,
      `ready: ${Boolean(d?.ready)}`,
      `decoding: ${Boolean(d?.decoding)}`,
      `tier: ${getTier()}`,
      `camActive: ${s.camActive}`,
      `fallbackReason: ${s.fallbackReason}`,
      `drawnFrames: ${d?.drawnFrames ?? 0}`,
      `avgFrameMs: ${avg !== null ? avg.toFixed(1) : '--'}`,
      `pass: ${d?.passStage ?? 'idle'}`,
      `canvas: ${d ? `${d.canvasWidth}x${d.canvasHeight}` : '0x0'}`,
      `cache: ${d?.cacheStatus ?? 'unknown'}`,
    ].join('\n');
  });

  return <pre ref={preRef} style={{ ...HUD_BASE, top: 12 }} data-testid="cam-debug" aria-hidden="true" />;
};

export const PerfHud: React.FC<{ getCameraActive: () => boolean }> = ({ getCameraActive }) => {
  const preRef = useFpsTracker(500, true, (avg, longTasks) => {
    const disabled = isCameraDisabled();
    const camLabel = disabled ? 'crossfade' : getCameraActive() ? 'frames' : 'warming/crossfade';
    return [
      `tier: ${getTier()}`,
      `frame(60): ${avg !== null ? avg.toFixed(1) : '--'} ms`,
      `LT >50ms: ${longTasks}`,
      `cam: ${camLabel}`,
    ].join('\n');
  });

  return <pre ref={preRef} style={{ ...HUD_BASE, bottom: 12 }} data-testid="perf-hud" aria-hidden="true" />;
};
