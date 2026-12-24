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
import {
  FIRST_LOAD_BANNER_DELAY_MS,
  getNextAyahInSurah,
  isActiveModelLoadingStatus,
  shouldShowFirstLoadBanner,
} from '../utils/trackingLifecycle';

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
  totalVersesCount?: number;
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
  totalVersesCount = 0,
  onWordReveal,
  onAyahCompleted,
}: UseQuranTrackingOptions) {
  const engineRef = useRef<QuranTrackingEngine | null>(null);
  const isTogglingRef = useRef<boolean>(false);
  const firstLoadDoneRef = useRef<boolean>(false);
  const audioEnergyRef = useRef<number>(0);
  const currentSurahRef = useRef<number>(currentSurah);
  currentSurahRef.current = currentSurah;
  const currentAyahRef = useRef<number>(currentAyah);
  currentAyahRef.current = currentAyah;
  const totalVersesCountRef = useRef<number>(totalVersesCount);
  totalVersesCountRef.current = totalVersesCount;
  const settledAyahsRef = useRef<Set<string>>(new Set());
  const advancingAyahRef = useRef<string | null>(null);
  const lastLoggedHeardRef = useRef<string>('');
  const loadingDelayTimerRef = useRef<number | null>(null);

  const callbacksRef = useRef({ onWordReveal, onAyahCompleted });
  callbacksRef.current = { onWordReveal, onAyahCompleted };

  const [status, setStatus] = useState<EngineStatus>('idle');
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [isToggling, setIsToggling] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<EngineDownloadProgress | null>(null);
  const [firstLoadDone, setFirstLoadDone] = useState<boolean>(false);
  const [loadingExceededDelay, setLoadingExceededDelay] = useState<boolean>(false);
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

  const logClientDiagnosis = useCallback(async (reason: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    const client = (
      engine.modelManager as unknown as {
        _client?: { diagnose?: () => Promise<unknown> } | null;
      }
    )._client;
    if (!client?.diagnose) return;
    try {
      const diag = await client.diagnose();
      console.info(`[QuranTracking] client.diagnose (${reason}):`, diag);
      setDiagTick((t) => t + 1);
    } catch (diagErr) {
      console.warn(`[QuranTracking] client.diagnose error (${reason}):`, diagErr);
    }
  }, []);

  // Only show the first-load banner when active model loading genuinely exceeds 2 real seconds
  useEffect(() => {
    if (!firstLoadDone && isActiveModelLoadingStatus(status)) {
      if (loadingDelayTimerRef.current === null && !loadingExceededDelay) {
        loadingDelayTimerRef.current = window.setTimeout(() => {
          loadingDelayTimerRef.current = null;
          setLoadingExceededDelay(true);
        }, FIRST_LOAD_BANNER_DELAY_MS);
      }
      return;
    }

    if (loadingDelayTimerRef.current !== null) {
      window.clearTimeout(loadingDelayTimerRef.current);
      loadingDelayTimerRef.current = null;
    }
    if (loadingExceededDelay) {
      setLoadingExceededDelay(false);
    }
  }, [firstLoadDone, loadingExceededDelay, status]);

  // Decay audioEnergyRef gently + stream moment-by-moment heardText to console while recording
  useEffect(() => {
    if (!isRecording) {
      audioEnergyRef.current = 0;
      return;
    }
    const id = window.setInterval(() => {
      audioEnergyRef.current = Math.max(0.18, audioEnergyRef.current * 0.84);
      const engine = engineRef.current;
      if (!engine) return;

      const latestHeard = engine.heardText;
      if (latestHeard && latestHeard !== lastLoggedHeardRef.current) {
        lastLoggedHeardRef.current = latestHeard;
        setHeardText(latestHeard);
        const st = engine.alignment.state;
        console.info('[QuranTracking] engine.heardText:', latestHeard, {
          target: `${st.surah}:${st.ayah}`,
          wordIndex: st.visualWord,
          progress: Number(st.progress.toFixed(2)),
          ayahDone: st.ayahDone,
        });
      }

      // Sync UI if underlying SDK session ended unexpectedly (e.g. tab hidden / mic lost)
      const sessionState = (
        engine.modelManager.activeSession as unknown as { _state?: string } | null
      )?._state;
      if (!engine.isRecording) {
        setIsRecording(false);
      } else if (sessionState && sessionState !== 'open') {
        console.warn('[QuranTracking] SDK session closed unexpectedly:', sessionState);
        void engine.cancelRecitation().catch(() => {});
        setIsRecording(false);
      }
    }, 180);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Instantiate Warm Singleton QuranTrackingEngine ONCE at app mount and call init()
  useEffect(() => {
    const apiKey = (import.meta.env.VITE_QURANLAB_KEY ?? '').trim();

    const syncHeardTextFromEngine = (meta?: Record<string, unknown>) => {
      const latestHeard = engineRef.current?.heardText ?? '';
      if (latestHeard && latestHeard !== lastLoggedHeardRef.current) {
        lastLoggedHeardRef.current = latestHeard;
        setHeardText(latestHeard);
        console.info('[QuranTracking] engine.heardText:', latestHeard, meta ?? {});
      }
    };

    const handleWordChange = (surah: number, ayah: number, wordIndex: number) => {
      setActiveWord({ surah, ayah, wordIndex });
      setLastActivityAtMs(Date.now());
      audioEnergyRef.current = 0.85;
      setVisitedAyahs((prev) => (prev.includes(ayah) ? prev : [...prev, ayah]));
      syncHeardTextFromEngine({ event: 'wordChange', surah, ayah, wordIndex });
      callbacksRef.current.onWordReveal?.(ayah, wordIndex);
    };

    const handleWordProgress = (progress: WordProgress) => {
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
      syncHeardTextFromEngine({
        event: 'wordProgress',
        surah: progress.surah,
        ayah: progress.ayah,
        wordIndex: progress.wordIndex,
        progress: Number(progress.progress.toFixed(2)),
      });
      callbacksRef.current.onWordReveal?.(progress.ayah, progress.wordIndex);
    };

    const engine = new QuranTrackingEngine({
      key: apiKey,
      config: {
        listeningContext: DEFAULT_ENGINE_CONFIG.listeningContext,
        wordLevel: DEFAULT_ENGINE_CONFIG.wordLevel,
        enableAutoReanchor: true,
        enableEarlyMatching: true,
        liveConfidenceFloor: 0.75,
        liveWindowWords: 2,
        // Disable auto-stop on short 1.5s silence so reciter pauses between ayahs or in Hifdh keep mic alive
        endOnSilenceMs: 0,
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
      onStatus: (nextStatus, detail?: string) => {
        setStatus(nextStatus);
        if (nextStatus === 'ready') {
          firstLoadDoneRef.current = true;
          setFirstLoadDone(true);
          setDownloadProgress(null);
          setError(null);
          void logClientDiagnosis('ready');
        }
        if (nextStatus === 'listening') {
          setIsRecording(true);
          setError(null);
        } else {
          setIsRecording(false);
        }
        if (nextStatus === 'error' && detail) {
          console.error('[QuranTracking] engine error status:', detail);
        }
        setDiagTick((t) => t + 1);
      },
      onWordChange: handleWordChange,
      onWordProgress: handleWordProgress,
      onWordEvaluated: (ev) => {
        const wKey = `${ev.ayah}:${ev.wordIndex}`;
        setEvaluationsByKey((prev) => ({
          ...prev,
          [wKey]: ev,
        }));
        callbacksRef.current.onWordReveal?.(ev.ayah, ev.wordIndex);
      },
      onAyahComplete: ({ surah, ayah }) => {
        const settledKey = `${surah}:${ayah}`;
        setCompletedAyahs((prev) => {
          if (prev.has(ayah)) return prev;
          const next = new Set(prev);
          next.add(ayah);
          return next;
        });
        setVisitedAyahs((prev) => (prev.includes(ayah) ? prev : [...prev, ayah]));
        if (!settledAyahsRef.current.has(settledKey)) {
          settledAyahsRef.current.add(settledKey);
          callbacksRef.current.onAyahCompleted?.(surah, ayah);
        }
      },
      onReanchor: (reason, fromWord, toWord) => {
        setReanchorNotice({
          reason,
          fromWord,
          toWord,
          ayah: engineRef.current?.alignment.ayah ?? currentAyahRef.current,
        });
      },
    });

    // Wire AlignmentEngine.onAyahSettled so continuous recitation advances smoothly to the next ayah
    // using engine.setAyah(surah, nextAyah) WITHOUT stopping the microphone (src/engine remains read-only).
    engine.alignment.setHandlers({
      onWordChange: handleWordChange,
      onWordProgress: handleWordProgress,
      onAyahSettled: (settledSurah, settledAyah) => {
        const settledKey = `${settledSurah}:${settledAyah}`;
        if (settledAyahsRef.current.has(settledKey)) return;
        settledAyahsRef.current.add(settledKey);

        setCompletedAyahs((prev) => {
          const next = new Set(prev);
          next.add(settledAyah);
          return next;
        });
        setVisitedAyahs((prev) => (prev.includes(settledAyah) ? prev : [...prev, settledAyah]));
        callbacksRef.current.onAyahCompleted?.(settledSurah, settledAyah);

        if (!engine.isRecording) return;

        const nextAyah = getNextAyahInSurah(settledAyah, totalVersesCountRef.current);
        if (nextAyah === null) return;

        const transitionKey = `${settledSurah}:${nextAyah}`;
        if (advancingAyahRef.current === transitionKey) return;
        advancingAyahRef.current = transitionKey;

        setActiveWord({ surah: settledSurah, ayah: nextAyah, wordIndex: 0 });
        setWordProgress(null);
        setVisitedAyahs((prev) => (prev.includes(nextAyah) ? prev : [...prev, nextAyah]));

        console.info('[QuranTracking] Ayah settled -> advancing without stopping mic:', {
          surah: settledSurah,
          completedAyah: settledAyah,
          nextAyah,
        });

        void engine
          .setAyah(settledSurah, nextAyah)
          .catch((advanceErr) => {
            console.error('[QuranTracking] Failed to advance to next ayah:', advanceErr);
            setError(normalizeEngineError(advanceErr));
          })
          .finally(() => {
            if (advancingAyahRef.current === transitionKey) {
              advancingAyahRef.current = null;
            }
          });
      },
    });

    engineRef.current = engine;
    const teardown = engine.init();

    return () => {
      if (loadingDelayTimerRef.current !== null) {
        window.clearTimeout(loadingDelayTimerRef.current);
        loadingDelayTimerRef.current = null;
      }
      teardown();
      engineRef.current = null;
    };
  }, [logClientDiagnosis]);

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
    for (const key of Array.from(settledAyahsRef.current)) {
      const [sStr, aStr] = key.split(':');
      if (Number(sStr) === surah && Number(aStr) >= fromAyah) {
        settledAyahsRef.current.delete(key);
      }
    }
    advancingAyahRef.current = null;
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
    settledAyahsRef.current.clear();
    advancingAyahRef.current = null;
    lastLoggedHeardRef.current = '';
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

      const targetSurah = surah >= 1 ? surah : currentSurahRef.current;
      const targetAyah = ayah >= 1 ? ayah : currentAyahRef.current;

      isTogglingRef.current = true;
      setIsToggling(true);
      setError(null);

      try {
        if (engine.isRecording) {
          setIsEvaluating(true);
          try {
            const evaluation = await engine.stopRecitation();
            advancingAyahRef.current = null;
            setIsRecording(false);
            setHeardText(engine.heardText);
            console.info('[QuranTracking] engine.heardText (final):', engine.heardText);
            void logClientDiagnosis('stopRecitation');
            if (evaluation && evaluation.heardOnly) {
              syncNeutralFromStore(evaluation.surah, evaluation.ayah, evaluation.words.length);
            }
          } finally {
            setIsEvaluating(false);
            setDiagTick((t) => t + 1);
          }
        } else {
          // Reset settled tracking for current ayah onward synchronously with engine's clearSurahFromAyah
          for (const key of Array.from(settledAyahsRef.current)) {
            const [sStr, aStr] = key.split(':');
            if (Number(sStr) === targetSurah && Number(aStr) >= targetAyah) {
              settledAyahsRef.current.delete(key);
            }
          }
          advancingAyahRef.current = null;
          lastLoggedHeardRef.current = '';

          // Guarantee engine readiness and ayah reference availability BEFORE opening microphone take
          const ready = await engine.modelManager.ensureEngineReady();
          if (!ready || !engine.modelManager.model) {
            throw new Error('needs_connection: model not ready and download was declined or failed.');
          }
          const modelRef = engine.modelManager.model.reference;
          if (modelRef) {
            await modelRef.fetch();
          }

          setEvaluationsByKey((prev) => {
            const next: Record<string, WordEvaluation> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (v.ayah < targetAyah) next[k] = v;
            }
            return next;
          });
          setCompletedAyahs((prev) => {
            const next = new Set<number>();
            for (const a of prev) {
              if (a < targetAyah) next.add(a);
            }
            return next;
          });
          setActiveWord({ surah: targetSurah, ayah: targetAyah, wordIndex: 0 });
          setWordProgress(null);
          setReanchorNotice(null);
          setLastActivityAtMs(Date.now());

          // Opens real device microphone (model.listen() without sampleClips / mock timers)
          await engine.startRecitation(targetSurah, targetAyah);
          setIsRecording(true);
          setVisitedAyahs((prev) => (prev.includes(targetAyah) ? prev : [...prev, targetAyah]));
          void logClientDiagnosis('startRecitation');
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
    [logClientDiagnosis, syncNeutralFromStore],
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
    advancingAyahRef.current = null;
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
      shouldShowFirstLoadBanner({
        firstLoadDone,
        status,
        loadingExceededDelay,
        fraction: downloadProgress?.fraction ?? null,
      }),
    [downloadProgress?.fraction, firstLoadDone, loadingExceededDelay, status],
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
