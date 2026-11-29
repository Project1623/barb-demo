import React, { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion, Variants } from 'motion/react';
import { ASSETS, Section2Card } from '../data/content';

interface CardDetailProps {
  card: Section2Card | null;
  onClose: () => void;
  onBook: (card: Section2Card) => void;
  onExitComplete?: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const CardDetail: React.FC<CardDetailProps> = ({
  card,
  onClose,
  onBook,
  onExitComplete,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!card) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafIdFocus = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);

    let rafId: number | null = null;
    let lastX = 0;
    let lastY = 0;
    const panel = panelRef.current;
    const canHover =
      Boolean(panel) &&
      (window.matchMedia?.('(hover: hover)').matches ?? false) &&
      !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

    const flush = () => {
      rafId = null;
      if (!panel) return;
      const rect = panel.getBoundingClientRect();
      panel.style.setProperty('--mx', `${(lastX - rect.left).toFixed(1)}px`);
      panel.style.setProperty('--my', `${(lastY - rect.top).toFixed(1)}px`);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    if (canHover && panel) {
      panel.addEventListener('pointermove', onPointerMove, { passive: true });
    }

    return () => {
      window.cancelAnimationFrame(rafIdFocus);
      window.removeEventListener('keydown', onKeyDown, true);
      if (canHover && panel) {
        panel.removeEventListener('pointermove', onPointerMove);
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      document.body.style.overflow = prevOverflow;
    };
  }, [card]);

  const backdropVariants: Variants = prefersReducedMotion
    ? {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.16 } },
        exit: { opacity: 0, transition: { duration: 0.14 } },
      }
    : {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.25 } },
        exit: { opacity: 0, transition: { duration: 0.2, ease: 'easeIn' } },
      };

  const panelVariants: Variants = prefersReducedMotion
    ? {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: 0.16 } },
        exit: { opacity: 0, transition: { duration: 0.14 } },
      }
    : {
        hidden: { opacity: 0, y: 24, scale: 0.98 },
        visible: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: 0.35, ease: EASE_OUT_EXPO },
        },
        exit: {
          opacity: 0,
          y: 12,
          scale: 0.985,
          transition: { duration: 0.22, ease: 'easeIn' },
        },
      };

  const imageVariants: Variants = prefersReducedMotion
    ? {
        hidden: { opacity: 1 },
        visible: { opacity: 1, transition: { duration: 0.16 } },
        exit: { opacity: 1, transition: { duration: 0.14 } },
      }
    : {
        hidden: { scale: 1.04 },
        visible: {
          scale: 1,
          transition: { duration: 0.5, ease: EASE_OUT_EXPO },
        },
        exit: {
          scale: 1,
          transition: { duration: 0.22, ease: 'easeIn' },
        },
      };

  return (
    <AnimatePresence mode="wait" onExitComplete={onExitComplete}>
      {card && (
        <motion.div
          key={card.id}
          className="card-detail-backdrop"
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
          <motion.div
            ref={panelRef}
            className="card-detail-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            variants={panelVariants}
          >
            <div className="card-detail-header">
              <span className="card-detail-kicker">
                {card.label} · КУЗНЯ
              </span>
              <button
                type="button"
                className="card-detail-close"
                onClick={onClose}
                aria-label="Закрити"
              >
                Закрити
              </button>
            </div>

            <div className="card-detail-body">
              <div className="card-detail-media-wrap">
                <motion.div
                  className="card-detail-art"
                  variants={imageVariants}
                  style={{
                    backgroundImage: `url("${card.image}")`,
                    backgroundPosition: card.focus,
                  }}
                />
              </div>

              <div className="card-detail-copy">
                <h3 id={titleId} className="card-detail-title">
                  {card.title}
                </h3>
                <p className="card-detail-subtitle">{card.subtitle}</p>

                <div className="card-detail-meta">
                  <span className="card-detail-meta-item">
                    <span className="card-detail-meta-label">Тривалість</span>
                    <span className="card-detail-meta-val">{card.duration}</span>
                  </span>
                  <span className="card-detail-meta-item">
                    <span className="card-detail-meta-label">Вартість</span>
                    <span className="card-detail-meta-val">{card.price}</span>
                  </span>
                </div>

                <ul className="card-detail-bullets">
                  {card.bullets.map((item) => (
                    <li key={item} className="card-detail-bullet">
                      {item}
                    </li>
                  ))}
                </ul>

                <div className="card-detail-actions">
                  <button
                    type="button"
                    className="card-detail-btn-primary"
                    onClick={() => onBook(card)}
                  >
                    Записатися
                  </button>
                  <button
                    type="button"
                    className="card-detail-btn-secondary"
                    onClick={onClose}
                  >
                    Закрити
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
