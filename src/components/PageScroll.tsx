import React, { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { ASSETS, DetailItem, PAGE_CONTENT } from '../data/content';
import { useSpecularGlow } from '../utils/useSpecularGlow';

interface PageScrollProps {
  isScrolled: boolean;
  onBookClick: () => void;
  onBackToS2: () => void;
  onOpenDetail: (items: DetailItem[], index: number, triggerEl: HTMLElement | null) => void;
}

const EASE_APPLE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const SectionHead: React.FC<{ id: string; kicker: string; title: string; subtitle?: string }> = ({
  id,
  kicker,
  title,
  subtitle,
}) => (
  <div className="page-sec-head">
    <div>
      <p className="page-kicker">{kicker}</p>
      <h2 id={id} className="page-heading">
        {title}
      </h2>
    </div>
    {subtitle && <p className="page-subtitle">{subtitle}</p>}
  </div>
);

const PageScrollSections: React.FC<Omit<PageScrollProps, 'isScrolled'>> = React.memo(
  ({ onBookClick, onBackToS2, onOpenDetail }) => {
    const rm = useReducedMotion();
    const contentRef = useRef<HTMLDivElement | null>(null);
    const [mountLower, setMountLower] = useState(() =>
      typeof window === 'undefined'
        ? true
        : new URLSearchParams(window.location.search).get('state') === 'page' || window.scrollY > 10
    );

    useEffect(() => {
      if (mountLower) return;
      const raf = requestAnimationFrame(() => startTransition(() => setMountLower(true)));
      return () => cancelAnimationFrame(raf);
    }, [mountLower]);

    useSpecularGlow(contentRef, true, '.glass');

    const scrollToContacts = useCallback(() => {
      setMountLower(true);
      requestAnimationFrame(() =>
        contentRef.current?.querySelector('#contacts')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      );
    }, []);

    const motionProps = (index: number, immediate = false) =>
      rm
        ? {}
        : {
            initial: { opacity: 0, y: 16 },
            whileInView: {
              opacity: 1,
              y: 0,
              transition: { duration: 0.45, delay: index * 0.05, ease: EASE_APPLE },
            },
            viewport: { once: true, amount: immediate ? 0.08 : 0.1 },
          };

    const openFromCard = (items: DetailItem[], idx: number, el: HTMLElement) =>
      onOpenDetail(items, idx, el.querySelector('.detail-trigger'));

    const refraction = !rm && <span className="glass-refraction" aria-hidden="true" />;
    const contactRows: Array<[string, React.ReactNode]> = [
      ['Адреса', PAGE_CONTENT.contacts.cityAddress],
      ['Графік роботи', PAGE_CONTENT.contacts.schedule],
      [
        'Телефон',
        <a key="tel" href={PAGE_CONTENT.contacts.phoneHref} className="contact-link">
          {PAGE_CONTENT.contacts.phoneDisplay}
        </a>,
      ],
      ['Instagram', PAGE_CONTENT.contacts.instagram],
    ];

    return (
      <div
        ref={contentRef}
        className="page-content"
        data-testid="page-content"
        aria-label="Детальна інформація про барбершоп КУЗНЯ"
      >
        <div
          className="page-bg"
          aria-hidden="true"
          style={{
            backgroundImage: `linear-gradient(to bottom, rgba(12, 10, 9, 0.90) 0%, rgba(13, 11, 10, 0.85) 38%, rgba(12, 10, 9, 0.93) 100%), url("${ASSETS.section2Plate}")`,
          }}
        />

        <div className="page-shell">
          <section id="services" className="page-section" aria-labelledby="services-heading">
            <SectionHead
              id="services-heading"
              kicker={PAGE_CONTENT.services.kicker}
              title={PAGE_CONTENT.services.title}
              subtitle={PAGE_CONTENT.services.subtitle}
            />
            <m.div className="services-panel glass" {...motionProps(0, true)}>
              {refraction}
              <div className="services-list glass-inner">
                {PAGE_CONTENT.services.items.map((svc, idx) => (
                  <article
                    key={svc.id}
                    className="service-row"
                    onClick={(e) => openFromCard(PAGE_CONTENT.services.items, idx, e.currentTarget)}
                  >
                    <span className="service-index">{String(idx + 1).padStart(2, '0')}</span>
                    <div className="service-info">
                      <h3 className="service-name">{svc.name}</h3>
                      <p className="service-desc">{svc.description}</p>
                    </div>
                    <span className="service-duration">{svc.duration}</span>
                    <span className="service-price">{svc.price}</span>
                    <div className="service-actions">
                      <button
                        type="button"
                        className="detail-trigger"
                        aria-label={`Детальніше: ${svc.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDetail(PAGE_CONTENT.services.items, idx, e.currentTarget);
                        }}
                      >
                        Детальніше
                      </button>
                      <button
                        type="button"
                        className="glass-btn glass-btn-ghost service-cta"
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToContacts();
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

          {mountLower && (
            <>
              <section id="barbers" className="page-section" aria-labelledby="barbers-heading">
                <SectionHead
                  id="barbers-heading"
                  kicker={PAGE_CONTENT.barbers.kicker}
                  title={PAGE_CONTENT.barbers.title}
                  subtitle={PAGE_CONTENT.barbers.subtitle}
                />
                <div className="barbers-grid">
                  {PAGE_CONTENT.barbers.items.map((b, idx) => (
                    <m.article
                      key={b.id}
                      className="barber-card glass"
                      onClick={(e) => openFromCard(PAGE_CONTENT.barbers.items, idx, e.currentTarget)}
                      {...motionProps(idx)}
                    >
                      {refraction}
                      <div className="barber-media glass-inner">
                        <img
                          src={b.image}
                          alt={b.imageAlt}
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
                          aria-label={`Детальніше: ${b.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDetail(PAGE_CONTENT.barbers.items, idx, e.currentTarget);
                          }}
                        >
                          Детальніше
                        </button>
                      </div>
                      <div className="barber-meta glass-inner">
                        <p className="barber-role">
                          {b.role} · {b.experience}
                        </p>
                        <h3 className="barber-name">{b.name}</h3>
                        <p className="barber-specialty">{b.specialty}</p>
                      </div>
                    </m.article>
                  ))}
                </div>
              </section>

              <section id="gallery" className="page-section" aria-labelledby="gallery-heading">
                <SectionHead
                  id="gallery-heading"
                  kicker={PAGE_CONTENT.gallery.kicker}
                  title={PAGE_CONTENT.gallery.title}
                  subtitle={PAGE_CONTENT.gallery.subtitle}
                />
                <div className="gallery-grid">
                  {PAGE_CONTENT.gallery.items.map((item, idx) => (
                    <figure
                      key={item.id}
                      className="gallery-card"
                      onClick={(e) => openFromCard(PAGE_CONTENT.gallery.items, idx, e.currentTarget)}
                    >
                      <div className="gallery-media">
                        <img
                          src={item.image}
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
                            onOpenDetail(PAGE_CONTENT.gallery.items, idx, e.currentTarget);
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
                <SectionHead
                  id="reviews-heading"
                  kicker={PAGE_CONTENT.reviews.kicker}
                  title={PAGE_CONTENT.reviews.title}
                />
                <div className="reviews-grid">
                  {PAGE_CONTENT.reviews.items.map((rev, idx) => (
                    <m.blockquote key={rev.id} className="review-card glass" {...motionProps(idx)}>
                      {refraction}
                      <span className="review-num glass-inner">{String(idx + 1).padStart(2, '0')}</span>
                      <p className="review-quote glass-inner">«{rev.quote}»</p>
                      <footer className="review-author glass-inner">{rev.author}</footer>
                    </m.blockquote>
                  ))}
                </div>
              </section>

              <section id="contacts" className="page-section page-section-last" aria-labelledby="contacts-heading">
                <SectionHead
                  id="contacts-heading"
                  kicker={PAGE_CONTENT.contacts.kicker}
                  title={PAGE_CONTENT.contacts.title}
                />
                <m.div className="contacts-panel glass" {...motionProps(0)}>
                  {refraction}
                  <div className="contacts-details glass-inner">
                    {contactRows.map(([label, content]) => (
                      <div key={label} className="contact-block">
                        <span className="contact-label">{label}</span>
                        <span className={typeof content === 'string' ? 'contact-value' : undefined}>{content}</span>
                      </div>
                    ))}
                  </div>
                  <div className="contacts-cta-col glass-inner">
                    <p className="contacts-note">{PAGE_CONTENT.contacts.ctaNote}</p>
                    <button type="button" className="glass-btn glass-btn-primary" onClick={onBookClick}>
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
                <button type="button" className="glass-btn glass-btn-ghost" onClick={onBackToS2}>
                  {PAGE_CONTENT.footer.backLabel}
                </button>
              </footer>
            </>
          )}
        </div>
      </div>
    );
  }
);

PageScrollSections.displayName = 'PageScrollSections';

export const PageScroll: React.FC<PageScrollProps> = ({ isScrolled, ...rest }) => (
  <>
    <PageScrollSections {...rest} />
    {isScrolled && (
      <button
        type="button"
        className="glass-btn glass-btn-primary page-sticky-cta"
        aria-label="Записатися до барбершопу КУЗНЯ"
        onClick={rest.onBookClick}
      >
        <span className="page-sticky-dot" aria-hidden="true" />
        <span>{PAGE_CONTENT.contacts.ctaLabel}</span>
      </button>
    )}
  </>
);
