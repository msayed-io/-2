import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  fontFileName,
  fontId,
  hasWoff2MagicHeader,
  QCF_TOTAL_PAGES,
  validatePageNumber,
} from './qcfPackConfig';
import {
  isValidMushafPageLayout,
  parseWordLocation,
  splitQcfWordGlyphs,
  stripArabicTrailingAyahNumber,
  type MushafPageIndexEntry,
  type MushafPageLayout,
} from './MushafLayoutService';
import {
  QCF_FONT_BASE_PATH,
  QCF_SELF_HOSTED_TAG,
  QCF_SELF_HOSTED_VERSION,
  QcfFontStorage,
} from './QcfFontStorage';

test('self-hosted QPC V2 font manifest matches KFGQPC V2 1421H specification', () => {
  assert.equal(QCF_TOTAL_PAGES, 604);
  assert.equal(QCF_FONT_BASE_PATH, '/fonts/qcf');
  assert.equal(QCF_SELF_HOSTED_VERSION, 'qpc_v2_1421h_self_hosted');
  assert.equal(QCF_SELF_HOSTED_TAG, 'KFGQPC-V2-1421H');

  const manifestPath = path.resolve(process.cwd(), 'public/fonts/qcf-fonts-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  assert.equal(manifest.version, QCF_SELF_HOSTED_VERSION);
  assert.equal(manifest.totalFonts, 604);
  assert.equal(manifest.architecture, 'self-hosted');
  assert.equal(manifest.basePath, '/fonts/qcf');
  assert.equal(manifest.sourceUrl, 'https://qul.tarteel.ai/resources/font/qpc-v2-font');
  assert.equal(
    manifest.licenceUrl,
    'https://qul.tarteel.ai/resources/font/qpc-v2-font?tab=licence',
  );
  assert.equal(manifest.checksumsRef, '/data/mushaf/checksums.json');
});

test('public/fonts/qcf contains all 604 self-hosted WOFF2 fonts with valid wOF2 headers', () => {
  const qcfDir = path.resolve(process.cwd(), 'public/fonts/qcf');
  const files = fs.readdirSync(qcfDir).filter((f) => f.endsWith('.woff2')).sort();
  assert.equal(files.length, 604);
  assert.equal(files[0], 'p001.woff2');
  assert.equal(files[603], 'p604.woff2');

  for (const page of [1, 2, 3, 50, 187, 293, 604]) {
    const name = fontFileName(page);
    const data = fs.readFileSync(path.join(qcfDir, name));
    assert.ok(data.byteLength > 4_000, `${name} should exceed 4KB`);
    assert.equal(hasWoff2MagicHeader(new Uint8Array(data)), true, `${name} must have wOF2 magic`);
  }
});

test('validatePageNumber, fontFileName, fontId, and getFontUrl enforce 1..604 self-hosted paths', () => {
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

  assert.equal(QcfFontStorage.getFontUrl(1), '/fonts/qcf/p001.woff2');
  assert.equal(QcfFontStorage.getFontUrl(604), '/fonts/qcf/p604.woff2');

  for (const invalid of [0, -1, 605, 1.5, Number.NaN]) {
    assert.throws(() => validatePageNumber(invalid));
  }
});

test('chapters.json and page-index.json cover all 604 Mushaf pages and 114 surahs', () => {
  const chaptersPath = path.resolve(process.cwd(), 'public/data/chapters.json');
  const chapters = JSON.parse(fs.readFileSync(chaptersPath, 'utf-8')) as Array<{
    id: number;
    pages: [number, number];
  }>;
  assert.equal(chapters.length, 114);
  for (const targetPage of [1, 2, 3, 50, 187, 293, 604]) {
    const found = chapters.find((c) => targetPage >= c.pages[0] && targetPage <= c.pages[1]);
    assert.ok(found, `Page ${targetPage} must map to an existing Surah in chapters.json`);
  }

  const indexPath = path.resolve(process.cwd(), 'public/data/mushaf/page-index.json');
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as MushafPageIndexEntry[];
  assert.equal(index.length, 604);
  assert.equal(index[0].p, 1);
  assert.equal(index[0].l, 8);
  assert.equal(index[1].p, 2);
  assert.equal(index[1].l, 8);
  assert.equal(index[2].p, 3);
  assert.equal(index[2].l, 15);
  assert.equal(index[603].p, 604);
  assert.equal(index[603].l, 15);
});

test('QPC V2 page layouts satisfy strict schema and key page structures', () => {
  const mushafDir = path.resolve(process.cwd(), 'public/data/mushaf');

  const loadPage = (page: number): MushafPageLayout => {
    const padded = String(page).padStart(3, '0');
    const raw = JSON.parse(fs.readFileSync(path.join(mushafDir, `page-${padded}.json`), 'utf-8'));
    assert.equal(isValidMushafPageLayout(raw), true, `page-${padded}.json must be valid`);
    return raw as MushafPageLayout;
  };

  const p1 = loadPage(1);
  assert.equal(p1.total_lines, 8);
  assert.equal(p1.lines[0].line_type, 'surah_name');
  assert.equal(p1.lines.every((l) => l.is_centered), true);

  const p2 = loadPage(2);
  assert.equal(p2.total_lines, 8);
  assert.equal(p2.lines[0].line_type, 'surah_name');
  assert.equal(p2.lines[1].line_type, 'basmallah');
  assert.equal(p2.lines.every((l) => l.is_centered), true);

  const p3 = loadPage(3);
  assert.equal(p3.total_lines, 15);
  assert.equal(p3.lines.every((l) => l.line_type === 'ayah' && !l.is_centered), true);

  const p604 = loadPage(604);
  assert.equal(p604.total_lines, 15);
  for (const lineNum of [4, 9, 14, 15]) {
    const ln = p604.lines.find((l) => l.line_number === lineNum);
    assert.equal(ln?.is_centered, true, `Page 604 line ${lineNum} must be centered`);
  }
});

test('QCF V2 glyph helpers parse word locations and split ayah-end medallions', () => {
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
});
