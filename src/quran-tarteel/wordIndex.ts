/**
 * Word-number translation between the quran_tarteel engine and this application's Mushaf.
 *
 * - The engine addresses a word as `key: {surah, ayah, word}` with `word` starting at 1 and
 *   counting the words of its own `words_phonemes.json` (77,433 words).
 * - The application addresses a word as `${ayah}:${wordIndex}` with `wordIndex` starting at 0
 *   and following the QPC V2 page layout tokens (77,429 tokens; ayah-end medallions excluded).
 *
 * For 6,232 of the 6,236 ayahs the two counts are identical. In the four ayahs listed in
 * `ENGINE_WORD_MERGE_POINTS` the Mushaf prints two engine words as a single token
 * ("بَعۡدَ مَا" in 2:181, 8:6, 13:37 and "إِلۡ يَاسِينَ" in 37:130), so the engine counts one word
 * more there. The mapping below resolves that difference without touching the engine or the
 * Mushaf data (see scripts/quran-tarteel/build-word-index-map.mjs).
 */
import { APP_TOTAL_WORDS, ENGINE_TOTAL_WORDS, ENGINE_WORD_MERGE_POINTS } from './wordIndexMap';

export type { QuranWordKey } from './quranTarteelBridge';

function mergePointOf(surah: number, ayah: number): number | null {
  const point = ENGINE_WORD_MERGE_POINTS[`${surah}:${ayah}`];
  return typeof point === 'number' ? point : null;
}

/** Number of words the application's Mushaf layout has in an ayah, given the engine's count. */
export function appWordCount(surah: number, ayah: number, engineWordCount: number): number {
  return engineWordCount - (mergePointOf(surah, ayah) !== null ? 1 : 0);
}

/**
 * Converts an engine word number (1-based, `key.word`) into the application's 0-based word
 * index inside the ayah. Both words of a merged token map to the same application index.
 * Returns `null` for numbers outside the ayah.
 */
export function engineWordToAppIndex(surah: number, ayah: number, engineWord: number, engineWordCount?: number): number | null {
  if (!Number.isInteger(engineWord) || engineWord < 1) return null;
  if (engineWordCount !== undefined && engineWord > engineWordCount) return null;
  const merge = mergePointOf(surah, ayah);
  if (merge === null) return engineWord - 1;
  if (engineWord < merge) return engineWord - 1;
  if (engineWord === merge || engineWord === merge + 1) return merge - 1;
  return engineWord - 2;
}

/**
 * Converts the application's 0-based word index into the engine's 1-based word number.
 * For a merged token the number of the first engine word is returned.
 */
export function appIndexToEngineWord(surah: number, ayah: number, appIndex: number): number {
  const merge = mergePointOf(surah, ayah);
  if (merge === null) return appIndex + 1;
  if (appIndex < merge - 1) return appIndex + 1;
  if (appIndex === merge - 1) return merge;
  return appIndex + 2;
}

/** The application word key (`${ayah}:${wordIndex}`) for an engine key, or `null`. */
export function appWordKeyOfEngineKey(key: { surah: number; ayah: number; word: number } | null | undefined, engineWordCount?: number): string | null {
  if (!key) return null;
  const index = engineWordToAppIndex(key.surah, key.ayah, key.word, engineWordCount);
  return index === null ? null : `${key.ayah}:${index}`;
}

export const WORD_INDEX_STATS = {
  ayahs: 6236,
  engineWords: ENGINE_TOTAL_WORDS,
  appWords: APP_TOTAL_WORDS,
  mergedTokenAyahs: Object.keys(ENGINE_WORD_MERGE_POINTS).sort(),
} as const;
