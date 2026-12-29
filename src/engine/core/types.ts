/**
 * core/types.ts — Canonical unified contract for the Murattal / Tajweed Tracking Engine.
 *
 * Single source of truth for:
 *  - @quran-lab/tajweedformer v4.1.2 types & runtime token vocabulary (0..37)
 *  - Calibrated post-take feedback engine contracts (`evaluateTake`)
 *  - Natlu bit-packed HighlightStore & WordStatus taxonomy
 *  - Cross-take MasteryTracker, WeakSpotQueue, and Calibrated Acoustic Insights
 *  - Framework-agnostic QuranTrackingEngine state & event contracts
 */

import type {
  Microphone,
  RecitedOutcome,
  TajweedCalibration,
  TajweedClip,
  TajweedClient,
  TajweedDiagnosis,
  TajweedHead,
  TajweedHeads,
  TajweedModel,
  TajweedReference,
  TajweedReferenceCrossAyah,
  TajweedReferenceWord,
  TajweedSession,
  TajweedSessionOptions,
  TajweedToken,
  TajweedChunk,
  TajweedDecoded,
} from '@quran-lab/tajweedformer';

export type {
  Microphone,
  RecitedOutcome,
  TajweedCalibration,
  TajweedClip,
  TajweedClient,
  TajweedDiagnosis,
  TajweedHead,
  TajweedHeads,
  TajweedModel,
  TajweedReference,
  TajweedReferenceCrossAyah,
  TajweedReferenceWord,
  TajweedSession,
  TajweedSessionOptions,
  TajweedToken,
  TajweedChunk,
  TajweedDecoded,
};

/* ──────────────────────────────────────────────────────────────────────────
 * Bit-packed Quran coordinate helpers (Natlu HighlightStore parity)
 * ────────────────────────────────────────────────────────────────────────── */

export function packWordKey(surah: number, ayah: number, word0: number): number {
  return ((surah & 0xff) << 20) | ((ayah & 0xfff) << 8) | (word0 & 0xff);
}

export function unpackWordKey(key: number): [number, number, number] {
  return [(key >> 20) & 0xff, (key >> 8) & 0xfff, key & 0xff];
}

export function packAyahKey(surah: number, ayah: number): number {
  return ((surah & 0xffff) << 16) | (ayah & 0xffff);
}

export function unpackAyahKey(key: number): [number, number] {
  return [(key >> 16) & 0xffff, key & 0xffff];
}

/* ──────────────────────────────────────────────────────────────────────────
 * Model vocabulary constants (38 tokens, TajweedFormer v4)
 * ────────────────────────────────────────────────────────────────────────── */

export const TOKEN = {
  BLANK: 0,
  WORD_BAR: 1,
  CONSONANT_FIRST: 2,
  CONSONANT_LAST: 29,
  IKHFA_NASAL: 30,
  SHORT_A: 31,
  SHORT_I: 32,
  SHORT_U: 33,
  LONG_AA: 34,
  LONG_II: 35,
  LONG_UU: 36,
  FOREIGN: 37,
} as const;

export const QALQALAH_IDS: readonly number[] = [3, 6, 9, 17, 22];

export const SCORING_HEADS: readonly string[] = [
  'log_probs',
  'inter1_log_probs',
  'timing_log_probs',
  'attr_qalqalah',
  'gem',
];

export function isBlank(id: number): boolean {
  return id === TOKEN.BLANK;
}
export function isWordBar(id: number): boolean {
  return id === TOKEN.WORD_BAR;
}
export function isConsonant(id: number): boolean {
  return id >= TOKEN.CONSONANT_FIRST && id <= TOKEN.CONSONANT_LAST;
}
export function isConsonantLike(id: number): boolean {
  return id >= TOKEN.CONSONANT_FIRST && id <= TOKEN.IKHFA_NASAL;
}
export function isVowel(id: number): boolean {
  return id >= TOKEN.SHORT_A && id <= TOKEN.LONG_UU;
}
export function isShortVowel(id: number): boolean {
  return id >= TOKEN.SHORT_A && id <= TOKEN.SHORT_U;
}
export function isLongVowel(id: number): boolean {
  return id >= TOKEN.LONG_AA && id <= TOKEN.LONG_UU;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Calibrated Feedback Engine contracts (exact match to feedbackEngine.ts)
 * ────────────────────────────────────────────────────────────────────────── */

export type CheckStatus = 'validated' | 'experimental' | 'unverified' | 'off';

export type SitePreset = 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';
export type ThresholdSet = SitePreset;
export type MaddPreset = 'strict' | 'balanced';
export type WordPreset = 'strict' | 'general' | 'beginner';
export type WordThresholdSet = WordPreset;

export type SiteClass =
  | 'vowel_sub'
  | 'vowel_del'
  | 'vowel_ins'
  | 'short_to_long'
  | 'long_to_short'
  | 'cons_sub'
  | 'cons_del'
  | 'insertion';

export type MaddClass = 'lazim' | 'muttasil' | 'free' | 'fixed2';

export interface HeadTensor {
  frames: number;
  classes: number;
  values: Float32Array | Float64Array | number[];
  frameMs?: number;
}

export interface EngineHeads {
  log_probs: HeadTensor;
  inter1_log_probs: HeadTensor;
  timing_log_probs: HeadTensor;
  attr_qalqalah: HeadTensor;
  gem: HeadTensor;
}

export interface LengtheningEntry {
  unit: number;
  class: MaddClass;
  scoring: number[];
  ruleId?: string;
}

export interface EngineInput {
  units: number[];
  words: number[];
  lengthening: LengtheningEntry[];
  geminate: number[];
}

export interface SiteBlock {
  status: CheckStatus;
  thresholds?: Partial<Record<SitePreset, number>>;
}

export interface MaddCutsEntry {
  '2|4': number;
  '4|6': number;
  status?: CheckStatus;
}

export interface CalibrationContext {
  fusion: {
    a: { default: number } & Partial<Record<SiteClass, number>>;
    clip?: [number, number];
  };
  sites: Partial<Record<SiteClass, SiteBlock>>;
  madd: {
    status: CheckStatus;
    min_short_vowels: number;
    cuts: {
      fixed2?: MaddCutsEntry;
      muttasil?: MaddCutsEntry;
      free: MaddCutsEntry;
      lazim?: MaddCutsEntry;
    } & Record<string, MaddCutsEntry | undefined>;
    preset_cuts?: Partial<Record<MaddPreset, Record<string, MaddCutsEntry>>>;
  };
  qalqalah: {
    status: CheckStatus;
    tau: number;
    preset_tau?: Partial<Record<MaddPreset, number>>;
  };
  gemination: {
    status: CheckStatus;
    tau: number;
    preset_tau?: Partial<Record<MaddPreset, number>>;
  };
  word?: {
    status: CheckStatus;
    floor: number;
    presets: Partial<Record<WordPreset, { tau: number }>>;
  };
}

export interface CalibrationData {
  model_id?: string;
  tokens_sha256?: string;
  default_context?: string;
  classes: string[];
  contexts: Record<string, CalibrationContext>;
}

export interface EngineOptions {
  optIn?: string[];
  sitePresets?: SitePreset[];
  maddPresets?: MaddPreset[];
  wordPresets?: WordPreset[];
  tokenName?: (id: number) => string | undefined | null;
}

export interface AlternativeResult {
  alternative: number[];
  llr_log_probs: number;
  llr_inter1: number;
  fused: number;
  label: string;
}

export interface SiteResult {
  i: number;
  window: number[];
  word: number;
  classes: Partial<Record<SiteClass, AlternativeResult>>;
  flagged: Record<string, { classes: SiteClass[]; site_class: SiteClass | null }>;
}

export interface WordResult {
  word: number;
  fused: number;
  class: SiteClass;
  label: string;
  flagged: Record<string, boolean>;
}

export interface MaddItemResult {
  i: number;
  class: MaddClass;
  scoring: number[];
  aared_at_stop: boolean;
  ratio: number | null;
  count: Record<string, number | null>;
  flagged: Record<string, boolean>;
}

export interface QalqalahResult {
  i: number;
  p_burst: number | null;
  flagged: Record<string, boolean>;
}

export interface GeminationResult {
  i: number;
  p_held: number | null;
  flagged: Record<string, boolean>;
}

export interface EngineResult {
  path: number[];
  path_word: number[];
  spans: [number, number, number][];
  sites: SiteResult[];
  words?: WordResult[];
  madd: {
    short_vowel_median_frames: number | null;
    items: MaddItemResult[];
  };
  qalqalah: QalqalahResult[];
  gemination: GeminationResult[];
  must_flag: Record<string, [number, SiteClass][]>;
}

/* ──────────────────────────────────────────────────────────────────────────
 * HighlightStore & Word Rule Taxonomy (Natlu parity)
 * ────────────────────────────────────────────────────────────────────────── */

export enum WordStatus {
  Unread = 0,
  Green = 1,
  Yellow = 2,
  Red = 3,
  Neutral = 4,
}

export type ErrorCategory = 'tajweed' | 'pronunciation' | 'skip' | 'noise';
export type TajweedDurationStatus = 'underheld' | 'overheld';

export interface TajweedRule {
  ruleId: number;
  nameAr: string;
  nameEn: string;
  goldenLen?: number;
}

export interface ReciterError {
  errorType: ErrorCategory;
  speechErrorType?: string;
  durationStatus?: TajweedDurationStatus;
  expectedPh: number[];
  predictedPh: number[];
  expectedRule?: TajweedRule;
}

export interface ReferenceUnits {
  units: number[];
  wordOfUnit: number[];
  words: number;
}

export interface AyahPhoneticJoin {
  surah: number;
  ayah: number;
  lengthening: LengtheningEntry[];
  geminate: number[];
  qalqalah?: { unit: number; kind: 'sughra' | 'kubra' | 'akbar' }[];
}

/* ──────────────────────────────────────────────────────────────────────────
 * Precision Acoustic Telemetry, Mastery & Orchestrator Snapshots
 * ────────────────────────────────────────────────────────────────────────── */

export type EngineReadinessPhase = 'loading' | 'ready' | 'listening' | 'processing' | 'error';
export type StreamingContextMode = 'accurate' | 'fast';
export type EngineStatus =
  | 'idle'
  | 'initializing'
  | 'downloading'
  | 'warming'
  | 'ready'
  | 'listening'
  | 'paused'
  | 'error';

export type ModelStorageState =
  | 'checking'
  | 'needs_download'
  | 'downloading'
  | 'warming'
  | 'ready'
  | 'error';

export interface ModelDownloadInfo {
  state: ModelStorageState;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  storedBytes: number;
  modelVersion: string | null;
  errorMessage: string | null;
}

export type WordVisualStatus = 'matched' | 'warning' | 'missed';
export type LiveWordMatchStatus = WordVisualStatus;

export interface WordMaddTelemetry {
  maddClass: MaddClass;
  measuredCount: number | null;
  allowedCounts: number[];
  ratioToShortVowel: number | null;
  durationMs: number;
  aaredAtStop: boolean;
  flagged: boolean;
}

/** Calibrated acoustic breakdown of a word strictly derived from EngineResult + CalibrationData. */
export interface WordAcousticInsight {
  wordStartMs: number | null;
  wordEndMs: number | null;
  durationMs: number | null;
  alignedPhonemes: number;
  totalPhonemes: number;
  shortVowelBaselineMs: number | null;
  maddTelemetry: WordMaddTelemetry[];
  siteMarginNats: number | null;
}

export interface WordFeedbackNote {
  kind: 'tajweed' | 'harakat' | 'letter' | 'omitted';
  titleAr: string;
  detailAr: string;
  ruleCategory?: 'madd' | 'qalqalah' | 'shadda';
  ruleId?: string;
  unverified: boolean;
}

export interface WordFeedbackItem {
  wordKey: string;
  ayah: number;
  displayWordIndex: number;
  status: WordVisualStatus;
  notes: WordFeedbackNote[];
  acousticInsight?: WordAcousticInsight;
}

export interface AyahFeedbackSummary {
  ayah: number;
  words: Record<string, WordFeedbackItem>;
  matchedCount: number;
  warningCount: number;
  missedCount: number;
  outcome: RecitedOutcome;
}

export interface WeakSpotItem {
  wordKey: string;
  surah: number;
  ayah: number;
  displayWordIndex: number;
  severity: 'missed' | 'warning';
  primaryTitleAr: string;
  primaryDetailAr: string;
  ruleCategory?: 'madd' | 'qalqalah' | 'shadda';
  durationMs?: number | null;
}

export interface MasterySummary {
  surah: number;
  reviewedWords: number;
  matchedWords: number;
  warningWords: number;
  missedWords: number;
  completedAyahs: number[];
  weakSpots: WeakSpotItem[];
}

export interface LiveTrackingSnapshot {
  activeAyah: number;
  activeWordIndex: number;
  activeWordKey: string | null;
  subwordProgress: number;
  /** Adaptive capsule CSS glide duration in ms (derived from real phoneme velocity, clamped 65..185ms). */
  estimatedTransitionMs: number;
  /** Measured phonemes-per-second pace of the current take, null until 3+ phonemes arrive. */
  phonemesPerSec: number | null;
  skippedWordKeys: string[];
  committedWords: Record<string, LiveWordMatchStatus>;
  lastActivityAtMs: number;
  reanchored: boolean;
  visitedAyahs: number[];
}

export interface CachedAyahReference {
  ayah: number;
  refUnits: { units: number[]; words: number[]; wordCount: number };
  refWords: TajweedReferenceWord[];
  crossAyah?: TajweedReferenceCrossAyah;
  displayWordCount: number;
}

export interface AyahEvaluationRecord {
  ayah: number;
  refWordCount: number;
  displayWordCount: number;
  refWordUnitCounts: number[];
  isCompleteAyah: boolean;
  startWordIndex: number;
  skipFinalWordWasl: boolean;
  consOmissionChecked: boolean;
  result: EngineResult;
  calibrationStatus: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
    word?: string;
  };
}

export interface TakeEvaluationState {
  surah: number;
  ayah: number;
  fromAyah: number;
  toAyah: number;
  heardText: string;
  clipName: string | null;
  contextName: string;
  preset: SitePreset;
  result: EngineResult;
  ayahResults: AyahEvaluationRecord[];
  calibrationStatus: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
    word?: string;
  };
  flaggedWordCount: number;
}

export interface ModelRuntimeInfo {
  id: string;
  version: string;
  defaultContext: string;
  selectedContext: string;
  chunkMs: number;
  availableContexts: string[];
  calibrationSha256: string | null;
  backendName: string;
  hasConfHead: boolean;
}

export interface SelfCheckReport {
  clipName: string;
  context: string;
  chunkMs: number;
  firstChunkLatencyMs: number | null;
  totalDurationMs: number;
  calibrationPresent: boolean;
  calibrationSha256: string | null;
  calibrationContextFound: boolean;
  calibrationChecks: {
    sites: Record<string, string>;
    madd: string;
    qalqalah: string;
    gemination: string;
  } | null;
  heardPreview: string;
  passed: boolean;
  completedAt: string;
}

export interface OriginCheckResult {
  origin?: string;
  allowed?: boolean;
  why?: string;
  environment?: string;
}

export interface EngineFormattedError {
  code: string | null;
  message: string;
  isEmbeddedBlock?: boolean;
  detail?: string;
}

export interface WordProgress {
  surah: number;
  ayah: number;
  wordIndex: number;
  progress: number;
  startMs: number;
  endMs: number;
  live: boolean;
}

export interface TrackingEngineEvents {
  onWordChange?: (surah: number, ayah: number, wordIndex: number) => void;
  onWordProgress?: (p: WordProgress) => void;
  onStatus?: (status: EngineStatus, detail?: string) => void;
}
