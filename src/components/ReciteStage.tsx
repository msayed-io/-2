import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Mic,
  Moon,
  Play,
  RotateCcw,
  Square,
  Sun,
  XCircle,
} from 'lucide-react';
import type { TajweedClip, TajweedDiagnosis, TajweedToken } from '@quran-lab/tajweedformer';
import type { AyahVerse, ChapterMeta } from '../data/quranLoader';
import {
  CHECK_STATUS_LABELS_AR,
  formatAyahCountAr,
  MADD_CLASS_LABELS_AR,
  PRESET_LABELS_AR,
  SITE_CLASS_LABELS_AR,
  toArabicIndic,
} from '../engine/labelsAr';
import type { SitePreset } from '../engine/types';
import type { AyahFeedbackSummary, WordFeedbackItem } from '../engine/wordFeedback';
import type { LiveTrackingSnapshot, TakeEvaluationState } from '../hooks/useTajweedSession';
import { MushafCapsuleStage } from './MushafCapsuleStage';

interface ReciteStageProps {
  chapter: ChapterMeta | null;
  verses: AyahVerse[];
  versesLoading: boolean;
  selectedAyah: number;
  onSelectAyah: (ayah: number) => void;
  onOpenSurahs: () => void;
  onOpenRules: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  sdkStatus: 'idle' | 'loading' | 'ready' | 'error';
  loadingLabel: string;
  downloadProgress: { done: number; total: number } | null;
  error: {
    code: string | null;
    message: string;
    isEmbeddedBlock?: boolean;
    detail?: string;
  } | null;
  listening: boolean;
  activeSource: 'mic' | 'clip' | null;
  evaluating: boolean;
  heardText: string;
  settledTokens: TajweedToken[];
  pendingTokens: TajweedToken[];
  isFinal: boolean;
  tracking: LiveTrackingSnapshot | null;
  wordFeedbackState: {
    byWordKey: Record<string, WordFeedbackItem>;
    byAyah: Record<number, AyahFeedbackSummary>;
    matchedCount: number;
    warningCount: number;
    missedCount: number;
  };
  sampleClips: readonly TajweedClip[];
  lastTake: TakeEvaluationState | null;
  sampleAutoResult: {
    clipName: string;
    text: string;
    diagnosis: TajweedDiagnosis | null;
    completedAt: string;
  } | null;
  preset: SitePreset;
  onChangePreset: (p: SitePreset) => void;
  optInUnverified: boolean;
  onToggleOptInUnverified: (val: boolean) => void;
  onSelectManualWord: (ayah: number, wordIndex: number) => void;
  onStartMic: (startAyah?: number, startWordIndex?: number) => void;
  onPlaySample: (clip?: TajweedClip) => void;
  onStop: () => void;
  onRetryInit: () => void;
  onClearFeedback: () => void;
}

export function ReciteStage({
  chapter,
  verses,
  versesLoading,
  selectedAyah,
  onSelectAyah,
  onOpenSurahs,
  onOpenRules,
  darkMode,
  onToggleDarkMode,
  sdkStatus,
  loadingLabel,
  downloadProgress,
  error,
  listening,
  activeSource,
  evaluating,
  heardText,
  settledTokens,
  pendingTokens,
  isFinal,
  tracking,
  wordFeedbackState,
  sampleClips,
  lastTake,
  sampleAutoResult,
  preset,
  onChangePreset,
  optInUnverified,
  onToggleOptInUnverified,
  onSelectManualWord,
  onStartMic,
  onPlaySample,
  onStop,
  onRetryInit,
  onClearFeedback,
}: ReciteStageProps) {
  const [showAllSurah, setShowAllSurah] = useState(true);

  const progressPct =
    downloadProgress && downloadProgress.total > 0
      ? Math.min(100, Math.round((downloadProgress.done / downloadProgress.total) * 100))
      : null;

  const flaggedSites = lastTake
    ? lastTake.result.sites.filter((s) => s.flagged[preset]?.site_class !== null)
    : [];
  const flaggedMadd = lastTake
    ? lastTake.result.madd.items.filter((m) => m.flagged.strict || m.flagged.balanced)
    : [];
  const flaggedQalqalah = lastTake
    ? lastTake.result.qalqalah.filter((q) => q.flagged.strict || q.flagged.balanced)
    : [];
  const flaggedGem = lastTake
    ? lastTake.result.gemination.filter((g) => g.flagged.strict || g.flagged.balanced)
    : [];

  const anyFlagged =
    flaggedSites.length > 0 ||
    flaggedMadd.length > 0 ||
    flaggedQalqalah.length > 0 ||
    flaggedGem.length > 0;

  const activeDisplayAyah = tracking?.activeAyah ?? selectedAyah;

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
      {/* Header Deck matching Ayah Capsule Studio emerald/gold card */}
      <section className="rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] px-5 py-4 shadow-sm sm:px-7 dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85 dark:shadow-[0_16px_40px_rgba(0,0,0,0.3)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#6B4E2E] dark:text-[#C5D2C9]">
              {chapter
                ? `سورة رقم ${toArabicIndic(chapter.id)} · ${chapter.revelationPlace === 'makkah' ? 'مكية' : 'مدنية'} · ${formatAyahCountAr(chapter.versesCount)}`
                : 'جارٍ تحميل بيانات السورة...'}
            </p>
            <h1 className="font-display-kufi mt-1 text-2xl font-bold tracking-tight text-[#8C5A2B] sm:text-3xl dark:text-[#DEAB65]">
              {chapter ? `سورة ${chapter.nameArabic}` : 'كبسولة تتبّع التلاوة'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Ayah Navigation */}
            <div className="flex items-center gap-1.5 rounded-xl border border-[#8C5A2B]/25 bg-[#EFE7D8] px-2 py-1 dark:border-[#DEAB65]/25 dark:bg-[#06201D]">
              <button
                type="button"
                disabled={!chapter || selectedAyah <= 1 || listening}
                onClick={() => onSelectAyah(Math.max(1, selectedAyah - 1))}
                aria-label="الآية السابقة"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#5E3A0D] transition-colors hover:bg-[#DEAB65]/20 disabled:opacity-35 dark:text-[#F3E9D6]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <span className="tabular-nums px-1.5 text-xs font-semibold text-[#1C1917] dark:text-[#F3E9D6]">
                آية {toArabicIndic(activeDisplayAyah)} /{' '}
                {chapter ? toArabicIndic(chapter.versesCount) : '—'}
              </span>
              <button
                type="button"
                disabled={!chapter || selectedAyah >= chapter.versesCount || listening}
                onClick={() =>
                  onSelectAyah(Math.min(chapter?.versesCount ?? selectedAyah, selectedAyah + 1))
                }
                aria-label="الآية التالية"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#5E3A0D] transition-colors hover:bg-[#DEAB65]/20 disabled:opacity-35 dark:text-[#F3E9D6]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            </div>

            {/* View Mode Selector */}
            <div
              role="tablist"
              aria-label="نمط عرض المصحف"
              className="flex items-center gap-1 rounded-xl border border-[#8C5A2B]/25 bg-[#EFE7D8] p-1 dark:border-[#DEAB65]/25 dark:bg-[#06201D]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={showAllSurah}
                onClick={() => setShowAllSurah(true)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  showAllSurah
                    ? 'bg-linear-to-b from-[#F0C987] to-[#C8924A] text-[#06201D]'
                    : 'text-[#5E3A0D] hover:text-[#1C1917] dark:text-[#C5D2C9] dark:hover:text-[#F3E9D6]'
                }`}
              >
                السورة كاملة
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!showAllSurah}
                onClick={() => setShowAllSurah(false)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  !showAllSurah
                    ? 'bg-linear-to-b from-[#F0C987] to-[#C8924A] text-[#06201D]'
                    : 'text-[#5E3A0D] hover:text-[#1C1917] dark:text-[#C5D2C9] dark:hover:text-[#F3E9D6]'
                }`}
              >
                الآية الحالية فقط
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenSurahs}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#8C5A2B]/30 bg-white/70 px-3.5 py-2 text-xs font-semibold text-[#5E3A0D] transition-colors hover:bg-white dark:border-[#DEAB65]/30 dark:bg-[#06201D]/60 dark:text-[#F3E9D6] dark:hover:bg-[#DEAB65]/15"
            >
              <BookOpen className="h-4 w-4 text-[#8C5A2B] dark:text-[#DEAB65]" />
              <span>تبديل السورة</span>
            </button>

            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#8C5A2B]/30 bg-white/70 text-[#5E3A0D] transition-colors hover:bg-white dark:border-[#DEAB65]/30 dark:bg-[#06201D]/60 dark:text-[#DEAB65] dark:hover:bg-[#DEAB65]/15"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </section>

      {/* Center Stage: Parchment Mushaf + Smooth Frosted Glass Ayah Capsule */}
      <section className="mt-5" aria-label="لوحة المصحف وكبسولة التتبع">
        <MushafCapsuleStage
          verses={verses}
          versesLoading={versesLoading}
          showAllSurah={showAllSurah}
          bismillahPre={Boolean(chapter?.bismillahPre)}
          selectedAyah={selectedAyah}
          totalVersesCount={chapter?.versesCount ?? verses.length}
          listening={listening}
          tracking={tracking}
          wordFeedbackByKey={wordFeedbackState.byWordKey}
          onSelectAyah={onSelectAyah}
          onSelectManualWord={onSelectManualWord}
          onSkipToNextAyah={(nextAyah) => {
            onClearFeedback();
            onSelectAyah(nextAyah);
            onSelectManualWord(nextAyah, 0);
          }}
          onRetryFromWord={(ayah, wordIndex) => {
            onClearFeedback();
            onSelectAyah(ayah);
            onStartMic(ayah, wordIndex);
          }}
          onOpenRules={onOpenRules}
        />
      </section>

      {/* Live Recitation & Streaming Capsule Deck */}
      <section className="mt-5 rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] p-5 sm:p-6 dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85 dark:shadow-[0_16px_40px_rgba(0,0,0,0.3)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display-kufi text-lg font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
              التتبع الصوتي المباشر والتلاوة
            </h2>
            <p className="mt-1 text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
              يُحاذى صوتك لحظياً فوق الكلمات عبر الوحدات المرجعية دون إصدار أحكام إلا بعد انتهاء التلاوة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {listening ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#B54534] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#993829]"
              >
                <Square className="h-4 w-4 fill-current" />
                <span>{activeSource === 'clip' ? 'إيقاف المقطع' : 'إنهاء التلاوة'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onStartMic(selectedAyah, tracking?.activeAyah === selectedAyah ? tracking.activeWordIndex : 0)}
                disabled={sdkStatus === 'loading'}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-linear-to-b from-[#F0C987] to-[#C8924A] px-5 py-2.5 text-sm font-semibold text-[#06201D] shadow-sm transition-all hover:brightness-105 disabled:opacity-50"
              >
                <Mic className="h-4 w-4" />
                <span>تلاوة من الآية {toArabicIndic(selectedAyah)}</span>
              </button>
            )}

            {import.meta.env.DEV && sampleClips.length > 0 && (
              <button
                type="button"
                onClick={() => onPlaySample(sampleClips[0])}
                disabled={listening || sdkStatus !== 'ready'}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#8C5A2B]/30 bg-white/75 px-4 py-2.5 text-sm font-semibold text-[#5E3A0D] transition-colors hover:bg-white disabled:opacity-45 dark:border-[#DEAB65]/30 dark:bg-[#06201D]/65 dark:text-[#F3E9D6] dark:hover:bg-[#DEAB65]/15"
              >
                <Play className="h-4 w-4 text-[#8C5A2B] dark:text-[#DEAB65]" />
                <span>تجربة مقطع عيّنة</span>
              </button>
            )}
          </div>
        </div>

        {/* SDK Loading / Progress */}
        {sdkStatus === 'loading' && (
          <div className="mt-4 rounded-xl border border-[#8C5A2B]/20 bg-[#EFE7D8] px-4 py-3 text-xs text-[#5E3A0D] dark:border-[#DEAB65]/20 dark:bg-[#06201D]/80 dark:text-[#F3E9D6]">
            <div className="flex items-center justify-between gap-4">
              <span>{loadingLabel}</span>
              {progressPct !== null && (
                <span className="tabular-nums font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
                  {toArabicIndic(progressPct)}٪
                </span>
              )}
            </div>
            {progressPct !== null && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                <div
                  className="h-full bg-linear-to-l from-[#F0C987] to-[#C8924A] transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* SDK Error Alert */}
        {error && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[#B54534]/35 bg-[#B54534]/10 px-4 py-3.5 text-sm text-[#7A271C] dark:border-[#E27B6B]/40 dark:bg-[#B54534]/20 dark:text-[#FFD6CE]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium leading-relaxed">{error.message}</p>
                {error.code && (
                  <p className="font-mono-tech mt-1 text-xs opacity-80">
                    رمز الخطأ: {error.code}
                    {error.detail ? ` (${error.detail})` : ''}
                  </p>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {error.isEmbeddedBlock && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-linear-to-b from-[#F0C987] to-[#C8924A] px-3 py-1.5 text-xs font-semibold text-[#06201D]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>فتح في تبويب مستقل</span>
                </a>
              )}
              <button
                type="button"
                onClick={onRetryInit}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-current/30 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          </div>
        )}

        {/* Auto-Reanchor Notification Line */}
        {tracking?.reanchored && (
          <div className="mt-4 rounded-xl border border-[#DEAB65]/35 bg-[#DEAB65]/12 px-4 py-2.5 text-xs font-medium text-[#5E3A0D] dark:text-[#F0C987]">
            تمت إعادة تموضع الكبسولة تلقائياً عند الآية {toArabicIndic(tracking.activeAyah)} (الكلمة{' '}
            {toArabicIndic(tracking.activeWordIndex + 1)}) لمتابعة القراءة من الموضع الجديد.
          </div>
        )}

        {/* Live Stream Strip: Settled vs Pending Tokens */}
        <div className="mt-4 rounded-xl border border-[#8C5A2B]/20 bg-[#EFE7D8]/70 p-4 dark:border-[#DEAB65]/20 dark:bg-[#06201D]/80">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
            <span>ما يسمعه النموذج</span>
            <span>
              {listening
                ? 'جارٍ الاستماع والتتبع...'
                : evaluating
                  ? 'جارٍ تشغيل محرك التقييم المعاير...'
                  : isFinal && heardText
                    ? 'الناتج النهائي للتلاوة'
                    : 'اضغط على زر التلاوة أو انقر على أي كلمة في المصحف لتحديد نقطة البدء'}
            </span>
          </div>

          <div
            data-testid="heard-output"
            className="mt-2.5 min-h-[2.75rem] text-lg leading-relaxed text-[#1C1917] sm:text-xl dark:text-[#F3E9D6]"
            dir="rtl"
          >
            {heardText ? (
              settledTokens.length > 0 || pendingTokens.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 leading-loose">
                  {settledTokens.map((t, idx) =>
                    t.name === '|' ? (
                      <span
                        key={`s-${idx}`}
                        aria-hidden="true"
                        className="mx-1.5 inline-block h-4 w-px bg-[#8C5A2B]/30 dark:bg-[#DEAB65]/30"
                      />
                    ) : (
                      <span key={`s-${idx}`} className="inline-block" dir="ltr">
                        {t.name}
                      </span>
                    ),
                  )}
                  {pendingTokens.map((t, idx) =>
                    t.name === '|' ? (
                      <span
                        key={`p-${idx}`}
                        aria-hidden="true"
                        className="mx-1.5 inline-block h-4 w-px bg-[#DEAB65]/40"
                      />
                    ) : (
                      <span
                        key={`p-${idx}`}
                        className="inline-block text-[#8C5A2B] opacity-75 dark:text-[#DEAB65]"
                        dir="ltr"
                      >
                        {t.name}
                      </span>
                    ),
                  )}
                </div>
              ) : (
                <span>{heardText}</span>
              )
            ) : (
              <span className="text-sm text-[#6B4E2E]/80 dark:text-[#A8BDB2]">
                في انتظار بدء التلاوة — تظهر المقاطع الصوتية المسموعة هنا فور النطق.
              </span>
            )}
          </div>
        </div>

        {/* Dev-only automated ?quranlab-sample proof container */}
        {import.meta.env.DEV && sampleAutoResult && (
          <div
            data-testid="ql-sample-output"
            className="mt-4 rounded-xl border border-[#DEAB65]/30 bg-[#DEAB65]/10 p-4 text-xs text-[#1C1917] dark:text-[#F3E9D6]"
          >
            <div className="font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
              نتيجة الفحص الآلي للمقطع العيّنة ({sampleAutoResult.clipName})
            </div>
            <p className="mt-1.5 text-sm">{sampleAutoResult.text}</p>
            <pre
              className="font-mono-tech mt-2 max-h-40 overflow-auto rounded bg-black/10 p-2 text-[11px] dark:bg-black/35"
              dir="ltr"
            >
              {JSON.stringify(sampleAutoResult.diagnosis, null, 2)}
            </pre>
          </div>
        )}
      </section>

      {/* Post-Take Calibrated Evaluation Report */}
      {lastTake && (
        <section className="mt-5 rounded-[18px_18px_6px_6px] border border-[#8C5A2B]/25 bg-[#FBF3E6] p-5 sm:p-7 dark:border-[#DEAB65]/25 dark:bg-[#0C332E]/85 dark:shadow-[0_16px_40px_rgba(0,0,0,0.3)]">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#8C5A2B]/20 pb-4 dark:border-[#DEAB65]/20">
            <div>
              <h2 className="font-display-kufi text-lg font-semibold text-[#8C5A2B] dark:text-[#DEAB65]">
                تقرير التقييم المعاير (
                {lastTake.fromAyah === lastTake.toAyah
                  ? `الآية ${toArabicIndic(lastTake.fromAyah)}`
                  : `الآيات ${toArabicIndic(lastTake.fromAyah)} – ${toArabicIndic(lastTake.toAyah)}`}
                )
              </h2>
              <p className="mt-1 text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
                السياق: {lastTake.contextName} · المستوى: {PRESET_LABELS_AR[preset].title} · انقر
                على أي كلمة ملونة في المصحف لعرض التفاصيل والخيارات
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="مستوى الدقة"
                value={preset}
                onChange={(e) => onChangePreset(e.target.value as SitePreset)}
                className="rounded-xl border border-[#8C5A2B]/30 bg-[#EFE7D8] px-3 py-1.5 text-xs font-semibold text-[#1C1917] dark:border-[#DEAB65]/30 dark:bg-[#06201D] dark:text-[#F3E9D6]"
              >
                {(['strict', 'balanced', 'sensitive', 'very_sensitive'] as SitePreset[]).map(
                  (p) => (
                    <option key={p} value={p}>
                      {PRESET_LABELS_AR[p].title}
                    </option>
                  ),
                )}
              </select>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#5E3A0D] dark:text-[#C5D2C9]">
                <input
                  type="checkbox"
                  checked={optInUnverified}
                  onChange={(e) => onToggleOptInUnverified(e.target.checked)}
                  className="h-4 w-4 accent-[#DEAB65]"
                />
                <span>إظهار الفحوص غير المتحقق منها بعد</span>
              </label>
            </div>
          </div>

          {/* Dual-coded Summary Strip (Icon + Text + Tabular Counts) */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex items-center justify-between rounded-xl border border-[#1B7A54]/30 bg-[#1B7A54]/8 px-4 py-3 dark:bg-[#1B7A54]/18">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#14533B] dark:text-[#86E0B8]">
                <CheckCircle2 className="h-4 w-4" />
                <span>كلمات متطابقة</span>
              </span>
              <span className="tabular-nums text-base font-bold text-[#14533B] dark:text-[#86E0B8]">
                {toArabicIndic(wordFeedbackState.matchedCount)}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[#B87314]/35 bg-[#DEAB65]/18 px-4 py-3 dark:bg-[#DEAB65]/15">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#6E450A] dark:text-[#F0C987]">
                <AlertTriangle className="h-4 w-4" />
                <span>تنبيه تجويد أو تشكيل</span>
              </span>
              <span className="tabular-nums text-base font-bold text-[#6E450A] dark:text-[#F0C987]">
                {toArabicIndic(wordFeedbackState.warningCount)}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[#B54534]/35 bg-[#B54534]/10 px-4 py-3 dark:bg-[#B54534]/20">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#8F2418] dark:text-[#FFB8AC]">
                <XCircle className="h-4 w-4" />
                <span>موضع للمراجعة أو التخطي</span>
              </span>
              <span className="tabular-nums text-base font-bold text-[#8F2418] dark:text-[#FFB8AC]">
                {toArabicIndic(wordFeedbackState.missedCount)}
              </span>
            </div>
          </div>

          <div className="mt-5">
            {!anyFlagged && wordFeedbackState.missedCount === 0 && wordFeedbackState.warningCount === 0 ? (
              <div className="rounded-xl border border-[#1B7A54]/25 bg-[#1B7A54]/8 px-4 py-3.5 text-sm text-[#14533B] dark:text-[#8AD8BC]">
                لم يرصد المحرك المعاير ملاحظات ضمن الفحوص المفعّلة في هذه التلاوة.
                {!optInUnverified && (
                  <span className="mt-1 block text-xs opacity-85">
                    ملاحظة: الفحوص غير المتحقق منها بعد مخفية افتراضياً التزاماً بمعيار الدقة (
                    {CHECK_STATUS_LABELS_AR.validated}).
                  </span>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {flaggedSites.map((s) => {
                  const cls = s.flagged[preset].site_class!;
                  const status = lastTake.calibrationStatus.sites[cls];
                  const detail = s.classes[cls];
                  return (
                    <div
                      key={`${s.i}-${cls}`}
                      className="rounded-xl border border-[#B54534]/30 bg-[#B54534]/8 px-4 py-3 text-sm dark:border-[#E27B6B]/30 dark:bg-[#B54534]/16"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#7A271C] dark:text-[#FFD6CE]">
                          {SITE_CLASS_LABELS_AR[cls]} — الكلمة {toArabicIndic(s.word + 1)}
                        </span>
                        <span className="text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
                          {status !== 'validated' ? 'غير متحقق منه بعد' : 'متحقق منه'}
                        </span>
                      </div>
                      {detail && (
                        <p className="mt-1 text-xs text-[#5E3A0D] dark:text-[#E5D9C3]">
                          قراءة النموذج: <span className="font-mono-tech">{detail.label}</span> · الدرجة
                          المدمجة: <span className="font-mono-tech">{detail.fused.toFixed(2)}</span>
                        </p>
                      )}
                    </div>
                  );
                })}

                {flaggedMadd.map((m) => (
                  <div
                    key={`madd-${m.i}`}
                    className="rounded-xl border border-[#DEAB65]/40 bg-[#DEAB65]/15 px-4 py-3 text-sm dark:bg-[#DEAB65]/12"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#6E450A] dark:text-[#F0C987]">
                        {MADD_CLASS_LABELS_AR[m.class]} — موضع الوحدة {toArabicIndic(m.i + 1)}
                      </span>
                      <button
                        type="button"
                        onClick={onOpenRules}
                        className="text-xs font-semibold text-[#8C5A2B] underline dark:text-[#DEAB65]"
                      >
                        موضع القاعدة في كتب التجويد
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-[#5E3A0D] dark:text-[#E5D9C3]">
                      النسبة المقاسة: {m.ratio !== null ? m.ratio.toFixed(2) : '—'} · المسموح:{' '}
                      {m.scoring.map(toArabicIndic).join(' / ')} حركات
                    </p>
                  </div>
                ))}

                {flaggedQalqalah.map((q) => (
                  <div
                    key={`qal-${q.i}`}
                    className="rounded-xl border border-[#DEAB65]/40 bg-[#DEAB65]/15 px-4 py-3 text-sm dark:bg-[#DEAB65]/12"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#6E450A] dark:text-[#F0C987]">
                        القلقلة — موضع الوحدة {toArabicIndic(q.i + 1)}
                      </span>
                      <span className="text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
                        {lastTake.calibrationStatus.qalqalah !== 'validated'
                          ? 'غير متحقق منه بعد'
                          : 'متحقق منه'}
                      </span>
                    </div>
                  </div>
                ))}

                {flaggedGem.map((g) => (
                  <div
                    key={`gem-${g.i}`}
                    className="rounded-xl border border-[#DEAB65]/40 bg-[#DEAB65]/15 px-4 py-3 text-sm dark:bg-[#DEAB65]/12"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#6E450A] dark:text-[#F0C987]">
                        الشدة (التشديد) — موضع الوحدة {toArabicIndic(g.i + 1)}
                      </span>
                      <span className="text-xs text-[#6B4E2E] dark:text-[#C5D2C9]">
                        {lastTake.calibrationStatus.gemination !== 'validated'
                          ? 'غير متحقق منه بعد'
                          : 'متحقق منه'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="mt-4 text-xs text-[#6B4E2E] dark:text-[#A8BDB2]">
              تنبيه: الملاحظات الآلية قد تخطئ، وهي قراءة تقريبية لما سمعه النموذج ولا تُعد فتوى أو
              حكماً شرعياً، ولا تغني عن القراءة على معلم متقن.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
