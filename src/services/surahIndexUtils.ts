import type { ChapterMeta } from '../data/quranLoader';
import type { MushafPageIndexEntry } from './MushafLayoutService';

export interface JuzEntry {
  juz: number;
  labelAr: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  startSurahId: number;
  startSurahName: string;
}

const JUZ_ORDINALS_AR = [
  'الأول',
  'الثاني',
  'الثالث',
  'الرابع',
  'الخامس',
  'السادس',
  'السابع',
  'الثامن',
  'التاسع',
  'العاشر',
  'الحادي عشر',
  'الثاني عشر',
  'الثالث عشر',
  'الرابع عشر',
  'الخامس عشر',
  'السادس عشر',
  'السابع عشر',
  'الثامن عشر',
  'التاسع عشر',
  'العشرون',
  'الحادي والعشرون',
  'الثاني والعشرون',
  'الثالث والعشرون',
  'الرابع والعشرون',
  'الخامس والعشرون',
  'السادس والعشرون',
  'السابع والعشرون',
  'الثامن والعشرون',
  'التاسع والعشرون',
  'الثلاثون',
] as const;

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

/**
 * Normalizes Arabic text for forgiving search only (never applied to Quranic display text!).
 * Converts Arabic-Indic digits to ASCII, strips diacritics/tatweel, unifies alef/ya/ta-marbuta forms.
 */
export function normalizeArabicSearch(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => ARABIC_INDIC_MAP[d] ?? d)
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ');
}

/**
 * Matches a chapter against a search query (Arabic name with/without «سورة», simple English name, or number).
 */
export function chapterMatchesQuery(chapter: ChapterMeta, rawQuery: string): boolean {
  const q = normalizeArabicSearch(rawQuery);
  if (!q) return true;

  const strippedQ = q.replace(/^سوره\s+/, '');
  const normAr = normalizeArabicSearch(chapter.nameArabic);
  const normArNoPrefix = normAr.replace(/^سوره\s+/, '');
  const normEn = chapter.nameSimple.toLowerCase();
  const idStr = String(chapter.id);

  return (
    normAr.includes(strippedQ) ||
    normArNoPrefix.includes(strippedQ) ||
    normAr.includes(q) ||
    normEn.includes(q) ||
    idStr === strippedQ ||
    (strippedQ.length >= 1 && idStr.startsWith(strippedQ) && /^\d+$/.test(strippedQ))
  );
}

/**
 * Builds all 30 Juz index entries strictly from the real QPC V2 `page-index.json` array.
 */
export function buildJuzEntries(
  pageIndex: ReadonlyArray<MushafPageIndexEntry>,
  chapters: ReadonlyArray<ChapterMeta>,
): JuzEntry[] {
  if (pageIndex.length === 0) return [];

  const chapterMap = new Map<number, ChapterMeta>();
  for (const ch of chapters) chapterMap.set(ch.id, ch);

  const ranges = new Map<number, { startPage: number; endPage: number; startSurahId: number }>();

  for (const entry of pageIndex) {
    const existing = ranges.get(entry.j);
    if (!existing) {
      ranges.set(entry.j, {
        startPage: entry.p,
        endPage: entry.p,
        startSurahId: entry.s,
      });
    } else {
      if (entry.p < existing.startPage) {
        existing.startPage = entry.p;
        existing.startSurahId = entry.s;
      }
      if (entry.p > existing.endPage) {
        existing.endPage = entry.p;
      }
    }
  }

  return Array.from(ranges.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([juz, r]) => {
      const ch = chapterMap.get(r.startSurahId);
      const ordinal = JUZ_ORDINALS_AR[juz - 1] ?? String(juz);
      return {
        juz,
        labelAr: `الجزء ${ordinal}`,
        startPage: r.startPage,
        endPage: r.endPage,
        pageCount: r.endPage - r.startPage + 1,
        startSurahId: r.startSurahId,
        startSurahName: ch?.nameArabic ?? '',
      };
    });
}
