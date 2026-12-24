import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Download,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { toArabicIndic } from '../engine/labelsAr';
import type { QcfPackManagerState } from '../hooks/useQcfFont';
import { QCF_FONT_PACK_TAG, QCF_FONT_PACK_VERSION, QCF_TOTAL_PAGES } from '../services/QcfFontStorage';

interface MushafFontsDialogProps {
  manager: QcfPackManagerState;
  onClose: () => void;
  onEnterReader: () => void;
}

const STATUS_BADGE: Record<
  QcfPackManagerState['uiState'],
  { label: string; toneClass: string }
> = {
  ready: {
    label: 'جاهز',
    toneClass:
      'border-[#10B981]/30 bg-[#10B981]/12 text-[#065F46] dark:border-[#34D399]/35 dark:bg-[#10B981]/16 dark:text-[#6EE7B7]',
  },
  downloading: {
    label: 'جارٍ التنزيل',
    toneClass:
      'border-[#3B82F6]/30 bg-[#3B82F6]/12 text-[#1E40AF] dark:border-[#60A5FA]/35 dark:bg-[#3B82F6]/16 dark:text-[#93C5FD]',
  },
  needs_update: {
    label: 'بحاجة للتحديث',
    toneClass:
      'border-[#F59E0B]/35 bg-[#F59E0B]/14 text-[#92400E] dark:border-[#FBBF24]/35 dark:bg-[#F59E0B]/16 dark:text-[#FCD34D]',
  },
  failed: {
    label: 'فشل التنزيل',
    toneClass:
      'border-[#EF4444]/35 bg-[#EF4444]/12 text-[#991B1B] dark:border-[#F87171]/35 dark:bg-[#EF4444]/16 dark:text-[#FCA5A5]',
  },
  needs_download: {
    label: 'غير منزّل',
    toneClass:
      'border-black/12 bg-black/[0.05] text-[#4A463E] dark:border-white/15 dark:bg-white/[0.08] dark:text-white/75',
  },
};

export function MushafFontsDialog({
  manager,
  onClose,
  onEnterReader,
}: MushafFontsDialogProps) {
  const prevStateRef = useRef(manager.uiState);
  const badge = STATUS_BADGE[manager.uiState];

  // Auto-transition to reader only when a live download transitions to 'ready'
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = manager.uiState;
    if (prev === 'downloading' && manager.uiState === 'ready') {
      const timer = window.setTimeout(() => {
        onEnterReader();
      }, 650);
      return () => window.clearTimeout(timer);
    }
  }, [manager.uiState, onEnterReader]);

  const isDownloading = manager.uiState === 'downloading';
  const isReady = manager.uiState === 'ready';
  const isFailed = manager.uiState === 'failed';
  const needsUpdate = manager.uiState === 'needs_update';
  const pct = Math.max(0, Math.min(100, Math.round(manager.progress.percent)));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="تنزيل خطوط المصحف الشريف"
      data-testid="mushaf-fonts-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-3xl border border-black/12 bg-[#FBF8F1] p-6 text-[#141413] shadow-2xl dark:border-white/14 dark:bg-[#101113] dark:text-[#F5F2EA]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold">تنزيل خطوط المصحف الشريف</h2>
              <span
                data-testid="qcf-pack-status-badge"
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.toneClass}`}
              >
                {badge.label}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#6B655B] dark:text-white/55">
              حزمة خطوط QCF V2 الأصلية لجميع صفحات المصحف (٦٠٤ صفحة · ~٩٧٫٨ ميجابايت) للعمل دون اتصال.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة خطوط المصحف"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#4A463E] hover:bg-black/6 dark:text-white/70 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Metadata Summary */}
        <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl border border-black/8 bg-black/[0.025] p-3 text-center text-xs dark:border-white/10 dark:bg-white/[0.04]">
          <div>
            <div className="text-[10px] text-[#6B655B] dark:text-white/50">الصفحات المخزنة</div>
            <div className="tabular-nums mt-0.5 font-bold">
              {toArabicIndic(manager.storedCount)} / {toArabicIndic(QCF_TOTAL_PAGES)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#6B655B] dark:text-white/50">إصدار الحزمة</div>
            <div dir="ltr" className="font-mono-tech mt-0.5 truncate text-[11px] font-medium">
              {manager.metadata?.fontPackVersion ?? QCF_FONT_PACK_VERSION}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#6B655B] dark:text-white/50">الإصدار المرجعي</div>
            <div dir="ltr" className="font-mono-tech mt-0.5 truncate text-[11px] font-medium">
              {QCF_FONT_PACK_TAG}
            </div>
          </div>
        </div>

        {/* Progress Bar & Stage */}
        {(isDownloading || isReady) && (
          <div className="mt-5 space-y-2 rounded-2xl border border-black/8 bg-black/[0.025] p-4 dark:border-white/10 dark:bg-white/[0.04]">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#141413] dark:text-[#F5F2EA]">
                {manager.progress.stage}
              </span>
              <span dir="ltr" data-testid="qcf-download-percent" className="tabular-nums font-bold">
                {pct}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  isReady
                    ? 'bg-[#10B981]'
                    : 'bg-[#141413] dark:bg-[#F5F2EA]'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            {manager.progress.detail && (
              <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                {manager.progress.detail}
              </p>
            )}
          </div>
        )}

        {/* Ready Confirmation */}
        {isReady && (
          <div className="mt-4 flex items-center gap-2.5 rounded-2xl border border-[#10B981]/30 bg-[#10B981]/10 px-4 py-3 text-xs text-[#065F46] dark:border-[#34D399]/30 dark:bg-[#10B981]/12 dark:text-[#6EE7B7]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              تم التحقق من سلامة ٦٠٤ ملفاً بصيغة WOFF2 وحفظها في IndexedDB. الخطوط جاهزة للعمل دون اتصال.
            </span>
          </div>
        )}

        {/* Human-readable Error Box */}
        {(isFailed || needsUpdate) && manager.error && (
          <div
            role="alert"
            data-testid="qcf-download-error"
            className="mt-4 rounded-2xl border border-[#EF4444]/35 bg-[#EF4444]/8 p-4 text-xs text-[#991B1B] dark:border-[#F87171]/35 dark:bg-[#EF4444]/12 dark:text-[#FCA5A5]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-bold">{manager.error.categoryLabel}</div>
                <p className="mt-1 leading-relaxed">{manager.error.message}</p>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {!isDownloading && !isReady && (
              <button
                type="button"
                data-testid="qcf-start-download"
                disabled={manager.checking}
                onClick={() => void manager.startDownload()}
                className="inline-flex items-center gap-2 rounded-full bg-[#141413] px-5 py-2.5 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-[#F5F2EA] dark:text-[#141413]"
              >
                {isFailed ? (
                  <RefreshCw className="h-4 w-4" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>
                  {isFailed
                    ? 'إعادة المحاولة'
                    : needsUpdate
                      ? 'تحديث خطوط المصحف'
                      : 'بدء التنزيل'}
                </span>
              </button>
            )}

            {isDownloading && (
              <button
                type="button"
                data-testid="qcf-cancel-download"
                onClick={() => manager.cancelDownload()}
                className="inline-flex items-center gap-2 rounded-full border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs font-bold text-[#991B1B] hover:bg-[#EF4444]/15 dark:text-[#FCA5A5]"
              >
                <X className="h-4 w-4" />
                <span>إلغاء التنزيل</span>
              </button>
            )}

            {isReady && (
              <button
                type="button"
                data-testid="qcf-enter-reader"
                onClick={onEnterReader}
                className="inline-flex items-center gap-2 rounded-full bg-[#141413] px-5 py-2.5 text-xs font-bold text-white transition-opacity hover:opacity-90 dark:bg-[#F5F2EA] dark:text-[#141413]"
              >
                <BookOpen className="h-4 w-4" />
                <span>الانتقال إلى القارئ</span>
              </button>
            )}
          </div>

          {(isReady || manager.storedCount > 0 || isFailed || needsUpdate) && !isDownloading && (
            <button
              type="button"
              data-testid="qcf-delete-fonts"
              onClick={() => void manager.deleteAllFonts()}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3.5 py-2 text-xs font-medium text-[#6B655B] transition-colors hover:border-[#EF4444]/40 hover:text-[#991B1B] dark:border-white/15 dark:text-white/65 dark:hover:text-[#FCA5A5]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>حذف جميع الخطوط</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
