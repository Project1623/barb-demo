import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { PAGE_CONTENT } from '../data/content';
import {
  BOOKING_TIME_SLOTS,
  BookingErrors,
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

export const BookingModal: React.FC<BookingModalProps> = ({
  isOpen,
  initialServiceId,
  onClose,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const titleId = useId();
  const serviceGroupLabelId = useId();
  const barberGroupLabelId = useId();
  const timeGroupLabelId = useId();
  const dateInputId = useId();
  const nameInputId = useId();
  const phoneInputId = useId();
  const consentInputId = useId();

  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const todayIso = useMemo(() => getTodayIsoDate(), []);

  const [step, setStep] = useState<BookingStep>(1);
  const [serviceId, setServiceId] = useState<string>(initialServiceId ?? 'haircut');
  const [barberId, setBarberId] = useState<string>('any');
  const [date, setDate] = useState<string>('');
  const [time, setTime] = useState<string>('');
  const [name, setName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [consent, setConsent] = useState<boolean>(false);
  const [errors, setErrors] = useState<BookingErrors>({});

  const barberOptions = useMemo(
    () => [
      ...PAGE_CONTENT.barbers.items.map((item) => ({
        id: item.id,
        name: item.name,
        meta: item.specialty,
      })),
      {
        id: 'any',
        name: 'Будь-який',
        meta: 'Перший вільний майстер',
      },
    ],
    []
  );

  useEffect(() => {
    if (!isOpen) return;

    setStep(1);
    setServiceId(initialServiceId ?? 'haircut');
    setBarberId('any');
    setDate('');
    setTime('');
    setName('');
    setPhone('');
    setConsent(false);
    setErrors({});

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = window.requestAnimationFrame(() => {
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

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, initialServiceId]);

  const selectedService = useMemo(
    () => PAGE_CONTENT.services.items.find((s) => s.id === serviceId),
    [serviceId]
  );

  const selectedBarber = useMemo(
    () => barberOptions.find((b) => b.id === barberId) ?? barberOptions[barberOptions.length - 1],
    [barberId, barberOptions]
  );

  const handleNextStep = () => {
    const check = validateBookingStep1({ serviceId });
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setStep(2);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateBookingStep2(
      {
        serviceId,
        barberId,
        date,
        time,
        name,
        phone,
        consent,
      },
      todayIso
    );

    if (!check.valid) {
      setErrors(check.errors);
      return;
    }

    setErrors({});
    setStep('success');
  };

  const stepMotionProps = prefersReducedMotion
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: 0.14 } },
        exit: { opacity: 0, transition: { duration: 0.1 } },
      }
    : {
        initial: { opacity: 0, y: 12 },
        animate: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.25, ease: EASE_APPLE },
        },
        exit: {
          opacity: 0,
          y: -8,
          transition: { duration: 0.16, ease: 'easeIn' as const },
        },
      };

  const progressWidth = step === 1 ? '50%' : '100%';

  return (
    <AnimatePresence>
      {isOpen && (
        <m.div
          key="booking-modal-backdrop"
          className="booking-backdrop"
          data-testid="booking-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: prefersReducedMotion ? 0.14 : 0.24 } }}
          exit={{ opacity: 0, transition: { duration: prefersReducedMotion ? 0.12 : 0.18, ease: 'easeIn' } }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <m.div
            ref={panelRef}
            className="booking-panel glass"
            data-testid="booking-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 20, scale: 0.985 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1, transition: { duration: 0.15 } }
                : {
                    opacity: 1,
                    y: 0,
                    scale: 1,
                    transition: { duration: 0.28, ease: EASE_APPLE },
                  }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : {
                    opacity: 0,
                    y: 14,
                    scale: 0.99,
                    transition: { duration: 0.2, ease: 'easeIn' },
                  }
            }
          >
            <div className="booking-handle" aria-hidden="true">
              <span />
            </div>

            <div className="booking-header glass-inner">
              <div className="booking-header-top">
                <div className="booking-title-group">
                  {step !== 'success' ? (
                    <span className="booking-step-label" data-testid="booking-step-label">
                      Крок {step} з 2
                    </span>
                  ) : (
                    <span className="booking-step-label" data-testid="booking-step-label">
                      КУЗНЯ · Запис
                    </span>
                  )}
                  <h2 id={titleId} className="booking-title">
                    {step === 1
                      ? 'Послуга'
                      : step === 2
                      ? 'Час і контакти'
                      : 'Підтвердження'}
                  </h2>
                </div>

                <button
                  type="button"
                  className="booking-close"
                  onClick={onClose}
                  aria-label="Закрити форму запису"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2 2L12 12M12 2L2 12"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </div>

              {step !== 'success' && (
                <div className="booking-progress" aria-hidden="true">
                  <div className="booking-progress-track">
                    <div
                      className="booking-progress-fill"
                      style={{ width: progressWidth }}
                    />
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
                  <m.div
                    key="booking-step-1"
                    className="booking-step-content"
                    {...stepMotionProps}
                  >
                    <div className="booking-field">
                      <p id={serviceGroupLabelId} className="booking-label">
                        Оберіть послугу
                      </p>
                      <div
                        className="booking-services-list"
                        role="radiogroup"
                        aria-labelledby={serviceGroupLabelId}
                      >
                        {PAGE_CONTENT.services.items.map((service) => {
                          const selected = serviceId === service.id;
                          return (
                            <button
                              key={service.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              className={`booking-service-item ${
                                selected ? 'is-selected' : ''
                              }`}
                              onClick={() => {
                                setServiceId(service.id);
                                if (errors.serviceId) {
                                  setErrors((prev) => ({
                                    ...prev,
                                    serviceId: undefined,
                                  }));
                                }
                              }}
                            >
                              <span className="booking-service-name">
                                {service.name}
                              </span>
                              <span className="booking-service-meta">
                                <span className="booking-service-duration">
                                  {service.duration}
                                </span>
                                <span className="booking-service-price">
                                  {service.price}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {errors.serviceId && (
                        <p className="booking-error" role="alert">
                          {errors.serviceId}
                        </p>
                      )}
                    </div>

                    <div className="booking-field">
                      <p id={barberGroupLabelId} className="booking-label">
                        Майстер
                      </p>
                      <div
                        className="booking-barbers-grid"
                        role="radiogroup"
                        aria-labelledby={barberGroupLabelId}
                      >
                        {barberOptions.map((barber) => {
                          const selected = barberId === barber.id;
                          return (
                            <button
                              key={barber.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              className={`booking-barber-chip ${
                                selected ? 'is-selected' : ''
                              }`}
                              onClick={() => setBarberId(barber.id)}
                            >
                              <span className="booking-barber-name">
                                {barber.name}
                              </span>
                              <span className="booking-barber-spec">
                                {barber.meta}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="booking-footer booking-footer-end">
                      <button
                        type="button"
                        className="glass-btn glass-btn-primary booking-submit-btn"
                        onClick={handleNextStep}
                      >
                        Далі
                      </button>
                    </div>
                  </m.div>
                )}

                {step === 2 && (
                  <m.form
                    key="booking-step-2"
                    className="booking-step-content"
                    onSubmit={handleSubmit}
                    noValidate
                    {...stepMotionProps}
                  >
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
                        <label htmlFor={dateInputId} className="booking-label">
                          Дата
                        </label>
                        <input
                          id={dateInputId}
                          type="date"
                          min={todayIso}
                          value={date}
                          onChange={(e) => {
                            setDate(e.target.value);
                            if (errors.date) {
                              setErrors((prev) => ({ ...prev, date: undefined }));
                            }
                          }}
                          className={`booking-input ${
                            errors.date ? 'has-error' : ''
                          }`}
                          aria-invalid={Boolean(errors.date)}
                        />
                        {errors.date && (
                          <p className="booking-error" role="alert">
                            {errors.date}
                          </p>
                        )}
                      </div>

                      <div className="booking-field">
                        <span id={timeGroupLabelId} className="booking-label">
                          Час
                        </span>
                        <div
                          className="booking-slots-grid"
                          role="radiogroup"
                          aria-labelledby={timeGroupLabelId}
                        >
                          {BOOKING_TIME_SLOTS.map((slot) => {
                            const selected = time === slot.value;
                            return (
                              <button
                                key={slot.value}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                className={`booking-slot-btn ${
                                  selected ? 'is-selected' : ''
                                }`}
                                onClick={() => {
                                  setTime(slot.value);
                                  if (errors.time) {
                                    setErrors((prev) => ({
                                      ...prev,
                                      time: undefined,
                                    }));
                                  }
                                }}
                              >
                                {slot.label}
                              </button>
                            );
                          })}
                        </div>
                        {errors.time && (
                          <p className="booking-error" role="alert">
                            {errors.time}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="booking-row-two">
                      <div className="booking-field">
                        <label htmlFor={nameInputId} className="booking-label">
                          Ім’я
                        </label>
                        <input
                          id={nameInputId}
                          type="text"
                          autoComplete="name"
                          placeholder="Ваше ім’я"
                          value={name}
                          onChange={(e) => {
                            setName(e.target.value);
                            if (errors.name) {
                              setErrors((prev) => ({ ...prev, name: undefined }));
                            }
                          }}
                          className={`booking-input ${
                            errors.name ? 'has-error' : ''
                          }`}
                          aria-invalid={Boolean(errors.name)}
                        />
                        {errors.name && (
                          <p className="booking-error" role="alert">
                            {errors.name}
                          </p>
                        )}
                      </div>

                      <div className="booking-field">
                        <label htmlFor={phoneInputId} className="booking-label">
                          Телефон
                        </label>
                        <input
                          id={phoneInputId}
                          type="tel"
                          autoComplete="tel"
                          placeholder="+380 67 000 00 00"
                          value={phone}
                          onChange={(e) => {
                            setPhone(e.target.value);
                            if (errors.phone) {
                              setErrors((prev) => ({ ...prev, phone: undefined }));
                            }
                          }}
                          className={`booking-input ${
                            errors.phone ? 'has-error' : ''
                          }`}
                          aria-invalid={Boolean(errors.phone)}
                        />
                        {errors.phone && (
                          <p className="booking-error" role="alert">
                            {errors.phone}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="booking-field">
                      <label htmlFor={consentInputId} className="booking-consent">
                        <input
                          id={consentInputId}
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => {
                            setConsent(e.target.checked);
                            if (errors.consent) {
                              setErrors((prev) => ({
                                ...prev,
                                consent: undefined,
                              }));
                            }
                          }}
                          className="booking-checkbox"
                          aria-invalid={Boolean(errors.consent)}
                        />
                        <span>Погоджуюсь на обробку контактних даних для запису</span>
                      </label>
                      {errors.consent && (
                        <p className="booking-error" role="alert">
                          {errors.consent}
                        </p>
                      )}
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
                      <button
                        type="submit"
                        className="glass-btn glass-btn-primary booking-submit-btn"
                      >
                        Підтвердити запис
                      </button>
                    </div>
                  </m.form>
                )}

                {step === 'success' && (
                  <m.div
                    key="booking-step-success"
                    className="booking-success"
                    data-testid="booking-success"
                    {...stepMotionProps}
                  >
                    <div className="booking-success-icon" aria-hidden="true">
                      <svg
                        width="34"
                        height="34"
                        viewBox="0 0 34 34"
                        fill="none"
                      >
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
                    <p className="booking-success-note">
                      Ми зателефонуємо протягом 15 хвилин
                    </p>

                    <div className="booking-success-meta">
                      <span>{selectedService?.name}</span>
                      <span>·</span>
                      <span>{selectedBarber.name}</span>
                      <span>·</span>
                      <span>
                        {date}, {time}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="glass-btn glass-btn-primary booking-done-btn"
                      onClick={onClose}
                    >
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
