import React, { useEffect, useRef } from 'react';
import { ASSETS, NavChapter } from '../data/content';
import { useSpecularGlow } from '../utils/useSpecularGlow';

export type ActiveModal =
  | { type: 'none' }
  | { type: 'menu' }
  | { type: 'film' }
  | { type: 'chapter'; chapter: NavChapter };

interface OverlayModalsProps {
  modal: ActiveModal;
  currentState: 'h1' | 's2';
  onClose: () => void;
  onJumpToState: (target: 'h1' | 's2') => void;
}

export const OverlayModals: React.FC<OverlayModalsProps> = ({
  modal,
  currentState,
  onClose,
  onJumpToState,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useSpecularGlow(panelRef, modal.type !== 'none');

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

  if (modal.type === 'none') return null;

  const ariaLabel =
    modal.type === 'menu'
      ? 'Навігаційне меню'
      : modal.type === 'film'
      ? 'Відео барбершопу КУЗНЯ'
      : modal.chapter.label;

  const header = (kicker: string, closeLabel: string) => (
    <div className="modal-header">
      <span className="modal-kicker">{kicker}</span>
      <button type="button" className="modal-close" onClick={onClose} aria-label={closeLabel}>
        Закрити
      </button>
    </div>
  );

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {modal.type === 'menu' && (
        <div ref={panelRef} className="modal-panel modal-menu">
          {header('КУЗНЯ · Київ, вул. Антоновича, 14', 'Закрити меню')}
          <div className="modal-menu-grid">
            <div className="modal-state-switch">
              <p className="modal-section-label">Експозиції простору</p>
              {(
                [
                  ['h1', '01', 'Головний зал'],
                  ['s2', '02', 'Простір барбера'],
                ] as const
              ).map(([target, num, title]) => (
                <button
                  key={target}
                  type="button"
                  className={`modal-state-btn ${currentState === target ? 'is-active' : ''}`}
                  onClick={() => {
                    onClose();
                    onJumpToState(target);
                  }}
                >
                  <span>{num}</span>
                  <span>{title}</span>
                </button>
              ))}
            </div>
            <div className="modal-chapters-note">
              <p className="modal-section-label">Контакти та графік</p>
              <p className="modal-prose">
                Тел.: +380 67 214 08 19 · Instagram: @kuznia.barber. Пн–Пт 10:00–21:00, Сб
                10:00–20:00, Нд 11:00–18:00. Працюємо з 2019 року · рейтинг 4.9 (214 відгуків).
              </p>
            </div>
          </div>
        </div>
      )}

      {modal.type === 'film' && (
        <div ref={panelRef} className="modal-panel modal-film">
          {header('Атмосфера простору · КУЗНЯ', 'Закрити відео')}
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
          {header(modal.chapter.label, 'Закрити огляд')}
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
                  {modal.chapter.id === 'halls' ? 'Перейти до простору' : 'Повернутись на головну'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
