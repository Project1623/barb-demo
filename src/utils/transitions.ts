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

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);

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
  return [r, Math.round(Math.min(g, m * 0.96)), b, Math.round(a * (1 - smoothstep(0.1, 0.38, d)))];
}

export const section2CurveFraction = (tSec: number) =>
  tSec < 0.47 ? 1 - 1.506 * tSec : 0.293 * Math.exp(-(tSec - 0.47) / 0.232);

export interface KeyframeItem {
  offset: number;
  transform: string;
  opacity: number;
  [property: string]: string | number | null | undefined;
}

export function buildSection2Keyframes(innerHeight: number, reverse = false): KeyframeItem[] {
  const count = 55;
  return Array.from({ length: count }, (_, k) => {
    const offset = k / (count - 1);
    const rawF = k === count - 1 ? 0 : section2CurveFraction(offset * 1.8);
    const frac = reverse ? 1 - rawF : rawF;
    return { offset, transform: `translateY(${+(frac * innerHeight).toFixed(2)}px)`, opacity: 1 };
  });
}

export type ViewportMode = 'desktop' | 'tablet-portrait' | 'phone-portrait' | 'landscape-short';

export function computeViewportMode(width: number, height: number): ViewportMode {
  if (height <= 520 && width > height) return 'landscape-short';
  if (width >= 600 && height >= width) return 'tablet-portrait';
  if (width <= 820 || height >= width) return 'phone-portrait';
  return 'desktop';
}
