import React from 'react';

export const FoundryLogoSvg: React.FC = () => (
  <svg
    viewBox="0 0 56 56"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="logo-svg"
  >
    <circle cx="28" cy="28" r="26" stroke="currentColor" strokeWidth="1.6" />
    <circle
      cx="28"
      cy="28"
      r="21"
      stroke="currentColor"
      strokeWidth="0.8"
      strokeDasharray="1.5 3"
    />
    <path
      d="M28 13C28 13 21.5 21.2 21.5 27.6C21.5 31.8 24.4 35.2 28 35.2C31.6 35.2 34.5 31.8 34.5 27.6C34.5 24.5 32.8 21.6 31.1 19.6C30.8 22.1 29.4 23.6 28.4 23.6C27.2 23.6 26.8 21.4 28 13Z"
      fill="currentColor"
    />
    <line
      x1="17"
      y1="41"
      x2="39"
      y2="41"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <line
      x1="20"
      y1="45"
      x2="36"
      y2="45"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
  </svg>
);

export const PlayTriangleSvg: React.FC = () => (
  <svg
    id="play"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="play-svg"
  >
    <path
      d="M7 4L19 12L7 20Z"
      stroke="#EDE3DA"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </svg>
);

export const Section2ArrowSvg: React.FC<{ className?: string }> = ({
  className,
}) => (
  <svg
    viewBox="0 0 26 26"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <line
      x1="3"
      y1="23"
      x2="23"
      y2="3"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
    />
    <polyline
      points="8,3 23,3 23,18"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      strokeLinejoin="miter"
    />
  </svg>
);

export const GlyphColumnIcons: React.FC = () => (
  <>
    {/* 1. Dagger cross (vertical line with short bar at y=5) */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <line x1="8" y1="1.5" x2="8" y2="14.5" stroke="currentColor" strokeWidth="1.2" />
      <line x1="4" y1="5" x2="12" y2="5" stroke="currentColor" strokeWidth="1.2" />
    </svg>

    {/* 2. Diamond outline */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <polygon
        points="8,2 14,8 8,14 2,8"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>

    {/* 3. Plus */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <line x1="8" y1="2.5" x2="8" y2="13.5" stroke="currentColor" strokeWidth="1.2" />
      <line x1="2.5" y1="8" x2="13.5" y2="8" stroke="currentColor" strokeWidth="1.2" />
    </svg>

    {/* 4. Four dots around a centre dot */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <circle cx="8" cy="8" r="1.2" fill="currentColor" />
      <circle cx="8" cy="3" r="1.1" fill="currentColor" />
      <circle cx="8" cy="13" r="1.1" fill="currentColor" />
      <circle cx="3" cy="8" r="1.1" fill="currentColor" />
      <circle cx="13" cy="8" r="1.1" fill="currentColor" />
    </svg>

    {/* 5. Eight-spoke asterisk */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <line x1="8" y1="2" x2="8" y2="14" stroke="currentColor" strokeWidth="1.1" />
      <line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.1" />
      <line x1="3.75" y1="3.75" x2="12.25" y2="12.25" stroke="currentColor" strokeWidth="1.1" />
      <line x1="12.25" y1="3.75" x2="3.75" y2="12.25" stroke="currentColor" strokeWidth="1.1" />
    </svg>

    {/* 6. Filled four-point star */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <path
        d="M8 1.5L9.6 6.4L14.5 8L9.6 9.6L8 14.5L6.4 9.6L1.5 8L6.4 6.4Z"
        fill="currentColor"
      />
    </svg>

    {/* 7. Triangle with a bar inside */}
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="glyph-svg">
      <polygon
        points="8,2.2 14,13.2 2,13.2"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <line x1="5.2" y1="9.8" x2="10.8" y2="9.8" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  </>
);
