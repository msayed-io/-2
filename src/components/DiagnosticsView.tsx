import { Play, RefreshCw } from 'lucide-react';
import {
  toArabicIndic,
  type MasterySummary,
  type OriginCheckResult,
  type SelfCheckReport,
  type TajweedDiagnosis,
} from '../engine';

interface DiagnosticsViewProps {
  diagnosis: TajweedDiagnosis | null;
  originCheck: OriginCheckResult | null;
  modelInfo: {
    id: string;
    version: string;
    defaultContext: string;
    selectedContext: string;
    chunkMs: number;
    availableContexts: string[];
    calibrationSha256: string | null;
    backendName: string;
    hasConfHead: boolean;
  } | null;
  selfCheck: SelfCheckReport | null;
  masterySummary?: MasterySummary | null;
  onRefresh: () => void;
  onRunSelfCheck?: () => void;
  selfCheckRunning?: boolean;
}

export function DiagnosticsView({
  diagnosis,
  originCheck,
  modelInfo,
  selfCheck,
  masterySummary,
  onRefresh,
  onRunSelfCheck,
  selfCheckRunning,
}: DiagnosticsViewProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141413] dark:text-[#F5F2EA]">
            تشخيص الحزمة والخصوصية
          </h2>
          <p className="mt-0.5 text-xs text-[#6B655B] dark:text-white/55">
            بيانات حية من التقرير التشخيصي الرسمي لحزمة TajweedFormer SDK 4.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onRunSelfCheck && (
            <button
              type="button"
              disabled={selfCheckRunning}
              onClick={onRunSelfCheck}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-black/12 px-3.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-black/5 disabled:opacity-45 dark:border-white/15 dark:text-white/85 dark:hover:bg-white/10"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{selfCheckRunning ? 'جارٍ الفحص...' : 'فحص المعايرة والعيّنة'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-black/12 px-3.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-black/5 dark:border-white/15 dark:text-white/85 dark:hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>تحديث التقرير</span>
          </button>
        </div>
      </div>

      <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
        <dl className="divide-y divide-black/8 text-xs dark:divide-white/10">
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
          <Row
            label="سياق الاستدلال النشط"
            value={
              modelInfo
                ? `${modelInfo.selectedContext} (${modelInfo.chunkMs} ms)`
                : diagnosis?.context ?? '—'
            }
            mono
          />
          <Row
            label="رأس الثقة الصوتي (conf)"
            value={modelInfo ? (modelInfo.hasConfHead ? 'مفعّل' : 'غير متوفر') : '—'}
          />
          <Row
            label="بصمة المعايرة (calibration)"
            value={modelInfo?.calibrationSha256 ? `${modelInfo.calibrationSha256.slice(0, 16)}…` : 'غير متوفرة'}
            mono={Boolean(modelInfo?.calibrationSha256)}
          />
          <Row label="المحرك (Backend)" value={diagnosis?.backend?.name ?? modelInfo?.backendName ?? '—'} mono />
          <Row label="حالة الميكروفون" value={diagnosis?.microphone ?? '—'} mono />
          <Row label="الحزم المتساقطة (Dropped)" value={String(diagnosis?.droppedChunks ?? 0)} mono />
          <Row
            label="آخر رمز خطأ"
            value={diagnosis?.lastError ?? 'لا يوجد'}
            mono={Boolean(diagnosis?.lastError)}
          />
          {selfCheck && (
            <Row
              label="الفحص الذاتي الصامت"
              value={
                selfCheck.passed
                  ? `ناجح · ${selfCheck.clipName} · أول دفعة ${selfCheck.firstChunkLatencyMs ?? '—'} ms`
                  : `تنبيه · ${selfCheck.clipName}`
              }
            />
          )}
          {originCheck && (
            <Row
              label="فحص النطاق (Origin)"
              value={`${originCheck.origin ?? '—'} · ${originCheck.why ?? '—'}`}
            />
          )}
        </dl>
      </section>

      {masterySummary && masterySummary.reviewedWords > 0 && (
        <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
          <h3 className="text-xs font-bold text-[#141413] dark:text-[#F5F2EA]">
            استمرارية الجلسة ومؤشر الإتقان
          </h3>
          <dl className="mt-2 divide-y divide-black/8 text-xs dark:divide-white/10">
            <Row
              label="الكلمات المقيّمة في السورة"
              value={`${toArabicIndic(masterySummary.reviewedWords)} (${toArabicIndic(masterySummary.matchedWords)} متطابقة)`}
            />
            <Row
              label="الآيات المكتملة"
              value={toArabicIndic(masterySummary.completedAyahs.length)}
            />
            <Row
              label="مواضع المراجعة المتبقية"
              value={toArabicIndic(masterySummary.weakSpots.length)}
            />
          </dl>
        </section>
      )}

      <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
        <h3 className="text-xs font-bold text-[#141413] dark:text-[#F5F2EA]">
          محرك التقييم المعاير والترخيص (NPL-1.3)
        </h3>
        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4A463E] dark:text-white/65">
          <li>• يعمل المحرك محلياً على جهاز المتعلم داخل إطار مختبر القرآن دون رفع الصوت إلا بموافقة صريحة.</li>
          <li>• تُرسل إحصاءات استخدام مجهولة للعدد والمدة فقط لصيانة الخدمة المجانية.</li>
          <li>• تم التحقق من محرك التقييم مقابل جميع المتجهات الرسمية المنشورة من مختبر القرآن (٢٩ من ٢٩ حالة).</li>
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
