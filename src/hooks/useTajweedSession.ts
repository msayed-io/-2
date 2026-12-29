import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  QuranTrackingEngine,
  type AyahEvaluationRecord,
  type AyahFeedbackSummary,
  type EngineFormattedError,
  type EngineReadinessPhase,
  type EngineVerseLike,
  type LiveTrackingSnapshot,
  type MasterySummary,
  type ModelRuntimeInfo,
  type OriginCheckResult,
  type SelfCheckReport,
  type SitePreset,
  type StreamingContextMode,
  type TakeEvaluationState,
  type TajweedClip,
  type TajweedDiagnosis,
  type TajweedToken,
  type WordFeedbackItem,
  type WordFeedbackNote,
} from '../engine';

export type {
  AyahEvaluationRecord,
  AyahFeedbackSummary,
  EngineFormattedError,
  EngineReadinessPhase,
  LiveTrackingSnapshot,
  MasterySummary,
  ModelRuntimeInfo,
  OriginCheckResult,
  SelfCheckReport,
  StreamingContextMode,
  TakeEvaluationState,
  WordFeedbackItem,
  WordFeedbackNote,
};

const PRESET_STORAGE_KEY = 'murattal-preset-v1';
const OPT_IN_UNVERIFIED_STORAGE_KEY = 'murattal-optin-unverified-v2';
const OPT_IN_EXP_TAJWEED_STORAGE_KEY = 'murattal-exp-tajweed-v2';
const CONTEXT_MODE_STORAGE_KEY = 'murattal-context-mode-v1';

function readStoredPreset(): SitePreset {
  try {
    const val = localStorage.getItem(PRESET_STORAGE_KEY);
    if (val === 'strict' || val === 'balanced' || val === 'sensitive' || val === 'very_sensitive') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'strict';
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readStoredContextMode(): StreamingContextMode {
  try {
    const val = localStorage.getItem(CONTEXT_MODE_STORAGE_KEY);
    if (val === 'fast' || val === 'accurate') return val;
  } catch {
    // ignore storage errors
  }
  return 'accurate';
}

export function useTajweedSession() {
  const audioEnergyRef = useRef<number>(0);
  const sampleRanRef = useRef<boolean>(false);

  const [sampleAutoResult, setSampleAutoResult] = useState<{
    clipName: string;
    text: string;
    diagnosis: TajweedDiagnosis | null;
    completedAt: string;
  } | null>(null);

  const engineRef = useRef<QuranTrackingEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new QuranTrackingEngine({
      key: import.meta.env.VITE_QURANLAB_KEY,
      appVersion: '1.0.0',
      appBuild: '1',
      preset: readStoredPreset(),
      optInUnverified: readStoredBool(OPT_IN_UNVERIFIED_STORAGE_KEY, true),
      includeExperimentalTajweed: readStoredBool(OPT_IN_EXP_TAJWEED_STORAGE_KEY, true),
      contextMode: readStoredContextMode(),
      onEnergy: (energy) => {
        audioEnergyRef.current = energy;
      },
    });
  }
  const engine = engineRef.current;

  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot);

  useEffect(() => {
    void engine.runOriginCheck();
    void engine.initializeModelOnStartup();

    const onVisibility = () => {
      if (document.hidden && engine.getSnapshot().listening) {
        void engine.stop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      void engine.cancel();
    };
  }, [engine]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (sampleRanRef.current) return;
    if (snap.status !== 'ready') return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('quranlab-sample')) return;
    const clip = snap.sampleClips[0];
    if (!clip) return;

    sampleRanRef.current = true;
    void engine.runTake({ surah: 1, ayah: 1, from: clip }).then((res) => {
      if (res) {
        console.log('[quranlab-sample] text:', res.text);
        console.log('[quranlab-sample] diagnose:', JSON.stringify(res.diagnosis));
        setSampleAutoResult({
          clipName: clip.name,
          text: res.text,
          diagnosis: res.diagnosis,
          completedAt: new Date().toISOString(),
        });
      }
    });
  }, [engine, snap.sampleClips, snap.status]);

  const setPreset = useCallback(
    (next: SitePreset) => {
      engine.setPreset(next);
      try {
        localStorage.setItem(PRESET_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    },
    [engine],
  );

  const setOptInUnverified = useCallback(
    (val: boolean) => {
      engine.setOptInUnverified(val);
      try {
        localStorage.setItem(OPT_IN_UNVERIFIED_STORAGE_KEY, String(val));
      } catch {
        // ignore storage errors
      }
    },
    [engine],
  );

  const setIncludeExperimentalTajweed = useCallback(
    (val: boolean) => {
      engine.setIncludeExperimentalTajweed(val);
      try {
        localStorage.setItem(OPT_IN_EXP_TAJWEED_STORAGE_KEY, String(val));
      } catch {
        // ignore storage errors
      }
    },
    [engine],
  );

  const setContextMode = useCallback(
    (next: StreamingContextMode) => {
      engine.setContextMode(next);
      try {
        localStorage.setItem(CONTEXT_MODE_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    },
    [engine],
  );

  const setManualCursor = useCallback(
    (ayah: number, wordIndex = 0, surah?: number) => {
      engine.setManualCursor(surah ?? engine.getSnapshot().masterySummary.surah, ayah, wordIndex);
    },
    [engine],
  );

  const dismissWordFeedback = useCallback(
    (wordKey: string) => engine.dismissWordFeedback(wordKey),
    [engine],
  );

  const warmAyahReferences = useCallback(
    (surah: number, ayah: number, verses?: EngineVerseLike[]) => {
      engine.warmAyahReferences(surah, ayah, verses);
    },
    [engine],
  );

  const clearFeedback = useCallback(() => engine.clearFeedback(), [engine]);
  const runSelfCheck = useCallback(() => engine.runSelfCheck(), [engine]);
  const stop = useCallback(() => engine.stop(), [engine]);
  const cancel = useCallback(() => engine.cancel(), [engine]);
  const refreshDiagnosis = useCallback(() => engine.refreshDiagnosis(), [engine]);
  const retryInit = useCallback(() => engine.ensureReady(), [engine]);
  const startModelDownload = useCallback(() => engine.startModelDownload(), [engine]);
  const setVerseAudioPlaying = useCallback(
    (playing: boolean) => engine.setVerseAudioPlaying(playing),
    [engine],
  );

  const startMic = useCallback(
    (surah: number, ayah: number, verses?: EngineVerseLike[], startWordIndex?: number) =>
      engine.startMic(surah, ayah, verses, startWordIndex),
    [engine],
  );

  const playSampleClip = useCallback(
    (
      surah: number,
      ayah: number,
      clip?: TajweedClip,
      verses?: EngineVerseLike[],
      startWordIndex?: number,
    ) => engine.playSampleClip(surah, ayah, clip, verses, startWordIndex),
    [engine],
  );

  return {
    status: snap.status,
    readinessPhase: snap.readinessPhase,
    readinessLabelAr: snap.readinessLabelAr,
    loadingLabel: snap.loadingLabel,
    downloadProgress: snap.downloadProgress,
    modelDownload: snap.modelDownload,
    error: snap.error,
    originCheck: snap.originCheck,
    diagnosis: snap.diagnosis,
    sampleClips: snap.sampleClips,
    modelInfo: snap.modelInfo,
    selfCheck: snap.selfCheck,
    listening: snap.listening,
    activeSource: snap.activeSource,
    evaluating: snap.evaluating,
    heardText: snap.heardText,
    settledTokens: snap.settledTokens,
    pendingTokens: snap.pendingTokens,
    isFinal: snap.isFinal,
    tracking: snap.tracking,
    lastTake: snap.lastTake,
    wordFeedbackState: snap.wordFeedbackState,
    masterySummary: snap.masterySummary,
    sampleAutoResult,
    preset: snap.preset,
    setPreset,
    optInUnverified: snap.optInUnverified,
    setOptInUnverified,
    includeExperimentalTajweed: snap.includeExperimentalTajweed,
    setIncludeExperimentalTajweed,
    contextMode: snap.contextMode,
    setContextMode,
    setManualCursor,
    setVerseAudioPlaying,
    dismissWordFeedback,
    warmAyahReferences,
    clearFeedback,
    runSelfCheck,
    startMic,
    playSampleClip,
    stop,
    cancel,
    refreshDiagnosis,
    retryInit,
    startModelDownload,
    audioEnergyRef,
  };
}
