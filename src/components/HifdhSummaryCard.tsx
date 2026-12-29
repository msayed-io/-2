import { RotateCcw, X } from 'lucide-react';
import { toArabicIndic, type HifdhSessionSummary } from '../ui/recitationShell';

interface HifdhSummaryCardProps {
  summary: HifdhSessionSummary;
  onRetry: () => void;
  onClose: () => void;
}

export function HifdhSummaryCard({ summary, onRetry, onClose }: HifdhSummaryCardProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ملخص جلسة التسميع"
      data-testid="hifdh-summary-card"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-black/10 bg-[#FAF7F2] p-5 text-[#141413] shadow-2xl dark:border-white/12 dark:bg-[#141416] dark:text-[#F5F2EA]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">ملخص التسميع</h2>
            <p className="mt-0.5 text-xs text-[#6B655B] dark:text-white/60">
              ملخص مختصر للآيات التي تم تسميعها والتنبيهات المسجّلة
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق ملخص التسميع"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#6B655B] hover:bg-black/6 dark:text-white/60 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
          <div className="rounded-xl bg-[#1B7A54]/10 px-1.5 py-3 dark:bg-[#34D399]/12">
            <div className="tabular-nums text-lg font-bold text-[#14533B] dark:text-[#6EE7B7]">
              {toArabicIndic(summary.accuracyPct)}٪
            </div>
            <div className="mt-0.5 text-[10px] text-[#14533B]/85 dark:text-[#6EE7B7]/85">الدرجة</div>
          </div>
          <div className="rounded-xl bg-black/4 px-1.5 py-3 dark:bg-white/6">
            <div className="tabular-nums text-lg font-bold">{toArabicIndic(summary.matchedCount)}</div>
            <div className="mt-0.5 text-[10px] text-[#6B655B] dark:text-white/60">إتقان</div>
          </div>
          <div className="rounded-xl bg-[#D97706]/10 px-1.5 py-3 dark:bg-[#FBBF24]/12">
            <div className="tabular-nums text-lg font-bold text-[#92400E] dark:text-[#FCD34D]">
              {toArabicIndic(summary.tajweedWarningsCount)}
            </div>
            <div className="mt-0.5 text-[10px] text-[#92400E]/85 dark:text-[#FCD34D]/85">تجويد/تشكيل</div>
          </div>
          <div className="rounded-xl bg-[#DC2626]/10 px-1.5 py-3 dark:bg-[#F87171]/12">
            <div className="tabular-nums text-lg font-bold text-[#991B1B] dark:text-[#FCA5A5]">
              {toArabicIndic(summary.missedCount + summary.hintsCount)}
            </div>
            <div className="mt-0.5 text-[10px] text-[#991B1B]/85 dark:text-[#FCA5A5]/85">أخطاء وتلميح</div>
          </div>
        </div>
        <p className="mt-2.5 text-center text-[11px] text-[#6B655B] dark:text-white/55">
          آيات مسمّعة: {toArabicIndic(summary.ayahsRecited)} · كلمات مقيّمة: {toArabicIndic(summary.totalEvaluatedWords)} · تلميحات: {toArabicIndic(summary.hintsCount)}
        </p>

        {summary.reviewItems.length > 0 ? (
          <div className="mt-4">
            <h3 className="text-xs font-semibold text-[#6B655B] dark:text-white/65">
              مواضع للمراجعة ({toArabicIndic(summary.reviewItems.length)})
            </h3>
            <ul className="no-scrollbar mt-2 max-h-48 space-y-1.5 overflow-y-auto">
              {summary.reviewItems.map((item) => (
                <li
                  key={item.wordKey}
                  className="flex items-center justify-between gap-3 rounded-xl bg-black/4 px-3 py-2 text-xs dark:bg-white/6"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-uthmani text-xl leading-none">{item.text || '—'}</span>
                    <span className="tabular-nums text-[11px] text-[#6B655B] dark:text-white/55">
                      آية {toArabicIndic(item.ayah)}
                    </span>
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      item.reason === 'hint'
                        ? 'bg-[#3B82F6]/15 text-[#1D4ED8] dark:text-[#93C5FD]'
                        : item.reason === 'missed'
                          ? 'bg-[#DC2626]/15 text-[#B91C1C] dark:text-[#FCA5A5]'
                          : 'bg-[#D97706]/15 text-[#92400E] dark:text-[#FCD34D]'
                    }`}
                  >
                    {item.reason === 'hint' ? 'تلميح' : item.detailAr ?? 'مراجعة'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-4 rounded-xl bg-[#1B7A54]/10 px-3.5 py-3 text-center text-xs font-medium text-[#14533B] dark:bg-[#34D399]/12 dark:text-[#6EE7B7]">
            ما شاء الله! تم التسميع دون تلميحات أو تنبيهات مرصودة.
          </p>
        )}

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[#141416] px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#141416]"
          >
            <RotateCcw className="h-4 w-4" />
            <span>إعادة التسميع</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-black/12 px-5 py-2.5 text-sm font-medium text-[#4A463E] hover:bg-black/5 dark:border-white/15 dark:text-white/80 dark:hover:bg-white/10"
          >
            متابعة
          </button>
        </div>
      </div>
    </div>
  );
}
