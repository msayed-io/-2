import type { EngineStatus, ReciterError, ThresholdSet } from '../engine';

export type EngineReadinessPhase = 'loading' | 'ready' | 'listening' | 'processing' | 'error';

export const PRESET_LABELS_AR: Record<ThresholdSet, { title: string; note: string }> = {
  strict: {
    title: 'دقيق',
    note: 'أقل احتمالية للتنبيه الخاطئ (المستهدف ٠٫٥٪ من المواضع المفحوصة)',
  },
  balanced: {
    title: 'متوازن',
    note: 'توازن بين دقة التنبيه والتقاط الملاحظات',
  },
  sensitive: {
    title: 'حسّاس',
    note: 'يلتقط ملاحظات أكثر مع احتمال تنبيهات زائدة',
  },
  very_sensitive: {
    title: 'حسّاس جداً',
    note: 'للمراجعة الإشرافية من قِبَل المعلم',
  },
};

export const CITATION_STATUS_LABELS_AR: Record<string, string> = {
  quoted: 'النص المقتبس موجود في هذه الصفحة',
  bayt: 'البيت المذكور موجود في هذه الصفحة',
  on_cited_page: 'هذه الصفحة تشتمل على ضوابط القاعدة',
  located: 'تم التوثيق في هذا المصنف بعبارات القاعدة',
};

export function toArabicIndic(num: number): string {
  const digits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return String(num)
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0) - 48;
      return code >= 0 && code <= 9 ? digits[code] : ch;
    })
    .join('');
}

export function formatAyahCountAr(count: number): string {
  const n = toArabicIndic(count);
  if (count === 1) return 'آية واحدة';
  if (count === 2) return 'آيتان';
  if (count >= 3 && count <= 10) return `${n} آيات`;
  return `${n} آية`;
}

export function mapEngineStatusToPhase(
  status: EngineStatus,
  isEvaluating = false,
): EngineReadinessPhase {
  if (isEvaluating) return 'processing';
  switch (status) {
    case 'listening':
      return 'listening';
    case 'ready':
    case 'paused':
    case 'idle':
      return 'ready';
    case 'initializing':
    case 'downloading':
    case 'warming':
      return 'loading';
    case 'error':
      return 'error';
  }
}

export function formatReadinessLabelAr(
  phase: EngineReadinessPhase,
  status?: EngineStatus,
): string {
  if (status === 'downloading') return 'جارٍ تنزيل النموذج';
  if (status === 'warming' || status === 'initializing') return 'جارٍ التهيئة';
  if (status === 'paused') return 'متوقف مؤقتاً';
  switch (phase) {
    case 'loading':
      return 'جارٍ التهيئة';
    case 'ready':
      return 'جاهز';
    case 'listening':
      return 'يستمع';
    case 'processing':
      return 'يعالج';
    case 'error':
      return 'غير جاهز';
  }
}

export function formatReciterErrorAr(err: ReciterError): {
  titleAr: string;
  detailAr: string;
  hasRuleCitation: boolean;
} {
  const ruleName = err.expectedRule?.nameAr;
  const durationNote =
    err.durationStatus === 'underheld'
      ? 'المد أو الحرف أُقصر من المقدار المتوقع'
      : err.durationStatus === 'overheld'
        ? 'المد أو الحرف أُطيل عن المقدار المتوقع'
        : null;

  if (err.errorType === 'tajweed') {
    const titleAr = ruleName ? `تنبيه: ${ruleName}` : 'ملاحظة تجويدية آلية';
    const parts: string[] = [];
    if (durationNote) parts.push(durationNote);
    if (err.expectedRule?.goldenLen) {
      parts.push(`المقدار المعتاد: ${toArabicIndic(err.expectedRule.goldenLen)} حركات`);
    }
    return {
      titleAr,
      detailAr: parts.join(' · ') || 'ملاحظة مرصودة في الأداء الصوتي لهذه الكلمة.',
      hasRuleCitation: Boolean(err.expectedRule && err.expectedRule.ruleId > 0),
    };
  }

  if (err.errorType === 'skip') {
    return {
      titleAr: ruleName || 'موضع غير منطوق',
      detailAr: 'لم تُرصَد وحدات هذه الكلمة بوضوح في هذا التسجيل.',
      hasRuleCitation: false,
    };
  }

  if (err.errorType === 'pronunciation') {
    return {
      titleAr: ruleName || 'اختلاف في نطق الكلمة',
      detailAr: durationNote ?? 'اختلف المسموع عن المتوقع في المصحف في هذا الموضع.',
      hasRuleCitation: false,
    };
  }

  return {
    titleAr: ruleName || 'ملاحظة صوتية',
    detailAr: durationNote ?? 'رُصد صوت غير مطابق أثناء التلاوة.',
    hasRuleCitation: false,
  };
}

/**
 * Computes CSS transition duration in milliseconds from engine WordProgress timing
 * (`endMs - startMs`), clamped to keep capsule glides smooth and strictly lip-synced.
 */
export function computeCapsuleTransitionMs(startMs: number, endMs: number): number {
  const span = Number.isFinite(endMs - startMs) ? endMs - startMs : 0;
  if (span <= 0) return 90;
  return Math.round(Math.min(420, Math.max(40, span)));
}
