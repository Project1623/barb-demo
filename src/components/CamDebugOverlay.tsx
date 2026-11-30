import React, { useEffect, useRef } from 'react';
import type { CameraDebugSnapshot } from '../utils/cameraCache';
import { getTier } from '../utils/quality';

export type CameraFallbackReason =
  | 'none'
  | 'no-cache'
  | 'not-ready'
  | 'reduced-motion'
  | 'tier-low';

export interface CamDebugState {
  cacheDebug: CameraDebugSnapshot | null;
  camActive: boolean;
  fallbackReason: CameraFallbackReason;
}

interface CamDebugOverlayProps {
  getState: () => CamDebugState;
}

const OVERLAY_STYLE: React.CSSProperties = {
  position: 'fixed',
  top: '12px',
  left: '12px',
  zIndex: 2147483647,
  pointerEvents: 'none',
  margin: 0,
  padding: '8px 10px',
  borderRadius: '6px',
  background: 'rgba(10, 8, 7, 0.86)',
  border: '1px solid rgba(255, 224, 178, 0.25)',
  boxShadow: '0 6px 20px rgba(0, 0, 0, 0.55)',
  color: '#f4ebe1',
  fontFamily:
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  fontSize: '11px',
  lineHeight: 1.4,
  letterSpacing: '0.01em',
  whiteSpace: 'pre',
  userSelect: 'none',
};

export const CamDebugOverlay: React.FC<CamDebugOverlayProps> = ({ getState }) => {
  const preRef = useRef<HTMLPreElement | null>(null);
  const getStateRef = useRef(getState);
  getStateRef.current = getState;

  useEffect(() => {
    const frameTimes = new Float64Array(60);
    let writeIdx = 0;
    let filledCount = 0;
    let lastTs: number | null = null;
    let rafId: number | null = null;

    const onVisibility = () => {
      if (!document.hidden) lastTs = null;
    };
    document.addEventListener('visibilitychange', onVisibility);

    const tick = (now: number) => {
      if (document.hidden) {
        lastTs = null;
      } else {
        if (lastTs !== null) {
          const dt = now - lastTs;
          if (dt > 0 && dt < 1000) {
            frameTimes[writeIdx] = dt;
            writeIdx = (writeIdx + 1) % 60;
            if (filledCount < 60) filledCount++;
          }
        }
        lastTs = now;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    const renderText = () => {
      const el = preRef.current;
      if (!el) return;

      let avgMs = 0;
      if (filledCount > 0) {
        let sum = 0;
        for (let i = 0; i < filledCount; i++) {
          sum += frameTimes[i];
        }
        avgMs = sum / filledCount;
      }

      const state = getStateRef.current();
      const dbg = state.cacheDebug;
      const targetStr = dbg && dbg.targetFrames > 0 ? String(dbg.targetFrames) : '?';
      const framesStr = dbg ? `${dbg.framesCount}/${targetStr}` : '0/?';

      el.textContent = [
        `frames: ${framesStr}`,
        `ready: ${dbg ? String(dbg.ready) : 'false'}`,
        `decoding: ${dbg ? String(dbg.decoding) : 'false'}`,
        `tier: ${getTier()}`,
        `camActive: ${String(state.camActive)}`,
        `fallbackReason: ${state.fallbackReason}`,
        `drawnFrames: ${dbg ? dbg.drawnFrames : 0}`,
        `avgFrameMs: ${filledCount > 0 ? avgMs.toFixed(1) : '--'}`,
        `pass: ${dbg ? dbg.passStage : 'idle'}`,
        `canvas: ${dbg ? `${dbg.canvasWidth}x${dbg.canvasHeight}` : '0x0'}`,
        `cache: ${dbg ? dbg.cacheStatus : 'unknown'}`,
      ].join('\n');
    };

    renderText();
    const intervalId = window.setInterval(renderText, 120);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return <pre ref={preRef} style={OVERLAY_STYLE} data-testid="cam-debug" aria-hidden="true" />;
};
