export const EASINGS = {
  QOUT: 'cubic-bezier(.25,1,.5,1)',
  COUT: 'cubic-bezier(.33,1,.68,1)',
  CIN: 'cubic-bezier(.32,0,.67,0)',
  EASE_OUT: 'cubic-bezier(.16,1,.3,1)',
} as const;

export const LETTER_DELAY_OFFSETS = [0, 100, 270, 240, 200, 370] as const;

export const SECTION2_IN_LAGS = {
  title: 0,
  body: 100,
  arrow: 100,
  card1: 0,
  card2: 150,
  card3: 300,
} as const;

export const SECTION2_OUT_LAGS = {
  title: 100,
  body: 0,
  arrow: 0,
  card1: 300,
  card2: 150,
  card3: 0,
} as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeOutCubic(x: number): number {
  const t = clamp(x, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Clean green spill left by background removal on charcoal rock mounds.
 * Matches the exact formula:
 * m = max(r, b), d = (g - m) / 255
 * if d > 0: alpha *= (1 - smoothstep(0.10, 0.38, d)), g = min(g, m * 0.96)
 */
export function cleanGreenSpillPixel(
  r: number,
  g: number,
  b: number,
  a: number
): [number, number, number, number] {
  if (a <= 0) return [r, g, b, a];
  const m = Math.max(r, b);
  const d = (g - m) / 255;
  if (d <= 0) return [r, g, b, a];

  const newAlpha = Math.round(a * (1 - smoothstep(0.1, 0.38, d)));
  const newG = Math.round(Math.min(g, m * 0.96));
  return [r, newG, b, newAlpha];
}

/**
 * Reference reel smooth-scroll curve fraction f(t) for t in [0, 1.8] seconds.
 * f(t) = 1 - 1.506 * t while t < 0.47
 * f(t) = 0.293 * exp(-(t - 0.47) / 0.232) after 0.47
 */
export function section2CurveFraction(tSec: number): number {
  if (tSec < 0.47) {
    return 1 - 1.506 * tSec;
  }
  return 0.293 * Math.exp(-(tSec - 0.47) / 0.232);
}

export interface KeyframeItem {
  offset: number;
  transform: string;
  opacity: number;
  [property: string]: string | number | null | undefined;
}

/**
 * Generates the exact 55-keyframe linear animation for Section 2 elements.
 */
export function buildSection2Keyframes(
  innerHeight: number,
  reverse = false
): KeyframeItem[] {
  const count = 55;
  const durationSec = 1.8;
  const keyframes: KeyframeItem[] = [];

  for (let k = 0; k < count; k++) {
    const offset = k / (count - 1);
    const tSec = offset * durationSec;
    const rawF = k === count - 1 ? 0 : section2CurveFraction(tSec);
    const frac = reverse ? 1 - rawF : rawF;
    const yPx = +(frac * innerHeight).toFixed(2);
    keyframes.push({
      offset,
      transform: `translateY(${yPx}px)`,
      opacity: 1,
    });
  }

  return keyframes;
}

export type ViewportMode =
  | 'desktop'
  | 'tablet-portrait'
  | 'phone-portrait'
  | 'landscape-short';

export function computeViewportMode(width: number, height: number): ViewportMode {
  if (height <= 520 && width > height) {
    return 'landscape-short';
  }
  if (width >= 600 && height >= width) {
    return 'tablet-portrait';
  }
  if (width <= 820 || height >= width) {
    return 'phone-portrait';
  }
  return 'desktop';
}
