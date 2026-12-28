/**
 * evaluation/phoneticInspector.ts — Calibrated Acoustic Precision Telemetry.
 *
 * Extracts rich, strictly evidence-based acoustic measurements per display word
 * directly from the engine's Viterbi `spans` (20 ms/frame), calibrated `madd`
 * duration ratios, and calibrated `sites` log-likelihood margins.
 *
 * Rules:
 *  - ZERO text matching, ZERO uncalibrated thresholds, ZERO custom model heads.
 *  - When Viterbi spans collapse (`< 0`), telemetry cleanly reports `null` rather
 *    than fabricating durations.
 */

import { mapRefWordToDisplayWordIndex } from '../tracking/liveAligner';
import type {
  CalibrationContext,
  EngineResult,
  MaddPreset,
  SitePreset,
  WordAcousticInsight,
  WordMaddTelemetry,
} from '../core/types';

const VITERBI_FRAME_MS = 20;

export function buildWordAcousticInsights(params: {
  result: EngineResult;
  refWordCount: number;
  displayWordCount: number;
  maddPreset: MaddPreset;
  sitePreset: SitePreset;
  calibrationContext?: CalibrationContext | null;
}): Map<number, WordAcousticInsight> {
  const {
    result,
    refWordCount,
    displayWordCount,
    maddPreset,
    sitePreset,
    calibrationContext,
  } = params;

  const insights = new Map<number, WordAcousticInsight>();
  if (result.path_word.length === 0 || displayWordCount <= 0) {
    return insights;
  }

  const svMedianFrames = result.madd.short_vowel_median_frames;
  const shortVowelBaselineMs =
    svMedianFrames !== null && Number.isFinite(svMedianFrames)
      ? Math.round(svMedianFrames * VITERBI_FRAME_MS)
      : null;

  interface Bucket {
    minFrame: number;
    maxFrame: number;
    hasFrame: boolean;
    alignedPhonemes: number;
    totalPhonemes: number;
    maddTelemetry: WordMaddTelemetry[];
    maxMarginNats: number | null;
  }

  const buckets = new Map<number, Bucket>();
  const ensureBucket = (dispIdx: number): Bucket => {
    let b = buckets.get(dispIdx);
    if (!b) {
      b = {
        minFrame: Infinity,
        maxFrame: -Infinity,
        hasFrame: false,
        alignedPhonemes: 0,
        totalPhonemes: 0,
        maddTelemetry: [],
        maxMarginNats: null,
      };
      buckets.set(dispIdx, b);
    }
    return b;
  };

  for (let i = 0; i < result.path_word.length; i++) {
    const rw = result.path_word[i];
    const dispIdx = mapRefWordToDisplayWordIndex(rw, refWordCount, displayWordCount);
    const b = ensureBucket(dispIdx);
    b.totalPhonemes += 1;

    const span = result.spans[i];
    if (span && span[1] >= 0 && span[2] > span[1]) {
      b.hasFrame = true;
      b.alignedPhonemes += 1;
      if (span[1] < b.minFrame) b.minFrame = span[1];
      if (span[2] > b.maxFrame) b.maxFrame = span[2];
    }
  }

  for (const m of result.madd.items) {
    const rw = result.path_word[m.i] ?? 0;
    const dispIdx = mapRefWordToDisplayWordIndex(rw, refWordCount, displayWordCount);
    const b = ensureBucket(dispIdx);
    const span = result.spans[m.i];
    const frames = span && span[1] >= 0 && span[2] > span[1] ? span[2] - span[1] : 0;
    const durationMs = frames * VITERBI_FRAME_MS;

    b.maddTelemetry.push({
      maddClass: m.class,
      measuredCount: m.count[maddPreset] ?? null,
      allowedCounts: m.scoring,
      ratioToShortVowel: m.ratio !== null ? Math.round(m.ratio * 100) / 100 : null,
      durationMs,
      aaredAtStop: m.aared_at_stop,
      flagged: Boolean(m.flagged[maddPreset]),
    });
  }

  for (const site of result.sites) {
    const cls = site.flagged[sitePreset]?.site_class;
    if (!cls) continue;
    const alt = site.classes[cls];
    if (!alt) continue;
    const dispIdx = mapRefWordToDisplayWordIndex(site.word, refWordCount, displayWordCount);
    const b = ensureBucket(dispIdx);

    const tau = calibrationContext?.sites?.[cls]?.thresholds?.[sitePreset];
    if (typeof tau === 'number' && Number.isFinite(alt.fused)) {
      const margin = Math.round((alt.fused - tau) * 100) / 100;
      if (b.maxMarginNats === null || margin > b.maxMarginNats) {
        b.maxMarginNats = margin;
      }
    }
  }

  for (const [dispIdx, b] of buckets.entries()) {
    const startMs = b.hasFrame ? b.minFrame * VITERBI_FRAME_MS : null;
    const endMs = b.hasFrame ? b.maxFrame * VITERBI_FRAME_MS : null;
    const durationMs =
      startMs !== null && endMs !== null ? Math.max(0, endMs - startMs) : null;

    insights.set(dispIdx, {
      wordStartMs: startMs,
      wordEndMs: endMs,
      durationMs,
      alignedPhonemes: b.alignedPhonemes,
      totalPhonemes: b.totalPhonemes,
      shortVowelBaselineMs,
      maddTelemetry: b.maddTelemetry,
      siteMarginNats: b.maxMarginNats,
    });
  }

  return insights;
}
