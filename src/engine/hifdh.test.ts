import test from 'node:test';
import assert from 'node:assert/strict';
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

test('buildHifdhSummary calculates accuracy, hints, and review items cleanly', () => {
  const summary = buildHifdhSummary({
    verses: SAMPLE_VERSES,
    visitedAyahs: [1],
    revealedKeys: new Set(['1:0', '1:1', '1:3']),
    hintedKeys: new Set(['1:2']),
    wordFeedbackByKey: {
      '1:0': { wordKey: '1:0', ayah: 1, displayWordIndex: 0, status: 'matched', notes: [] },
      '1:1': { wordKey: '1:1', ayah: 1, displayWordIndex: 1, status: 'matched', notes: [] },
      '1:2': { wordKey: '1:2', ayah: 1, displayWordIndex: 2, status: 'matched', notes: [] },
      '1:3': {
        wordKey: '1:3',
        ayah: 1,
        displayWordIndex: 3,
        status: 'warning',
        notes: [{ kind: 'tajweed', titleAr: 'مقدار المد', detailAr: '...', unverified: false }],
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
});
