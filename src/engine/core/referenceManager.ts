/**
 * core/referenceManager.ts — Ayah phonetic reference cache, range pre-warmer,
 * and SDK Reference -> EngineInput adapter.
 */

import { tokenizeUthmaniAyah } from '../tracking/liveAligner';
import type {
  CachedAyahReference,
  EngineInput,
  LengtheningEntry,
  MaddClass,
  TajweedModel,
  TajweedReferenceWord,
} from './types';

export interface EngineVerseLike {
  ayah: number;
  key?: string;
  text: string;
}

export function buildEngineInputFromReference(
  refUnits: { units: number[]; words: number[] },
  refWords: TajweedReferenceWord[],
): EngineInput {
  const lengthening: LengtheningEntry[] = [];
  const geminate: number[] = [];

  let pathOffset = 0;
  for (const w of refWords) {
    for (let j = 0; j < w.units.length; j++) {
      if (w.flags[j]?.geminate) {
        geminate.push(pathOffset + j);
      }
    }
    for (const m of w.madd) {
      if (!m.maddLetter) continue;
      if (
        m.maddClass === 'fixed2' ||
        m.maddClass === 'muttasil' ||
        m.maddClass === 'free' ||
        m.maddClass === 'lazim'
      ) {
        lengthening.push({
          unit: pathOffset + m.unit,
          class: m.maddClass as MaddClass,
          scoring: m.accepted,
        });
      }
    }
    pathOffset += w.units.length;
  }

  return {
    units: refUnits.units,
    words: refUnits.words,
    lengthening,
    geminate,
  };
}

export class ReferenceManager {
  private cache = new Map<string, CachedAyahReference>();

  getCached(surah: number, ayah: number): CachedAyahReference | undefined {
    return this.cache.get(`${surah}:${ayah}`);
  }

  clear(): void {
    this.cache.clear();
  }

  async loadSingleAyahReference(
    model: TajweedModel,
    surah: number,
    ayah: number,
    verses?: EngineVerseLike[],
  ): Promise<CachedAyahReference | null> {
    if (!model.reference) return null;
    if (!model.reference.isDownloaded) {
      await model.reference.fetch().catch(() => {});
    }
    const cacheKey = `${surah}:${ayah}`;
    const existing = this.cache.get(cacheKey);
    if (existing) {
      // Update displayWordCount if Uthmani verses arrived later
      const verseObj = verses?.find((v) => v.ayah === ayah);
      if (verseObj) {
        const displayWordCount = tokenizeUthmaniAyah(verseObj.text).phoneticWordCount;
        if (displayWordCount !== existing.displayWordCount) {
          const updated = { ...existing, displayWordCount };
          this.cache.set(cacheKey, updated);
          return updated;
        }
      }
      return existing;
    }

    try {
      const [refUnits, refWords, crossAyah] = await Promise.all([
        model.reference.units(surah, ayah),
        model.reference.words(surah, ayah),
        model.reference.crossAyah(surah, ayah).catch(() => undefined),
      ]);
      const verseObj = verses?.find((v) => v.ayah === ayah);
      const displayWordCount = verseObj
        ? tokenizeUthmaniAyah(verseObj.text).phoneticWordCount
        : refWords.length;

      const entry: CachedAyahReference = {
        ayah,
        refUnits,
        refWords,
        crossAyah,
        displayWordCount,
      };
      this.cache.set(cacheKey, entry);
      return entry;
    } catch {
      return null;
    }
  }

  async loadAyahReferencesForRange(
    model: TajweedModel,
    surah: number,
    centerAyah: number,
    verses?: EngineVerseLike[],
  ): Promise<CachedAyahReference[]> {
    if (!model.reference) return [];
    if (!model.reference.isDownloaded) {
      await model.reference.fetch().catch(() => {});
    }

    const maxAyah = verses && verses.length > 0 ? verses[verses.length - 1].ayah : centerAyah;
    const minAyah = verses && verses.length > 0 ? verses[0].ayah : centerAyah;
    const fromAyah = Math.max(minAyah, centerAyah - 1);
    const toAyah = Math.min(maxAyah, centerAyah + 9);

    const ayahs: number[] = [];
    for (let a = fromAyah; a <= toAyah; a++) {
      ayahs.push(a);
    }
    const loaded = await Promise.all(
      ayahs.map((a) => this.loadSingleAyahReference(model, surah, a, verses)),
    );
    return loaded.filter((entry): entry is CachedAyahReference => entry !== null);
  }

  warmAyahReferences(
    model: TajweedModel | null,
    surah: number,
    ayah: number,
    verses?: EngineVerseLike[],
  ): void {
    if (!model || !model.reference) return;
    void this.loadAyahReferencesForRange(model, surah, ayah, verses);
  }
}
