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
  describeRawLabelTokenAr,
  describeUnitAr,
  MADD_CLASS_LABELS_AR,
  SITE_CLASS_LABELS_AR,
  toArabicIndic,
} from './labelsAr';
import type {
  AlternativeResult,
  EngineHeads,
  EngineResult,
  HeadTensor,
  MaddPreset,
  SiteClass,
  SitePreset,
  SiteResult,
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

function formatSiteDiagnosisAr(
  site: SiteResult,
  cls: SiteClass,
  detail: AlternativeResult | undefined,
  tokenName?: (id: number) => string | null,
): { titleAr: string; detailAr: string } {
  const baseConsId = site.window[0];
  const baseConsName = describeUnitAr(baseConsId, tokenName?.(baseConsId) ?? null);
  const alt = detail?.alternative ?? [];
  const win = site.window;

  if (cls === 'cons_sub') {
    const expectedId = win[0];
    const heardId = alt[0];
    const exp = describeUnitAr(expectedId, tokenName?.(expectedId) ?? null);
    const hrd =
      typeof heardId === 'number'
        ? describeUnitAr(heardId, tokenName?.(heardId) ?? null)
        : describeRawLabelTokenAr(detail?.label.split(':')[1] ?? '');
    return {
      titleAr: `إبدال حرف (${exp.bare} ← ${hrd.bare})`,
      detailAr: `الموضع في الآية هو «${exp.full}»، بينما ظهر في التلاوة أقرب إلى «${hrd.full}».`,
    };
  }

  if (cls === 'cons_del') {
    return {
      titleAr: `خفاء أو نقص حرف (${baseConsName.bare})`,
      detailAr: `لم يظهر صوت «${baseConsName.full}» بوضوح كافٍ في هذا الموضع من الكلمة.`,
    };
  }

  if (cls === 'vowel_sub') {
    const expVowelId = win.length > 1 ? win[1] : win[0];
    const hrdVowelId = alt.length > 1 ? alt[1] : alt[0];
    const expV = describeUnitAr(expVowelId, tokenName?.(expVowelId) ?? null);
    const hrdV =
      typeof hrdVowelId === 'number'
        ? describeUnitAr(hrdVowelId, tokenName?.(hrdVowelId) ?? null)
        : describeRawLabelTokenAr(detail?.label.split(':')[1] ?? '');
    return {
      titleAr: `تبديل الحركة على ${baseConsName.full} (${expV.bare} ← ${hrdV.bare})`,
      detailAr: `حرف «${baseConsName.bare}» مضبوط في الآية بـ«${expV.bare}»، وسُمعت الحركة في التلاوة أقرب إلى «${hrdV.bare}».`,
    };
  }

  if (cls === 'vowel_del') {
    const expVowelId = win.length > 1 ? win[1] : win[0];
    const expV = describeUnitAr(expVowelId, tokenName?.(expVowelId) ?? null);
    return {
      titleAr: `نقص حركة (${expV.bare} على ${baseConsName.full})`,
      detailAr: `لم تُسمع «${expV.bare}» بوضوح بعد «${baseConsName.full}» (بدا الحرف ساكناً في التلاوة).`,
    };
  }

  if (cls === 'vowel_ins') {
    const insId = alt.length > 1 ? alt[1] : undefined;
    const hrdV =
      typeof insId === 'number'
        ? describeUnitAr(insId, tokenName?.(insId) ?? null)
        : describeRawLabelTokenAr(detail?.label.split(':')[1] ?? '');
    return {
      titleAr: `تحريك حرف ساكن (${baseConsName.full})`,
      detailAr: `حرف «${baseConsName.bare}» ساكن في هذا الموضع، بينما سُمعت بعده حركة أقرب إلى «${hrdV.bare}».`,
    };
  }

  if (cls === 'short_to_long') {
    const expVowelId = win.length > 1 ? win[1] : win[0];
    const hrdVowelId = alt.length > 1 ? alt[1] : alt[0];
    const expV = describeUnitAr(expVowelId, tokenName?.(expVowelId) ?? null);
    const hrdV =
      typeof hrdVowelId === 'number'
        ? describeUnitAr(hrdVowelId, tokenName?.(hrdVowelId) ?? null)
        : { bare: 'مدّ زائد', full: 'مدّ زائد' };
    return {
      titleAr: `توليد مدّ من حركة قصيرة (${expV.bare} ← ${hrdV.bare})`,
      detailAr: `بعد «${baseConsName.full}» حركة قصيرة (${expV.bare})، وقد أُطيل زمنها لتقترب من «${hrdV.bare}».`,
    };
  }

  if (cls === 'long_to_short') {
    const expVowelId = win.length > 1 ? win[1] : win[0];
    const hrdVowelId = alt.length > 1 ? alt[1] : alt[0];
    const expV = describeUnitAr(expVowelId, tokenName?.(expVowelId) ?? null);
    const hrdV =
      typeof hrdVowelId === 'number'
        ? describeUnitAr(hrdVowelId, tokenName?.(hrdVowelId) ?? null)
        : { bare: 'حركة قصيرة', full: 'حركة قصيرة' };
    return {
      titleAr: `قصر حرف المدّ (${expV.bare} ← ${hrdV.bare})`,
      detailAr: `في الآية «${expV.bare}» بعد «${baseConsName.full}»، وسُمع زمنه أقصر من حركتين أقرب إلى «${hrdV.bare}».`,
    };
  }

  return {
    titleAr: SITE_CLASS_LABELS_AR[cls],
    detailAr: `رصد المحرك اختلافاً في نطق ${baseConsName.full} عن الضبط المعتمد في الآية.`,
  };
}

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
  /** Optional model.tokens.name resolver for richer localized phoneme names. */
  tokenName?: (id: number) => string | null;
  /** Optional per-reference-word unit count (avoids flagging brief 1-2 phoneme particles omitted on 0 Viterbi frames). */
  refWordUnitCounts?: number[];
  /** When false (user stopped mid-ayah), trailing unrecited words are left unflagged. */
  isCompleteAyah?: boolean;
  /** Optional 0-based ref word index where recitation intentionally started (earlier words stay unflagged). */
  startWordIndex?: number;
  /** True when the learner joined this ayah directly to the next without stopping (wasl); final word is never flagged. */
  skipFinalWordWasl?: boolean;
  /** True when cons_del or cons_sub CTC checks were active in evaluateTake. */
  consOmissionChecked?: boolean;
}): AyahFeedbackSummary {
  const {
    ayah,
    refWordCount,
    displayWordCount,
    result,
    preset,
    calibrationStatus,
    tokenName,
    refWordUnitCounts,
    isCompleteAyah = true,
    startWordIndex = 0,
    skipFinalWordWasl = false,
    consOmissionChecked = false,
  } = params;
  const maddPreset = mapSitePresetToMaddPreset(preset);
  const wordPreset = mapSitePresetToWordPreset(preset);

  const notesByDisplayWord = new Map<number, WordFeedbackNote[]>();
  const seenWordRuleKeys = new Set<string>();
  const severityByDisplayWord = new Map<number, WordVisualStatus>();
  const framesByRefWord = new Map<number, number>();
  const unitCountByRefWord = new Map<number, number>();
  const severeConsRefWords = new Set<number>();
  const longToShortVowelUnits = new Set<number>();

  for (let i = 0; i < result.path_word.length; i++) {
    const rw = result.path_word[i];
    unitCountByRefWord.set(rw, (unitCountByRefWord.get(rw) ?? 0) + 1);
    const span = result.spans[i];
    const len = span && span[1] >= 0 && span[2] > span[1] ? span[2] - span[1] : 0;
    framesByRefWord.set(rw, (framesByRefWord.get(rw) ?? 0) + len);
  }

  let lastAlignedRefWord = -1;
  let alignedWordCount = 0;
  for (let rw = 0; rw < refWordCount; rw++) {
    if ((framesByRefWord.get(rw) ?? 0) > 0) {
      lastAlignedRefWord = rw;
      alignedWordCount++;
    }
  }

  // Silent or completely unaligned take: never fabricate mistakes
  if (alignedWordCount === 0) {
    return {
      ayah,
      words: {},
      matchedCount: 0,
      warningCount: 0,
      missedCount: 0,
      outcome: { correct: true },
    };
  }

  const minRefWord = Math.max(0, startWordIndex);
  const maxRefWord = isCompleteAyah ? refWordCount - 1 : lastAlignedRefWord;
  const lastRefWord = refWordCount - 1;

  const isInRecitedRange = (rw: number): boolean => {
    if (rw < minRefWord || rw > maxRefWord) return false;
    if (skipFinalWordWasl && rw === lastRefWord) return false;
    return true;
  };

  const pushNote = (
    refWordIdx: number,
    severity: WordVisualStatus,
    note: WordFeedbackNote,
  ): boolean => {
    const dispIdx = mapRefWordToDisplayWordIndex(refWordIdx, refWordCount, displayWordCount);
    const dedupeKey = `${dispIdx}:${note.kind}:${note.titleAr}`;
    if (seenWordRuleKeys.has(dedupeKey)) {
      return false;
    }
    seenWordRuleKeys.add(dedupeKey);

    const list = notesByDisplayWord.get(dispIdx) ?? [];
    list.push(note);
    notesByDisplayWord.set(dispIdx, list);

    const prev = severityByDisplayWord.get(dispIdx);
    if (severity === 'missed' || prev !== 'missed') {
      if (severity !== 'matched') {
        severityByDisplayWord.set(dispIdx, severity);
      }
    }
    return true;
  };

  const ruleIds = new Set<string>();
  let totalMistakes = 0;

  // 1. Sites (consonants, vowels/harakat, length swaps)
  for (const s of result.sites) {
    if (!isInRecitedRange(s.word)) continue;
    const cls = s.flagged[preset]?.site_class;
    if (!cls) continue;
    const isSevere = SEVERE_SITE_CLASSES.has(cls);
    const detail = s.classes[cls];
    const status = calibrationStatus.sites[cls];
    const diag = formatSiteDiagnosisAr(s, cls, detail, tokenName);
    const added = pushNote(s.word, isSevere ? 'missed' : 'warning', {
      kind: isSevere ? 'letter' : 'harakat',
      titleAr: diag.titleAr,
      detailAr: diag.detailAr,
      unverified: status !== 'validated',
    });
    if (added) {
      totalMistakes++;
      ruleIds.add(cls);
    }
    if (isSevere) {
      severeConsRefWords.add(s.word);
    }
    if (cls === 'long_to_short' && s.window.length > 1) {
      longToShortVowelUnits.add(s.i + 1);
    }
  }

  // 2. Madd (lengthening)
  for (const m of result.madd.items) {
    if (!m.flagged[maddPreset]) continue;
    if (longToShortVowelUnits.has(m.i)) continue;
    const refWord = result.path_word[m.i] ?? 0;
    if (!isInRecitedRange(refWord)) continue;

    const measuredCount = m.count[maddPreset];
    const allowedText = m.scoring.map(toArabicIndic).join(' أو ');
    const minAllowed = m.scoring.length > 0 ? Math.min(...m.scoring) : 2;
    const maxAllowed = m.scoring.length > 0 ? Math.max(...m.scoring) : 2;
    const maddLabel = MADD_CLASS_LABELS_AR[m.class] ?? 'المدّ';
    const directionTitle =
      measuredCount !== null && measuredCount < minAllowed
        ? `تقصير ${maddLabel}`
        : measuredCount !== null && measuredCount > maxAllowed
          ? `إطالة زائدة في ${maddLabel}`
          : `مقدار ${maddLabel}`;
    const vowelId = result.path[m.i];
    const vowelDesc =
      typeof vowelId === 'number'
        ? describeUnitAr(vowelId, tokenName?.(vowelId) ?? null).bare
        : 'حرف المدّ';

    const added = pushNote(refWord, 'warning', {
      kind: 'tajweed',
      titleAr: directionTitle,
      detailAr: `قُدِّر زمن «${vowelDesc}» بنحو ${measuredCount !== null ? toArabicIndic(measuredCount) : '—'} حركات، والمعتمد في هذا الموضع ${allowedText} حركات.`,
      ruleCategory: 'madd',
      unverified: calibrationStatus.madd !== 'validated',
    });
    if (added) {
      totalMistakes++;
      ruleIds.add('madd');
    }
  }

  // 3. Qalqalah
  for (const q of result.qalqalah) {
    if (!q.flagged[maddPreset]) continue;
    const refWord = result.path_word[q.i] ?? 0;
    if (!isInRecitedRange(refWord) || severeConsRefWords.has(refWord)) continue;

    const letterId = result.path[q.i];
    const letterDesc =
      typeof letterId === 'number'
        ? describeUnitAr(letterId, tokenName?.(letterId) ?? null)
        : { bare: 'حرف القلقلة', full: 'حرف القلقلة' };
    const added = pushNote(refWord, 'warning', {
      kind: 'tajweed',
      titleAr: `وضوح القلقلة (${letterDesc.bare})`,
      detailAr: `«${letterDesc.full}» ساكن هنا وموضعه القلقلة، ولم يظهر اهتزاز صوت القلقلة بوضوح كافٍ عند النطق.`,
      ruleCategory: 'qalqalah',
      unverified: calibrationStatus.qalqalah !== 'validated',
    });
    if (added) {
      totalMistakes++;
      ruleIds.add('qalqalah');
    }
  }

  // 4. Gemination (Shadda)
  for (const g of result.gemination) {
    if (!g.flagged[maddPreset]) continue;
    const refWord = result.path_word[g.i] ?? 0;
    if (!isInRecitedRange(refWord) || severeConsRefWords.has(refWord)) continue;

    const letterId = result.path[g.i];
    const letterDesc =
      typeof letterId === 'number'
        ? describeUnitAr(letterId, tokenName?.(letterId) ?? null)
        : { bare: 'الحرف المشدّد', full: 'الحرف المشدّد' };
    const added = pushNote(refWord, 'warning', {
      kind: 'tajweed',
      titleAr: `تخفيف الشدّة (${letterDesc.bare})`,
      detailAr: `«${letterDesc.full}» مشدّد في هذا الموضع، وظهر زمن التشديد أقصر من المعتاد (يلزم تمكين النطق بحرفين).`,
      ruleCategory: 'shadda',
      unverified: calibrationStatus.gemination !== 'validated',
    });
    if (added) {
      totalMistakes++;
      ruleIds.add('gemination');
    }
  }

  // 5. Per-word readout (if provided by calibration)
  if (result.words) {
    for (const w of result.words) {
      if (!w.flagged[wordPreset]) continue;
      if (!isInRecitedRange(w.word)) continue;
      const dispIdx = mapRefWordToDisplayWordIndex(w.word, refWordCount, displayWordCount);
      if (!notesByDisplayWord.has(dispIdx)) {
        const rawPart = w.label.includes(':') ? w.label.split(':')[1] : '';
        const heardInfo = rawPart ? describeRawLabelTokenAr(rawPart) : null;
        const added = pushNote(
          w.word,
          SEVERE_SITE_CLASSES.has(w.class) ? 'missed' : 'warning',
          {
            kind: SEVERE_SITE_CLASSES.has(w.class) ? 'letter' : 'harakat',
            titleAr: SITE_CLASS_LABELS_AR[w.class],
            detailAr: heardInfo
              ? `رصد تقييم الكلمة المعاير احتمال ${SITE_CLASS_LABELS_AR[w.class]} (سُمع أقرب إلى «${heardInfo.full}»).`
              : `رصد تقييم الكلمة المعاير احتمال وجود ${SITE_CLASS_LABELS_AR[w.class]} في هذه الكلمة.`,
            unverified: calibrationStatus.word !== 'validated',
          },
        );
        if (added) {
          totalMistakes++;
          ruleIds.add(w.class);
        }
      }
    }
  }

  // 6. Check words with zero aligned frames on Viterbi timing.
  // Skip unrecited prefix/suffix words, short 1-2 phoneme particles, AND words whose consonants
  // were already evaluated by CTC `sites` (`consOmissionChecked`) without flagging deletion/substitution.
  const unrecitedDisplayWords = new Set<number>();
  const enoughSpeechForMidWordOmission =
    isCompleteAyah || alignedWordCount >= Math.max(2, Math.ceil(refWordCount * 0.4));

  for (let rw = 0; rw < refWordCount; rw++) {
    const dispIdx = mapRefWordToDisplayWordIndex(rw, refWordCount, displayWordCount);
    if (rw < minRefWord || (!isCompleteAyah && rw > lastAlignedRefWord)) {
      unrecitedDisplayWords.add(dispIdx);
      continue;
    }
    if (skipFinalWordWasl && rw === lastRefWord) {
      continue;
    }

    const frames = framesByRefWord.get(rw) ?? 0;
    if (frames === 0 && !severityByDisplayWord.has(dispIdx)) {
      const wordLen = refWordUnitCounts?.[rw] ?? unitCountByRefWord.get(rw) ?? 3;
      if (!enoughSpeechForMidWordOmission || wordLen < 3) {
        continue;
      }
      const sitesForWord = result.sites.filter((s) => s.word === rw);
      if (consOmissionChecked && sitesForWord.length > 0) {
        // CTC forward-backward already checked every consonant in this word and heard them clearly;
        // do not emit a false `missed` flag from Viterbi timing frame collapsing.
        continue;
      }
      const added = pushNote(rw, 'missed', {
        kind: 'omitted',
        titleAr: 'لم يُسمع نطق الكلمة بوضوح',
        detailAr:
          'لم ترتبط إطارات صوتية واضحة بهذه الكلمة أثناء التلاوة؛ يُرجى مراجعة نطقها أو تجاوز الملاحظة إذا قرأتها.',
        unverified: false,
      });
      if (added) {
        totalMistakes++;
      }
    }
  }

  const words: Record<string, WordFeedbackItem> = {};
  let matchedCount = 0;
  let warningCount = 0;
  let missedCount = 0;

  for (let d = 0; d < displayWordCount; d++) {
    if (unrecitedDisplayWords.has(d)) {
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
  windowMs?: { startMs: number; endMs: number; exact?: boolean },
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

  const paddedStart = windowMs.exact ? Math.max(0, windowMs.startMs) : Math.max(0, windowMs.startMs - 160);
  const paddedEnd = windowMs.exact ? windowMs.endMs : windowMs.endMs + 200;
  return {
    log_probs: sliceTensorByMs(lp, paddedStart, paddedEnd),
    inter1_log_probs: sliceTensorByMs(i1, paddedStart, paddedEnd),
    timing_log_probs: sliceTensorByMs(tl, paddedStart, paddedEnd),
    attr_qalqalah: sliceTensorByMs(aq, paddedStart, paddedEnd),
    gem: sliceTensorByMs(gm, paddedStart, paddedEnd),
  };
}
