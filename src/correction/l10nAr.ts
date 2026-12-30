/**
 * The Arabic texts of the ported correction system, verbatim from Natlu `lib/l10n/app_ar.arb`
 * (commit 95702d4). The key is the arb key, so every string can be checked against its origin.
 * Surah names come from this application's own chapters index (`nameArabic`).
 */
import { toArabicDigits } from './quranCoordinate';

export const AR = {
  save: 'حفظ التغييرات',
  cancel: 'إلغاء',
  close: 'إغلاق',
  clear: 'مسح',
  seconds: '{value} ث',
  dockTajweedTooltip: 'أحكام التجويد',
  dockTajweed: 'التجويد',
  dockMistakes: 'الأخطاء',
  tajweedTitle: 'أحكام التجويد',
  onMistakeTitle: 'عند الخطأ',
  onMistakeGoOn: 'أكمل',
  onMistakeRepeat: 'أعد الكلمة',
  onMistakeGoOnHint: 'تُلوَّن الكلمة وتكمل بلا توقف',
  onMistakeRepeatHint: 'تسمع الكلمة الصحيحة ثم تعيدها',
  checkTitle: 'تصحيح التلاوة',
  strictnessTitle: 'تصحيح الكلمات',
  strictnessGeneral: 'عادي',
  strictnessStrict: 'صعب',
  strictnessGeneralHint: 'يتجاوز الأخطاء الصغيرة في نطق الكلمة',
  strictnessStrictHint: 'أي خطأ في حرف أو حركة يجعل الكلمة حمراء',
  ruleTashkeel: 'التشكيل والحركات',
  ruleMadd: 'المدود',
  ruleShaddah: 'الشدة',
  ruleGhunnah: 'الغنة',
  ruleLetters: 'مخارج الحروف',
  ruleQalqalah: 'القلقلة',
  ruleQalqalahNotice: 'تُفعّل في التلاوة البطيئة فقط',
  notesTitle: 'ملاحظات التلاوة',
  notesPause: 'إيقاف',
  notesListen: 'استمع للقارئ',
  notesYours: 'نطقك',
  notesCorrect: 'الصواب',
  notesTooShort: 'نقص',
  notesTooLong: 'زيادة',
  notesHeldRight: 'صحيح',
  notesTarget: 'المطلوب {duration}',
  noteMaddNormal: 'المد الطبيعي',
  noteMaddMonfasel: 'المد المنفصل',
  noteMaddMottasel: 'المد المتصل',
  noteMaddMottaselPause: 'المد المتصل وقفا',
  noteMaddAared: 'المد العارض للسكون',
  noteMaddLazem: 'المد اللازم',
  noteMaddLeen: 'مد اللين',
  noteGhunnahMushaddad: 'غنة النون أو الميم المشددتين',
  noteGhunnahIkhfaa: 'غنة الإخفاء أو الإقلاب',
  noteGhunnahIdgham: 'غنة الإدغام بغنة',
  noteGhunnah: 'غنة (حركتان)',
  noteShaddah: 'الشدة',
  noteQalqalahMajor: 'قلقلة كبرى',
  noteQalqalahMinor: 'قلقلة صغرى',
  notePlainLetter: 'حرف بدون مد (التمطيط)',
  noteTajweed: 'حكم تجويد',
  noteVowelMark: 'خطأ في التشكيل',
  noteExtraLetter: 'إضافة حرف زائد',
  noteMissingLetter: 'حرف ساقط',
  notePronunciation: 'خطأ في النطق',
  mistakeSkipped: 'كلمة نسيتها',
  mistakeMisread: 'خطأ في الكلمة',
  mistakeUnclear: 'نسيتها أو فيها خطأ',
  mistakeWords: 'الكلمات',
  mistakeReciteAgain: 'أعد التلاوة',
  adviceShaddah: 'اضغط على مخرج الحرف المشدد',
  adviceGhunnahIkhfaa: 'أعطِ غنة الإخفاء أو الإقلاب زمن حركتين كاملتين مع إخفاء النون',
  adviceGhunnahIdgham: 'أدغم الحرف مع الغنة بمقدار حركتين كاملتين',
  adviceGhunnah: 'أعطِ الغنة زمن حركتين كاملتين دون استعجال',
  adviceQalqalah: 'أظهر نبرة القلقلة باهتزاز واضح عند سكون الحرف دون زيادة مد',
  advicePlainLetter: 'لا تمطط الحرف أو الحركة لعدم وجود مد هنا',
  adviceHoldShorter: 'لا تبالغ في مد الصوت',
  adviceVowelMark: 'احرص على ضبط الحركة الصحيحة (فتحة، ضمة، كسرة)',
  advicePronunciation: 'انطق الحرف بوضوح من مخرجه الصحيح',
  hintMistakesBody: 'الكلمات التي أخطأت فيها تجدها هنا. أعد تلاوة الآية لتصحيحها.',
  previousSurah: 'السابقة',
  nextSurah: 'التالية',
} as const;

/** `adviceHoldLonger` with the ICU plural of app_ar.arb: one/two → «حركتين», other → {beats} حركات. */
export function adviceHoldLonger(beats: number): string {
  const n = beats;
  return n === 1 || n === 2
    ? 'أطل زمن مد الصوت بمقدار حركتين'
    : `أطل زمن مد الصوت بمقدار ${toArabicDigits(n)} حركات`;
}

/** `l10n.seconds(value)` → `seconds` arb string. */
export function seconds(value: number): string {
  return AR.seconds.replace('{value}', toArabicDigits(value.toFixed(2)));
}

export function notesTarget(duration: string): string {
  return AR.notesTarget.replace('{duration}', duration);
}
