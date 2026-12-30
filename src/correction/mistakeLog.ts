/**
 * Port of Natlu `lib/core/mistake_log.dart` (commit 95702d4, lines 10‑93).
 *
 * What went wrong in this take, recited alone, in the order of the Mushaf. A word leaves the
 * log as soon as it is recited correctly. The log is never saved; the next take starts a new one.
 */
import { packWordKey, packAyahKey } from './quranCoordinate';
import { ChangeNotifier, ValueNotifier } from './notifier';
import type { WordEvaluationVerdict, WordJudged } from './types';

/** `Mistake` (mistake_log.dart:10‑27): a word that went wrong, listed once however often it did. */
export class Mistake {
  /** How it went wrong the last time. */
  readonly word: WordJudged;
  readonly times: number;

  constructor(word: WordJudged, times: number) {
    this.word = word;
    this.times = times;
  }

  get errors(): NonNullable<WordJudged['tajweedErrors']> {
    return this.word.tajweedErrors ?? [];
  }

  /** Whether `other` went wrong the same way. With notes on the tajweed it never counts as the same. */
  isLike(other: WordJudged): boolean {
    return (
      this.word.verdict === other.verdict &&
      this.word.skipReason === other.skipReason &&
      this.errors.length === 0 &&
      (other.tajweedErrors ?? []).length === 0
    );
  }
}

/** The application mode the log reads when a correct word arrives (see `add`). */
export type IsTajweedMode = () => boolean;

export class MistakeLog extends ChangeNotifier {
  /** Ordered by packed word key, as the original `SplayTreeMap<int, Mistake>` iterates. */
  private readonly words = new Map<number, Mistake>();

  /** How many there are, for who does not need to know which. */
  readonly count = new ValueNotifier<number>(0);

  constructor(private readonly isTajweedMode: IsTajweedMode) {
    super();
  }

  get isEmpty(): boolean {
    return this.words.size === 0;
  }

  /** mistake_log.dart:46‑47 */
  countOf(kind: WordEvaluationVerdict): number {
    let n = 0;
    for (const mistake of this.ordered()) if (mistake.word.verdict === kind) n += 1;
    return n;
  }

  /** The mistakes of each ayah that has any, or any of `kind` (mistake_log.dart:50‑58). */
  byAyah(kind?: WordEvaluationVerdict): Mistake[][] {
    const ayahs = new Map<number, Mistake[]>();
    for (const mistake of this.ordered()) {
      if (kind !== undefined && mistake.word.verdict !== kind) continue;
      const key = packAyahKey(mistake.word.surah, mistake.word.ayah);
      const list = ayahs.get(key);
      if (list) list.push(mistake);
      else ayahs.set(key, [mistake]);
    }
    return Array.from(ayahs.values());
  }

  /** mistake_log.dart:60‑81 */
  add(word: WordJudged): void {
    const key = packWordKey(word.surah, word.ayah, word.wordInAyah);
    const old = this.words.get(key);
    if (word.verdict === 'correct') {
      if (old === undefined) return;
      // Without tajweed only the word itself was checked.
      if (old.word.verdict === 'tajweedWarning' && !this.isTajweedMode()) return;
      this.words.delete(key);
    } else {
      const isSameTime = word.isUpdate && old !== undefined;
      if (isSameTime && old.isLike(word)) return;
      this.words.set(key, new Mistake(word, (old?.times ?? 0) + (isSameTime ? 0 : 1)));
    }
    this.changed();
  }

  /** mistake_log.dart:83‑87 */
  clear(): void {
    if (this.words.size === 0) return;
    this.words.clear();
    this.changed();
  }

  private ordered(): Mistake[] {
    return Array.from(this.words.keys())
      .sort((a, b) => a - b)
      .map((key) => this.words.get(key) as Mistake);
  }

  private changed(): void {
    this.count.value = this.words.size;
    this.notifyListeners();
  }
}
