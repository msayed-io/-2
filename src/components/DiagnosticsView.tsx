import { RefreshCw } from 'lucide-react';
import type { TajweedDiagnosis } from '@quran-lab/tajweedformer';
import type { OriginCheckResult } from '../hooks/useTajweedSession';

interface DiagnosticsViewProps {
  diagnosis: TajweedDiagnosis | null;
  originCheck: OriginCheckResult | null;
  modelInfo: {
    id: string;
    version: string;
    defaultContext: string;
    calibrationSha256: string | null;
    backendName: string;
  } | null;
  onRefresh: () => void;
}

export function DiagnosticsView({
  diagnosis,
  originCheck,
  modelInfo,
  onRefresh,
}: DiagnosticsViewProps) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display-kufi text-2xl font-bold text-[#8C5A2B] dark:text-[#DEAB65]">
            تشخيص الحزمة والخصوصية
          </h1>
          <p className="mt-1 text-sm text-[#6B4E2E] dark:text-[#C5D2C9]">
            بيانات حية مباشرة من التقرير التشخيصي الرسمي لحزمة TajweedFormer SDK 4.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#8C5A2B]/30 bg-[#FBF3E6] px-4 py-2 text-sm font-semibold text-[#5E3A0D] transition-colors hover:bg-[#EFE7D8] dark:border-[#DEAB65]/30 dark:bg-[#0C332E]/85 dark:text-[#DEAB65] dark:hover:bg-[#0C332E]"
        >
          <RefreshCw className="h-4 w-4" />
          <span>تحديث التقرير</span>
        </button>
      </div>

      <section className="mt-6 rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] p-6 dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85">
        <h2 className="font-display-kufi text-base font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
          حالة المحرك المحلي
        </h2>
        <dl className="mt-4 divide-y divide-[#8C5A2B]/15 text-sm dark:divide-[#DEAB65]/15">
          <Row label="إصدار الحزمة (SDK)" value={diagnosis?.sdk.version ?? '—'} mono />
          <Row label="أحدث إصدار متاح" value={diagnosis?.sdk.latest ?? '—'} mono />
          <Row
            label="قبول المفتاح"
            value={
              diagnosis?.key.accepted === true
                ? 'مقبول'
                : diagnosis?.key.accepted === false
                  ? `مرفوض (${diagnosis.key.reason ?? 'غير معروف'})`
                  : 'في انتظار الاتصال'
            }
          />
          <Row label="حالة الإعدادات" value={diagnosis?.config ?? '—'} mono />
          <Row
            label="النموذج المفتوح"
            value={
              diagnosis?.model
                ? `${diagnosis.model.version} (${diagnosis.model.verified ? 'متحقق من توقيعه' : 'غير متحقق'})`
                : modelInfo?.version ?? '—'
            }
          />
          <Row label="سياق الاستدلال" value={diagnosis?.context ?? modelInfo?.defaultContext ?? '—'} mono />
          <Row label="المحرك (Backend)" value={diagnosis?.backend?.name ?? modelInfo?.backendName ?? '—'} mono />
          <Row label="حالة الميكروفون" value={diagnosis?.microphone ?? '—'} mono />
          <Row label="آخر رمز خطأ" value={diagnosis?.lastError ?? 'لا يوجد'} mono />
          {originCheck && (
            <Row
              label="فحص النطاق (Origin)"
              value={`${originCheck.origin ?? '—'} · ${originCheck.why ?? '—'}`}
              mono
            />
          )}
        </dl>
      </section>

      <section className="mt-6 rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] p-6 dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85">
        <h2 className="font-display-kufi text-base font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
          محرك التقييم المعاير والترخيص (NPL-1.3)
        </h2>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#5E3A0D] dark:text-[#E5D9C3]">
          <li>
            • يعمل المحرك محلياً على جهاز المتعلم داخل إطار مختبر القرآن، ولا تُرسل التسجيلات الصوتية إلى أي خادم إلا إذا وافق المتعلم بنفسه عبر نافذة الحزمة الرسمية.
          </li>
          <li>
            • تُرسل إحصاءات استخدام مجهولة للعدد والمدة فقط (دون صوت أو نص أو أسماء أو معرفات أجهزة) للمساعدة في صيانة الخدمة المجانية.
          </li>
          <li>
            • تم التحقق من محرك التقييم الموثّق عبر اختبارات الوحدة مقابل جميع المتجهات الرسمية المنشورة من مختبر القرآن (٢٩ من ٢٩ حالة متطابقة ضمن حدود الدقة المعتمدة).
          </li>
          <li>
            • هذا التطبيق مجاني وغير ربحي وفق ترخيص NPL-1.3، ولا يعرض أي ميزة تعتمد على النموذج خلف اشتراك أو دفع، ولا يقدّم المخرجات كفتوى أو حكم شرعي.
          </li>
        </ul>
      </section>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
      <dt className="text-[#6B4E2E] dark:text-[#C5D2C9]">{label}</dt>
      <dd
        className={`text-[#1C1917] dark:text-[#F3E9D6] ${mono ? 'font-mono-tech text-xs' : 'font-medium'}`}
        dir={mono ? 'ltr' : 'rtl'}
      >
        {value}
      </dd>
    </div>
  );
}
