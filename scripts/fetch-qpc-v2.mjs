#!/usr/bin/env node
/**
 * Fetches authentic QPC V2 (Madinah Mushaf 1421H print) data and verifies integrity:
 * 1. All 114 surahs (6,236 verses) from official Quran Foundation API v4 (mushaf=1 / QPC V2):
 *    - v2_page, line_number, word id, location, code_v2 (raw unmodified glyph), text_qpc_hafs (raw)
 *    - Builds per-page JSON: public/data/mushaf/page-001.json .. page-604.json
 *    - Saves line records with page_number, line_number, line_type, is_centered, first_word_id, last_word_id, surah_number
 *    - Saves page metadata (juz, surahs on page, line count)
 * 2. All 604 QPC V2 WOFF2 page fonts from QUL official CDN:
 *    https://static-cdn.tarteel.ai/qul/fonts/quran_fonts/v2/woff2/p{1..604}.woff2
 *    -> public/fonts/qcf/p001.woff2 .. p604.woff2
 * 3. Computes and writes SHA-256 checksums for every JSON and WOFF2 file into:
 *    public/data/mushaf/checksums.json
 *    public/fonts/qcf-fonts-manifest.json
 *
 * STRICT TEXT INTEGRITY:
 * - Zero Unicode normalization, zero trimming/alteration of Arabic code_v2 or text_qpc_hafs strings.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MUSHAF_DIR = path.join(ROOT, 'public', 'data', 'mushaf');
const FONTS_DIR = path.join(ROOT, 'public', 'fonts', 'qcf');
const CHAPTERS_PATH = path.join(ROOT, 'public', 'data', 'chapters.json');

const API_BASE = 'https://api.quran.com/api/v4';
const FONT_CDN_BASE = 'https://static-cdn.tarteel.ai/qul/fonts/quran_fonts/v2/woff2';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function hasWoff2Magic(buf) {
  return (
    buf.length > 4000 &&
    buf[0] === 0x77 && // w
    buf[1] === 0x4f && // O
    buf[2] === 0x46 && // F
    buf[3] === 0x32    // 2
  );
}

async function fetchWithRetry(url, opts = {}, retries = 4) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, opts);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res;
    } catch (err) {
      lastErr = err;
      if (i < retries) {
        await new Promise((r) => setTimeout(r, 350 * (i + 1)));
      }
    }
  }
  throw lastErr;
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  const results = new Array(items.length);
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const cur = idx++;
      if (cur >= items.length) return;
      results[cur] = await fn(items[cur], cur);
    }
  });
  await Promise.all(workers);
  return results;
}

async function fetchAllChaptersVerses(chapters) {
  console.log('Fetching all 114 chapters (QPC V2 word-by-word) from api.quran.com/api/v4...');
  const chapterVerses = new Map();

  await runPool(chapters, 8, async (ch) => {
    const allVerses = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages) {
      const url = `${API_BASE}/verses/by_chapter/${ch.id}?mushaf=1&words=true&per_page=50&page=${page}&word_fields=code_v2,line_number,v2_page,text_qpc_hafs`;
      const res = await fetchWithRetry(url);
      const data = await res.json();
      if (Array.isArray(data.verses)) {
        for (const v of data.verses) {
          allVerses.push(v);
        }
      }
      totalPages = data.pagination?.total_pages ?? 1;
      page += 1;
    }
    chapterVerses.set(ch.id, allVerses);
  });

  let totalVerses = 0;
  let totalWords = 0;
  for (const ch of chapters) {
    const vs = chapterVerses.get(ch.id) ?? [];
    totalVerses += vs.length;
    for (const v of vs) {
      totalWords += (v.words ?? []).length;
    }
  }
  console.log(`Fetched 114 chapters: ${totalVerses} verses, ${totalWords} word/end tokens.`);
  if (totalVerses !== 6236) {
    throw new Error(`Expected 6236 verses, got ${totalVerses}`);
  }
  return chapterVerses;
}

function buildPageLayouts(chapters, chapterVerses) {
  const chapterById = new Map(chapters.map((c) => [c.id, c]));

  // pageNum -> Map<lineNumber, Array<rawWord>>
  const pageLines = new Map();
  // pageNum -> Set<surahId>
  const pageSurahs = new Map();
  // pageNum -> Set<juzNumber>
  const pageJuzs = new Map();
  // surahId -> { page, line } of its very first token (1st word of ayah 1)
  const surahStart = new Map();
  // Track every seen word id for strict uniqueness check
  const seenWordIds = new Set();

  for (let p = 1; p <= 604; p++) {
    pageLines.set(p, new Map());
    pageSurahs.set(p, new Set());
    pageJuzs.set(p, new Set());
  }

  for (let s = 1; s <= 114; s++) {
    const verses = chapterVerses.get(s) ?? [];
    verses.sort((a, b) => a.verse_number - b.verse_number);
    for (const v of verses) {
      const words = v.words ?? [];
      for (const w of words) {
        const pageNum = w.v2_page;
        const lineNum = w.line_number;
        if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > 604) {
          throw new Error(`Invalid v2_page=${pageNum} on ${v.verse_key}:${w.position}`);
        }
        if (!Number.isInteger(lineNum) || lineNum < 1 || lineNum > 15) {
          throw new Error(`Invalid line_number=${lineNum} on ${v.verse_key}:${w.position}`);
        }
        if (seenWordIds.has(w.id)) {
          throw new Error(`Duplicate word id=${w.id} on ${v.verse_key}:${w.position}`);
        }
        seenWordIds.add(w.id);

        if (v.verse_number === 1 && w.position === 1) {
          surahStart.set(s, { page: pageNum, line: lineNum });
        }

        const lineMap = pageLines.get(pageNum);
        if (!lineMap.has(lineNum)) lineMap.set(lineNum, []);
        lineMap.get(lineNum).push({
          id: w.id,
          position: w.position,
          location: `${v.verse_key}:${w.position}`,
          surah: s,
          ayah: v.verse_number,
          juz: v.juz_number,
          char_type_name: w.char_type_name,
          // RAW unmodified strings straight from source (NO normalization!)
          code_v2: w.code_v2,
          text_qpc_hafs: w.text_qpc_hafs,
        });

        pageSurahs.get(pageNum).add(s);
        if (Number.isInteger(v.juz_number)) {
          pageJuzs.get(pageNum).add(v.juz_number);
        }
      }
    }
  }

  // Place surah_name and basmallah lines strictly in their preceding empty slots
  // page -> Map<lineNum, { line_type, surah_number }>
  const specialLines = new Map();
  for (let p = 1; p <= 604; p++) specialLines.set(p, new Map());

  for (let s = 1; s <= 114; s++) {
    const start = surahStart.get(s);
    if (!start) throw new Error(`Missing start for surah ${s}`);
    const ch = chapterById.get(s);
    const needsBasmala = ch.bismillahPre; // false ONLY for Surah 1 (included in 1:1) and Surah 9 (no basmala)

    if (needsBasmala) {
      // basmala sits right above ayah 1:1, surah_name sits above basmala
      let bPage = start.page;
      let bLine = start.line - 1;
      let hPage = start.page;
      let hLine = start.line - 2;

      if (bLine === 0) {
        // ayah 1:1 starts at line 1 of page -> header+basmala sit on lines 14 & 15 of previous page
        bPage = start.page - 1;
        bLine = 15;
        hPage = start.page - 1;
        hLine = 14;
      } else if (hLine === 0) {
        // ayah 1:1 starts at line 2 -> basmala is line 1, header is line 15 of previous page
        hPage = start.page - 1;
        hLine = 15;
      }

      if (pageLines.get(bPage).has(bLine) || specialLines.get(bPage).has(bLine)) {
        throw new Error(`Collision placing basmallah for surah ${s} at p${bPage}:L${bLine}`);
      }
      if (pageLines.get(hPage).has(hLine) || specialLines.get(hPage).has(hLine)) {
        throw new Error(`Collision placing surah_name for surah ${s} at p${hPage}:L${hLine}`);
      }
      specialLines.get(bPage).set(bLine, { line_type: 'basmallah', surah_number: s });
      specialLines.get(hPage).set(hLine, { line_type: 'surah_name', surah_number: s });
    } else {
      // Surah 1 (Al-Fatihah, p1:L1) & Surah 9 (At-Tawbah, p187:L1)
      let hPage = start.page;
      let hLine = start.line - 1;
      if (hLine === 0) {
        hPage = start.page - 1;
        hLine = 15;
      }
      if (pageLines.get(hPage).has(hLine) || specialLines.get(hPage).has(hLine)) {
        throw new Error(`Collision placing surah_name for surah ${s} at p${hPage}:L${hLine}`);
      }
      specialLines.get(hPage).set(hLine, { line_type: 'surah_name', surah_number: s });
    }
  }

  // KFGQPC V2 (1421H print) centered ayah lines:
  // - Page 1 (lines 2..8): all centered
  // - Page 2 (lines 3..8): all centered
  // - Page 604: lines 4 (112:4), 9 (113:5), 14 (114:5), 15 (114:6)
  // - Plus all surah_name and basmallah lines are always centered.
  const CENTERED_AYAH_LINES = {
    1: new Set([2, 3, 4, 5, 6, 7, 8]),
    2: new Set([3, 4, 5, 6, 7, 8]),
    604: new Set([4, 9, 14, 15]),
  };

  // Also detect any page whose ayah line count is NOT filling 1..15 or has empty gaps
  const pages = [];
  const gaps = [];
  for (let p = 1; p <= 604; p++) {
    const expectedLines = p <= 2 ? 8 : 15;
    const textMap = pageLines.get(p);
    const specMap = specialLines.get(p);
    const lines = [];

    for (let l = 1; l <= expectedLines; l++) {
      const spec = specMap.get(l);
      const rawWords = textMap.get(l);
      if (spec && rawWords) {
        throw new Error(`Both special and ayah on p${p}:L${l}`);
      }
      if (spec) {
        const ch = chapterById.get(spec.surah_number);
        lines.push({
          page_number: p,
          line_number: l,
          line_type: spec.line_type,
          is_centered: true,
          first_word_id: null,
          last_word_id: null,
          surah_number: spec.surah_number,
          surah_name: spec.line_type === 'surah_name' ? ch.nameArabic : null,
        });
      } else if (rawWords && rawWords.length > 0) {
        const isCentered = Boolean(CENTERED_AYAH_LINES[p]?.has(l));
        lines.push({
          page_number: p,
          line_number: l,
          line_type: 'ayah',
          is_centered: isCentered,
          first_word_id: rawWords[0].id,
          last_word_id: rawWords[rawWords.length - 1].id,
          surah_number: rawWords[0].surah,
          words: rawWords.map((w) => ({
            id: w.id,
            location: w.location,
            surah: w.surah,
            ayah: w.ayah,
            position: w.position,
            char_type_name: w.char_type_name,
            code_v2: w.code_v2,
            text_qpc_hafs: w.text_qpc_hafs,
          })),
        });
      } else {
        gaps.push(`p${p}:L${l}`);
      }
    }

    // Determine primary surah & juz for header capsule
    const firstAyahLine = lines.find((ln) => ln.line_type === 'ayah' && ln.words?.length);
    const primarySurah = firstAyahLine ? firstAyahLine.words[0].surah : 1;
    const juzList = [...pageJuzs.get(p)].sort((a, b) => a - b);
    const primaryJuz = juzList[0] ?? 1;

    pages.push({
      page_number: p,
      total_lines: expectedLines,
      juz_number: primaryJuz,
      surah_number: primarySurah,
      surahs: [...pageSurahs.get(p)].sort((a, b) => a - b),
      lines,
    });
  }

  if (gaps.length > 0) {
    console.error(`FOUND ${gaps.length} UNASSIGNED LINE SLOTS:`, gaps.slice(0, 30));
    throw new Error(`Layout has ${gaps.length} empty line gaps`);
  }

  return pages;
}

async function downloadAllFonts() {
  fs.mkdirSync(FONTS_DIR, { recursive: true });
  const pages = Array.from({ length: 604 }, (_, i) => i + 1);
  console.log('Downloading all 604 QPC V2 WOFF2 fonts from QUL CDN...');
  let downloaded = 0;
  let skipped = 0;
  const fontChecksums = {};
  let totalBytes = 0;

  await runPool(pages, 16, async (p) => {
    const padded = String(p).padStart(3, '0');
    const fileName = `p${padded}.woff2`;
    const filePath = path.join(FONTS_DIR, fileName);

    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath);
      if (hasWoff2Magic(existing)) {
        fontChecksums[fileName] = { bytes: existing.length, sha256: sha256(existing) };
        totalBytes += existing.length;
        skipped += 1;
        return;
      }
    }

    const url = `${FONT_CDN_BASE}/p${p}.woff2`;
    const res = await fetchWithRetry(url);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!hasWoff2Magic(buf)) {
      throw new Error(`Invalid WOFF2 magic or size (${buf.length}) for ${url}`);
    }
    fs.writeFileSync(filePath, buf);
    fontChecksums[fileName] = { bytes: buf.length, sha256: sha256(buf) };
    totalBytes += buf.length;
    downloaded += 1;
    if ((downloaded + skipped) % 100 === 0) {
      console.log(`  fonts progress: ${downloaded + skipped}/604`);
    }
  });

  console.log(`Fonts ready: ${downloaded} downloaded, ${skipped} cached, total ${(totalBytes / 1024 / 1024).toFixed(2)} MiB`);
  return { fontChecksums, totalBytes };
}

async function main() {
  const chapters = JSON.parse(fs.readFileSync(CHAPTERS_PATH, 'utf8'));
  const chapterVerses = await fetchAllChaptersVerses(chapters);
  const pages = buildPageLayouts(chapters, chapterVerses);

  fs.mkdirSync(MUSHAF_DIR, { recursive: true });
  const pageChecksums = {};
  for (const page of pages) {
    const padded = String(page.page_number).padStart(3, '0');
    const fileName = `page-${padded}.json`;
    const filePath = path.join(MUSHAF_DIR, fileName);
    const payload = Buffer.from(JSON.stringify(page), 'utf8');
    fs.writeFileSync(filePath, payload);
    pageChecksums[fileName] = { bytes: payload.length, sha256: sha256(payload) };
  }
  console.log(`Wrote 604 page layout JSON files to public/data/mushaf/`);

  // Write compact page-index.json mapping surah->startPage, page->surah/juz for instant UI lookup
  const pageIndex = pages.map((p) => ({
    p: p.page_number,
    s: p.surah_number,
    j: p.juz_number,
    l: p.total_lines,
  }));
  const indexBuf = Buffer.from(JSON.stringify(pageIndex), 'utf8');
  fs.writeFileSync(path.join(MUSHAF_DIR, 'page-index.json'), indexBuf);

  const { fontChecksums, totalBytes } = await downloadAllFonts();

  const checksumsManifest = {
    edition: 'Madinah Mushaf 1421H Print (KFGQPC V2)',
    layoutSource: 'https://qul.tarteel.ai/resources/mushaf-layout/kfgqpc-v2-layout-1421h-print',
    layoutApiSource: 'https://api.quran.com/api/v4/verses/by_chapter/{1..114}?mushaf=1',
    layoutLicence: 'https://qul.tarteel.ai/resources/mushaf-layout/kfgqpc-v2-layout-1421h-print?tab=licence',
    glyphSource: 'QPC V2 Glyph - Word by Word (code_v2)',
    textSource: 'QPC Hafs (text_qpc_hafs)',
    fontSource: 'https://qul.tarteel.ai/resources/font/qpc-v2-font',
    fontCdnSource: FONT_CDN_BASE,
    fontLicence: 'https://qul.tarteel.ai/resources/font/qpc-v2-font?tab=licence',
    totalPages: 604,
    totalSurahs: 114,
    totalVerses: 6236,
    totalFontBytes: totalBytes,
    generatedAt: new Date().toISOString(),
    pages: pageChecksums,
    fonts: fontChecksums,
    pageIndexSha256: sha256(indexBuf),
  };
  fs.writeFileSync(
    path.join(MUSHAF_DIR, 'checksums.json'),
    JSON.stringify(checksumsManifest),
    'utf8',
  );

  // Also update public/fonts/qcf-fonts-manifest.json to reflect self-hosted all 604 QPC V2 fonts
  const fontsManifest = {
    version: 'qpc_v2_1421h_self_hosted',
    edition: 'KFGQPC V2 (1421H print)',
    totalFonts: 604,
    architecture: 'self-hosted',
    basePath: '/fonts/qcf',
    sourceUrl: 'https://qul.tarteel.ai/resources/font/qpc-v2-font',
    licenceUrl: 'https://qul.tarteel.ai/resources/font/qpc-v2-font?tab=licence',
    totalBytes,
    checksumsRef: '/data/mushaf/checksums.json',
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(ROOT, 'public', 'fonts', 'qcf-fonts-manifest.json'),
    JSON.stringify(fontsManifest, null, 2) + '\n',
    'utf8',
  );

  console.log('DONE! Checksums written to public/data/mushaf/checksums.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
