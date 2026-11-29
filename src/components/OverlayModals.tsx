import React, { useEffect, useRef } from 'react';
import { ASSETS, NavChapter, Section2Card } from '../data/content';

export type ActiveModal =
  | { type: 'none' }
  | { type: 'menu' }
  | { type: 'film' }
  | { type: 'chapter'; chapter: NavChapter }
  | { type: 'card'; card: Section2Card };

interface OverlayModalsProps {
  modal: ActiveModal;
  currentState: 'h1' | 's2' | 'page';
  onClose: () => void;
  onJumpToState: (target: 'h1' | 's2') => void;
  onSelectChapter: (chapter: NavChapter) => void;
}

export const OverlayModals: React.FC<OverlayModalsProps> = ({
  modal,
  currentState,
  onClose,
  onJumpToState,
  onSelectChapter,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (modal.type === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [modal.type, onClose]);

  useEffect(() => {
    if (modal.type === 'none') return;
    const panel = panelRef.current;
    if (!panel) return;
    if (!window.matchMedia?.('(hover: hover)').matches) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    let rafId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const flush = () => {
      rafId = null;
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

    panel.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      panel.removeEventListener('pointermove', onPointerMove);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [modal]);

  if (modal.type === 'none') return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={
        modal.type === 'menu'
          ? 'Навігаційне меню'
          : modal.type === 'film'
          ? 'Відео барбершопу КУЗНЯ'
          : modal.type === 'chapter'
          ? modal.chapter.label
          : modal.card.title
      }
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {modal.type === 'menu' && (
        <div ref={panelRef} className="modal-panel modal-menu">
          <div className="modal-header">
            <span className="modal-kicker">КУЗНЯ · Київ, вул. Антоновича, 14</span>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label="Закрити меню"
            >
              Закрити
            </button>
          </div>

          <div className="modal-menu-grid">
            <div className="modal-state-switch">
              <p className="modal-section-label">Експозиції простору</p>
              <button
                type="button"
                className={`modal-state-btn ${
                  currentState === 'h1' ? 'is-active' : ''
                }`}
                onClick={() => {
                  onClose();
                  onJumpToState('h1');
                }}
              >
                <span>01</span>
                <span>Головний зал</span>
              </button>
              <button
                type="button"
                className={`modal-state-btn ${
                  currentState === 's2' ? 'is-active' : ''
                }`}
                onClick={() => {
                  onClose();
                  onJumpToState('s2');
                }}
              >
                <span>02</span>
                <span>Простір барбера</span>
              </button>
            </div>

            <div className="modal-chapters-note">
              <p className="modal-section-label">Контакти та графік</p>
              <p className="modal-prose">
                Тел.: +380 67 214 08 19 · Instagram: @kuznia.barber. Пн–Пт
                10:00–21:00, Сб 10:00–20:00, Нд 11:00–18:00. Працюємо з 2019
                року · рейтинг 4.9 (214 відгуків).
              </p>
            </div>
          </div>
        </div>
      )}

      {modal.type === 'film' && (
        <div ref={panelRef} className="modal-panel modal-film">
          <div className="modal-header">
            <span className="modal-kicker">Атмосфера простору · КУЗНЯ</span>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label="Закрити відео"
            >
              Закрити
            </button>
          </div>
          <div className="modal-video-wrap">
            <video
              src={ASSETS.cameraVideo}
              controls
              autoPlay
              loop
              muted
              playsInline
              crossOrigin="anonymous"
              className="modal-video"
            />
          </div>
        </div>
      )}

      {modal.type === 'chapter' && (
        <div ref={panelRef} className="modal-panel modal-detail">
          <div className="modal-header">
            <span className="modal-kicker">{modal.chapter.label}</span>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label="Закрити огляд"
            >
              Закрити
            </button>
          </div>
          <div className="modal-detail-body">
            <div
              className="modal-detail-art"
              style={{
                backgroundImage: `url("${ASSETS.cardSheet}")`,
                backgroundPosition: modal.chapter.bgPos,
                backgroundSize: '200% 200%',
              }}
            />
            <div className="modal-detail-copy">
              <h3 className="modal-detail-title">{modal.chapter.subtitle}</h3>
              <p className="modal-prose">{modal.chapter.description}</p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="modal-action-btn"
                  onClick={() => {
                    onClose();
                    onJumpToState(modal.chapter.id === 'halls' ? 's2' : 'h1');
                  }}
                >
                  {modal.chapter.id === 'halls'
                    ? 'Перейти до простору'
                    : 'Повернутись на головну'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {modal.type === 'card' && (
        <div ref={panelRef} className="modal-panel modal-detail">
          <div className="modal-header">
            <span className="modal-kicker">Напрям майстерні</span>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label="Закрити картку"
            >
              Закрити
            </button>
          </div>
          <div className="modal-detail-body">
            <div
              className="modal-detail-art"
              style={{
                backgroundImage: `url("${modal.card.image}")`,
                backgroundPosition: modal.card.focus,
              }}
            />
            <div className="modal-detail-copy">
              <h3 className="modal-detail-title">{modal.card.title}</h3>
              <p className="modal-prose">{modal.card.detail}</p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="modal-action-btn"
                  onClick={() => {
                    onClose();
                    onSelectChapter({
                      id: modal.card.id,
                      label: modal.card.title,
                      subtitle: modal.card.title,
                      description: modal.card.detail,
                      bgPos: '0% 0%',
                    });
                  }}
                  style={{ display: 'none' }}
                >
                  Детальніше
                </button>
                <button
                  type="button"
                  className="modal-action-btn"
                  onClick={onClose}
                >
                  Повернутися до огляду
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
