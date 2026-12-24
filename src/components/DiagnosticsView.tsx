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
          <h1 className="text-2xl font-bold text-[#13201C] dark:text-[#F0EDE5]">
            تشخيص الحزمة والخصوصية
          </h1>
          <p className="mt-1 text-sm text-[#55635D] dark:text-[#9CB0A8]">
            بيانات حية مباشرة من التقرير التشخيصي الرسمي لحزمة TajweedFormer SDK 4.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#13201C]/15 bg-white px-4 py-2 text-sm font-medium text-[#13201C] transition-colors hover:bg-[#FAF8F4] dark:border-white/15 dark:bg-[#141D1A] dark:text-[#F0EDE5] dark:hover:bg-white/5"
        >
          <RefreshCw className="h-4 w-4" />
          <span>تحديث التقرير</span>
        </button>
      </div>

      <section className="mt-6 rounded-2xl border border-[#13201C]/10 bg-white p-6 dark:border-white/10 dark:bg-[#141D1A]">
        <h2 className="text-base font-semibold text-[#13201C] dark:text-[#F0EDE5]">
          حالة المحرك المحلي
        </h2>
        <dl className="mt-4 divide-y divide-[#13201C]/8 text-sm dark:divide-white/8">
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

      <section className="mt-6 rounded-2xl border border-[#13201C]/10 bg-white p-6 dark:border-white/10 dark:bg-[#141D1A]">
        <h2 className="text-base font-semibold text-[#13201C] dark:text-[#F0EDE5]">
          محرك التقييم المعاير والترخيص (NPL-1.3)
        </h2>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[#35453F] dark:text-[#C4D3CD]">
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
      <dt className="text-[#55635D] dark:text-[#9CB0A8]">{label}</dt>
      <dd
        className={`text-[#13201C] dark:text-[#F0EDE5] ${mono ? 'font-mono-tech text-xs' : 'font-medium'}`}
        dir={mono ? 'ltr' : 'rtl'}
      >
        {value}
      </dd>
    </div>
  );
}
