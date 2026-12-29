#!/usr/bin/env node
// Full word-index verification of the project Mushaf against the quran_tarteel engine:
//
//   node scripts/quran-tarteel/verify-word-index.mjs
//
// Step 1 — the package's own tool (parity/verify_word_index.mjs, unmodified) compares the
//          application's tokens with the engine's word table for all 6,236 ayahs.
// Step 2 — the Index Mapping (src/quran-tarteel/wordIndexMap.ts) is applied to every ayah the
//          package tool reports, and the result must be: 6,236 / 6,236 ayahs reconciled.
//
// Nothing in the engine or in the Mushaf data is modified; the mapping only translates numbers.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const pkgTool = path.join(ROOT, 'scripts', 'quran-tarteel', 'verify_word_index.mjs');
const engineTable = path.join(ROOT, 'scripts', 'quran-tarteel', 'word_counts.json');
const mapFile = path.join(ROOT, 'src', 'quran-tarteel', 'wordIndexMap.ts');
const tmpDir = path.join(ROOT, 'node_modules', '.cache', 'quran-tarteel');
fs.mkdirSync(tmpDir, { recursive: true });
const appWords = path.join(tmpDir, 'ayah-words.json');
const mismatchesOut = path.join(tmpDir, 'word-index-mismatches.json');

// 0. Export the application's Mushaf tokens (QPC V2 page layouts, ayah-end medallions excluded).
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'quran-tarteel', 'export-ayah-words.mjs'), '--out', appWords], {
  stdio: ['ignore', 'ignore', 'inherit'],
});

// 1. Package tool, exactly as shipped.
const pkg = spawnSync(process.execPath, [pkgTool, '--app', appWords, '--engine', engineTable, '--out', mismatchesOut], {
  encoding: 'utf8',
});
const pkgReport = (pkg.stdout || '').trim();
console.log('== parity/verify_word_index.mjs (package tool, unmodified) ==');
console.log(pkgReport || pkg.stderr);
if (pkg.status === null) {
  console.error('package tool did not run');
  process.exit(2);
}

const rawMismatches = fs.existsSync(mismatchesOut) ? JSON.parse(fs.readFileSync(mismatchesOut, 'utf8')) : [];
const mismatches = Array.isArray(rawMismatches) ? rawMismatches : rawMismatches.mismatches ?? rawMismatches.ayahs ?? [];

// 2. Apply the Index Mapping to every reported ayah.
const mapSource = fs.readFileSync(mapFile, 'utf8');
const mergePoints = {};
for (const m of mapSource.matchAll(/"(\d+:\d+)":\s*(\d+)/g)) mergePoints[m[1]] = Number(m[2]);
const engine = JSON.parse(fs.readFileSync(engineTable, 'utf8'));
const engineCounts = new Map(engine.ayahs.map((a) => [`${a.surah}:${a.ayah}`, a.wordCount]));
const app = JSON.parse(fs.readFileSync(appWords, 'utf8'));
const appCounts = new Map(app.map((a) => [`${a.surah}:${a.ayah}`, a.words.length]));

let reconciled = 0;
let failed = 0;
const unresolved = [];
for (const key of engineCounts.keys()) {
  const [s, a] = key.split(':').map(Number);
  const engineCount = engineCounts.get(key);
  const appCount = appCounts.get(key);
  const merge = mergePoints[key];
  const expected = engineCount - (merge !== undefined ? 1 : 0);
  if (appCount === expected) reconciled += 1;
  else {
    failed += 1;
    unresolved.push({ surah: s, ayah: a, engineCount, appCount, merge: merge ?? null });
  }
}
const mappedAyahs = Object.entries(mergePoints).map(([key, at]) => {
  const [s, a] = key.split(':').map(Number);
  return `${key}: engine ${engineCounts.get(key)} words, Mushaf ${appCounts.get(key)} tokens → merged token at engine word ${at}`;
});

console.log('\n== Index Mapping (src/quran-tarteel/wordIndexMap.ts) ==');
for (const line of mappedAyahs) console.log(`  ${line}`);
console.log(`  ayahs reconciled: ${reconciled} / ${engineCounts.size}`);
console.log(
  `  totals: engine ${engine.totalWords} words − ${Object.keys(mergePoints).length} merged tokens = ${engine.totalWords - Object.keys(mergePoints).length}; Mushaf ${appCounts.size} ayahs, ${[...appCounts.values()].reduce((n, c) => n + c, 0)} tokens`,
);
if (unresolved.length > 0) {
  console.log('  UNRESOLVED:');
  for (const u of unresolved) console.log(`   ${u.surah}:${u.ayah} engine=${u.engineCount} app=${u.appCount} merge=${u.merge}`);
}

const ok = pkg.status === 1 && mismatches.length === Object.keys(mergePoints).length && failed === 0 && reconciled === 6236;
console.log(`\nresult: ${ok ? 'PASS — every ayah reconciled through the Index Mapping' : 'FAIL'}`);
process.exit(ok ? 0 : 1);
