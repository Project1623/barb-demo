import React, { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { m, useReducedMotion, Variants } from 'motion/react';
import { ASSETS, DetailItem, PAGE_CONTENT } from '../data/content';
import { getTier } from '../utils/quality';

interface PageScrollProps {
  isScrolled: boolean;
  onBookClick: () => void;
  onBackToS2: () => void;
  onOpenDetail: (
    items: DetailItem[],
    index: number,
    triggerEl: HTMLElement | null
  ) => void;
}

const EASE_APPLE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface PageScrollSectionsProps {
  onBookClick: () => void;
  onBackToS2: () => void;
  onOpenDetail: (
    items: DetailItem[],
    index: number,
    triggerEl: HTMLElement | null
  ) => void;
}

const PageScrollSections: React.FC<PageScrollSectionsProps> = React.memo(({
  onBookClick,
  onBackToS2,
  onOpenDetail,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [mountLowerSections, setMountLowerSections] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const params = new URLSearchParams(window.location.search);
    return params.get('state') === 'page' || window.scrollY > 10;
  });

  useEffect(() => {
    if (mountLowerSections) return;
    const rafId = window.requestAnimationFrame(() => {
      startTransition(() => {
        setMountLowerSections(true);
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [mountLowerSections]);

  useEffect(() => {
    if (prefersReducedMotion) return;
    const finePointer =
      window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false;
    if (!finePointer) return;

    let rafId: number | null = null;
    let lastX = 0;
    let lastY = 0;
    let activeGlass: HTMLElement | null = null;

    const updateSpecular = () => {
      rafId = null;
      if (!activeGlass || getTier() === 'low') return;
      const rect = activeGlass.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      activeGlass.style.setProperty('--mx', `${(lastX - rect.left).toFixed(1)}px`);
      activeGlass.style.setProperty('--my', `${(lastY - rect.top).toFixed(1)}px`);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      if (getTier() === 'low') return;
      const container = contentRef.current;
      if (!container) return;
      const hit = (e.target as HTMLElement | null)?.closest?.('.glass') as HTMLElement | null;
      if (!hit || !container.contains(hit)) return;
      activeGlass = hit;
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateSpecular);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [prefersReducedMotion]);

  const handleScrollToContacts = useCallback(() => {
    setMountLowerSections(true);
    window.requestAnimationFrame(() => {
      const target = contentRef.current?.querySelector('#contacts') as HTMLElement | null;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }, []);

  const getPanelMotionProps = (index: number, immediate = false) => {
    if (prefersReducedMotion) return {};
    if (immediate) {
      return {
        initial: { opacity: 0, y: 16 },
        whileInView: {
          opacity: 1,
          y: 0,
          transition: {
            duration: 0.45,
            delay: index * 0.05,
            ease: EASE_APPLE,
          },
        },
        viewport: { once: true, amount: 0.08 as const },
      };
    }
    const variants: Variants = {
      hidden: { opacity: 0, y: 16 },
      visible: {
        opacity: 1,
        y: 0,
        transition: {
          duration: 0.45,
          delay: index * 0.05,
          ease: EASE_APPLE,
        },
      },
    };
    return {
      variants,
      initial: 'hidden',
      whileInView: 'visible',
      viewport: { once: true, amount: 0.1 as const },
    };
  };

  return (
    <div
      ref={contentRef}
      className="page-content"
      data-testid="page-content"
      aria-label="Детальна інформація про барбершоп КУЗНЯ"
      style={{
        backgroundImage: `linear-gradient(to bottom, rgba(12, 10, 9, 0.90) 0%, rgba(13, 11, 10, 0.85) 38%, rgba(12, 10, 9, 0.93) 100%), url("${ASSETS.section2Plate}")`,
      }}
    >
      <svg
        aria-hidden="true"
        width="0"
        height="0"
        style={{ position: 'absolute', pointerEvents: 'none' }}
      >
        <defs>
          <filter id="liquid-glass-refract" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012"
              numOctaves="2"
              seed="3"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="8"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      <div className="page-shell">
        <section id="services" className="page-section" aria-labelledby="services-heading">
          <div className="page-sec-head">
            <div>
              <p className="page-kicker">{PAGE_CONTENT.services.kicker}</p>
              <h2 id="services-heading" className="page-heading">
                {PAGE_CONTENT.services.title}
              </h2>
            </div>
            <p className="page-subtitle">{PAGE_CONTENT.services.subtitle}</p>
          </div>

          <m.div
            className="services-panel glass"
            {...getPanelMotionProps(0, true)}
          >
            {!prefersReducedMotion && (
              <span className="glass-refraction" aria-hidden="true" />
            )}
            <div className="services-list glass-inner">
              {PAGE_CONTENT.services.items.map((service, idx) => (
                <article
                  key={service.id}
                  className="service-row"
                  onClick={(e) => {
                    const trigger = e.currentTarget.querySelector(
                      '.detail-trigger'
                    ) as HTMLElement | null;
                    onOpenDetail(PAGE_CONTENT.services.items, idx, trigger);
                  }}
                >
                  <span className="service-index">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="service-info">
                    <h3 className="service-name">{service.name}</h3>
                    <p className="service-desc">{service.description}</p>
                  </div>
                  <span className="service-duration">{service.duration}</span>
                  <span className="service-price">{service.price}</span>
                  <div className="service-actions">
                    <button
                      type="button"
                      className="detail-trigger"
                      aria-label={`Детальніше: ${service.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDetail(
                          PAGE_CONTENT.services.items,
                          idx,
                          e.currentTarget
                        );
                      }}
                    >
                      Детальніше
                    </button>
                    <button
                      type="button"
                      className="glass-btn glass-btn-ghost service-cta"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleScrollToContacts();
                      }}
                    >
                      {PAGE_CONTENT.services.ctaLabel}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </m.div>
        </section>

        {mountLowerSections && (
          <>
        <section id="barbers" className="page-section" aria-labelledby="barbers-heading">
          <div className="page-sec-head">
            <div>
              <p className="page-kicker">{PAGE_CONTENT.barbers.kicker}</p>
              <h2 id="barbers-heading" className="page-heading">
                {PAGE_CONTENT.barbers.title}
              </h2>
            </div>
            <p className="page-subtitle">{PAGE_CONTENT.barbers.subtitle}</p>
          </div>

          <div className="barbers-grid">
            {PAGE_CONTENT.barbers.items.map((barber, idx) => (
              <m.article
                key={barber.id}
                className="barber-card glass"
                onClick={(e) => {
                  const trigger = e.currentTarget.querySelector(
                    '.detail-trigger'
                  ) as HTMLElement | null;
                  onOpenDetail(PAGE_CONTENT.barbers.items, idx, trigger);
                }}
                {...getPanelMotionProps(idx)}
              >
                {!prefersReducedMotion && (
                  <span className="glass-refraction" aria-hidden="true" />
                )}
                <div className="barber-media glass-inner">
                  <img
                    src={barber.imageUrl}
                    alt={barber.imageAlt}
                    width={900}
                    height={1200}
                    loading="lazy"
                    decoding="async"
                    fetchPriority="low"
                    className="page-card-img"
                  />
                  <span className="page-card-grad" aria-hidden="true" />
                  <button
                    type="button"
                    className="detail-trigger"
                    aria-label={`Детальніше: ${barber.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDetail(
                        PAGE_CONTENT.barbers.items,
                        idx,
                        e.currentTarget
                      );
                    }}
                  >
                    Детальніше
                  </button>
                </div>
                <div className="barber-meta glass-inner">
                  <p className="barber-role">
                    {barber.role} · {barber.experience}
                  </p>
                  <h3 className="barber-name">{barber.name}</h3>
                  <p className="barber-specialty">{barber.specialty}</p>
                </div>
              </m.article>
            ))}
          </div>
        </section>

        <section id="gallery" className="page-section" aria-labelledby="gallery-heading">
          <div className="page-sec-head">
            <div>
              <p className="page-kicker">{PAGE_CONTENT.gallery.kicker}</p>
              <h2 id="gallery-heading" className="page-heading">
                {PAGE_CONTENT.gallery.title}
              </h2>
            </div>
            <p className="page-subtitle">{PAGE_CONTENT.gallery.subtitle}</p>
          </div>

          <div className="gallery-grid">
            {PAGE_CONTENT.gallery.items.map((item, idx) => (
              <figure
                key={item.id}
                className="gallery-card"
                onClick={(e) => {
                  const trigger = e.currentTarget.querySelector(
                    '.detail-trigger'
                  ) as HTMLElement | null;
                  onOpenDetail(PAGE_CONTENT.gallery.items, idx, trigger);
                }}
              >
                <div className="gallery-media">
                  <img
                    src={item.imageUrl}
                    alt={item.imageAlt}
                    width={1200}
                    height={1500}
                    loading="lazy"
                    decoding="async"
                    fetchPriority="low"
                    className="page-card-img"
                  />
                  <span className="page-card-grad" aria-hidden="true" />
                  <button
                    type="button"
                    className="detail-trigger"
                    aria-label={`Детальніше: ${item.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDetail(
                        PAGE_CONTENT.gallery.items,
                        idx,
                        e.currentTarget
                      );
                    }}
                  >
                    Детальніше
                  </button>
                </div>
                <figcaption className="gallery-caption">
                  <span className="gallery-title">{item.title}</span>
                  <span className="gallery-sub">{item.caption}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section id="reviews" className="page-section" aria-labelledby="reviews-heading">
          <div className="page-sec-head">
            <div>
              <p className="page-kicker">{PAGE_CONTENT.reviews.kicker}</p>
              <h2 id="reviews-heading" className="page-heading">
                {PAGE_CONTENT.reviews.title}
              </h2>
            </div>
          </div>

          <div className="reviews-grid">
            {PAGE_CONTENT.reviews.items.map((review, idx) => (
              <m.blockquote
                key={review.id}
                className="review-card glass"
                {...getPanelMotionProps(idx)}
              >
                {!prefersReducedMotion && (
                  <span className="glass-refraction" aria-hidden="true" />
                )}
                <span className="review-num glass-inner">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <p className="review-quote glass-inner">«{review.quote}»</p>
                <footer className="review-author glass-inner">{review.author}</footer>
              </m.blockquote>
            ))}
          </div>
        </section>

        <section
          id="contacts"
          className="page-section page-section-last"
          aria-labelledby="contacts-heading"
        >
          <div className="page-sec-head">
            <div>
              <p className="page-kicker">{PAGE_CONTENT.contacts.kicker}</p>
              <h2 id="contacts-heading" className="page-heading">
                {PAGE_CONTENT.contacts.title}
              </h2>
            </div>
          </div>

          <m.div
            className="contacts-panel glass"
            {...getPanelMotionProps(0)}
          >
            {!prefersReducedMotion && (
              <span className="glass-refraction" aria-hidden="true" />
            )}
            <div className="contacts-details glass-inner">
              <div className="contact-block">
                <span className="contact-label">Адреса</span>
                <span className="contact-value">
                  {PAGE_CONTENT.contacts.cityAddress}
                </span>
              </div>
              <div className="contact-block">
                <span className="contact-label">Графік роботи</span>
                <span className="contact-value">
                  {PAGE_CONTENT.contacts.schedule}
                </span>
              </div>
              <div className="contact-block">
                <span className="contact-label">Телефон</span>
                <a
                  href={PAGE_CONTENT.contacts.phoneHref}
                  className="contact-link"
                >
                  {PAGE_CONTENT.contacts.phoneDisplay}
                </a>
              </div>
              <div className="contact-block">
                <span className="contact-label">Instagram</span>
                <span className="contact-value">
                  {PAGE_CONTENT.contacts.instagram}
                </span>
              </div>
            </div>

            <div className="contacts-cta-col glass-inner">
              <p className="contacts-note">{PAGE_CONTENT.contacts.ctaNote}</p>
              <button
                type="button"
                className="glass-btn glass-btn-primary"
                onClick={onBookClick}
              >
                {PAGE_CONTENT.contacts.ctaLabel}
              </button>
            </div>
          </m.div>
        </section>

        <footer className="page-footer">
          <div className="page-footer-info">
            <span className="page-footer-brand">{PAGE_CONTENT.footer.brand}</span>
            <span className="page-footer-meta">{PAGE_CONTENT.footer.meta}</span>
          </div>
          <button
            type="button"
            className="glass-btn glass-btn-ghost"
            onClick={onBackToS2}
          >
            {PAGE_CONTENT.footer.backLabel}
          </button>
        </footer>
          </>
        )}
      </div>
    </div>
  );
});

PageScrollSections.displayName = 'PageScrollSections';

export const PageScroll: React.FC<PageScrollProps> = ({
  isScrolled,
  onBookClick,
  onBackToS2,
  onOpenDetail,
}) => {
  return (
    <>
      <PageScrollSections
        onBookClick={onBookClick}
        onBackToS2={onBackToS2}
        onOpenDetail={onOpenDetail}
      />

      {isScrolled && (
        <button
          type="button"
          className="glass-btn glass-btn-primary page-sticky-cta"
          aria-label="Записатися до барбершопу КУЗНЯ"
          onClick={onBookClick}
        >
          <span className="page-sticky-dot" aria-hidden="true" />
          <span>{PAGE_CONTENT.contacts.ctaLabel}</span>
        </button>
      )}
    </>
  );
};
