/**
 * memory/highlightStore.ts — Flat O(1) bit-packed coordinate store for Quran
 * word highlight states (1: Green, 2: Yellow, 3: Red, 4: Neutral) & errors.
 *
 * Key invariant (Natlu `setWordStatus`):
 *   Re-asserting yellow without new error detail keeps stored detail;
 *   absent evidence never erases existing evidence until verdict changes.
 */

import {
  ReciterError,
  WordStatus,
  packAyahKey,
  packWordKey,
  unpackAyahKey,
  unpackWordKey,
} from '../core/types';

export class HighlightStore {
  private _states = new Map<number, number>();
  private _errors = new Map<number, ReciterError[]>();
  private _completedAyahs = new Map<number, Set<number>>();
  private _ayahHighlightCounts = new Map<number, number>();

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

  deleteWord(surah: number, ayah: number, wordIndex: number): void {
    const key = packWordKey(surah, ayah, wordIndex);
    if (!this._states.has(key)) return;
    this._states.delete(key);
    this._errors.delete(key);
    const ayahKey = packAyahKey(surah, ayah);
    const cnt = this._ayahHighlightCounts.get(ayahKey) ?? 0;
    if (cnt <= 1) this._ayahHighlightCounts.delete(ayahKey);
    else this._ayahHighlightCounts.set(ayahKey, cnt - 1);
  }

  markAyahCompleted(surah: number, ayah: number): void {
    let set = this._completedAyahs.get(surah);
    if (!set) {
      set = new Set<number>();
      this._completedAyahs.set(surah, set);
    }
    set.add(ayah);
  }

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

  hasAyahHighlights(surah: number, ayah: number): boolean {
    return (this._ayahHighlightCounts.get(packAyahKey(surah, ayah)) ?? 0) > 0;
  }

  get hasHighlights(): boolean {
    return this._states.size > 0;
  }

  buildSnapshotMap(): Map<string, number> {
    const map = new Map<string, number>();
    for (const [key, value] of this._states) {
      map.set(key.toString(16), value);
    }
    return map;
  }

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

  clearSurahFromAyah(surah: number, startAyah: number, startWordIndex = 0): void {
    const set = this._completedAyahs.get(surah);
    if (set) {
      for (const a of [...set]) {
        if (a > startAyah || (a === startAyah && startWordIndex === 0)) {
          set.delete(a);
        }
      }
    }
    for (const s of [...this._completedAyahs.keys()]) {
      if (s > surah) this._completedAyahs.delete(s);
    }
    for (const key of [...this._states.keys()]) {
      const [s, a, w] = unpackWordKey(key);
      if (s > surah || (s === surah && (a > startAyah || (a === startAyah && w >= startWordIndex)))) {
        this._states.delete(key);
      }
    }
    for (const key of [...this._errors.keys()]) {
      const [s, a, w] = unpackWordKey(key);
      if (s > surah || (s === surah && (a > startAyah || (a === startAyah && w >= startWordIndex)))) {
        this._errors.delete(key);
      }
    }
    if (startWordIndex === 0) {
      for (const key of [...this._ayahHighlightCounts.keys()]) {
        const [s, a] = unpackAyahKey(key);
        if (s > surah || (s === surah && a >= startAyah)) this._ayahHighlightCounts.delete(key);
      }
    } else {
      // Recompute highlight count for startAyah if cleared partially mid-ayah
      let remaining = 0;
      for (const key of this._states.keys()) {
        const [s, a] = unpackWordKey(key);
        if (s === surah && a === startAyah) remaining++;
      }
      const ayahKey = packAyahKey(surah, startAyah);
      if (remaining > 0) this._ayahHighlightCounts.set(ayahKey, remaining);
      else this._ayahHighlightCounts.delete(ayahKey);
      for (const key of [...this._ayahHighlightCounts.keys()]) {
        const [s, a] = unpackAyahKey(key);
        if (s > surah || (s === surah && a > startAyah)) this._ayahHighlightCounts.delete(key);
      }
    }
  }

  ingestAyah(
    surah: number,
    ayah: number,
    wordCount: number,
    verdicts: (wordIndex: number) => { status: WordStatus; errors?: ReciterError[] } | null,
  ): void {
    for (let w0 = 0; w0 < wordCount; w0++) {
      const current = this.getWordStatus(surah, ayah, w0);
      if (current === 1) {
        const v = verdicts(w0);
        if (v && v.status === WordStatus.Yellow) {
          this.markYellow(surah, ayah, w0, v.errors);
        }
        continue;
      }
      if (current !== 0) continue;

      const v = verdicts(w0);
      if (!v) break;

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
