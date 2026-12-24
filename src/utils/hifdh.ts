/**
 * Pure helper utilities for Interactive Hifdh / Memorization Mode.
 * Driven directly by WordEvaluation & WordStatus from src/engine.
 */

import type { AyahVerse } from '../data/quranLoader';
import { WordStatus, type WordEvaluation } from '../engine';
import { formatReciterErrorAr } from './arabicLabels';
import { tokenizeUthmaniAyah } from './uthmaniText';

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
  evaluationsByKey: Record<string, WordEvaluation>;
}): HifdhSessionSummary {
  const { verses, visitedAyahs, revealedKeys, hintedKeys, evaluationsByKey } = params;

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
  for (const key of Object.keys(evaluationsByKey)) {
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
    ...Object.keys(evaluationsByKey),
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
    const ev = evaluationsByKey[key];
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
    } else if (ev?.status === WordStatus.Red) {
      missedCount++;
      const firstErr = ev.errors[0] ? formatReciterErrorAr(ev.errors[0]).titleAr : undefined;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'missed',
        detailAr: firstErr ?? 'موضع للمراجعة أو التخطي',
      });
    } else if (ev?.status === WordStatus.Yellow) {
      warningsCount++;
      recalledWithoutHint++;
      const firstErr = ev.errors[0] ? formatReciterErrorAr(ev.errors[0]).titleAr : undefined;
      reviewItems.push({
        wordKey: key,
        ayah,
        wordIndex,
        text,
        reason: 'warning',
        detailAr: firstErr ?? 'تنبيه تجويد أو تشكيل',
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
