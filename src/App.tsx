import { useEffect, useState } from 'react';
import { TopBar, type ActiveTab } from './components/TopBar';
import { ReciteStage } from './components/ReciteStage';
import { SurahIndexView } from './components/SurahIndexView';
import { TajweedRulesView } from './components/TajweedRulesView';
import { DiagnosticsView } from './components/DiagnosticsView';
import {
  loadChapters,
  loadSurahVerses,
  type AyahVerse,
  type ChapterMeta,
} from './data/quranLoader';
import { useTajweedSession } from './hooks/useTajweedSession';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('recite');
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

  const sdk = useTajweedSession();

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
        if (!active) return;
        setChapters(list);
      })
      .catch(() => {
        // leave empty on error
      });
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

  const currentChapter = chapters.find((c) => c.id === selectedSurah) ?? null;

  const handleSelectSurah = (id: number) => {
    sdk.clearFeedback();
    setSelectedSurah(id);
    setSelectedAyah(1);
    sdk.setManualCursor(1, 0);
    setActiveTab('recite');
  };

  const handleSelectAyah = (ayah: number) => {
    setSelectedAyah(ayah);
    if (!sdk.listening) {
      sdk.setManualCursor(ayah, 0);
    }
  };

  const handlePrimaryAction = () => {
    if (sdk.listening) {
      void sdk.stop();
    } else {
      setActiveTab('recite');
      void sdk.startMic(selectedSurah, selectedAyah, verses);
    }
  };

  return (
    <div className="flex min-h-screen flex-col text-[#1C1917] dark:text-[#F3E9D6]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        listening={sdk.listening}
        onPrimaryAction={handlePrimaryAction}
        disabled={sdk.status === 'loading'}
      />

      <main className="flex-1">
        {activeTab === 'recite' && (
          <ReciteStage
            chapter={currentChapter}
            verses={verses}
            versesLoading={versesLoading}
            selectedAyah={selectedAyah}
            onSelectAyah={handleSelectAyah}
            onOpenSurahs={() => setActiveTab('surahs')}
            onOpenRules={() => setActiveTab('rules')}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode((prev) => !prev)}
            sdkStatus={sdk.status}
            loadingLabel={sdk.loadingLabel}
            downloadProgress={sdk.downloadProgress}
            error={sdk.error}
            listening={sdk.listening}
            activeSource={sdk.activeSource}
            evaluating={sdk.evaluating}
            heardText={sdk.heardText}
            settledTokens={sdk.settledTokens}
            pendingTokens={sdk.pendingTokens}
            isFinal={sdk.isFinal}
            tracking={sdk.tracking}
            wordFeedbackState={sdk.wordFeedbackState}
            sampleClips={sdk.sampleClips}
            lastTake={sdk.lastTake}
            sampleAutoResult={sdk.sampleAutoResult}
            preset={sdk.preset}
            onChangePreset={sdk.setPreset}
            optInUnverified={sdk.optInUnverified}
            onToggleOptInUnverified={sdk.setOptInUnverified}
            onSelectManualWord={(ayah, wordIndex) => sdk.setManualCursor(ayah, wordIndex)}
            onStartMic={(startAyah, startWordIndex) =>
              void sdk.startMic(
                selectedSurah,
                startAyah ?? selectedAyah,
                verses,
                startWordIndex ?? 0,
              )
            }
            onPlaySample={(clip) =>
              void sdk.playSampleClip(selectedSurah, selectedAyah, clip, verses)
            }
            onStop={() => void sdk.stop()}
            onRetryInit={() => void sdk.retryInit()}
            onClearFeedback={sdk.clearFeedback}
          />
        )}

        {activeTab === 'surahs' && (
          <SurahIndexView
            chapters={chapters}
            selectedSurah={selectedSurah}
            onSelectSurah={handleSelectSurah}
          />
        )}

        {activeTab === 'rules' && <TajweedRulesView />}

        {activeTab === 'diagnostics' && (
          <DiagnosticsView
            diagnosis={sdk.diagnosis}
            originCheck={sdk.originCheck}
            modelInfo={sdk.modelInfo}
            onRefresh={() => void sdk.refreshDiagnosis()}
          />
        )}
      </main>

      <footer className="mt-10 border-t border-[#8C5A2B]/20 py-5 text-center text-xs text-[#6B4E2E] dark:border-[#DEAB65]/20 dark:text-[#A8BDB2]">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          مُرتَّل · الرسم العثماني برواية حفص عن عاصم · التعرف الصوتي والتقييم المعاير عبر TajweedFormer
          SDK 4 من مختبر القرآن (NPL-1.3)
        </div>
      </footer>
    </div>
  );
}
