/**
 * Port of Natlu `HighlightStore` in `lib/core/highlighting_controller.dart` (commit 95702d4,
 * lines 14‑138): the single source of truth for word verdicts and their tajweed notes.
 * Keys are the packed word keys of `QuranCoordinate`.
 */
import { packAyahKey, packWordKey, unpackAyahKey, unpackWordKey } from './quranCoordinate';
import type { ReciterErrorJson, WordEvaluationVerdict, WordJudged } from './types';

export class HighlightStore {
  private readonly verdicts = new Map<number, WordEvaluationVerdict>();
  private readonly errors = new Map<number, ReciterErrorJson[]>();
  private readonly ayahHighlightCounts = new Map<number, number>();

  /** highlighting_controller.dart:22‑67. Returns whether anything changed. */
  setWordVerdict(
    surah: number,
    ayah: number,
    wordIndex: number,
    verdict: WordEvaluationVerdict | null,
    errors?: ReciterErrorJson[] | null,
  ): boolean {
    if (surah <= 0 || ayah <= 0 || wordIndex < 0) return false;
    const key = packWordKey(surah, ayah, wordIndex);
    const ayahKey = packAyahKey(surah, ayah);
    const prevVerdict = this.verdicts.get(key) ?? null;
    const hadAny = prevVerdict !== null;
    const hasNew = verdict !== null;

    let changed = prevVerdict !== verdict;

    if (!hadAny && hasNew) {
      this.ayahHighlightCounts.set(ayahKey, (this.ayahHighlightCounts.get(ayahKey) ?? 0) + 1);
    } else if (hadAny && !hasNew) {
      const nextCount = (this.ayahHighlightCounts.get(ayahKey) ?? 1) - 1;
      if (nextCount <= 0) this.ayahHighlightCounts.delete(ayahKey);
      else this.ayahHighlightCounts.set(ayahKey, nextCount);
    }

    if (verdict === null) this.verdicts.delete(key);
    else this.verdicts.set(key, verdict);

    if (verdict === 'tajweedWarning') {
      if (errors && errors.length > 0) {
        this.errors.set(key, errors);
        changed = true;
      }
      // Keep previously stored Tajweed error details when verdict remains tajweedWarning and errors is null/empty.
    } else if (this.errors.delete(key)) {
      changed = true;
    }
    return changed;
  }

  // ── Reads ──

  /** highlighting_controller.dart:69‑72 */
  wordVerdict(surah: number, ayah: number, wordIndex: number): WordEvaluationVerdict | null {
    if (surah <= 0 || ayah <= 0 || wordIndex < 0) return null;
    return this.verdicts.get(packWordKey(surah, ayah, wordIndex)) ?? null;
  }

  isYellow(surah: number, ayah: number, wordIndex: number): boolean {
    return this.wordVerdict(surah, ayah, wordIndex) === 'tajweedWarning';
  }

  isRead(surah: number, ayah: number, wordIndex: number): boolean {
    return this.wordVerdict(surah, ayah, wordIndex) !== null;
  }

  /** highlighting_controller.dart:79‑82: only a yellow word keeps its notes. */
  errorsFor(surah: number, ayah: number, wordIndex: number): ReciterErrorJson[] | null {
    if (!this.isYellow(surah, ayah, wordIndex)) return null;
    return this.errors.get(packWordKey(surah, ayah, wordIndex)) ?? null;
  }

  hasAyahHighlights(surah: number, ayah: number): boolean {
    return (this.ayahHighlightCounts.get(packAyahKey(surah, ayah)) ?? 0) > 0;
  }

  /** highlighting_controller.dart:84‑99 */
  judgedWord(key: number): WordJudged | null {
    const verdict = this.verdicts.get(key);
    if (verdict === undefined) return null;
    const { surah, ayah, word0 } = unpackWordKey(key);
    return { surah, ayah, wordInAyah: word0, verdict, tajweedErrors: this.errors.get(key) ?? null, skipReason: null, isUpdate: false };
  }

  /** highlighting_controller.dart:101‑107: the most recently judged words, newest last. */
  judgedWords(max = 4000): WordJudged[] {
    const keys = Array.from(this.verdicts.keys());
    return keys.slice(Math.max(0, keys.length - max))
      .map((key) => this.judgedWord(key))
      .filter((w): w is WordJudged => w !== null);
  }

  // ── Clearing ──

  clearAll(): void {
    this.verdicts.clear();
    this.errors.clear();
    this.ayahHighlightCounts.clear();
  }

  /** highlighting_controller.dart:112‑131: removes the ayahs `isGone` names. True when a word lost its color. */
  clearWhere(isGone: (surah: number, ayah: number) => boolean): boolean {
    const before = this.verdicts.size;
    const isGoneWord = (key: number) => {
      const { surah, ayah } = unpackWordKey(key);
      return isGone(surah, ayah);
    };
    for (const key of Array.from(this.verdicts.keys())) if (isGoneWord(key)) this.verdicts.delete(key);
    for (const key of Array.from(this.errors.keys())) if (isGoneWord(key)) this.errors.delete(key);
    for (const key of Array.from(this.ayahHighlightCounts.keys())) {
      const { surah, ayah } = unpackAyahKey(key);
      if (isGone(surah, ayah)) this.ayahHighlightCounts.delete(key);
    }
    return this.verdicts.size !== before;
  }

  /** highlighting_controller.dart:136‑137: removes `ayah` and everything after it. */
  clearFrom(surah: number, ayah: number): boolean {
    return this.clearWhere((s, a) => s > surah || (s === surah && a >= ayah));
  }
}
