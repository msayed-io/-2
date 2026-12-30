import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  engineRuntimeSupport,
  engineStatus,
  engineWordCount,
  getEngine,
  getEngineWordCounts,
  isEngineBooted,
  prepareSdk,
  QURANLAB_KEY,
  resetScorerBuffer,
  searchByVoice,
  setEngineTajweedMode,
  setTargetRange,
  setTargetWord,
  startListening,
  stopListening,
  subscribeEngineMessages,
  updateEngineConfig,
  MissingQuranLabKeyError,
  isQuranTarteelError,
  type EngineMessage,
  type ModelInfo,
  type QuranWordKey,
  type VoiceSearchResult,
} from '../quran-tarteel/engineService';
import { appIndexToEngineWord, appWordCount, engineWordToAppIndex } from '../quran-tarteel/wordIndex';
import type { VoiceSearchRequest } from '../quran-tarteel/voiceSearch';
import { HighlightStore } from '../correction/highlightStore';
import { MistakeLog } from '../correction/mistakeLog';
import { RecitationSettings } from '../correction/recitationSettings';
import { canCheckQalqalah, resolveTajweedConfig } from '../correction/tajweedConfig';
import { Teacher, ECHO_MS, type TeacherHost, type TeacherWord } from '../correction/teacher';
import { WebTeacherVoice, cutWord, ensureAyahAudio } from '../correction/teacherVoice';
import { ensureSurahTiming } from '../correction/wordTiming';
import type { ReciterErrorJson, WordEvaluationVerdict, WordJudged } from '../correction/types';
import type { TrackerConfigJson } from '../quran-tarteel/quranTarteelBridge';

export type EngineReadinessPhase =
  | 'booting'
  | 'needs_key'
  | 'loading_model'
  | 'ready'
  | 'unsupported'
  | 'error'
  | 'waiting_for_package';

export interface LiveTrackingSnapshot {
  activeAyah: number;
  activeWordIndex: number;
  activeWordKey: string;
  /** Engine verdicts of the words judged so far, keyed by application word key. */
  committedWords: Record<string, WordEvaluationVerdict>;
  /** Words the engine has placed the reciter on (WordPlacementEvent), keyed like `committedWords`. */
  placedWords: Record<string, true>;
  visitedAyahs: number[];
  estimatedTransitionMs: number;
  lastActivityAtMs?: number;
  subwordProgress?: number;
}

export interface ModelDownloadInfo {
  state: 'checking' | 'needs_download' | 'downloading' | 'warming' | 'ready' | 'error';
  percent: number;
  bytesDone: number;
  bytesTotal: number;
  storedBytes: number;
  error?: string | null;
}
export interface ModelRuntimeInfo { status: string; messageAr: string }

/** The correction cards that open from the bottom (Natlu: `TajweedRulesDialog`, `MistakeLogSheet`, `ErrorDetailDialog`). */
export type CorrectionSheet = 'none' | 'tajweed' | 'mistakes';

/** What the notes card is about: a word by engine numbers (`wordInAyah` is 0‑based). */
export interface NotesTarget {
  surah: number;
  ayah: number;
  wordInAyah: number;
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
  modelDownload: ModelDownloadInfo;
  modelInfo: ModelRuntimeInfo;
  error: string | null;
  engineVersion: string | null;
  /** Opens a take from the manual cursor (or from where the previous take ended). */
  start: () => Promise<void>;
  /** Closes the failure message shown to the user (the next failure shows it again). */
  dismissError: () => void;
  /** Ends the open take (final flush to the scorer). Never resets the engine's buffer. */
  stop: () => Promise<void>;
  retryInit: () => Promise<void>;
  setManualCursor: (ayah: number, wordIndex: number, surah?: number) => void;
  /** Reciter audio is about to play: end the open take and remember to resume after it stops. */
  pauseForAudio: () => Promise<void>;
  /** Reciter audio stopped: resume the take that was paused for it, if any. */
  resumeAfterAudio: () => Promise<void>;
  searchByVoice: (request: VoiceSearchRequest, final: boolean) => Promise<VoiceSearchResult | null>;
  /** Words of an ayah as this application's Mushaf prints them (engine count minus merged tokens). */
  appWordCountOfAyah: (surah: number, ayah: number) => number | null;
  correction: CorrectionApi;
}

/**
 * The recitation‑correction system, ported from Natlu: word colours (`HighlightStore`), the
 * mistake log, the tajweed settings, the teacher and the notes. Every item updates while the
 * microphone is open; nothing waits for the take to end.
 */
export interface CorrectionApi {
  settings: RecitationSettings;
  log: MistakeLog;
  store: HighlightStore;
  /** Increments whenever a verdict, a note or the mistake log changed, so the page redraws. */
  revision: number;
  /** Verdict of a word by application index, or `null` when it was not judged. */
  verdictOf: (surah: number, ayah: number, appIndex: number) => WordEvaluationVerdict | null;
  /** Tajweed notes of a yellow word by application index; `null` for any other word. */
  errorsOf: (surah: number, ayah: number, appIndex: number) => ReciterErrorJson[] | null;
  sheet: CorrectionSheet;
  notes: NotesTarget | null;
  openTajweed: () => void;
  openMistakes: () => void;
  closeSheet: () => void;
  /** Opens the notes of a word (application index); nothing happens when it has no notes. */
  openNotes: (surah: number, ayah: number, appIndex: number) => void;
  /** `ErrorDetailDialog.show(word: '', errors, surah, ayah, wordIndex)` from a mistakes row: the word by the engine's 0‑based number. */
  showNotes: (surah: number, ayah: number, wordInAyah: number) => void;
  /** The notes of the word the card is about, or `null` when it has none. */
  notesErrors: ReciterErrorJson[] | null;
  closeNotes: () => void;
  /** `TarteelRecitationEngine.canCheckQalqalah` (tarteel_engine.dart:419‑421): the loaded model has a calibration for it. */
  canCheckQalqalah: boolean;
  /** `MistakeLogSheet.onRecite` → `RecitationOrchestrator._reciteAgain`. */
  reciteAgain: (surah: number, ayah: number) => void;
  /** The word whose sound is playing from the notes card, keyed `"surah:ayah:word"`. */
  playingWordKey: string | null;
  playWord: (surah: number, ayah: number, wordInAyah: number) => Promise<void>;
  /** The same by the application's word index (`handleWordTap` → `playWord`, dialog_service.dart:259‑264). */
  playWordAt: (surah: number, ayah: number, appIndex: number) => Promise<void>;
  stopWordAudio: () => void;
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

/** `QuranMetadata.isLastAyahInSurah` with the engine's word table. */
function isLastAyahInSurah(surah: number, ayah: number, counts: ReadonlyMap<string, number> | null): boolean {
  return counts !== null && ayah >= lastAyahOfSurah(surah, counts);
}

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

/** Quiet for this long in Hifdh mode before the reader is offered the next hidden word. */
export const PAUSE_PROMPT_MS = 1800;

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


export function useRecitationShell(): RecitationShellApi {
  const audioEnergyRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [readinessPhase, setReadinessPhase] = useState<EngineReadinessPhase>('booting');
  const [modelDownload, setModelDownload] = useState<ModelDownloadInfo>({ state: 'checking', percent: 0, bytesDone: 0, bytesTotal: 0, storedBytes: 0 });
  const [modelInfo, setModelInfo] = useState<ModelRuntimeInfo>({ status: 'loading', messageAr: READINESS_LABELS_AR.booting });
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [tracking, setTracking] = useState<LiveTrackingSnapshot | null>(null);

  // ── The correction system (Natlu: AppState fields, HighlightStore, MistakeLog, Teacher) ──
  const settingsRef = useRef<RecitationSettings | null>(null);
  if (settingsRef.current === null) settingsRef.current = new RecitationSettings();
  const settings = settingsRef.current;
  const storeRef = useRef<HighlightStore | null>(null);
  if (storeRef.current === null) storeRef.current = new HighlightStore();
  const store = storeRef.current;
  const logRef = useRef<MistakeLog | null>(null);
  if (logRef.current === null) logRef.current = new MistakeLog(() => settings.isTajweedMode);
  const log = logRef.current;
  const [revision, setRevision] = useState(0);
  const bump = useCallback(() => setRevision((r) => r + 1), []);
  const [sheet, setSheetState] = useState<CorrectionSheet>('none');
  const sheetOpenRef = useRef(false);
  const setSheet = useCallback((next: CorrectionSheet) => {
    sheetOpenRef.current = next !== 'none';
    setSheetState(next);
  }, []);
  const [notes, setNotes] = useState<NotesTarget | null>(null);
  /** `_calibratedQalqalahTau` of `TarteelRecitationEngine`: `undefined` until the model is loaded. */
  const calibratedTauRef = useRef<number | null | undefined>(undefined);
  const [canQalqalah, setCanQalqalah] = useState(true);
  /** The user's checks as the engine must receive them (`_resolveTajweedConfig`). */
  const engineConfig = useCallback(
    (of: RecitationSettings): TrackerConfigJson => {
      const base = of.trackerConfig;
      const tajweed = base.tajweed;
      if (tajweed === undefined || calibratedTauRef.current === undefined) return base;
      return { ...base, tajweed: resolveTajweedConfig(tajweed, calibratedTauRef.current) };
    },
    [],
  );
  const [playingWordKey, setPlayingWordKey] = useState<string | null>(null);

  /** Where the next take starts: the user's manual cursor, moved forward as takes end. */
  const cursorRef = useRef<{ surah: number; ayah: number; wordIndex: number }>({ surah: 1, ayah: 1, wordIndex: 0 });
  /** Range start (engine numbers) of the open track, needed for `jumpToWord` positions. */
  const rangeStartRef = useRef<{ surah: number; ayah: number; word: number } | null>(null);
  const targetSurahRef = useRef<number>(1);
  const listeningRef = useRef(false);
  const finishingRef = useRef(false);
  const takeSeqRef = useRef(0);
  const resumeAfterAudioRef = useRef(false);
  /** Reciter audio is playing (`_isVerseAudioBusy`): the teacher does not follow meanwhile. */
  const verseAudioBusyRef = useRef(false);
  /** The word whose sound plays from the notes card (`isAudioActive` for a single word). */
  const wordAudioBusyRef = useRef(false);
  /** `HighlightingController`: the recitation coordinate (target surah, active ayah) and its lead word. */
  const activeRef = useRef<{ surah: number; ayah: number }>({ surah: 1, ayah: 1 });
  const leadRef = useRef<number | null>(0);

  useEffect(() => {
    settings.addListener(bump);
    log.addListener(bump);
    return () => {
      settings.removeListener(bump);
      log.removeListener(bump);
    };
  }, [settings, log, bump]);

  const appIndexOf = useCallback((surah: number, ayah: number, engineWord0: number): number => {
    return engineWordToAppIndex(surah, ayah, engineWord0 + 1, engineWordCount(surah, ayah) ?? undefined) ?? engineWord0;
  }, []);

  const verdictOf = useCallback(
    (surah: number, ayah: number, appIndex: number): WordEvaluationVerdict | null => {
      return store.wordVerdict(surah, ayah, appIndexToEngineWord(surah, ayah, appIndex) - 1);
    },
    [store],
  );

  const errorsOf = useCallback(
    (surah: number, ayah: number, appIndex: number): ReciterErrorJson[] | null => {
      return store.errorsFor(surah, ayah, appIndexToEngineWord(surah, ayah, appIndex) - 1);
    },
    [store],
  );

  // ── Engine events → page (`HighlightingController.applyWordPlacement` / `applyAutoReanchored`) ──

  const applyWordPlacement = useCallback((surah: number, ayah: number, wordInAyah: number) => {
    if (surah <= 0 || ayah <= 0 || wordInAyah < 0) return;
    if (wordAudioBusyRef.current) return;
    const counts = getEngineWordCounts();
    const wordCount = engineWordCount(surah, ayah) ?? 0;
    const ayahDone = wordCount > 0 && wordInAyah >= wordCount - 1;
    const nextAyah = ayahDone && !isLastAyahInSurah(surah, ayah, counts) ? ayah + 1 : null;
    const coordinateAyah = nextAyah ?? ayah;
    const coordinateWord = nextAyah !== null ? 0 : wordInAyah;
    leadRef.current = nextAyah !== null ? 0 : ayahDone ? null : wordInAyah + 1;
    activeRef.current = { surah, ayah: coordinateAyah };
    const appIndex = appIndexOf(surah, coordinateAyah, coordinateWord);
    cursorRef.current = { surah, ayah: coordinateAyah, wordIndex: appIndex };
    const wordKey = `${coordinateAyah}:${appIndex}`;
    setTracking((prev) => ({
      activeAyah: coordinateAyah,
      activeWordIndex: appIndex,
      activeWordKey: wordKey,
      committedWords: prev?.committedWords ?? {},
      placedWords: { ...(prev?.placedWords ?? {}), [wordKey]: true },
      visitedAyahs: Array.from(new Set([...(prev?.visitedAyahs ?? []), ayah])),
      estimatedTransitionMs: 115,
      lastActivityAtMs: Date.now(),
      subwordProgress: 1,
    }));
  }, [appIndexOf]);

  const applyAutoReanchored = useCallback((surah: number, ayah: number, wordInAyah: number) => {
    if (surah <= 0 || ayah <= 0 || wordAudioBusyRef.current) return;
    leadRef.current = wordInAyah >= 0 ? wordInAyah : 0;
    activeRef.current = { surah, ayah };
    const appIndex = appIndexOf(surah, ayah, Math.max(0, wordInAyah));
    cursorRef.current = { surah, ayah, wordIndex: appIndex };
    setTracking((prev) =>
      prev
        ? {
            ...prev,
            activeAyah: ayah,
            activeWordIndex: appIndex,
            activeWordKey: `${ayah}:${appIndex}`,
            placedWords: { ...(prev.placedWords ?? {}), [`${ayah}:${appIndex}`]: true },
            lastActivityAtMs: Date.now(),
          }
        : prev,
    );
  }, [appIndexOf]);

  /** `RecitationOrchestrator._show` (recitation_orchestrator.dart:470‑485) for a recitation alone. */
  const show = useCallback(
    (e: WordJudged) => {
      store.setWordVerdict(e.surah, e.ayah, e.wordInAyah, e.verdict, e.tajweedErrors);
      log.add(e);
      const appIndex = appIndexOf(e.surah, e.ayah, e.wordInAyah);
      setTracking((prev) =>
        prev
          ? { ...prev, committedWords: { ...prev.committedWords, [`${e.ayah}:${appIndex}`]: e.verdict }, lastActivityAtMs: Date.now() }
          : prev,
      );
      bump();
    },
    [store, log, appIndexOf, bump],
  );

  // ── The teacher (`TeacherLink`, teacher_link.dart) ──

  const teacherVoiceRef = useRef<WebTeacherVoice | null>(null);
  if (teacherVoiceRef.current === null) teacherVoiceRef.current = new WebTeacherVoice();
  const teacherRef = useRef<Teacher | null>(null);
  const savedFromRef = useRef<string | null>(null);

  /** `TeacherLink._isFollowing` (recitation_orchestrator.dart:681‑684). */
  const isFollowing = useCallback(
    () => listeningRef.current && !verseAudioBusyRef.current && !wordAudioBusyRef.current && !sheetOpenRef.current,
    [],
  );

  /** `TeacherLink._saveAhead` (teacher_link.dart:91‑100): ayahs saved ahead of the reciter. */
  const saveAhead = useCallback((surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    if (savedFromRef.current === key) return;
    savedFromRef.current = key;
    void ensureSurahTiming(surah);
    const counts = getEngineWordCounts();
    const last = counts ? lastAyahOfSurah(surah, counts) : ayah;
    for (let a = ayah; a <= ayah + 2 && a <= last; a++) void ensureAyahAudio(surah, a);
  }, []);

  /** `_listenFrom` (recitation_orchestrator.dart:579‑586): follows the reciter from this word on, in the running take. */
  const listenFrom = useCallback((surah: number, ayah: number, wordInAyah: number) => {
    leadRef.current = wordInAyah;
    activeRef.current = { surah, ayah };
    const appIndex = appIndexOf(surah, ayah, wordInAyah);
    cursorRef.current = { surah, ayah, wordIndex: appIndex };
    setTracking((prev) =>
      prev ? { ...prev, activeAyah: ayah, activeWordIndex: appIndex, activeWordKey: `${ayah}:${appIndex}` } : prev,
    );
    void (async () => {
      try {
        // `TarteelRecitationEngine.setTarget` (tarteel_engine.dart:510‑526): the word, clamped to the ayah.
        const lastWord = engineWordCount(surah, ayah) ?? 1;
        await setTargetWord({ surah, ayah, word: Math.min(Math.max(1, wordInAyah + 1), lastWord) });
        await resetScorerBuffer();
      } catch (err) {
        console.warn('[correction] listenFrom failed', err);
      }
    })();
  }, [appIndexOf]);

  const nextWord = useCallback((): TeacherWord | null => {
    if (!isFollowing()) return null;
    const { surah, ayah } = activeRef.current;
    // `getLeadWordIndex` (highlighting_controller.dart:572‑587)
    let word: number | null = leadRef.current;
    if (word === null) {
      const total = engineWordCount(surah, ayah) ?? 0;
      for (let i = 0; i < total; i++) {
        if (!store.isRead(surah, ayah, i)) {
          word = i;
          break;
        }
      }
    }
    // What is said before a surah is not part of it, and no mistake.
    if (word === null || (ayah === 1 && word === 0)) return null;
    return { surah, ayah, word };
  }, [isFollowing, store]);

  if (teacherRef.current === null) {
    const host: TeacherHost = {
      nextWord,
      async soundOf(word, count) {
        const isReady = await ensureAyahAudio(word.surah, word.ayah);
        return isReady ? cutWord(word.surah, word.ayah, word.word, count) : null;
      },
      listenFrom(word, { after = false } = {}) {
        let { surah, ayah } = word;
        let wordInAyah = word.word;
        if (after && ++wordInAyah >= (engineWordCount(surah, ayah) ?? 0)) {
          if (isLastAyahInSurah(surah, ayah, getEngineWordCounts())) return;
          ayah += 1;
          wordInAyah = 0;
        }
        listenFrom(surah, ayah, wordInAyah);
      },
      mark(word) {
        if (store.wordVerdict(word.surah, word.ayah, word.word) === 'skipped') return;
        show({
          surah: word.surah,
          ayah: word.ayah,
          wordInAyah: word.word,
          verdict: 'skipped',
          skipReason: 'mismatch',
          tajweedErrors: null,
          isUpdate: false,
        });
      },
    };
    teacherRef.current = new Teacher(host, teacherVoiceRef.current);
  }
  const teacher = teacherRef.current;

  /** `TeacherLink.begin` (teacher_link.dart:51‑56). */
  const teacherBegin = useCallback(() => {
    if (!settings.isTeacherOn) return;
    const { surah, ayah } = activeRef.current;
    saveAhead(surah, ayah);
    teacher.begin();
  }, [settings, saveAhead, teacher]);

  /** `TeacherLink.onJudged` (teacher_link.dart:72‑82). */
  const teacherJudged = useCallback(
    (e: WordJudged) => {
      if (!teacher.listening) return;
      saveAhead(e.surah, e.ayah);
      const total = engineWordCount(e.surah, e.ayah) ?? 0;
      teacher.judged(
        { surah: e.surah, ayah: e.ayah, word: e.wordInAyah },
        { isWrong: e.verdict !== 'correct', isLast: isLastAyahInSurah(e.surah, e.ayah, getEngineWordCounts()) && e.wordInAyah >= total - 1 },
      );
    },
    [teacher, saveAhead],
  );

  // ── Engine settings follow the user's choices (orchestrator `_onAppModeChanged`, `_onTeacherChanged`, …) ──
  useEffect(() => {
    const warn = (err: unknown) => console.warn('[correction] engine config failed', err);
    const syncConfig = () => {
      if (isEngineBooted()) updateEngineConfig(engineConfig(settings)).catch(warn);
    };
    const onMode = () => {
      if (!isEngineBooted()) return;
      void (async () => {
        await setEngineTajweedMode(settings.isTajweedMode);
        await updateEngineConfig(engineConfig(settings));
      })().catch(warn);
    };
    const onTeacher = () => {
      syncConfig();
      if (!settings.isTeacherOn) teacher.stop();
      else if (listeningRef.current) teacherBegin();
    };
    settings.tajweedConfigNotifier.addListener(syncConfig);
    settings.matchingStrictnessNotifier.addListener(syncConfig);
    settings.modeNotifier.addListener(onMode);
    settings.teacherNotifier.addListener(onTeacher);
    return () => {
      settings.tajweedConfigNotifier.removeListener(syncConfig);
      settings.matchingStrictnessNotifier.removeListener(syncConfig);
      settings.modeNotifier.removeListener(onMode);
      settings.teacherNotifier.removeListener(onTeacher);
    };
  }, [settings, teacher, teacherBegin]);

  /** Ends the open take (final flush to the scorer) and moves the cursor to the last live word. */
  const finalizeTake = useCallback(async () => {
    finishingRef.current = true;
    listeningRef.current = false;
    teacher.stop();
    setEvaluating(true);
    try {
      await stopListening();
    } catch (err) {
      console.warn('[quran_tarteel] stopListen failed', err);
    }
    finishingRef.current = false;
    setListening(false);
    setEvaluating(false);
  }, [teacher]);

  useEffect(() => {
    const handleMessage = (m: EngineMessage) => {
      switch (m.type) {
        case 'event': {
          const e = m.event;
          if (e.kind === 'WordPlacementEvent' || e.kind === 'WordVerdictEvent' || e.kind === 'AutoReanchorEvent') {
            // The key is `scorer.keyOf(wordIndex, trackId)` as delivered by the engine; `null` = ignore.
            const key = e.key;
            if (!key || key.surah !== targetSurahRef.current) return;
            // `_onRecitationEvent` (recitation_orchestrator.dart:415‑447)
            if (!listeningRef.current && !finishingRef.current) return;
            // Said before the teacher interrupted, and he goes back. A word played from the notes is
            // the speaker's voice too: the microphone would hear it as the reciter's.
            if (teacher.talking || wordAudioBusyRef.current) return;
            const isHeard = listeningRef.current && !verseAudioBusyRef.current;
            if (e.kind === 'WordPlacementEvent') {
              applyWordPlacement(key.surah, key.ayah, key.word - 1);
            } else if (e.kind === 'WordVerdictEvent') {
              const judged: WordJudged = {
                surah: key.surah,
                ayah: key.ayah,
                wordInAyah: key.word - 1,
                verdict: e.verdict,
                tajweedErrors: e.tajweedErrors,
                skipReason: e.skipReason,
                // tarteel_engine.dart:122
                isUpdate: e.revision > 1,
              };
              show(judged);
              if (isHeard) teacherJudged(judged);
            } else {
              const to = { surah: key.surah, ayah: key.ayah, word: key.word - 1 };
              // Before the cursor follows the reciter to their new place.
              const from = nextWord();
              if (isHeard) teacher.jumped(from, to);
              if (!teacher.talking) applyAutoReanchored(key.surah, key.ayah, key.word - 1);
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
        case 'sessionEvent': {
          const event = m.event;
          // `TajweedEnded`: the SDK closed the take (silence, interruption, limit…) — listen for it.
          if (event.kind === 'TajweedEnded') {
            if (listeningRef.current) void finalizeTake();
            break;
          }
          // The shipped bridge forwards no transcript stream (see the maintainer directive), so the
          // teacher's `heard` gets the SDK's own speech boundaries: a start is sound, an end is silence.
          if (event.kind === 'TajweedSpeechStarted' && listeningRef.current) teacher.heard(0, { isVoice: true, isFinal: false });
          if (event.kind === 'TajweedSpeechEnded' && listeningRef.current) teacher.heard(0, { isVoice: false, isFinal: true });
          break;
        }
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
  }, [finalizeTake, applyWordPlacement, applyAutoReanchored, show, teacherJudged, nextWord, teacher]);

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
      // `prepareTracker` (tarteel_engine.dart:471‑477): the checks first, then the mode.
      await updateEngineConfig(engineConfig(settings));
      await setEngineTajweedMode(settings.isTajweedMode);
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
      calibratedTauRef.current = info.qalqalahTau ?? null;
      setCanQalqalah(canCheckQalqalah(true, info.qalqalahTau ?? null));
      // The first config was sent before anything was known about the model.
      await updateEngineConfig(engineConfig(settings));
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
  }, [settings]);

  useEffect(() => {
    void warmStart();
  }, [warmStart]);

  /** `HighlightingController.startRecordingAt` (highlighting_controller.dart:254‑264): colours from this ayah on are cleared, the cursor is its word 0. */
  const startRecordingAt = useCallback(
    (surah: number, ayah: number) => {
      if (store.clearFrom(surah, ayah)) bump();
      leadRef.current = 0;
      activeRef.current = { surah, ayah };
      cursorRef.current = { surah, ayah, wordIndex: 0 };
    },
    [store, bump],
  );

  /** `_startTargetTracking` (recitation_orchestrator.dart:545‑569) inside a running take. */
  const startTargetTracking = useCallback(
    (surah: number, ayah: number) => {
      teacher.restart();
      startRecordingAt(surah, ayah);
      void (async () => {
        try {
          await setTargetWord({ surah, ayah, word: 1 });
          await resetScorerBuffer();
        } catch (err) {
          console.warn('[correction] target failed', err);
        }
      })();
    },
    [teacher, startRecordingAt],
  );

  const start = useCallback(async () => {
    const seq = ++takeSeqRef.current;
    setError(null);
    setTracking(null);
    teacher.restart();
    // The microphone must not hear a word played from the notes (`_reciteAgain` → the take).
    wordAudioBusyRef.current = false;
    setPlayingWordKey(null);
    void wordPlayerRef.current?.stop();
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
      // Every take prepares the tracker as Natlu does (`prepareTracker`, tarteel_engine.dart:471‑477):
      // the reader's checks as the engine must take them, then tajweed on or off, then the place.
      await updateEngineConfig(engineConfig(settings));
      await setEngineTajweedMode(settings.isTajweedMode);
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
      startRecordingAt(surah, cursor.ayah);
      // The next take starts a new log (recitation_orchestrator.dart:1063).
      log.clear();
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
      teacherBegin();
    } catch (err) {
      if (seq === takeSeqRef.current) {
        listeningRef.current = false;
        setListening(false);
        setTracking(null);
        setError(describeEngineError(err));
      }
    }
  }, [teacher, startRecordingAt, log, teacherBegin]);

  const stop = useCallback(async () => {
    takeSeqRef.current += 1; // invalidates any in-flight start
    if (!listeningRef.current) {
      const status = await engineStatus().catch(() => null);
      if (!status?.listening) return;
    }
    await finalizeTake();
  }, [finalizeTake]);

  /** A word was tapped (dialog_service.dart:212‑250): notes for a yellow word, otherwise follow from it. */
  const setManualCursor = useCallback(
    (ayah: number, wordIndex: number, surah?: number) => {
      const nextSurah = surah ?? cursorRef.current.surah;
      const nextAyah = Math.max(1, Math.trunc(ayah));
      const nextIndex = Math.max(0, Math.trunc(wordIndex));
      cursorRef.current = { surah: nextSurah, ayah: nextAyah, wordIndex: nextIndex };
      if (!listeningRef.current) return;
      if (nextSurah === targetSurahRef.current) {
        teacher.restart();
        listenFrom(nextSurah, nextAyah, appIndexToEngineWord(nextSurah, nextAyah, nextIndex) - 1);
      } else {
        // Navigating to another surah ends the open take cleanly (the track belongs to one surah).
        void finalizeTake();
      }
    },
    [teacher, listenFrom, finalizeTake],
  );

  const pauseForAudio = useCallback(async () => {
    if (!listeningRef.current) return;
    resumeAfterAudioRef.current = true;
    verseAudioBusyRef.current = true;
    teacher.hush();
    await finalizeTake();
  }, [finalizeTake, teacher]);

  const resumeAfterAudio = useCallback(async () => {
    verseAudioBusyRef.current = false;
    if (!resumeAfterAudioRef.current) return;
    resumeAfterAudioRef.current = false;
    await start();
  }, [start]);

  /** `MistakeLogSheet.onRecite` → `RecitationOrchestrator._reciteAgain` (recitation_orchestrator.dart:1086‑1097). */
  const reciteAgain = useCallback(
    (surah: number, ayah: number) => {
      setSheet('none');
      wordAudioBusyRef.current = false;
      setPlayingWordKey(null);
      void wordPlayerRef.current?.stop();
      if (listeningRef.current) {
        startTargetTracking(surah, ayah);
        return;
      }
      cursorRef.current = { surah, ayah, wordIndex: 0 };
      void start();
    },
    [setSheet, startTargetTracking, start],
  );

  const wordPlayerRef = useRef<WebTeacherVoice | null>(null);
  if (wordPlayerRef.current === null) wordPlayerRef.current = new WebTeacherVoice();

  const stopWordAudio = useCallback(async () => {
    wordAudioBusyRef.current = false;
    await wordPlayerRef.current?.stop();
  }, []);

  const playWord = useCallback(
    async (surah: number, ayah: number, wordInAyah: number) => {
      const key = `${surah}:${ayah}:${wordInAyah}`;
      if (playingWordKey === key) {
        setPlayingWordKey(null);
        await stopWordAudio();
        return;
      }
      const sound = await cutWord(surah, ayah, wordInAyah, 1);
      if (sound === null) return;
      setPlayingWordKey(key);
      wordAudioBusyRef.current = true;
      await wordPlayerRef.current?.play(sound);
      // As long as the teacher's echo: the room and the microphone still hold the speaker's voice.
      await new Promise((resolve) => window.setTimeout(resolve, ECHO_MS));
      wordAudioBusyRef.current = false;
      setPlayingWordKey(null);
    },
    [playingWordKey, stopWordAudio],
  );

  const playWordAt = useCallback(
    (surah: number, ayah: number, appIndex: number): Promise<void> => playWord(surah, ayah, appIndexToEngineWord(surah, ayah, appIndex) - 1),
    [playWord],
  );

  const openNotes = useCallback(
    (surah: number, ayah: number, appIndex: number) => {
      if (errorsOf(surah, ayah, appIndex)?.length) setNotes({ surah, ayah, wordInAyah: appIndexToEngineWord(surah, ayah, appIndex) - 1 });
    },
    [errorsOf],
  );

  const closeNotes = useCallback(() => {
    setNotes(null);
    void stopWordAudio();
  }, [stopWordAudio]);

  /** The notes of a mistakes row: the word is known by the engine, so no look-up on the page is needed. */
  const showNotes = useCallback(
    (surah: number, ayah: number, wordInAyah: number) => {
      if ((store.errorsFor(surah, ayah, wordInAyah)?.length ?? 0) > 0) setNotes({ surah, ayah, wordInAyah });
    },
    [store],
  );
  const notesErrors = useMemo(
    () => (notes === null ? null : store.errorsFor(notes.surah, notes.ayah, notes.wordInAyah)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is what makes the notes follow the log
    [notes, store, revision],
  );

  const correction = useMemo<CorrectionApi>(
    () => ({
      settings,
      log,
      store,
      revision,
      verdictOf,
      errorsOf,
      sheet,
      notes,
      openTajweed: () => setSheet('tajweed'),
      openMistakes: () => setSheet('mistakes'),
      closeSheet: () => setSheet('none'),
      openNotes,
      showNotes,
      notesErrors,
      closeNotes,
      canCheckQalqalah: canQalqalah,
      reciteAgain,
      playingWordKey,
      playWord,
      playWordAt,
      stopWordAudio,
    }),
    [settings, log, store, revision, verdictOf, errorsOf, sheet, notes, setSheet, openNotes, showNotes, notesErrors, closeNotes, canQalqalah, reciteAgain, playingWordKey, playWord, playWordAt, stopWordAudio],
  );

  return {
    status: readinessPhase,
    readinessPhase,
    readinessLabelAr: READINESS_LABELS_AR[readinessPhase],
    listening,
    evaluating,
    audioEnergyRef,
    activeSource: listening ? 'mic' : null,
    tracking,
    modelDownload,
    modelInfo,
    error,
    engineVersion,
    start,
    stop,
    retryInit: warmStart,
    dismissError: () => setError(null),
    setManualCursor,
    pauseForAudio,
    resumeAfterAudio,
    searchByVoice: (request, final) => searchByVoice(request, final),
    appWordCountOfAyah: (surah, ayah) => {
      const engineCount = engineWordCount(surah, ayah);
      return engineCount === null ? null : appWordCount(surah, ayah, engineCount);
    },
    correction,
  };
}
