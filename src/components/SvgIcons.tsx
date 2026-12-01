import React from 'react';

export const FoundryLogoSvg: React.FC = () => (
  <svg viewBox="0 0 56 56" fill="none" aria-hidden="true" className="logo-svg">
    <circle cx="28" cy="28" r="26" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="28" cy="28" r="21" stroke="currentColor" strokeWidth="0.8" strokeDasharray="1.5 3" />
    <path
      d="M28 13C28 13 21.5 21.2 21.5 27.6C21.5 31.8 24.4 35.2 28 35.2C31.6 35.2 34.5 31.8 34.5 27.6C34.5 24.5 32.8 21.6 31.1 19.6C30.8 22.1 29.4 23.6 28.4 23.6C27.2 23.6 26.8 21.4 28 13Z"
      fill="currentColor"
    />
    <path d="M17 41H39M20 45H36" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const PlayTriangleSvg: React.FC = () => (
  <svg id="play" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="play-svg">
    <path d="M7 4L19 12L7 20Z" stroke="#EDE3DA" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

export const Section2ArrowSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 26 26" fill="none" aria-hidden="true" className={className}>
    <path
      d="M3 23L23 3M8 3H23V18"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      strokeLinejoin="miter"
    />
  </svg>
);

export const ScrollHintArrowSvg: React.FC = () => (
  <svg className="scroll-hint__arrow" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path
      d="M6 1.5v8M2.5 6.5 6 10l3.5-3.5"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const GLYPHS: React.ReactNode[] = [
  <path d="M8 1.5V14.5M4 5H12" stroke="currentColor" strokeWidth="1.2" />,
  <polygon points="8,2 14,8 8,14 2,8" stroke="currentColor" strokeWidth="1.2" />,
  <path d="M8 2.5V13.5M2.5 8H13.5" stroke="currentColor" strokeWidth="1.2" />,
  <>
    <circle cx="8" cy="8" r="1.2" fill="currentColor" />
    <circle cx="8" cy="3" r="1.1" fill="currentColor" />
    <circle cx="8" cy="13" r="1.1" fill="currentColor" />
    <circle cx="3" cy="8" r="1.1" fill="currentColor" />
    <circle cx="13" cy="8" r="1.1" fill="currentColor" />
  </>,
  <path d="M8 2V14M2 8H14M3.75 3.75L12.25 12.25M12.25 3.75L3.75 12.25" stroke="currentColor" strokeWidth="1.1" />,
  <path d="M8 1.5L9.6 6.4L14.5 8L9.6 9.6L8 14.5L6.4 9.6L1.5 8L6.4 6.4Z" fill="currentColor" />,
  <>
    <polygon points="8,2.2 14,13.2 2,13.2" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    <line x1="5.2" y1="9.8" x2="10.8" y2="9.8" stroke="currentColor" strokeWidth="1.1" />
  </>,
];

export const GlyphColumnIcons: React.FC = () => (
  <>
    {GLYPHS.map((shape, idx) => (
      <svg key={idx} viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
        {shape}
      </svg>
    ))}
  </>
);
