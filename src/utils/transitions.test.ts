import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSection2Keyframes,
  cleanGreenSpillPixel,
  computeViewportMode,
  easeOutCubic,
  section2CurveFraction,
  smoothstep,
} from './transitions';

test('smoothstep clamps and interpolates smoothly', () => {
  assert.equal(smoothstep(0.1, 0.38, 0.05), 0);
  assert.equal(smoothstep(0.1, 0.38, 0.1), 0);
  assert.equal(smoothstep(0.1, 0.38, 0.38), 1);
  assert.equal(smoothstep(0.1, 0.38, 0.9), 1);
  const mid = smoothstep(0.1, 0.38, 0.24);
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
});

test('cleanGreenSpillPixel removes green halo while preserving charcoal rock pixels', () => {
  // Pure dark charcoal pixel (r=30, g=28, b=26, a=255): untouched
  assert.deepEqual(cleanGreenSpillPixel(30, 28, 26, 255), [30, 28, 26, 255]);

  // Transparent pixel: untouched
  assert.deepEqual(cleanGreenSpillPixel(0, 255, 0, 0), [0, 255, 0, 0]);

  // Strong green screen pixel (r=20, g=220, b=20, a=255): d=(220-20)/255 = 0.784 > 0.38 -> alpha becomes 0
  const [, newG, , newA] = cleanGreenSpillPixel(20, 220, 20, 255);
  assert.equal(newA, 0);
  assert.equal(newG, Math.round(20 * 0.96));

  // Partial green fringe (r=50, g=110, b=40, a=255): d=60/255 = 0.235 -> partial alpha
  const [, fringeG, , fringeA] = cleanGreenSpillPixel(50, 110, 40, 255);
  assert.ok(fringeA > 0 && fringeA < 255);
  assert.equal(fringeG, Math.round(50 * 0.96));
});

test('section2CurveFraction follows glide-then-settle curve', () => {
  assert.equal(section2CurveFraction(0), 1);
  const atJoin = section2CurveFraction(0.47);
  assert.ok(Math.abs(atJoin - 0.293) < 1e-6);
  const beforeJoin = section2CurveFraction(0.2);
  assert.ok(Math.abs(beforeJoin - (1 - 1.506 * 0.2)) < 1e-9);
  const late = section2CurveFraction(1.8);
  assert.ok(late > 0 && late < 0.002);
});

test('buildSection2Keyframes builds 55 frames starting at innerHeight and ending at 0', () => {
  const forward = buildSection2Keyframes(900, false);
  assert.equal(forward.length, 55);
  assert.equal(forward[0].offset, 0);
  assert.equal(forward[0].transform, 'translateY(900px)');
  assert.equal(forward[54].offset, 1);
  assert.equal(forward[54].transform, 'translateY(0px)');

  const reverse = buildSection2Keyframes(900, true);
  assert.equal(reverse.length, 55);
  assert.equal(reverse[0].transform, 'translateY(0px)');
  assert.equal(reverse[54].transform, 'translateY(900px)');
});

test('easeOutCubic maps [0,1] to [0,1] monotonically', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(Math.abs(easeOutCubic(0.5) - 0.875) < 1e-9);
});

test('computeViewportMode classifies desktop, portrait phone, portrait tablet, and short landscape', () => {
  assert.equal(computeViewportMode(1440, 810), 'desktop');
  assert.equal(computeViewportMode(390, 844), 'phone-portrait');
  assert.equal(computeViewportMode(768, 1024), 'tablet-portrait');
  assert.equal(computeViewportMode(667, 375), 'landscape-short');
});
