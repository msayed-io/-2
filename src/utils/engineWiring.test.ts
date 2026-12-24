import test from 'node:test';
import assert from 'node:assert/strict';
import { TajweedEvaluator, WordStatus, augmentSessionError } from '../engine';
import {
  computeCapsuleTransitionMs,
  formatReadinessLabelAr,
  formatReciterErrorAr,
  mapEngineStatusToPhase,
} from './arabicLabels';
import { tokenizeUthmaniAyah } from './uthmaniText';

test('tokenizeUthmaniAyah separates phonetic words and standalone Quranic ornaments', () => {
  const res = tokenizeUthmaniAyah('وَمِنْ شَرِّ غَاسِقٍ ۞ إِذَا وَقَبَ');
  assert.equal(res.phoneticWordCount, 5);
  assert.equal(res.tokens.length, 6);
  assert.equal(res.tokens[3].kind, 'ornament');
  assert.equal(res.tokens[3].wordIndex, null);
  assert.equal(res.tokens[4].wordIndex, 3);
});

test('mapEngineStatusToPhase and formatReadinessLabelAr cover all EngineStatus states', () => {
  assert.equal(mapEngineStatusToPhase('downloading', false), 'loading');
  assert.equal(formatReadinessLabelAr('loading', 'downloading'), 'جارٍ تنزيل النموذج');
  assert.equal(mapEngineStatusToPhase('warming', false), 'loading');
  assert.equal(mapEngineStatusToPhase('ready', false), 'ready');
  assert.equal(formatReadinessLabelAr('ready', 'ready'), 'جاهز');
  assert.equal(mapEngineStatusToPhase('listening', false), 'listening');
  assert.equal(mapEngineStatusToPhase('ready', true), 'processing');
  assert.equal(mapEngineStatusToPhase('error', false), 'error');
});

test('computeCapsuleTransitionMs tracks actual word span endMs - startMs within smooth bounds', () => {
  assert.equal(computeCapsuleTransitionMs(100, 320), 220);
  assert.equal(computeCapsuleTransitionMs(100, 110), 40);
  assert.equal(computeCapsuleTransitionMs(0, 950), 420);
  assert.equal(computeCapsuleTransitionMs(200, 200), 90);
});

test('formatReciterErrorAr uses official rule metadata and duration status cleanly', () => {
  const formatted = formatReciterErrorAr({
    errorType: 'tajweed',
    durationStatus: 'underheld',
    expectedPh: [34],
    predictedPh: [31],
    expectedRule: { ruleId: 3, nameAr: 'مدّ متصل', nameEn: 'Muttasil Madd', goldenLen: 4 },
  });
  assert.match(formatted.titleAr, /مدّ متصل/);
  assert.match(formatted.detailAr, /أُقصر/);
  assert.equal(formatted.hasRuleCitation, true);
});

test('engine exports official disclaimer and augmentSessionError populates fix', () => {
  assert.ok(TajweedEvaluator.DISCLAIMER_AR.includes('قد يخطئ'));
  assert.equal(WordStatus.Green, 1);
  assert.equal(WordStatus.Yellow, 2);
  assert.equal(WordStatus.Red, 3);
  assert.equal(WordStatus.Neutral, 4);
  const augmented = augmentSessionError({ code: 'microphone_denied', message: 'Denied' });
  assert.equal(augmented.code, 'microphone_denied');
  assert.ok(augmented.fix && augmented.fix.length > 0);
});
