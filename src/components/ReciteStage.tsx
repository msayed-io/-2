import { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Mic,
  Moon,
  Play,
  RotateCcw,
  Square,
  Sun,
} from 'lucide-react';
import type { TajweedClip, TajweedDiagnosis, TajweedToken } from '@quran-lab/tajweedformer';
import type { AyahVerse, ChapterMeta } from '../data/quranLoader';
import mushafBannerTexture from '../assets/images/mushaf_banner_texture_1798109069313.jpg';
import {
  CHECK_STATUS_LABELS_AR,
  formatAyahCountAr,
  MADD_CLASS_LABELS_AR,
  PRESET_LABELS_AR,
  SITE_CLASS_LABELS_AR,
  toArabicIndic,
} from '../engine/labelsAr';
import type { SitePreset } from '../engine/types';
import type { TakeEvaluationState } from '../hooks/useTajweedSession';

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
  onStartMic: () => void;
  onPlaySample: (clip?: TajweedClip) => void;
  onStop: () => void;
  onRetryInit: () => void;
}

const BISMILLAH_UTHMANI = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ';

function AyahMarker({ number }: { number: number }) {
  return (
    <span
      className="mx-1.5 inline-flex items-center justify-center align-middle text-[#A8823A] dark:text-[#CFA85E]"
      aria-label={`آية ${number}`}
    >
      <svg
        width="30"
        height="30"
        viewBox="0 0 36 36"
        className="inline-block"
        aria-hidden="true"
      >
        <path
          d="M18 2l3.8 4.4 5.8-.7.7 5.8L33 15.3 29.7 20l1.9 5.5-5.5 1.9L23.3 32 18 29.5 12.7 32l-2.8-4.6-5.5-1.9L6.3 20 3 15.3l4.7-3.8.7-5.8 5.8.7L18 2z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
        />
        <text
          x="18"
          y="22.5"
          textAnchor="middle"
          fontSize="12.5"
          fontFamily="IBM Plex Sans Arabic, sans-serif"
          fontWeight="600"
          fill="currentColor"
        >
          {toArabicIndic(number)}
        </text>
      </svg>
    </span>
  );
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
  sampleClips,
  lastTake,
  sampleAutoResult,
  preset,
  onChangePreset,
  optInUnverified,
  onToggleOptInUnverified,
  onStartMic,
  onPlaySample,
  onStop,
  onRetryInit,
}: ReciteStageProps) {
  const [showAllSurah, setShowAllSurah] = useState(true);
  const currentVerse = verses.find((v) => v.ayah === selectedAyah) ?? verses[0];
  const progressPct =
    downloadProgress && downloadProgress.total > 0
      ? Math.min(100, Math.round((downloadProgress.done / downloadProgress.total) * 100))
      : null;

  const flaggedSites = lastTake
    ? lastTake.result.sites.filter((s) => s.flagged[lastTake.preset]?.site_class !== null)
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

  return (
    <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
      {/* Surah Hero Banner with subtle archival cotton texture */}
      <section className="relative overflow-hidden rounded-2xl border border-[#13201C]/10 bg-[#F4F0E7] dark:border-white/10 dark:bg-[#15201D]">
        <img
          src={mushafBannerTexture}
          alt=""
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-45 dark:opacity-10"
        />
        <div className="relative flex flex-col items-start justify-between gap-4 px-6 py-5 sm:flex-row sm:items-center sm:px-8">
          <div>
            <p className="text-xs font-medium text-[#55635D] dark:text-[#9CB0A8]">
              {chapter
                ? `سورة رقم ${toArabicIndic(chapter.id)} · ${chapter.revelationPlace === 'makkah' ? 'مكية' : 'مدنية'} · ${formatAyahCountAr(chapter.versesCount)} · الرسم العثماني لحفص عن عاصم`
                : 'جارٍ تحميل بيانات السورة...'}
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#13201C] sm:text-3xl dark:text-[#F0EDE5]">
              {chapter ? `سورة ${chapter.nameArabic}` : 'القرآن الكريم'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenSurahs}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#13201C]/15 bg-white/85 px-3.5 py-2 text-sm font-medium text-[#13201C] transition-colors hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-[#F0EDE5] dark:hover:bg-white/10"
            >
              <BookOpen className="h-4 w-4 text-[#0F5A45] dark:text-[#53B694]" />
              <span>تبديل السورة</span>
            </button>
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#13201C]/15 bg-white/85 text-[#13201C] transition-colors hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-[#F0EDE5] dark:hover:bg-white/10"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </section>

      {/* Main Mushaf Stage */}
      <section className="mt-5 rounded-2xl border border-[#13201C]/10 bg-white px-5 py-6 shadow-[0_1px_2px_rgba(19,32,28,0.04)] sm:px-9 sm:py-7 dark:border-white/10 dark:bg-[#141D1A]">
        {/* Toolbar: Ayah switcher & view mode */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#13201C]/8 pb-4 dark:border-white/8">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!chapter || selectedAyah <= 1}
              onClick={() => onSelectAyah(Math.max(1, selectedAyah - 1))}
              aria-label="الآية السابقة"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#13201C]/12 text-[#13201C] transition-colors hover:bg-[#FAF8F4] disabled:opacity-40 dark:border-white/12 dark:text-[#F0EDE5] dark:hover:bg-white/5"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="tabular-nums px-2 text-sm font-medium text-[#13201C] dark:text-[#F0EDE5]">
              الآية {toArabicIndic(selectedAyah)} من {chapter ? toArabicIndic(chapter.versesCount) : '—'}
            </span>
            <button
              type="button"
              disabled={!chapter || selectedAyah >= chapter.versesCount}
              onClick={() => onSelectAyah(Math.min(chapter?.versesCount ?? selectedAyah, selectedAyah + 1))}
              aria-label="الآية التالية"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#13201C]/12 text-[#13201C] transition-colors hover:bg-[#FAF8F4] disabled:opacity-40 dark:border-white/12 dark:text-[#F0EDE5] dark:hover:bg-white/5"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="نمط عرض المصحف"
            className="flex items-center gap-1 rounded-lg bg-[#F2EFE9] p-1 dark:bg-white/5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={showAllSurah}
              onClick={() => setShowAllSurah(true)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                showAllSurah
                  ? 'bg-white text-[#13201C] shadow-xs dark:bg-[#23332E] dark:text-[#F0EDE5]'
                  : 'text-[#55635D] hover:text-[#13201C] dark:text-[#9CB0A8]'
              }`}
            >
              السورة كاملة
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!showAllSurah}
              onClick={() => setShowAllSurah(false)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                !showAllSurah
                  ? 'bg-white text-[#13201C] shadow-xs dark:bg-[#23332E] dark:text-[#F0EDE5]'
                  : 'text-[#55635D] hover:text-[#13201C] dark:text-[#9CB0A8]'
              }`}
            >
              الآية الحالية فقط
            </button>
          </div>
        </div>

        {/* Bismillah header when applicable (not Al-Fatihah where it is Ayah 1, not At-Tawbah 9) */}
        {chapter?.bismillahPre && (
          <div className="font-uthmani mt-5 text-center text-2xl text-[#13201C]/85 sm:text-3xl dark:text-[#F0EDE5]/90">
            {BISMILLAH_UTHMANI}
          </div>
        )}

        {/* Authentic KFGQPC Uthmanic Hafs Script Body */}
        {versesLoading ? (
          <div className="py-12 text-center text-sm text-[#55635D] dark:text-[#9CB0A8]">
            جارٍ تحميل آيات السورة بالرسم العثماني...
          </div>
        ) : showAllSurah ? (
          <div
            className="font-uthmani mt-6 text-center text-[1.9rem] leading-[2.3] text-[#13201C] sm:text-[2.15rem] dark:text-[#F2EFE7]"
            dir="rtl"
          >
            {verses.map((v) => {
              const isSelected = v.ayah === selectedAyah;
              return (
                <span
                  key={v.key}
                  className={`inline rounded-lg px-1.5 py-0.5 transition-colors ${
                    isSelected
                      ? 'bg-[#0F5A45]/8 text-[#0F3D2F] dark:bg-[#46A887]/18 dark:text-[#E5F7F0]'
                      : 'hover:bg-[#FAF8F4] dark:hover:bg-white/5'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectAyah(v.ayah)}
                    aria-label={`اختيار الآية ${v.ayah}`}
                    className="inline cursor-pointer text-right font-inherit leading-inherit"
                  >
                    {v.text}
                  </button>
                  <AyahMarker number={v.ayah} />
                </span>
              );
            })}
          </div>
        ) : (
          <div
            className="font-uthmani my-8 text-center text-[2.2rem] leading-[2.35] text-[#13201C] sm:text-[2.6rem] dark:text-[#F2EFE7]"
            dir="rtl"
          >
            {currentVerse?.text}
            {currentVerse && <AyahMarker number={currentVerse.ayah} />}
          </div>
        )}

        <p className="mt-6 border-t border-[#13201C]/8 pt-3.5 text-center text-xs text-[#66746E] dark:border-white/8 dark:text-[#8CA098]">
          الخط العثماني الأصلي: مجمع الملك فهد لطباعة المصحف الشريف (رواية حفص عن عاصم · الإصدار ١٨)
        </p>
      </section>

      {/* Live Recitation & Sample Clip Control Deck */}
      <section className="mt-5 rounded-2xl border border-[#13201C]/10 bg-white p-5 sm:p-6 dark:border-white/10 dark:bg-[#141D1A]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#13201C] dark:text-[#F0EDE5]">
              الاستماع والتلاوة الحية
            </h2>
            <p className="mt-1 text-sm text-[#55635D] dark:text-[#9CB0A8]">
              يعمل نموذج TajweedFormer محلياً داخل متصفحك ليُظهر ما يسمعه من التلاوة مباشرةً.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {listening ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#B54534] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#993829]"
              >
                <Square className="h-4 w-4 fill-current" />
                <span>{activeSource === 'clip' ? 'إيقاف المقطع' : 'إنهاء التلاوة'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartMic}
                disabled={sdkStatus === 'loading'}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#0F5A45] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0B4635] disabled:opacity-50 dark:bg-[#2F8B6D] dark:hover:bg-[#27765C]"
              >
                <Mic className="h-4 w-4" />
                <span>تلاوة الآية {toArabicIndic(selectedAyah)}</span>
              </button>
            )}

            {import.meta.env.DEV && sampleClips.length > 0 && (
              <button
                type="button"
                onClick={() => onPlaySample(sampleClips[0])}
                disabled={listening || sdkStatus !== 'ready'}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#13201C]/15 bg-[#FAF8F4] px-4 py-2.5 text-sm font-medium text-[#13201C] transition-colors hover:bg-[#F2EFE9] disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-[#F0EDE5] dark:hover:bg-white/10"
              >
                <Play className="h-4 w-4 text-[#0F5A45] dark:text-[#53B694]" />
                <span>تجربة مقطع عيّنة</span>
              </button>
            )}
          </div>
        </div>

        {/* SDK Loading / Progress state */}
        {sdkStatus === 'loading' && (
          <div className="mt-5 rounded-xl bg-[#F5F2EB] px-4 py-3.5 text-sm text-[#35453F] dark:bg-white/5 dark:text-[#C4D3CD]">
            <div className="flex items-center justify-between gap-4">
              <span>{loadingLabel}</span>
              {progressPct !== null && (
                <span className="tabular-nums font-medium">{toArabicIndic(progressPct)}٪</span>
              )}
            </div>
            {progressPct !== null && (
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#13201C]/10 dark:bg-white/10">
                <div
                  className="h-full bg-[#0F5A45] transition-all duration-150 dark:bg-[#46A887]"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* SDK Error state */}
        {error && (
          <div
            role="alert"
            className="mt-5 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[#B54534]/25 bg-[#B54534]/6 px-4 py-3.5 text-sm text-[#7A271C] dark:border-[#E27B6B]/30 dark:bg-[#B54534]/15 dark:text-[#F4BEB5]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium leading-relaxed">{error.message}</p>
                {error.code && (
                  <p className="font-mono-tech mt-1 text-xs opacity-75">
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
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0F5A45] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B4635] dark:bg-[#2F8B6D] dark:hover:bg-[#27765C]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>فتح في تبويب مستقل</span>
                </a>
              )}
              <button
                type="button"
                onClick={onRetryInit}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-current/25 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          </div>
        )}

        {/* Live heard output panel */}
        <div className="mt-6 rounded-xl border border-[#13201C]/8 bg-[#FAF8F4] p-5 dark:border-white/8 dark:bg-[#0E1513]">
          <div className="flex items-center justify-between gap-3 text-xs text-[#55635D] dark:text-[#9CB0A8]">
            <span>ما يسمعه النموذج</span>
            <span>
              {listening
                ? 'جارٍ الاستماع...'
                : evaluating
                  ? 'جارٍ تشغيل محرك التقييم المعاير...'
                  : isFinal && heardText
                    ? 'الناتج النهائي للتلاوة'
                    : 'في انتظار بدء التلاوة'}
            </span>
          </div>

          <div
            data-testid="heard-output"
            className="mt-3 min-h-[3.5rem] text-xl leading-relaxed text-[#13201C] sm:text-2xl dark:text-[#F0EDE5]"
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
                        className="mx-1.5 inline-block h-4 w-px bg-[#13201C]/20 dark:bg-white/20"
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
                        className="mx-1.5 inline-block h-4 w-px bg-[#0F5A45]/25 dark:bg-[#66C2A3]/30"
                      />
                    ) : (
                      <span
                        key={`p-${idx}`}
                        className="inline-block text-[#0F5A45]/75 dark:text-[#66C2A3]/80"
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
              <span className="text-base text-[#74827C] dark:text-[#7D9289]">
                اضغط على زر التلاوة لبدء القراءة، وستظهر الأصوات المسموعة هنا مباشرةً دون إصدار أحكام أثناء التلاوة.
              </span>
            )}
          </div>
        </div>

        {/* Dev-only automated ?quranlab-sample proof container */}
        {import.meta.env.DEV && sampleAutoResult && (
          <div
            data-testid="ql-sample-output"
            className="mt-4 rounded-xl border border-[#0F5A45]/20 bg-[#0F5A45]/5 p-4 text-xs text-[#13201C] dark:border-[#46A887]/25 dark:bg-[#46A887]/10 dark:text-[#E5F2ED]"
          >
            <div className="font-semibold">
              نتيجة الفحص الآلي للمقطع العيّنة ({sampleAutoResult.clipName})
            </div>
            <p className="mt-1.5 text-sm">{sampleAutoResult.text}</p>
            <pre className="font-mono-tech mt-2 max-h-48 overflow-auto rounded bg-black/5 p-2 text-[11px] dark:bg-black/30" dir="ltr">
              {JSON.stringify(sampleAutoResult.diagnosis, null, 2)}
            </pre>
          </div>
        )}
      </section>

      {/* Post-take Documented Feedback Engine Report */}
      {lastTake && (
        <section className="mt-6 rounded-2xl border border-[#13201C]/10 bg-white p-6 sm:p-8 dark:border-white/10 dark:bg-[#141D1A]">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#13201C]/8 pb-5 dark:border-white/8">
            <div>
              <h2 className="text-lg font-semibold text-[#13201C] dark:text-[#F0EDE5]">
                تقرير التقييم المعاير (الآية {toArabicIndic(lastTake.ayah)})
              </h2>
              <p className="mt-1 text-xs text-[#55635D] dark:text-[#9CB0A8]">
                السياق: {lastTake.contextName} · المستوى: {PRESET_LABELS_AR[lastTake.preset].title} ·
                محسوب محلياً بعد انتهاء التلاوة من رؤوس النموذج الكاملة
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="مستوى الدقة"
                value={preset}
                onChange={(e) => onChangePreset(e.target.value as SitePreset)}
                className="rounded-lg border border-[#13201C]/15 bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#13201C] dark:border-white/15 dark:bg-white/5 dark:text-[#F0EDE5]"
              >
                {(['strict', 'balanced', 'sensitive', 'very_sensitive'] as SitePreset[]).map((p) => (
                  <option key={p} value={p}>
                    {PRESET_LABELS_AR[p].title}
                  </option>
                ))}
              </select>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#55635D] dark:text-[#9CB0A8]">
                <input
                  type="checkbox"
                  checked={optInUnverified}
                  onChange={(e) => onToggleOptInUnverified(e.target.checked)}
                  className="h-4 w-4 accent-[#0F5A45]"
                />
                <span>إظهار الفحوص غير المتحقق منها بعد</span>
              </label>
            </div>
          </div>

          <div className="mt-5">
            {!anyFlagged ? (
              <div className="rounded-xl bg-[#0F5A45]/6 px-4 py-4 text-sm text-[#0F4C3A] dark:bg-[#46A887]/12 dark:text-[#8AD8BC]">
                لم يرصد المحرك المعاير ملاحظات ضمن الفحوص المفعّلة في هذه التلاوة.
                {!optInUnverified && (
                  <span className="mt-1 block text-xs opacity-85">
                    ملاحظة: الفحوص غير المتحقق منها بعد مخفية افتراضياً التزاماً بمعيار الدقة ({CHECK_STATUS_LABELS_AR.validated}).
                  </span>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {flaggedSites.map((s) => {
                  const cls = s.flagged[lastTake.preset].site_class!;
                  const status = lastTake.calibrationStatus.sites[cls];
                  const detail = s.classes[cls];
                  return (
                    <div
                      key={`${s.i}-${cls}`}
                      className="rounded-xl border border-[#B54534]/20 bg-[#B54534]/5 px-4 py-3 text-sm dark:border-[#E27B6B]/25 dark:bg-[#B54534]/12"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#7A271C] dark:text-[#F4BEB5]">
                          {SITE_CLASS_LABELS_AR[cls]} — الكلمة {toArabicIndic(s.word + 1)}
                        </span>
                        <span className="text-xs text-[#66746E] dark:text-[#B5C4BE]">
                          {status !== 'validated' ? 'غير متحقق منه بعد' : 'متحقق منه'}
                        </span>
                      </div>
                      {detail && (
                        <p className="mt-1 text-xs text-[#55635D] dark:text-[#C4D3CD]">
                          قراءة النموذج: <span className="font-mono-tech">{detail.label}</span> · الدرجة المدمجة:{' '}
                          <span className="font-mono-tech">{detail.fused.toFixed(2)}</span>
                        </p>
                      )}
                    </div>
                  );
                })}

                {flaggedMadd.map((m) => (
                  <div
                    key={`madd-${m.i}`}
                    className="rounded-xl border border-[#A8823A]/25 bg-[#A8823A]/8 px-4 py-3 text-sm dark:border-[#CFA85E]/30 dark:bg-[#A8823A]/15"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#6F531F] dark:text-[#E7CA8E]">
                        {MADD_CLASS_LABELS_AR[m.class]} — موضع الوحدة {toArabicIndic(m.i + 1)}
                      </span>
                      <button
                        type="button"
                        onClick={onOpenRules}
                        className="text-xs font-medium text-[#0F5A45] underline dark:text-[#7CD0B1]"
                      >
                        موضع القاعدة في كتب التجويد
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-[#55635D] dark:text-[#C4D3CD]">
                      النسبة المقاسة: {m.ratio !== null ? m.ratio.toFixed(2) : '—'} · المسموح:{' '}
                      {m.scoring.map(toArabicIndic).join(' / ')} حركات
                    </p>
                  </div>
                ))}

                {flaggedQalqalah.map((q) => (
                  <div
                    key={`qal-${q.i}`}
                    className="rounded-xl border border-[#A8823A]/25 bg-[#A8823A]/8 px-4 py-3 text-sm dark:border-[#CFA85E]/30 dark:bg-[#A8823A]/15"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#6F531F] dark:text-[#E7CA8E]">
                        القلقلة — موضع الوحدة {toArabicIndic(q.i + 1)}
                      </span>
                      <span className="text-xs text-[#66746E] dark:text-[#B5C4BE]">
                        {lastTake.calibrationStatus.qalqalah !== 'validated' ? 'غير متحقق منه بعد' : 'متحقق منه'}
                      </span>
                    </div>
                  </div>
                ))}

                {flaggedGem.map((g) => (
                  <div
                    key={`gem-${g.i}`}
                    className="rounded-xl border border-[#A8823A]/25 bg-[#A8823A]/8 px-4 py-3 text-sm dark:border-[#CFA85E]/30 dark:bg-[#A8823A]/15"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#6F531F] dark:text-[#E7CA8E]">
                        الشدة (التشديد) — موضع الوحدة {toArabicIndic(g.i + 1)}
                      </span>
                      <span className="text-xs text-[#66746E] dark:text-[#B5C4BE]">
                        {lastTake.calibrationStatus.gemination !== 'validated' ? 'غير متحقق منه بعد' : 'متحقق منه'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="mt-5 text-xs text-[#66746E] dark:text-[#8CA098]">
              تنبيه: الملاحظات الآلية قد تخطئ، وهي قراءة تقريبية لما سمعه النموذج ولا تُعد فتوى أو حكماً شرعياً، ولا تغني عن القراءة على معلم متقن.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
