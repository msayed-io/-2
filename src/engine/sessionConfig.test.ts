import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectOptInChecks,
  formatReadinessLabelAr,
  readCalibrationContext,
  resolveSessionHeads,
  selectFastestContext,
  summarizeCalibrationStatuses,
} from './sessionConfig';
import type { CalibrationData } from './types';

test('selectFastestContext picks lowest chunkMs calibrated context (c16_l64 at 160ms)', () => {
  const res = selectFastestContext({
    availableContexts: ['c48_l64', 'c32_l64', 'c16_l64'],
    defaultContext: 'c32_l64',
    chunkMs: (c) => (c === 'c16_l64' ? 160 : c === 'c32_l64' ? 320 : 480),
    calibrationContexts: ['c32_l64', 'c16_l64'],
  });
  assert.equal(res.context, 'c16_l64');
  assert.equal(res.chunkMs, 160);
  assert.equal(res.isFastest, true);
  assert.equal(res.calibrated, true);
});

test('selectFastestContext prefers calibrated context over faster uncalibrated context', () => {
  const res = selectFastestContext({
    availableContexts: ['c16_l64', 'c32_l64'],
    defaultContext: 'c32_l64',
    chunkMs: (c) => (c === 'c16_l64' ? 160 : 320),
    calibrationContexts: ['c32_l64'],
  });
  assert.equal(res.context, 'c32_l64');
  assert.equal(res.chunkMs, 320);
  assert.equal(res.isFastest, false);
  assert.equal(res.calibrated, true);
});

test('resolveSessionHeads includes core engine heads plus conf when declared', () => {
  const heads = resolveSessionHeads([
    'log_probs',
    'inter1_log_probs',
    'timing_log_probs',
    'attr_qalqalah',
    'gem',
    'conf',
    'attr_ghunna',
  ]);
  assert.deepEqual(heads, [
    'log_probs',
    'inter1_log_probs',
    'timing_log_probs',
    'attr_qalqalah',
    'gem',
    'conf',
  ]);
});

test('readCalibrationContext & helpers read strictly from calibration JSON', () => {
  const cal: CalibrationData = {
    default_context: 'c32_l64',
    classes: ['vowel_sub'],
    contexts: {
      c32_l64: {
        fusion: { a: { default: 0.5 }, clip: [-30, 30] },
        sites: {
          vowel_sub: { status: 'validated', thresholds: { strict: 4 } },
          cons_sub: { status: 'unverified', thresholds: { strict: 5 } },
        },
        madd: { status: 'validated', min_short_vowels: 4, cuts: {} },
        qalqalah: { status: 'experimental', tau: 0.4 },
        gemination: { status: 'off', tau: 0.5 },
      },
    },
  };

  const resolved = readCalibrationContext(cal, 'c16_l64');
  assert.ok(resolved);
  assert.equal(resolved.contextName, 'c32_l64');

  const statuses = summarizeCalibrationStatuses(resolved.context);
  assert.equal(statuses.sites.vowel_sub, 'validated');
  assert.equal(statuses.madd, 'validated');
  assert.equal(statuses.qalqalah, 'experimental');
  assert.equal(statuses.gemination, 'off');

  assert.deepEqual(collectOptInChecks(resolved.context, false), []);
  assert.deepEqual(collectOptInChecks(resolved.context, true), ['cons_sub', 'qalqalah']);
  assert.equal(readCalibrationContext(null, 'c16_l64'), null);
});

test('formatReadinessLabelAr returns crisp Arabic readiness labels', () => {
  assert.equal(formatReadinessLabelAr('ready'), 'جاهز');
  assert.equal(formatReadinessLabelAr('listening'), 'يستمع');
  assert.equal(formatReadinessLabelAr('processing'), 'يعالج');
  assert.equal(formatReadinessLabelAr('loading'), 'جارٍ التهيئة');
  assert.equal(formatReadinessLabelAr('error'), 'غير جاهز');
});
