/**
 * quran_tarteel bridge for TypeScript (works on Web and Android).
 *
 * Web   : loads the Wasm build through bridge.js (same folder) and talks to it.
 * Android: talks to the Capacitor plugin `QuranTarteel` (QuranTarteelPlugin.kt),
 *          which owns a headless FlutterEngine running the same Dart code.
 *
 * Both transports expose the same JSON protocol, so the application code is the
 * same on both platforms. The engine is quran_tarteel 2.1.0 (commit 7d9e057);
 * nothing of it is reimplemented here — this file only sends commands and
 * receives events.
 *
 * The QuranLab key is passed by the application at run time (for example
 * `import.meta.env.VITE_QURANLAB_KEY` on web, `local.properties` → BuildConfig on
 * Android) and is never written into this file.
 */

export type QuranWordKey = { surah: number; ayah: number; word: number };

export type WordEvaluationVerdict = 'correct' | 'tajweedWarning' | 'skipped';
export type SkipReason = 'skipped' | 'mismatch';
export type RecitationEventKind =
  | 'WordPlacementEvent'
  | 'WordVerdictEvent'
  | 'AutoReanchorEvent'
  | 'AyahCompletedEvent'
  | 'TrackCompletedEvent';

export interface TajweedRuleJson {
  ruleType: string;
  ruleId: number;
  goldenLen: number;
  ghunnaExpected?: number;
  level?: number;
}

export interface ReciterErrorJson {
  errorType: 'tajweed' | 'normal' | 'tashkeel';
  speechErrorType: 'insert' | 'delete' | 'replace';
  durationStatus: 'valid' | 'underheld' | 'overheld' | null;
  expectedPh: string;
  predictedPh: string;
  expectedRule: TajweedRuleJson | Record<string, never> | null;
  expectedDuration: number | null;
  actualDuration: number | null;
  refSpan: { variantIndex: number; start: number; end: number } | null;
}

interface WordEventBase {
  eventSeq: number;
  targetEpoch: number;
  trackId: number;
  wordIndex: number;
  /** `scorer.keyOf(wordIndex, trackId)`: numbers start at 1. `null` = ignore the event. */
  key: QuranWordKey | null;
  variantIndex: number;
  generation: number;
  isStructuralSkip: boolean;
  cleanAsr: string;
  expectedPhonemes: string;
}

export interface WordPlacementEvent extends WordEventBase {
  kind: 'WordPlacementEvent';
  score: number;
  startTimestamp: number;
  endTimestamp: number;
}

export interface WordVerdictEvent extends WordEventBase {
  kind: 'WordVerdictEvent';
  revision: number;
  verdict: WordEvaluationVerdict;
  skipReason: SkipReason | null;
  tajweedErrors: ReciterErrorJson[] | null;
}

export interface AutoReanchorEvent {
  kind: 'AutoReanchorEvent';
  eventSeq: number;
  targetEpoch: number;
  trackId: number;
  previousWordIndex: number;
  newWordIndex: number;
  /** `scorer.keyOf(newWordIndex, trackId)`. */
  key: QuranWordKey | null;
  editDistance: number;
  probeOffset: number;
  newGenerations: Record<string, number>;
}

export interface AyahCompletedEvent {
  kind: 'AyahCompletedEvent';
  eventSeq: number;
  targetEpoch: number;
  surah: number;
  ayah: number;
  reason: 'nextAyahStarted' | 'streamFinal';
  hadSkippedWords: boolean;
}

export interface TrackCompletedEvent {
  kind: 'TrackCompletedEvent';
  eventSeq: number;
  targetEpoch: number;
  trackId: number;
  lastWordIndex: number;
}

export type RecitationEvent =
  | WordPlacementEvent
  | WordVerdictEvent
  | AutoReanchorEvent
  | AyahCompletedEvent
  | TrackCompletedEvent;

export interface EngineError {
  source: 'engine' | 'sdk' | 'bridge' | 'unknown';
  code: string;
  message: string | null;
  fix?: string;
  docs?: string;
}

export interface SessionEvent {
  kind: 'TajweedSpeechStarted' | 'TajweedSpeechEnded' | 'TajweedInterrupted' | 'TajweedResumed' | 'TajweedBackendChanged' | 'TajweedEnded';
  atMs?: number;
  silenceMs?: number;
  cause?: 'interruption' | 'routeChange';
  backend?: { kind: string; name: string; stage: string; reason: string | null };
  fromChunk?: number;
  reason?: 'silence' | 'background' | 'hidden' | 'interrupted' | 'sourceEnd' | 'limit' | 'error';
  error?: EngineError | null;
}

export interface AyahSearchMatch {
  surah: number;
  ayah: number;
  startAyah: number;
  endAyah: number;
  wordIdx: number;
  /** 0-based, exactly as the engine reports. Add 1 for a QuranWordKey. */
  startWordIdx: number;
  endWordIdx: number;
  distance: number;
  score: number;
}

export interface VoiceSearchResult {
  queryText: string;
  isUnique: boolean;
  topMatch: AyahSearchMatch | null;
  candidates: AyahSearchMatch[];
}

/** Everything the engine emits on its single event sink. */
export type EngineMessage =
  | { type: 'event'; event: RecitationEvent }
  | { type: 'error'; source: string; error: EngineError }
  | { type: 'sessionEvent'; event: SessionEvent }
  | { type: 'modelProgress'; done: number; total: number }
  | { type: 'voiceSearchResult'; result: VoiceSearchResult | null };

/** `TrackerConfig` as JSON. Omitted keys keep the engine's own defaults. */
export interface TrackerConfigJson {
  recitationSpeed?: 'fast' | 'normal' | 'slow';
  matchingStrictness?: 'general' | 'strict';
  policy?: {
    maxConsonantEdits?: number;
    maxVowelEdits?: number;
    maxLookaheadWords?: number;
    maxLookbackWords?: number;
    lookbackTargetVerdicts?: WordEvaluationVerdict[];
    vowelEditCost?: number;
    vowelSubCost?: number;
    longToShortCost?: number;
    consonantEditCost?: number;
    maxTotalCost?: number;
  };
  enableAutoReanchor?: boolean;
  reanchorStallThreshold?: number;
  reanchor?: {
    minQueryLen?: number;
    maxMinQueryLen?: number;
    maxDistRatio?: number;
    fullQueryMaxLen?: number;
    frontQueryMaxLen?: number;
    tailQueryMaxLen?: number;
    ambiguityWordGap?: number;
    ambiguityDistGap?: number;
    allowBackward?: boolean;
  };
  tajweed?: {
    checkMadd?: boolean;
    checkTashkeel?: boolean;
    checkGhunnah?: boolean;
    checkShaddah?: boolean;
    checkQalqalah?: boolean;
    checkLetterSwap?: boolean;
    checkPlainLetters?: boolean;
    /** Leave unset: the engine takes it from the model's calibration after loadModel(). */
    qalqalahTau?: number | null;
  };
  enableDebugLogs?: boolean;
}

export interface TranscriptionResultJson {
  tokens: string[];
  timestamps: number[];
  durations?: number[];
  text?: string;
  neuralAcoustics?: Array<{
    qalqalahScore?: number | null;
    isQalqalahComplete?: boolean;
    hasQalqalahGap?: boolean;
    altProbs?: Record<string, number>;
    faintBefore?: Record<string, number>;
    whisperedBefore?: Array<{ token: string; start: number; end: number }>;
    isWhispered?: boolean;
  }>;
  isFinal?: boolean;
  speech?: boolean;
  streamEpoch?: number;
  startTime?: number;
}

export interface EngineStatus {
  initialized: boolean;
  sdkReady: boolean;
  modelLoaded: boolean;
  listening: boolean;
  listeningForSearch: boolean;
  activeTrackId: number | null;
  activeTrackWordCount: number | null;
  isWasm: boolean;
  repositoryLoaded: boolean;
  searchLoaded: boolean;
}

export interface ModelInfo {
  version: string;
  build: string;
  contexts: string[];
  defaultContext: string;
  tokenCount: number;
  hasCalibration: boolean;
  qalqalahTau: number | null;
}

export interface VerseInfo {
  surah: number;
  ayah: number;
  wordCount: number;
  phonemeWords: string[];
}

export interface SearchOptions {
  ignorePrefixes?: string[];
  useAdaptiveErrorRatio?: boolean;
  allowSuffixFallback?: boolean;
}

export interface QuranTarteelEngineTs {
  readonly version: string;
  /** True only when the engine runs as WebAssembly (web). Always false on Android. */
  readonly isWasm: boolean;
  readonly platform: 'web' | 'android';
  /** The single event sink. Call it before `init()`. */
  setEventSink(fn: (message: EngineMessage) => void): void;
  status(): Promise<EngineStatus>;
  /** Loads the Quran sounds and starts the scorer. `search` enables voice search. */
  init(args?: { isTajweed?: boolean; config?: TrackerConfigJson; search?: SearchOptions }): Promise<EngineStatus>;
  /** `TajweedClient.create(key)` — the key comes from the application at run time. */
  sdkInit(args: { key: string; appId?: string; appVersion?: string; accelerator?: boolean }): Promise<EngineStatus>;
  /** Android only: reads the key from manifest meta-data (set from local.properties) and calls sdkInit. */
  sdkInitFromManifest(): Promise<EngineStatus>;
  /** Downloads the model (about 56 MB, once) and opens it. Progress: `modelProgress` events. */
  loadModel(): Promise<ModelInfo>;
  setTargetAyah(surah: number, ayah: number): Promise<{ activeTrackId: number; activeTrackWordCount: number | null }>;
  setTargetWord(key: QuranWordKey): Promise<{ activeTrackId: number; activeTrackWordCount: number | null }>;
  setTargetSurah(surah: number): Promise<{ activeTrackId: number; activeTrackWordCount: number | null }>;
  setTargetRange(start: QuranWordKey, end: QuranWordKey): Promise<{ activeTrackId: number; activeTrackWordCount: number | null }>;
  /** Opens a take (microphone). `from` starts tracking at that word. */
  startListen(args?: { from?: QuranWordKey; voiceSearch?: boolean; endOnSilenceMs?: number }): Promise<EngineStatus>;
  /** Ends the take and feeds its final result to the scorer. */
  stopListen(): Promise<EngineStatus>;
  /** For an own recogniser: one TranscriptionResult (the whole take so far). */
  feedTranscript(result: TranscriptionResultJson): Promise<void>;
  /** `scorer.keyOf(wordIndex, trackId)` → 1-based key, or null to ignore. */
  keyOf(wordIndex: number, trackId?: number): Promise<QuranWordKey | null>;
  updateConfig(config: TrackerConfigJson): Promise<void>;
  setTajweedMode(on: boolean): Promise<void>;
  jumpToWord(wordIndex: number): Promise<void>;
  resetBuffer(): Promise<void>;
  searchStart(): Promise<void>;
  searchProcess(text: string, args?: { errorRatio?: number; minLength?: number; maxCandidates?: number; ayahFilter?: Array<[number, number]> }): Promise<VoiceSearchResult | null>;
  searchStop(text: string, args?: { errorRatio?: number; minLength?: number; maxCandidates?: number; requireUnique?: boolean; ayahFilter?: Array<[number, number]> }): Promise<VoiceSearchResult | null>;
  searchClear(): Promise<void>;
  /** `repository.getVerse(s, a)`: the package's word count and sounds of an ayah. */
  getVerse(surah: number, ayah: number): Promise<VerseInfo>;
  /** Word counts of all 6,236 ayahs in Mushaf order (for WORD_INDEX_VERIFICATION). */
  getWordCounts(): Promise<Array<{ surah: number; ayah: number; wordCount: number }>>;
  /** The package's own words_phonemes.json (to verify its SHA-256 at run time). */
  loadBundledWordsJson(): Promise<string>;
  /** Replays a parity corpus; returns the canonical JSONL (see PARITY_REPORT.md). */
  runParity(corpus: unknown[], wordsJson: string): Promise<string>;
  dispose(): Promise<void>;
}

export class QuranTarteelError extends Error {
  readonly detail: EngineError;
  constructor(detail: EngineError) {
    super(`${detail.code}: ${detail.message ?? ''}${detail.fix ? ' — ' + detail.fix : ''}`);
    this.name = 'QuranTarteelError';
    this.detail = detail;
  }
}

type RawApi = {
  version: string;
  isWasm: boolean;
  setEventSink(fn: (json: string) => void): void;
  command(method: string, argsJson: string): Promise<string>;
  runParity(corpusJson: string, wordsJson: string): Promise<string>;
  loadBundledWordsJson(): Promise<string>;
  sdkInitFromManifest?(): Promise<string>;
};

function unwrap(json: string): unknown {
  const r = JSON.parse(json) as { ok: boolean; result?: unknown; error?: EngineError };
  if (!r.ok) throw new QuranTarteelError(r.error ?? { source: 'unknown', code: 'error', message: null });
  return r.result;
}

/** Builds the typed engine over a raw JSON transport. */
export function wrapQuranTarteelTransport(raw: RawApi, platform: 'web' | 'android'): QuranTarteelEngineTs {
  const command = <T>(method: string, args?: Record<string, unknown>): Promise<T> =>
    raw.command(method, args ? JSON.stringify(args) : '').then((json) => unwrap(json) as T);
  return {
    version: raw.version,
    isWasm: raw.isWasm,
    platform,
    setEventSink(fn) {
      raw.setEventSink((json) => fn(JSON.parse(json) as EngineMessage));
    },
    status: () => command<EngineStatus>('status'),
    init: (args) => command<EngineStatus>('init', args as Record<string, unknown> | undefined),
    sdkInit: (args) => command<EngineStatus>('sdkInit', args as unknown as Record<string, unknown>),
    sdkInitFromManifest: async () => {
      if (!raw.sdkInitFromManifest) throw new QuranTarteelError({ source: 'bridge', code: 'notAvailableOnWeb', message: 'sdkInitFromManifest exists on Android only; use sdkInit({ key })' });
      return unwrap(await raw.sdkInitFromManifest()) as EngineStatus;
    },
    loadModel: () => command<ModelInfo>('loadModel'),
    setTargetAyah: (surah, ayah) => command('setTarget', { type: 'ayah', surah, ayah }),
    setTargetWord: (key) => command('setTarget', { type: 'word', word: key }),
    setTargetSurah: (surah) => command('setTarget', { type: 'surah', surah }),
    setTargetRange: (start, end) => command('setTarget', { type: 'range', start, end }),
    startListen: (args) => command<EngineStatus>('startListen', args as Record<string, unknown> | undefined),
    stopListen: () => command<EngineStatus>('stopListen'),
    feedTranscript: (result) => command<void>('feedTranscript', { result }),
    keyOf: async (wordIndex, trackId) =>
      (await command<{ key: QuranWordKey | null }>('keyOf', { wordIndex, trackId })).key,
    updateConfig: (config) => command<void>('updateConfig', { config }),
    setTajweedMode: (on) => command<void>('setTajweedMode', { on }),
    jumpToWord: (wordIndex) => command<void>('jumpToWord', { wordIndex }),
    resetBuffer: () => command<void>('resetBuffer'),
    searchStart: () => command<void>('searchStart'),
    searchProcess: async (text, args) =>
      (await command<{ result: VoiceSearchResult | null }>('searchProcess', { text, ...args })).result,
    searchStop: async (text, args) =>
      (await command<{ result: VoiceSearchResult | null }>('searchStop', { text, ...args })).result,
    searchClear: () => command<void>('searchClear'),
    getVerse: (surah, ayah) => command<VerseInfo>('getVerse', { surah, ayah }),
    getWordCounts: () => command('getWordCounts'),
    loadBundledWordsJson: async () => unwrap(await raw.loadBundledWordsJson()) as string,
    runParity: async (corpus, wordsJson) => unwrap(await raw.runParity(JSON.stringify(corpus), wordsJson)) as string,
    dispose: () => command<void>('dispose'),
  };
}

declare global {
  interface Window {
    /** Capacitor bridge, present in an Android/iOS build. */
    Capacitor?: { isNativePlatform?: () => boolean; isPluginAvailable?: (name: string) => boolean };
    /** Registered by `registerPlugin` in the application (Android). */
    QuranTarteelPlugin?: {
      command(options: { method: string; argsJson: string }): Promise<{ json: string }>;
      runParity(options: { corpusJson: string; wordsJson: string }): Promise<{ json: string }>;
      loadBundledWordsJson(): Promise<{ json: string }>;
      sdkInitFromManifest(): Promise<{ json: string }>;
      addListener(eventName: 'event', cb: (ev: { json: string }) => void): { remove: () => Promise<void> };
    };
  }
}

/**
 * Opens the engine.
 * - Web: `loadQuranTarteel({ basePath })` from bridge.js (Wasm only; no JS fallback).
 * - Android: the Capacitor plugin `QuranTarteel` registered by the application with
 *   `registerPlugin('QuranTarteel', {...})` (see INTEGRATION_ANDROID.md).
 */
export async function createQuranTarteel(options: { platform?: 'web' | 'android'; basePath?: string; timeoutMs?: number } = {}): Promise<QuranTarteelEngineTs> {
  const native = options.platform === 'android' || (options.platform === undefined && !!window.Capacitor?.isNativePlatform?.());
  if (native) {
    const plugin = window.QuranTarteelPlugin;
    if (!plugin) throw new QuranTarteelError({ source: 'bridge', code: 'pluginMissing', message: "Capacitor plugin 'QuranTarteel' is not registered" });
    const status = JSON.parse((await plugin.command({ method: 'status', argsJson: '' })).json) as { ok: boolean; result: EngineStatus };
    if (!status.ok) throw new QuranTarteelError({ source: 'bridge', code: 'engineNotReady', message: null });
    const raw: RawApi = {
      version: 'quran_tarteel 2.1.0 @7d9e057 (quranlab_tajweedformer 4.2.2)',
      isWasm: false,
      setEventSink(fn) {
        plugin.addListener('event', (ev) => fn(ev.json));
      },
      command: (method, argsJson) => plugin.command({ method, argsJson }).then((r) => r.json),
      runParity: (corpusJson, wordsJson) => plugin.runParity({ corpusJson, wordsJson }).then((r) => r.json),
      loadBundledWordsJson: () => plugin.loadBundledWordsJson().then((r) => r.json),
      sdkInitFromManifest: () => plugin.sdkInitFromManifest().then((r) => r.json),
    };
    return wrapQuranTarteelTransport(raw, 'android');
  }
  // Declared in bridge.d.ts (window.loadQuranTarteel); cast to the transport shape used here.
  const loader = (window as unknown as { loadQuranTarteel?: (options?: { basePath?: string; timeoutMs?: number }) => Promise<RawApi> }).loadQuranTarteel;
  if (!loader) throw new QuranTarteelError({ source: 'bridge', code: 'loaderMissing', message: 'bridge.js was not loaded' });
  const raw = await loader({ basePath: options.basePath, timeoutMs: options.timeoutMs });
  return wrapQuranTarteelTransport(raw, 'web');
}
