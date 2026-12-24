import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Moon,
  RotateCcw,
  Sun,
  X,
} from 'lucide-react';
import { BottomControlCapsule } from './components/BottomControlCapsule';
import { DiagnosticsView } from './components/DiagnosticsView';
import { HifdhSummaryCard } from './components/HifdhSummaryCard';
import { MushafCapsuleStage } from './components/MushafCapsuleStage';
import { SurahIndexView } from './components/SurahIndexView';
import { TajweedRulesView } from './components/TajweedRulesView';
import type { VoiceOrbState } from './components/VoiceOrb';
import {
  loadChapters,
  loadSurahVerses,
  type AyahVerse,
  type ChapterMeta,
} from './data/quranLoader';
import type { ThresholdSet } from './engine';
import { useQuranTracking } from './hooks/useQuranTracking';
import { formatAyahCountAr, PRESET_LABELS_AR, toArabicIndic } from './utils/arabicLabels';
import {
  buildHifdhSummary,
  findNextHiddenWordKey,
  PAUSE_PROMPT_MS,
  shouldShowPausePrompt,
  type HifdhSessionSummary,
} from './utils/hifdh';

type ActiveSheet = 'none' | 'surahs' | 'rules' | 'settings';

export default function App() {
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>('none');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('murattal-theme');
      if (saved === 'light') return false;
      return true;
    } catch {
      return true;
    }
  });

  const [chapters, setChapters] = useState<ChapterMeta[]>([]);
  const [selectedSurah, setSelectedSurah] = useState<number>(1);
  const [selectedAyah, setSelectedAyah] = useState<number>(1);
  const [verses, setVerses] = useState<AyahVerse[]>([]);
  const [versesLoading, setVersesLoading] = useState<boolean>(true);

  // Hifdh / Memorization Mode state
  const [hifdhMode, setHifdhMode] = useState<boolean>(false);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const [hintedKeys, setHintedKeys] = useState<Set<string>>(() => new Set());
  const [hiddenAnchorAyahs, setHiddenAnchorAyahs] = useState<Set<number>>(() => new Set());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [hifdhSummary, setHifdhSummary] = useState<HifdhSessionSummary | null>(null);
  const [awaitingHifdhSummary, setAwaitingHifdhSummary] = useState<boolean>(false);

  const prevRecordingRef = useRef<boolean>(false);
  const versesRef = useRef<AyahVerse[]>([]);
  versesRef.current = verses;

  const revealWord = useCallback((ayah: number, wordIndex: number) => {
    const key = `${ayah}:${wordIndex}`;
    setRevealedKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const handleAyahCompleted = useCallback(
    (_surah: number, ayah: number) => {
      const maxAyah = versesRef.current.length;
      if (maxAyah > 0 && ayah < maxAyah) {
        setSelectedAyah(ayah + 1);
      }
    },
    [],
  );

  const currentChapter = chapters.find((c) => c.id === selectedSurah) ?? null;

  const engine = useQuranTracking({
    currentSurah: selectedSurah,
    currentAyah: selectedAyah,
    totalVersesCount: currentChapter?.versesCount ?? verses.length,
    onWordReveal: revealWord,
    onAyahCompleted: handleAyahCompleted,
  });

  // Software mute whenever any audio playback starts/stops inside the app
  useEffect(() => {
    const handlePlay = () => engine.setVerseAudioPlaying(true);
    const handleStop = () => engine.setVerseAudioPlaying(false);
    document.addEventListener('play', handlePlay, true);
    document.addEventListener('pause', handleStop, true);
    document.addEventListener('ended', handleStop, true);
    return () => {
      document.removeEventListener('play', handlePlay, true);
      document.removeEventListener('pause', handleStop, true);
      document.removeEventListener('ended', handleStop, true);
    };
  }, [engine]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('murattal-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage restrictions
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    loadChapters()
      .then((list) => {
        if (active) setChapters(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setVersesLoading(true);
    loadSurahVerses(selectedSurah)
      .then((list) => {
        if (!active) return;
        setVerses(list);
        setVersesLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setVerses([]);
        setVersesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSurah]);

  // Keep a lightweight clock running only while listening in Hifdh mode for 3.5s pause prompt
  useEffect(() => {
    if (!hifdhMode || !engine.isRecording) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(id);
  }, [engine.isRecording, hifdhMode]);

  // Show Hifdh summary cleanly once recording finishes and evaluation settles
  useEffect(() => {
    const wasRecording = prevRecordingRef.current;
    prevRecordingRef.current = engine.isRecording;
    if (wasRecording && !engine.isRecording && hifdhMode) {
      setAwaitingHifdhSummary(true);
    }
  }, [engine.isRecording, hifdhMode]);

  useEffect(() => {
    if (!awaitingHifdhSummary || engine.isEvaluating) return;
    setAwaitingHifdhSummary(false);
    const summary = buildHifdhSummary({
      verses,
      visitedAyahs: engine.visitedAyahs,
      revealedKeys,
      hintedKeys,
      evaluationsByKey: engine.evaluationsByKey,
    });
    if (summary.totalEvaluatedWords > 0) {
      setHifdhSummary(summary);
    }
  }, [
    awaitingHifdhSummary,
    engine.evaluationsByKey,
    engine.isEvaluating,
    engine.visitedAyahs,
    hintedKeys,
    revealedKeys,
    verses,
  ]);

  const activeDisplayAyah = engine.isRecording ? engine.activeWord.ayah : selectedAyah;

  const orbState: VoiceOrbState = engine.isRecording
    ? 'listen'
    : engine.isEvaluating
      ? 'think'
      : 'idle';

  const pausePromptWordKey = useMemo(() => {
    const show = shouldShowPausePrompt({
      hifdhMode,
      listening: engine.isRecording,
      lastActivityAtMs: engine.lastActivityAtMs,
      nowMs,
      thresholdMs: PAUSE_PROMPT_MS,
    });
    if (!show) return null;
    return findNextHiddenWordKey({
      verses,
      startAyah: selectedAyah,
      activeAyah: engine.activeWord.ayah,
      activeWordIndex: engine.activeWord.wordIndex,
      revealedKeys,
      hintedKeys,
      hiddenAnchorAyahs,
    });
  }, [
    engine.activeWord.ayah,
    engine.activeWord.wordIndex,
    engine.isRecording,
    engine.lastActivityAtMs,
    hiddenAnchorAyahs,
    hifdhMode,
    hintedKeys,
    nowMs,
    revealedKeys,
    selectedAyah,
    verses,
  ]);

  const resetHifdhSession = useCallback(() => {
    setRevealedKeys(new Set());
    setHintedKeys(new Set());
    setHifdhSummary(null);
    setAwaitingHifdhSummary(false);
  }, []);

  const handleSelectSurah = (id: number) => {
    void engine.cancelActiveTake();
    engine.clearAllFeedback();
    resetHifdhSession();
    setHiddenAnchorAyahs(new Set());
    setSelectedSurah(id);
    setSelectedAyah(1);
    void engine.selectAyah(id, 1);
    setActiveSheet('none');
  };

  const handleSelectAyah = (ayah: number) => {
    setSelectedAyah(ayah);
    if (!engine.isRecording) {
      void engine.selectAyah(selectedSurah, ayah);
    }
  };

  const handleToggleHifdh = () => {
    setHifdhMode((prev) => {
      const next = !prev;
      if (next) {
        resetHifdhSession();
      } else {
        setHifdhSummary(null);
      }
      return next;
    });
  };

  const handlePeekWord = useCallback((wordKey: string) => {
    setHintedKeys((prev) => {
      const next = new Set(prev);
      next.add(wordKey);
      return next;
    });
  }, []);

  const handleToggleAnchorHidden = useCallback((ayah: number) => {
    setHiddenAnchorAyahs((prev) => {
      const next = new Set(prev);
      if (next.has(ayah)) next.delete(ayah);
      else next.add(ayah);
      return next;
    });
  }, []);

  const handleOrbClick = () => {
    if (engine.isEvaluating || engine.isToggling) return;
    void engine.toggleRecitation(selectedSurah, selectedAyah);
  };

  const handleRetryHifdh = () => {
    resetHifdhSession();
    setSelectedAyah(1);
    void engine.startNewRound(selectedSurah, 1);
  };

  const progressPct =
    engine.downloadProgress !== null
      ? Math.max(0, Math.min(100, Math.round(engine.downloadProgress.fraction * 100)))
      : 0;

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#FBF8F1] text-[#141413] dark:bg-black dark:text-[#F5F2EA]">
      {/* Minimal Single-Row Floating Header */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between bg-linear-to-b from-[#FBF8F1]/95 via-[#FBF8F1]/80 to-transparent px-4 pt-3.5 pb-6 sm:px-7 dark:from-black/95 dark:via-black/80 dark:to-transparent">
        <button
          type="button"
          onClick={() => setActiveSheet('surahs')}
          className="pointer-events-auto text-right transition-opacity hover:opacity-80"
        >
          <div className="text-base font-bold leading-tight text-[#141413] dark:text-[#F5F2EA]">
            {currentChapter ? currentChapter.nameArabic : 'مُرتَّل'}
          </div>
          <div className="tabular-nums mt-0.5 text-[11px] text-[#6B655B] dark:text-white/55">
            {currentChapter
              ? `آية ${toArabicIndic(activeDisplayAyah)} من ${toArabicIndic(currentChapter.versesCount)} · ${formatAyahCountAr(currentChapter.versesCount)}`
              : 'جارٍ التحميل...'}
          </div>
        </button>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            aria-label={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#4A463E] transition-colors hover:bg-black/6 dark:text-white/65 dark:hover:bg-white/10"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveSheet('surahs')}
            aria-label="رقم الصفحة — فتح فهرس السور"
            className="tabular-nums rounded-full border border-black/10 bg-black/[0.04] px-3 py-1 text-xs font-semibold text-[#141413] dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85"
          >
            {currentChapter ? toArabicIndic(currentChapter.pages[0]) : '—'}
          </button>
        </div>
      </header>

      {/* Full-Screen Distraction-Free Mushaf Stage */}
      <main className="h-full w-full">
        <MushafCapsuleStage
          chapter={currentChapter}
          verses={verses}
          versesLoading={versesLoading}
          selectedAyah={selectedAyah}
          totalVersesCount={currentChapter?.versesCount ?? verses.length}
          listening={engine.isRecording}
          activeWord={engine.activeWord}
          wordProgress={engine.wordProgress}
          evaluationsByKey={engine.evaluationsByKey}
          completedAyahs={engine.completedAyahs}
          hasPostTakeEvaluations={engine.hasPostTakeEvaluations}
          disclaimerAr={engine.disclaimerAr}
          hifdhMode={hifdhMode}
          revealedKeys={revealedKeys}
          hintedKeys={hintedKeys}
          hiddenAnchorAyahs={hiddenAnchorAyahs}
          pausePromptWordKey={pausePromptWordKey}
          onSelectAyah={handleSelectAyah}
          onSelectManualWord={(ayah, wordIndex) =>
            engine.setManualWordCursor(selectedSurah, ayah, wordIndex)
          }
          onPeekWord={handlePeekWord}
          onToggleAnchorHidden={handleToggleAnchorHidden}
          onSkipToNextAyah={(nextAyah) => {
            engine.clearFeedbackFrom(selectedSurah, nextAyah);
            setSelectedAyah(nextAyah);
            void engine.selectAyah(selectedSurah, nextAyah);
          }}
          onRetryFromWord={(ayah) => {
            setSelectedAyah(ayah);
            void engine.startNewRound(selectedSurah, ayah);
          }}
          onOpenRules={() => setActiveSheet('rules')}
        />
      </main>

      {/* First-Time-Only Model Download Progress Bar (disappears completely once ready) */}
      {engine.showFirstLoadProgress && (
        <div
          data-testid="first-load-progress"
          className="pointer-events-none fixed inset-x-4 bottom-24 z-30 flex justify-center"
        >
          <div className="pointer-events-auto w-full max-w-xs rounded-2xl border border-black/10 bg-[#FAF7F2]/95 px-4 py-2.5 text-xs text-[#141413] shadow-lg backdrop-blur-sm dark:border-white/14 dark:bg-[#141416]/95 dark:text-[#F5F2EA]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">تنزيل النموذج الصوتي لأول مرة</span>
              <span dir="ltr" className="tabular-nums font-semibold">
                {engine.downloadProgress !== null ? `${progressPct}%` : 'جارٍ التهيئة...'}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/12">
              <div
                className={`h-full rounded-full bg-[#10B981] transition-all duration-150 ${
                  engine.downloadProgress === null ? 'animate-pulse' : ''
                }`}
                style={{ width: `${engine.downloadProgress !== null ? Math.max(4, progressPct) : 35}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Engine Error Alert using error.message and error.fix directly */}
      {engine.error && (
        <div className="pointer-events-none fixed inset-x-4 bottom-24 z-30 flex justify-center">
          <div
            role="alert"
            data-testid="engine-error-alert"
            className="pointer-events-auto flex w-full max-w-md flex-col gap-2 rounded-2xl border border-[#EF4444]/35 bg-[#FAF7F2] px-4 py-3 text-xs text-[#991B1B] shadow-xl dark:border-[#F87171]/35 dark:bg-[#1A1212] dark:text-[#FCA5A5]"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p dir="auto" className="font-semibold leading-snug">
                    {engine.error.message}
                  </p>
                  {engine.error.fix && (
                    <p dir="auto" className="leading-snug opacity-90">
                      {engine.error.fix}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void engine.retryWarmup()}
                  className="inline-flex items-center gap-1 rounded-full border border-current/30 px-2.5 py-1 text-[11px] font-medium"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>إعادة</span>
                </button>
                <button
                  type="button"
                  onClick={engine.clearError}
                  aria-label="إغلاق التنبيه"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full opacity-75 hover:bg-black/8 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sleek Matte Bottom Control Capsule (0ms instant start when warm, double-click locked) */}
      <BottomControlCapsule
        orbState={orbState}
        readinessPhase={engine.readinessPhase}
        readinessLabelAr={engine.readinessLabelAr}
        activeSource={engine.isRecording ? 'mic' : null}
        audioEnergyRef={engine.audioEnergyRef}
        disabled={engine.isEvaluating || engine.isToggling}
        hifdhMode={hifdhMode}
        canPrevAyah={Boolean(currentChapter && selectedAyah > 1 && !engine.isRecording)}
        canNextAyah={Boolean(
          currentChapter && selectedAyah < currentChapter.versesCount && !engine.isRecording,
        )}
        onOrbClick={handleOrbClick}
        onToggleHifdh={handleToggleHifdh}
        onPrevAyah={() => handleSelectAyah(Math.max(1, selectedAyah - 1))}
        onNextAyah={() =>
          handleSelectAyah(Math.min(currentChapter?.versesCount ?? selectedAyah, selectedAyah + 1))
        }
        onOpenSurahs={() => setActiveSheet('surahs')}
        onOpenSettings={() => setActiveSheet('settings')}
      />

      {/* Hifdh Session Summary Card */}
      {hifdhSummary && (
        <HifdhSummaryCard
          summary={hifdhSummary}
          onRetry={handleRetryHifdh}
          onClose={() => setHifdhSummary(null)}
        />
      )}

      {/* Surah Index Sheet */}
      {activeSheet === 'surahs' && (
        <SheetOverlay title="فهرس السور" onClose={() => setActiveSheet('none')}>
          <SurahIndexView
            chapters={chapters}
            selectedSurah={selectedSurah}
            onSelectSurah={handleSelectSurah}
          />
        </SheetOverlay>
      )}

      {/* Tajweed Rules Sheet */}
      {activeSheet === 'rules' && (
        <SheetOverlay title="مراجع أحكام التجويد" onClose={() => setActiveSheet('none')}>
          <TajweedRulesView />
        </SheetOverlay>
      )}

      {/* Settings & Diagnostics Sheet */}
      {activeSheet === 'settings' && (
        <SheetOverlay title="الإعدادات والتشخيص" onClose={() => setActiveSheet('none')}>
          <div className="mx-auto max-w-2xl space-y-6 px-4 py-6 sm:px-6">
            {/* Quick Controls */}
            <section className="space-y-4 rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold">دقة التقييم المعاير</h2>
                  <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                    يُطبّق فوريّاً على الملاحظات والتنبيهات المسجّلة
                  </p>
                </div>
                <select
                  aria-label="مستوى الدقة"
                  value={engine.preset}
                  onChange={(e) => engine.setPreset(e.target.value as ThresholdSet)}
                  className="cursor-pointer rounded-full border border-black/12 bg-white px-4 py-1.5 text-xs font-medium text-[#141413] dark:border-white/15 dark:bg-[#1E1E22] dark:text-[#F5F2EA]"
                >
                  {(['strict', 'balanced', 'sensitive', 'very_sensitive'] as ThresholdSet[]).map(
                    (p) => (
                      <option key={p} value={p}>
                        {PRESET_LABELS_AR[p].title}
                      </option>
                    ),
                  )}
                </select>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-black/8 pt-3 text-xs dark:border-white/10">
                <span>إظهار الفحوص التجريبية وغير المتحقق منها</span>
                <input
                  type="checkbox"
                  checked={engine.optInUnverified}
                  onChange={(e) => engine.setOptInUnverified(e.target.checked)}
                  className="h-4 w-4 accent-[#63b3ff]"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/8 pt-3 text-xs dark:border-white/10">
                <span>مراجع أحكام التجويد في الكتب</span>
                <button
                  type="button"
                  onClick={() => setActiveSheet('rules')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>فتح المراجع</span>
                </button>
              </div>
            </section>

            {/* Heard Output Strip (if any) */}
            {engine.heardText && (
              <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
                <h2 className="text-xs font-semibold text-[#6B655B] dark:text-white/55">
                  آخر ما سمعه النموذج
                </h2>
                <p
                  data-testid="heard-output"
                  className="mt-2 text-sm leading-relaxed text-[#141413] dark:text-[#F5F2EA]"
                  dir="rtl"
                >
                  {engine.heardText}
                </p>
              </section>
            )}

            <DiagnosticsView
              diagnostics={engine.diagnostics}
              onRefresh={engine.refreshDiagnostics}
            />
          </div>
        </SheetOverlay>
      )}
    </div>
  );
}

function SheetOverlay({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex flex-col bg-[#FBF8F1] text-[#141413] dark:bg-[#08080A] dark:text-[#F5F2EA]"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-black/8 px-4 py-3 sm:px-6 dark:border-white/10">
        <span className="text-sm font-bold">{title}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={`إغلاق ${title}`}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#4A463E] hover:bg-black/6 dark:text-white/70 dark:hover:bg-white/10"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto pb-10">{children}</div>
    </div>
  );
}
