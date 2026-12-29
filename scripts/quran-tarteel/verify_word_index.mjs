#!/usr/bin/env node
// Verifies that the application's Mushaf text has exactly the same number of
// words as the quran_tarteel engine for every one of the 6,236 ayahs.
//
//   node verify_word_index.mjs --app <ayah-words.json> [--engine word_counts.json] [--out mismatches.json]
//
// The engine has sounds, not text: for ayah (s, a) it counts
// `repository.getVerse(s, a).wordCount` words (the k-th word of the engine is
// the k-th word of the application's text). `word_counts.json` is that table,
// exported from the engine (see WORD_INDEX_VERIFICATION.md).
//
// Accepted shapes for <ayah-words.json>:
//   [{"surah":1,"ayah":1,"words":["بِسْمِ","اللَّهِ",...]}, ...]
//   [{"surah":1,"ayah":1,"text":"بِسْمِ اللَّهِ ..."}, ...]      (split on whitespace)
//   {"1:1":["بِسْمِ","اللَّهِ",...], "2:255":[...], ...}
//   {"1:1":"بِسْمِ اللَّهِ ...", ...}
//
// Diacritics (tashkeel) and the Quranic annotation signs (stop marks, sajda,
// ornaments) are ignored: they never form a word of their own.

import { readFileSync, writeFileSync } from 'node:fs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) ? process.argv[++i] : true;
}

// U+0610–U+061A, U+064B–U+065F, U+0670, U+06D6–U+06DC, U+06DF–U+06E8, U+06EA–U+06ED
const STRIP = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\uFD3E\uFD3F\u08F0-\u08F3]/g;

function wordsOfText(text) {
  return text.replace(STRIP, '').split(/\s+/).filter((w) => w.length > 0);
}

function appWords(json) {
  const out = new Map(); // "s:a" -> words[]
  const put = (s, a, words) => {
    const key = `${Number(s)}:${Number(a)}`;
    if (out.has(key)) throw new Error(`duplicate ayah ${key}`);
    out.set(key, words);
  };
  const list = Array.isArray(json) ? json : Array.isArray(json?.ayahs) ? json.ayahs : null;
  if (list) {
    for (const e of list) {
      if (!e || e.surah == null || e.ayah == null) throw new Error('array entries need "surah" and "ayah"');
      const words = Array.isArray(e.words) ? e.words.map((w) => String(w)) : wordsOfText(String(e.text ?? ''));
      put(e.surah, e.ayah, words);
    }
  } else if (json && typeof json === 'object') {
    for (const [key, value] of Object.entries(json)) {
      const [s, a] = key.split(':').map(Number);
      if (!s || !a) throw new Error(`key "${key}" is not "surah:ayah"`);
      const words = Array.isArray(value) ? value.map((w) => String(w)) : wordsOfText(String(value));
      put(s, a, words);
    }
  } else {
    throw new Error('unsupported JSON shape');
  }
  return out;
}

function engineCounts(json) {
  const list = Array.isArray(json) ? json : json.ayahs;
  const out = new Map();
  for (const e of list) out.set(`${Number(e.surah)}:${Number(e.ayah)}`, Number(e.wordCount));
  return out;
}

if (!args.app) {
  console.error('usage: node verify_word_index.mjs --app <ayah-words.json> [--engine word_counts.json] [--out mismatches.json]');
  process.exit(2);
}
const enginePath = args.engine ?? new URL('./word_counts.json', import.meta.url).pathname;
const engine = engineCounts(JSON.parse(readFileSync(enginePath, 'utf8')));
const app = appWords(JSON.parse(readFileSync(args.app, 'utf8')));

const missing = [];
const mismatches = [];
let checked = 0;
let appTotal = 0;
let engineTotal = 0;
for (const [key, count] of engine) {
  engineTotal += count;
  const words = app.get(key);
  if (!words) { missing.push(key); continue; }
  appTotal += words.length;
  checked++;
  if (words.length !== count) mismatches.push({ ayah: key, appWords: words.length, engineWords: count, appText: words.join(' ') });
}
const extra = [...app.keys()].filter((k) => !engine.has(k));

const ok = missing.length === 0 && mismatches.length === 0;
console.log(JSON.stringify({
  engineAyahs: engine.size,
  appAyahs: app.size,
  checked,
  missingInApp: missing.length,
  extraInApp: extra.length,
  mismatchedAyahs: mismatches.length,
  engineTotalWords: engineTotal,
  appTotalWordsChecked: appTotal,
  result: ok ? 'MATCH: every ayah has the same word count' : 'MISMATCH',
}, null, 2));
if (mismatches.length) {
  console.log('\nFirst mismatches:');
  for (const m of mismatches.slice(0, 25)) console.log(`  ${m.ayah}: app=${m.appWords} engine=${m.engineWords}  | ${m.appText.slice(0, 80)}`);
  if (mismatches.length > 25) console.log(`  ... ${mismatches.length - 25} more`);
}
if (missing.length) console.log(`\nAyahs the application does not provide: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ' ...' : ''}`);
if (extra.length) console.log(`\nKeys in the application that are not ayahs of the engine: ${extra.slice(0, 20).join(', ')}${extra.length > 20 ? ' ...' : ''}`);
if (args.out) writeFileSync(args.out, JSON.stringify({ ok, missing, extra, mismatches }, null, 2));
process.exit(ok ? 0 : 1);
