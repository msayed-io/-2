import { getMushafPageRecord, putMushafPageRecord } from './qcfIndexedDb';
import { QCF_TOTAL_PAGES, validatePageNumber } from './qcfPackConfig';

export type MushafLineType = 'surah-header' | 'basmala' | 'text';

export interface MushafPageWord {
  location: string;
  word: string;
  qpcV2: string;
  qpcV1?: string;
}

export interface MushafPageLine {
  line: number;
  type: MushafLineType;
  text?: string;
  surah?: string;
  qpcV2?: string;
  verseRange?: string;
  words?: MushafPageWord[];
}

export interface MushafPageLayout {
  page: number;
  lines: MushafPageLine[];
}

const SAKINA_PAGE_BASE_URL =
  'https://raw.githubusercontent.com/msayed-io/sakina/main/public/data/mushaf';

export interface ParsedWordLocation {
  surah: number;
  ayah: number;
  /** 0-based word index inside the ayah matching `tokenizeUthmaniAyah`. */
  wordIndex: number;
}

export function parseWordLocation(location: string): ParsedWordLocation | null {
  const parts = location.split(':');
  if (parts.length < 3) return null;
  const surah = Number.parseInt(parts[0], 10);
  const ayah = Number.parseInt(parts[1], 10);
  const pos = Number.parseInt(parts[2], 10);
  if (!Number.isInteger(surah) || !Number.isInteger(ayah) || !Number.isInteger(pos) || pos < 1) {
    return null;
  }
  return { surah, ayah, wordIndex: pos - 1 };
}

/**
 * Splits a QCF V2 `qpcV2` string like `"ﱄ ﱅ"` into `{ wordGlyphs: "ﱄ", ayahEndGlyph: "ﱅ" }`.
 * When `qpcV2` has no trailing ayah-end medallion (e.g. `"ﱆﱇ"`), returns `{ wordGlyphs: "ﱆﱇ", ayahEndGlyph: null }`.
 */
export function splitQcfWordGlyphs(qpcV2: string): {
  wordGlyphs: string;
  ayahEndGlyph: string | null;
} {
  const trimmed = qpcV2.trim();
  if (!trimmed) return { wordGlyphs: '', ayahEndGlyph: null };
  const spaceIdx = trimmed.lastIndexOf(' ');
  if (spaceIdx === -1) {
    return { wordGlyphs: trimmed, ayahEndGlyph: null };
  }
  const wordPart = trimmed.slice(0, spaceIdx).trim();
  const endPart = trimmed.slice(spaceIdx + 1).trim();
  if (!wordPart || !endPart) {
    return { wordGlyphs: trimmed, ayahEndGlyph: null };
  }
  return { wordGlyphs: wordPart, ayahEndGlyph: endPart };
}

export function stripArabicTrailingAyahNumber(word: string): string {
  return word.replace(/\s*[\u0660-\u0669\d]+\s*$/g, '').trim();
}

export function isValidMushafPageLayout(value: unknown): value is MushafPageLayout {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<MushafPageLayout>;
  if (!Number.isInteger(candidate.page) || !Array.isArray(candidate.lines) || candidate.lines.length === 0) {
    return false;
  }
  return candidate.lines.some(
    (line) =>
      line.type === 'text' &&
      Array.isArray(line.words) &&
      line.words.some((w) => typeof w.qpcV2 === 'string' && w.qpcV2.length > 0),
  );
}

interface QuranComWord {
  position?: number;
  char_type_name?: string;
  text_uthmani?: string;
  text?: string;
  code_v2?: string;
  line_number?: number;
}

interface QuranComVerse {
  verse_key?: string;
  words?: QuranComWord[];
}

export function normalizeQuranComPage(
  pageNumber: number,
  payload: { verses?: QuranComVerse[] } | null | undefined,
): MushafPageLayout | null {
  if (!payload || !Array.isArray(payload.verses) || payload.verses.length === 0) {
    return null;
  }

  const linesByNumber = new Map<number, MushafPageWord[]>();

  for (const verse of payload.verses) {
    const verseKey = verse.verse_key;
    if (!verseKey || !Array.isArray(verse.words)) continue;
    const words = verse.words;

    let pendingWord: MushafPageWord | null = null;
    let pendingLine = 1;
    let wordOrdinal = 0;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const lineNum = Number.isInteger(w.line_number) && (w.line_number as number) > 0
        ? (w.line_number as number)
        : pendingLine;
      const code = typeof w.code_v2 === 'string' ? w.code_v2 : '';
      const label = typeof w.text_uthmani === 'string' ? w.text_uthmani : w.text ?? '';

      if (w.char_type_name === 'end') {
        if (pendingWord && code) {
          pendingWord.qpcV2 = `${pendingWord.qpcV2} ${code}`.trim();
          pendingWord.word = `${pendingWord.word} ${label}`.trim();
        }
        continue;
      }

      wordOrdinal += 1;
      const entry: MushafPageWord = {
        location: `${verseKey}:${wordOrdinal}`,
        word: label,
        qpcV2: code,
      };
      pendingWord = entry;
      pendingLine = lineNum;

      const list = linesByNumber.get(lineNum) ?? [];
      list.push(entry);
      linesByNumber.set(lineNum, list);
    }
  }

  const sortedLineNumbers = Array.from(linesByNumber.keys()).sort((a, b) => a - b);
  if (sortedLineNumbers.length === 0) return null;

  const lines: MushafPageLine[] = sortedLineNumbers.map((line) => ({
    line,
    type: 'text',
    words: linesByNumber.get(line) ?? [],
  }));

  return { page: pageNumber, lines };
}

class MushafLayoutServiceImpl {
  private readonly memoryCache = new Map<number, MushafPageLayout>();
  private readonly inflight = new Map<number, Promise<MushafPageLayout>>();

  getCachedPage(pageNumber: number): MushafPageLayout | null {
    return this.memoryCache.get(pageNumber) ?? null;
  }

  findCachedPageForAyah(surahId: number, ayahNumber: number): number | null {
    const prefix = `${surahId}:${ayahNumber}:`;
    for (const [page, layout] of this.memoryCache.entries()) {
      for (const line of layout.lines) {
        if (line.type !== 'text' || !line.words) continue;
        if (line.words.some((w) => w.location.startsWith(prefix))) {
          return page;
        }
      }
    }
    return null;
  }

  getFirstAyahOnPage(layout: MushafPageLayout, preferredSurah?: number): { surah: number; ayah: number } | null {
    let firstAny: { surah: number; ayah: number } | null = null;
    for (const line of layout.lines) {
      if (line.type !== 'text' || !line.words) continue;
      for (const w of line.words) {
        const parsed = parseWordLocation(w.location);
        if (!parsed) continue;
        if (!firstAny) firstAny = { surah: parsed.surah, ayah: parsed.ayah };
        if (preferredSurah !== undefined && parsed.surah === preferredSurah) {
          return { surah: parsed.surah, ayah: parsed.ayah };
        }
      }
    }
    return firstAny;
  }

  hasAyahOnPage(layout: MushafPageLayout, surahId: number, ayahNumber: number): boolean {
    const prefix = `${surahId}:${ayahNumber}:`;
    return layout.lines.some(
      (line) => line.type === 'text' && line.words?.some((w) => w.location.startsWith(prefix)),
    );
  }

  async getPage(pageNumber: number): Promise<MushafPageLayout> {
    const validPage = validatePageNumber(pageNumber);
    const mem = this.memoryCache.get(validPage);
    if (mem) return mem;

    const existing = this.inflight.get(validPage);
    if (existing) return existing;

    const task = (async () => {
      try {
        const stored = await getMushafPageRecord<MushafPageLayout>(validPage).catch(() => null);
        if (isValidMushafPageLayout(stored)) {
          this.memoryCache.set(validPage, stored);
          return stored;
        }

        const fetched = await this.fetchPageFromSources(validPage);
        this.memoryCache.set(validPage, fetched);
        void putMushafPageRecord(validPage, fetched).catch(() => {});
        return fetched;
      } finally {
        this.inflight.delete(validPage);
      }
    })();

    this.inflight.set(validPage, task);
    return task;
  }

  async prefetchPages(pageNumber: number, radius = 2): Promise<void> {
    const validPage = validatePageNumber(pageNumber);
    const targets: number[] = [];
    for (let offset = 1; offset <= radius; offset++) {
      if (validPage + offset <= QCF_TOTAL_PAGES) targets.push(validPage + offset);
      if (validPage - offset >= 1) targets.push(validPage - offset);
    }
    await Promise.all(
      targets.map(async (p) => {
        if (this.memoryCache.has(p)) return;
        try {
          await this.getPage(p);
        } catch {
          // non-fatal background prefetch
        }
      }),
    );
  }

  clearMemoryCache(): void {
    this.memoryCache.clear();
  }

  private async fetchPageFromSources(pageNumber: number): Promise<MushafPageLayout> {
    const padded = String(pageNumber).padStart(3, '0');
    const sources: Array<{ url: string; kind: 'sakina' | 'qurancom' }> = [
      { url: `/api/mushaf-page?page=${pageNumber}`, kind: 'sakina' },
      { url: `${SAKINA_PAGE_BASE_URL}/page-${padded}.json`, kind: 'sakina' },
      {
        url: `https://api.quran.com/api/v4/verses/by_page/${pageNumber}?words=true&word_fields=code_v2,line_number`,
        kind: 'qurancom',
      },
    ];

    let lastErr: unknown = null;
    for (const src of sources) {
      try {
        const res = await fetch(src.url, {
          cache: 'force-cache',
          credentials: src.url.startsWith('/') ? 'same-origin' : 'omit',
        });
        if (!res.ok) continue;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) continue;
        const json = await res.json();
        const layout =
          src.kind === 'sakina' ? (json as MushafPageLayout) : normalizeQuranComPage(pageNumber, json);
        if (isValidMushafPageLayout(layout)) {
          return layout;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    throw new Error(
      `تعذر تحميل بيانات تخطيط خطوط QCF للصفحة ${pageNumber}: ${lastErr instanceof Error ? lastErr.message : 'مصدر غير متاح'}`,
    );
  }
}

export const MushafLayoutService = new MushafLayoutServiceImpl();
