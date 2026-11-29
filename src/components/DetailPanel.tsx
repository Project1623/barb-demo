import React, { useEffect, useId, useRef } from 'react';
import { AnimatePresence, m, useReducedMotion, Variants } from 'motion/react';
import { DetailItem } from '../data/content';

interface DetailPanelProps {
  items: DetailItem[];
  activeIndex: number | null;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onBook: (item: DetailItem) => void;
  onExitComplete?: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const DetailPanel: React.FC<DetailPanelProps> = ({
  items,
  activeIndex,
  onChangeIndex,
  onClose,
  onBook,
  onExitComplete,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const onCloseRef = useRef(onClose);
  const onChangeIndexRef = useRef(onChangeIndex);
  onCloseRef.current = onClose;
  onChangeIndexRef.current = onChangeIndex;

  const isOpen =
    activeIndex !== null && activeIndex >= 0 && activeIndex < items.length;
  const currentItem = isOpen ? items[activeIndex] : null;
  const total = items.length;

  useEffect(() => {
    if (!isOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafFocus = window.requestAnimationFrame(() => {
      titleRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (total > 1 && e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        onChangeIndexRef.current((activeIndex! - 1 + total) % total);
        return;
      }
      if (total > 1 && e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        onChangeIndexRef.current((activeIndex! + 1) % total);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);

    const panel = panelRef.current;
    const canHover =
      Boolean(panel) &&
      (window.matchMedia?.('(hover: hover)').matches ?? false) &&
      !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

    let rafPointer: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const flush = () => {
      rafPointer = null;
      if (!panel) return;
      const rect = panel.getBoundingClientRect();
      panel.style.setProperty('--mx', `${(lastX - rect.left).toFixed(1)}px`);
      panel.style.setProperty('--my', `${(lastY - rect.top).toFixed(1)}px`);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafPointer === null) {
        rafPointer = window.requestAnimationFrame(flush);
      }
    };

    if (canHover && panel) {
      panel.addEventListener('pointermove', onPointerMove, { passive: true });
    }

    return () => {
      window.cancelAnimationFrame(rafFocus);
      window.removeEventListener('keydown', onKeyDown, true);
      if (canHover && panel) {
        panel.removeEventListener('pointermove', onPointerMove);
      }
      if (rafPointer !== null) {
        window.cancelAnimationFrame(rafPointer);
      }
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, activeIndex, total]);

  const backdropVariants: Variants = prefersReducedMotion
    ? {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.12 } },
        exit: { opacity: 0, transition: { duration: 0.12 } },
      }
    : {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.22 } },
        exit: { opacity: 0, transition: { duration: 0.2, ease: 'easeIn' } },
      };

  const panelVariants: Variants = prefersReducedMotion
    ? {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.12 } },
        exit: { opacity: 0, transition: { duration: 0.12 } },
      }
    : {
        hidden: { opacity: 0, y: 16 },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.32, ease: EASE_OUT_EXPO },
        },
        exit: {
          opacity: 0,
          y: 8,
          transition: { duration: 0.2, ease: 'easeIn' },
        },
      };

  const handlePrev = () => {
    if (activeIndex === null || total <= 1) return;
    onChangeIndex((activeIndex - 1 + total) % total);
  };

  const handleNext = () => {
    if (activeIndex === null || total <= 1) return;
    onChangeIndex((activeIndex + 1) % total);
  };

  return (
    <AnimatePresence mode="wait" onExitComplete={onExitComplete}>
      {currentItem && activeIndex !== null && (
        <m.div
          key="detail-panel-backdrop"
          className="modal-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <m.div
            ref={panelRef}
            className="modal-panel modal-detail detail-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            variants={panelVariants}
          >
            <div className="modal-header">
              <span className="modal-kicker">{currentItem.detailKicker}</span>
              <div className="detail-header-actions">
                <span className="detail-counter" aria-live="polite">
                  {activeIndex + 1} / {total}
                </span>
                <button
                  type="button"
                  className="modal-close"
                  onClick={onClose}
                  aria-label="Закрити"
                >
                  Закрити
                </button>
              </div>
            </div>

            <m.div
              key={currentItem.id}
              className="modal-detail-body detail-panel-body"
              initial={prefersReducedMotion ? { opacity: 0.8 } : { opacity: 0.4 }}
              animate={{
                opacity: 1,
                transition: { duration: prefersReducedMotion ? 0.12 : 0.18 },
              }}
            >
              <div className="detail-art-wrap">
                <div
                  className="modal-detail-art detail-panel-art"
                  style={{
                    backgroundImage: `url("${currentItem.image}")`,
                    ...(currentItem.bgPos
                      ? {
                          backgroundPosition: currentItem.bgPos,
                          backgroundSize: '200% 200%',
                        }
                      : currentItem.focus
                      ? {
                          backgroundPosition: currentItem.focus,
                        }
                      : {}),
                  }}
                />
                {total > 1 && (
                  <>
                    <button
                      type="button"
                      className="detail-nav-btn detail-nav-prev"
                      onClick={handlePrev}
                      aria-label="Попередній елемент"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      className="detail-nav-btn detail-nav-next"
                      onClick={handleNext}
                      aria-label="Наступний елемент"
                    >
                      ›
                    </button>
                  </>
                )}
              </div>

              <div className="modal-detail-copy">
                <h3
                  id={titleId}
                  ref={titleRef}
                  tabIndex={-1}
                  className="modal-detail-title detail-panel-title"
                >
                  {currentItem.detailTitle}
                </h3>
                {currentItem.detailSubtitle && (
                  <p className="detail-panel-subtitle">
                    {currentItem.detailSubtitle}
                  </p>
                )}
                <p className="modal-prose">{currentItem.detailBody}</p>

                <ul className="detail-bullets">
                  {currentItem.bullets.map((bullet) => (
                    <li key={bullet} className="detail-bullet">
                      {bullet}
                    </li>
                  ))}
                </ul>

                {(currentItem.meta.duration ||
                  currentItem.meta.price ||
                  currentItem.meta.master) && (
                  <div className="detail-meta">
                    {currentItem.meta.duration && (
                      <div className="detail-meta-item">
                        <span className="detail-meta-label">Тривалість</span>
                        <span className="detail-meta-value">
                          {currentItem.meta.duration}
                        </span>
                      </div>
                    )}
                    {currentItem.meta.price && (
                      <div className="detail-meta-item">
                        <span className="detail-meta-label">Ціна</span>
                        <span className="detail-meta-value">
                          {currentItem.meta.price}
                        </span>
                      </div>
                    )}
                    {currentItem.meta.master && (
                      <div className="detail-meta-item">
                        <span className="detail-meta-label">Майстер</span>
                        <span className="detail-meta-value">
                          {currentItem.meta.master}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="modal-actions detail-actions">
                  <button
                    type="button"
                    className="modal-action-btn"
                    onClick={() => onBook(currentItem)}
                  >
                    {currentItem.cta}
                  </button>
                  <button
                    type="button"
                    className="modal-close"
                    onClick={onClose}
                  >
                    Закрити
                  </button>
                </div>
              </div>
            </m.div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
};
