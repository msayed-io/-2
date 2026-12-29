import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import { BottomControlCapsule } from './components/BottomControlCapsule';
import { DiagnosticsView } from './components/DiagnosticsView';
import { HifdhSummaryCard } from './components/HifdhSummaryCard';
import { MaterialKeyboardArrowDownIcon } from './components/MaterialIcons';
import { ModelDownloadDialog } from './components/ModelDownloadDialog';
import { MushafCapsuleStage } from './components/MushafCapsuleStage';
import { SourcesView } from './components/SourcesView';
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
  PAUSE_PROMPT_MS,
  PRESET_LABELS_AR,
  resolveSafeAutoPageTarget,
  shouldShowPausePrompt,
  toArabicIndic,
  type HifdhSessionSummary,
  type SitePreset,
  type StreamingContextMode,
} from './engine';
import { useQcfFont } from './hooks/useQcfFont';
import { useTajweedSession } from './hooks/useTajweedSession';
import {
  MushafLayoutService,
  type MushafPageIndexEntry,
} from './services/MushafLayoutService';
import { QCF_TOTAL_PAGES } from './services/qcfPackConfig';
import {
  RECITERS,
  readStoredReciterId,
  saveStoredReciterId,
  useAyahAudioPlayer,
  type ReciterId,
} from './services/quranAudioService';

type ActiveSheet = 'none' | 'surahs' | 'rules' | 'settings' | 'model' | 'sources';

function readInitialPageFromUrl(): number {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('page');
    if (!raw) return 1;
    const n = Number.parseInt(raw, 10);
    if (Number.isInteger(n) && n >= 1 && n <= QCF_TOTAL_PAGES) return n;
  } catch {
    // ignore invalid query
  }
  return 1;
}

export default function App() {
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>('none');
  const [chapters, setChapters] = useState<ChapterMeta[]>([]);
  const [pageIndex, setPageIndex] = useState<MushafPageIndexEntry[]>([]);
  const [currentPage, setCurrentPage] = useState<number>(readInitialPageFromUrl);
  const [selectedSurah, setSelectedSurah] = useState<number>(1);
  const [selectedAyah, setSelectedAyah] = useState<number>(1);
  const [verses, setVerses] = useState<AyahVerse[]>([]);

  // Hifdh / Memorization Mode state (preserved inside Settings)
  const [hifdhMode, setHifdhMode] = useState<boolean>(false);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const [hintedKeys, setHintedKeys] = useState<Set<string>>(() => new Set());
  const [hiddenAnchorAyahs, setHiddenAnchorAyahs] = useState<Set<number>>(() => new Set());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [hifdhSummary, setHifdhSummary] = useState<HifdhSessionSummary | null>(null);
  const [awaitingHifdhSummary, setAwaitingHifdhSummary] = useState<boolean>(false);
  const [reciterId, setReciterIdState] = useState<ReciterId>(readStoredReciterId);
  const [selfCheckRunning, setSelfCheckRunning] = useState<boolean>(false);
  const [showSdkErrorOverlay, setShowSdkErrorOverlay] = useState<boolean>(false);

  const prevListeningRef = useRef<boolean>(false);
  const sdk = useTajweedSession();
  const ayahAudio = useAyahAudioPlayer(chapters, reciterId);
  const qcfFont = useQcfFont(currentPage);

  // Enforce dark #000000 Mushaf appearance permanently on root
  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  const handleChangeReciter = (next: ReciterId) => {
    ayahAudio.stop();
    setReciterIdState(next);
    saveStoredReciterId(next);
  };

  // Suppress acoustic mic feed during verse audio playback
  useEffect(() => {
    sdk.setVerseAudioPlaying(Boolean(ayahAudio.playingAyahKey));
  }, [ayahAudio.playingAyahKey, sdk.setVerseAudioPlaying]);

  useEffect(() => {
    let active = true;
    Promise.all([loadChapters(), MushafLayoutService.loadPageIndex()])
      .then(([list, idx]) => {
        if (!active) return;
        setChapters(list);
        setPageIndex(idx);
        const entry = idx[currentPage - 1];
        if (entry) {
          setSelectedSurah(entry.s);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    loadSurahVerses(selectedSurah)
      .then((list) => {
        if (!active) return;
        setVerses(list);
      })
      .catch(() => {
        if (!active) return;
        setVerses([]);
      });
    return () => {
      active = false;
    };
  }, [selectedSurah]);

  // Background pre-warm phonetic references for the active surah/ayah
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
        if (committed[k] === 'matched' && !next.has(k)) {
          next.add(k);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [sdk.tracking?.committedWords]);

  useEffect(() => {
    if (!hifdhMode || !sdk.listening) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(id);
  }, [hifdhMode, sdk.listening]);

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

  // Sync selectedSurah/selectedAyah whenever page layout resolves
  useEffect(() => {
    if (sdk.listening || !qcfFont.pageLayout) return;
    if (qcfFont.pageLayout.page_number !== currentPage) return;
    const firstOnPage = MushafLayoutService.getFirstAyahOnPage(qcfFont.pageLayout);
    if (!firstOnPage) return;
    const hasCurrent = MushafLayoutService.hasAyahOnPage(
      qcfFont.pageLayout,
      selectedSurah,
      selectedAyah,
    );
    if (!hasCurrent) {
      setSelectedSurah(firstOnPage.surah);
      setSelectedAyah(firstOnPage.ayah);
      sdk.setManualCursor(firstOnPage.ayah, 0, firstOnPage.surah);
    }
  }, [currentPage, qcfFont.pageLayout, sdk.listening, sdk.setManualCursor, selectedAyah, selectedSurah]);

  const currentChapter = useMemo(() => {
    const pageSurahId =
      qcfFont.pageLayout?.page_number === currentPage
        ? qcfFont.pageLayout.surah_number
        : pageIndex[currentPage - 1]?.s ?? selectedSurah;
    return chapters.find((c) => c.id === pageSurahId) ?? chapters.find((c) => c.id === selectedSurah) ?? null;
  }, [chapters, currentPage, pageIndex, qcfFont.pageLayout, selectedSurah]);

  const currentJuz = useMemo(() => {
    if (qcfFont.pageLayout?.page_number === currentPage) {
      return qcfFont.pageLayout.juz_number;
    }
    return pageIndex[currentPage - 1]?.j ?? 1;
  }, [currentPage, pageIndex, qcfFont.pageLayout]);

  const activeDisplayAyah = sdk.tracking?.activeAyah ?? selectedAyah;

  // Auto-turn Mushaf page forward only when live recitation advances past current page
  useEffect(() => {
    if (!sdk.listening || !qcfFont.pageLayout || !currentChapter) return;
    const hasAyah = MushafLayoutService.hasAyahOnPage(
      qcfFont.pageLayout,
      selectedSurah,
      activeDisplayAyah,
    );
    const cached = hasAyah
      ? null
      : MushafLayoutService.findCachedPageForAyah(selectedSurah, activeDisplayAyah);
    const targetPage = resolveSafeAutoPageTarget({
      listening: sdk.listening,
      activeAyah: activeDisplayAyah,
      selectedAyah,
      currentPage,
      surahPages: currentChapter.pages,
      hasAyahOnCurrentPage: hasAyah,
      cachedTargetPage: cached,
    });
    if (targetPage !== null) {
      setCurrentPage(targetPage);
    }
  }, [activeDisplayAyah, currentChapter, currentPage, qcfFont.pageLayout, sdk.listening, selectedAyah, selectedSurah]);

  const resetHifdhSession = useCallback(() => {
    setRevealedKeys(new Set());
    setHintedKeys(new Set());
    setHifdhSummary(null);
    setAwaitingHifdhSummary(false);
  }, []);

  const handleSelectPage = useCallback(
    (pageNumber: number) => {
      ayahAudio.stop();
      const clamped = Math.max(1, Math.min(QCF_TOTAL_PAGES, Math.trunc(pageNumber)));
      sdk.clearFeedback();
      resetHifdhSession();
      setHiddenAnchorAyahs(new Set());
      setCurrentPage(clamped);
      const cached = MushafLayoutService.getCachedPage(clamped);
      if (cached) {
        const first = MushafLayoutService.getFirstAyahOnPage(cached);
        if (first) {
          setSelectedSurah(first.surah);
          setSelectedAyah(first.ayah);
          sdk.setManualCursor(first.ayah, 0, first.surah);
        }
      } else {
        const idxEntry = pageIndex[clamped - 1];
        if (idxEntry) {
          setSelectedSurah(idxEntry.s);
        }
      }
      setActiveSheet('none');
    },
    [ayahAudio, pageIndex, resetHifdhSession, sdk],
  );

  // Keyboard page turn (RTL book: ArrowLeft -> next page, ArrowRight -> previous page)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeSheet !== 'none' || sdk.listening) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'ArrowLeft' && currentPage < QCF_TOTAL_PAGES) {
        e.preventDefault();
        handleSelectPage(currentPage + 1);
      } else if (e.key === 'ArrowRight' && currentPage > 1) {
        e.preventDefault();
        handleSelectPage(currentPage - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSheet, currentPage, handleSelectPage, sdk.listening]);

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

  const handleSelectSurah = (id: number) => {
    ayahAudio.stop();
    sdk.clearFeedback();
    resetHifdhSession();
    setHiddenAnchorAyahs(new Set());
    const ch = chapters.find((c) => c.id === id);
    const startPage = ch ? ch.pages[0] : 1;
    setSelectedSurah(id);
    setSelectedAyah(1);
    setCurrentPage(startPage);
    sdk.setManualCursor(1, 0, id);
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
    setSelectedAyah(ayah);
    if (!sdk.listening) {
      sdk.setManualCursor(ayah, 0);
    }
  };

  const handleToggleHifdh = () => {
    setHifdhMode((prev) => {
      const next = !prev;
      if (next) resetHifdhSession();
      else setHifdhSummary(null);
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
    if (sdk.error) {
      setShowSdkErrorOverlay(true);
      return;
    }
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
    <div className="relative h-dvh w-full overflow-hidden bg-black text-white">
      {/* Top Capsule — exact spec: 15px side margin, 52px height, full pill, #161616, 4px below safe-area-inset-top */}
      <header
        dir="ltr"
        data-testid="top-mushaf-capsule"
        className="fixed z-30 flex h-[52px] items-center justify-between rounded-full bg-[#161616] px-[17px] text-white"
        style={{
          top: 'calc(env(safe-area-inset-top, 0px) + 4px)',
          left: '15px',
          right: '15px',
        }}
      >
        {/* Left: Surah name (16px bold) + down arrow + «الجزء» (12px #BCBCBC) */}
        <button
          type="button"
          onClick={() => setActiveSheet('surahs')}
          data-testid="header-surah-btn"
          aria-label={
            currentChapter
              ? `سورة ${currentChapter.nameArabic}، الجزء ${toArabicIndic(currentJuz)} — اختيار السورة`
              : 'اختيار السورة'
          }
          className="flex min-h-[44px] cursor-pointer flex-col items-start justify-center text-left transition-opacity hover:opacity-80 focus-visible:outline-1 focus-visible:outline-white/60"
        >
          <span className="flex items-center gap-1 leading-tight">
            <span dir="rtl" className="text-[16px] font-bold leading-none text-white">
              {currentChapter ? currentChapter.nameArabic : '—'}
            </span>
            <MaterialKeyboardArrowDownIcon size={20} className="shrink-0 text-white" />
          </span>
          <span dir="rtl" className="mt-[2px] text-[12px] font-normal leading-none text-[#BCBCBC]">
            الجزء {toArabicIndic(currentJuz)}
          </span>
        </button>

        {/* Right: Arabic-Indic Page Number (15px bold) */}
        <span
          dir="rtl"
          data-testid="header-page-badge"
          className="tabular-nums text-[15px] font-bold leading-none text-white"
        >
          {toArabicIndic(currentPage)}
        </span>
      </header>

      {/* Main Mushaf Page Stage — vertically centered between top capsule and bottom bar, zero scroll */}
      <main className="h-full w-full bg-black">
        <MushafCapsuleStage
          chapter={currentChapter}
          mushafPage={currentPage}
          qcfFontFamily={qcfFont.fontFamily}
          qcfFontLoaded={qcfFont.isLoaded}
          qcfFontLoading={qcfFont.isLoading}
          qcfFontError={qcfFont.error}
          qcfPageLayout={qcfFont.pageLayout}
          qcfLayoutLoading={qcfFont.layoutLoading}
          verses={verses}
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
            setSelectedAyah(nextAyah);
            sdk.setManualCursor(nextAyah, 0, selectedSurah);
          }}
          onRetryFromWord={(ayah, wordIndex) => {
            ayahAudio.stop();
            if (sdk.modelDownload.state !== 'ready') {
              setActiveSheet('model');
              return;
            }
            setSelectedAyah(ayah);
            void sdk.startMic(selectedSurah, ayah, verses, wordIndex);
          }}
          onOpenRules={() => setActiveSheet('rules')}
        />
      </main>

      {/* Transient non-idle alerts only */}
      {(sdk.tracking?.reanchored || ayahAudio.audioError) && (
        <div
          className="pointer-events-none fixed inset-x-4 z-30 flex flex-col items-center gap-2"
          style={{ top: 'calc(env(safe-area-inset-top, 0px) + 64px)' }}
        >
          {sdk.tracking?.reanchored && (
            <div className="rounded-full bg-[#161616] px-3.5 py-1 text-[11px] font-medium text-[#93C5FD]">
              تمت متابعة التلاوة عند الآية {toArabicIndic(sdk.tracking.activeAyah)}
            </div>
          )}
          {ayahAudio.audioError && (
            <div
              role="status"
              className="pointer-events-auto flex items-center gap-2 rounded-full bg-[#161616] px-3.5 py-1 text-[11px] text-[#FCA5A5]"
            >
              <span>{ayahAudio.audioError}</span>
              <button
                type="button"
                onClick={ayahAudio.clearAudioError}
                aria-label="إغلاق تنبيه الصوت"
                className="rounded-full p-0.5 hover:bg-white/10"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* SDK Error Alert — surfaced only on user action so Quran lines stay unobstructed while reading */}
      {sdk.error && showSdkErrorOverlay && (
        <div
          className="pointer-events-none fixed inset-x-4 z-30 flex justify-center"
          style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 78px)' }}
        >
          <div
            role="alert"
            className="pointer-events-auto flex w-full max-w-md flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-[#161616] px-4 py-2.5 text-xs text-[#FCA5A5]"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium leading-snug">{sdk.error.message}</p>
                {sdk.error.code && (
                  <p className="font-mono-tech mt-0.5 text-[10px] opacity-80">{sdk.error.code}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {sdk.error.isEmbeddedBlock && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-black"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>فتح مستقل</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => void sdk.retryInit()}
                className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>إعادة</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSdkErrorOverlay(false)}
                aria-label="إغلاق التنبيه"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Control Bar (exact reference when idle, liquid-silver VoiceOrb when active) */}
      <BottomControlCapsule
        orbState={orbState}
        readinessPhase={sdk.readinessPhase}
        readinessLabelAr={sdk.readinessLabelAr}
        activeSource={sdk.activeSource}
        audioEnergyRef={sdk.audioEnergyRef}
        disabled={sdk.evaluating}
        onOrbClick={handleOrbClick}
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

      {/* Surah & Juz Index Sheet */}
      {activeSheet === 'surahs' && (
        <SheetOverlay title="فهرس المصحف" onClose={() => setActiveSheet('none')}>
          <SurahIndexView
            chapters={chapters}
            pageIndex={pageIndex}
            selectedSurah={currentChapter?.id ?? selectedSurah}
            currentPage={currentPage}
            onSelectSurah={handleSelectSurah}
            onSelectPage={handleSelectPage}
          />
        </SheetOverlay>
      )}

      {/* Local Voice Model Download Dialog */}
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

      {/* Mandatory Sources («المصادر») Attribution Sheet */}
      {activeSheet === 'sources' && (
        <SheetOverlay title="المصادر" onClose={() => setActiveSheet('none')}>
          <SourcesView />
        </SheetOverlay>
      )}

      {/* Settings & Diagnostics Sheet */}
      {activeSheet === 'settings' && (
        <SheetOverlay title="الإعدادات" onClose={() => setActiveSheet('none')}>
          <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:px-6">
            <section className="space-y-4 rounded-2xl bg-[#161616] p-4">
              {/* Preserved Hifdh Mode Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-white">وضع التسميع والحفظ (إخفاء الكلمات)</h2>
                  <p className="text-[11px] text-[#BCBCBC]">
                    تظهر الكلمات تدريجياً أثناء التلاوة أو بالضغط على الموضع المخفي
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="hifdh-toggle"
                  aria-pressed={hifdhMode}
                  onClick={handleToggleHifdh}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                    hifdhMode ? 'bg-white text-black' : 'bg-white/10 text-white'
                  }`}
                >
                  {hifdhMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>{hifdhMode ? 'مفعّل' : 'إيقاف'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
                <div>
                  <h2 className="text-sm font-bold text-white">القارئ المعتمد للاستماع</h2>
                  <p className="text-[11px] text-[#BCBCBC]">
                    يُستخدم عند الضغط على رقم الآية أو الضغط المطوّل على أي كلمة
                  </p>
                </div>
                <select
                  aria-label="اختيار القارئ"
                  data-testid="reciter-select"
                  value={reciterId}
                  onChange={(e) => handleChangeReciter(e.target.value as ReciterId)}
                  className="cursor-pointer rounded-full bg-[#242424] px-4 py-1.5 text-xs font-medium text-white"
                >
                  {RECITERS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nameAr} — {r.styleAr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
                <div>
                  <h2 className="text-sm font-bold text-white">دقة التقييم المعاير</h2>
                  <p className="text-[11px] text-[#BCBCBC]">
                    يُطبّق فوريّاً على الملاحظات والتنبيهات المسجّلة
                  </p>
                </div>
                <select
                  aria-label="مستوى الدقة"
                  data-testid="preset-select"
                  value={sdk.preset}
                  onChange={(e) => sdk.setPreset(e.target.value as SitePreset)}
                  className="cursor-pointer rounded-full bg-[#242424] px-4 py-1.5 text-xs font-medium text-white"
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

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
                <div>
                  <h2 className="text-sm font-bold text-white">وضع سياق النموذج</h2>
                  <p className="text-[11px] text-[#BCBCBC]">
                    اختيار التوازن بين عمق السياق الصوتي وسرعة التدفق اللحظي
                  </p>
                </div>
                <select
                  aria-label="وضع سياق النموذج"
                  data-testid="context-mode-select"
                  value={sdk.contextMode}
                  onChange={(e) => sdk.setContextMode(e.target.value as StreamingContextMode)}
                  className="cursor-pointer rounded-full bg-[#242424] px-4 py-1.5 text-xs font-medium text-white"
                >
                  <option value="accurate">دقيق ومتوازن (التجويد والحركات)</option>
                  <option value="fast">استجابة فورية (أسرع تدفق)</option>
                </select>
              </div>

              <div className="space-y-3 border-t border-white/10 pt-3">
                <div>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-white">
                    <span className="font-medium">فحص إبدال الحروف والحركات (تشمل قيد التحقق)</span>
                    <input
                      type="checkbox"
                      data-testid="optin-unverified-toggle"
                      checked={sdk.optInUnverified}
                      onChange={(e) => sdk.setOptInUnverified(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                </div>

                <div className="border-t border-white/10 pt-2.5">
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-white">
                    <span className="font-medium">تضمين تنبيهات التجويد الأولية (المد والقلقلة والشدّة)</span>
                    <input
                      type="checkbox"
                      data-testid="experimental-tajweed-toggle"
                      checked={sdk.includeExperimentalTajweed}
                      onChange={(e) => sdk.setIncludeExperimentalTajweed(e.target.checked)}
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
                <div>
                  <span className="font-semibold text-white">النموذج الصوتي المحلي</span>
                  <p className="text-[11px] text-[#BCBCBC]">
                    {sdk.modelDownload.state === 'ready'
                      ? 'جاهز محلياً للعمل الفوري بدون إنترنت'
                      : sdk.modelDownload.state === 'downloading'
                        ? `جارٍ التنزيل (${Math.round(sdk.modelDownload.percent)}%)`
                        : 'غير منزّل محلياً'}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="open-model-dialog-btn"
                  onClick={() => setActiveSheet('model')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{sdk.modelDownload.state === 'ready' ? 'إدارة النموذج' : 'تنزيل النموذج'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
                <span className="text-white">مراجع أحكام التجويد في الكتب</span>
                <button
                  type="button"
                  onClick={() => setActiveSheet('rules')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>فتح المراجع</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
                <span className="text-white">المصادر والتراخيص (QUL · مجمع الملك فهد)</span>
                <button
                  type="button"
                  data-testid="open-sources-btn"
                  onClick={() => setActiveSheet('sources')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>المصادر</span>
                </button>
              </div>

              {import.meta.env.DEV && sdk.sampleClips.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
                  <span className="text-white">تجربة مقطع صوتي تجريبي</span>
                  <button
                    type="button"
                    disabled={sdk.listening || sdk.status !== 'ready'}
                    onClick={() => {
                      setActiveSheet('none');
                      void sdk.playSampleClip(selectedSurah, selectedAyah, sdk.sampleClips[0], verses);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black disabled:opacity-45"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>تشغيل العيّنة</span>
                  </button>
                </div>
              )}
            </section>

            {sdk.heardText && (
              <section className="rounded-2xl bg-[#161616] p-4">
                <h2 className="text-xs font-semibold text-[#BCBCBC]">آخر ما سمعه النموذج</h2>
                <p data-testid="heard-output" className="mt-2 text-sm leading-relaxed text-white" dir="rtl">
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
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
    >
      <div
        className="mx-auto flex w-full max-w-5xl shrink-0 items-center justify-between px-4 py-2.5 sm:px-6"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)' }}
      >
        <span className="text-[17px] font-bold tracking-tight text-white">{title}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={`إغلاق ${title}`}
          className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[#161616] text-white transition-colors hover:bg-white/15"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
