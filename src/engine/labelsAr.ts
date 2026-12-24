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
