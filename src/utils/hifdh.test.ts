import test from 'node:test';
import assert from 'node:assert/strict';
import { WordStatus } from '../engine';
import {
  buildHifdhSummary,
  findNextHiddenWordKey,
  PAUSE_PROMPT_MS,
  shouldShowPausePrompt,
} from './hifdh';

const SAMPLE_VERSES = [
  { ayah: 1, key: '1:1', text: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ' },
  { ayah: 2, key: '1:2', text: 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَـٰلَمِينَ' },
];

test('shouldShowPausePrompt triggers only after 3.5s silence in active Hifdh listening', () => {
  assert.equal(
    shouldShowPausePrompt({
      hifdhMode: true,
      listening: true,
      lastActivityAtMs: 1000,
      nowMs: 1000 + PAUSE_PROMPT_MS - 100,
    }),
    false,
  );
  assert.equal(
    shouldShowPausePrompt({
      hifdhMode: true,
      listening: true,
      lastActivityAtMs: 1000,
      nowMs: 1000 + PAUSE_PROMPT_MS,
    }),
    true,
  );
  assert.equal(
    shouldShowPausePrompt({
      hifdhMode: false,
      listening: true,
      lastActivityAtMs: 1000,
      nowMs: 10000,
    }),
    false,
  );
});

test('findNextHiddenWordKey skips anchor word unless hidden and skips revealed/hinted words', () => {
  const key1 = findNextHiddenWordKey({
    verses: SAMPLE_VERSES,
    startAyah: 1,
    activeAyah: 1,
    activeWordIndex: 0,
    revealedKeys: new Set(['1:1']),
    hintedKeys: new Set(),
    hiddenAnchorAyahs: new Set(),
  });
  assert.equal(key1, '1:2');

  const key2 = findNextHiddenWordKey({
    verses: SAMPLE_VERSES,
    startAyah: 1,
    activeAyah: 1,
    activeWordIndex: 0,
    revealedKeys: new Set(),
    hintedKeys: new Set(),
    hiddenAnchorAyahs: new Set([1]),
  });
  assert.equal(key2, '1:0');
});

test('buildHifdhSummary calculates accuracy, hints, and WordStatus review items cleanly', () => {
  const summary = buildHifdhSummary({
    verses: SAMPLE_VERSES,
    visitedAyahs: [1],
    revealedKeys: new Set(['1:0', '1:1', '1:3']),
    hintedKeys: new Set(['1:2']),
    evaluationsByKey: {
      '1:0': { surah: 1, ayah: 1, wordIndex: 0, status: WordStatus.Green, errors: [] },
      '1:1': { surah: 1, ayah: 1, wordIndex: 1, status: WordStatus.Neutral, errors: [] },
      '1:2': { surah: 1, ayah: 1, wordIndex: 2, status: WordStatus.Green, errors: [] },
      '1:3': {
        surah: 1,
        ayah: 1,
        wordIndex: 3,
        status: WordStatus.Yellow,
        errors: [
          {
            errorType: 'tajweed',
            durationStatus: 'underheld',
            expectedPh: [34],
            predictedPh: [31],
            expectedRule: { ruleId: 5, nameAr: 'مدّ عارض للسكون', nameEn: 'Aarid', goldenLen: 2 },
          },
        ],
      },
    },
  });

  assert.equal(summary.ayahsRecited, 1);
  assert.equal(summary.totalEvaluatedWords, 4);
  assert.equal(summary.hintsCount, 1);
  assert.equal(summary.recalledWithoutHint, 3);
  assert.equal(summary.accuracyPct, 75);
  assert.equal(summary.reviewItems.length, 2);
  assert.equal(summary.reviewItems[0].reason, 'hint');
  assert.equal(summary.reviewItems[1].reason, 'warning');
  assert.match(summary.reviewItems[1].detailAr ?? '', /مدّ عارض/);
});
