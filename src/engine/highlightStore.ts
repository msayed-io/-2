/**
 * highlightStore.ts — Faithful port of Natlu's `HighlightStore`
 * (lib/core/highlighting_controller.dart, verified line-by-line).
 *
 * "High-performance flat O(1) bit-packed key store for Quran word highlight
 * states (1: Green, 2: Yellow, 3: Red, 4: Neutral) and Tajweed recitation
 * errors. Serves as the single source of truth for all producers."
 *
 * The subtle rule Natlu documents in `setWordStatus` (kept verbatim):
 *
 *   // Re-asserting yellow without new error detail (e.g. a cumulative
 *   // snapshot merge) keeps the stored detail: absent evidence never erases
 *   // existing evidence. Detail only clears when the verdict itself changes.
 *
 * Key packing is Natlu's `QuranCoordinate` (bit-exact, see types.ts):
 *   packWordKey(surah, ayah, word0) = ((s&0xFF)<<20) | ((a&0xFFF)<<8) | (w&0xFF)
 *   packAyahKey(surah, ayah)       = ((s&0xFFFF)<<16) | (a&0xFFFF)
 */

import {
  ReciterError,
  WordStatus,
  packAyahKey,
  packWordKey,
  unpackAyahKey,
  unpackWordKey,
} from './types';

export class HighlightStore {
  /** packed word key → status (1..4); absent = 0 (unread) */
  private _states = new Map<number, number>();
  /** packed word key → errors (only while status is yellow) */
  private _errors = new Map<number, ReciterError[]>();
  /** surah → set of completed ayah numbers (1-based) */
  private _completedAyahs = new Map<number, Set<number>>();
  /** packed ayah key → fast count of highlights in that ayah */
  private _ayahHighlightCounts = new Map<number, number>();

  /* ── Writes ── */

  setWordStatus(
    surah: number,
    ayah: number,
    wordIndex: number,
    status: number,
    errors?: ReciterError[],
  ): void {
    const key = packWordKey(surah, ayah, wordIndex);
    const ayahKey = packAyahKey(surah, ayah);
    const prev = this._states.get(key);
    if (prev == null || prev === 0) {
      this._ayahHighlightCounts.set(ayahKey, (this._ayahHighlightCounts.get(ayahKey) ?? 0) + 1);
    }
    this._states.set(key, status);
    if (errors != null && errors.length > 0 && status === 2) {
      this._errors.set(key, errors);
    } else if (status !== 2 || prev !== 2) {
      this._errors.delete(key);
    }
    // Re-asserting yellow without new error detail keeps the stored detail:
    // absent evidence never erases existing evidence. Detail only clears when
    // the verdict itself changes.
  }

  markGreen(surah: number, ayah: number, wordIndex: number): void {
    this.setWordStatus(surah, ayah, wordIndex, 1);
  }
  markYellow(surah: number, ayah: number, wordIndex: number, errors?: ReciterError[]): void {
    this.setWordStatus(surah, ayah, wordIndex, 2, errors);
  }
  markRed(surah: number, ayah: number, wordIndex: number): void {
    this.setWordStatus(surah, ayah, wordIndex, 3);
  }
  markNeutral(surah: number, ayah: number, wordIndex: number): void {
    this.setWordStatus(surah, ayah, wordIndex, 4);
  }

  markAyahCompleted(surah: number, ayah: number): void {
    let set = this._completedAyahs.get(surah);
    if (!set) {
      set = new Set<number>();
      this._completedAyahs.set(surah, set);
    }
    set.add(ayah);
  }

  /* ── Reads ── */

  getWordStatus(surah: number, ayah: number, wordIndex: number): number {
    return this._states.get(packWordKey(surah, ayah, wordIndex)) ?? 0;
  }
  isGreen(surah: number, ayah: number, wordIndex: number): boolean {
    return this.getWordStatus(surah, ayah, wordIndex) === 1;
  }
  isYellow(surah: number, ayah: number, wordIndex: number): boolean {
    return this.getWordStatus(surah, ayah, wordIndex) === 2;
  }
  isRed(surah: number, ayah: number, wordIndex: number): boolean {
    return this.getWordStatus(surah, ayah, wordIndex) === 3;
  }
  isNeutral(surah: number, ayah: number, wordIndex: number): boolean {
    return this.getWordStatus(surah, ayah, wordIndex) === 4;
  }
  isRead(surah: number, ayah: number, wordIndex: number): boolean {
    return this.getWordStatus(surah, ayah, wordIndex) > 0;
  }

  errorsFor(surah: number, ayah: number, wordIndex: number): ReciterError[] | null {
    if (!this.isYellow(surah, ayah, wordIndex)) return null;
    return this._errors.get(packWordKey(surah, ayah, wordIndex)) ?? null;
  }

  completedAyahsFor(surah: number): Set<number> {
    return this._completedAyahs.get(surah) ?? new Set<number>();
  }

  /** High-speed O(1) check if a specific ayah has any stored highlights. */
  hasAyahHighlights(surah: number, ayah: number): boolean {
    return (this._ayahHighlightCounts.get(packAyahKey(surah, ayah)) ?? 0) > 0;
  }

  get hasHighlights(): boolean {
    return this._states.size > 0;
  }

  /** Natlu `buildSnapshotMap`: radix-16 snapshot map for network synchronization. */
  buildSnapshotMap(): Map<string, number> {
    const map = new Map<string, number>();
    for (const [key, value] of this._states) {
      map.set(key.toString(16), value);
    }
    return map;
  }

  /* ── Clearing (Natlu clearAll / clearSurah / clearAllExceptSurah / clearSurahFromAyah) ── */

  clearAll(): void {
    this._states.clear();
    this._errors.clear();
    this._completedAyahs.clear();
    this._ayahHighlightCounts.clear();
  }

  clearSurah(surah: number): void {
    for (const key of [...this._states.keys()]) {
      if (unpackWordKey(key)[0] === surah) this._states.delete(key);
    }
    for (const key of [...this._errors.keys()]) {
      if (unpackWordKey(key)[0] === surah) this._errors.delete(key);
    }
    this._completedAyahs.delete(surah);
    for (const key of [...this._ayahHighlightCounts.keys()]) {
      if (unpackAyahKey(key)[0] === surah) this._ayahHighlightCounts.delete(key);
    }
  }

  clearAllExceptSurah(keepSurah: number): void {
    for (const key of [...this._states.keys()]) {
      if (unpackWordKey(key)[0] !== keepSurah) this._states.delete(key);
    }
    for (const key of [...this._errors.keys()]) {
      if (unpackWordKey(key)[0] !== keepSurah) this._errors.delete(key);
    }
    for (const s of [...this._completedAyahs.keys()]) {
      if (s !== keepSurah) this._completedAyahs.delete(s);
    }
    for (const key of [...this._ayahHighlightCounts.keys()]) {
      if (unpackAyahKey(key)[0] !== keepSurah) this._ayahHighlightCounts.delete(key);
    }
  }

  clearSurahFromAyah(surah: number, startAyah: number): void {
    const set = this._completedAyahs.get(surah);
    if (set) {
      for (const a of [...set]) {
        if (a >= startAyah) set.delete(a);
      }
    }
    for (const s of [...this._completedAyahs.keys()]) {
      if (s > surah) this._completedAyahs.delete(s);
    }
    for (const key of [...this._states.keys()]) {
      const [s, a] = unpackWordKey(key);
      if (s > surah || (s === surah && a >= startAyah)) this._states.delete(key);
    }
    for (const key of [...this._errors.keys()]) {
      const [s, a] = unpackWordKey(key);
      if (s > surah || (s === surah && a >= startAyah)) this._errors.delete(key);
    }
    for (const key of [...this._ayahHighlightCounts.keys()]) {
      const [s, a] = unpackAyahKey(key);
      if (s > surah || (s === surah && a >= startAyah)) this._ayahHighlightCounts.delete(key);
    }
  }

  /* ── Natlu `_ingestAyah` word-verdict ingestion (sequential assumption) ── */

  /**
   * Port of Natlu `_ingestAyah`: receives one ayah's word verdicts from the
   * engine into the store. Zero-allocation, single source, and "bails on the
   * first unspoken word" — sequential recitation: words after the first
   * unspoken word cannot be spoken yet.
   *
   * `verdicts` returns the engine's status+errors for a word, or null when the
   * engine has no verdict for it (unspoken).
   */
  ingestAyah(
    surah: number,
    ayah: number,
    wordCount: number,
    verdicts: (wordIndex: number) => { status: WordStatus; errors?: ReciterError[] } | null,
  ): void {
    for (let w0 = 0; w0 < wordCount; w0++) {
      const current = this.getWordStatus(surah, ayah, w0);
      if (current === 1) {
        // Already green: check if downgraded to yellow with Tajweed errors
        const v = verdicts(w0);
        if (v && v.status === WordStatus.Yellow) {
          this.markYellow(surah, ayah, w0, v.errors);
        }
        continue;
      }
      if (current !== 0) continue;

      // Word has no verdict yet in store: check engine
      const v = verdicts(w0);
      if (!v) {
        // Sequential recitation: words after the first unspoken word cannot be
        // spoken yet.
        break;
      }
      if (v.status === WordStatus.Green) {
        this.markGreen(surah, ayah, w0);
      } else if (v.status === WordStatus.Yellow) {
        this.markYellow(surah, ayah, w0, v.errors);
      } else if (v.status === WordStatus.Red) {
        this.markRed(surah, ayah, w0);
      } else if (v.status === WordStatus.Neutral) {
        this.markNeutral(surah, ayah, w0);
      } else {
        break;
      }
    }
  }
}

/**
 * Port of Natlu `_ingestEngineState`'s coordinate-advance catch-up rule:
 * "on a forward move within the same surah, ingest every ayah the coordinate
 * passed. The store-first skip keeps verdicts already saved untouched, and
 * only words the package actually gave a verdict for are received."
 */
export function catchUpAyahs(
  last: { surah: number; ayah: number } | null,
  surah: number,
  ayah: number,
  ingestAyah: (surah: number, ayah: number) => void,
): void {
  if (last != null && last.surah === surah && ayah > last.ayah) {
    for (let a = last.ayah; a < ayah; a++) {
      ingestAyah(surah, a);
    }
  }
  ingestAyah(surah, ayah);
}
