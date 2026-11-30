import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectTier,
  evaluateWatchdogWindow,
  hasExplicitQueryTier,
  isExplicitLowTier,
} from './quality';

test('detectTier returns low for constrained hardware or network preferences', () => {
  assert.equal(detectTier({ cores: 2, memory: 8 }), 'low');
  assert.equal(detectTier({ cores: 8, memory: 2 }), 'low');
  assert.equal(detectTier({ cores: 8, memory: 8, reducedMotion: true }), 'low');
  assert.equal(detectTier({ cores: 8, memory: 8, saveData: true }), 'low');
  assert.equal(detectTier({ cores: 8, memory: 8, effectiveType: '2g' }), 'low');
  assert.equal(detectTier({ cores: 8, memory: 8, effectiveType: 'slow-2g' }), 'low');
});

test('detectTier returns mid for mid-range hardware or standard mobile viewport', () => {
  assert.equal(detectTier({ cores: 4, memory: 8 }), 'mid');
  assert.equal(detectTier({ cores: 8, memory: 4 }), 'mid');
  assert.equal(detectTier({ cores: 8, memory: 8, isMobile: true, dpr: 2 }), 'mid');
});

test('detectTier returns high for desktop/high-end devices', () => {
  assert.equal(detectTier({ cores: 8, memory: 8, isMobile: false, dpr: 2 }), 'high');
  assert.equal(detectTier({ cores: 6, memory: 8, isMobile: true, dpr: 3 }), 'high');
});

test('detectTier honors explicit valid queryTier override and disables watchdog', () => {
  assert.equal(detectTier({ cores: 8, memory: 8, queryTier: 'low' }), 'low');
  assert.equal(detectTier({ cores: 2, memory: 2, queryTier: 'high' }), 'high');
  assert.equal(detectTier({ cores: 8, memory: 8, queryTier: 'invalid' }), 'high');
  assert.equal(hasExplicitQueryTier({ queryTier: 'high' }), true);
  assert.equal(hasExplicitQueryTier({ queryTier: 'low' }), true);
  assert.equal(hasExplicitQueryTier({ queryTier: null }), false);
  assert.equal(isExplicitLowTier({ queryTier: 'low' }), true);
  assert.equal(isExplicitLowTier({ queryTier: 'high' }), false);
  assert.equal(isExplicitLowTier({ queryTier: null }), false);
});

test('evaluateWatchdogWindow protects strong desktop from low tier and never enables crossfade on >4GB desktop', () => {
  const strongDesktop = { isMobile: false, memory: 8, cores: 8 };
  assert.deepEqual(evaluateWatchdogWindow(16.6, 'high', strongDesktop), {
    nextTier: 'high',
    disableCamera: false,
  });
  assert.deepEqual(evaluateWatchdogWindow(25, 'high', strongDesktop), {
    nextTier: 'mid',
    disableCamera: false,
  });
  // Strong desktop stays at mid even if slow
  assert.deepEqual(evaluateWatchdogWindow(38, 'mid', strongDesktop), {
    nextTier: 'mid',
    disableCamera: false,
  });
  // Desktop with 8GB never switches to crossfade even on forced low tier
  assert.deepEqual(evaluateWatchdogWindow(40, 'low', { isMobile: false, memory: 8, cores: 4 }), {
    nextTier: 'low',
    disableCamera: false,
  });
});

test('evaluateWatchdogWindow downgrades mobile or low-memory devices and allows crossfade only there', () => {
  const mobileEnv = { isMobile: true, memory: 4, cores: 4 };
  assert.deepEqual(evaluateWatchdogWindow(25, 'mid', mobileEnv), {
    nextTier: 'low',
    disableCamera: false,
  });
  assert.deepEqual(evaluateWatchdogWindow(25, 'low', mobileEnv), {
    nextTier: 'low',
    disableCamera: false,
  });
  assert.deepEqual(evaluateWatchdogWindow(38, 'low', mobileEnv), {
    nextTier: 'low',
    disableCamera: true,
  });
});
