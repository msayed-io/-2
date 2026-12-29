/**
 * memory/hifdh.ts — Pure helper utilities for Interactive Hifdh / Memorization Mode.
 */

import { tokenizeUthmaniAyah } from '../tracking/liveAligner';
import type { WordFeedbackItem } from '../core/types';

export interface HifdhVerseLike {
  ayah: number;
  key: string;
  text: string;
}

export interface HifdhReviewItem {
  wordKey: string;
  ayah: number;
  wordIndex: number;
  text: string;
  reason: 'hint' | 'warning' | 'missed';
  detailAr?: string;
}

export interface HifdhSessionSummary {
  ayahsRecited: number;
  totalEvaluatedWords: number;
  matchedCount: number;
  recalledWithoutHint: number;
  hintsCount: number;
  tajweedWarningsCount: number;
  missedCount: number;
  /** Legacy combined alert count (tajweed warnings + missed/skipped words). */
  warningsCount: number;
  accuracyPct: number;
  reviewItems: HifdhReviewItem[];
}

export const PAUSE_PROMPT_MS = 3500;

export function shouldShowPausePrompt(params: {
  hifdhMode: boolean;
  listening: boolean;
  lastActivityAtMs: number;
  nowMs: number;
  thresholdMs?: number;
}): boolean {
  const { hifdhMode, listening, lastActivityAtMs, nowMs, thresholdMs = PAUSE_PROMPT_MS } = params;
  if (!hifdhMode || !listening || lastActivityAtMs <= 0) return false;
  return nowMs - lastActivityAtMs >= thresholdMs;
}

export function findNextHiddenWordKey(params: {
  verses: HifdhVerseLike[];
  startAyah: number;
  activeAyah: number;
  activeWordIndex: number;
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  hiddenAnchorAyahs: ReadonlySet<number>;
}): string | null {
  const {
    verses,
    startAyah,
    activeAyah,
    activeWordIndex,
    revealedKeys,
    hintedKeys,
    hiddenAnchorAyahs,
  } = params;

  const anchorAyah = activeAyah >= startAyah ? activeAyah : startAyah;
  for (const v of verses) {
    if (v.ayah < anchorAyah) continue;
    const parsed = tokenizeUthmaniAyah(v.text);
    for (const tok of parsed.tokens) {
      if (tok.kind !== 'word' || tok.wordIndex === null) continue;
      if (v.ayah === anchorAyah && tok.wordIndex < activeWordIndex) continue;
      const isAnchorFirst = tok.wordIndex === 0 && !hiddenAnchorAyahs.has(v.ayah);
      const wKey = `${v.ayah}:${tok.wordIndex}`;
      if (!isAnchorFirst && !revealedKeys.has(wKey) && !hintedKeys.has(wKey)) {
        return wKey;
      }
    }
  }
  return null;
}

export function buildHifdhSummary(params: {
  verses: HifdhVerseLike[];
  visitedAyahs: number[];
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  wordFeedbackByKey: Record<string, WordFeedbackItem>;
}): HifdhSessionSummary {
  const { verses, visitedAyahs, revealedKeys, hintedKeys, wordFeedbackByKey } = params;

  const wordTextMap = new Map<string, string>();
  const wordsByAyah = new Map<number, number[]>();
  const touchedAyahs = new Set<number>(visitedAyahs);

  const registerKey = (key: string) => {
    const ayahNum = Number(key.split(':')[0]);
    if (Number.isFinite(ayahNum) && ayahNum > 0) touchedAyahs.add(ayahNum);
  };
  for (const key of revealedKeys) registerKey(key);
  for (const key of hintedKeys) registerKey(key);
  for (const key of Object.keys(wordFeedbackByKey)) registerKey(key);

  for (const v of verses) {
    if (!touchedAyahs.has(v.ayah)) continue;
    const parsed = tokenizeUthmaniAyah(v.text);
    const idxs: number[] = [];
    for (const tok of parsed.tokens) {
      if (tok.kind === 'word' && tok.wordIndex !== null) {
        wordTextMap.set(`${v.ayah}:${tok.wordIndex}`, tok.text);
        idxs.push(tok.wordIndex);
      }
    }
    wordsByAyah.set(v.ayah, idxs);
  }

  // Gather every explicitly known word coordinate first
  const allEvaluatedKeys = new Set<string>([
    ...revealedKeys,
    ...hintedKeys,
    ...Object.keys(wordFeedbackByKey),
  ]);

  // Determine the furthest ayah & word reached so we penalize skipped words
  // *inside* the recited span without unfairly counting untouched trailing ayahs
  // or the unread tail of the final ayah if the reciter stopped manually.
  let maxTouchedAyah = -1;
  const maxWordInAyah = new Map<number, number>();
  for (const key of allEvaluatedKeys) {
    const [aStr, wStr] = key.split(':');
    const a = Number(aStr);
    const w = Number(wStr);
    if (!Number.isFinite(a) || !Number.isFinite(w)) continue;
    if (a > maxTouchedAyah) maxTouchedAyah = a;
    const prev = maxWordInAyah.get(a) ?? -1;
    if (w > prev) maxWordInAyah.set(a, w);
  }

  // Include every skipped/unrecited word gap inside completed earlier ayahs
  // and up through the furthest word reached in the final ayah.
  const skippedGapKeys = new Set<string>();
  for (const a of Array.from(touchedAyahs).sort((x, y) => x - y)) {
    const wordIndices = wordsByAyah.get(a);
    if (!wordIndices || wordIndices.length === 0) continue;
    const furthestInThisAyah =
      a < maxTouchedAyah
        ? wordIndices[wordIndices.length - 1]
        : (maxWordInAyah.get(a) ?? -1);
    if (furthestInThisAyah < 0) continue;

    for (const wIdx of wordIndices) {
      if (wIdx > furthestInThisAyah) break;
      const key = `${a}:${wIdx}`;
      if (!allEvaluatedKeys.has(key)) {
        allEvaluatedKeys.add(key);
        skippedGapKeys.add(key);
      }
    }
  }

  let matchedCount = 0;
  let hintsCount = 0;
  let tajweedWarningsCount = 0;
  let missedCount = 0;
  let recalledWithoutHint = 0;
  let weightedScore = 0;
  const reviewItems: HifdhReviewItem[] = [];

  const sortedKeys = Array.from(allEvaluatedKeys).sort((a, b) => {
    const [a1, w1] = a.split(':').map(Number);
    const [a2, w2] = b.split(':').map(Number);
    return a1 !== a2 ? a1 - a2 : w1 - w2;
  });

  for (const key of sortedKeys) {
    const [ayahStr, wordStr] = key.split(':');
    const ayah = Number(ayahStr);
    const wordIndex = Number(wordStr);
    const text = wordTextMap.get(key) ?? '';
    const fb = wordFeedbackByKey[key];
    const isHinted = hintedKeys.has(key);
    const isSkippedGap = skippedGapKeys.has(key);

    if (isHinted) {
      hintsCount++;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'hint',
        detailAr: 'كُشفت عبر تلميح يدوي',
      });
    } else if (isSkippedGap || fb?.status === 'missed') {
      missedCount++;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'missed',
        detailAr: isSkippedGap
          ? 'تخطي أو نسيان الكلمة'
          : (fb?.notes[0]?.titleAr ?? 'موضع للمراجعة أو التخطي'),
      });
    } else if (fb?.status === 'warning') {
      // Recalled without a hint, but calibrated evaluation flagged a harakat/tajweed slip:
      // award partial credit (0.5) so mistakes genuinely lower the strict final grade.
      tajweedWarningsCount++;
      recalledWithoutHint++;
      weightedScore += 0.5;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'warning',
        detailAr: fb.notes[0]?.titleAr ?? 'تنبيه تجويد أو تشكيل',
      });
    } else {
      matchedCount++;
      recalledWithoutHint++;
      weightedScore += 1;
    }
  }

  const totalEvaluatedWords = allEvaluatedKeys.size;
  const accuracyPct =
    totalEvaluatedWords === 0
      ? 0
      : Math.round((weightedScore / totalEvaluatedWords) * 100);

  return {
    ayahsRecited: touchedAyahs.size,
    totalEvaluatedWords,
    matchedCount,
    recalledWithoutHint,
    hintsCount,
    tajweedWarningsCount,
    missedCount,
    warningsCount: tajweedWarningsCount + missedCount,
    accuracyPct,
    reviewItems,
  };
}
