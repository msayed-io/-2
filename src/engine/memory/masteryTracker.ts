/**
 * memory/masteryTracker.ts — Cross-take session continuity, bit-packed HighlightStore
 * bridge, and prioritized WeakSpotQueue for focused recitation remediation.
 *
 * Unlike single-take ephemeral state, MasteryTracker keeps verified green ayahs and
 * earlier words inside the active surah across sequential retakes ("Retry from word X"
 * or advancing ayah-by-ayah), while cleanly invalidating only the re-recited forward range.
 */

import { HighlightStore } from './highlightStore';
import {
  WordStatus,
  type AyahFeedbackSummary,
  type MasterySummary,
  type WeakSpotItem,
  type WordFeedbackItem,
} from '../core/types';

export interface WordFeedbackCollection {
  byWordKey: Record<string, WordFeedbackItem>;
  byAyah: Record<number, AyahFeedbackSummary>;
  matchedCount: number;
  warningCount: number;
  missedCount: number;
}

export class MasteryTracker {
  readonly store: HighlightStore;

  private activeSurah = 0;
  private wordsByKey = new Map<string, WordFeedbackItem>();
  private ayahsByNum = new Map<number, AyahFeedbackSummary>();

  constructor(store?: HighlightStore) {
    this.store = store ?? new HighlightStore();
  }

  /**
   * Prepare for a new take starting at `(surah, startAyah, startWordIndex)`.
   * Switching surah resets prior surah state; staying within the same surah
   * preserves earlier verified ayahs and earlier words before `startWordIndex`!
   */
  beginTakeAt(surah: number, startAyah: number, startWordIndex = 0): void {
    if (this.activeSurah !== surah) {
      this.activeSurah = surah;
      this.store.clearAllExceptSurah(surah);
      this.wordsByKey.clear();
      this.ayahsByNum.clear();
      return;
    }

    this.store.clearSurahFromAyah(surah, startAyah, startWordIndex);

    for (const [k, item] of [...this.wordsByKey.entries()]) {
      if (item.ayah > startAyah || (item.ayah === startAyah && item.displayWordIndex >= startWordIndex)) {
        this.wordsByKey.delete(k);
      }
    }

    for (const a of [...this.ayahsByNum.keys()]) {
      if (a > startAyah) {
        this.ayahsByNum.delete(a);
      } else if (a === startAyah) {
        if (startWordIndex === 0) {
          this.ayahsByNum.delete(a);
        } else {
          // Keep preserved prefix words of startAyah only
          const prevAyah = this.ayahsByNum.get(a);
          if (prevAyah) {
            const kept: Record<string, WordFeedbackItem> = {};
            let matchedCount = 0;
            let warningCount = 0;
            let missedCount = 0;
            for (const [wk, item] of Object.entries(prevAyah.words)) {
              if (item.displayWordIndex < startWordIndex) {
                kept[wk] = item;
                if (item.status === 'matched') matchedCount++;
                else if (item.status === 'warning') warningCount++;
                else missedCount++;
              }
            }
            if (Object.keys(kept).length > 0) {
              this.ayahsByNum.set(a, {
                ...prevAyah,
                words: kept,
                matchedCount,
                warningCount,
                missedCount,
              });
            } else {
              this.ayahsByNum.delete(a);
            }
          }
        }
      }
    }
  }

  /**
   * Merge one ayah's evaluated summary into both `HighlightStore` and session mastery maps.
   * Respects partial mid-ayah retries (merges newly evaluated words over preserved prefix words)
   * and skips keys dismissed by the reciter.
   */
  ingestAyahFeedback(
    surah: number,
    summary: AyahFeedbackSummary,
    dismissedKeys: ReadonlySet<string>,
  ): void {
    if (this.activeSurah !== surah) {
      this.beginTakeAt(surah, summary.ayah, 0);
    }

    const existingSummary = this.ayahsByNum.get(summary.ayah);
    const mergedWords: Record<string, WordFeedbackItem> = existingSummary
      ? { ...existingSummary.words }
      : {};

    for (const [wKey, item] of Object.entries(summary.words)) {
      if (dismissedKeys.has(wKey)) {
        delete mergedWords[wKey];
        this.wordsByKey.delete(wKey);
        this.store.deleteWord(surah, item.ayah, item.displayWordIndex);
        continue;
      }

      mergedWords[wKey] = item;
      this.wordsByKey.set(wKey, item);

      if (item.status === 'matched') {
        this.store.setWordStatus(surah, item.ayah, item.displayWordIndex, WordStatus.Green);
      } else if (item.status === 'warning') {
        this.store.setWordStatus(surah, item.ayah, item.displayWordIndex, WordStatus.Yellow);
      } else {
        this.store.setWordStatus(surah, item.ayah, item.displayWordIndex, WordStatus.Red);
      }
    }

    let matchedCount = 0;
    let warningCount = 0;
    let missedCount = 0;
    for (const item of Object.values(mergedWords)) {
      if (item.status === 'matched') matchedCount++;
      else if (item.status === 'warning') warningCount++;
      else missedCount++;
    }

    this.ayahsByNum.set(summary.ayah, {
      ...summary,
      words: mergedWords,
      matchedCount,
      warningCount,
      missedCount,
    });

    if (missedCount === 0 && Object.keys(mergedWords).length > 0) {
      this.store.markAyahCompleted(surah, summary.ayah);
    }
  }

  dismissWord(surah: number, wordKey: string): void {
    const existing = this.wordsByKey.get(wordKey);
    if (existing) {
      this.store.deleteWord(surah, existing.ayah, existing.displayWordIndex);
      this.wordsByKey.delete(wordKey);
      const ayahSummary = this.ayahsByNum.get(existing.ayah);
      if (ayahSummary) {
        const nextWords = { ...ayahSummary.words };
        delete nextWords[wordKey];
        let matchedCount = 0;
        let warningCount = 0;
        let missedCount = 0;
        for (const item of Object.values(nextWords)) {
          if (item.status === 'matched') matchedCount++;
          else if (item.status === 'warning') warningCount++;
          else missedCount++;
        }
        this.ayahsByNum.set(existing.ayah, {
          ...ayahSummary,
          words: nextWords,
          matchedCount,
          warningCount,
          missedCount,
        });
      }
    } else {
      const [aStr, wStr] = wordKey.split(':');
      const a = Number(aStr);
      const w = Number(wStr);
      if (Number.isFinite(a) && Number.isFinite(w)) {
        this.store.deleteWord(surah, a, w);
      }
    }
  }

  clearSurah(surah?: number): void {
    if (surah != null) this.store.clearSurah(surah);
    else this.store.clearAll();
    this.wordsByKey.clear();
    this.ayahsByNum.clear();
  }

  clearAll(): void {
    this.activeSurah = 0;
    this.store.clearAll();
    this.wordsByKey.clear();
    this.ayahsByNum.clear();
  }

  getFeedbackCollection(): WordFeedbackCollection {
    const byWordKey: Record<string, WordFeedbackItem> = {};
    const byAyah: Record<number, AyahFeedbackSummary> = {};
    let matchedCount = 0;
    let warningCount = 0;
    let missedCount = 0;

    for (const [k, v] of this.wordsByKey.entries()) {
      byWordKey[k] = v;
      if (v.status === 'matched') matchedCount++;
      else if (v.status === 'warning') warningCount++;
      else missedCount++;
    }

    for (const [a, sum] of this.ayahsByNum.entries()) {
      byAyah[a] = sum;
    }

    return { byWordKey, byAyah, matchedCount, warningCount, missedCount };
  }

  getMasterySummary(surah: number): MasterySummary {
    const coll = this.getFeedbackCollection();
    const weakSpots: WeakSpotItem[] = [];

    for (const item of this.wordsByKey.values()) {
      if (item.status === 'matched') continue;
      const primary = item.notes[0];
      weakSpots.push({
        wordKey: item.wordKey,
        surah,
        ayah: item.ayah,
        displayWordIndex: item.displayWordIndex,
        severity: item.status === 'missed' ? 'missed' : 'warning',
        primaryTitleAr: primary?.titleAr ?? 'موضع للمراجعة',
        primaryDetailAr: primary?.detailAr ?? '',
        ruleCategory: primary?.ruleCategory,
        durationMs: item.acousticInsight?.durationMs ?? null,
      });
    }

    // Prioritize missed omissions/letters first, then ascending Mushaf order
    weakSpots.sort((a, b) => {
      if (a.severity !== b.severity) {
        return a.severity === 'missed' ? -1 : 1;
      }
      if (a.ayah !== b.ayah) return a.ayah - b.ayah;
      return a.displayWordIndex - b.displayWordIndex;
    });

    const completedAyahs = Array.from(this.store.completedAyahsFor(surah)).sort((a, b) => a - b);

    return {
      surah,
      reviewedWords: coll.matchedCount + coll.warningCount + coll.missedCount,
      matchedWords: coll.matchedCount,
      warningWords: coll.warningCount,
      missedWords: coll.missedCount,
      completedAyahs,
      weakSpots,
    };
  }
}
