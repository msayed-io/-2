/**
 * types.ts — Shared contract types for the Quran Tracking Engine.
 *
 * These types describe the *subset* of the `@quran-lab/tajweedformer` (SDK v4,
 * web build) surface that this engine depends on, plus the internal value
 * objects the engine produces. They are intentionally decoupled from the
 * package's own types so the engine compiles standalone and is easy to audit.
 *
 * Provenance of the shapes below (verified line-by-line against):
 *  - `sdk.quranlab.ai/docs/quickstart/web`  → client/model/listen/session/chunks API
 *  - `sdk.quranlab.ai/docs/feedback`        → decoded layer, heads, vocabulary
 *  - `sdk.quranlab.ai/docs/engine`          → the 14-step calibrated check
 *  - `sdk.quranlab.ai/docs/reference`       → model.reference + quran-tajweed-phonetics join
 *  - `sdk.quranlab.ai/docs/errors`          → the stable error codes
 *  - Natlu `lib/core/highlighting_controller.dart` → WordStatus 1..4, ReciterError,
 *    TajweedRule, QuranCoordinate packing (bit-exact port).
 */

/* ──────────────────────────────────────────────────────────────────────────
 * Quran coordinate helpers
 *  (ported bit-exact from Natlu `QuranCoordinate`, highlighting_controller.dart)
 * ────────────────────────────────────────────────────────────────────────── */

/** Packs (surah, ayah, word0) into one 32-bit int — Natlu bit-exact. */
export function packWordKey(surah: number, ayah: number, word0: number): number {
  return ((surah & 0xff) << 20) | ((ayah & 0xfff) << 8) | (word0 & 0xff);
}
/** Unpacks a packed word key → [surah, ayah, word0] — Natlu bit-exact. */
export function unpackWordKey(key: number): [number, number, number] {
  return [(key >> 20) & 0xff, (key >> 8) & 0xfff, key & 0xff];
}
/** Packs (surah, ayah) into a 32-bit int — Natlu bit-exact. */
export function packAyahKey(surah: number, ayah: number): number {
  return ((surah & 0xffff) << 16) | (ayah & 0xffff);
}
/** Unpacks a packed ayah key → [surah, ayah] — Natlu bit-exact. */
export function unpackAyahKey(key: number): [number, number] {
  return [(key >> 16) & 0xffff, key & 0xffff];
}

/* ──────────────────────────────────────────────────────────────────────────
 * Model vocabulary (38 tokens) — v4 engine docs, "The steps" + reference docs
 *
 * blank 0 · word bar 1 · 28 consonants 2..29 · ikhfa nasal 30 ·
 * short vowels a 31, i 32, u 33 · long vowels aa 34, ii 35, uu 36 ·
 * foreign sound 37. ("a long vowel is one token — the vowel and its madd
 * letter — and a geminate consonant is one token.")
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

/** ids 2..30 inclusive: every consonant and the ikhfa nasal (step 05 group). */
export const CONSONANT_GROUP: readonly number[] = (() => {
  const a: number[] = [];
  for (let i = TOKEN.CONSONANT_FIRST; i <= TOKEN.IKHFA_NASAL; i++) a.push(i);
  return a;
})();

/** ids 31..36 inclusive: every short and long vowel (step 05 group). */
export const VOWEL_GROUP: readonly number[] = (() => {
  const a: number[] = [];
  for (let i = TOKEN.SHORT_A; i <= TOKEN.LONG_UU; i++) a.push(i);
  return a;
})();

/** Short vowels: 31..33. Long vowels: 34..36. */
export const SHORT_VOWELS: readonly number[] = [31, 32, 33];
export const LONG_VOWELS: readonly number[] = [34, 35, 36];

/**
 * The five qalqalah letters, by model token id (v4 engine doc, step 12:
 * "each of the five qalqalah letters (ids 3, 6, 9, 17 and 22)").
 */
export const QALQALAH_IDS: readonly number[] = [3, 6, 9, 17, 22];

export function isBlank(id: number): boolean {
  return id === TOKEN.BLANK;
}
export function isWordBar(id: number): boolean {
  return id === TOKEN.WORD_BAR;
}
export function isConsonant(id: number): boolean {
  return id >= TOKEN.CONSONANT_FIRST && id <= TOKEN.CONSONANT_LAST;
}
/** consonant or ikhfa nasal — the "same group" of step 05. */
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
 * Decoded layer (what the model heard so far, per chunk)
 * ────────────────────────────────────────────────────────────────────────── */

export interface TajweedToken {
  /** model token id (0..37) */
  id: number;
  /** human-readable name, e.g. "ب", "i", "aa" */
  name: string;
  /** ms from the start of the take at which this token began */
  firstMs: number;
  /** ms of the token's peak */
  peakMs: number;
  /** ms at which the token ended */
  lastMs: number;
  /** confidence in [0,1] for this token */
  confidence: number;
  /** per 40ms frame: the runner-up token and the margin (newer builds) */
  runnerUp?: { id: number; name: string; margin?: number } | null;
}

export interface DecodedWord {
  wordIndex: number;
  text: string;
  startToken: number;
  endToken: number;
}

export interface DecodedLayer {
  /** full text heard so far */
  text: string;
  /** greedy CTC tokens with timing + confidence */
  tokens: TajweedToken[];
  /** word segments (present on newer builds; optional) */
  words?: DecodedWord[];
  /** count of leading tokens that will not change any more in this take */
  settled: number;
  /** true on the final chunk of a take */
  isFinal: boolean;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Heads (raw network outputs)
 *
 * "A head's `values` are `frames` rows of `classes` numbers, row by row. The
 * CTC heads are log-probabilities over the tokens; `attr_qalqalah` and `gem`
 * are probabilities per class; `boundary` and `conf` are logits."
 * ────────────────────────────────────────────────────────────────────────── */

export interface Head {
  /** number of frames (40ms for CTC heads, 20ms for timing/gem/attr_ heads) */
  frames: number;
  /** number of classes (38 for CTC heads; per-class for attr_/gem) */
  classes: number;
  /** `frames` rows of `classes` numbers, row by row */
  values: Float32Array | number[][];
}

/**
 * What `session.finish()` resolves with. The doc table for Web says
 * `heads.get('log_probs')`; Flutter builds return a plain map
 * `heads['log_probs']`. This adapter accepts BOTH shapes.
 */
export interface TajweedHeads {
  /** documented web accessor */
  get?(name: string): Head | undefined;
  /** greedy decode over a CTC head → token ids (some builds) */
  greedy?(name: string, out?: number[]): number[];
  /** plain-map access (Flutter-style builds) */
  [name: string]: unknown;
}

/** Read one head from a TajweedHeads in either documented shape. */
export function readHead(heads: TajweedHeads | undefined | null, name: string): Head | undefined {
  if (!heads) return undefined;
  if (typeof heads.get === 'function') {
    const h = heads.get(name);
    if (h) return h;
  }
  const direct = (heads as Record<string, unknown>)[name];
  return direct && typeof direct === 'object' ? (direct as Head) : undefined;
}

/** The five heads the calibrated check reads (v4 engine doc, "What the engine reads"). */
export const SCORING_HEADS: readonly string[] = [
  'log_probs',
  'inter1_log_probs',
  'timing_log_probs',
  'attr_qalqalah',
  'gem',
];

/* ──────────────────────────────────────────────────────────────────────────
 * Calibration (read-only data shipped with the model — never copy its numbers
 * into code; each model version has its own)
 * ────────────────────────────────────────────────────────────────────────── */

/** The four named threshold sets shipped in calibration.json (v4 feedback doc). */
export type ThresholdSet = 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';

/** The word-readout's own sets (engine doc, step 14): strict/general/beginner. */
export type WordThresholdSet = 'strict' | 'general' | 'beginner';

/** Per-check status values (v4 engine doc, "What may show"). */
export type CheckStatus = 'validated' | 'experimental' | 'unverified' | 'off';

/**
 * The calibration object the SDK hands to you (web: `json`, `sha256`,
 * `threshold(context, cls, preset)`, `status(context, cls)`,
 * `fusionWeight(context, cls)`, `context(name)`).
 */
export interface Calibration {
  json: CalibrationJson;
  sha256?: string;
  /** documented helper: threshold(context, siteClass, preset) → nats */
  threshold?: (context: string, cls: string, preset: string) => number;
  /** documented helper: status(context, siteClass) */
  status?: (context: string, cls: string) => string;
  /** documented helper: fusionWeight(context, siteClass) → a */
  fusionWeight?: (context: string, cls: string) => number;
  /** documented helper: value(path) */
  value?: (path: (string | number)[]) => number | string | undefined;
  /** documented web helper: context(name) → context block */
  context?: (name: string) => unknown;
}

export interface SiteThresholds {
  strict?: number;
  balanced?: number;
  sensitive?: number;
  very_sensitive?: number;
  [preset: string]: number | undefined;
}
export interface SiteEntry {
  status?: CheckStatus | string;
  thresholds?: SiteThresholds;
  evidence?: { test_read?: { learner_read?: Record<string, unknown> } };
}
/** per context: class name → site entry (`sites.<class>.thresholds.<set>`) */
export type SiteTable = Record<string, SiteEntry>;

export interface FusionTable {
  /** fusion.a.<class>, else fusion.a.default */
  a?: { default?: number; [cls: string]: number | undefined };
  /** fusion.clip — usually [-30, 30] */
  clip?: number | [number, number];
  /** how inter1_log_probs is prepared (word bar merged into blank) */
  inter1_prep?: unknown;
}

export interface MaddTable {
  status?: CheckStatus | string;
  /** madd.preset_cuts.<set>.<class> → e.g. "2|4,4|6" */
  preset_cuts?: { [preset: string]: { [cls: string]: string } };
  /** madd.cuts.<class> (lazim may carry its own `status` here) */
  cuts?: { [cls: string]: string | { status?: CheckStatus | string } };
  min_short_vowels?: number;
}

export interface ThresholdTable {
  status?: CheckStatus | string;
  /** qalqalah.preset_tau.<set> / gemination.preset_tau.<set> */
  preset_tau?: { [preset: string]: number };
  /** fallback qalqalah.tau / gemination.tau */
  tau?: number;
}

export interface WordTable {
  status?: CheckStatus | string;
  /** word.presets.<set>.tau — sets: strict/general/beginner */
  presets?: { [preset: string]: { tau?: number } };
  floor?: number;
}

export interface CalibrationJson {
  model_id?: string;
  tokens_sha256?: string;
  contexts?: Record<string, ContextBlock>;
  /** the order classes are flagged in on a tie (step 09) */
  classes?: string[];
  /** context-independent fallbacks some builds use */
  sites?: SiteTable;
  fusion?: FusionTable;
  madd?: MaddTable;
  qalqalah?: ThresholdTable;
  gemination?: ThresholdTable;
  word?: WordTable;
  [key: string]: unknown;
}

export interface ContextBlock {
  sites?: SiteTable;
  fusion?: FusionTable;
  madd?: MaddTable;
  qalqalah?: ThresholdTable;
  gemination?: ThresholdTable;
  word?: WordTable;
  [key: string]: unknown;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Reference (expected units of each ayah, Hafs 'an 'Asim)
 * ────────────────────────────────────────────────────────────────────────── */

export interface ReferenceUnits {
  /** unit token ids, in order, with the word bar (id 1) between words */
  units: number[];
  /** word index of each unit (parallel to `units`) */
  wordOfUnit: number[];
  /** number of words in the ayah */
  words: number;
}

export interface Reference {
  /** download the reference data once (not part of the first model download) */
  fetch(): Promise<void>;
  /** expected units of one ayah (start → stop) */
  units(surah: number, ayah: number): Promise<ReferenceUnits> | ReferenceUnits;
}

/* ──────────────────────────────────────────────────────────────────────────
 * quran-tajweed-phonetics dataset join (build-time table)
 *
 * Engine doc: "the dataset quran-tajweed-phonetics, joined to the units as the
 * reference shows: each long vowel's class and the counts it may have, and
 * each geminate letter. Make this table once, when you build the app."
 *
 * Dataset row fields we read (quran_phonetics.jsonl → phones[]):
 *   base, kind, geminated, word_index, ghunna, qalqalah,
 *   length: { kind: 'fixed'|'free', allowed, canonical, scoring }, rules: string[]
 * ────────────────────────────────────────────────────────────────────────── */

export type MaddClass = 'lazim' | 'muttasil' | 'free' | 'fixed2';

/** One lengthening entry of the join, by unit position in the bar-less path P. */
export interface LengtheningEntry {
  /** unit index in P (units without the word bars) */
  unit: number;
  cls: MaddClass;
  /** the counts this madd may be read with (its `length.scoring`) */
  counts: number[];
  /** the rule id that gave the class (for citations), may be absent */
  ruleId?: string;
}

/** The per-ayah join table the evaluator consumes (built once at build time). */
export interface AyahPhoneticJoin {
  surah: number;
  ayah: number;
  /** lengthening entries, by unit index in P */
  lengthening: LengtheningEntry[];
  /** unit indexes in P whose letter is geminated (shadda) */
  geminate: number[];
  /** optional qalqalah kinds per unit ('sughra'|'kubra'|'akbar') for citations */
  qalqalah?: { unit: number; kind: 'sughra' | 'kubra' | 'akbar' }[];
}

/* ──────────────────────────────────────────────────────────────────────────
 * Session lifecycle
 * ────────────────────────────────────────────────────────────────────────── */

export interface TajweedSessionOptions {
  /**
   * silence (ms) after speech that ends the take; 500..60000
   * (web quickstart: `model.listen({ from, endOnSilenceMs: 1500 })`).
   */
  endOnSilenceMs?: number;
  /**
   * heads to compute. Default of a session: log_probs, inter1_log_probs,
   * timing_log_probs, gem, attr_qalqalah and conf. Ask for the five scoring
   * heads explicitly: SCORING_HEADS.
   */
  heads?: string[];
  /** the streaming context (c8_l64 | c16_l64 | c24_l72 | c24_l256) */
  context?: string;
  /** 'cpu' etc. — pass through if the platform supports it */
  backend?: string;
  /** 'fast' | 'normal' — run a sample clip at full engine speed */
  pace?: string;
  /** run a bundled sample clip instead of the microphone */
  from?: unknown;
}

export interface TajweedSession {
  /** async-iterable of chunks, every ~320ms (default context) while the take runs */
  chunks: AsyncIterable<TajweedChunk>;
  /** end the take; resolves with the take's heads (never per-chunk heads!) */
  finish(): Promise<TajweedHeads>;
  /** push your own 32-bit float PCM (mono, 16kHz) — replaces listen() */
  push?(samples: Float32Array): void;
  cancel?(): Promise<void> | void;
  /** true once finish()/cancel() has been called (some builds) */
  readonly closed?: boolean;
}

export interface TajweedChunk {
  decoded: DecodedLayer;
  heads?: TajweedHeads;
  /** whether the take's frame budget is currently speech */
  speech?: boolean;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Client / Model contracts (web quickstart + errors docs)
 * ────────────────────────────────────────────────────────────────────────── */

export interface TajweedModel {
  /** the 38-token vocabulary (id ↔ name) */
  tokens?: { id: number; name: string }[] | string[];
  /** read-only thresholds of this model version; null on old builds */
  calibration: Calibration | null;
  /** expected units of every ayah; null → use the dataset join */
  reference: Reference | null;
  sampleClips: unknown[];
  version: string;
  build: string;
  /** contexts this build streams in (read from the model, never a fixed list) */
  contexts?: string[];
  /** heads a Session can compute for this model */
  heads?: string[];
  /** microphone take (asks permission in your page, resamples the device rate) */
  listen(opts?: TajweedSessionOptions): Promise<TajweedSession>;
  /** push-your-own-audio session (mono 16kHz Float32, no microphone) */
  session?(opts?: TajweedSessionOptions): TajweedSession;
  listenFrom?(clip: unknown, opts?: TajweedSessionOptions): Promise<TajweedSession>;
}

export interface TajweedClient {
  model(): Promise<TajweedModel>;
  /** download the model without opening it, so later starts work offline */
  prefetch?(): Promise<void>;
  storage?: string;
  removeModels?(): Promise<void>;
  /** diagnosis report; `context` names the active streaming context */
  diagnose?(): Promise<unknown>;
}

export interface CreateClientOptions {
  key: string;
  storage?: string;
  /** 'auto' for the threads engine (page must be cross-origin isolated) */
  threads?: 'auto' | string;
  /** Node only (desktop key): your app id */
  appId?: string;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Engine-level value objects (mirror Natlu's taxonomy 1:1)
 * ────────────────────────────────────────────────────────────────────────── */

/** Word highlight status, identical to Natlu's HighlightStore codes. */
export enum WordStatus {
  Unread = 0,
  Green = 1, // correct
  Yellow = 2, // tajweed warning
  Red = 3, // mispronounced / skipped
  Neutral = 4, // spoken / passed
}

export type ErrorCategory = 'tajweed' | 'pronunciation' | 'skip' | 'noise';

export type TajweedDurationStatus = 'underheld' | 'overheld';

export interface ReciterError {
  errorType: ErrorCategory;
  /** optional finer speech-error typing */
  speechErrorType?: string;
  durationStatus?: TajweedDurationStatus;
  /** the unit(s) the ayah expects at this site */
  expectedPh: number[];
  /** the unit(s) the model heard */
  predictedPh: number[];
  /** hydrated rule metadata, when available */
  expectedRule?: TajweedRule;
}

export interface TajweedRule {
  ruleId: number;
  nameAr: string;
  nameEn: string;
  /** golden (canonical) length in units, when the rule is a madd */
  goldenLen?: number;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Engine events (the API the UI binds to)
 * ────────────────────────────────────────────────────────────────────────── */

export interface WordProgress {
  surah: number;
  ayah: number;
  /** 0-based index of the active word */
  wordIndex: number;
  /** 0..1 intra-word completion (matchedPhonemes / expectedPhonemes) */
  progress: number;
  /** start ms of the active word within the take */
  startMs: number;
  /** end ms of the active word within the take (settled) */
  endMs: number;
  /** true while the word is actively being spoken (not yet settled) */
  live: boolean;
}

export interface WordEvaluation {
  surah: number;
  ayah: number;
  wordIndex: number;
  status: WordStatus;
  errors: ReciterError[];
}

export interface AyahComplete {
  surah: number;
  ayah: number;
}

export interface TrackingEngineEvents {
  onWordChange?: (surah: number, ayah: number, wordIndex: number) => void;
  onWordProgress?: (p: WordProgress) => void;
  onWordEvaluated?: (e: WordEvaluation) => void;
  onAyahComplete?: (a: AyahComplete) => void;
  onModelProgress?: (fraction: number, loadedBytes: number, totalBytes: number) => void;
  onStatus?: (status: EngineStatus) => void;
}

export type EngineStatus =
  | 'idle'
  | 'initializing'
  | 'downloading'
  | 'warming'
  | 'ready'
  | 'listening'
  | 'paused'
  | 'error';

/* NOTE: the ambient declaration for '@quran-lab/tajweedformer' lives in
 * `tajweedformer.d.ts` (an ambient .d.ts must not contain top-level
 * imports/exports of its own — TS2664 — so it is a separate file). */
