import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWordAcousticInsights,
  type CalibrationContext,
  type EngineResult,
} from './index';

function makeSampleResult(): EngineResult {
  return {
    path: [4, 31, 14, 24, 34, 26, 32],
    path_word: [0, 0, 0, 1, 1, 1, 1],
    spans: [
      [0, 5, 9],   // 80ms
      [1, 9, 12],  // 60ms
      [2, 12, 16], // 80ms -> word 0: 5..16 => 100..320ms (220ms)
      [3, 18, 22], // 80ms
      [4, 22, 34], // 240ms long vowel (madd!)
      [5, 34, 37],
      [6, -1, -1], // unaligned short vowel
    ],
    sites: [
      {
        i: 0,
        window: [4, 31],
        word: 0,
        classes: {
          vowel_sub: {
            alternative: [4, 32],
            llr_log_probs: 4.5,
            llr_inter1: 4.1,
            fused: 4.3,
            label: 'sub1:i',
          },
        },
        flagged: {
          strict: { classes: ['vowel_sub'], site_class: 'vowel_sub' },
        },
      },
    ],
    madd: {
      short_vowel_median_frames: 3, // 60ms baseline
      items: [
        {
          i: 4,
          class: 'muttasil',
          scoring: [4, 5],
          aared_at_stop: false,
          ratio: 4.0,
          count: { strict: 4, balanced: 4 },
          flagged: { strict: false, balanced: false },
        },
      ],
    },
    qalqalah: [],
    gemination: [],
    must_flag: { strict: [[0, 'vowel_sub']] },
  };
}

test('buildWordAcousticInsights computes Viterbi ms bounds, Madd ratios, and calibrated margins', () => {
  const result = makeSampleResult();
  const calCtx: CalibrationContext = {
    fusion: { a: { default: 0.5 } },
    sites: {
      vowel_sub: { status: 'validated', thresholds: { strict: 2.8 } },
    },
    madd: {
      status: 'validated',
      min_short_vowels: 2,
      cuts: { free: { '2|4': 2.5, '4|6': 4.8 } },
    },
    qalqalah: { status: 'experimental', tau: 0.45 },
    gemination: { status: 'off', tau: 0.5 },
  };

  const insights = buildWordAcousticInsights({
    result,
    refWordCount: 2,
    displayWordCount: 2,
    maddPreset: 'strict',
    sitePreset: 'strict',
    calibrationContext: calCtx,
  });

  const w0 = insights.get(0);
  assert.ok(w0);
  assert.equal(w0.wordStartMs, 100);
  assert.equal(w0.wordEndMs, 320);
  assert.equal(w0.durationMs, 220);
  assert.equal(w0.alignedPhonemes, 3);
  assert.equal(w0.totalPhonemes, 3);
  assert.equal(w0.shortVowelBaselineMs, 60);
  assert.equal(w0.siteMarginNats, 1.5); // 4.3 - 2.8

  const w1 = insights.get(1);
  assert.ok(w1);
  assert.equal(w1.wordStartMs, 360);
  assert.equal(w1.wordEndMs, 740);
  assert.equal(w1.alignedPhonemes, 3);
  assert.equal(w1.totalPhonemes, 4);
  assert.equal(w1.maddTelemetry.length, 1);
  assert.equal(w1.maddTelemetry[0].maddClass, 'muttasil');
  assert.equal(w1.maddTelemetry[0].measuredCount, 4);
  assert.equal(w1.maddTelemetry[0].durationMs, 240);
  assert.equal(w1.maddTelemetry[0].ratioToShortVowel, 4);
});

test('buildWordAcousticInsights returns nulls gracefully when spans collapsed instead of fabricating times', () => {
  const result = makeSampleResult();
  result.spans = result.path.map((_, idx) => [idx, -1, -1]);
  result.madd.short_vowel_median_frames = null;

  const insights = buildWordAcousticInsights({
    result,
    refWordCount: 2,
    displayWordCount: 2,
    maddPreset: 'strict',
    sitePreset: 'strict',
  });

  const w0 = insights.get(0);
  assert.ok(w0);
  assert.equal(w0.wordStartMs, null);
  assert.equal(w0.wordEndMs, null);
  assert.equal(w0.durationMs, null);
  assert.equal(w0.alignedPhonemes, 0);
  assert.equal(w0.shortVowelBaselineMs, null);
});
