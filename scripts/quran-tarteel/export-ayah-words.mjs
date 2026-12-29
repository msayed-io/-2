#!/usr/bin/env node
// Exports every ayah of the project Mushaf (public/data/mushaf/page-XXX.json, QPC V2 layout)
// as {surah, ayah, words[]} — the "shape A" JSON that verify_word_index.mjs accepts.
// Ayah-end medallions (char_type_name === "end") are not words and are skipped.
//
//   node scripts/quran-tarteel/export-ayah-words.mjs [--out public/data/quran-tarteel/ayah-words.json]
import fs from 'node:fs';
import path from 'node:path';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
}

const ROOT = process.cwd();
const MUSHAF_DIR = path.join(ROOT, 'public', 'data', 'mushaf');
const outPath = args.out ?? path.join(ROOT, 'public', 'data', 'quran-tarteel', 'ayah-words.json');

const ayahs = new Map(); // "s:a" -> {surah, ayah, words[]}
for (let p = 1; p <= 604; p++) {
  const page = JSON.parse(fs.readFileSync(path.join(MUSHAF_DIR, `page-${String(p).padStart(3, '0')}.json`), 'utf8'));
  for (const line of page.lines) {
    if (line.line_type !== 'ayah' || !Array.isArray(line.words)) continue;
    for (const w of line.words) {
      if (w.char_type_name === 'end') continue;
      const key = `${w.surah}:${w.ayah}`;
      let entry = ayahs.get(key);
      if (!entry) {
        entry = { surah: w.surah, ayah: w.ayah, words: [] };
        ayahs.set(key, entry);
      }
      entry.words.push(w.text_qpc_hafs);
    }
  }
}

const list = [...ayahs.values()].sort((a, b) => a.surah - b.surah || a.ayah - b.ayah);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(list));
console.log(`exported ${list.length} ayahs, ${list.reduce((n, a) => n + a.words.length, 0)} words -> ${path.relative(ROOT, outPath)}`);
