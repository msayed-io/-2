import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Unzip, UnzipInflate, UnzipPassThrough, zipSync } from 'fflate';
import {
  buildRangedProxyUrl,
  extractQcfPageNumber,
  fontFileName,
  fontId,
  hasWoff2MagicHeader,
  hasZipMagicHeader,
  isPackMetadataCompatible,
  parseContentRangeHeader,
  QCF_ARCHITECTURE,
  QCF_EXPECTED_PACK_BYTES,
  QCF_FONT_PACK_TAG,
  QCF_FONT_PACK_URL,
  QCF_FONT_PACK_VERSION,
  QCF_RANGE_CHUNK_BYTES,
  QCF_TOTAL_PAGES,
  validatePageNumber,
  verifyExtractedFontMap,
  type QcfFontPackMetadata,
} from './qcfPackConfig';
import {
  isValidMushafPageLayout,
  normalizeQuranComPage,
  parseWordLocation,
  splitQcfWordGlyphs,
  stripArabicTrailingAyahNumber,
} from './MushafLayoutService';

function makeFakeWoff2(size: number): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0x77; // w
  buf[1] = 0x4f; // O
  buf[2] = 0x46; // F
  buf[3] = 0x32; // 2
  return buf;
}

test('official QCF pack constants and manifest match msayed-io/sakina v1.0.0-mushaf-fonts', () => {
  assert.equal(
    QCF_FONT_PACK_URL,
    'https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip',
  );
  assert.equal(QCF_FONT_PACK_VERSION, 'v2_qcf_v1_remote');
  assert.equal(QCF_FONT_PACK_TAG, 'v1.0.0-mushaf-fonts');
  assert.equal(QCF_ARCHITECTURE, 'remote-first');
  assert.equal(QCF_TOTAL_PAGES, 604);
  assert.equal(QCF_EXPECTED_PACK_BYTES, 97_806_642);

  const manifestPath = path.resolve(process.cwd(), 'public/fonts/qcf-fonts-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  assert.equal(manifest.version, 'v2_qcf_v1_remote');
  assert.equal(manifest.totalFonts, 604);
  assert.equal(manifest.architecture, 'remote-first');
  assert.equal(manifest.cdnUrl, QCF_FONT_PACK_URL);
  assert.deepEqual(manifest.sampleFonts, ['p001.woff2', 'p002.woff2']);
});

test('development sample folder keeps only p001.woff2 and p002.woff2 with valid WOFF2 headers', () => {
  const qcfDir = path.resolve(process.cwd(), 'public/fonts/qcf');
  const files = fs.readdirSync(qcfDir).sort();
  assert.deepEqual(files, ['p001.woff2', 'p002.woff2']);

  for (const name of files) {
    const data = fs.readFileSync(path.join(qcfDir, name));
    assert.ok(data.byteLength > 30_000, `${name} should exceed 30KB`);
    assert.equal(hasWoff2MagicHeader(new Uint8Array(data)), true, `${name} must have wOF2 magic`);
  }
});

test('validatePageNumber, fontFileName, and fontId enforce 1..604 and QCF_PXXX format', () => {
  assert.equal(validatePageNumber(1), 1);
  assert.equal(validatePageNumber(91), 91);
  assert.equal(validatePageNumber(300), 300);
  assert.equal(validatePageNumber(604), 604);

  assert.equal(fontFileName(1), 'p001.woff2');
  assert.equal(fontFileName(91), 'p091.woff2');
  assert.equal(fontFileName(300), 'p300.woff2');
  assert.equal(fontFileName(604), 'p604.woff2');

  assert.equal(fontId(1), 'QCF_P001');
  assert.equal(fontId(91), 'QCF_P091');
  assert.equal(fontId(300), 'QCF_P300');
  assert.equal(fontId(604), 'QCF_P604');

  for (const invalid of [0, -1, 605, 1.5, Number.NaN]) {
    assert.throws(() => validatePageNumber(invalid));
  }
});

test('extractQcfPageNumber accepts nested p001..p604.woff2 and rejects non-font / executable entries', () => {
  assert.equal(extractQcfPageNumber('p001.woff2'), 1);
  assert.equal(extractQcfPageNumber('qcf-fonts/nested/p091.woff2'), 91);
  assert.equal(extractQcfPageNumber('fonts\\p300.woff2'), 300);
  assert.equal(extractQcfPageNumber('p604.woff2'), 604);

  // Security & integrity rejections
  assert.equal(extractQcfPageNumber('p000.woff2'), null);
  assert.equal(extractQcfPageNumber('p605.woff2'), null);
  assert.equal(extractQcfPageNumber('evil.js'), null);
  assert.equal(extractQcfPageNumber('index.html'), null);
  assert.equal(extractQcfPageNumber('script.sh'), null);
  assert.equal(extractQcfPageNumber('../p001.woff2'), null);
  assert.equal(extractQcfPageNumber('/p001.woff2'), null);
  assert.equal(extractQcfPageNumber('qcf-fonts/'), null);
});

test('hasZipMagicHeader accepts PK\\x03\\x04 and rejects HTML or JSON error responses', () => {
  assert.equal(hasZipMagicHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
  assert.equal(hasZipMagicHeader(new TextEncoder().encode('<!DOCTYPE html><html>')), false);
  assert.equal(hasZipMagicHeader(new TextEncoder().encode('{"error":"not found"}')), false);
  assert.equal(hasZipMagicHeader(new TextEncoder().encode('[1,2,3]')), false);
  assert.equal(hasZipMagicHeader(new Uint8Array([0x50, 0x4b])), false);
});

test('verifyExtractedFontMap enforces 604 unique valid WOFF2 files and >30KB samples for p001, p300, p604', () => {
  const validMap = new Map<number, Uint8Array>();
  for (let p = 1; p <= 604; p++) {
    const size = p === 1 || p === 300 || p === 604 ? 35_000 : 8_000;
    validMap.set(p, makeFakeWoff2(size));
  }
  assert.doesNotThrow(() => verifyExtractedFontMap(validMap));

  // Missing page 91 -> rejected
  const missingMap = new Map(validMap);
  missingMap.delete(91);
  assert.throws(() => verifyExtractedFontMap(missingMap));

  // Small sample page 300 -> rejected
  const smallSampleMap = new Map(validMap);
  smallSampleMap.set(300, makeFakeWoff2(12_000));
  assert.throws(() => verifyExtractedFontMap(smallSampleMap));

  // Corrupt WOFF2 header -> rejected
  const badMagicMap = new Map(validMap);
  const badBuf = makeFakeWoff2(10_000);
  badBuf[0] = 0x00;
  badMagicMap.set(91, badBuf);
  assert.throws(() => verifyExtractedFontMap(badMagicMap));
});

test('isPackMetadataCompatible rejects stale versions and incomplete extractions', () => {
  const validMeta: QcfFontPackMetadata = {
    fontPackVersion: QCF_FONT_PACK_VERSION,
    fontPackTag: QCF_FONT_PACK_TAG,
    fontPackUrl: QCF_FONT_PACK_URL,
    extractedFontCount: 604,
    downloadedAt: '2026-12-24T00:00:00.000Z',
    status: 'ready',
  };
  assert.equal(isPackMetadataCompatible(validMeta), true);
  assert.equal(isPackMetadataCompatible(null), false);
  assert.equal(
    isPackMetadataCompatible({ ...validMeta, fontPackVersion: 'v1_old_mushaf' }),
    false,
  );
  assert.equal(
    isPackMetadataCompatible({ ...validMeta, extractedFontCount: 603 }),
    false,
  );
  assert.equal(
    isPackMetadataCompatible({
      ...validMeta,
      fontPackUrl: 'https://github.com/mo01115285816-cyber/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip',
    }),
    false,
  );
  assert.equal(isPackMetadataCompatible({ ...validMeta, status: 'failed' }), false);
});

test('streaming fflate.Unzip extracts all 604 WOFF2 fonts across chunk boundaries and ignores non-font files', () => {
  const zipInput: Record<string, Uint8Array> = {};
  for (let p = 1; p <= 604; p++) {
    const size = p === 1 || p === 300 || p === 604 ? 32_000 : 5_000;
    const prefix = p % 2 === 0 ? 'nested/' : '';
    zipInput[`${prefix}${fontFileName(p)}`] = makeFakeWoff2(size);
  }
  zipInput['ignored.html'] = new TextEncoder().encode('<html>bad</html>');
  zipInput['ignored.js'] = new TextEncoder().encode('alert(1)');

  const zipped = zipSync(zipInput, { level: 0 });
  assert.equal(hasZipMagicHeader(zipped), true);

  const extracted = new Map<number, Uint8Array>();
  const unzipper = new Unzip((file) => {
    const page = extractQcfPageNumber(file.name);
    if (page === null) return;
    const chunks: Uint8Array[] = [];
    file.ondata = (err, data, final) => {
      if (err) throw err;
      if (data?.length) chunks.push(data);
      if (final) {
        const total = chunks.reduce((s, c) => s + c.length, 0);
        const merged = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) {
          merged.set(c, off);
          off += c.length;
        }
        extracted.set(page, merged);
      }
    };
    file.start();
  });
  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  const step = 65_536;
  for (let i = 0; i < zipped.length; i += step) {
    unzipper.push(zipped.subarray(i, Math.min(i + step, zipped.length)), i + step >= zipped.length);
  }

  assert.equal(extracted.size, 604);
  verifyExtractedFontMap(extracted);
});

test('chapters.json page ranges cover Mushaf pages 1..604 including 1, 91, 300, 604', () => {
  const chaptersPath = path.resolve(process.cwd(), 'public/data/chapters.json');
  const chapters = JSON.parse(fs.readFileSync(chaptersPath, 'utf-8')) as Array<{
    id: number;
    pages: [number, number];
  }>;
  assert.equal(chapters.length, 114);
  for (const targetPage of [1, 91, 300, 604]) {
    const found = chapters.find((c) => targetPage >= c.pages[0] && targetPage <= c.pages[1]);
    assert.ok(found, `Page ${targetPage} must map to an existing Surah in chapters.json`);
  }
});

test('range chunk helpers parse Content-Range, format proxy query URLs, and stay under proxy payload caps', () => {
  assert.ok(QCF_RANGE_CHUNK_BYTES > 0 && QCF_RANGE_CHUNK_BYTES <= 4 * 1024 * 1024);

  assert.deepEqual(parseContentRangeHeader('bytes 0-2097151/97806642'), {
    start: 0,
    end: 2097151,
    total: 97806642,
  });
  assert.equal(parseContentRangeHeader(null), null);
  assert.equal(parseContentRangeHeader('bytes 500-100/97806642'), null);
  assert.equal(parseContentRangeHeader('bytes 0-97806642/97806642'), null);
  assert.equal(parseContentRangeHeader('invalid'), null);

  assert.equal(
    buildRangedProxyUrl('/api/qcf-fonts.zip', 0, 2097151),
    '/api/qcf-fonts.zip?start=0&end=2097151',
  );
  assert.equal(
    buildRangedProxyUrl('https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip', 0, 2097151),
    'https://github.com/msayed-io/sakina/releases/download/v1.0.0-mushaf-fonts/qcf-fonts.zip',
  );
});

test('QCF V2 glyph helpers parse word locations, split ayah-end medallions, and normalize Quran.com fallback', () => {
  assert.deepEqual(parseWordLocation('1:1:4'), { surah: 1, ayah: 1, wordIndex: 3 });
  assert.deepEqual(parseWordLocation('2:2:1'), { surah: 2, ayah: 2, wordIndex: 0 });
  assert.equal(parseWordLocation('bad'), null);
  assert.equal(parseWordLocation('1:1:0'), null);

  assert.deepEqual(splitQcfWordGlyphs('\uFC44 \uFC45'), {
    wordGlyphs: '\uFC44',
    ayahEndGlyph: '\uFC45',
  });
  assert.deepEqual(splitQcfWordGlyphs('\uFC46\uFC47'), {
    wordGlyphs: '\uFC46\uFC47',
    ayahEndGlyph: null,
  });
  assert.equal(stripArabicTrailingAyahNumber('ٱلرَّحِيمِ ١'), 'ٱلرَّحِيمِ');

  const normalized = normalizeQuranComPage(1, {
    verses: [
      {
        verse_key: '1:1',
        words: [
          { char_type_name: 'word', text_uthmani: 'بِسْمِ', code_v2: '\uFC41', line_number: 2 },
          { char_type_name: 'word', text_uthmani: 'ٱللَّهِ', code_v2: '\uFC42', line_number: 2 },
          { char_type_name: 'end', text_uthmani: '١', code_v2: '\uFC43', line_number: 2 },
        ],
      },
    ],
  });
  assert.ok(isValidMushafPageLayout(normalized));
  assert.equal(normalized?.lines.length, 1);
  assert.equal(normalized?.lines[0].words?.[1].qpcV2, '\uFC42 \uFC43');
});
