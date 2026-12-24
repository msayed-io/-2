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
      return localStorage.getItem('murattal-theme') === 'dark';
    } catch {
      return false;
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
    setSelectedSurah(id);
    setSelectedAyah(1);
    setActiveTab('recite');
  };

  const handlePrimaryAction = () => {
    if (sdk.listening) {
      void sdk.stop();
    } else {
      setActiveTab('recite');
      void sdk.startMic(selectedSurah, selectedAyah);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F4] text-[#13201C] dark:bg-[#0E1513] dark:text-[#F0EDE5]">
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
            onSelectAyah={setSelectedAyah}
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
            sampleClips={sdk.sampleClips}
            lastTake={sdk.lastTake}
            sampleAutoResult={sdk.sampleAutoResult}
            preset={sdk.preset}
            onChangePreset={sdk.setPreset}
            optInUnverified={sdk.optInUnverified}
            onToggleOptInUnverified={sdk.setOptInUnverified}
            onStartMic={() => void sdk.startMic(selectedSurah, selectedAyah)}
            onPlaySample={(clip) => void sdk.playSampleClip(selectedSurah, selectedAyah, clip)}
            onStop={() => void sdk.stop()}
            onRetryInit={() => void sdk.retryInit()}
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

      <footer className="mt-10 border-t border-[#13201C]/8 py-6 text-center text-xs text-[#66746E] dark:border-white/8 dark:text-[#8CA098]">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          مُرتَّل · الرسم العثماني برواية حفص عن عاصم (خط مجمع الملك فهد لطباعة المصحف الشريف) · التعرف الصوتي عبر TajweedFormer SDK 4 من مختبر القرآن (مجاني وفق ترخيص NPL-1.3)
        </div>
      </footer>
    </div>
  );
}
