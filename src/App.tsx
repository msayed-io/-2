import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Download,
  ExternalLink,
  Moon,
  Play,
  RotateCcw,
  Sun,
  X,
} from 'lucide-react';
import { BottomControlCapsule } from './components/BottomControlCapsule';
import { DiagnosticsView } from './components/DiagnosticsView';
import { HifdhSummaryCard } from './components/HifdhSummaryCard';
import { ModelDownloadDialog } from './components/ModelDownloadDialog';
import { MushafCapsuleStage } from './components/MushafCapsuleStage';
import { MushafFontsDialog } from './components/MushafFontsDialog';
import { SurahIndexView } from './components/SurahIndexView';
import { TajweedRulesView } from './components/TajweedRulesView';
import type { VoiceOrbState } from './components/VoiceOrb';
import {
  loadChapters,
  loadSurahVerses,
  type AyahVerse,
  type ChapterMeta,
} from './data/quranLoader';
import {
  buildHifdhSummary,
  findNextHiddenWordKey,
  formatAyahCountAr,
  PAUSE_PROMPT_MS,
  PRESET_LABELS_AR,
  resolveSafeAutoPageTarget,
  shouldShowPausePrompt,
  toArabicIndic,
  type HifdhSessionSummary,
  type SitePreset,
  type StreamingContextMode,
} from './engine';
import { useQcfFont, useQcfPackManager } from './hooks/useQcfFont';
import { useTajweedSession } from './hooks/useTajweedSession';
import { MushafLayoutService } from './services/MushafLayoutService';
import { QCF_TOTAL_PAGES } from './services/qcfPackConfig';
import {
  RECITERS,
  readStoredReciterId,
  saveStoredReciterId,
  useAyahAudioPlayer,
  type ReciterId,
} from './services/quranAudioService';

type ActiveSheet = 'none' | 'surahs' | 'rules' | 'settings' | 'fonts' | 'model';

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
  const [explicitPage, setExplicitPage] = useState<number | null>(null);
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
  const [reciterId, setReciterIdState] = useState<ReciterId>(readStoredReciterId);
  const [selfCheckRunning, setSelfCheckRunning] = useState<boolean>(false);

  const prevListeningRef = useRef<boolean>(false);
  const pendingPageCursorSyncRef = useRef<number | null>(null);
  const sdk = useTajweedSession();
  const qcfPack = useQcfPackManager();
  const ayahAudio = useAyahAudioPlayer(chapters, reciterId);

  const handleChangeReciter = (next: ReciterId) => {
    ayahAudio.stop();
    setReciterIdState(next);
    saveStoredReciterId(next);
  };

  // Natlu-style software mute: suppress acoustic mic feed automatically during verse playback
  useEffect(() => {
    sdk.setVerseAudioPlaying(Boolean(ayahAudio.playingAyahKey));
  }, [ayahAudio.playingAyahKey, sdk.setVerseAudioPlaying]);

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

  // Background pre-warm phonetic references for the active page so mic opening hits 0ms cache
  useEffect(() => {
    if (sdk.status !== 'ready' || verses.length === 0) return;
    sdk.warmAyahReferences(selectedSurah, selectedAyah, verses);
  }, [sdk.status, sdk.warmAyahReferences, selectedAyah, selectedSurah, verses]);

  // Sync revealedKeys continuously from settled liveAligner words while listening
  useEffect(() => {
    const committed = sdk.tracking?.committedWords;
    if (!committed) return;
    const keys = Object.keys(committed);
    if (keys.length === 0) return;
    setRevealedKeys((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const k of keys) {
        // Strict Hifdh masking: only reveal words live when genuinely matched.
        if (committed[k] === 'matched' && !next.has(k)) {
          next.add(k);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [sdk.tracking?.committedWords]);

  // Keep a lightweight clock running only while listening in Hifdh mode for 3.5s pause prompt
  useEffect(() => {
    if (!hifdhMode || !sdk.listening) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(id);
  }, [hifdhMode, sdk.listening]);

  // Track transition from listening -> stopped to display Hifdh Session Summary cleanly
  useEffect(() => {
    const wasListening = prevListeningRef.current;
    prevListeningRef.current = sdk.listening;
    if (wasListening && !sdk.listening && hifdhMode) {
      setAwaitingHifdhSummary(true);
    }
  }, [hifdhMode, sdk.listening]);

  useEffect(() => {
    if (!awaitingHifdhSummary || sdk.evaluating) return;
    setAwaitingHifdhSummary(false);
    const summary = buildHifdhSummary({
      verses,
      visitedAyahs: sdk.tracking?.visitedAyahs ?? [selectedAyah],
      revealedKeys,
      hintedKeys,
      wordFeedbackByKey: sdk.wordFeedbackState.byWordKey,
    });
    if (summary.totalEvaluatedWords > 0) {
      setHifdhSummary(summary);
    }
  }, [
    awaitingHifdhSummary,
    hintedKeys,
    revealedKeys,
    sdk.evaluating,
    sdk.tracking?.visitedAyahs,
    sdk.wordFeedbackState.byWordKey,
    selectedAyah,
    verses,
  ]);

  const currentChapter = chapters.find((c) => c.id === selectedSurah) ?? null;
  const activeDisplayAyah = sdk.tracking?.activeAyah ?? selectedAyah;

  const currentMushafPage = useMemo(() => {
    if (!currentChapter) return 1;
    const [startPage, endPage] = currentChapter.pages;
    if (explicitPage !== null && explicitPage >= startPage && explicitPage <= endPage) {
      return explicitPage;
    }
    if (startPage >= endPage) return startPage;
    const cachedExact = MushafLayoutService.findCachedPageForAyah(
      currentChapter.id,
      activeDisplayAyah,
    );
    if (cachedExact !== null && cachedExact >= startPage && cachedExact <= endPage) {
      return cachedExact;
    }
    const totalAyahs = Math.max(1, currentChapter.versesCount);
    const pageSpan = endPage - startPage + 1;
    const offset = Math.min(
      pageSpan - 1,
      Math.max(0, Math.floor(((activeDisplayAyah - 1) / totalAyahs) * pageSpan)),
    );
    return startPage + offset;
  }, [activeDisplayAyah, currentChapter, explicitPage]);

  const qcfFont = useQcfFont(currentMushafPage, qcfPack.uiState === 'ready');

  // Sync selectedAyah + manual cursor immediately once a turned page's layout resolves
  useEffect(() => {
    if (sdk.listening || !qcfFont.pageLayout || !currentChapter) return;
    const layout = qcfFont.pageLayout;
    if (layout.page !== currentMushafPage) return;

    const pendingPage = pendingPageCursorSyncRef.current;
    const hasCurOnPage = MushafLayoutService.hasAyahOnPage(layout, currentChapter.id, selectedAyah);
    if (pendingPage === currentMushafPage || !hasCurOnPage) {
      pendingPageCursorSyncRef.current = null;
      const firstOnPage = MushafLayoutService.getFirstAyahOnPage(layout, currentChapter.id);
      if (firstOnPage) {
        if (firstOnPage.surah !== selectedSurah) {
          setSelectedSurah(firstOnPage.surah);
        }
        if (firstOnPage.ayah !== selectedAyah || pendingPage === currentMushafPage) {
          setSelectedAyah(firstOnPage.ayah);
          sdk.setManualCursor(firstOnPage.ayah, 0, firstOnPage.surah);
        }
      }
    }
  }, [
    currentChapter,
    currentMushafPage,
    qcfFont.pageLayout,
    sdk.listening,
    sdk.setManualCursor,
    selectedAyah,
    selectedSurah,
  ]);

  // Auto-turn Mushaf page forward only when live recitation advances past current page
  useEffect(() => {
    if (!sdk.listening || !qcfFont.pageLayout || !currentChapter) return;
    const hasAyah = MushafLayoutService.hasAyahOnPage(
      qcfFont.pageLayout,
      currentChapter.id,
      activeDisplayAyah,
    );
    const cached = hasAyah
      ? null
      : MushafLayoutService.findCachedPageForAyah(currentChapter.id, activeDisplayAyah);
    const targetPage = resolveSafeAutoPageTarget({
      listening: sdk.listening,
      activeAyah: activeDisplayAyah,
      selectedAyah,
      currentPage: currentMushafPage,
      surahPages: currentChapter.pages,
      hasAyahOnCurrentPage: hasAyah,
      cachedTargetPage: cached,
    });
    if (targetPage !== null) {
      setExplicitPage(targetPage);
    }
  }, [
    activeDisplayAyah,
    currentChapter,
    currentMushafPage,
    qcfFont.pageLayout,
    sdk.listening,
    selectedAyah,
  ]);

  const orbState: VoiceOrbState = sdk.listening
    ? 'listen'
    : sdk.evaluating
      ? 'think'
      : 'idle';

  const pausePromptWordKey = useMemo(() => {
    const show = shouldShowPausePrompt({
      hifdhMode,
      listening: sdk.listening,
      lastActivityAtMs: sdk.tracking?.lastActivityAtMs ?? 0,
      nowMs,
      thresholdMs: PAUSE_PROMPT_MS,
    });
    if (!show) return null;
    return findNextHiddenWordKey({
      verses,
      startAyah: selectedAyah,
      activeAyah: sdk.tracking?.activeAyah ?? selectedAyah,
      activeWordIndex: sdk.tracking?.activeWordIndex ?? 0,
      revealedKeys,
      hintedKeys,
      hiddenAnchorAyahs,
    });
  }, [
    hiddenAnchorAyahs,
    hifdhMode,
    hintedKeys,
    nowMs,
    revealedKeys,
    sdk.listening,
    sdk.tracking?.activeAyah,
    sdk.tracking?.activeWordIndex,
    sdk.tracking?.lastActivityAtMs,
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
    ayahAudio.stop();
    sdk.clearFeedback();
    resetHifdhSession();
    setHiddenAnchorAyahs(new Set());
    setExplicitPage(null);
    setSelectedSurah(id);
    setSelectedAyah(1);
    sdk.setManualCursor(1, 0, id);
    setActiveSheet('none');
  };

  const handleSelectPage = (pageNumber: number) => {
    ayahAudio.stop();
    const clamped = Math.max(1, Math.min(QCF_TOTAL_PAGES, Math.trunc(pageNumber)));
    const match = chapters.find((c) => clamped >= c.pages[0] && clamped <= c.pages[1]);
    if (!match) return;
    sdk.clearFeedback();
    resetHifdhSession();
    setHiddenAnchorAyahs(new Set());

    const cachedLayout = MushafLayoutService.getCachedPage(clamped);
    if (!cachedLayout) {
      pendingPageCursorSyncRef.current = clamped;
      void MushafLayoutService.getPage(clamped).catch(() => {});
    } else {
      pendingPageCursorSyncRef.current = null;
    }

    const exactStart = cachedLayout
      ? MushafLayoutService.getFirstAyahOnPage(cachedLayout, match.id)
      : null;

    const targetSurah = exactStart?.surah ?? match.id;
    const targetChapter = chapters.find((c) => c.id === targetSurah) ?? match;
    const [startPage, endPage] = targetChapter.pages;
    const pageSpan = Math.max(1, endPage - startPage + 1);
    const approxAyah =
      exactStart?.ayah ??
      (clamped === startPage
        ? 1
        : Math.max(
            1,
            Math.min(
              targetChapter.versesCount,
              1 + Math.floor(((clamped - startPage) / pageSpan) * targetChapter.versesCount),
            ),
          ));

    setSelectedSurah(targetSurah);
    setSelectedAyah(approxAyah);
    setExplicitPage(clamped);
    sdk.setManualCursor(approxAyah, 0, targetSurah);
    setActiveSheet('none');
  };

  const handleSelectSurahAyah = (surah: number, ayah: number, wordIndex: number) => {
    ayahAudio.stop();
    sdk.clearFeedback();
    resetHifdhSession();
    setHiddenAnchorAyahs(new Set());
    setSelectedSurah(surah);
    setSelectedAyah(ayah);
    sdk.setManualCursor(ayah, wordIndex, surah);
  };

  const handleSelectAyah = (ayah: number) => {
    setExplicitPage(null);
    setSelectedAyah(ayah);
    if (!sdk.listening) {
      sdk.setManualCursor(ayah, 0);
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
    if (sdk.listening) {
      void sdk.stop();
      return;
    }
    if (sdk.evaluating) return;
    if (sdk.modelDownload.state !== 'ready') {
      ayahAudio.stop();
      setActiveSheet('model');
      return;
    }
    ayahAudio.stop();
    const startWord =
      sdk.tracking?.activeAyah === selectedAyah ? sdk.tracking.activeWordIndex : 0;
    void sdk.startMic(selectedSurah, selectedAyah, verses, startWord);
  };

  const handleRetryHifdh = () => {
    ayahAudio.stop();
    if (sdk.modelDownload.state !== 'ready') {
      setActiveSheet('model');
      return;
    }
    sdk.clearFeedback();
    resetHifdhSession();
    setSelectedAyah(1);
    sdk.setManualCursor(1, 0);
    void sdk.startMic(selectedSurah, 1, verses, 0);
  };

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#FBF8F1] text-[#141413] dark:bg-black dark:text-[#F5F2EA]">
      {/* Minimal Single-Row Floating Header (matches video: Surah + Ayah info on right, Page badge on left) */}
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
            onClick={() => setActiveSheet('fonts')}
            data-testid="open-qcf-fonts-btn"
            aria-label="إدارة وتنزيل خطوط المصحف"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              qcfPack.uiState === 'ready'
                ? 'border-[#10B981]/30 bg-[#10B981]/10 text-[#065F46] dark:border-[#34D399]/30 dark:bg-[#10B981]/14 dark:text-[#6EE7B7]'
                : qcfPack.uiState === 'downloading'
                  ? 'border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#1E40AF] dark:text-[#93C5FD]'
                  : 'border-black/10 bg-black/[0.04] text-[#4A463E] hover:bg-black/8 dark:border-white/12 dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/12'
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {qcfPack.uiState === 'ready'
                ? 'خطوط المصحف'
                : qcfPack.uiState === 'downloading'
                  ? `${Math.round(qcfPack.progress.percent)}%`
                  : 'تنزيل الخطوط'}
            </span>
          </button>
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
            data-testid="header-page-badge"
            className="tabular-nums rounded-full border border-black/10 bg-black/[0.04] px-3 py-1 text-xs font-semibold text-[#141413] dark:border-white/12 dark:bg-white/[0.06] dark:text-white/85"
          >
            {currentChapter ? toArabicIndic(currentMushafPage) : '—'}
          </button>
        </div>
      </header>

      {/* Full-Screen Distraction-Free Mushaf Stage */}
      <main className="h-full w-full">
        <MushafCapsuleStage
          chapter={currentChapter}
          mushafPage={currentMushafPage}
          qcfFontFamily={qcfFont.fontFamily}
          qcfFontLoaded={qcfFont.isLoaded}
          qcfFontLoading={qcfFont.isLoading}
          qcfFontError={qcfFont.error}
          qcfPageLayout={qcfFont.pageLayout}
          qcfLayoutLoading={qcfFont.layoutLoading}
          verses={verses}
          versesLoading={versesLoading}
          selectedAyah={selectedAyah}
          totalVersesCount={currentChapter?.versesCount ?? verses.length}
          listening={sdk.listening}
          tracking={sdk.tracking}
          wordFeedbackByKey={sdk.wordFeedbackState.byWordKey}
          masterySummary={sdk.masterySummary}
          hifdhMode={hifdhMode}
          revealedKeys={revealedKeys}
          hintedKeys={hintedKeys}
          hiddenAnchorAyahs={hiddenAnchorAyahs}
          pausePromptWordKey={pausePromptWordKey}
          playingAyahKey={ayahAudio.playingAyahKey}
          loadingAyahKey={ayahAudio.loadingAyahKey}
          onToggleAyahAudio={(surah, ayah) => {
            if (sdk.listening) void sdk.stop();
            ayahAudio.toggleAyah(surah, ayah);
          }}
          onPlayAyahAudio={(surah, ayah) => {
            if (sdk.listening) void sdk.stop();
            ayahAudio.playAyah(surah, ayah);
          }}
          onDismissWordFeedback={sdk.dismissWordFeedback}
          onSelectAyah={handleSelectAyah}
          onSelectPage={handleSelectPage}
          onSelectSurahAyah={handleSelectSurahAyah}
          onSelectManualWord={(ayah, wordIndex) => sdk.setManualCursor(ayah, wordIndex, selectedSurah)}
          onPeekWord={handlePeekWord}
          onToggleAnchorHidden={handleToggleAnchorHidden}
          onSkipToNextAyah={(nextAyah) => {
            sdk.clearFeedback();
            setExplicitPage(null);
            setSelectedAyah(nextAyah);
            sdk.setManualCursor(nextAyah, 0, selectedSurah);
          }}
          onRetryFromWord={(ayah, wordIndex) => {
            ayahAudio.stop();
            if (sdk.modelDownload.state !== 'ready') {
              setActiveSheet('model');
              return;
            }
            setExplicitPage(null);
            setSelectedAyah(ayah);
            void sdk.startMic(selectedSurah, ayah, verses, wordIndex);
          }}
          onOpenRules={() => setActiveSheet('rules')}
          onOpenFontManager={() => setActiveSheet('fonts')}
        />
      </main>

      {/* Transient Non-Idle Alerts Only (re-anchor notice or audio playback failure) */}
      <div className="pointer-events-none fixed inset-x-4 top-[68px] z-30 flex flex-col items-center gap-2 sm:top-3.5">
        {sdk.tracking?.reanchored && (
          <div className="rounded-full border border-[#3B82F6]/30 bg-[#141416] px-3.5 py-1 text-[11px] font-medium text-[#93C5FD] shadow">
            تمت متابعة التلاوة عند الآية {toArabicIndic(sdk.tracking.activeAyah)}
          </div>
        )}
        {ayahAudio.audioError && (
          <div
            role="status"
            className="pointer-events-auto flex items-center gap-2 rounded-full border border-[#EF4444]/35 bg-[#FAF7F2] px-3.5 py-1 text-[11px] text-[#991B1B] shadow-md dark:bg-[#1A1212] dark:text-[#FCA5A5]"
          >
            <span>{ayahAudio.audioError}</span>
            <button
              type="button"
              onClick={ayahAudio.clearAudioError}
              aria-label="إغلاق تنبيه الصوت"
              className="rounded-full p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Dev-only sample test proof pill (cornered cleanly away from the Mushaf banner) */}
      {import.meta.env.DEV && sdk.sampleAutoResult && (
        <div
          data-testid="ql-sample-output"
          className="fixed bottom-24 left-4 z-20 hidden max-w-xs rounded-xl border border-black/10 bg-[#FAF7F2] px-3 py-2 text-[11px] text-[#141413] shadow-lg sm:block dark:border-white/12 dark:bg-[#141416] dark:text-white/85"
        >
          <div className="font-semibold text-[#10B981] dark:text-[#6ef3d6]">
            فحص عيّنة ({sdk.sampleAutoResult.clipName})
          </div>
          <p className="mt-0.5 truncate">{sdk.sampleAutoResult.text}</p>
        </div>
      )}

      {/* SDK Error Alert (cleanly above bottom capsule only on real errors) */}
      {sdk.error && (
        <div className="pointer-events-none fixed inset-x-4 bottom-24 z-30 flex justify-center">
          <div
            role="alert"
            className="pointer-events-auto flex w-full max-w-md flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#EF4444]/35 bg-[#FAF7F2] px-4 py-2.5 text-xs text-[#991B1B] shadow-xl dark:border-[#F87171]/35 dark:bg-[#1A1212] dark:text-[#FCA5A5]"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium leading-snug">{sdk.error.message}</p>
                {sdk.error.code && (
                  <p className="font-mono-tech mt-0.5 text-[10px] opacity-80">
                    {sdk.error.code}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {sdk.error.isEmbeddedBlock && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full bg-[#141416] px-2.5 py-1 text-[11px] font-medium text-white dark:bg-white dark:text-[#141416]"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>فتح مستقل</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => void sdk.retryInit()}
                className="inline-flex items-center gap-1 rounded-full border border-current/30 px-2.5 py-1 text-[11px] font-medium"
              >
                <RotateCcw className="h-3 w-3" />
                <span>إعادة</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sleek Matte Bottom Control Capsule (Exact VoiceOrb + Icon-only Eye/EyeOff Hifdh toggle) */}
      <BottomControlCapsule
        orbState={orbState}
        readinessPhase={sdk.readinessPhase}
        readinessLabelAr={sdk.readinessLabelAr}
        activeSource={sdk.activeSource}
        audioEnergyRef={sdk.audioEnergyRef}
        disabled={sdk.evaluating}
        hifdhMode={hifdhMode}
        canPrevAyah={Boolean(currentChapter && selectedAyah > 1 && !sdk.listening)}
        canNextAyah={Boolean(
          currentChapter && selectedAyah < currentChapter.versesCount && !sdk.listening,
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
            currentPage={currentMushafPage}
            onSelectSurah={handleSelectSurah}
            onSelectPage={handleSelectPage}
          />
        </SheetOverlay>
      )}

      {/* Mushaf QCF Fonts Download & Management Dialog */}
      {activeSheet === 'fonts' && (
        <MushafFontsDialog
          manager={qcfPack}
          onClose={() => setActiveSheet('none')}
          onEnterReader={() => setActiveSheet('none')}
        />
      )}

      {/* Local Voice Model Download & Warm-up Dialog */}
      {activeSheet === 'model' && (
        <ModelDownloadDialog
          info={sdk.modelDownload}
          onStartDownload={() => void sdk.startModelDownload()}
          onClose={() => setActiveSheet('none')}
        />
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
                  <h2 className="text-sm font-bold">القارئ المعتمد للاستماع</h2>
                  <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                    يُستخدم عند الضغط على رقم الآية أو الضغط المطوّل على أي كلمة
                  </p>
                </div>
                <select
                  aria-label="اختيار القارئ"
                  data-testid="reciter-select"
                  value={reciterId}
                  onChange={(e) => handleChangeReciter(e.target.value as ReciterId)}
                  className="cursor-pointer rounded-full border border-black/12 bg-white px-4 py-1.5 text-xs font-medium text-[#141413] dark:border-white/15 dark:bg-[#1E1E22] dark:text-[#F5F2EA]"
                >
                  {RECITERS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nameAr} — {r.styleAr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/8 pt-3 dark:border-white/10">
                <div>
                  <h2 className="text-sm font-bold">دقة التقييم المعاير</h2>
                  <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                    يُطبّق فوريّاً على الملاحظات والتنبيهات المسجّلة
                  </p>
                </div>
                <select
                  aria-label="مستوى الدقة"
                  data-testid="preset-select"
                  value={sdk.preset}
                  onChange={(e) => sdk.setPreset(e.target.value as SitePreset)}
                  className="cursor-pointer rounded-full border border-black/12 bg-white px-4 py-1.5 text-xs font-medium text-[#141413] dark:border-white/15 dark:bg-[#1E1E22] dark:text-[#F5F2EA]"
                >
                  {(['strict', 'balanced', 'sensitive', 'very_sensitive'] as SitePreset[]).map(
                    (p) => (
                      <option key={p} value={p}>
                        {PRESET_LABELS_AR[p].title}
                      </option>
                    ),
                  )}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/8 pt-3 dark:border-white/10">
                <div>
                  <h2 className="text-sm font-bold">وضع سياق النموذج</h2>
                  <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                    اختيار التوازن بين عمق السياق الصوتي وسرعة التدفق اللحظي
                  </p>
                </div>
                <select
                  aria-label="وضع سياق النموذج"
                  data-testid="context-mode-select"
                  value={sdk.contextMode}
                  onChange={(e) => sdk.setContextMode(e.target.value as StreamingContextMode)}
                  className="cursor-pointer rounded-full border border-black/12 bg-white px-4 py-1.5 text-xs font-medium text-[#141413] dark:border-white/15 dark:bg-[#1E1E22] dark:text-[#F5F2EA]"
                >
                  <option value="accurate">دقيق ومتوازن (التجويد والحركات)</option>
                  <option value="fast">استجابة فورية (أسرع تدفق)</option>
                </select>
              </div>

              <div className="space-y-3 border-t border-black/8 pt-3 dark:border-white/10">
                <div>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
                    <span className="font-medium">فحص إبدال الحروف والحركات (تشمل قيد التحقق)</span>
                    <input
                      type="checkbox"
                      data-testid="optin-unverified-toggle"
                      checked={sdk.optInUnverified}
                      onChange={(e) => sdk.setOptInUnverified(e.target.checked)}
                      className="h-4 w-4 accent-[#63b3ff]"
                    />
                  </label>
                  <p className="mt-1 text-[11px] leading-snug text-[#6B655B] dark:text-white/55">
                    يُفعِّل رصد إبدال الحروف وتبديل الحركات في النطق، ويُعلِّم الملاحظات قيد التحقق الإضافي بوضوح.
                  </p>
                </div>

                <div className="border-t border-black/6 pt-2.5 dark:border-white/8">
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
                    <span className="font-medium">تضمين تنبيهات التجويد الأولية (المد والقلقلة والشدّة)</span>
                    <input
                      type="checkbox"
                      data-testid="experimental-tajweed-toggle"
                      checked={sdk.includeExperimentalTajweed}
                      onChange={(e) => sdk.setIncludeExperimentalTajweed(e.target.checked)}
                      className="h-4 w-4 accent-[#63b3ff]"
                    />
                  </label>
                  <p className="mt-1 text-[11px] leading-snug text-[#6B655B] dark:text-white/55">
                    رؤوس تجويد تجريبية؛ إيقافها يتجنّب التنبيهات الخاطئة على القراءات المتقنة ولا تغني عن التلقي على الشيخ.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/8 pt-3 text-xs dark:border-white/10">
                <div>
                  <span className="font-semibold">خطوط المصحف الشريف (QCF V2)</span>
                  <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                    {qcfPack.uiState === 'ready'
                      ? `مكتملة (${toArabicIndic(qcfPack.storedCount)} / ${toArabicIndic(QCF_TOTAL_PAGES)} صفحة)`
                      : qcfPack.uiState === 'downloading'
                        ? `جارٍ التنزيل (${Math.round(qcfPack.progress.percent)}%)`
                        : qcfPack.uiState === 'needs_update'
                          ? 'بحاجة للتحديث للإصدار v2_qcf_v1_remote'
                          : 'غير منزّلة محلياً بالكامل'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSheet('fonts')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>إدارة الخطوط</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/8 pt-3 text-xs dark:border-white/10">
                <div>
                  <span className="font-semibold">النموذج الصوتي المحلي</span>
                  <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                    {sdk.modelDownload.state === 'ready'
                      ? 'جاهز محلياً للعمل الفوري بدون إنترنت'
                      : sdk.modelDownload.state === 'downloading'
                        ? `جارٍ التنزيل (${Math.round(sdk.modelDownload.percent)}%)`
                        : sdk.modelDownload.state === 'warming'
                          ? 'جارٍ التثبيت والتهيئة في الذاكرة...'
                          : sdk.modelDownload.state === 'checking'
                            ? 'جارٍ الفحص...'
                            : sdk.modelDownload.state === 'error'
                              ? 'تعذر التحميل أو الإعداد'
                              : 'غير منزّل محلياً (~٥٥٫٥ م.ب)'}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="open-model-dialog-btn"
                  onClick={() => setActiveSheet('model')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {sdk.modelDownload.state === 'ready' ? 'إدارة النموذج' : 'تنزيل النموذج'}
                  </span>
                </button>
              </div>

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

              {import.meta.env.DEV && sdk.sampleClips.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/8 pt-3 text-xs dark:border-white/10">
                  <span>تجربة مقطع صوتي تجريبي</span>
                  <button
                    type="button"
                    disabled={sdk.listening || sdk.status !== 'ready'}
                    onClick={() => {
                      setActiveSheet('none');
                      void sdk.playSampleClip(selectedSurah, selectedAyah, sdk.sampleClips[0], verses);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#141416] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-45 dark:bg-white dark:text-[#141416]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>تشغيل العيّنة</span>
                  </button>
                </div>
              )}
            </section>

            {/* Heard Output Strip (if any) */}
            {sdk.heardText && (
              <section className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.04]">
                <h2 className="text-xs font-semibold text-[#6B655B] dark:text-white/55">
                  آخر ما سمعه النموذج
                </h2>
                <p
                  data-testid="heard-output"
                  className="mt-2 text-sm leading-relaxed text-[#141413] dark:text-[#F5F2EA]"
                  dir="rtl"
                >
                  {sdk.heardText}
                </p>
              </section>
            )}

            <DiagnosticsView
              diagnosis={sdk.diagnosis}
              originCheck={sdk.originCheck}
              modelInfo={sdk.modelInfo}
              selfCheck={sdk.selfCheck}
              masterySummary={sdk.masterySummary}
              onRefresh={() => void sdk.refreshDiagnosis()}
              selfCheckRunning={selfCheckRunning}
              onRunSelfCheck={() => {
                setSelfCheckRunning(true);
                void sdk.runSelfCheck().finally(() => setSelfCheckRunning(false));
              }}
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
