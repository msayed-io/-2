/**
 * QuranTrackingEngine.ts — Unified headless brain for live Quran tracking,
 * microphone PCM streaming (with software mute), phonetic alignment & pace estimation,
 * calibrated post-take Tajweed evaluation, HighlightStore, and MasteryTracker.
 *
 * Zero React/framework dependencies: integrates directly with React (via a tiny
 * `useSyncExternalStore` hook), Vanilla TS, Capacitor, or Worker tests.
 */

import { evaluateTake } from './evaluation/feedbackEngine';
import { extractEngineHeadsWindow, summarizeAyahFeedback } from './evaluation/wordFeedback';
import { formatSdkErrorAr, TajweedModelManager, type MicHandle, type ModelManagerOptions } from './core/modelManager';
import {
  buildEngineInputFromReference,
  ReferenceManager,
  type EngineVerseLike,
} from './core/referenceManager';
import {
  collectOptInChecks,
  formatReadinessLabelAr,
  readCalibrationContext,
  summarizeCalibrationStatuses,
} from './core/sessionConfig';
import { MasteryTracker, type WordFeedbackCollection } from './memory/masteryTracker';
import {
  alignStreamingTake,
  buildPhonemeTimeline,
  createInitialAlignState,
  mapRefWordToDisplayWordIndex,
  type LiveAlignState,
  type PhonemeTimeline,
} from './tracking/liveAligner';
import type {
  AyahEvaluationRecord,
  CachedAyahReference,
  CalibrationData,
  EngineFormattedError,
  EngineReadinessPhase,
  EngineStatus,
  LiveTrackingSnapshot,
  LiveWordMatchStatus,
  MasterySummary,
  ModelDownloadInfo,
  ModelRuntimeInfo,
  OriginCheckResult,
  RecitedOutcome,
  SelfCheckReport,
  SitePreset,
  StreamingContextMode,
  TakeEvaluationState,
  TajweedClip,
  TajweedDiagnosis,
  TajweedHeads,
  TajweedModel,
  TajweedToken,
} from './core/types';

export interface TrackingEnginePreferences {
  preset?: SitePreset;
  optInUnverified?: boolean;
  includeExperimentalTajweed?: boolean;
  contextMode?: StreamingContextMode;
}

export interface QuranTrackingEngineOptions extends TrackingEnginePreferences {
  /** Web API key (`qlk_v1_...`). Reads `VITE_QURANLAB_KEY` if omitted. */
  key?: string;
  appVersion?: string;
  appBuild?: string;
  /** Optional dependency injection for headless unit tests. */
  clientFactory?: ModelManagerOptions['clientFactory'];
  micFactory?: () => Promise<MicHandle>;
  onEnergy?: (energy: number) => void;
  /** Automatically prewarm SDK model when constructed. Default: false (caller invokes init()). */
  autoInit?: boolean;
}

export interface TrackingEngineSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error';
  readinessPhase: EngineReadinessPhase;
  readinessLabelAr: string;
  loadingLabel: string;
  downloadProgress: number;
  modelDownload: ModelDownloadInfo;
  error: EngineFormattedError | null;
  originCheck: OriginCheckResult | null;
  diagnosis: TajweedDiagnosis | null;
  sampleClips: readonly TajweedClip[];
  modelInfo: ModelRuntimeInfo | null;
  selfCheck: SelfCheckReport | null;
  listening: boolean;
  activeSource: 'mic' | 'clip' | null;
  evaluating: boolean;
  heardText: string;
  settledTokens: TajweedToken[];
  pendingTokens: TajweedToken[];
  isFinal: boolean;
  tracking: LiveTrackingSnapshot | null;
  lastTake: TakeEvaluationState | null;
  wordFeedbackState: WordFeedbackCollection;
  masterySummary: MasterySummary;
  preset: SitePreset;
  optInUnverified: boolean;
  includeExperimentalTajweed: boolean;
  contextMode: StreamingContextMode;
}

interface RawTakeRecord {
  model: TajweedModel;
  heads: TajweedHeads;
  surah: number;
  startAyah: number;
  startWordIndex: number;
  visitedAyahs: number[];
  ayahSpansMs: Record<number, { startMs: number; endMs: number }>;
  finalAlign: LiveAlignState | null;
  contextNameUsed: string;
  finalText: string;
  clipName: string | null;
  verses?: EngineVerseLike[];
}

export class QuranTrackingEngine {
  readonly modelManager: TajweedModelManager;
  readonly referenceManager: ReferenceManager;
  readonly masteryTracker: MasteryTracker;

  private readonly listeners = new Set<() => void>();
  private readonly onEnergyCallback?: (energy: number) => void;

  private timeline: PhonemeTimeline | null = null;
  private alignState: LiveAlignState | null = null;
  private displayCountByAyah = new Map<number, number>();
  private refCountByAyah = new Map<number, number>();
  private lastActivityAtMs = 0;
  private lastTokenSignature = '';
  private lastTakeRaw: RawTakeRecord | null = null;
  private dismissedKeys = new Set<string>();
  private currentSurah = 1;
  private originCheckedOnce = false;
  private stopRequested = false;
  private startingTake = false;
  private activeDownloadPromise: Promise<void> | null = null;

  private uiStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private loadingLabel = '';
  private downloadProgress = 0;
  private modelDownload: ModelDownloadInfo = {
    state: 'checking',
    bytesDone: 0,
    bytesTotal: 0,
    percent: 0,
    storedBytes: 0,
    modelVersion: null,
    errorMessage: null,
  };
  private error: EngineFormattedError | null = null;
  private originCheck: OriginCheckResult | null = null;
  private diagnosis: TajweedDiagnosis | null = null;
  private sampleClips: readonly TajweedClip[] = [];
  private modelInfo: ModelRuntimeInfo | null = null;
  private selfCheck: SelfCheckReport | null = null;
  private listening = false;
  private activeSource: 'mic' | 'clip' | null = null;
  private evaluating = false;
  private heardText = '';
  private settledTokens: TajweedToken[] = [];
  private pendingTokens: TajweedToken[] = [];
  private isFinal = false;
  private tracking: LiveTrackingSnapshot | null = null;
  private lastTake: TakeEvaluationState | null = null;

  private preset: SitePreset;
  private optInUnverified: boolean;
  private includeExperimentalTajweed: boolean;
  private contextMode: StreamingContextMode;

  private cachedSnapshot: TrackingEngineSnapshot | null = null;

  constructor(opts: QuranTrackingEngineOptions = {}) {
    this.preset = opts.preset ?? 'strict';
    this.optInUnverified = opts.optInUnverified ?? true;
    this.includeExperimentalTajweed = opts.includeExperimentalTajweed ?? true;
    this.contextMode = opts.contextMode ?? 'accurate';
    this.onEnergyCallback = opts.onEnergy;

    this.referenceManager = new ReferenceManager();
    this.masteryTracker = new MasteryTracker();
    this.modelManager = new TajweedModelManager({
      key: opts.key,
      appVersion: opts.appVersion,
      appBuild: opts.appBuild,
      contextMode: this.contextMode,
      clientFactory: opts.clientFactory,
      micFactory: opts.micFactory,
      onStatus: (engineStatus: EngineStatus) => {
        this.syncStatusFromManager(engineStatus);
      },
      onEnergy: (energy: number) => {
        this.onEnergyCallback?.(energy);
      },
    });

    if (opts.autoInit) {
      void this.ensureReady().catch(() => {});
    }
  }

  /* ── Reactive store protocol (`useSyncExternalStore` compatible) ── */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.cachedSnapshot = null;
    for (const listener of this.listeners) {
      listener();
    }
  }

  getAudioEnergy(): number {
    return this.modelManager.audioEnergy;
  }

  getSnapshot = (): TrackingEngineSnapshot => {
    if (this.cachedSnapshot) return this.cachedSnapshot;

    const readinessPhase: EngineReadinessPhase = this.listening
      ? 'listening'
      : this.evaluating
        ? 'processing'
        : this.uiStatus === 'loading' || this.uiStatus === 'idle'
          ? 'loading'
          : this.uiStatus === 'error'
            ? 'error'
            : 'ready';

    const wordFeedbackState = this.masteryTracker.getFeedbackCollection();
    const masterySummary = this.masteryTracker.getMasterySummary(this.currentSurah);

    this.cachedSnapshot = {
      status: this.uiStatus,
      readinessPhase,
      readinessLabelAr: formatReadinessLabelAr(readinessPhase),
      loadingLabel: this.loadingLabel,
      downloadProgress: this.downloadProgress,
      modelDownload: this.modelDownload,
      error: this.error,
      originCheck: this.originCheck,
      diagnosis: this.diagnosis,
      sampleClips: this.sampleClips,
      modelInfo: this.modelInfo,
      selfCheck: this.selfCheck,
      listening: this.listening,
      activeSource: this.activeSource,
      evaluating: this.evaluating,
      heardText: this.heardText,
      settledTokens: this.settledTokens,
      pendingTokens: this.pendingTokens,
      isFinal: this.isFinal,
      tracking: this.tracking,
      lastTake: this.lastTake,
      wordFeedbackState,
      masterySummary,
      preset: this.preset,
      optInUnverified: this.optInUnverified,
      includeExperimentalTajweed: this.includeExperimentalTajweed,
      contextMode: this.contextMode,
    };
    return this.cachedSnapshot;
  };

  private syncStatusFromManager(engineStatus: EngineStatus): void {
    if (engineStatus === 'initializing' || engineStatus === 'warming') {
      if (this.uiStatus !== 'loading') {
        this.uiStatus = 'loading';
        this.loadingLabel = 'جاري تهيئة المحرك الصوتي...';
        this.downloadProgress = Math.max(this.downloadProgress, 20);
        this.emit();
      }
    } else if (engineStatus === 'downloading') {
      this.uiStatus = 'loading';
      this.loadingLabel = 'جارٍ تنزيل النموذج الصوتي...';
      this.emit();
    } else if (engineStatus === 'ready') {
      this.uiStatus = 'ready';
      this.loadingLabel = 'جاهز للتلاوة';
      this.downloadProgress = 100;
      this.modelInfo = this.modelManager.modelInfo;
      this.sampleClips = this.modelManager.sampleClips;
      this.diagnosis = this.modelManager.diagnosis;
      if (this.modelDownload.state !== 'ready') {
        this.modelDownload = {
          ...this.modelDownload,
          state: 'ready',
          percent: 100,
          modelVersion: this.modelInfo?.version ?? this.modelDownload.modelVersion,
          errorMessage: null,
        };
      }
      this.emit();
    } else if (engineStatus === 'error') {
      this.uiStatus = 'error';
      this.emit();
    }
  }

  /* ── Initialization & Diagnostics ── */

  async runOriginCheck(): Promise<OriginCheckResult | null> {
    if (this.originCheckedOnce && this.originCheck) return this.originCheck;
    this.originCheckedOnce = true;
    const { result, error } = await this.modelManager.runOriginCheck();
    if (result) this.originCheck = result;
    if (error) this.error = error;
    this.emit();
    return result;
  }

  async initializeModelOnStartup(): Promise<void> {
    if (this.modelManager.loadedModel) {
      this.modelDownload = {
        ...this.modelDownload,
        state: 'ready',
        percent: 100,
        modelVersion: this.modelManager.loadedModel.version,
        errorMessage: null,
      };
      this.uiStatus = 'ready';
      this.emit();
      return;
    }

    this.modelDownload = {
      ...this.modelDownload,
      state: 'checking',
      errorMessage: null,
    };
    this.uiStatus = 'loading';
    this.error = null;
    this.loadingLabel = 'جارٍ التحقق من وجود النموذج على الجهاز...';
    this.emit();

    try {
      const storage = await this.modelManager.checkModelStorage();
      if (!storage.installed) {
        // Do NOT silently download ~55.5 MB on a brand-new device.
        // Present the explicit Model Download Card when the user taps Mic.
        this.modelDownload = {
          state: 'needs_download',
          bytesDone: 0,
          bytesTotal: 0,
          percent: 0,
          storedBytes: 0,
          modelVersion: null,
          errorMessage: null,
        };
        this.uiStatus = 'idle';
        this.loadingLabel = 'يتطلب تنزيل النموذج الصوتي';
        this.downloadProgress = 0;
        this.emit();
        return;
      }

      // Already stored locally: open & warm immediately for instant mic start.
      this.modelDownload = {
        ...this.modelDownload,
        state: 'warming',
        storedBytes: storage.storedBytes,
        modelVersion: storage.version,
        percent: 100,
        errorMessage: null,
      };
      this.emit();
      await this.ensureReady();
    } catch (err) {
      const formatted = formatSdkErrorAr(err);
      this.error = formatted;
      this.uiStatus = 'error';
      this.modelDownload = {
        ...this.modelDownload,
        state: 'error',
        errorMessage: formatted.message,
      };
      this.loadingLabel = 'تعذر تجهيز النموذج';
      this.emit();
    }
  }

  async startModelDownload(): Promise<boolean> {
    if (this.modelManager.loadedModel) {
      this.modelDownload = {
        ...this.modelDownload,
        state: 'ready',
        percent: 100,
        modelVersion: this.modelManager.loadedModel.version,
        errorMessage: null,
      };
      this.uiStatus = 'ready';
      this.emit();
      return true;
    }

    if (this.activeDownloadPromise) {
      await this.activeDownloadPromise;
      return this.modelDownload.state === 'ready';
    }

    this.error = null;
    this.uiStatus = 'loading';
    this.loadingLabel = 'جارٍ تنزيل النموذج الصوتي...';
    this.downloadProgress = 0;
    this.modelDownload = {
      ...this.modelDownload,
      state: 'downloading',
      bytesDone: 0,
      bytesTotal: 0,
      percent: 0,
      errorMessage: null,
    };
    this.emit();

    const job = (async () => {
      try {
        const res = await this.modelManager.downloadModel((p) => {
          this.downloadProgress = p.percent;
          this.loadingLabel =
            p.stage === 'warming'
              ? 'جارٍ التحقق وتهيئة المحرك الصوتي...'
              : 'جارٍ تنزيل النموذج الصوتي...';
          this.modelDownload = {
            ...this.modelDownload,
            state: p.stage,
            bytesDone: p.bytesDone,
            bytesTotal: p.bytesTotal,
            percent: p.percent,
            errorMessage: null,
          };
          this.emit();
        });

        this.uiStatus = 'ready';
        this.loadingLabel = 'جاهز للتلاوة';
        this.downloadProgress = 100;
        this.modelInfo = this.modelManager.modelInfo;
        this.sampleClips = this.modelManager.sampleClips;
        this.diagnosis = this.modelManager.diagnosis;
        this.modelDownload = {
          state: 'ready',
          bytesDone: res.storedBytes,
          bytesTotal: res.storedBytes,
          percent: 100,
          storedBytes: res.storedBytes,
          modelVersion: res.model.version,
          errorMessage: null,
        };
        this.emit();
      } catch (err) {
        const formatted = formatSdkErrorAr(err);
        this.error = formatted;
        this.uiStatus = 'error';
        this.loadingLabel = 'تعذر تنزيل النموذج';
        this.modelDownload = {
          ...this.modelDownload,
          state: 'error',
          errorMessage: formatted.message,
        };
        this.emit();
      } finally {
        this.activeDownloadPromise = null;
      }
    })();

    this.activeDownloadPromise = job;
    await job;
    return this.modelDownload.state === 'ready';
  }

  async ensureReady() {
    if (this.modelManager.loadedClient && this.modelManager.loadedModel) {
      if (this.uiStatus !== 'ready' || this.modelDownload.state !== 'ready') {
        this.uiStatus = 'ready';
        this.loadingLabel = 'جاهز للتلاوة';
        this.downloadProgress = 100;
        this.modelInfo = this.modelManager.modelInfo;
        this.sampleClips = this.modelManager.sampleClips;
        this.diagnosis = this.modelManager.diagnosis;
        this.modelDownload = {
          ...this.modelDownload,
          state: 'ready',
          percent: 100,
          modelVersion: this.modelManager.loadedModel.version,
          errorMessage: null,
        };
        this.emit();
      }
      return {
        client: this.modelManager.loadedClient,
        model: this.modelManager.loadedModel,
      };
    }

    this.uiStatus = 'loading';
    this.error = null;
    this.loadingLabel = 'جاري تهيئة بيئة المعالجة...';
    this.downloadProgress = Math.max(this.downloadProgress, 15);
    this.modelDownload = {
      ...this.modelDownload,
      state: 'warming',
      errorMessage: null,
    };
    this.emit();

    try {
      const res = await this.modelManager.ensureReady();
      this.uiStatus = 'ready';
      this.loadingLabel = 'جاهز للتلاوة';
      this.downloadProgress = 100;
      this.modelInfo = this.modelManager.modelInfo;
      this.sampleClips = this.modelManager.sampleClips;
      this.diagnosis = this.modelManager.diagnosis;
      this.modelDownload = {
        ...this.modelDownload,
        state: 'ready',
        percent: 100,
        modelVersion: res.model.version,
        errorMessage: null,
      };
      this.emit();
      return res;
    } catch (err) {
      const formatted = formatSdkErrorAr(err);
      this.error = formatted;
      this.uiStatus = 'error';
      this.modelDownload = {
        ...this.modelDownload,
        state: 'error',
        errorMessage: formatted.message,
      };
      this.loadingLabel = 'تعذر تجهيز النموذج';
      this.emit();
      throw err;
    }
  }

  async refreshDiagnosis(): Promise<TajweedDiagnosis | null> {
    const d = await this.modelManager.refreshDiagnosis();
    if (d) {
      this.diagnosis = d;
      this.emit();
    }
    return d;
  }

  async runSelfCheck(): Promise<SelfCheckReport | null> {
    const report = await this.modelManager.runSelfCheck(this.listening);
    if (report) {
      this.diagnosis = this.modelManager.diagnosis;
      this.selfCheck = report;
      this.emit();
    }
    return report;
  }

  /* ── Preferences & Runtime Controls ── */

  setVerseAudioPlaying(playing: boolean): void {
    this.modelManager.setVerseAudioPlaying(playing);
  }

  setPreset(nextPreset: SitePreset): void {
    if (this.preset === nextPreset) return;
    this.preset = nextPreset;
    if (this.lastTake && !this.listening) {
      this.rehydrateTakeFeedbackIntoTracker(this.lastTake, nextPreset);
    }
    this.emit();
  }

  setOptInUnverified(value: boolean): void {
    if (this.optInUnverified === value) return;
    this.optInUnverified = value;
    this.emit();
    if (this.lastTakeRaw && !this.listening) {
      void this.evaluateWholeTake({
        ...this.lastTakeRaw,
        activePreset: this.preset,
        includeUnverified: value,
        includeExpTajweed: this.includeExperimentalTajweed,
      });
    }
  }

  setIncludeExperimentalTajweed(value: boolean): void {
    if (this.includeExperimentalTajweed === value) return;
    this.includeExperimentalTajweed = value;
    this.emit();
    if (this.lastTakeRaw && !this.listening) {
      void this.evaluateWholeTake({
        ...this.lastTakeRaw,
        activePreset: this.preset,
        includeUnverified: this.optInUnverified,
        includeExpTajweed: value,
      });
    }
  }

  setContextMode(mode: StreamingContextMode): void {
    if (this.contextMode === mode) return;
    this.contextMode = mode;
    this.modelManager.setContextMode(mode);
    this.modelInfo = this.modelManager.modelInfo;
    this.emit();
  }

  warmAyahReferences(surah: number, ayah: number, verses?: EngineVerseLike[]): void {
    this.referenceManager.warmAyahReferences(this.modelManager.loadedModel, surah, ayah, verses);
  }

  setManualCursor(surah: number, ayah: number, wordIndex = 0): void {
    this.currentSurah = surah;
    this.tracking = {
      activeAyah: ayah,
      activeWordIndex: wordIndex,
      activeWordKey: `${ayah}:${wordIndex}`,
      subwordProgress: 0.12,
      estimatedTransitionMs: this.tracking?.estimatedTransitionMs ?? 115,
      phonemesPerSec: this.tracking?.phonemesPerSec ?? null,
      skippedWordKeys: [],
      committedWords: {},
      lastActivityAtMs: Date.now(),
      reanchored: false,
      visitedAyahs: [ayah],
    };
    this.emit();
  }

  dismissWordFeedback(wordKey: string): void {
    this.dismissedKeys.add(wordKey);
    this.masteryTracker.dismissWord(this.currentSurah, wordKey);
    if (this.tracking) {
      const nextCommitted = { ...this.tracking.committedWords };
      if (nextCommitted[wordKey] && nextCommitted[wordKey] !== 'matched') {
        delete nextCommitted[wordKey];
      }
      this.tracking = {
        ...this.tracking,
        skippedWordKeys: this.tracking.skippedWordKeys.filter((k) => k !== wordKey),
        committedWords: nextCommitted,
      };
    }
    this.emit();
  }

  clearFeedback(): void {
    this.lastTake = null;
    this.lastTakeRaw = null;
    this.dismissedKeys.clear();
    this.masteryTracker.clearSurah(this.currentSurah);
    this.tracking = null;
    this.emit();
  }

  /* ── Take Lifecycle: Start, Stream, Stop, Cancel, Evaluate ── */

  private toDisplayTrackingSnapshot(state: LiveAlignState): LiveTrackingSnapshot {
    const refCount = this.refCountByAyah.get(state.activeAyah) ?? 1;
    const dispCount = this.displayCountByAyah.get(state.activeAyah) ?? refCount;
    const dispWordIdx = mapRefWordToDisplayWordIndex(state.activeWordIndex, refCount, dispCount);

    const mappedSkipped = state.skippedWordKeys.map((k) => {
      const [aStr, wStr] = k.split(':');
      const aNum = Number(aStr);
      const wNum = Number(wStr);
      const rc = this.refCountByAyah.get(aNum) ?? 1;
      const dc = this.displayCountByAyah.get(aNum) ?? rc;
      return `${aNum}:${mapRefWordToDisplayWordIndex(wNum, rc, dc)}`;
    });

    const mappedCommitted: Record<string, LiveWordMatchStatus> = {};
    for (const entry of Object.values(state.committedWords)) {
      const rc = this.refCountByAyah.get(entry.ayah) ?? 1;
      const dc = this.displayCountByAyah.get(entry.ayah) ?? rc;
      const dIdx = mapRefWordToDisplayWordIndex(entry.wordIndex, rc, dc);
      mappedCommitted[`${entry.ayah}:${dIdx}`] = entry.status;
    }

    return {
      activeAyah: state.activeAyah,
      activeWordIndex: dispWordIdx,
      activeWordKey: `${state.activeAyah}:${dispWordIdx}`,
      subwordProgress: state.subwordProgress,
      estimatedTransitionMs: state.estimatedTransitionMs,
      phonemesPerSec: state.phonemesPerSec,
      skippedWordKeys: mappedSkipped,
      committedWords: mappedCommitted,
      lastActivityAtMs: this.lastActivityAtMs,
      reanchored: state.reanchored,
      visitedAyahs: state.visitedAyahs,
    };
  }

  private rehydrateTakeFeedbackIntoTracker(take: TakeEvaluationState, activePreset: SitePreset): void {
    const resolveTokenName = (id: number) => this.modelManager.loadedModel?.tokens.name(id) ?? null;
    const calData = this.modelManager.loadedModel?.calibration?.json as CalibrationData | undefined;
    const resolvedCal = calData ? readCalibrationContext(calData, take.contextName) : null;

    for (const rec of take.ayahResults) {
      const summary = summarizeAyahFeedback({
        ayah: rec.ayah,
        refWordCount: rec.refWordCount,
        displayWordCount: rec.displayWordCount,
        result: rec.result,
        preset: activePreset,
        calibrationStatus: rec.calibrationStatus,
        calibrationContext: resolvedCal?.context ?? null,
        tokenName: resolveTokenName,
        refWordUnitCounts: rec.refWordUnitCounts,
        isCompleteAyah: rec.isCompleteAyah,
        startWordIndex: rec.startWordIndex,
        skipFinalWordWasl: rec.skipFinalWordWasl,
        consOmissionChecked: rec.consOmissionChecked,
      });
      this.masteryTracker.ingestAyahFeedback(take.surah, summary, this.dismissedKeys);
    }
  }

  private async evaluateWholeTake(params: {
    model: TajweedModel;
    heads: TajweedHeads;
    surah: number;
    startAyah: number;
    startWordIndex?: number;
    visitedAyahs: number[];
    ayahSpansMs: Record<number, { startMs: number; endMs: number }>;
    finalAlign: LiveAlignState | null;
    contextNameUsed: string;
    finalText: string;
    clipName: string | null;
    activePreset: SitePreset;
    includeUnverified: boolean;
    includeExpTajweed: boolean;
    verses?: EngineVerseLike[];
  }): Promise<{
    state: TakeEvaluationState | null;
    fromAyah: number;
    toAyah: number;
    outcome?: RecitedOutcome;
    perAyah?: Record<number, RecitedOutcome>;
  }> {
    const {
      model,
      heads,
      surah,
      startAyah,
      startWordIndex = 0,
      visitedAyahs,
      ayahSpansMs,
      finalAlign,
      contextNameUsed,
      finalText,
      clipName,
      activePreset,
      includeUnverified,
      includeExpTajweed,
      verses,
    } = params;

    if (!model.calibration || !model.reference) {
      return { state: null, fromAyah: startAyah, toAyah: startAyah };
    }

    this.evaluating = true;
    this.emit();

    try {
      const calData = model.calibration.json as unknown as CalibrationData;
      const resolved = readCalibrationContext(calData, contextNameUsed);
      if (!resolved) {
        return { state: null, fromAyah: startAyah, toAyah: startAyah };
      }
      const { contextName, context: ctx } = resolved;

      const optInList = collectOptInChecks(ctx, includeUnverified, {
        includeExperimentalTajweed: includeExpTajweed,
      });
      const calibrationStatus = summarizeCalibrationStatuses(ctx);
      const consOmissionChecked =
        optInList.includes('cons_del') ||
        optInList.includes('cons_sub') ||
        calibrationStatus.sites.cons_del === 'validated' ||
        calibrationStatus.sites.cons_sub === 'validated';

      const committedAyahs = new Set<number>([startAyah]);
      if (finalAlign) {
        for (const commit of Object.values(finalAlign.committedWords)) {
          committedAyahs.add(commit.ayah);
        }
        committedAyahs.add(finalAlign.activeAyah);
      }

      const rawAyahs =
        visitedAyahs.length > 0
          ? Array.from(new Set(visitedAyahs)).filter(
              (a) => a === startAyah || committedAyahs.has(a),
            )
          : [startAyah];
      const targetAyahs = rawAyahs.length > 0 ? rawAyahs.sort((a, b) => a - b) : [startAyah];
      const fromAyah = targetAyahs[0];
      const toAyah = targetAyahs[targetAyahs.length - 1];
      const isSingleAyah = targetAyahs.length === 1;
      const resolveTokenName = (id: number) => model.tokens.name(id) ?? null;

      const ayahResults: AyahEvaluationRecord[] = [];
      const perAyahOutcome: Record<number, RecitedOutcome> = {};
      const allRules = new Set<string>();
      let totalMistakes = 0;

      for (let idx = 0; idx < targetAyahs.length; idx++) {
        const a = targetAyahs[idx];
        const cached = await this.referenceManager.loadSingleAyahReference(model, surah, a, verses);
        if (!cached) continue;

        const spanMs = ayahSpansMs[a];
        const prevSpanMs = idx > 0 ? ayahSpansMs[targetAyahs[idx - 1]] : undefined;
        const nextSpanMs = idx + 1 < targetAyahs.length ? ayahSpansMs[targetAyahs[idx + 1]] : undefined;

        if (!isSingleAyah && a !== startAyah && (!spanMs || spanMs.endMs - spanMs.startMs < 160)) {
          continue;
        }

        let windowMs: { startMs: number; endMs: number; exact?: boolean } | undefined;
        if (!isSingleAyah && spanMs) {
          let winStart = Math.max(0, spanMs.startMs - 140);
          let winEnd = spanMs.endMs + 180;
          if (prevSpanMs && spanMs.startMs >= prevSpanMs.endMs) {
            const mid = Math.floor((prevSpanMs.endMs + spanMs.startMs) / 2);
            winStart = Math.max(winStart, mid);
          }
          if (nextSpanMs && nextSpanMs.startMs >= spanMs.endMs) {
            const mid = Math.ceil((spanMs.endMs + nextSpanMs.startMs) / 2);
            winEnd = Math.min(winEnd, mid);
          }
          windowMs = { startMs: winStart, endMs: Math.max(winStart + 80, winEnd), exact: true };
        }

        const engHeads = extractEngineHeadsWindow(heads, windowMs);
        if (!engHeads || engHeads.log_probs.frames < 1) continue;

        const input = buildEngineInputFromReference(cached.refUnits, cached.refWords);
        const result = evaluateTake(engHeads, calData, contextName, input, {
          optIn: optInList,
          tokenName: (id) => model.tokens.name(id) ?? String(id),
        });

        const lastWordThreshold = Math.max(0, cached.refWords.length - 1);
        const ayahHasCommittedWord = Boolean(
          finalAlign &&
            Object.values(finalAlign.committedWords).some((c) => c.ayah === a),
        );
        const isCompleteAyah =
          clipName !== null ||
          (a < toAyah && ayahHasCommittedWord) ||
          !finalAlign ||
          a !== finalAlign.activeAyah ||
          Boolean(finalAlign.committedWords[`${a}:${lastWordThreshold}`]) ||
          (finalAlign.activeWordIndex >= lastWordThreshold && finalAlign.subwordProgress >= 0.8);

        const ayahStartWordIndex = a === startAyah ? startWordIndex : 0;
        const skipFinalWordWasl = Boolean(
          !isSingleAyah &&
            a < toAyah &&
            spanMs &&
            nextSpanMs &&
            nextSpanMs.startMs - spanMs.endMs < 450,
        );

        const refWordUnitCounts = cached.refWords.map((w) => w.units.length);
        const summary = summarizeAyahFeedback({
          ayah: a,
          refWordCount: cached.refWords.length,
          displayWordCount: cached.displayWordCount,
          result,
          preset: activePreset,
          calibrationStatus,
          calibrationContext: ctx,
          tokenName: resolveTokenName,
          refWordUnitCounts,
          isCompleteAyah,
          startWordIndex: ayahStartWordIndex,
          skipFinalWordWasl,
          consOmissionChecked,
        });

        this.masteryTracker.ingestAyahFeedback(surah, summary, this.dismissedKeys);

        // Reconcile live committed words against calibrated post-take feedback so
        // unrecited / false-live words never stay painted green after take ends.
        if (this.tracking) {
          const nextCommitted = { ...this.tracking.committedWords };
          let mutated = false;
          const ayahPrefix = `${a}:`;
          for (const k of Object.keys(nextCommitted)) {
            if (!k.startsWith(ayahPrefix)) continue;
            const calibratedItem = summary.words[k];
            if (!calibratedItem) {
              delete nextCommitted[k];
              mutated = true;
            } else if (nextCommitted[k] !== calibratedItem.status) {
              nextCommitted[k] = calibratedItem.status;
              mutated = true;
            }
          }
          if (mutated) {
            this.tracking = {
              ...this.tracking,
              committedWords: nextCommitted,
            };
          }
        }

        perAyahOutcome[a] = summary.outcome;
        if (!summary.outcome.correct) {
          totalMistakes += summary.outcome.mistakes ?? 1;
          for (const r of summary.outcome.rules ?? []) allRules.add(r);
        }

        ayahResults.push({
          ayah: a,
          refWordCount: cached.refWords.length,
          displayWordCount: cached.displayWordCount,
          refWordUnitCounts,
          isCompleteAyah,
          startWordIndex: ayahStartWordIndex,
          skipFinalWordWasl,
          consOmissionChecked,
          result,
          calibrationStatus,
        });
      }

      if (ayahResults.length === 0) {
        return { state: null, fromAyah, toAyah };
      }

      const primaryRecord = ayahResults.find((r) => r.ayah === startAyah) ?? ayahResults[0];
      const flaggedWords = new Set<number>();
      for (const s of primaryRecord.result.sites) {
        if (s.flagged[activePreset]?.site_class) {
          flaggedWords.add(s.word);
        }
      }

      const overallOutcome: RecitedOutcome =
        totalMistakes === 0
          ? { correct: true }
          : {
              correct: false,
              mistakes: totalMistakes,
              rules: Array.from(allRules),
            };

      const state: TakeEvaluationState = {
        surah,
        ayah: primaryRecord.ayah,
        fromAyah,
        toAyah,
        heardText: finalText,
        clipName,
        contextName,
        preset: activePreset,
        result: primaryRecord.result,
        ayahResults,
        calibrationStatus,
        flaggedWordCount: flaggedWords.size,
      };
      this.lastTake = state;
      this.emit();

      return {
        state,
        fromAyah,
        toAyah,
        outcome: overallOutcome,
        perAyah: perAyahOutcome,
      };
    } catch {
      return { state: null, fromAyah: startAyah, toAyah: startAyah };
    } finally {
      this.evaluating = false;
      this.emit();
    }
  }

  async runTake(opts: {
    surah: number;
    ayah: number;
    startWordIndex?: number;
    verses?: EngineVerseLike[];
    from?: TajweedClip;
  }): Promise<{ text: string; diagnosis: TajweedDiagnosis | null } | null> {
    if (this.listening || this.evaluating || this.startingTake) return null;

    // Never open the microphone before the local model is installed on the device.
    if (!opts.from && !this.modelManager.loadedModel && this.modelDownload.state === 'needs_download') {
      return null;
    }

    this.startingTake = true;
    await this.modelManager.closeActiveSession();

    const startWord = opts.startWordIndex ?? 0;
    this.stopRequested = false;
    this.currentSurah = opts.surah;
    this.error = null;
    this.heardText = '';
    this.settledTokens = [];
    this.pendingTokens = [];
    this.isFinal = false;
    this.lastTake = null;
    this.lastTakeRaw = null;

    // Preserve earlier ayahs & prefix words when retrying mid-ayah!
    this.masteryTracker.beginTakeAt(opts.surah, opts.ayah, startWord);
    for (const k of [...this.dismissedKeys]) {
      const [aStr, wStr] = k.split(':');
      const aNum = Number(aStr);
      const wNum = Number(wStr);
      if (aNum > opts.ayah || (aNum === opts.ayah && wNum >= startWord)) {
        this.dismissedKeys.delete(k);
      }
    }

    try {
      this.modelManager.prepareTakeFlags();
      if (!opts.from) {
        this.activeSource = 'mic';
      }

      const warmModel = this.modelManager.loadedModel;
      const micPromise = opts.from ? Promise.resolve(null) : this.modelManager.openMicrophone();
      const readyPromise = warmModel
        ? Promise.resolve({ client: this.modelManager.loadedClient!, model: warmModel })
        : this.ensureReady();

      const [mic, { model }] = await Promise.all([micPromise, readyPromise]);
      if (mic) this.modelManager.attachMic(mic);

      if (this.stopRequested || this.modelManager.isCancelledBeforeOpen()) {
        this.modelManager.releaseMic();
        this.listening = false;
        this.evaluating = false;
        this.startingTake = false;
        this.activeSource = null;
        this.emit();
        return null;
      }

      const applyEntriesToTimeline = (entries: CachedAyahReference[]) => {
        for (const e of entries) {
          this.displayCountByAyah.set(e.ayah, e.displayWordCount);
          this.refCountByAyah.set(e.ayah, e.refWords.length);
        }
        return buildPhonemeTimeline(
          entries
            .slice()
            .sort((a, b) => a.ayah - b.ayah)
            .map((e) => ({
              ayah: e.ayah,
              words: e.refWords,
              crossAyah: e.crossAyah,
            })),
        );
      };

      const maxAyah =
        opts.verses && opts.verses.length > 0 ? opts.verses[opts.verses.length - 1].ayah : opts.ayah;

      // Fast path: assemble timeline synchronously from cached references when warm
      // so model.session() opens IMMEDIATELY with zero network wait!
      const cachedInitialEntries: CachedAyahReference[] = [];
      for (let a = opts.ayah; a <= Math.min(maxAyah, opts.ayah + 9); a++) {
        const cached = this.referenceManager.getCached(opts.surah, a);
        if (cached) cachedInitialEntries.push(cached);
      }

      this.displayCountByAyah.clear();
      this.refCountByAyah.clear();
      this.lastActivityAtMs = Date.now();
      this.lastTokenSignature = '';

      if (cachedInitialEntries.some((e) => e.ayah === opts.ayah)) {
        this.timeline = applyEntriesToTimeline(cachedInitialEntries);
        const initAlign = createInitialAlignState(this.timeline, opts.ayah, startWord);
        this.alignState = initAlign;
        this.tracking = this.toDisplayTrackingSnapshot(initAlign);
      } else {
        this.timeline = null;
        this.alignState = null;
        this.tracking = {
          activeAyah: opts.ayah,
          activeWordIndex: startWord,
          activeWordKey: `${opts.ayah}:${startWord}`,
          subwordProgress: 0.12,
          estimatedTransitionMs: 115,
          phonemesPerSec: null,
          skippedWordKeys: [],
          committedWords: {},
          lastActivityAtMs: this.lastActivityAtMs,
          reanchored: false,
          visitedAyahs: [opts.ayah],
        };
      }

      // Start session right away without waiting on reference download/fetch!
      const session = await this.modelManager.startSession({
        model,
        mic,
        from: opts.from,
      });
      this.modelManager.bindActiveSession(session);

      if (this.stopRequested || this.modelManager.isCancelledBeforeOpen()) {
        await this.modelManager.cancelTake();
        this.listening = false;
        this.evaluating = false;
        this.startingTake = false;
        this.activeSource = null;
        this.emit();
        return null;
      }

      const contextNameUsed = this.modelManager.selectedContext ?? model.defaultContext;
      const micPumpPromise = mic
        ? this.modelManager.pumpMicrophone(mic, session)
        : Promise.resolve();

      this.startingTake = false;
      this.evaluating = false;
      this.listening = true;
      this.activeSource = opts.from ? 'clip' : 'mic';
      this.emit();

      // Hydrate or expand phonetic references in parallel while mic is already listening
      if (!this.timeline) {
        void this.referenceManager
          .loadSingleAyahReference(model, opts.surah, opts.ayah, opts.verses)
          .then((primaryRef) => {
            if (!primaryRef || this.stopRequested || !this.listening) return;
            if (!this.timeline) {
              this.timeline = applyEntriesToTimeline([primaryRef]);
              this.alignState = createInitialAlignState(this.timeline, opts.ayah, startWord);
            }
          });
      }
      void this.referenceManager
        .loadAyahReferencesForRange(model, opts.surah, opts.ayah, opts.verses)
        .then((fullEntries) => {
          if (this.stopRequested || this.modelManager.isCancelledBeforeOpen() || fullEntries.length === 0) return;
          const expanded = fullEntries.filter((e) => e.ayah >= opts.ayah);
          if (expanded.length > cachedInitialEntries.length) {
            this.timeline = applyEntriesToTimeline(expanded);
            if (!this.alignState) {
              this.alignState = createInitialAlignState(this.timeline, opts.ayah, startWord);
            }
          }
        });

      let latestText = '';
      for await (const chunk of session.chunks) {
        if (opts.from) {
          this.modelManager.updateSimulatedEnergy(Boolean(chunk.speech));
        }
        if (this.modelManager.isVerseAudioPlaying && !opts.from) {
          // Software mute gate skips emitting transient chunks while ayah playback runs
          continue;
        }
        latestText = chunk.decoded.text;
        const sig = `${chunk.decoded.settled}:${chunk.decoded.tokens.length}:${latestText.length}`;
        if (sig !== this.lastTokenSignature) {
          this.lastTokenSignature = sig;
          this.lastActivityAtMs = Date.now();
        }
        this.heardText = latestText;
        this.settledTokens = chunk.decoded.tokens.slice(0, chunk.decoded.settled);
        this.pendingTokens = chunk.decoded.tokens.slice(chunk.decoded.settled);
        this.isFinal = chunk.decoded.isFinal;

        if (this.timeline && this.alignState && this.timeline.words.length > 0) {
          const nextAlign = alignStreamingTake(
            this.timeline,
            this.alignState,
            chunk.decoded.tokens,
            chunk.decoded.settled,
            { isFinal: chunk.decoded.isFinal },
          );
          this.alignState = nextAlign;
          this.tracking = this.toDisplayTrackingSnapshot(nextAlign);
        }
        this.emit();
      }

      this.modelManager.releaseMic();
      await micPumpPromise;

      const wholeHeads = (await this.modelManager.finishActiveSession()) as TajweedHeads | null;
      this.listening = false;
      this.activeSource = null;
      this.emit();

      if (!wholeHeads) {
        return { text: latestText, diagnosis: this.diagnosis };
      }

      const finalAlign = this.alignState;
      this.lastTakeRaw = {
        model,
        heads: wholeHeads,
        surah: opts.surah,
        startAyah: opts.ayah,
        startWordIndex: startWord,
        visitedAyahs: finalAlign?.visitedAyahs ?? [opts.ayah],
        ayahSpansMs: finalAlign?.ayahSpansMs ?? {},
        finalAlign,
        contextNameUsed,
        finalText: latestText,
        clipName: opts.from ? opts.from.name : null,
        verses: opts.verses,
      };

      const evalResult = await this.evaluateWholeTake({
        ...this.lastTakeRaw,
        activePreset: this.preset,
        includeUnverified: this.optInUnverified,
        includeExpTajweed: this.includeExperimentalTajweed,
      });

      try {
        if (evalResult.outcome) {
          session.reportRecited(opts.surah, evalResult.fromAyah, evalResult.toAyah, {
            outcome: evalResult.outcome,
            perAyah: evalResult.perAyah,
          });
        }
      } catch {
        // non-fatal reporting error
      }

      const diag = await this.refreshDiagnosis();
      return { text: latestText, diagnosis: diag };
    } catch (err) {
      const formatted = formatSdkErrorAr(err);
      this.error = formatted;
      this.listening = false;
      this.evaluating = false;
      this.startingTake = false;
      this.activeSource = null;
      this.modelManager.releaseMic();
      await this.modelManager.cancelTake();
      this.emit();
      return null;
    } finally {
      this.startingTake = false;
    }
  }

  startMic(
    surah: number,
    ayah: number,
    verses?: EngineVerseLike[],
    startWordIndex?: number,
  ) {
    return this.runTake({ surah, ayah, verses, startWordIndex });
  }

  playSampleClip(
    surah: number,
    ayah: number,
    clip?: TajweedClip,
    verses?: EngineVerseLike[],
    startWordIndex?: number,
  ) {
    const target = clip ?? this.sampleClips[0];
    if (!target) return Promise.resolve(null);
    return this.runTake({ surah, ayah, verses, startWordIndex, from: target });
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this.modelManager.markCancelBeforeOpen();
    this.modelManager.releaseMic();

    const activeSess = this.modelManager.getActiveSession();
    if (this.listening || activeSess) {
      this.listening = false;
      this.activeSource = null;
      this.evaluating = Boolean(activeSess);
      this.emit();
    }

    try {
      await this.modelManager.finishActiveSession();
    } catch {
      // finish resolves stream cleanly or already ended
    } finally {
      if (!this.modelManager.getActiveSession() && this.evaluating && !this.lastTakeRaw) {
        this.evaluating = false;
        this.emit();
      }
    }
  }

  async cancel(): Promise<void> {
    this.stopRequested = true;
    this.startingTake = false;
    this.modelManager.markCancelBeforeOpen();
    await this.modelManager.cancelTake();
    this.listening = false;
    this.evaluating = false;
    this.activeSource = null;
    this.emit();
  }
}

export default QuranTrackingEngine;
