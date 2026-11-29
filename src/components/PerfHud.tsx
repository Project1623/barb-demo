import React, { useEffect, useRef } from 'react';
import { getTier, isCameraDisabled } from '../utils/quality';

interface PerfHudProps {
  getCameraActive: () => boolean;
}

const HUD_STYLE: React.CSSProperties = {
  position: 'fixed',
  left: '12px',
  bottom: '12px',
  zIndex: 2147483647,
  pointerEvents: 'none',
  margin: 0,
  padding: '8px 10px',
  borderRadius: '8px',
  background: 'rgba(10, 8, 7, 0.84)',
  border: '1px solid rgba(255, 224, 178, 0.22)',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
  color: '#f4ebe1',
  fontFamily:
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  fontSize: '11px',
  lineHeight: 1.45,
  letterSpacing: '0.02em',
  whiteSpace: 'pre',
  userSelect: 'none',
};

export const PerfHud: React.FC<PerfHudProps> = ({ getCameraActive }) => {
  const preRef = useRef<HTMLPreElement | null>(null);
  const getCameraActiveRef = useRef(getCameraActive);
  getCameraActiveRef.current = getCameraActive;

  useEffect(() => {
    const frameTimes = new Float64Array(60);
    let writeIdx = 0;
    let filledCount = 0;
    let lastFrameTs: number | null = null;
    let longTaskCount = 0;
    let rafId: number | null = null;
    let observer: PerformanceObserver | null = null;

    if (
      typeof PerformanceObserver !== 'undefined' &&
      Array.isArray(PerformanceObserver.supportedEntryTypes) &&
      PerformanceObserver.supportedEntryTypes.includes('longtask')
    ) {
      try {
        observer = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          for (let i = 0; i < entries.length; i++) {
            if (entries[i].duration > 50) {
              longTaskCount++;
            }
          }
        });
        observer.observe({ type: 'longtask', buffered: true });
      } catch {
        observer = null;
      }
    }

    const onVisibility = () => {
      if (!document.hidden) {
        lastFrameTs = null;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const tick = (now: number) => {
      if (document.hidden) {
        lastFrameTs = null;
      } else {
        if (lastFrameTs !== null) {
          const dt = now - lastFrameTs;
          if (dt > 0 && dt < 1000) {
            frameTimes[writeIdx] = dt;
            writeIdx = (writeIdx + 1) % 60;
            if (filledCount < 60) filledCount++;
          }
        }
        lastFrameTs = now;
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

      const tier = getTier();
      const camFrames = !isCameraDisabled() && getCameraActiveRef.current();
      const camLabel = isCameraDisabled()
        ? 'crossfade'
        : camFrames
          ? 'frames'
          : 'warming/crossfade';

      el.textContent = [
        `tier: ${tier}`,
        `frame(60): ${filledCount > 0 ? avgMs.toFixed(1) : '--'} ms`,
        `LT >50ms: ${longTaskCount}`,
        `cam: ${camLabel}`,
      ].join('\n');
    };

    renderText();
    const intervalId = window.setInterval(renderText, 500);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
    };
  }, []);

  return <pre ref={preRef} style={HUD_STYLE} data-testid="perf-hud" aria-hidden="true" />;
};
