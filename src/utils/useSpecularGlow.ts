import { useEffect, type RefObject } from 'react';
import { getTier } from './quality';

export function useSpecularGlow(
  targetRef: RefObject<HTMLElement | null>,
  active: boolean,
  delegateSelector?: string
) {
  useEffect(() => {
    if (!active) return;
    if (!window.matchMedia?.('(hover: hover)').matches) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (delegateSelector && !window.matchMedia?.('(pointer: fine)').matches) return;

    const container = targetRef.current;
    if (!container) return;

    let rafId: number | null = null;
    let lastX = 0;
    let lastY = 0;
    let hitEl: HTMLElement | null = delegateSelector ? null : container;

    const flush = () => {
      rafId = null;
      if (!hitEl || (delegateSelector && getTier() === 'low')) return;
      const rect = hitEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      hitEl.style.setProperty('--mx', `${(lastX - rect.left).toFixed(1)}px`);
      hitEl.style.setProperty('--my', `${(lastY - rect.top).toFixed(1)}px`);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      if (delegateSelector) {
        if (getTier() === 'low') return;
        const found = (e.target as HTMLElement | null)?.closest?.(delegateSelector) as HTMLElement | null;
        if (!found || !container.contains(found)) return;
        hitEl = found;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafId === null) rafId = window.requestAnimationFrame(flush);
    };

    const host = delegateSelector ? window : container;
    host.addEventListener('pointermove', onMove as EventListener, { passive: true });
    return () => {
      host.removeEventListener('pointermove', onMove as EventListener);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [targetRef, active, delegateSelector]);
}
