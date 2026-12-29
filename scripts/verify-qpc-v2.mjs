#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MUSHAF_DIR = path.join(ROOT, 'public', 'data', 'mushaf');
const FONTS_DIR = path.join(ROOT, 'public', 'fonts', 'qcf');
const CHECKSUMS_PATH = path.join(MUSHAF_DIR, 'checksums.json');
const CHAPTERS_PATH = path.join(ROOT, 'public', 'data', 'chapters.json');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const chapters = JSON.parse(fs.readFileSync(CHAPTERS_PATH, 'utf8'));
assert.equal(chapters.length, 114, 'Must have 114 surahs in chapters.json');

const checksums = JSON.parse(fs.readFileSync(CHECKSUMS_PATH, 'utf8'));
assert.equal(checksums.totalPages, 604);
assert.equal(checksums.totalSurahs, 114);
assert.equal(checksums.totalVerses, 6236);

// 1. Verify page-index.json checksum
const pageIndexBuf = fs.readFileSync(path.join(MUSHAF_DIR, 'page-index.json'));
assert.equal(sha256(pageIndexBuf), checksums.pageIndexSha256, 'page-index.json SHA-256 mismatch');
const pageIndex = JSON.parse(pageIndexBuf.toString('utf8'));
assert.equal(pageIndex.length, 604, 'page-index.json must contain 604 entries');

// 2. Verify all 604 page JSONs + all 604 WOFF2 fonts checksums and structure
const seenWordIds = new Set();
const seenAyahs = new Set();
const ayahOrder = [];
const seenSurahNames = new Set();
const seenBasmallahs = new Set();

const EXPECTED_PAGE_3_LINES = [
  'إِنَّ ٱلَّذِينَ كَفَرُواْ سَوَآءٌ عَلَيۡهِمۡ ءَأَنذَرۡتَهُمۡ أَمۡ لَمۡ تُنذِرۡهُمۡ',
  'لَا يُؤۡمِنُونَ ٦ خَتَمَ ٱللَّهُ عَلَىٰ قُلُوبِهِمۡ وَعَلَىٰ سَمۡعِهِمۡۖ وَعَلَىٰٓ',
  'أَبۡصَٰرِهِمۡ غِشَٰوَةٞۖ وَلَهُمۡ عَذَابٌ عَظِيمٞ ٧ وَمِنَ ٱلنَّاسِ',
  'مَن يَقُولُ ءَامَنَّا بِٱللَّهِ وَبِٱلۡيَوۡمِ ٱلۡأٓخِرِ وَمَا هُم بِمُؤۡمِنِينَ ٨',
  'يُخَٰدِعُونَ ٱللَّهَ وَٱلَّذِينَ ءَامَنُواْ وَمَا يَخۡدَعُونَ إِلَّآ أَنفُسَهُمۡ',
  'وَمَا يَشۡعُرُونَ ٩ فِي قُلُوبِهِم مَّرَضٞ فَزَادَهُمُ ٱللَّهُ مَرَضٗاۖ',
  'وَلَهُمۡ عَذَابٌ أَلِيمُۢ بِمَا كَانُواْ يَكۡذِبُونَ ١٠ وَإِذَا قِيلَ لَهُمۡ',
  'لَا تُفۡسِدُواْ فِي ٱلۡأَرۡضِ قَالُوٓاْ إِنَّمَا نَحۡنُ مُصۡلِحُونَ ١١ أَلَآ إِنَّهُمۡ',
  'هُمُ ٱلۡمُفۡسِدُونَ وَلَٰكِن لَّا يَشۡعُرُونَ ١٢ وَإِذَا قِيلَ لَهُمۡ',
  'ءَامِنُواْ كَمَآ ءَامَنَ ٱلنَّاسُ قَالُوٓاْ أَنُؤۡمِنُ كَمَآ ءَامَنَ ٱلسُّفَهَآءُۗ',
  'أَلَآ إِنَّهُمۡ هُمُ ٱلسُّفَهَآءُ وَلَٰكِن لَّا يَعۡلَمُونَ ١٣ وَإِذَا لَقُواْ',
  'ٱلَّذِينَ ءَامَنُواْ قَالُوٓاْ ءَامَنَّا وَإِذَا خَلَوۡاْ إِلَىٰ شَيَٰطِينِهِمۡ قَالُوٓاْ إِنَّا',
  'مَعَكُمۡ إِنَّمَا نَحۡنُ مُسۡتَهۡزِءُونَ ١٤ ٱللَّهُ يَسۡتَهۡزِئُ بِهِمۡ وَيَمُدُّهُمۡ',
  'فِي طُغۡيَٰنِهِمۡ يَعۡمَهُونَ ١٥ أُوْلَٰٓئِكَ ٱلَّذِينَ ٱشۡتَرَوُاْ ٱلضَّلَٰلَةَ',
  'بِٱلۡهُدَىٰ فَمَا رَبِحَت تِّجَٰرَتُهُمۡ وَمَا كَانُواْ مُهۡتَدِينَ ١٦',
];

let expectedSurah = 1;
let expectedAyah = 1;
let lastAyahKey = null;
let expectedPosition = 1;

for (let p = 1; p <= 604; p++) {
  const padded = String(p).padStart(3, '0');
  const pageFile = `page-${padded}.json`;
  const fontFile = `p${padded}.woff2`;

  const pageBuf = fs.readFileSync(path.join(MUSHAF_DIR, pageFile));
  assert.equal(sha256(pageBuf), checksums.pages[pageFile]?.sha256, `Checksum mismatch: ${pageFile}`);
  assert.equal(pageBuf.length, checksums.pages[pageFile]?.bytes, `Byte size mismatch: ${pageFile}`);

  const fontBuf = fs.readFileSync(path.join(FONTS_DIR, fontFile));
  assert.equal(sha256(fontBuf), checksums.fonts[fontFile]?.sha256, `Checksum mismatch: ${fontFile}`);
  assert.equal(fontBuf.length, checksums.fonts[fontFile]?.bytes, `Byte size mismatch: ${fontFile}`);
  assert.ok(
    fontBuf[0] === 0x77 && fontBuf[1] === 0x4f && fontBuf[2] === 0x46 && fontBuf[3] === 0x32,
    `Invalid wOF2 header: ${fontFile}`,
  );

  const page = JSON.parse(pageBuf.toString('utf8'));
  const expectedLineCount = p <= 2 ? 8 : 15;
  assert.equal(page.page_number, p);
  assert.equal(page.total_lines, expectedLineCount);
  assert.equal(page.lines.length, expectedLineCount, `Page ${p} must have ${expectedLineCount} lines`);

  for (let i = 0; i < page.lines.length; i++) {
    const ln = page.lines[i];
    assert.equal(ln.page_number, p);
    assert.equal(ln.line_number, i + 1, `Page ${p} line index mismatch`);

    if (ln.line_type === 'surah_name') {
      assert.equal(ln.is_centered, true);
      assert.equal(seenSurahNames.has(ln.surah_number), false, `Duplicate surah_name ${ln.surah_number}`);
      seenSurahNames.add(ln.surah_number);
    } else if (ln.line_type === 'basmallah') {
      assert.equal(ln.is_centered, true);
      assert.notEqual(ln.surah_number, 1, 'Surah 1 must not have separate basmallah line');
      assert.notEqual(ln.surah_number, 9, 'Surah 9 must not have basmallah line');
      assert.equal(seenBasmallahs.has(ln.surah_number), false, `Duplicate basmallah ${ln.surah_number}`);
      seenBasmallahs.add(ln.surah_number);
    } else if (ln.line_type === 'ayah') {
      assert.ok(Array.isArray(ln.words) && ln.words.length > 0, `Empty ayah line p${p}:L${ln.line_number}`);
      assert.equal(ln.first_word_id, ln.words[0].id);
      assert.equal(ln.last_word_id, ln.words[ln.words.length - 1].id);
      for (const w of ln.words) {
        assert.equal(seenWordIds.has(w.id), false, `Duplicate word id ${w.id}`);
        seenWordIds.add(w.id);

        assert.ok(typeof w.code_v2 === 'string' && w.code_v2.length > 0, `Missing code_v2 on ${w.location}`);
        assert.ok(typeof w.text_qpc_hafs === 'string' && w.text_qpc_hafs.length > 0, `Missing text_qpc_hafs on ${w.location}`);

        const aKey = `${w.surah}:${w.ayah}`;
        if (aKey !== lastAyahKey) {
          assert.equal(seenAyahs.has(aKey), false, `Ayah split non-contiguously: ${aKey}`);
          seenAyahs.add(aKey);
          ayahOrder.push(aKey);
          assert.equal(w.surah, expectedSurah, `Out-of-order surah at ${aKey}, expected ${expectedSurah}:${expectedAyah}`);
          assert.equal(w.ayah, expectedAyah, `Out-of-order ayah at ${aKey}, expected ${expectedSurah}:${expectedAyah}`);
          lastAyahKey = aKey;
          expectedPosition = 1;
          const ch = chapters[expectedSurah - 1];
          if (expectedAyah < ch.versesCount) {
            expectedAyah += 1;
          } else {
            expectedSurah += 1;
            expectedAyah = 1;
          }
        }
        assert.equal(w.position, expectedPosition, `Gap or reorder in word position at ${w.location}: expected ${expectedPosition}, got ${w.position}`);
        expectedPosition += 1;
      }
    } else {
      assert.fail(`Unknown line_type ${ln.line_type} on p${p}:L${ln.line_number}`);
    }
  }

  // Exact line-by-line check on Page 3 against user's reference screenshot
  if (p === 3) {
    for (let i = 0; i < 15; i++) {
      const actual = page.lines[i].words.map((w) => w.text_qpc_hafs).join(' ');
      assert.equal(actual, EXPECTED_PAGE_3_LINES[i], `Page 3 line ${i + 1} mismatch`);
    }
  }
}

assert.equal(seenSurahNames.size, 114, 'All 114 surah_name lines must exist');
assert.equal(seenBasmallahs.size, 112, 'Exactly 112 basmallah lines must exist (excluding 1 & 9)');
assert.equal(seenAyahs.size, 6236, 'Must have exactly 6,236 unique ayahs');
assert.equal(expectedSurah, 115, 'Must end cleanly after Surah 114');

console.log('VERIFIED OK:');
console.log(`  - Pages: 604/604 (p1-2: 8 lines, p3-604: 15 lines each)`);
console.log(`  - Surahs: 114/114 headers, 112/112 basmallahs`);
console.log(`  - Ayahs: ${seenAyahs.size}/6236 (strict sequential order, zero gaps)`);
console.log(`  - Word/end tokens: ${seenWordIds.size} (unique IDs, strict sequential (surah, ayah, position))`);
console.log(`  - SHA-256 checksums: 604/604 page JSONs + 604/604 WOFF2 fonts + page-index.json PASSED`);
console.log(`  - Page 3: 15/15 lines EXACT MATCH with reference image`);
