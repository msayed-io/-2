/**
 * Words of an ayah as this application's QPC V2 pages print them (`code_v2` drawn with the
 * page's own font, `text_qpc_hafs` for screen readers). Natlu reads `assets/quran_words.json`
 * (`lib/verse_list/verse_row.dart:45‑78`, commit 95702d4), whose segmentation is the engine's;
 * here the same words come from the page layouts the Mushaf already loads, so nothing is
 * duplicated, and the engine's word numbers are mapped onto them with `wordIndex.ts`.
 */
import { useEffect, useState } from 'react';
import { loadChapters } from '../data/quranLoader';
import { MushafLayoutService, type MushafPageLayout } from '../services/MushafLayoutService';
import { QcfFontStorage } from '../services/QcfFontStorage';
import { fontId } from '../services/qcfPackConfig';
import { engineWordToAppIndex } from '../quran-tarteel/wordIndex';

/** One printed word: how it is drawn, what it says, and the page whose font draws it. */
export interface AyahWord {
  glyph: string;
  text: string;
  page: number;
}

type Place = [number, number];

function comparePlace(a: Place, b: Place): number {
  return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
}

/** Every word of the page as `(surah, ayah)` in reading order. */
function placesOf(layout: MushafPageLayout): Place[] {
  const places: Place[] = [];
  for (const line of layout.lines) {
    for (const word of line.words ?? []) {
      if (word.char_type_name === 'word') places.push([word.surah, word.ayah]);
    }
  }
  return places;
}

/** The words of `ayah` on a page, in the order they are printed. */
function pageWordsOfAyah(layout: MushafPageLayout, surah: number, ayah: number): AyahWord[] {
  return layout.lines
    .flatMap((line) => line.words ?? [])
    .filter((w) => w.char_type_name === 'word' && w.surah === surah && w.ayah === ayah)
    .sort((a, b) => a.position - b.position)
    .map((w) => ({ glyph: w.code_v2, text: w.text_qpc_hafs, page: layout.page_number }));
}

const cache = new Map<string, AyahWord[]>();

/** The words of an ayah, or `null` when its page cannot be found. Cached per ayah. */
export async function ayahWords(surah: number, ayah: number): Promise<AyahWord[] | null> {
  const key = `${surah}:${ayah}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const cachedPage = MushafLayoutService.findCachedPageForAyah(surah, ayah);
  if (cachedPage !== null) {
    const layout = MushafLayoutService.getCachedPage(cachedPage);
    if (layout) {
      const words = pageWordsOfAyah(layout, surah, ayah);
      cache.set(key, words);
      return words;
    }
  }
  // Otherwise find the page between the surah's first and last page by its words.
  const chapters = await loadChapters();
  const chapter = chapters.find((c) => c.id === surah);
  if (!chapter) return null;
  const [first, last] = chapter.pages;
  const target: Place = [surah, ayah];
  for (let page = first; page <= last; page++) {
    const layout = await MushafLayoutService.getPage(page);
    const places = placesOf(layout);
    if (places.length === 0) continue;
    const lastPlace = places[places.length - 1];
    if (comparePlace(lastPlace, target) < 0) continue; // the ayah comes after this page
    if (MushafLayoutService.hasAyahOnPage(layout, surah, ayah)) {
      const words = pageWordsOfAyah(layout, surah, ayah);
      // An ayah that ends on the next page keeps its first words here.
      const next = await MushafLayoutService.getPage(page + 1);
      const rest = MushafLayoutService.hasAyahOnPage(next, surah, ayah) ? pageWordsOfAyah(next, surah, ayah) : [];
      const all = [...words, ...rest];
      cache.set(key, all);
      return all;
    }
    break; // the ayah is before this page and was not on it
  }
  return null;
}

/**
 * The application's 0‑based position of the engine's 0‑based word `wordInAyah` among the
 * printed words, or `null` when it lies outside them (see `engineWordToAppIndex`).
 */
export function appIndexOfEngineWord(surah: number, ayah: number, wordInAyah: number, printedCount: number): number | null {
  const index = engineWordToAppIndex(surah, ayah, wordInAyah + 1);
  return index === null || index >= printedCount ? null : index;
}

/** The words of an ayah for a component, with the fonts that draw them loaded. `undefined` while loading. */
export function useAyahWords(surah: number, ayah: number): AyahWord[] | null | undefined {
  const [words, setWords] = useState<AyahWord[] | null | undefined>(() => cache.get(`${surah}:${ayah}`));
  useEffect(() => {
    let alive = true;
    setWords(cache.get(`${surah}:${ayah}`));
    void ayahWords(surah, ayah)
      .then(async (loaded) => {
        if (loaded) {
          await Promise.all(Array.from(new Set(loaded.map((w) => w.page))).map((page) => QcfFontStorage.loadFont(page)));
        }
        if (alive) setWords(loaded);
      })
      .catch(() => {
        if (alive) setWords(null);
      });
    return () => {
      alive = false;
    };
  }, [surah, ayah]);
  return words;
}

/** The CSS font family that draws the words of `page`. */
export function pageFontFamily(page: number): string {
  return `"${fontId(page)}"`;
}
