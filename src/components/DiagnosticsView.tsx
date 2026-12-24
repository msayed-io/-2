import { RefreshCw } from 'lucide-react';
import type { EngineDiagnosticsSnapshot } from '../hooks/useQuranTracking';
import { PRESET_LABELS_AR, toArabicIndic } from '../utils/arabicLabels';

interface DiagnosticsViewProps {
  diagnostics: EngineDiagnosticsSnapshot;
  onRefresh: () => void;
}

export function DiagnosticsView({ diagnostics, onRefresh }: DiagnosticsViewProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141413] dark:text-[#F5F2EA]">
            تشخيص المحرك والخصوصية
          </h2>
          <p className="mt-0.5 text-xs text-[#6B655B] dark:text-white/55">
            قراءة مباشرة من مثيل محرك التتبع والتجويد الموحد (QuranTrackingEngine).
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-black/12 px-3.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-black/5 dark:border-white/15 dark:text-white/85 dark:hover:bg-white/10"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>تحديث الحالة</span>
        </button>
      </div>

      <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
        <dl className="divide-y divide-black/8 text-xs dark:divide-white/10">
          <Row label="حالة المحرك" value={diagnostics.status} mono />
          <Row
            label="مفتاح الواجهة (VITE_QURANLAB_KEY)"
            value={diagnostics.hasEnvKey ? 'مُعرَّف في البيئة' : 'غير مُعرَّف في البيئة'}
          />
          <Row
            label="حالة الإحماء (Warm Singleton)"
            value={diagnostics.modelInitialized ? 'جاهز في الذاكرة (٠ ms)' : 'غير محمّل بعد'}
          />
          <Row
            label="إصدار النموذج"
            value={
              diagnostics.modelVersion
                ? `${diagnostics.modelVersion}${diagnostics.modelBuild ? ` (${diagnostics.modelBuild})` : ''}`
                : '—'
            }
            mono={Boolean(diagnostics.modelVersion)}
          />
          <Row
            label="سياق التقييم المعاير"
            value={PRESET_LABELS_AR[diagnostics.listeningContext].title}
          />
          <Row
            label="سياق البث الصوتي"
            value={diagnostics.diagnosedContext ?? diagnostics.selectedStreamingContext}
            mono
          />
          <Row
            label="بصمة المعايرة (calibration)"
            value={
              diagnostics.calibrationSha256
                ? `${diagnostics.calibrationSha256.slice(0, 16)}…`
                : 'تظهر بعد فتح النموذج'
            }
            mono={Boolean(diagnostics.calibrationSha256)}
          />
          <Row
            label="مرجع الوحدات (model.reference)"
            value={diagnostics.hasReference ? 'متاح' : 'في انتظار التحميل'}
          />
          <Row
            label="استقرار الإحداثي"
            value={diagnostics.isCoordinateSettled ? 'مستقر' : 'إعادة تموضع جارية'}
          />
          <Row
            label="الآيات المكتملة في السورة"
            value={toArabicIndic(diagnostics.completedAyahCount)}
          />
          {diagnostics.lastReanchor && (
            <Row label="آخر إعادة تموضع" value={diagnostics.lastReanchor} mono />
          )}
          <Row
            label="آخر خطأ"
            value={diagnostics.lastError ?? 'لا يوجد'}
            mono={Boolean(diagnostics.lastError)}
          />
        </dl>
      </section>

      <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
        <h3 className="text-xs font-bold text-[#141413] dark:text-[#F5F2EA]">
          محرك التقييم المعاير والترخيص (NPL-1.3)
        </h3>
        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4A463E] dark:text-white/65">
          <li>• يعمل المحرك محلياً على جهاز المتعلم داخل إطار مختبر القرآن دون رفع الصوت إلا بموافقة صريحة.</li>
          <li>• يُدار مثيل واحد فقط للمحرك عبر نقطة الربط الموحدة لمنع تعارض الجلسات أو الميكروفون.</li>
          <li>• تصدر الأحكام التجويدية فقط بعد انتهاء التلاوة على كامل التسجيل وفق عتبات المعايرة الرسمية.</li>
          <li>• التطبيق مجاني وغير ربحي وفق ترخيص NPL-1.3، والملاحظات الآلية ليست فتوى أو حكماً شرعياً.</li>
        </ul>
      </section>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <dt className="text-[#6B655B] dark:text-white/55">{label}</dt>
      <dd
        className={`text-[#141413] dark:text-[#F5F2EA] ${mono ? 'font-mono-tech text-[11px]' : 'font-medium'}`}
        dir={mono ? 'ltr' : 'rtl'}
      >
        {value}
      </dd>
    </div>
  );
}
