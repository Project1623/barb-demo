import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBoundedCanvasSize,
  computeCoverCrop,
  computeEffectiveSampleStep,
  computePass1SampleSet,
  getCameraTierConfig,
  hasSequentialTimestamps,
  packCameraFrames,
  subsampleArrayUniform,
  unpackCameraFrames,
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

test('computeCoverCrop fills canvas without distortion for 1440x810, 1920x944, and 390x844 viewports', () => {
  const viewports = [
    { w: 1440, h: 810 },
    { w: 1920, h: 944 },
    { w: 390, h: 844 },
  ];
  const srcW = 1280;
  const srcH = 716;

  for (const vp of viewports) {
    const crop = computeCoverCrop(srcW, srcH, vp.w, vp.h);
    assert.ok(crop.sx >= 0);
    assert.ok(crop.sy >= 0);
    assert.ok(crop.sw > 0 && crop.sh > 0);
    assert.ok(crop.sx + crop.sw <= srcW + 1e-6);
    assert.ok(crop.sy + crop.sh <= srcH + 1e-6);
    // Centered crop guarantees symmetric margins (no empty gaps)
    assert.ok(Math.abs(crop.sx * 2 + crop.sw - srcW) < 1e-6);
    assert.ok(Math.abs(crop.sy * 2 + crop.sh - srcH) < 1e-6);
    // Aspect ratio of source crop matches canvas aspect ratio (zero distortion)
    assert.ok(Math.abs(crop.sw / crop.sh - vp.w / vp.h) < 1e-3);
  }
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

test('computePass1SampleSet selects >= 24 uniformly spaced samples including start and end', () => {
  const s = computePass1SampleSet(121, 25);
  assert.equal(s.size, 25);
  assert.equal(s.has(0), true);
  assert.equal(s.has(60), true);
  assert.equal(s.has(120), true);
});

test('hasSequentialTimestamps validates monotonic timestamps for readiness', () => {
  const seq = Array.from({ length: 24 }, (_, i) => i * 40000);
  assert.equal(hasSequentialTimestamps(seq, 20), true);
  assert.equal(hasSequentialTimestamps(seq.slice(0, 19), 20), false);
  const broken = [...seq];
  broken[10] = broken[9] - 1;
  assert.equal(hasSequentialTimestamps(broken, 20), false);
});

test('packCameraFrames and unpackCameraFrames round-trip binary blobs cleanly', () => {
  const packed = packCameraFrames(1, 121, [
    { timestampUs: 1000, bytes: new Uint8Array([1, 2, 3, 4]) },
    { timestampUs: 2000, bytes: new Uint8Array([9, 8, 7]) },
  ]);
  const unpacked = unpackCameraFrames(packed);
  assert.ok(unpacked);
  assert.equal(unpacked.pass, 1);
  assert.equal(unpacked.totalFrames, 121);
  assert.equal(unpacked.frames.length, 2);
  assert.equal(unpacked.frames[0].timestampUs, 1000);
  assert.deepEqual(Array.from(new Uint8Array(unpacked.frames[0].buffer)), [1, 2, 3, 4]);
  assert.equal(unpacked.frames[1].timestampUs, 2000);
  assert.deepEqual(Array.from(new Uint8Array(unpacked.frames[1].buffer)), [9, 8, 7]);
});

