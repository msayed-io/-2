/**
 * Maps calibrated Quran Lab EngineResult (from `evaluateTake`) into per-word
 * educational statuses for the Mushaf UI and official `RecitedOutcome` summaries.
 *
 * Strictly reflects calibrated `sites`, `madd`, `qalqalah`, `gemination`, and
 * `viterbiSpans` outputs — never raw text diffs or uncalibrated thresholds.
 */

import type { RecitedOutcome, TajweedHeads } from '@quran-lab/tajweedformer';
import { mapRefWordToDisplayWordIndex } from './liveAligner';
import {
  MADD_CLASS_LABELS_AR,
  SITE_CLASS_LABELS_AR,
  toArabicIndic,
} from './labelsAr';
import type {
  EngineHeads,
  EngineResult,
  HeadTensor,
  MaddPreset,
  SiteClass,
  SitePreset,
  WordPreset,
} from './types';

export type WordVisualStatus = 'matched' | 'warning' | 'missed';

export interface WordFeedbackNote {
  kind: 'tajweed' | 'harakat' | 'letter' | 'omitted';
  titleAr: string;
  detailAr: string;
  ruleCategory?: 'madd' | 'qalqalah' | 'shadda';
  ruleId?: string;
  unverified: boolean;
}

export interface WordFeedbackItem {
  wordKey: string;
  ayah: number;
  displayWordIndex: number;
  status: WordVisualStatus;
  notes: WordFeedbackNote[];
}

export interface AyahFeedbackSummary {
  ayah: number;
  words: Record<string, WordFeedbackItem>;
  matchedCount: number;
  warningCount: number;
  missedCount: number;
  outcome: RecitedOutcome;
}

const SEVERE_SITE_CLASSES = new Set<SiteClass>(['cons_sub', 'cons_del']);

export function mapSitePresetToMaddPreset(preset: SitePreset): MaddPreset {
  return preset === 'strict' ? 'strict' : 'balanced';
}

export function mapSitePresetToWordPreset(preset: SitePreset): WordPreset {
  if (preset === 'strict') return 'strict';
  if (preset === 'balanced') return 'general';
  return 'beginner';
}

export function summarizeAyahFeedback(params: {
  ayah: number;
  refWordCount: number;
  displayWordCount: number;
  result: EngineResult;
  preset: SitePreset;
  calibrationStatus: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
    word?: string;
  };
  /** When false (user stopped mid-ayah), trailing unrecited words are left unflagged. */
  isCompleteAyah?: boolean;
}): AyahFeedbackSummary {
  const {
    ayah,
    refWordCount,
    displayWordCount,
    result,
    preset,
    calibrationStatus,
    isCompleteAyah = true,
  } = params;
  const maddPreset = mapSitePresetToMaddPreset(preset);
  const wordPreset = mapSitePresetToWordPreset(preset);

  const notesByDisplayWord = new Map<number, WordFeedbackNote[]>();
  const severityByDisplayWord = new Map<number, WordVisualStatus>();
  const framesByRefWord = new Map<number, number>();

  for (let i = 0; i < result.path_word.length; i++) {
    const rw = result.path_word[i];
    const span = result.spans[i];
    const len = span && span[1] >= 0 && span[2] > span[1] ? span[2] - span[1] : 0;
    framesByRefWord.set(rw, (framesByRefWord.get(rw) ?? 0) + len);
  }

  const pushNote = (
    refWordIdx: number,
    severity: WordVisualStatus,
    note: WordFeedbackNote,
  ) => {
    const dispIdx = mapRefWordToDisplayWordIndex(refWordIdx, refWordCount, displayWordCount);
    const list = notesByDisplayWord.get(dispIdx) ?? [];
    list.push(note);
    notesByDisplayWord.set(dispIdx, list);

    const prev = severityByDisplayWord.get(dispIdx);
    if (severity === 'missed' || prev !== 'missed') {
      if (severity !== 'matched') {
        severityByDisplayWord.set(dispIdx, severity);
      }
    }
  };

  const ruleIds = new Set<string>();
  let totalMistakes = 0;

  // 1. Sites (consonants, vowels/harakat, length swaps)
  for (const s of result.sites) {
    const cls = s.flagged[preset]?.site_class;
    if (!cls) continue;
    totalMistakes++;
    ruleIds.add(cls);
    const isSevere = SEVERE_SITE_CLASSES.has(cls);
    const detail = s.classes[cls];
    const status = calibrationStatus.sites[cls];
    pushNote(s.word, isSevere ? 'missed' : 'warning', {
      kind: isSevere ? 'letter' : 'harakat',
      titleAr: SITE_CLASS_LABELS_AR[cls],
      detailAr: detail
        ? `تقرأ النتيجة المعايرة موضعاً يحتاج مراجعة (${SITE_CLASS_LABELS_AR[cls]} · قراءة النموذج: ${detail.label}).`
        : `تقرأ النتيجة المعايرة احتمال وجود ${SITE_CLASS_LABELS_AR[cls]}.`,
      unverified: status !== 'validated',
    });
  }

  // 2. Madd (lengthening)
  for (const m of result.madd.items) {
    if (!m.flagged[maddPreset]) continue;
    totalMistakes++;
    ruleIds.add('madd');
    const refWord = result.path_word[m.i] ?? 0;
    const measuredCount = m.count[maddPreset];
    const allowedText = m.scoring.map(toArabicIndic).join(' أو ');
    pushNote(refWord, 'warning', {
      kind: 'tajweed',
      titleAr: `مقدار ${MADD_CLASS_LABELS_AR[m.class]}`,
      detailAr: `قُدِّر مقدار المد بنحو ${measuredCount !== null ? toArabicIndic(measuredCount) : '—'} حركات (النسبة ${m.ratio !== null ? m.ratio.toFixed(2) : '—'}) بينما المعتاد هنا ${allowedText} حركات.`,
      ruleCategory: 'madd',
      unverified: calibrationStatus.madd !== 'validated',
    });
  }

  // 3. Qalqalah
  for (const q of result.qalqalah) {
    if (!q.flagged[maddPreset]) continue;
    totalMistakes++;
    ruleIds.add('qalqalah');
    const refWord = result.path_word[q.i] ?? 0;
    pushNote(refWord, 'warning', {
      kind: 'tajweed',
      titleAr: 'وضوح القلقلة',
      detailAr: 'لم يظهر نبض القلقلة بوضوح كافٍ عند سكون الحرف في القراءة الآلية لهذه المحاولة.',
      ruleCategory: 'qalqalah',
      unverified: calibrationStatus.qalqalah !== 'validated',
    });
  }

  // 4. Gemination (Shadda)
  for (const g of result.gemination) {
    if (!g.flagged[maddPreset]) continue;
    totalMistakes++;
    ruleIds.add('gemination');
    const refWord = result.path_word[g.i] ?? 0;
    pushNote(refWord, 'warning', {
      kind: 'tajweed',
      titleAr: 'تمكين الشدّة (التشديد)',
      detailAr: 'تشير القراءة المعايرة إلى ضعف زمن التشديد للحرف المشدد في هذه الكلمة.',
      ruleCategory: 'shadda',
      unverified: calibrationStatus.gemination !== 'validated',
    });
  }

  // 5. Per-word readout (if provided by calibration)
  if (result.words) {
    for (const w of result.words) {
      if (!w.flagged[wordPreset]) continue;
      const dispIdx = mapRefWordToDisplayWordIndex(w.word, refWordCount, displayWordCount);
      if (!notesByDisplayWord.has(dispIdx)) {
        totalMistakes++;
        ruleIds.add(w.class);
        pushNote(
          w.word,
          SEVERE_SITE_CLASSES.has(w.class) ? 'missed' : 'warning',
          {
            kind: SEVERE_SITE_CLASSES.has(w.class) ? 'letter' : 'harakat',
            titleAr: SITE_CLASS_LABELS_AR[w.class],
            detailAr: `سجّل تقييم الكلمة المعاير ملاحظة (${SITE_CLASS_LABELS_AR[w.class]} · ${w.label}).`,
            unverified: false,
          },
        );
      }
    }
  }

  // 6. Check words with zero aligned frames on Viterbi timing.
  // Skip completely on silent takes (zero aligned words), and only flag trailing
  // zero-frame words when the reciter actually finished the ayah (avoids false reds
  // when stopping mid-ayah or pausing to breathe).
  let lastAlignedRefWord = -1;
  let alignedWordCount = 0;
  for (let rw = 0; rw < refWordCount; rw++) {
    if ((framesByRefWord.get(rw) ?? 0) > 0) {
      lastAlignedRefWord = rw;
      alignedWordCount++;
    }
  }

  const trailingUnrecited = new Set<number>();
  if (alignedWordCount > 0) {
    for (let rw = 0; rw < refWordCount; rw++) {
      const frames = framesByRefWord.get(rw) ?? 0;
      const dispIdx = mapRefWordToDisplayWordIndex(rw, refWordCount, displayWordCount);
      if (frames === 0 && !severityByDisplayWord.has(dispIdx)) {
        if (!isCompleteAyah && rw > lastAlignedRefWord) {
          trailingUnrecited.add(dispIdx);
          continue;
        }
        totalMistakes++;
        pushNote(rw, 'missed', {
          kind: 'omitted',
          titleAr: 'لم يُسمع نطق الكلمة بوضوح',
          detailAr: 'لم ترتبط إطارات صوتية واضحة بهذه الكلمة في التسجيل؛ يمكنك تخطيها أو إعادة قراءة الآية.',
          unverified: false,
        });
      }
    }
  }

  const words: Record<string, WordFeedbackItem> = {};
  let matchedCount = 0;
  let warningCount = 0;
  let missedCount = 0;

  for (let d = 0; d < displayWordCount; d++) {
    if (alignedWordCount === 0 || trailingUnrecited.has(d)) {
      continue;
    }
    const status = severityByDisplayWord.get(d) ?? 'matched';
    const notes = notesByDisplayWord.get(d) ?? [];
    const wordKey = `${ayah}:${d}`;
    words[wordKey] = {
      wordKey,
      ayah,
      displayWordIndex: d,
      status,
      notes,
    };
    if (status === 'matched') matchedCount++;
    else if (status === 'warning') warningCount++;
    else missedCount++;
  }

  const outcome: RecitedOutcome =
    totalMistakes === 0
      ? { correct: true }
      : {
          correct: false,
          mistakes: totalMistakes,
          rules: Array.from(ruleIds),
        };

  return {
    ayah,
    words,
    matchedCount,
    warningCount,
    missedCount,
    outcome,
  };
}

function sliceTensorByMs(
  head: { frames: number; classes: number; values: Float32Array; frameMs: number },
  startMs: number,
  endMs: number,
): HeadTensor {
  const stepMs = head.frameMs > 0 ? head.frameMs : 40;
  const fStart = Math.max(0, Math.min(head.frames - 1, Math.floor(startMs / stepMs)));
  const fEnd = Math.max(fStart + 1, Math.min(head.frames, Math.ceil(endMs / stepMs)));
  const count = fEnd - fStart;
  const sliced = head.values.subarray(fStart * head.classes, fEnd * head.classes);
  return {
    frames: count,
    classes: head.classes,
    values: sliced,
  };
}

/**
 * Extract full or time-bounded EngineHeads from `session.finish()`.
 * When a take spans one ayah, preserves exact full-tensor bounds (bit-exact with engine vectors).
 */
export function extractEngineHeadsWindow(
  heads: TajweedHeads,
  windowMs?: { startMs: number; endMs: number },
): EngineHeads | null {
  const lp = heads.get('log_probs');
  const i1 = heads.get('inter1_log_probs');
  const tl = heads.get('timing_log_probs');
  const aq = heads.get('attr_qalqalah');
  const gm = heads.get('gem');
  if (!lp || !i1 || !tl || !aq || !gm) return null;

  if (!windowMs) {
    return {
      log_probs: { frames: lp.frames, classes: lp.classes, values: lp.values },
      inter1_log_probs: { frames: i1.frames, classes: i1.classes, values: i1.values },
      timing_log_probs: { frames: tl.frames, classes: tl.classes, values: tl.values },
      attr_qalqalah: { frames: aq.frames, classes: aq.classes, values: aq.values },
      gem: { frames: gm.frames, classes: gm.classes, values: gm.values },
    };
  }

  const paddedStart = Math.max(0, windowMs.startMs - 160);
  const paddedEnd = windowMs.endMs + 200;
  return {
    log_probs: sliceTensorByMs(lp, paddedStart, paddedEnd),
    inter1_log_probs: sliceTensorByMs(i1, paddedStart, paddedEnd),
    timing_log_probs: sliceTensorByMs(tl, paddedStart, paddedEnd),
    attr_qalqalah: sliceTensorByMs(aq, paddedStart, paddedEnd),
    gem: sliceTensorByMs(gm, paddedStart, paddedEnd),
  };
}
