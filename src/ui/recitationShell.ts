import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { AyahVerse } from '../data/quranLoader';
import {
  engineRuntimeSupport,
  engineStatus,
  engineWordCount,
  getEngine,
  getEngineWordCounts,
  isEngineBooted,
  prepareSdk,
  QURANLAB_KEY,
  searchByVoice,
  setTargetRange,
  startListening,
  stopListening,
  subscribeEngineMessages,
  updateEngineConfig,
  MissingQuranLabKeyError,
  isQuranTarteelError,
  type EngineMessage,
  type ModelInfo,
  type QuranWordKey,
  type TrackerConfigJson,
  type VoiceSearchResult,
} from '../quran-tarteel/engineService';
import { feedbackItemForVerdict } from '../quran-tarteel/tajweedFeedback';
import { appIndexToEngineWord, appWordCount, engineWordToAppIndex } from '../quran-tarteel/wordIndex';
import type { VoiceSearchRequest } from '../quran-tarteel/voiceSearch';

export type EngineReadinessPhase =
  | 'booting'
  | 'needs_key'
  | 'loading_model'
  | 'ready'
  | 'unsupported'
  | 'error'
  | 'waiting_for_package';
export type SitePreset = 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';
export type StreamingContextMode = 'accurate' | 'fast';
export type LiveWordMatchStatus = 'matched' | 'warning' | 'missed';

export interface LiveTrackingSnapshot {
  activeAyah: number;
  activeWordIndex: number;
  activeWordKey: string;
  committedWords: Record<string, LiveWordMatchStatus>;
  /** Words the engine has placed the reciter on (WordPlacementEvent), keyed like `committedWords`. */
  placedWords: Record<string, true>;
  visitedAyahs: number[];
  estimatedTransitionMs: number;
  lastActivityAtMs?: number;
  subwordProgress?: number;
}

export interface WordFeedbackNote {
  titleAr: string;
  detailAr: string;
  ruleCategory?: string | null;
  unverified?: boolean;
}

export interface AcousticInsight {
  durationMs: number | null;
  totalPhonemes: number;
  alignedPhonemes: number;
  maddTelemetry: Array<{ maddClass: string; measuredCount: number | null; ratioToShortVowel: number | null }>;
}

export interface WordFeedbackItem {
  status: LiveWordMatchStatus;
  notes: WordFeedbackNote[];
  acousticInsight?: AcousticInsight;
}

export interface MasterySummary {
  weakSpots: Array<{ wordKey: string; ayah: number; wordIndex: number; text?: string; reason?: string; detailAr?: string }>;
  accuracyPct: number;
  matchedCount: number;
  missedCount: number;
  hintsCount: number;
  tajweedWarningsCount: number;
  ayahsRecited: number;
  totalEvaluatedWords: number;
  reviewItems: Array<{ wordKey: string; ayah: number; text?: string; reason: string; detailAr?: string }>;
}

export interface HifdhSessionSummary extends MasterySummary {}
export interface ModelDownloadInfo {
  state: 'checking' | 'needs_download' | 'downloading' | 'warming' | 'ready' | 'error';
  percent: number;
  bytesDone: number;
  bytesTotal: number;
  storedBytes: number;
  error?: string | null;
}
export interface OriginCheckResult { ok: boolean; messageAr: string; checkedAt?: string }
export interface SelfCheckReport { ok: boolean; messageAr: string; checks?: Array<{ name: string; ok: boolean; detail?: string }> }
export interface TajweedDiagnosis { status: string; messageAr: string }
export interface ModelRuntimeInfo { status: string; messageAr: string }

export const PRESET_LABELS_AR: Record<SitePreset, { title: string }> = {
  strict: { title: 'صارم' }, balanced: { title: 'متوازن' }, sensitive: { title: 'حساس' }, very_sensitive: { title: 'حساس جداً' },
};
export const PAUSE_PROMPT_MS = 1800;
export const MADD_CLASS_LABELS_AR: Record<string, string> = { natural: 'مد طبيعي', wajib: 'مد واجب', jaiz: 'مد جائز', lazim: 'مد لازم' };

/**
 * Plain Arabic only: the interface never names engines, models or SDKs to the user. These labels
 * appear in the settings status row and as the button's accessible name — never as a visible
 * "preparing" message on the main screen, which warms up silently.
 */
export const READINESS_LABELS_AR: Record<EngineReadinessPhase, string> = {
  booting: 'يبدأ التشغيل…',
  needs_key: 'يلزم مفتاح تشغيل التلاوة (يُضاف من الإعدادات)',
  loading_model: 'تجهيز أولي — يتم مرة واحدة فقط',
  ready: 'جاهز',
  unsupported: 'هذا المتصفح لا يدعم التلاوة الصوتية',
  error: 'تعذّر تشغيل التلاوة',
  waiting_for_package: 'في انتظار مكونات التلاوة',
};

/** The Wasm build uses Flutter's skwasm renderer, which needs a WebGL context. */
export const UNSUPPORTED_WEBGL_LABEL_AR = 'هذا الجهاز أو المتصفح لا يدعم التلاوة الصوتية';

const ENGINE_ERROR_LABELS_AR: Record<string, string> = {
  microphoneDenied: 'تم رفض إذن الميكروفون. اسمح بالوصول للميكروفون في المتصفح ثم أعد المحاولة.',
  microphoneUnavailable: 'تعذر الوصول إلى الميكروفون. تأكد من وجوده وعدم استخدامه من تطبيق آخر.',
  needs_connection: 'تعذّر الاتصال بخدمة التلاوة. تحقق من اتصال الإنترنت ثم أعد المحاولة.',
  invalid_key: 'مفتاح تشغيل التلاوة غير صالح لهذا الموقع.',
  client_exists: 'تعذّر بدء التلاوة؛ أعد تحميل الصفحة إن تكرر الخطأ.',
  session_closed: 'انتهت مقطوعة التلاوة. اضغط «تلاوة» لبدء مقطوعة جديدة.',
  runtime_unsupported: 'هذه البيئة لا تدعم تشغيل التلاوة.',
  alreadyListening: 'هناك مقطوعة مفتوحة بالفعل.',
  modelNotLoaded: 'لم يكتمل تجهيز التلاوة بعد. أعد المحاولة بعد لحظات.',
};

/** Engine errors that only describe a normal end of a take and must not alarm the user. */
const BENIGN_ENGINE_ERROR_CODES = new Set(['cancelled', 'session_closed']);

export function formatAyahCountAr(value: number): string { return `${toArabicIndic(value)} آية`; }

export function toArabicIndic(value: number | string): string {
  return String(value).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] ?? d);
}

export function resolveCapsuleActiveWordKey(params: { tracking: Pick<LiveTrackingSnapshot, 'activeWordKey' | 'activeAyah'> | null; verses: ReadonlyArray<{ ayah: number }>; selectedAyah: number }): string | null {
  const { tracking, verses, selectedAyah } = params;
  if (tracking?.activeWordKey && verses.some((v) => v.ayah === tracking.activeAyah)) return tracking.activeWordKey;
  const ayah = verses.some((v) => v.ayah === selectedAyah) ? selectedAyah : verses[0]?.ayah;
  return ayah === undefined ? null : `${ayah}:0`;
}

export function resolveCapsuleTransitionMs(tracking: Pick<LiveTrackingSnapshot, 'estimatedTransitionMs'> | null): number {
  const ms = tracking?.estimatedTransitionMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.max(60, Math.min(220, Math.round(ms))) : 115;
}

/** Sort key for application word keys (`"ayah:wordIndex"`): ayah first, then word index. */
export function wordKeySortValue(wordKey: string): [number, number] {
  const [ayah, word] = wordKey.split(':').map(Number);
  return [Number.isFinite(ayah) ? ayah : 0, Number.isFinite(word) ? word : 0];
}

/**
 * When the recitation is live and the active ayah is no longer on the open page, returns the
 * page to turn to — only when it can be resolved for certain (a cached layout or the next page
 * of the same surah), otherwise `null` so the Mushaf never jumps to a wrong page.
 */
export function resolveSafeAutoPageTarget(params: {
  listening: boolean;
  activeAyah: number;
  selectedAyah: number;
  currentPage: number;
  surahPages?: [number, number];
  hasAyahOnCurrentPage: boolean;
  cachedTargetPage: number | null;
}): number | null {
  const { listening, activeAyah, selectedAyah, currentPage, surahPages, hasAyahOnCurrentPage, cachedTargetPage } = params;
  if (!listening || activeAyah === selectedAyah || hasAyahOnCurrentPage) return null;
  if (cachedTargetPage !== null) return cachedTargetPage;
  if (activeAyah > selectedAyah && surahPages) {
    const nextPage = currentPage + 1;
    if (nextPage <= surahPages[1]) return nextPage;
  }
  return null;
}

export function shouldShowPausePrompt(params: {
  hifdhMode: boolean;
  listening: boolean;
  lastActivityAtMs: number;
  nowMs: number;
  thresholdMs: number;
}): boolean {
  if (!params.hifdhMode || !params.listening) return false;
  return params.lastActivityAtMs > 0 && params.nowMs - params.lastActivityAtMs >= params.thresholdMs;
}

/**
 * The next word the reciter is expected to read: the first hidden (not revealed, not hinted)
 * word from the live cursor onwards. Word counts per ayah follow the application's Mushaf
 * tokens (the engine's counts minus the merged tokens of the index mapping).
 */
export function findNextHiddenWordKey(params: {
  verses: ReadonlyArray<{ ayah: number }>;
  startAyah: number;
  activeAyah: number;
  activeWordIndex: number;
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  hiddenAnchorAyahs: ReadonlySet<number>;
  wordCountOfAyah?: (ayah: number) => number | null;
}): string | null {
  const { verses, startAyah, activeAyah, activeWordIndex, revealedKeys, hintedKeys, hiddenAnchorAyahs, wordCountOfAyah } = params;
  const order = Array.from(new Set(verses.map((v) => v.ayah))).sort((a, b) => a - b);
  if (order.length === 0) return null;
  // The prompt is the next word the reciter is expected to read: start at the live cursor.
  const cursorAyah = order.includes(activeAyah) ? activeAyah : startAyah;
  const startIndex = Math.max(0, order.indexOf(cursorAyah));
  for (let i = startIndex; i < order.length; i++) {
    const ayah = order[i];
    const count = wordCountOfAyah ? wordCountOfAyah(ayah) : null;
    if (count === null) continue;
    const from = ayah === cursorAyah ? Math.max(0, activeWordIndex) : 0;
    for (let w = from; w < count; w++) {
      const key = `${ayah}:${w}`;
      const hiddenByAnchorRule = w === 0 && !hiddenAnchorAyahs.has(ayah);
      if (hiddenByAnchorRule) continue;
      if (revealedKeys.has(key) || hintedKeys.has(key)) continue;
      return key;
    }
  }
  return null;
}

export function buildHifdhSummary(params: {
  verses: ReadonlyArray<{ ayah: number; words?: string[] }>;
  visitedAyahs: ReadonlyArray<number>;
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  wordFeedbackByKey: Record<string, WordFeedbackItem>;
  wordCountOfAyah?: (ayah: number) => number | null;
}): HifdhSessionSummary {
  const { verses, visitedAyahs, revealedKeys, hintedKeys, wordFeedbackByKey, wordCountOfAyah } = params;
  const empty: HifdhSessionSummary = { weakSpots: [], accuracyPct: 0, matchedCount: 0, missedCount: 0, hintsCount: 0, tajweedWarningsCount: 0, ayahsRecited: 0, totalEvaluatedWords: 0, reviewItems: [] };
  const ayahs = Array.from(new Set(visitedAyahs)).sort((a, b) => a - b);
  if (ayahs.length === 0) return empty;

  const weakSpots: MasterySummary['weakSpots'] = [];
  const reviewItems: MasterySummary['reviewItems'] = [];
  let matched = 0;
  let missed = 0;
  let warnings = 0;
  let hints = 0;
  let total = 0;

  for (const ayah of ayahs) {
    const count = wordCountOfAyah ? wordCountOfAyah(ayah) : null;
    if (count === null) continue;
    const verse = verses.find((v) => v.ayah === ayah);
    for (let w = 0; w < count; w++) {
      const key = `${ayah}:${w}`;
      const fb = wordFeedbackByKey[key];
      const text = verse?.words?.[w];
      if (fb) {
        total += 1;
        if (fb.status === 'matched') {
          matched += 1;
        } else if (fb.status === 'warning') {
          warnings += 1;
          weakSpots.push({ wordKey: key, ayah, wordIndex: w, text, reason: 'tajweed', detailAr: fb.notes[0]?.detailAr });
          reviewItems.push({ wordKey: key, ayah, text, reason: 'tajweed', detailAr: fb.notes[0]?.titleAr ?? 'تنبيه تجويد' });
        } else {
          missed += 1;
          weakSpots.push({ wordKey: key, ayah, wordIndex: w, text, reason: 'missed', detailAr: fb.notes[0]?.detailAr });
          reviewItems.push({ wordKey: key, ayah, text, reason: 'missed', detailAr: fb.notes[0]?.titleAr ?? 'مراجعة' });
        }
      } else if (hintedKeys.has(key) && !revealedKeys.has(key)) {
        hints += 1;
        reviewItems.push({ wordKey: key, ayah, text, reason: 'hint', detailAr: 'تلميح' });
      }
    }
  }

  if (total === 0 && hints === 0) return empty;
  return {
    weakSpots,
    accuracyPct: total > 0 ? Math.round((matched / total) * 100) : 0,
    matchedCount: matched,
    missedCount: missed,
    hintsCount: hints,
    tajweedWarningsCount: warnings,
    ayahsRecited: ayahs.length,
    totalEvaluatedWords: total,
    reviewItems,
  };
}

/** SDK failures that arrive under varying codes but with a recognisable message. */
const ENGINE_ERROR_LABELS_BY_MESSAGE_AR: Array<[RegExp, string]> = [
  [/web key .*is needed|invalid (api )?key|api key/i, ENGINE_ERROR_LABELS_AR.invalid_key],
  [/needs? connection|network|fetch failed|offline|ECONN|timed? ?out/i, ENGINE_ERROR_LABELS_AR.needs_connection],
];

/**
 * Engine error → short Arabic message for the user. The user is never shown the engine's own
 * technical text (English SDK messages, internal codes): unknown failures get the general
 * message; the raw code and message are written to the console by the message handler.
 */
export function describeEngineError(err: unknown): string {
  if (err instanceof MissingQuranLabKeyError) return READINESS_LABELS_AR.needs_key;
  if (isQuranTarteelError(err)) {
    const { code, message } = err.detail;
    const byCode = ENGINE_ERROR_LABELS_AR[code];
    if (byCode) return byCode;
    const text = typeof message === 'string' ? message : '';
    const byMessage = ENGINE_ERROR_LABELS_BY_MESSAGE_AR.find(([pattern]) => pattern.test(text));
    return byMessage ? byMessage[1] : READINESS_LABELS_AR.error;
  }
  if (err instanceof Error && isWasmGcUnsupported(err)) return READINESS_LABELS_AR.unsupported;
  return READINESS_LABELS_AR.error;
}

/** The loader's error when the browser cannot run the WasmGC build. */
export function isWasmGcUnsupported(err: unknown): boolean {
  return err instanceof Error && /WebAssembly GC/i.test(err.message);
}

export interface RecitationShellApi {
  status: EngineReadinessPhase;
  readinessPhase: EngineReadinessPhase;
  readinessLabelAr: string;
  listening: boolean;
  evaluating: boolean;
  audioEnergyRef: MutableRefObject<number>;
  activeSource: 'mic' | 'clip' | null;
  tracking: LiveTrackingSnapshot | null;
  wordFeedbackState: { byWordKey: Record<string, WordFeedbackItem> };
  masterySummary: MasterySummary | null;
  modelDownload: ModelDownloadInfo;
  modelInfo: ModelRuntimeInfo;
  diagnosis: TajweedDiagnosis;
  originCheck: OriginCheckResult | null;
  selfCheck: SelfCheckReport | null;
  sampleClips: string[];
  preset: SitePreset;
  contextMode: StreamingContextMode;
  optInUnverified: boolean;
  includeExperimentalTajweed: boolean;
  heardText: string;
  error: string | null;
  engineVersion: string | null;
  setPreset: (p: SitePreset) => void;
  setContextMode: (m: StreamingContextMode) => void;
  setOptInUnverified: (v: boolean) => void;
  setIncludeExperimentalTajweed: (v: boolean) => void;
  /** Opens a take from the manual cursor (or from where the previous take ended). */
  start: () => Promise<void>;
  /** Closes the failure message shown to the user (the next failure shows it again). */
  dismissError: () => void;
  /** Ends the open take (final flush to the scorer). Never resets the engine's buffer. */
  stop: () => Promise<void>;
  retryInit: () => Promise<void>;
  clearFeedback: () => void;
  dismissWordFeedback: (wordKey: string) => void;
  setManualCursor: (ayah: number, wordIndex: number, surah?: number) => void;
  /** Reciter audio is about to play: end the open take and remember to resume after it stops. */
  pauseForAudio: () => Promise<void>;
  /** Reciter audio stopped: resume the take that was paused for it, if any. */
  resumeAfterAudio: () => Promise<void>;
  setVerseAudioPlaying: (playing: boolean) => void;
  warmAyahReferences: () => void;
  refreshDiagnosis: () => Promise<void>;
  runSelfCheck: () => Promise<void>;
  playSampleClip: (s: number, a: number, c: string, v: AyahVerse[]) => Promise<void>;
  searchByVoice: (request: VoiceSearchRequest, final: boolean) => Promise<VoiceSearchResult | null>;
  /** Words of an ayah as this application's Mushaf prints them (engine count minus merged tokens). */
  appWordCountOfAyah: (surah: number, ayah: number) => number | null;
}

/** Last ayah number of a surah according to the engine's word-count table. */
export function lastAyahOfSurah(surah: number, counts: ReadonlyMap<string, number>): number {
  let last = 1;
  for (const key of counts.keys()) {
    const [s, a] = key.split(':').map(Number);
    if (s === surah && a > last) last = a;
  }
  return last;
}

/**
 * Position (0-based) of a word inside the track opened by `start`, i.e. the number of engine
 * words between the range start and this word. Returns `null` when the word lies before the start.
 */
export function trackIndexOfWord(
  surah: number,
  ayah: number,
  appIndex: number,
  rangeStart: { surah: number; ayah: number; word: number },
  counts: ReadonlyMap<string, number>,
): number | null {
  if (surah !== rangeStart.surah || ayah < rangeStart.ayah) return null;
  const engineWord = appIndexToEngineWord(surah, ayah, appIndex);
  if (ayah === rangeStart.ayah) {
    return engineWord < rangeStart.word ? null : engineWord - rangeStart.word;
  }
  const firstAyahCount = counts.get(`${surah}:${rangeStart.ayah}`) ?? rangeStart.word;
  let index = firstAyahCount - rangeStart.word + 1; // words of the first ayah inside the range
  for (let a = rangeStart.ayah + 1; a < ayah; a++) {
    index += counts.get(`${surah}:${a}`) ?? 0;
  }
  return index + engineWord - 1;
}

export function useRecitationShell(): RecitationShellApi {
  const audioEnergyRef = useRef(0);
  const [preset, setPreset] = useState<SitePreset>('balanced');
  const [contextMode, setContextMode] = useState<StreamingContextMode>('accurate');
  const [optInUnverified, setOptInUnverified] = useState(false);
  const [includeExperimentalTajweed, setIncludeExperimentalTajweed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readinessPhase, setReadinessPhase] = useState<EngineReadinessPhase>('booting');
  const [modelDownload, setModelDownload] = useState<ModelDownloadInfo>({ state: 'checking', percent: 0, bytesDone: 0, bytesTotal: 0, storedBytes: 0 });
  const [modelInfo, setModelInfo] = useState<ModelRuntimeInfo>({ status: 'loading', messageAr: READINESS_LABELS_AR.booting });
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [tracking, setTracking] = useState<LiveTrackingSnapshot | null>(null);
  const [wordFeedbackState, setWordFeedbackState] = useState<{ byWordKey: Record<string, WordFeedbackItem> }>({ byWordKey: {} });

  /** Where the next take starts: the user's manual cursor, moved forward as takes end. */
  const cursorRef = useRef<{ surah: number; ayah: number; wordIndex: number }>({ surah: 1, ayah: 1, wordIndex: 0 });
  /** Range start (engine numbers) of the open track, needed for `jumpToWord` positions. */
  const rangeStartRef = useRef<{ surah: number; ayah: number; word: number } | null>(null);
  const targetSurahRef = useRef<number>(1);
  const listeningRef = useRef(false);
  const takeSeqRef = useRef(0);
  const resumeAfterAudioRef = useRef(false);

  const configForSettings = useCallback((): TrackerConfigJson => ({
    recitationSpeed: contextMode === 'fast' ? 'fast' : 'normal',
    matchingStrictness: preset === 'strict' ? 'strict' : 'general',
    tajweed: {
      checkMadd: includeExperimentalTajweed,
      checkQalqalah: includeExperimentalTajweed,
      checkShaddah: includeExperimentalTajweed,
      checkGhunnah: includeExperimentalTajweed,
      checkLetterSwap: optInUnverified,
      checkTashkeel: optInUnverified,
    },
  }), [contextMode, includeExperimentalTajweed, optInUnverified, preset]);
  const configRef = useRef(configForSettings);
  configRef.current = configForSettings;

  useEffect(() => {
    if (!isEngineBooted()) return;
    updateEngineConfig(configForSettings()).catch((err) => {
      console.warn('[quran_tarteel] updateConfig failed', err);
    });
  }, [configForSettings]);

  /** Ends the open take (final flush to the scorer) and moves the cursor to the last live word. */
  const finalizeTake = useCallback(async () => {
    listeningRef.current = false;
    setEvaluating(true);
    try {
      await stopListening();
    } catch (err) {
      console.warn('[quran_tarteel] stopListen failed', err);
    }
    setListening(false);
    setEvaluating(false);
  }, []);

  useEffect(() => {
    const handleMessage = (m: EngineMessage) => {
      switch (m.type) {
        case 'event': {
          const e = m.event;
          if (e.kind === 'WordPlacementEvent' || e.kind === 'WordVerdictEvent' || e.kind === 'AutoReanchorEvent') {
            // The key is `scorer.keyOf(wordIndex, trackId)` as delivered by the engine; `null` = ignore.
            const key = e.key;
            if (!key || key.surah !== targetSurahRef.current) return;
            const appIndex = engineWordToAppIndex(key.surah, key.ayah, key.word, engineWordCount(key.surah, key.ayah) ?? undefined);
            if (appIndex === null) return;
            const wordKey = `${key.ayah}:${appIndex}`;
            const now = Date.now();
            if (e.kind === 'WordPlacementEvent') {
              cursorRef.current = { surah: key.surah, ayah: key.ayah, wordIndex: appIndex };
              setTracking((prev) => ({
                activeAyah: key.ayah,
                activeWordIndex: appIndex,
                activeWordKey: wordKey,
                committedWords: prev?.committedWords ?? {},
                placedWords: { ...(prev?.placedWords ?? {}), [wordKey]: true },
                visitedAyahs: Array.from(new Set([...(prev?.visitedAyahs ?? []), key.ayah])),
                estimatedTransitionMs: 115,
                lastActivityAtMs: now,
                subwordProgress: 1,
              }));
            } else if (e.kind === 'WordVerdictEvent') {
              const item = feedbackItemForVerdict(e.verdict, e.skipReason, e.tajweedErrors);
              setWordFeedbackState((prev) => ({ byWordKey: { ...prev.byWordKey, [wordKey]: item } }));
              setTracking((prev) =>
                prev
                  ? { ...prev, committedWords: { ...prev.committedWords, [wordKey]: item.status }, lastActivityAtMs: now }
                  : prev,
              );
            } else {
              // AutoReanchorEvent: the engine jumped forward; reset the coloring from the jump point on.
              const [jumpAyah, jumpWord] = [key.ayah, appIndex];
              setWordFeedbackState((prev) => {
                const next: Record<string, WordFeedbackItem> = {};
                for (const [wk, item] of Object.entries(prev.byWordKey)) {
                  const [kAyah, kWord] = wordKeySortValue(wk);
                  if (kAyah > jumpAyah || (kAyah === jumpAyah && kWord >= jumpWord)) continue;
                  next[wk] = item;
                }
                return { byWordKey: next };
              });
              cursorRef.current = { surah: key.surah, ayah: key.ayah, wordIndex: appIndex };
              setTracking((prev) =>
                prev
                  ? {
                      ...prev,
                      activeAyah: key.ayah,
                      activeWordIndex: appIndex,
                      activeWordKey: wordKey,
                      placedWords: { ...(prev.placedWords ?? {}), [wordKey]: true },
                      lastActivityAtMs: now,
                    }
                  : prev,
              );
            }
          } else if (e.kind === 'AyahCompletedEvent') {
            if (e.surah !== targetSurahRef.current) return;
            setTracking((prev) =>
              prev
                ? { ...prev, visitedAyahs: Array.from(new Set([...(prev.visitedAyahs ?? []), e.ayah])) }
                : prev,
            );
          } else if (e.kind === 'TrackCompletedEvent') {
            if (listeningRef.current) void finalizeTake();
          }
          break;
        }
        case 'sessionEvent':
          // `TajweedEnded`: the SDK closed the take (silence, interruption, limit…) — listen for it.
          if (m.event.kind === 'TajweedEnded' && listeningRef.current) void finalizeTake();
          break;
        case 'modelProgress':
          setModelDownload({
            state: 'downloading',
            percent: m.total > 0 ? Math.min(100, Math.round((m.done / m.total) * 100)) : 0,
            bytesDone: m.done,
            bytesTotal: m.total,
            storedBytes: m.done,
          });
          break;
        case 'error':
          console.warn('[quran_tarteel]', m.source, m.error.code, m.error.message);
          // A dead session stream ends the take: never leave the UI "listening" on a closed take.
          if (listeningRef.current && m.source === 'session' && !BENIGN_ENGINE_ERROR_CODES.has(m.error.code)) {
            void finalizeTake();
          }
          if (!BENIGN_ENGINE_ERROR_CODES.has(m.error.code)) setError(describeEngineError(m.error));
          break;
        case 'voiceSearchResult':
          break;
      }
    };
    return subscribeEngineMessages(handleMessage);
  }, [finalizeTake]);

  /** Boots the Wasm engine (warm singleton), then prepares the QuranLab SDK and model. */
  const warmStart = useCallback(async () => {
    setReadinessPhase('booting');
    setError(null);
    setModelInfo({ status: 'loading', messageAr: READINESS_LABELS_AR.booting });
    const support = engineRuntimeSupport();
    if (!support.ok) {
      const message = support.reason === 'webgl' ? UNSUPPORTED_WEBGL_LABEL_AR : READINESS_LABELS_AR.unsupported;
      setReadinessPhase('unsupported');
      setModelInfo({ status: 'error', messageAr: message });
      setError(message);
      return;
    }
    try {
      const engine = await getEngine();
      setEngineVersion(`quran_tarteel ${engine.version}`);
      await updateEngineConfig(configRef.current());
    } catch (err) {
      setReadinessPhase(isWasmGcUnsupported(err) ? 'unsupported' : 'error');
      setModelInfo({ status: 'error', messageAr: describeEngineError(err) });
      setError(describeEngineError(err));
      return;
    }
    if (!QURANLAB_KEY) {
      setReadinessPhase('needs_key');
      setModelInfo({ status: 'waiting', messageAr: READINESS_LABELS_AR.needs_key });
      setModelDownload((prev) => ({ ...prev, state: 'needs_download' }));
      return;
    }
    setReadinessPhase('loading_model');
    setModelInfo({ status: 'loading', messageAr: READINESS_LABELS_AR.loading_model });
    setModelDownload((prev) => ({ ...prev, state: prev.state === 'ready' ? 'ready' : 'needs_download' }));
    try {
      const info: ModelInfo = await prepareSdk();
      setEngineVersion(`quran_tarteel ${info.version} · ${info.build}`);
      setModelDownload({ state: 'ready', percent: 100, bytesDone: info.tokenCount, bytesTotal: info.tokenCount, storedBytes: info.tokenCount });
      setModelInfo({ status: 'ready', messageAr: `النموذج ${info.version} (${info.build}) جاهز` });
      setReadinessPhase('ready');
    } catch (err) {
      setReadinessPhase('error');
      setModelInfo({ status: 'error', messageAr: describeEngineError(err) });
      setError(describeEngineError(err));
      setModelDownload((prev) => ({ ...prev, state: 'error', error: describeEngineError(err) }));
    }
  }, []);

  useEffect(() => {
    void warmStart();
  }, [warmStart]);

  const start = useCallback(async () => {
    const seq = ++takeSeqRef.current;
    setError(null);
    setWordFeedbackState({ byWordKey: {} });
    setTracking(null);
    const cursor = cursorRef.current;
    const surah = cursor.surah;
    targetSurahRef.current = surah;
    const counts = getEngineWordCounts();
    if (!counts) {
      setError(READINESS_LABELS_AR.error);
      return;
    }
    const startKey: QuranWordKey = { surah, ayah: cursor.ayah, word: appIndexToEngineWord(surah, cursor.ayah, cursor.wordIndex) };
    const lastAyah = lastAyahOfSurah(surah, counts);
    const endKey: QuranWordKey = { surah, ayah: lastAyah, word: counts.get(`${surah}:${lastAyah}`) ?? 1 };
    try {
      if ((await engineStatus()).listening) await stopListening();
      await setTargetRange(startKey, endKey);
      rangeStartRef.current = startKey;
      // The target range was just set, so the take opens on its first word (no `from`: it would
      // replace the range by a single-word target). The microphone take is opened first; the
      // interface shows «listening» only once the engine itself reports it (one source of truth).
      const status = await startListening({});
      if (seq !== takeSeqRef.current) {
        await stopListening().catch(() => undefined);
        return;
      }
      listeningRef.current = status.listening;
      setListening(status.listening);
      if (!status.listening) return;
      setTracking({
        activeAyah: cursor.ayah,
        activeWordIndex: cursor.wordIndex,
        activeWordKey: `${cursor.ayah}:${cursor.wordIndex}`,
        committedWords: {},
        placedWords: {},
        visitedAyahs: [cursor.ayah],
        estimatedTransitionMs: 115,
        lastActivityAtMs: Date.now(),
        subwordProgress: 0,
      });
    } catch (err) {
      if (seq === takeSeqRef.current) {
        listeningRef.current = false;
        setListening(false);
        setTracking(null);
        setError(describeEngineError(err));
      }
    }
  }, []);

  const stop = useCallback(async () => {
    takeSeqRef.current += 1; // invalidates any in-flight start
    if (!listeningRef.current) {
      const status = await engineStatus().catch(() => null);
      if (!status?.listening) return;
    }
    await finalizeTake();
  }, [finalizeTake]);

  const clearFeedback = useCallback(() => {
    resumeAfterAudioRef.current = false;
    setWordFeedbackState({ byWordKey: {} });
    setTracking(null);
    setError(null);
  }, []);

  const dismissWordFeedback = useCallback((wordKey: string) => {
    setWordFeedbackState((prev) => {
      if (!(wordKey in prev.byWordKey)) return prev;
      const next = { ...prev.byWordKey };
      delete next[wordKey];
      return { byWordKey: next };
    });
  }, []);

  const jumpToWord = useCallback(async (surah: number, ayah: number, appIndex: number) => {
    const counts = getEngineWordCounts();
    const startKey = rangeStartRef.current;
    if (!counts || !startKey) return;
    const trackIndex = trackIndexOfWord(surah, ayah, appIndex, startKey, counts);
    if (trackIndex === null) return;
    try {
      const engine = await getEngine();
      await engine.jumpToWord(trackIndex);
      cursorRef.current = { surah, ayah, wordIndex: appIndex };
    } catch (err) {
      console.warn('[quran_tarteel] jumpToWord failed', err);
    }
  }, []);

  const setManualCursor = useCallback(
    (ayah: number, wordIndex: number, surah?: number) => {
      const nextSurah = surah ?? cursorRef.current.surah;
      const nextAyah = Math.max(1, Math.trunc(ayah));
      const nextIndex = Math.max(0, Math.trunc(wordIndex));
      cursorRef.current = { surah: nextSurah, ayah: nextAyah, wordIndex: nextIndex };
      if (!listeningRef.current) return;
      if (nextSurah === targetSurahRef.current) {
        void jumpToWord(nextSurah, nextAyah, nextIndex);
      } else {
        // Navigating to another surah ends the open take cleanly (the track belongs to one surah).
        void finalizeTake();
      }
    },
    [finalizeTake, jumpToWord],
  );

  const pauseForAudio = useCallback(async () => {
    if (!listeningRef.current) return;
    resumeAfterAudioRef.current = true;
    await finalizeTake();
  }, [finalizeTake]);

  const resumeAfterAudio = useCallback(async () => {
    if (!resumeAfterAudioRef.current) return;
    resumeAfterAudioRef.current = false;
    await start();
  }, [start]);

  const setVerseAudioPlaying = useCallback(
    (playing: boolean) => {
      void (playing ? pauseForAudio() : resumeAfterAudio());
    },
    [pauseForAudio, resumeAfterAudio],
  );

  const noop = useCallback((..._args: unknown[]) => {}, []);
  const asyncNoop = useCallback(async (..._args: unknown[]) => {}, []);

  const masterySummary = useMemo<MasterySummary | null>(() => {
    const entries = Object.entries(wordFeedbackState.byWordKey).sort(([a], [b]) => {
      const [ayA, wA] = wordKeySortValue(a);
      const [ayB, wB] = wordKeySortValue(b);
      return ayA - ayB || wA - wB;
    });
    if (entries.length === 0) return null;
    let matched = 0;
    let missed = 0;
    let warnings = 0;
    const weakSpots: MasterySummary['weakSpots'] = [];
    for (const [wordKey, item] of entries) {
      const [ayah, wordIndex] = wordKeySortValue(wordKey);
      if (item.status === 'matched') {
        matched += 1;
      } else {
        const reason = item.status === 'warning' ? 'tajweed' : 'missed';
        if (item.status === 'warning') warnings += 1;
        else missed += 1;
        weakSpots.push({ wordKey, ayah, wordIndex, reason, detailAr: item.notes[0]?.detailAr });
      }
    }
    const total = entries.length;
    return {
      weakSpots,
      accuracyPct: Math.round((matched / total) * 100),
      matchedCount: matched,
      missedCount: missed,
      hintsCount: 0,
      tajweedWarningsCount: warnings,
      ayahsRecited: tracking?.visitedAyahs.length ?? new Set(entries.map(([k]) => wordKeySortValue(k)[0])).size,
      totalEvaluatedWords: total,
      reviewItems: weakSpots.map((w) => ({ wordKey: w.wordKey, ayah: w.ayah, reason: w.reason ?? 'review', detailAr: w.detailAr })),
    };
  }, [tracking?.visitedAyahs, wordFeedbackState]);

  return {
    status: readinessPhase,
    readinessPhase,
    readinessLabelAr: READINESS_LABELS_AR[readinessPhase],
    listening,
    evaluating,
    audioEnergyRef,
    activeSource: listening ? 'mic' : null,
    tracking,
    wordFeedbackState,
    masterySummary,
    modelDownload,
    modelInfo,
    diagnosis: { status: readinessPhase, messageAr: modelInfo.messageAr },
    originCheck: null,
    selfCheck: null,
    sampleClips: [],
    preset,
    contextMode,
    optInUnverified,
    includeExperimentalTajweed,
    heardText: '',
    error,
    engineVersion,
    setPreset,
    setContextMode,
    setOptInUnverified,
    setIncludeExperimentalTajweed,
    start,
    stop,
    retryInit: warmStart,
    dismissError: () => setError(null),
    clearFeedback,
    dismissWordFeedback,
    setManualCursor,
    pauseForAudio,
    resumeAfterAudio,
    setVerseAudioPlaying,
    warmAyahReferences: noop,
    refreshDiagnosis: asyncNoop,
    runSelfCheck: asyncNoop,
    playSampleClip: asyncNoop,
    searchByVoice: (request, final) => searchByVoice(request, final),
    appWordCountOfAyah: (surah, ayah) => {
      const engineCount = engineWordCount(surah, ayah);
      return engineCount === null ? null : appWordCount(surah, ayah, engineCount);
    },
  };
}
