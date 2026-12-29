// GENERATED FILE — do not edit by hand.
// Source: scripts/quran-tarteel/build-word-index-map.mjs
//   node scripts/quran-tarteel/export-ayah-words.mjs --out public/data/quran-tarteel/ayah-words.json
//   node scripts/quran-tarteel/build-word-index-map.mjs
//
// Index Mapping between the quran_tarteel engine word numbers (1-based, as delivered in
// every word event's `key.word`) and the application's QPC V2 Mushaf word tokens (0-based).
// Of the 6,236 ayahs, 6232 have identical word counts; in the 4 ayahs below the
// Mushaf prints two engine words as one token (e.g. "بَعۡدَ مَا", "إِلۡ يَاسِينَ"), so the engine counts
// one word more. Neither the engine nor the Mushaf page data is modified: only this lookup is applied.
//
// Value = the 1-based engine word number at which the merge happens.

export const ENGINE_WORD_MERGE_POINTS: Readonly<Record<string, number>> = {
  "2:181": 3,
  "8:6": 4,
  "13:37": 8,
  "37:130": 3
};

/** Total words counted by the engine across the 6,236 ayahs. */
export const ENGINE_TOTAL_WORDS = 77433;
/** Total word tokens in the application's Mushaf layout (ayah-end medallions excluded). */
export const APP_TOTAL_WORDS = 77429;
