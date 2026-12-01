import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { PAGE_CONTENT } from '../data/content';
import {
  BOOKING_TIME_SLOTS,
  BookingErrors,
  BookingFormValues,
  getTodayIsoDate,
  validateBookingStep1,
  validateBookingStep2,
} from '../utils/booking';

interface BookingModalProps {
  isOpen: boolean;
  initialServiceId?: string;
  onClose: () => void;
}

type BookingStep = 1 | 2 | 'success';
const EASE_APPLE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const emptyForm = (serviceId = 'haircut'): BookingFormValues => ({
  serviceId,
  barberId: 'any',
  date: '',
  time: '',
  name: '',
  phone: '',
  consent: false,
});

export const BookingModal: React.FC<BookingModalProps> = ({ isOpen, initialServiceId, onClose }) => {
  const rm = useReducedMotion();
  const baseId = useId();
  const idFor = (k: string) => `${baseId}-${k}`;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const [step, setStep] = useState<BookingStep>(1);
  const [form, setForm] = useState<BookingFormValues>(() => emptyForm(initialServiceId));
  const [errors, setErrors] = useState<BookingErrors>({});

  const barberOptions = useMemo(
    () => [
      ...PAGE_CONTENT.barbers.items.map((b) => ({ id: b.id, name: b.name, meta: b.specialty })),
      { id: 'any', name: 'Будь-який', meta: 'Перший вільний майстер' },
    ],
    []
  );

  const setField = <K extends keyof BookingFormValues>(key: K, value: BookingFormValues[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setForm(emptyForm(initialServiceId));
    setErrors({});

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const rafId = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, initialServiceId]);

  const selectedService = useMemo(
    () => PAGE_CONTENT.services.items.find((s) => s.id === form.serviceId),
    [form.serviceId]
  );
  const selectedBarber = useMemo(
    () => barberOptions.find((b) => b.id === form.barberId) ?? barberOptions[barberOptions.length - 1],
    [form.barberId, barberOptions]
  );

  const handleNext = () => {
    const check = validateBookingStep1({ serviceId: form.serviceId });
    if (!check.valid) return setErrors(check.errors);
    setErrors({});
    setStep(2);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateBookingStep2(form, todayIso);
    if (!check.valid) return setErrors(check.errors);
    setErrors({});
    setStep('success');
  };

  const stepMotion = rm
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: 0.14 } },
        exit: { opacity: 0, transition: { duration: 0.1 } },
      }
    : {
        initial: { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0, transition: { duration: 0.25, ease: EASE_APPLE } },
        exit: { opacity: 0, y: -8, transition: { duration: 0.16, ease: 'easeIn' as const } },
      };

  const errMsg = (key: keyof BookingErrors) =>
    errors[key] ? (
      <p className="booking-error" role="alert">
        {errors[key]}
      </p>
    ) : null;

  return (
    <AnimatePresence>
      {isOpen && (
        <m.div
          key="booking-modal-backdrop"
          className="booking-backdrop"
          data-testid="booking-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: rm ? 0.14 : 0.24 } }}
          exit={{ opacity: 0, transition: { duration: rm ? 0.12 : 0.18, ease: 'easeIn' } }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <m.div
            ref={panelRef}
            className="booking-panel glass"
            data-testid="booking-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={idFor('title')}
            tabIndex={-1}
            initial={rm ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.985 }}
            animate={
              rm
                ? { opacity: 1, transition: { duration: 0.15 } }
                : { opacity: 1, y: 0, scale: 1, transition: { duration: 0.28, ease: EASE_APPLE } }
            }
            exit={
              rm
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, y: 14, scale: 0.99, transition: { duration: 0.2, ease: 'easeIn' } }
            }
          >
            <div className="booking-handle" aria-hidden="true">
              <span />
            </div>

            <div className="booking-header glass-inner">
              <div className="booking-header-top">
                <div className="booking-title-group">
                  <span className="booking-step-label" data-testid="booking-step-label">
                    {step !== 'success' ? `Крок ${step} з 2` : 'КУЗНЯ · Запис'}
                  </span>
                  <h2 id={idFor('title')} className="booking-title">
                    {step === 1 ? 'Послуга' : step === 2 ? 'Час і контакти' : 'Підтвердження'}
                  </h2>
                </div>
                <button type="button" className="booking-close" onClick={onClose} aria-label="Закрити форму запису">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                    <path d="M2 2L12 12M12 2L2 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              </div>

              {step !== 'success' && (
                <div className="booking-progress" aria-hidden="true">
                  <div className="booking-progress-track">
                    <div className="booking-progress-fill" style={{ width: step === 1 ? '50%' : '100%' }} />
                  </div>
                  <div className="booking-progress-dots">
                    <span className={`booking-dot ${step >= 1 ? 'is-active' : ''}`} />
                    <span className={`booking-dot ${step === 2 ? 'is-active' : ''}`} />
                  </div>
                </div>
              )}
            </div>

            <div className="booking-body glass-inner">
              <AnimatePresence mode="wait">
                {step === 1 && (
                  <m.div key="booking-step-1" className="booking-step-content" {...stepMotion}>
                    <div className="booking-field">
                      <p id={idFor('svc')} className="booking-label">
                        Оберіть послугу
                      </p>
                      <div className="booking-services-list" role="radiogroup" aria-labelledby={idFor('svc')}>
                        {PAGE_CONTENT.services.items.map((svc) => (
                          <button
                            key={svc.id}
                            type="button"
                            role="radio"
                            aria-checked={form.serviceId === svc.id}
                            className={`booking-service-item ${form.serviceId === svc.id ? 'is-selected' : ''}`}
                            onClick={() => setField('serviceId', svc.id)}
                          >
                            <span className="booking-service-name">{svc.name}</span>
                            <span className="booking-service-meta">
                              <span className="booking-service-duration">{svc.duration}</span>
                              <span className="booking-service-price">{svc.price}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                      {errMsg('serviceId')}
                    </div>

                    <div className="booking-field">
                      <p id={idFor('barber')} className="booking-label">
                        Майстер
                      </p>
                      <div className="booking-barbers-grid" role="radiogroup" aria-labelledby={idFor('barber')}>
                        {barberOptions.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            role="radio"
                            aria-checked={form.barberId === b.id}
                            className={`booking-barber-chip ${form.barberId === b.id ? 'is-selected' : ''}`}
                            onClick={() => setField('barberId', b.id)}
                          >
                            <span className="booking-barber-name">{b.name}</span>
                            <span className="booking-barber-spec">{b.meta}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="booking-footer booking-footer-end">
                      <button type="button" className="glass-btn glass-btn-primary booking-submit-btn" onClick={handleNext}>
                        Далі
                      </button>
                    </div>
                  </m.div>
                )}

                {step === 2 && (
                  <m.form key="booking-step-2" className="booking-step-content" onSubmit={handleSubmit} noValidate {...stepMotion}>
                    {selectedService && (
                      <div className="booking-summary-bar">
                        <span>
                          {selectedService.name} · {selectedService.price}
                        </span>
                        <span className="booking-summary-sep">·</span>
                        <span>{selectedBarber.name}</span>
                      </div>
                    )}

                    <div className="booking-row-two">
                      <div className="booking-field">
                        <label htmlFor={idFor('date')} className="booking-label">
                          Дата
                        </label>
                        <input
                          id={idFor('date')}
                          type="date"
                          min={todayIso}
                          value={form.date}
                          onChange={(e) => setField('date', e.target.value)}
                          className={`booking-input ${errors.date ? 'has-error' : ''}`}
                          aria-invalid={Boolean(errors.date)}
                        />
                        {errMsg('date')}
                      </div>

                      <div className="booking-field">
                        <span id={idFor('time')} className="booking-label">
                          Час
                        </span>
                        <div className="booking-slots-grid" role="radiogroup" aria-labelledby={idFor('time')}>
                          {BOOKING_TIME_SLOTS.map((slot) => (
                            <button
                              key={slot.value}
                              type="button"
                              role="radio"
                              aria-checked={form.time === slot.value}
                              className={`booking-slot-btn ${form.time === slot.value ? 'is-selected' : ''}`}
                              onClick={() => setField('time', slot.value)}
                            >
                              {slot.label}
                            </button>
                          ))}
                        </div>
                        {errMsg('time')}
                      </div>
                    </div>

                    <div className="booking-row-two">
                      <div className="booking-field">
                        <label htmlFor={idFor('name')} className="booking-label">
                          Ім’я
                        </label>
                        <input
                          id={idFor('name')}
                          type="text"
                          autoComplete="name"
                          placeholder="Ваше ім’я"
                          value={form.name}
                          onChange={(e) => setField('name', e.target.value)}
                          className={`booking-input ${errors.name ? 'has-error' : ''}`}
                          aria-invalid={Boolean(errors.name)}
                        />
                        {errMsg('name')}
                      </div>

                      <div className="booking-field">
                        <label htmlFor={idFor('phone')} className="booking-label">
                          Телефон
                        </label>
                        <input
                          id={idFor('phone')}
                          type="tel"
                          autoComplete="tel"
                          placeholder="+380 67 000 00 00"
                          value={form.phone}
                          onChange={(e) => setField('phone', e.target.value)}
                          className={`booking-input ${errors.phone ? 'has-error' : ''}`}
                          aria-invalid={Boolean(errors.phone)}
                        />
                        {errMsg('phone')}
                      </div>
                    </div>

                    <div className="booking-field">
                      <label htmlFor={idFor('consent')} className="booking-consent">
                        <input
                          id={idFor('consent')}
                          type="checkbox"
                          checked={form.consent}
                          onChange={(e) => setField('consent', e.target.checked)}
                          className="booking-checkbox"
                          aria-invalid={Boolean(errors.consent)}
                        />
                        <span>Погоджуюсь на обробку контактних даних для запису</span>
                      </label>
                      {errMsg('consent')}
                    </div>

                    <div className="booking-footer">
                      <button
                        type="button"
                        className="glass-btn glass-btn-ghost"
                        onClick={() => {
                          setErrors({});
                          setStep(1);
                        }}
                      >
                        Назад
                      </button>
                      <button type="submit" className="glass-btn glass-btn-primary booking-submit-btn">
                        Підтвердити запис
                      </button>
                    </div>
                  </m.form>
                )}

                {step === 'success' && (
                  <m.div key="booking-step-success" className="booking-success" data-testid="booking-success" {...stepMotion}>
                    <div className="booking-success-icon" aria-hidden="true">
                      <svg width="34" height="34" viewBox="0 0 34 34" fill="none">
                        <path
                          d="M8.5 17.5L14.2 23.2L25.5 11.5"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                    <h3 className="booking-success-title">Заявку прийнято</h3>
                    <p className="booking-success-note">Ми зателефонуємо протягом 15 хвилин</p>
                    <div className="booking-success-meta">
                      <span>{selectedService?.name}</span>
                      <span>·</span>
                      <span>{selectedBarber.name}</span>
                      <span>·</span>
                      <span>
                        {form.date}, {form.time}
                      </span>
                    </div>
                    <button type="button" className="glass-btn glass-btn-primary booking-done-btn" onClick={onClose}>
                      Готово
                    </button>
                  </m.div>
                )}
              </AnimatePresence>
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
};
