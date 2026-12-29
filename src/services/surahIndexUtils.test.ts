import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChapterMeta } from '../data/quranLoader';
import type { MushafPageIndexEntry } from './MushafLayoutService';
import {
  buildJuzEntries,
  chapterMatchesQuery,
  normalizeArabicSearch,
} from './surahIndexUtils';

const SAMPLE_CHAPTERS: ChapterMeta[] = [
  {
    id: 1,
    nameArabic: 'الفاتحة',
    nameSimple: 'Al-Fatihah',
    revelationPlace: 'makkah',
    versesCount: 7,
    pages: [1, 1],
    bismillahPre: false,
  },
  {
    id: 2,
    nameArabic: 'البقرة',
    nameSimple: 'Al-Baqarah',
    revelationPlace: 'madinah',
    versesCount: 286,
    pages: [2, 49],
    bismillahPre: true,
  },
  {
    id: 3,
    nameArabic: 'آل عمران',
    nameSimple: "Ali 'Imran",
    revelationPlace: 'madinah',
    versesCount: 200,
    pages: [50, 76],
    bismillahPre: true,
  },
];

describe('surahIndexUtils', () => {
  it('normalizes hamza, tashkeel, ta-marbuta, and Arabic-Indic digits', () => {
    assert.equal(normalizeArabicSearch('آل عِمْرَانَ'), 'ال عمران');
    assert.equal(normalizeArabicSearch('الفَاتِحَة'), 'الفاتحه');
    assert.equal(normalizeArabicSearch('١١٤'), '114');
    assert.equal(normalizeArabicSearch('سُورَةُ البَقَرَةِ'), 'سوره البقره');
  });

  it('matches chapters forgivingly across Arabic variants, English names, and numbers', () => {
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[0], 'الفاتحه'), true);
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[0], 'سورة الفاتحة'), true);
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[0], 'fatihah'), true);
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[0], '١'), true);
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[1], 'بقره'), true);
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[2], 'ال عمران'), true);
    assert.equal(chapterMatchesQuery(SAMPLE_CHAPTERS[2], 'يوسف'), false);
  });

  it('builds Juz entries directly from page-index metadata', () => {
    const idx: MushafPageIndexEntry[] = [
      { p: 1, s: 1, j: 1, l: 8 },
      { p: 2, s: 2, j: 1, l: 8 },
      { p: 21, s: 2, j: 1, l: 15 },
      { p: 22, s: 2, j: 2, l: 15 },
      { p: 41, s: 2, j: 2, l: 15 },
      { p: 42, s: 2, j: 3, l: 15 },
    ];
    const juz = buildJuzEntries(idx, SAMPLE_CHAPTERS);
    assert.equal(juz.length, 3);
    assert.equal(juz[0].labelAr, 'الجزء الأول');
    assert.equal(juz[0].startPage, 1);
    assert.equal(juz[0].endPage, 21);
    assert.equal(juz[0].startSurahName, 'الفاتحة');
    assert.equal(juz[1].startPage, 22);
    assert.equal(juz[1].startSurahName, 'البقرة');
    assert.equal(juz[2].startPage, 42);
  });
});
