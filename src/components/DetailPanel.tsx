import React, { useEffect, useId, useRef } from 'react';
import { AnimatePresence, m, useReducedMotion, Variants } from 'motion/react';
import { DetailItem } from '../data/content';
import { useSpecularGlow } from '../utils/useSpecularGlow';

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
  const rm = useReducedMotion();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const onCloseRef = useRef(onClose);
  const onChangeRef = useRef(onChangeIndex);
  onCloseRef.current = onClose;
  onChangeRef.current = onChangeIndex;

  const isOpen = activeIndex !== null && activeIndex >= 0 && activeIndex < items.length;
  const item = isOpen ? items[activeIndex] : null;
  const total = items.length;

  useSpecularGlow(panelRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const rafFocus = requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (total > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === 'ArrowLeft' ? -1 : 1;
        onChangeRef.current((activeIndex! + delta + total) % total);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(rafFocus);
      window.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, activeIndex, total]);

  const backdropVariants: Variants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: rm ? 0.12 : 0.22 } },
    exit: { opacity: 0, transition: { duration: rm ? 0.12 : 0.2, ease: 'easeIn' } },
  };

  const panelVariants: Variants = rm
    ? {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.12 } },
        exit: { opacity: 0, transition: { duration: 0.12 } },
      }
    : {
        hidden: { opacity: 0, y: 16 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE_OUT_EXPO } },
        exit: { opacity: 0, y: 8, transition: { duration: 0.2, ease: 'easeIn' } },
      };

  const metaEntries = item
    ? ([
        ['Тривалість', item.meta.duration],
        ['Ціна', item.meta.price],
        ['Майстер', item.meta.master],
      ] as const).filter(([, v]) => Boolean(v))
    : [];

  return (
    <AnimatePresence mode="wait" onExitComplete={onExitComplete}>
      {item && activeIndex !== null && (
        <m.div
          key="detail-panel-backdrop"
          className="modal-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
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
              <span className="modal-kicker">{item.detailKicker}</span>
              <div className="detail-header-actions">
                <span className="detail-counter" aria-live="polite">
                  {activeIndex + 1} / {total}
                </span>
                <button type="button" className="modal-close" onClick={onClose} aria-label="Закрити">
                  Закрити
                </button>
              </div>
            </div>

            <m.div
              key={item.id}
              className="modal-detail-body detail-panel-body"
              initial={rm ? { opacity: 0.8 } : { opacity: 0.4 }}
              animate={{ opacity: 1, transition: { duration: rm ? 0.12 : 0.18 } }}
            >
              <div className="detail-art-wrap">
                <div
                  className="modal-detail-art detail-panel-art"
                  style={{
                    backgroundImage: `url("${item.image}")`,
                    ...(item.bgPos
                      ? { backgroundPosition: item.bgPos, backgroundSize: '200% 200%' }
                      : item.focus
                      ? { backgroundPosition: item.focus }
                      : {}),
                  }}
                />
                {total > 1 && (
                  <>
                    <button
                      type="button"
                      className="detail-nav-btn detail-nav-prev"
                      onClick={() => onChangeIndex((activeIndex - 1 + total) % total)}
                      aria-label="Попередній елемент"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      className="detail-nav-btn detail-nav-next"
                      onClick={() => onChangeIndex((activeIndex + 1) % total)}
                      aria-label="Наступний елемент"
                    >
                      ›
                    </button>
                  </>
                )}
              </div>

              <div className="modal-detail-copy">
                <h3 id={titleId} ref={titleRef} tabIndex={-1} className="modal-detail-title detail-panel-title">
                  {item.detailTitle}
                </h3>
                {item.detailSubtitle && <p className="detail-panel-subtitle">{item.detailSubtitle}</p>}
                <p className="modal-prose">{item.detailBody}</p>

                <ul className="detail-bullets">
                  {item.bullets.map((bullet) => (
                    <li key={bullet} className="detail-bullet">
                      {bullet}
                    </li>
                  ))}
                </ul>

                {metaEntries.length > 0 && (
                  <div className="detail-meta">
                    {metaEntries.map(([label, val]) => (
                      <div key={label} className="detail-meta-item">
                        <span className="detail-meta-label">{label}</span>
                        <span className="detail-meta-value">{val}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="modal-actions detail-actions">
                  <button type="button" className="modal-action-btn" onClick={() => onBook(item)}>
                    {item.cta ?? 'Записатися'}
                  </button>
                  <button type="button" className="modal-close" onClick={onClose}>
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
