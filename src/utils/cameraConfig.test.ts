import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBoundedCanvasSize,
  computeCoverCrop,
  computeEffectiveSampleStep,
  getCameraTierConfig,
  subsampleArrayUniform,
} from './cameraConfig';

test('getCameraTierConfig returns exact tier specs without reducing high frameStep', () => {
  assert.deepEqual(getCameraTierConfig('high'), {
    frameStep: 1,
    width: 1280,
    height: 720,
    quality: 0.84,
    dprCap: 2,
  });
  assert.deepEqual(getCameraTierConfig('mid'), {
    frameStep: 2,
    width: 960,
    height: 540,
    quality: 0.76,
    dprCap: 1.5,
  });
  assert.deepEqual(getCameraTierConfig('low'), {
    frameStep: 3,
    width: 720,
    height: 405,
    quality: 0.72,
    dprCap: 1.5,
  });
});

test('computeEffectiveSampleStep respects tierStep and caps total frames <= 240', () => {
  assert.equal(computeEffectiveSampleStep(120, 1), 1);
  assert.equal(computeEffectiveSampleStep(120, 2), 2);
  assert.equal(computeEffectiveSampleStep(120, 3), 3);
  assert.equal(computeEffectiveSampleStep(480, 1), 2);
  assert.equal(computeEffectiveSampleStep(500, 1), 3);
});

test('subsampleArrayUniform reduces arrays larger than maxCount uniformly', () => {
  const arr = Array.from({ length: 300 }, (_, i) => i);
  const sub = subsampleArrayUniform(arr, 240);
  assert.ok(sub.length <= 240);
  assert.equal(sub[0], 0);
});

test('computeCoverCrop computes centered object-fit: cover source crop', () => {
  assert.deepEqual(computeCoverCrop(1280, 720, 1440, 810), {
    sx: 0,
    sy: 0,
    sw: 1280,
    sh: 720,
  });

  // Portrait destination crops sides equally
  const portrait = computeCoverCrop(1280, 720, 390, 844);
  assert.equal(portrait.sy, 0);
  assert.equal(portrait.sh, 720);
  assert.ok(portrait.sx > 0 && portrait.sw < 1280);
  assert.ok(Math.abs(portrait.sx * 2 + portrait.sw - 1280) < 1e-6);
});

test('computeBoundedCanvasSize caps backing resolution to tier budget and preserves aspect', () => {
  const lowDesktop = computeBoundedCanvasSize(1440, 900, 1, 720, 405);
  assert.ok(lowDesktop.width * lowDesktop.height <= 720 * 405 + 1500);
  assert.ok(lowDesktop.width < 1440);
  assert.ok(Math.abs(lowDesktop.width / lowDesktop.height - 1440 / 900) < 0.02);

  const midDesktop = computeBoundedCanvasSize(1440, 900, 1, 960, 540);
  assert.ok(midDesktop.width > lowDesktop.width && midDesktop.width < 1440);

  const smallViewport = computeBoundedCanvasSize(640, 360, 1, 1280, 720);
  assert.deepEqual(smallViewport, { width: 640, height: 360 });
});
