import { QCF_TOTAL_PAGES, validatePageNumber } from './qcfPackConfig';

export type MushafLineType = 'surah_name' | 'basmallah' | 'ayah';

export interface MushafPageWord {
  id: number;
  location: string;
  surah: number;
  ayah: number;
  position: number;
  char_type_name: 'word' | 'end' | string;
  /** Raw unmodified QPC V2 glyph codepoint(s) for display only. */
  code_v2: string;
  /** Raw unmodified independent QPC Hafs Unicode text for search, copy, and screen readers. */
  text_qpc_hafs: string;
}

export interface MushafPageLine {
  page_number: number;
  line_number: number;
  line_type: MushafLineType;
  is_centered: boolean;
  first_word_id: number | null;
  last_word_id: number | null;
  surah_number: number;
  surah_name?: string | null;
  words?: MushafPageWord[];
}

export interface MushafPageLayout {
  page_number: number;
  total_lines: number;
  juz_number: number;
  surah_number: number;
  surahs: number[];
  lines: MushafPageLine[];
}

export interface MushafPageIndexEntry {
  p: number;
  s: number;
  j: number;
  l: number;
}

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
 * Splits a QCF V2 `code_v2` string like `"ﱄ ﱅ"` into `{ wordGlyphs: "ﱄ", ayahEndGlyph: "ﱅ" }`.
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
  if (
    !Number.isInteger(candidate.page_number) ||
    !Array.isArray(candidate.lines) ||
    candidate.lines.length === 0
  ) {
    return false;
  }
  return candidate.lines.some(
    (line) =>
      line.line_type === 'ayah' &&
      Array.isArray(line.words) &&
      line.words.some(
        (w) =>
          typeof w.code_v2 === 'string' &&
          w.code_v2.length > 0 &&
          typeof w.text_qpc_hafs === 'string' &&
          w.text_qpc_hafs.length > 0,
      ),
  );
}

/**
 * Self-hosted KFGQPC V2 (1421H print) layout loader.
 * Loads strictly from `/data/mushaf/page-XXX.json` on our own server (zero external CDN),
 * cached in memory and by Service Worker for instant offline access after first visit.
 */
class MushafLayoutServiceImpl {
  private readonly memoryCache = new Map<number, MushafPageLayout>();
  private readonly inflight = new Map<number, Promise<MushafPageLayout>>();
  private pageIndexCache: MushafPageIndexEntry[] | null = null;
  private pageIndexPromise: Promise<MushafPageIndexEntry[]> | null = null;

  getCachedPage(pageNumber: number): MushafPageLayout | null {
    return this.memoryCache.get(pageNumber) ?? null;
  }

  getCachedPageIndex(): MushafPageIndexEntry[] | null {
    return this.pageIndexCache;
  }

  async loadPageIndex(): Promise<MushafPageIndexEntry[]> {
    if (this.pageIndexCache) return this.pageIndexCache;
    if (this.pageIndexPromise) return this.pageIndexPromise;

    this.pageIndexPromise = fetch('/data/mushaf/page-index.json', {
      cache: 'default',
      credentials: 'same-origin',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as MushafPageIndexEntry[];
        this.pageIndexCache = data;
        return data;
      })
      .finally(() => {
        this.pageIndexPromise = null;
      });
    return this.pageIndexPromise;
  }

  findCachedPageForAyah(surahId: number, ayahNumber: number): number | null {
    const prefix = `${surahId}:${ayahNumber}:`;
    for (const [page, layout] of this.memoryCache.entries()) {
      for (const line of layout.lines) {
        if (line.line_type !== 'ayah' || !line.words) continue;
        if (line.words.some((w) => w.location.startsWith(prefix))) {
          return page;
        }
      }
    }
    return null;
  }

  getFirstAyahOnPage(
    layout: MushafPageLayout,
    preferredSurah?: number,
  ): { surah: number; ayah: number } | null {
    let firstAny: { surah: number; ayah: number } | null = null;
    for (const line of layout.lines) {
      if (line.line_type !== 'ayah' || !line.words) continue;
      for (const w of line.words) {
        if (w.char_type_name === 'end') continue;
        if (!firstAny) firstAny = { surah: w.surah, ayah: w.ayah };
        if (preferredSurah !== undefined && w.surah === preferredSurah) {
          return { surah: w.surah, ayah: w.ayah };
        }
      }
    }
    return firstAny;
  }

  hasAyahOnPage(layout: MushafPageLayout, surahId: number, ayahNumber: number): boolean {
    return layout.lines.some(
      (line) =>
        line.line_type === 'ayah' &&
        line.words?.some((w) => w.surah === surahId && w.ayah === ayahNumber),
    );
  }

  async getPage(pageNumber: number): Promise<MushafPageLayout> {
    const validPage = validatePageNumber(pageNumber);
    const mem = this.memoryCache.get(validPage);
    if (mem) return mem;

    const existing = this.inflight.get(validPage);
    if (existing) return existing;

    const padded = String(validPage).padStart(3, '0');
    const url = `/data/mushaf/page-${padded}.json`;

    const task = (async () => {
      try {
        const res = await fetch(url, {
          cache: 'default',
          credentials: 'same-origin',
        });
        if (!res.ok) {
          throw new Error(`تعذر تحميل بيانات الصفحة ${validPage} (HTTP ${res.status}).`);
        }
        const json: unknown = await res.json();
        if (!isValidMushafPageLayout(json)) {
          throw new Error(`بيانات تخطيط الصفحة ${validPage} غير صالحة.`);
        }
        this.memoryCache.set(validPage, json);
        return json;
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
}

export const MushafLayoutService = new MushafLayoutServiceImpl();
