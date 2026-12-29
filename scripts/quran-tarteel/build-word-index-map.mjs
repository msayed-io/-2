#!/usr/bin/env node
// Derives the Index Mapping between the quran_tarteel engine word numbers and the
// application's QPC V2 Mushaf word tokens for the ayahs where the two counts differ.
//
// The engine (and its data) are never modified: for an ayah where the Mushaf prints two
// engine words as one token (e.g. "بَعۡدَ مَا" or "إِلۡ يَاسِينَ"), the mapping records the
// 1-based engine word number at which the merge happens, so that
//   engine words  k, k+1        -> app token k-1 (0-based)
//   engine word   w < k         -> app token w-1
//   engine word   w > k+1       -> app token w-2
//
//   node scripts/quran-tarteel/build-word-index-map.mjs \
//        --app public/data/quran-tarteel/ayah-words.json --engine scripts/quran-tarteel/word_counts.json \
//        --out src/quran-tarteel/wordIndexMap.ts
import fs from 'node:fs';
import path from 'node:path';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
}
const ROOT = process.cwd();
const appPath = args.app ?? path.join(ROOT, 'public', 'data', 'quran-tarteel', 'ayah-words.json');
const enginePath = args.engine ?? path.join(ROOT, 'scripts', 'quran-tarteel', 'word_counts.json');
const outPath = args.out ?? path.join(ROOT, 'src', 'quran-tarteel', 'wordIndexMap.ts');

// Same mark set as verify_word_index.mjs: tashkeel and Quranic annotation signs never form a word.
const STRIP = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\uFD3E\uFD3F\u08F0-\u08F3]/g;

/**
 * Consonant skeleton of an application word. The engine writes every vowel — long ones
 * included ("aa" for alef, "ii" for ya, "uu" for waw) — in Latin letters, so the Arabic
 * letters that carry long vowels (alef and its hamza/maqsura variants, ya, waw) are dropped
 * on both sides; only true consonants remain.
 */
function skeletonOfAppWord(word) {
  return word
    .replace(STRIP, '')
    .replace(/[أإآٱءاىيوؤئ]/g, '')
    .replace(/[^ء-ي]/g, '');
}

/** Consonant skeleton of an engine phoneme word (vowels are Latin letters and are dropped). */
function skeletonOfEngineWord(phonemes) {
  return phonemes
    .replace(/[أإآٱءاىيو]/g, '')
    .replace(/[^ء-ي]/g, '');
}

const engineList = JSON.parse(fs.readFileSync(enginePath, 'utf8'));
const engineCounts = Array.isArray(engineList) ? engineList : engineList.ayahs;
const engine = new Map(engineCounts.map((e) => [`${e.surah}:${e.ayah}`, e]));
const appList = JSON.parse(fs.readFileSync(appPath, 'utf8'));
const app = new Map(appList.map((e) => [`${e.surah}:${e.ayah}`, e.words]));

if (engine.size !== 6236 || app.size !== 6236) {
  console.error(`expected 6,236 ayahs on both sides, got engine=${engine.size} app=${app.size}`);
  process.exit(1);
}

const mergePoints = {};
const unresolved = [];
let identical = 0;

for (const [key, e] of engine) {
  const appWords = app.get(key);
  const engWords = e.phonemeWords;
  if (!appWords) { unresolved.push({ ayah: key, reason: 'missing in app' }); continue; }
  if (appWords.length === engWords.length) { identical++; continue; }
  if (appWords.length !== engWords.length - 1) {
    unresolved.push({ ayah: key, reason: `app=${appWords.length} engine=${engWords.length} (not a single merge)` });
    continue;
  }
  // Try every merge position: the merged app token must have the consonant skeleton of the
  // two engine words joined. (Other words are compared one-to-one by position only — their
  // skeletons are written differently by the engine, e.g. "ٱللَّهِ" -> "لaaهi".)
  const candidates = [];
  for (let k = 1; k <= engWords.length - 1; k++) {
    const joined = skeletonOfEngineWord(engWords[k - 1]) + skeletonOfEngineWord(engWords[k]);
    if (skeletonOfAppWord(appWords[k - 1]) === joined) candidates.push(k);
  }
  if (candidates.length === 1) {
    mergePoints[key] = candidates[0];
  } else {
    unresolved.push({ ayah: key, reason: `merge candidates=${JSON.stringify(candidates)}` });
  }
}

if (unresolved.length) {
  console.error('Unresolved ayahs (no single-merge alignment):');
  for (const u of unresolved) console.error(`  ${u.ayah}: ${u.reason}`);
  process.exit(1);
}

const totalAppWords = [...app.values()].reduce((n, w) => n + w.length, 0);
const totalEngineWords = [...engine.values()].reduce((n, e) => n + e.wordCount, 0);
const accounted = totalEngineWords - Object.keys(mergePoints).length;
if (accounted !== totalAppWords) {
  console.error(`word totals do not reconcile: engine ${totalEngineWords} - merges ${Object.keys(mergePoints).length} != app ${totalAppWords}`);
  process.exit(1);
}

const sortedKeys = Object.keys(mergePoints).sort((a, b) => {
  const [s1, a1] = a.split(':').map(Number);
  const [s2, a2] = b.split(':').map(Number);
  return s1 - s2 || a1 - a2;
});

const source = `// GENERATED FILE — do not edit by hand.
// Source: scripts/quran-tarteel/build-word-index-map.mjs
//   node scripts/quran-tarteel/export-ayah-words.mjs --out public/data/quran-tarteel/ayah-words.json
//   node scripts/quran-tarteel/build-word-index-map.mjs
//
// Index Mapping between the quran_tarteel engine word numbers (1-based, as delivered in
// every word event's \`key.word\`) and the application's QPC V2 Mushaf word tokens (0-based).
// Of the 6,236 ayahs, ${identical} have identical word counts; in the ${sortedKeys.length} ayahs below the
// Mushaf prints two engine words as one token (e.g. "بَعۡدَ مَا", "إِلۡ يَاسِينَ"), so the engine counts
// one word more. Neither the engine nor the Mushaf page data is modified: only this lookup is applied.
//
// Value = the 1-based engine word number at which the merge happens.

export const ENGINE_WORD_MERGE_POINTS: Readonly<Record<string, number>> = ${JSON.stringify(
  Object.fromEntries(sortedKeys.map((k) => [k, mergePoints[k]])),
  null,
  2,
)};

/** Total words counted by the engine across the 6,236 ayahs. */
export const ENGINE_TOTAL_WORDS = ${totalEngineWords};
/** Total word tokens in the application's Mushaf layout (ayah-end medallions excluded). */
export const APP_TOTAL_WORDS = ${totalAppWords};
`;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, source);
console.log(
  `index mapping written to ${path.relative(ROOT, outPath)}: ${identical} ayahs identical, ${sortedKeys.length} with one merged token (` +
    `${sortedKeys.map((k) => `${k}@${mergePoints[k]}`).join(', ')}); words engine=${totalEngineWords} app=${totalAppWords}`,
);
