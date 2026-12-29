import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Download,
  Loader2,
  Mic,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { type ModelDownloadInfo } from '../engine';

interface ModelDownloadDialogProps {
  info: ModelDownloadInfo;
  onStartDownload: () => void;
  onClose: () => void;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '٠';
  const mb = bytes / (1024 * 1024);
  return mb.toFixed(1);
}

const BADGE_MAP: Record<
  ModelDownloadInfo['state'],
  { label: string; toneClass: string }
> = {
  checking: {
    label: 'جارٍ الفحص',
    toneClass:
      'border-black/12 bg-black/[0.05] text-[#4A463E] dark:border-white/15 dark:bg-white/[0.08] dark:text-white/75',
  },
  needs_download: {
    label: 'غير منزّل',
    toneClass:
      'border-black/12 bg-black/[0.05] text-[#4A463E] dark:border-white/15 dark:bg-white/[0.08] dark:text-white/75',
  },
  downloading: {
    label: 'جارٍ التنزيل',
    toneClass:
      'border-[#3B82F6]/30 bg-[#3B82F6]/12 text-[#1E40AF] dark:border-[#60A5FA]/35 dark:bg-[#3B82F6]/16 dark:text-[#93C5FD]',
  },
  warming: {
    label: 'جارٍ التهيئة',
    toneClass:
      'border-[#F59E0B]/35 bg-[#F59E0B]/14 text-[#92400E] dark:border-[#FBBF24]/35 dark:bg-[#F59E0B]/16 dark:text-[#FCD34D]',
  },
  ready: {
    label: 'جاهز محلياً',
    toneClass:
      'border-[#10B981]/30 bg-[#10B981]/12 text-[#065F46] dark:border-[#34D399]/35 dark:bg-[#10B981]/16 dark:text-[#6EE7B7]',
  },
  error: {
    label: 'تعذر التنزيل',
    toneClass:
      'border-[#EF4444]/35 bg-[#EF4444]/12 text-[#991B1B] dark:border-[#F87171]/35 dark:bg-[#EF4444]/16 dark:text-[#FCA5A5]',
  },
};

export function ModelDownloadDialog({
  info,
  onStartDownload,
  onClose,
}: ModelDownloadDialogProps) {
  const prevStateRef = useRef(info.state);
  const badge = BADGE_MAP[info.state];

  const isDownloading = info.state === 'downloading';
  const isWarming = info.state === 'warming';
  const isChecking = info.state === 'checking';
  const isReady = info.state === 'ready';
  const isError = info.state === 'error';
  const isBusy = isDownloading || isWarming || isChecking;
  const pct = Math.max(0, Math.min(100, Math.round(info.percent)));

  // Auto-close smoothly after a fresh download finishes warming up so user can tap Mic immediately
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = info.state;
    if ((prev === 'downloading' || prev === 'warming') && info.state === 'ready') {
      const timer = window.setTimeout(() => {
        onClose();
      }, 650);
      return () => window.clearTimeout(timer);
    }
  }, [info.state, onClose]);

  const effectiveTotalBytes = info.bytesTotal > 0 ? info.bytesTotal : 55.5 * 1024 * 1024;
  const storedMb = info.storedBytes > 0 ? formatMegabytes(info.storedBytes) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="تنزيل النموذج الصوتي"
      data-testid="model-download-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-3xl border border-black/12 bg-[#FBF8F1] p-6 text-[#141413] shadow-2xl dark:border-white/14 dark:bg-[#101113] dark:text-[#F5F2EA]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold">تنزيل النموذج الصوتي المحلي</h2>
              <span
                data-testid="model-download-status-badge"
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.toneClass}`}
              >
                {badge.label}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#6B655B] dark:text-white/55">
              يُنزَّل نموذج التعرّف الصوتي والتجويد مرّة واحدة فقط على جهازك (~٥٥٫٥ ميجابايت) ليعمل مباشرةً بسرعة فائقة ودون اتصال بالإنترنت.
            </p>
          </div>
          {!isBusy && (
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق نافذة النموذج الصوتي"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#4A463E] hover:bg-black/6 dark:text-white/70 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Highlights Grid */}
        <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl border border-black/8 bg-black/[0.025] p-3 text-center text-xs dark:border-white/10 dark:bg-white/[0.04]">
          <div>
            <div className="text-[10px] text-[#6B655B] dark:text-white/50">الحجم التقديري</div>
            <div className="tabular-nums mt-0.5 font-bold">
              {storedMb ? `${storedMb} م.ب` : '٥٥٫٥ م.ب'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#6B655B] dark:text-white/50">مكان التشغيل</div>
            <div className="mt-0.5 inline-flex items-center gap-1 font-bold">
              <Cpu className="h-3.5 w-3.5 opacity-75" />
              <span>محلي على الجهاز</span>
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#6B655B] dark:text-white/50">الخصوصية</div>
            <div className="mt-0.5 inline-flex items-center gap-1 font-bold text-[#065F46] dark:text-[#6EE7B7]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>كاملة</span>
            </div>
          </div>
        </div>

        {/* Live Download / Warmup Progress */}
        {(isDownloading || isWarming || isChecking || isReady) && (
          <div className="mt-5 space-y-2 rounded-2xl border border-black/8 bg-black/[0.025] p-4 dark:border-white/10 dark:bg-white/[0.04]">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-[#141413] dark:text-[#F5F2EA]">
                {(isDownloading || isWarming || isChecking) && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin opacity-75" />
                )}
                <span>
                  {isChecking
                    ? 'جارٍ التحقق من مساحة الجهاز...'
                    : isDownloading
                      ? 'جارٍ تنزيل ملفات النموذج والتحقق منها...'
                      : isWarming
                        ? 'جارٍ التثبيت وتهيئة المحرك الصوتي للعمل الفوري...'
                        : 'اكتمل التثبيت والتهيئة بنجاح'}
                </span>
              </span>
              {!isChecking && (
                <span
                  dir="ltr"
                  data-testid="model-download-percent"
                  className="tabular-nums font-bold"
                >
                  {isReady || isWarming ? '100%' : `${pct}%`}
                </span>
              )}
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  isReady
                    ? 'bg-[#10B981]'
                    : isWarming
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#141413] dark:bg-[#F5F2EA]'
                }`}
                style={{
                  width: `${isChecking ? 12 : isWarming || isReady ? 100 : Math.max(2, pct)}%`,
                }}
              />
            </div>

            {isDownloading && (
              <p className="tabular-nums text-[11px] text-[#6B655B] dark:text-white/55">
                {info.bytesTotal > 0
                  ? `تم تنزيل ${formatMegabytes(info.bytesDone)} ميجابايت من ${formatMegabytes(effectiveTotalBytes)} ميجابايت`
                  : 'جارٍ بدء التحميل من الخادم...'}
              </p>
            )}
            {isWarming && (
              <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                لحظات قليلة لفتح النموذج في الذاكرة المحلية وتجهيز الميكروفون الفوري.
              </p>
            )}
          </div>
        )}

        {/* Ready Banner */}
        {isReady && (
          <div className="mt-4 flex items-center gap-2.5 rounded-2xl border border-[#10B981]/30 bg-[#10B981]/10 px-4 py-3 text-xs text-[#065F46] dark:border-[#34D399]/30 dark:bg-[#10B981]/12 dark:text-[#6EE7B7]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              النموذج مثبت محلياً وجاهز للعمل فوراً بدون إنترنت
              {info.modelVersion ? ` (الإصدار ${info.modelVersion})` : ''}.
            </span>
          </div>
        )}

        {/* Error Box */}
        {isError && (
          <div
            role="alert"
            data-testid="model-download-error"
            className="mt-4 rounded-2xl border border-[#EF4444]/35 bg-[#EF4444]/8 p-4 text-xs text-[#991B1B] dark:border-[#F87171]/35 dark:bg-[#EF4444]/12 dark:text-[#FCA5A5]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-bold">تعذر إتمام تنزيل النموذج</div>
                <p className="mt-1 leading-relaxed">
                  {info.errorMessage || 'تحقق من اتصال الإنترنت ثم أعد المحاولة. سيُستكمل التحميل من حيث توقف.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5">
          {!isBusy && !isReady && (
            <button
              type="button"
              data-testid="model-start-download-btn"
              onClick={onStartDownload}
              className="inline-flex items-center gap-2 rounded-full bg-[#141413] px-5 py-2.5 text-xs font-bold text-white transition-opacity hover:opacity-90 dark:bg-[#F5F2EA] dark:text-[#141413]"
            >
              {isError ? <RefreshCw className="h-4 w-4" /> : <Download className="h-4 w-4" />}
              <span>{isError ? 'إعادة المحاولة' : 'تنزيل النموذج وتهيئته'}</span>
            </button>
          )}

          {isReady && (
            <button
              type="button"
              data-testid="model-ready-close-btn"
              onClick={onClose}
              className="inline-flex items-center gap-2 rounded-full bg-[#141413] px-5 py-2.5 text-xs font-bold text-white transition-opacity hover:opacity-90 dark:bg-[#F5F2EA] dark:text-[#141413]"
            >
              <Mic className="h-4 w-4" />
              <span>ابدأ التلاوة الآن</span>
            </button>
          )}

          {!isBusy && !isReady && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-black/12 px-4 py-2.5 text-xs font-medium text-[#6B655B] hover:bg-black/5 dark:border-white/15 dark:text-white/70 dark:hover:bg-white/10"
            >
              لاحقاً
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
