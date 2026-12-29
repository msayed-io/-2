/**
 * Arabic presentation of the engine's word verdicts (`WordVerdictEvent`).
 * The engine's output is used as delivered; this file only names it in Arabic for the UI.
 */
import type { ReciterErrorJson, SkipReason, WordEvaluationVerdict } from './quranTarteelBridge';
import type { LiveWordMatchStatus, WordFeedbackItem, WordFeedbackNote } from '../ui/recitationShell';

const ERROR_TYPE_LABELS_AR: Record<ReciterErrorJson['errorType'], string> = {
  tajweed: 'خطأ تجويد',
  normal: 'خطأ في نطق الحرف',
  tashkeel: 'خطأ في التشكيل (الحركات)',
};

const SPEECH_ERROR_LABELS_AR: Record<ReciterErrorJson['speechErrorType'], string> = {
  insert: 'زيادة في النطق',
  delete: 'نقص في النطق',
  replace: 'تبديل في النطق',
};

const DURATION_LABELS_AR: Record<NonNullable<ReciterErrorJson['durationStatus']>, string> = {
  valid: 'المد صحيح',
  underheld: 'المد ناقص',
  overheld: 'المد زائد',
};

/** Rule categories as named by the engine (`expectedRule.ruleType`); unknown names are shown as-is. */
const RULE_TYPE_LABELS_AR: Record<string, string> = {
  madd: 'المد',
  maddWajib: 'المد الواجب',
  maddJaiz: 'المد الجائز',
  maddLazim: 'المد اللازم',
  maddNatural: 'المد الطبيعي',
  ghunnah: 'الغنة',
  shaddah: 'الشدّة',
  qalqalah: 'القلقلة',
  plainLetter: 'الحرف الممدود',
  letterSwap: 'إبدال الحروف',
  tashkeel: 'التشكيل',
};

export function ruleTypeLabelAr(ruleType: string | null | undefined): string | null {
  if (!ruleType) return null;
  return RULE_TYPE_LABELS_AR[ruleType] ?? ruleType;
}

function formatDuration(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return `${Math.round(value * 1000)} مللي ثانية`;
}

/** Turns one engine reciter error into an Arabic note. */
export function describeReciterError(err: ReciterErrorJson): WordFeedbackNote {
  const parts: string[] = [];
  const ruleLabel = ruleTypeLabelAr(err.expectedRule?.ruleType);
  const speech = SPEECH_ERROR_LABELS_AR[err.speechErrorType] ?? err.speechErrorType;
  const type = ERROR_TYPE_LABELS_AR[err.errorType] ?? err.errorType;

  const expected = err.expectedPh.trim();
  const predicted = err.predictedPh.trim();
  if (err.speechErrorType === 'delete' && expected) {
    parts.push(`حُذف من النطق: «${expected}»`);
  } else if (err.speechErrorType === 'insert' && predicted) {
    parts.push(`زيد في النطق: «${predicted}»`);
  } else if (expected || predicted) {
    parts.push(`المتوقع: «${expected || '—'}» · المسموع: «${predicted || '—'}»`);
  }
  if (err.durationStatus && err.durationStatus !== 'valid') {
    const expectedDuration = formatDuration(err.expectedDuration);
    const actualDuration = formatDuration(err.actualDuration);
    parts.push(
      `${DURATION_LABELS_AR[err.durationStatus]}${expectedDuration ? ` (الزمن المتوقع ${expectedDuration}` : ''}${
        actualDuration ? `${expectedDuration ? '،' : ' ('}الفعلي ${actualDuration})` : expectedDuration ? ')' : ''
      }`,
    );
  }
  return {
    titleAr: ruleLabel ? `${type} — ${ruleLabel}` : type,
    detailAr: parts.length > 0 ? `${parts.join(' · ')} (${speech})` : speech,
    ruleCategory: err.expectedRule?.ruleType ?? undefined,
  };
}

export const VERDICT_STATUS_MAP: Readonly<Record<WordEvaluationVerdict, LiveWordMatchStatus>> = {
  correct: 'matched',
  tajweedWarning: 'warning',
  skipped: 'missed',
};

const SKIP_REASON_TITLE_AR: Record<SkipReason, string> = {
  skipped: 'كلمة لم تُقرأ',
  mismatch: 'كلمة مختلفة عن نص المصحف',
};

/**
 * The UI feedback item for a verdict. `revision` always increases for the same word, and the
 * newest verdict is the valid one, so the caller simply replaces the previous item.
 */
export function feedbackItemForVerdict(
  verdict: WordEvaluationVerdict,
  skipReason: SkipReason | null,
  tajweedErrors: ReciterErrorJson[] | null,
): WordFeedbackItem {
  if (verdict === 'correct') {
    return { status: 'matched', notes: [] };
  }
  const notes = (tajweedErrors ?? []).map(describeReciterError);
  if (verdict === 'skipped') {
    notes.unshift({
      titleAr: SKIP_REASON_TITLE_AR[skipReason ?? 'skipped'],
      detailAr: skipReason === 'mismatch' ? 'رصد المحرك نطقاً لا يطابق هذه الكلمة.' : 'لم يصل لهذه الكلمة نطق مطابق.',
    });
  }
  return { status: VERDICT_STATUS_MAP[verdict], notes };
}
