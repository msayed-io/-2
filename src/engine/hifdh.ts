/**
 * Pure helper utilities for Interactive Hifdh / Memorization Mode.
 * Computes pause prompt visibility and builds concise post-session summary metrics.
 */

import type { AyahVerse } from '../data/quranLoader';
import { tokenizeUthmaniAyah } from './liveAligner';
import type { WordFeedbackItem } from './wordFeedback';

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
  recalledWithoutHint: number;
  hintsCount: number;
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
  verses: AyahVerse[];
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
  verses: AyahVerse[];
  visitedAyahs: number[];
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  wordFeedbackByKey: Record<string, WordFeedbackItem>;
}): HifdhSessionSummary {
  const { verses, visitedAyahs, revealedKeys, hintedKeys, wordFeedbackByKey } = params;

  const wordTextMap = new Map<string, string>();
  const touchedAyahs = new Set<number>(visitedAyahs);

  for (const key of revealedKeys) {
    const ayahNum = Number(key.split(':')[0]);
    if (Number.isFinite(ayahNum)) touchedAyahs.add(ayahNum);
  }
  for (const key of hintedKeys) {
    const ayahNum = Number(key.split(':')[0]);
    if (Number.isFinite(ayahNum)) touchedAyahs.add(ayahNum);
  }
  for (const key of Object.keys(wordFeedbackByKey)) {
    const ayahNum = Number(key.split(':')[0]);
    if (Number.isFinite(ayahNum)) touchedAyahs.add(ayahNum);
  }

  for (const v of verses) {
    if (!touchedAyahs.has(v.ayah)) continue;
    const parsed = tokenizeUthmaniAyah(v.text);
    for (const tok of parsed.tokens) {
      if (tok.kind === 'word' && tok.wordIndex !== null) {
        wordTextMap.set(`${v.ayah}:${tok.wordIndex}`, tok.text);
      }
    }
  }

  const allEvaluatedKeys = new Set<string>([
    ...revealedKeys,
    ...hintedKeys,
    ...Object.keys(wordFeedbackByKey),
  ]);

  let hintsCount = 0;
  let warningsCount = 0;
  let missedCount = 0;
  let recalledWithoutHint = 0;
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
    } else if (fb?.status === 'missed') {
      missedCount++;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'missed',
        detailAr: fb.notes[0]?.titleAr ?? 'موضع للمراجعة أو التخطي',
      });
    } else if (fb?.status === 'warning') {
      warningsCount++;
      recalledWithoutHint++;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'warning',
        detailAr: fb.notes[0]?.titleAr ?? 'تنبيه تجويد أو تشكيل',
      });
    } else {
      recalledWithoutHint++;
    }
  }

  const totalEvaluatedWords = allEvaluatedKeys.size;
  const accuracyPct =
    totalEvaluatedWords === 0
      ? 0
      : Math.round((recalledWithoutHint / totalEvaluatedWords) * 100);

  return {
    ayahsRecited: touchedAyahs.size,
    totalEvaluatedWords,
    recalledWithoutHint,
    hintsCount,
    warningsCount: warningsCount + missedCount,
    accuracyPct,
    reviewItems,
  };
}
