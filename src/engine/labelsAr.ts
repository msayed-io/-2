import type { CheckStatus, MaddClass, SiteClass, SitePreset } from './types';

export const SITE_CLASS_LABELS_AR: Record<SiteClass, string> = {
  vowel_sub: 'إبدال حركة',
  vowel_del: 'نقص حركة',
  vowel_ins: 'زيادة حركة',
  short_to_long: 'إطالة حركة قصيرة',
  long_to_short: 'قصر حركة طويلة',
  cons_sub: 'إبدال حرف',
  cons_del: 'حذف حرف',
  insertion: 'زيادة صوت',
};

export const MADD_CLASS_LABELS_AR: Record<MaddClass, string> = {
  fixed2: 'المد الطبيعي (حركتان)',
  muttasil: 'المد المتصل',
  free: 'المد الجائز (المنفصل أو العارض للسكون)',
  lazim: 'المد اللازم',
};

export const PRESET_LABELS_AR: Record<SitePreset, { title: string; note: string }> = {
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

export const CHECK_STATUS_LABELS_AR: Record<CheckStatus, string> = {
  validated: 'متحقق منه على قرّاء خارج عينة الضبط',
  experimental: 'تجريبي — غير متحقق منه بعد',
  unverified: 'غير متحقق منه بعد',
  off: 'متوقف',
};

export const CITATION_STATUS_LABELS_AR: Record<string, string> = {
  quoted: 'النص المقتبس موجود في هذه الصفحة',
  bayt: 'البيت المذكور موجود في هذه الصفحة',
  on_cited_page: 'هذه الصفحة تشتمل على ضوابط القاعدة',
  located: 'تم التوثيق في هذا المصنف بعبارات القاعدة',
};

export const ERROR_MESSAGES_AR: Record<string, string> = {
  needs_connection: 'يتطلب فتح النموذج لأول مرة اتصالاً بالإنترنت. يرجى الاتصال والمحاولة مجدداً.',
  download_failed: 'تعذر تحميل بيانات النموذج حالياً. يرجى المحاولة بعد قليل.',
  microphone_denied: 'تم رفض إذن الميكروفون. يرجى السماح بالوصول للميكروفون من إعدادات المتصفح.',
  microphone_unavailable: 'لم يُعثر على ميكروفون متاح في هذا الجهاز.',
  invalid_key: 'مفتاح ربط التطبيق غير صالح أو غير مهيأ لهذه البيئة.',
  sdk_too_old: 'إصدار الحزمة أقدم من المطلوب لهذا المفتاح.',
  server_rejected: 'تعذر التحقق من صلاحية هذا النطاق لدى مختبر القرآن.',
  storage_full: 'مساحة التخزين المحلية في المتصفح ممتلئة.',
  engine_failed: 'تعذر تشغيل محرك التعرف المحلي في المتصفح.',
  runtime_unsupported: 'المتصفح الحالي لا يدعم تشغيل المحرك (يتطلب WebAssembly SIMD و AudioWorklet).',
  interrupted: 'توقفت التلاوة بسبب انقطاع الصوت أو إخفاء الصفحة.',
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

/**
 * Canonical 38-unit vocabulary names in Arabic (model token ids 0..37).
 * Used strictly to render human-readable explanations of calibrated EngineResult windows.
 */
export const UNIT_ID_NAME_AR: Record<number, { bare: string; full: string; kind: 'letter' | 'short_vowel' | 'long_vowel' | 'nasal' | 'other' }> = {
  2: { bare: 'الهمزة', full: 'حرف الهمزة', kind: 'letter' },
  3: { bare: 'الباء', full: 'حرف الباء', kind: 'letter' },
  4: { bare: 'التاء', full: 'حرف التاء', kind: 'letter' },
  5: { bare: 'الثاء', full: 'حرف الثاء', kind: 'letter' },
  6: { bare: 'الجيم', full: 'حرف الجيم', kind: 'letter' },
  7: { bare: 'الحاء', full: 'حرف الحاء', kind: 'letter' },
  8: { bare: 'الخاء', full: 'حرف الخاء', kind: 'letter' },
  9: { bare: 'الدال', full: 'حرف الدال', kind: 'letter' },
  10: { bare: 'الذال', full: 'حرف الذال', kind: 'letter' },
  11: { bare: 'الراء', full: 'حرف الراء', kind: 'letter' },
  12: { bare: 'الزاي', full: 'حرف الزاي', kind: 'letter' },
  13: { bare: 'السين', full: 'حرف السين', kind: 'letter' },
  14: { bare: 'الشين', full: 'حرف الشين', kind: 'letter' },
  15: { bare: 'الصاد', full: 'حرف الصاد', kind: 'letter' },
  16: { bare: 'الضاد', full: 'حرف الضاد', kind: 'letter' },
  17: { bare: 'الطاء', full: 'حرف الطاء', kind: 'letter' },
  18: { bare: 'الظاء', full: 'حرف الظاء', kind: 'letter' },
  19: { bare: 'العين', full: 'حرف العين', kind: 'letter' },
  20: { bare: 'الغين', full: 'حرف الغين', kind: 'letter' },
  21: { bare: 'الفاء', full: 'حرف الفاء', kind: 'letter' },
  22: { bare: 'القاف', full: 'حرف القاف', kind: 'letter' },
  23: { bare: 'الكاف', full: 'حرف الكاف', kind: 'letter' },
  24: { bare: 'اللام', full: 'حرف اللام', kind: 'letter' },
  25: { bare: 'الميم', full: 'حرف الميم', kind: 'letter' },
  26: { bare: 'النون', full: 'حرف النون', kind: 'letter' },
  27: { bare: 'الهاء', full: 'حرف الهاء', kind: 'letter' },
  28: { bare: 'الواو', full: 'حرف الواو', kind: 'letter' },
  29: { bare: 'الياء', full: 'حرف الياء', kind: 'letter' },
  30: { bare: 'غنة الإخفاء', full: 'غنة الإخفاء', kind: 'nasal' },
  31: { bare: 'الفتحة', full: 'الفتحة', kind: 'short_vowel' },
  32: { bare: 'الكسرة', full: 'الكسرة', kind: 'short_vowel' },
  33: { bare: 'الضمة', full: 'الضمة', kind: 'short_vowel' },
  34: { bare: 'ألف المدّ', full: 'ألف المدّ (المد بالفتح)', kind: 'long_vowel' },
  35: { bare: 'ياء المدّ', full: 'ياء المدّ (المد بالكسر)', kind: 'long_vowel' },
  36: { bare: 'واو المدّ', full: 'واو المدّ (المد بالضم)', kind: 'long_vowel' },
  37: { bare: 'صوت غير عربي', full: 'صوت خارج مخارج العربية', kind: 'other' },
};

const RAW_TOKEN_AR: Record<string, { bare: string; full: string }> = {
  a: { bare: 'الفتحة', full: 'الفتحة' },
  i: { bare: 'الكسرة', full: 'الكسرة' },
  u: { bare: 'الضمة', full: 'الضمة' },
  aa: { bare: 'ألف المدّ', full: 'ألف المدّ' },
  ii: { bare: 'ياء المدّ', full: 'ياء المدّ' },
  uu: { bare: 'واو المدّ', full: 'واو المدّ' },
  'ء': { bare: 'الهمزة', full: 'حرف الهمزة' },
  'ب': { bare: 'الباء', full: 'حرف الباء' },
  'ت': { bare: 'التاء', full: 'حرف التاء' },
  'ث': { bare: 'الثاء', full: 'حرف الثاء' },
  'ج': { bare: 'الجيم', full: 'حرف الجيم' },
  'ح': { bare: 'الحاء', full: 'حرف الحاء' },
  'خ': { bare: 'الخاء', full: 'حرف الخاء' },
  'د': { bare: 'الدال', full: 'حرف الدال' },
  'ذ': { bare: 'الذال', full: 'حرف الذال' },
  'ر': { bare: 'الراء', full: 'حرف الراء' },
  'ز': { bare: 'الزاي', full: 'حرف الزاي' },
  'س': { bare: 'السين', full: 'حرف السين' },
  'ش': { bare: 'الشين', full: 'حرف الشين' },
  'ص': { bare: 'الصاد', full: 'حرف الصاد' },
  'ض': { bare: 'الضاد', full: 'حرف الضاد' },
  'ط': { bare: 'الطاء', full: 'حرف الطاء' },
  'ظ': { bare: 'الظاء', full: 'حرف الظاء' },
  'ع': { bare: 'العين', full: 'حرف العين' },
  'غ': { bare: 'الغين', full: 'حرف الغين' },
  'ف': { bare: 'الفاء', full: 'حرف الفاء' },
  'ق': { bare: 'القاف', full: 'حرف القاف' },
  'ك': { bare: 'الكاف', full: 'حرف الكاف' },
  'ل': { bare: 'اللام', full: 'حرف اللام' },
  'م': { bare: 'الميم', full: 'حرف الميم' },
  'ن': { bare: 'النون', full: 'حرف النون' },
  'ه': { bare: 'الهاء', full: 'حرف الهاء' },
  'و': { bare: 'الواو', full: 'حرف الواو' },
  'ي': { bare: 'الياء', full: 'حرف الياء' },
};

export function describeUnitAr(
  unitId: number,
  rawTokenName?: string | null,
): { bare: string; full: string } {
  const known = UNIT_ID_NAME_AR[unitId];
  if (known) {
    return { bare: known.bare, full: known.full };
  }
  const clean = rawTokenName?.trim();
  if (clean && RAW_TOKEN_AR[clean]) {
    return RAW_TOKEN_AR[clean];
  }
  if (clean) {
    return { bare: clean, full: `الصوت (${clean})` };
  }
  return { bare: 'هذا الموضع', full: 'هذا الموضع' };
}

export function describeRawLabelTokenAr(rawToken: string): { bare: string; full: string } {
  const clean = rawToken.trim();
  if (RAW_TOKEN_AR[clean]) return RAW_TOKEN_AR[clean];
  return { bare: clean || 'هذا الموضع', full: clean || 'هذا الموضع' };
}

