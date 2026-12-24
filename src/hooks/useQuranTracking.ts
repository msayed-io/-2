import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  augmentSessionError,
  DEFAULT_ENGINE_CONFIG,
  QuranTrackingEngine,
  TajweedEvaluator,
  WordStatus,
  type EngineStatus,
  type ThresholdSet,
  type WordEvaluation,
  type WordProgress,
} from '../engine';
import {
  formatReadinessLabelAr,
  mapEngineStatusToPhase,
  type EngineReadinessPhase,
} from '../utils/arabicLabels';

export interface ActiveWordCursor {
  surah: number;
  ayah: number;
  wordIndex: number;
}

export interface EngineDownloadProgress {
  fraction: number;
  loadedBytes: number;
  totalBytes: number;
}

export interface EngineErrorDisplay {
  code?: string;
  message: string;
  fix?: string;
  docs?: string;
}

export interface EngineDiagnosticsSnapshot {
  status: EngineStatus;
  modelInitialized: boolean;
  modelVersion: string | null;
  modelBuild: string | null;
  availableContexts: string[];
  selectedStreamingContext: string;
  diagnosedContext: string | null;
  listeningContext: ThresholdSet;
  wordLevel: string;
  calibrationSha256: string | null;
  hasReference: boolean;
  isCoordinateSettled: boolean;
  hasEnvKey: boolean;
  completedAyahCount: number;
  lastReanchor: string | null;
  lastError: string | null;
}

interface UseQuranTrackingOptions {
  currentSurah: number;
  currentAyah: number;
  onWordReveal?: (ayah: number, wordIndex: number) => void;
  onAyahCompleted?: (surah: number, ayah: number) => void;
}

function normalizeEngineError(err: unknown): EngineErrorDisplay {
  const anyErr = err as { code?: string; message?: string; fix?: string; docs?: string } | null;
  const rawMessage = anyErr?.message ? String(anyErr.message) : String(err);
  let code = anyErr?.code;
  if (!code && rawMessage.includes(':')) {
    const candidate = rawMessage.split(':')[0]?.trim();
    if (candidate && /^[a-z0-9_]+$/i.test(candidate)) {
      code = candidate;
    }
  }
  const augmented = augmentSessionError({
    code: code ?? 'engine_failed',
    message: rawMessage,
    fix: anyErr?.fix,
    cause: err,
  });
  return {
    code: augmented.code,
    message: augmented.message,
    fix: augmented.fix,
    docs: augmented.docs,
  };
}

export function useQuranTracking({
  currentSurah,
  currentAyah,
  onWordReveal,
  onAyahCompleted,
}: UseQuranTrackingOptions) {
  const engineRef = useRef<QuranTrackingEngine | null>(null);
  const isTogglingRef = useRef<boolean>(false);
  const firstLoadDoneRef = useRef<boolean>(false);
  const audioEnergyRef = useRef<number>(0);
  const currentSurahRef = useRef<number>(currentSurah);
  currentSurahRef.current = currentSurah;

  const callbacksRef = useRef({ onWordReveal, onAyahCompleted });
  callbacksRef.current = { onWordReveal, onAyahCompleted };

  const [status, setStatus] = useState<EngineStatus>('idle');
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [isToggling, setIsToggling] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<EngineDownloadProgress | null>(null);
  const [firstLoadDone, setFirstLoadDone] = useState<boolean>(false);
  const [activeWord, setActiveWord] = useState<ActiveWordCursor>({
    surah: currentSurah,
    ayah: currentAyah,
    wordIndex: 0,
  });
  const [wordProgress, setWordProgress] = useState<WordProgress | null>(null);
  const [evaluationsByKey, setEvaluationsByKey] = useState<Record<string, WordEvaluation>>({});
  const [completedAyahs, setCompletedAyahs] = useState<Set<number>>(() => new Set());
  const [visitedAyahs, setVisitedAyahs] = useState<number[]>([currentAyah]);
  const [lastActivityAtMs, setLastActivityAtMs] = useState<number>(0);
  const [heardText, setHeardText] = useState<string>('');
  const [error, setError] = useState<EngineErrorDisplay | null>(null);
  const [reanchorNotice, setReanchorNotice] = useState<{
    reason: string;
    fromWord: number;
    toWord: number;
    ayah: number;
  } | null>(null);
  const [preset, setPresetState] = useState<ThresholdSet>(DEFAULT_ENGINE_CONFIG.listeningContext);
  const [optInUnverified, setOptInUnverifiedState] = useState<boolean>(
    DEFAULT_ENGINE_CONFIG.optInUnverified,
  );
  const [diagTick, setDiagTick] = useState<number>(0);

  // Decay audioEnergyRef gently between word progress ticks for smooth VoiceOrb ribbons
  useEffect(() => {
    if (!isRecording) {
      audioEnergyRef.current = 0;
      return;
    }
    const id = window.setInterval(() => {
      audioEnergyRef.current = Math.max(0.18, audioEnergyRef.current * 0.84);
    }, 80);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Instantiate Warm Singleton QuranTrackingEngine ONCE at app mount and call init()
  useEffect(() => {
    const apiKey = (import.meta.env.VITE_QURANLAB_KEY ?? '').trim();

    const engine = new QuranTrackingEngine({
      key: apiKey,
      config: {
        listeningContext: DEFAULT_ENGINE_CONFIG.listeningContext,
        wordLevel: DEFAULT_ENGINE_CONFIG.wordLevel,
        enableAutoReanchor: true,
        enableEarlyMatching: true,
        liveConfidenceFloor: 0.75,
        liveWindowWords: 2,
        endOnSilenceMs: 1500,
      },
      onModelProgress: (fraction, loadedBytes, totalBytes) => {
        if (fraction >= 1) {
          firstLoadDoneRef.current = true;
          setFirstLoadDone(true);
          setDownloadProgress(null);
          return;
        }
        if (!firstLoadDoneRef.current) {
          setDownloadProgress({ fraction, loadedBytes, totalBytes });
        }
      },
      onStatus: (nextStatus) => {
        setStatus(nextStatus);
        if (nextStatus === 'ready') {
          firstLoadDoneRef.current = true;
          setFirstLoadDone(true);
          setDownloadProgress(null);
          setError(null);
        }
        if (nextStatus === 'listening') {
          setIsRecording(true);
          setError(null);
        } else {
          setIsRecording(false);
        }
        setDiagTick((t) => t + 1);
      },
      onWordChange: (surah, ayah, wordIndex) => {
        setActiveWord({ surah, ayah, wordIndex });
        setLastActivityAtMs(Date.now());
        audioEnergyRef.current = 0.85;
        setVisitedAyahs((prev) => (prev.includes(ayah) ? prev : [...prev, ayah]));
        if (engineRef.current?.heardText) {
          setHeardText(engineRef.current.heardText);
        }
        callbacksRef.current.onWordReveal?.(ayah, wordIndex);
      },
      onWordProgress: (progress) => {
        setWordProgress(progress);
        setActiveWord((prev) =>
          prev.surah === progress.surah &&
          prev.ayah === progress.ayah &&
          prev.wordIndex === progress.wordIndex
            ? prev
            : { surah: progress.surah, ayah: progress.ayah, wordIndex: progress.wordIndex },
        );
        setLastActivityAtMs(Date.now());
        audioEnergyRef.current = Math.min(1, 0.45 + progress.progress * 0.55);
        if (engineRef.current?.heardText) {
          setHeardText(engineRef.current.heardText);
        }
        callbacksRef.current.onWordReveal?.(progress.ayah, progress.wordIndex);
      },
      onWordEvaluated: (ev) => {
        const wKey = `${ev.ayah}:${ev.wordIndex}`;
        setEvaluationsByKey((prev) => ({
          ...prev,
          [wKey]: ev,
        }));
        callbacksRef.current.onWordReveal?.(ev.ayah, ev.wordIndex);
      },
      onAyahComplete: ({ surah, ayah }) => {
        setCompletedAyahs((prev) => {
          const next = new Set(prev);
          next.add(ayah);
          return next;
        });
        setVisitedAyahs((prev) => (prev.includes(ayah) ? prev : [...prev, ayah]));
        callbacksRef.current.onAyahCompleted?.(surah, ayah);
      },
      onReanchor: (reason, fromWord, toWord) => {
        setReanchorNotice({
          reason,
          fromWord,
          toWord,
          ayah: engineRef.current?.alignment.ayah ?? currentSurahRef.current,
        });
      },
    });

    engineRef.current = engine;
    const teardown = engine.init();

    return () => {
      teardown();
      engineRef.current = null;
    };
  }, []);

  // Keep UI cursor synchronized when user navigates surah/ayah while idle
  useEffect(() => {
    if (isRecording) return;
    setActiveWord({ surah: currentSurah, ayah: currentAyah, wordIndex: 0 });
    setWordProgress(null);
  }, [currentAyah, currentSurah, isRecording]);

  const clearFeedbackFrom = useCallback((surah: number, fromAyah: number) => {
    const engine = engineRef.current;
    if (engine) {
      engine.clearHighlightsForwardFrom(surah, fromAyah);
    }
    setEvaluationsByKey((prev) => {
      const next: Record<string, WordEvaluation> = {};
      for (const [key, val] of Object.entries(prev)) {
        if (val.ayah < fromAyah) {
          next[key] = val;
        }
      }
      return next;
    });
    setCompletedAyahs((prev) => {
      const next = new Set<number>();
      for (const a of prev) {
        if (a < fromAyah) next.add(a);
      }
      return next;
    });
    setReanchorNotice(null);
    if (fromAyah <= 1) {
      setHeardText('');
      setVisitedAyahs([fromAyah]);
    }
  }, []);

  const clearAllFeedback = useCallback(() => {
    const engine = engineRef.current;
    if (engine) {
      engine.store.clearAll();
    }
    setEvaluationsByKey({});
    setCompletedAyahs(new Set());
    setReanchorNotice(null);
    setHeardText('');
    setVisitedAyahs([1]);
  }, []);

  const selectAyah = useCallback(async (surah: number, ayah: number) => {
    setActiveWord({ surah, ayah, wordIndex: 0 });
    setWordProgress(null);
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.modelManager.isInitialized) {
      try {
        await engine.setAyah(surah, ayah);
      } catch {
        // Ignore transient navigation errors if model is warming
      }
    }
  }, []);

  const setManualWordCursor = useCallback((surah: number, ayah: number, wordIndex: number) => {
    setActiveWord({ surah, ayah, wordIndex });
    setWordProgress(null);
    const engine = engineRef.current;
    if (engine && !engine.isRecording && engine.modelManager.isInitialized) {
      engine.alignment.reanchorTo(wordIndex);
    }
  }, []);

  const setVerseAudioPlaying = useCallback((playing: boolean) => {
    engineRef.current?.setVerseAudioPlaying(playing);
  }, []);

  const syncNeutralFromStore = useCallback((surah: number, ayah: number, wordCount: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    const updates: Record<string, WordEvaluation> = {};
    for (let w = 0; w < wordCount; w++) {
      const st = engine.getWordStatus(surah, ayah, w);
      if (st !== WordStatus.Unread) {
        updates[`${ayah}:${w}`] = {
          surah,
          ayah,
          wordIndex: w,
          status: st,
          errors: engine.getWordErrors(surah, ayah, w) ?? [],
        };
      }
    }
    if (Object.keys(updates).length > 0) {
      setEvaluationsByKey((prev) => ({ ...prev, ...updates }));
    }
  }, []);

  const toggleRecitation = useCallback(
    async (surah: number, ayah: number) => {
      const engine = engineRef.current;
      if (!engine || isTogglingRef.current) return;

      isTogglingRef.current = true;
      setIsToggling(true);
      setError(null);

      try {
        if (engine.isRecording) {
          setIsEvaluating(true);
          try {
            const evaluation = await engine.stopRecitation();
            setIsRecording(false);
            setHeardText(engine.heardText);
            if (evaluation && evaluation.heardOnly) {
              syncNeutralFromStore(evaluation.surah, evaluation.ayah, evaluation.words.length);
            }
          } finally {
            setIsEvaluating(false);
            setDiagTick((t) => t + 1);
          }
        } else {
          // Clear current ayah onward in UI synchronously with engine's clearSurahFromAyah
          setEvaluationsByKey((prev) => {
            const next: Record<string, WordEvaluation> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (v.ayah < ayah) next[k] = v;
            }
            return next;
          });
          setCompletedAyahs((prev) => {
            const next = new Set<number>();
            for (const a of prev) {
              if (a < ayah) next.add(a);
            }
            return next;
          });
          setReanchorNotice(null);
          setLastActivityAtMs(Date.now());
          await engine.startRecitation(surah, ayah);
          setIsRecording(true);
          setVisitedAyahs((prev) => (prev.includes(ayah) ? prev : [...prev, ayah]));
          setDiagTick((t) => t + 1);
        }
      } catch (err) {
        setIsRecording(engine.isRecording);
        setError(normalizeEngineError(err));
        setDiagTick((t) => t + 1);
      } finally {
        isTogglingRef.current = false;
        setIsToggling(false);
      }
    },
    [syncNeutralFromStore],
  );

  const startNewRound = useCallback(
    async (surah: number, ayah: number) => {
      const engine = engineRef.current;
      if (!engine || isTogglingRef.current) return;
      if (engine.isRecording) {
        await engine.cancelRecitation().catch(() => {});
      }
      engine.clearHighlightsForwardFrom(surah, ayah);
      clearFeedbackFrom(surah, ayah);
      await toggleRecitation(surah, ayah);
    },
    [clearFeedbackFrom, toggleRecitation],
  );

  const cancelActiveTake = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.isRecording) {
      await engine.cancelRecitation().catch(() => {});
      setIsRecording(false);
    }
  }, []);

  const retryWarmup = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setError(null);
    try {
      await engine.modelManager.prewarm();
      setDiagTick((t) => t + 1);
    } catch (err) {
      setError(normalizeEngineError(err));
      setDiagTick((t) => t + 1);
    }
  }, []);

  const setPreset = useCallback((nextPreset: ThresholdSet) => {
    setPresetState(nextPreset);
    if (engineRef.current) {
      engineRef.current.config.listeningContext = nextPreset;
      engineRef.current.modelManager.engineConfig.listeningContext = nextPreset;
    }
  }, []);

  const setOptInUnverified = useCallback((enabled: boolean) => {
    setOptInUnverifiedState(enabled);
    if (engineRef.current) {
      engineRef.current.config.optInUnverified = enabled;
      engineRef.current.config.optInExperimental = enabled;
    }
  }, []);

  const readinessPhase: EngineReadinessPhase = useMemo(
    () => mapEngineStatusToPhase(status, isEvaluating),
    [isEvaluating, status],
  );

  const readinessLabelAr = useMemo(
    () => formatReadinessLabelAr(readinessPhase, status),
    [readinessPhase, status],
  );

  const showFirstLoadProgress = useMemo(
    () =>
      !firstLoadDone &&
      (status === 'downloading' ||
        (downloadProgress !== null && downloadProgress.fraction < 1)),
    [downloadProgress, firstLoadDone, status],
  );

  const diagnostics: EngineDiagnosticsSnapshot = useMemo(() => {
    void diagTick;
    const engine = engineRef.current;
    const model = engine?.modelManager.model ?? null;
    return {
      status,
      modelInitialized: Boolean(engine?.modelManager.isInitialized),
      modelVersion: model?.version ?? null,
      modelBuild: model?.build ?? null,
      availableContexts: model?.contexts ?? [],
      selectedStreamingContext: engine?.config.streamingContext ?? DEFAULT_ENGINE_CONFIG.streamingContext,
      diagnosedContext: engine?.modelManager.diagnosedContext ?? null,
      listeningContext: preset,
      wordLevel: engine?.config.wordLevel ?? DEFAULT_ENGINE_CONFIG.wordLevel,
      calibrationSha256: model?.calibration?.sha256 ?? null,
      hasReference: Boolean(model?.reference),
      isCoordinateSettled: engine?.isCoordinateSettled ?? true,
      hasEnvKey: Boolean((import.meta.env.VITE_QURANLAB_KEY ?? '').trim()),
      completedAyahCount: completedAyahs.size,
      lastReanchor: reanchorNotice
        ? `${reanchorNotice.reason} (${reanchorNotice.fromWord} → ${reanchorNotice.toWord})`
        : null,
      lastError: error ? `${error.code ?? 'error'}: ${error.message}` : null,
    };
  }, [completedAyahs.size, diagTick, error, preset, reanchorNotice, status]);

  const hasPostTakeEvaluations = useMemo(
    () => Object.keys(evaluationsByKey).length > 0,
    [evaluationsByKey],
  );

  return {
    status,
    readinessPhase,
    readinessLabelAr,
    isRecording,
    isEvaluating,
    isToggling,
    firstLoadDone,
    showFirstLoadProgress,
    downloadProgress,
    activeWord,
    wordProgress,
    evaluationsByKey,
    hasPostTakeEvaluations,
    completedAyahs,
    visitedAyahs,
    lastActivityAtMs,
    heardText,
    error,
    reanchorNotice,
    preset,
    optInUnverified,
    audioEnergyRef,
    diagnostics,
    disclaimerAr: TajweedEvaluator.DISCLAIMER_AR,
    toggleRecitation,
    startNewRound,
    cancelActiveTake,
    selectAyah,
    setManualWordCursor,
    setVerseAudioPlaying,
    clearFeedbackFrom,
    clearAllFeedback,
    clearError: () => setError(null),
    retryWarmup,
    setPreset,
    setOptInUnverified,
    refreshDiagnostics: () => setDiagTick((t) => t + 1),
  };
}
