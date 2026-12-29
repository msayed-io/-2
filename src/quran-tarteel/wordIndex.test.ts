import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  APP_TOTAL_WORDS,
  ENGINE_TOTAL_WORDS,
  ENGINE_WORD_MERGE_POINTS,
} from './wordIndexMap';
import {
  appIndexToEngineWord,
  appWordCount,
  appWordKeyOfEngineKey,
  engineWordToAppIndex,
  WORD_INDEX_STATS,
} from './wordIndex';

test('index mapping: totals reconcile (engine words − merged tokens = Mushaf tokens)', () => {
  const merged = Object.keys(ENGINE_WORD_MERGE_POINTS).length;
  assert.equal(ENGINE_TOTAL_WORDS - merged, APP_TOTAL_WORDS);
  assert.equal(WORD_INDEX_STATS.ayahs, 6236);
  assert.deepEqual(WORD_INDEX_STATS.mergedTokenAyahs, ['13:37', '2:181', '37:130', '8:6']);
});

test('index mapping: the four merged ayahs translate both ways', () => {
  // 2:181 — "بَعۡدَ مَا" printed as one token; merge point = engine word 3.
  assert.equal(ENGINE_WORD_MERGE_POINTS['2:181'], 3);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 14].map((w) => engineWordToAppIndex(2, 181, w, 14)),
    [0, 1, 2, 2, 3, 12],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 12].map((i) => appIndexToEngineWord(2, 181, i)),
    [1, 2, 3, 5, 14],
  );
  // 37:130 — "إِلۡ يَاسِينَ": engine 4 words, Mushaf 3 tokens.
  assert.equal(appWordCount(37, 130, 4), 3);
  assert.deepEqual([1, 2, 3, 4].map((w) => engineWordToAppIndex(37, 130, w)), [0, 1, 2, 2]);
  assert.deepEqual([0, 1, 2].map((i) => appIndexToEngineWord(37, 130, i)), [1, 2, 3]);
});

test('index mapping: identical numbering in ordinary ayahs', () => {
  // Al-Fatiha 1:1 has four words on both sides.
  assert.deepEqual([1, 2, 3, 4].map((w) => engineWordToAppIndex(1, 1, w, 4)), [0, 1, 2, 3]);
  assert.deepEqual([0, 1, 2, 3].map((i) => appIndexToEngineWord(1, 1, i)), [1, 2, 3, 4]);
  assert.equal(appWordCount(1, 1, 4), 4);
});

test('index mapping: invalid numbers are rejected', () => {
  assert.equal(engineWordToAppIndex(1, 1, 0, 4), null);
  assert.equal(engineWordToAppIndex(1, 1, 5, 4), null);
  assert.equal(engineWordToAppIndex(1, 1, 1.5), null);
  assert.equal(appWordKeyOfEngineKey(null), null);
  assert.equal(appWordKeyOfEngineKey(undefined), null);
  assert.equal(appWordKeyOfEngineKey({ surah: 2, ayah: 181, word: 4 }), '181:2');
  assert.equal(appWordKeyOfEngineKey({ surah: 1, ayah: 1, word: 1 }), '1:0');
});

test('index mapping: every engine word of every mapped ayah maps to a valid app index', () => {
  for (const [key, merge] of Object.entries(ENGINE_WORD_MERGE_POINTS)) {
    const [surah, ayah] = key.split(':').map(Number);
    const engineCount = { '2:181': 14, '8:6': 12, '13:37': 20, '37:130': 4 }[key];
    assert.ok(engineCount, `unknown ayah ${key}`);
    const appCount = engineCount - 1;
    for (let w = 1; w <= engineCount; w++) {
      const idx = engineWordToAppIndex(surah, ayah, w, engineCount);
      assert.ok(idx !== null && idx >= 0 && idx < appCount, `${key} word ${w}`);
      // The merged pair shares one app index; every other word is one-to-one.
      if (w !== merge && w !== merge + 1) {
        assert.equal(appIndexToEngineWord(surah, ayah, idx), w, `${key} word ${w} round trip`);
      }
    }
  }
});
