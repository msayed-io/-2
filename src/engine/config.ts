/**
 * config.ts — Optimal engine configuration.
 *
 * Provenance of every value (verified line-by-line against the sources):
 *
 * Natlu (`github.com/Recite-Quran/Natlu`):
 *  - `app_state.dart` line 415-420:
 *      // Tajweed and Dictation modes use standard normal calibration with
 *      // auto-reanchor enabled (stall threshold: 50). ← the comment says 50,
 *      // the CODE says 100; we ship the code's value and keep the comment noted.
 *      TrackerConfig.normal(enableEarlyMatching: true,
 *                           enableAutoReanchor: true,
 *                           reanchorStallThreshold: 100)
 *  - `highlighting_controller.dart` `instantiateTajweedRule`: ruleId 1..7,9,10 →
 *    NormalMadd / Monfasel / Mottasel / MottaselPause / Aared / Lazem / Leen /
 *    Shaddah / MushaddadGhunnah, each madd taking its harakat count from
 *    `config.recitationSpeed` (speed.monfaselMaddHarakat … speed.leenMaddHarakat).
 *  - `hydrateRemoteError`: underheld if expectedPh > predictedPh or predictedPh
 *    empty; overheld if predictedPh > expectedPh; else underheld.
 *
 * Quran Lab SDK v4 docs:
 *  - Threshold sets in `calibration.json`: `strict`, `balanced`, `sensitive`,
 *    `very_sensitive` (docs/feedback "The thresholds ship as data"; docs/engine
 *    "What may show": "`strict` is the default set: the fewest false flags.
 *    Use it in place of the calibration's `default_preset`").
 *  - Word-readout sets (engine doc, step 14): `strict`, `general`, `beginner`.
 *  - Streaming contexts (docs/concepts "Response time"): `c8_l64` 160ms (fastest,
 *    CPU only), `c16_l64` 320ms (THE DEFAULT), `c24_l72` 480ms, `c24_l256` 480ms.
 *    "Read the list of contexts from the loaded model, never from a fixed list."
 *  - `endOnSilenceMs` 500..60000 (Flutter package docs); the web quickstart uses
 *    1500 in its example.
 */

import {
  Calibration,
  ReciterError,
  Reference,
  TajweedModel,
  TajweedRule,
  TajweedSessionOptions,
  ThresholdSet,
  WordThresholdSet,
} from './types';

/* ──────────────────────────────────────────────────────────────────────────
 * Threshold sets (v4 calibration.json — NOT "strict/general/beginner")
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * The four named sets the calibration ships (docs/feedback):
 * each fitted to a target false-alarm rate on correct recitation.
 * `strict` is the documented default for a learner: fewest false flags
 * (target 0.5% of places checked). The other three catch more and flag more;
 * the doc says "offer them as a choice, never as the default for a learner
 * practising without a teacher."
 */
export type ListeningContext = ThresholdSet; // 'strict' | 'balanced' | 'sensitive' | 'very_sensitive'

export const THRESHOLD_SETS: readonly ThresholdSet[] = [
  'strict',
  'balanced',
  'sensitive',
  'very_sensitive',
];

/**
 * "ضبط سياق الاستماع الافتراضي على السياق المتوازن" — the brief asks for the
 * balanced default. The docs' learner-safe default is `strict`; we honour the
 * brief (Natlu's production choice was also the middle profile) but expose
 * `STRICT_SAFE_SET` and a doc note so the integrator can flip one field.
 */
export const DEFAULT_THRESHOLD_SET: ThresholdSet = 'balanced';
/** The docs' fewest-false-flags set — recommended for unsupervised learners. */
export const STRICT_SAFE_SET: ThresholdSet = 'strict';

/* ──────────────────────────────────────────────────────────────────────────
 * Streaming contexts (docs/concepts — "Read the list from the loaded model")
 * ────────────────────────────────────────────────────────────────────────── */

export interface StreamingContextInfo {
  name: string;
  chunkMs: number;
  note: string;
}

/** The four documented contexts — a REFERENCE table; the live list comes from
 *  `model.contexts` of the loaded model. Never hard-code beyond this table. */
export const KNOWN_STREAMING_CONTEXTS: readonly StreamingContextInfo[] = [
  { name: 'c8_l64', chunkMs: 160, note: 'fastest response; CPU engine only' },
  { name: 'c16_l64', chunkMs: 320, note: 'the default' },
  { name: 'c24_l72', chunkMs: 480, note: 'same left context at the larger chunk' },
  { name: 'c24_l256', chunkMs: 480, note: 'the longest left context' },
];

/** The documented default context: c16_l64 → one chunk every 320ms. */
export const DEFAULT_STREAMING_CONTEXT = 'c16_l64';

/* ──────────────────────────────────────────────────────────────────────────
 * Engine configuration
 * ────────────────────────────────────────────────────────────────────────── */

export interface EngineConfig {
  /**
   * Which calibration threshold set drives tajweed flags
   * (sites.<class>.thresholds.<set>, madd.preset_cuts.<set>, …).
   * Brief: balanced. Docs' learner default: strict (fewest false flags).
   */
  listeningContext: ThresholdSet;

  /** Word-level readout preset (step 14): strict | general | beginner. */
  wordLevel: WordThresholdSet;

  /** Streaming context for listen() (default c16_l64, 320ms chunks). */
  streamingContext: string;

  /**
   * Auto-reanchor enabled (Natlu: `enableAutoReanchor: true`). Keeps the
   * capsule on the correct word when the reciter repeats, self-corrects, or
   * jumps between ayahs.
   */
  enableAutoReanchor: boolean;

  /**
   * Early matching enabled (Natlu: `enableEarlyMatching: true`). Lets the live
   * capsule advance on high-confidence active phonemes *before* they settle.
   */
  enableEarlyMatching: boolean;

  /**
   * Stall threshold in milliseconds. If no new settled token arrives for this
   * long, the reanchor engine re-locks to the last settled word.
   * Natlu `app_state.dart`: `reanchorStallThreshold: 100`
   * (the code's value; the adjacent comment mentions a 50ms variant).
   */
  reanchorStallThresholdMs: number;

  /**
   * Minimum confidence for an *active* (non-settled) phoneme to be trusted for
   * live capsule motion. User requirement: strictly >= 0.75.
   */
  liveConfidenceFloor: number;

  /**
   * Look-ahead window for live matching, in words. Strictly the current word
   * plus the next one (window size 2) — never further, to forbid pre-emptive
   * forward jumps.
   */
  liveWindowWords: number;

  /**
   * endOnSilenceMs for a listen() take. SDK accepts 500..60000; the web
   * quickstart example uses 1500.
   */
  endOnSilenceMs: number;

  /** Heads to request for the calibrated tajweed check (engine doc: "ask for
   *  these five in the session options"). */
  scoringHeads: string[];

  /**
   * Which check statuses may show (engine doc "What may show"):
   *  validated   → always on
   *  experimental→ only when the app/learner opted in (optInExperimental)
   *  unverified  → only when opted in (optInUnverified)
   *  off         → never
   */
  optInExperimental: boolean;
  optInUnverified: boolean;

  /**
   * Recitation speed defaults. In v4 the madd *cuts* are read from
   * `model.calibration.madd.preset_cuts.<set>.<class>`; this block instead
   * carries Natlu's `RecitationSpeed` harakat counts used by
   * `instantiateTajweedRule` for display/metadata.
   */
  recitationSpeed: RecitationSpeed;
}

/** Mirrors Natlu's `rq.RecitationSpeed` fields used in instantiateTajweedRule. */
export interface RecitationSpeed {
  monfaselMaddHarakat: number;
  mottaselMaddHarakat: number;
  mottaselMaddPauseHarakat: number;
  aaredMaddHarakat: number;
  leenMaddHarakat: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  listeningContext: DEFAULT_THRESHOLD_SET, // 'balanced' (brief); docs learner-safe: 'strict'
  wordLevel: 'general',
  streamingContext: DEFAULT_STREAMING_CONTEXT, // c16_l64 → 320ms chunks
  enableAutoReanchor: true, // Natlu TrackerConfig.normal
  enableEarlyMatching: true, // Natlu TrackerConfig.normal
  reanchorStallThresholdMs: 100, // Natlu app_state.dart (code value)
  liveConfidenceFloor: 0.75, // brief: Strict Lip-Sync Rule
  liveWindowWords: 2, // brief: current word + next 1 word
  endOnSilenceMs: 1500, // web quickstart example; SDK range 500..60000
  scoringHeads: ['log_probs', 'inter1_log_probs', 'timing_log_probs', 'attr_qalqalah', 'gem'],
  optInExperimental: false, // docs: show experimental only as a choice
  optInUnverified: false, // docs: treat unverified like experimental
  recitationSpeed: {
    monfaselMaddHarakat: 4,
    mottaselMaddHarakat: 4,
    mottaselMaddPauseHarakat: 2,
    aaredMaddHarakat: 2,
    leenMaddHarakat: 2,
  },
};

/* ──────────────────────────────────────────────────────────────────────────
 * Tajweed rule instantiation — 1:1 with Natlu's
 * `HighlightingController.instantiateTajweedRule` (ruleId → rule class).
 *
 * Natlu's switch (highlighting_controller.dart, exact):
 *   case 1:  NormalMaddRule()
 *   case 2:  MonfaselMaddRule(speed.monfaselMaddHarakat)
 *   case 3:  MottaselMaddRule(speed.mottaselMaddHarakat)
 *   case 4:  MottaselMaddPauseRule(speed.mottaselMaddPauseHarakat)
 *   case 5:  AaredMaddRule(speed.aaredMaddHarakat)
 *   case 6:  LazemMaddRule()
 *   case 7:  LeenMaddRule(speed.leenMaddHarakat)
 *   case 9:  ShaddahRule()
 *   case 10: MushaddadGhunnahRule.withNames(nameAr, nameEn)
 *   default: MaddRule(name: LangName(ar,en), goldenLen: wRule.goldenLen)
 * ────────────────────────────────────────────────────────────────────────── */

export const TAJWEED_RULES: Record<number, { nameAr: string; nameEn: string; goldenLen?: number }> = {
  1: { nameAr: 'مدّ عادي', nameEn: 'Normal Madd', goldenLen: 2 },
  2: { nameAr: 'مدّ منفصل', nameEn: 'Munfasil Madd', goldenLen: 4 },
  3: { nameAr: 'مدّ متصل', nameEn: 'Muttasil Madd', goldenLen: 4 },
  4: { nameAr: 'مدّ متصل بالوقف', nameEn: 'Muttasil Madd (pause)', goldenLen: 2 },
  5: { nameAr: 'مدّ عارض للسكون', nameEn: "Aarid Madd (sukun)", goldenLen: 2 },
  6: { nameAr: 'مدّ لازم', nameEn: 'Lazim Madd', goldenLen: 6 },
  7: { nameAr: 'مدّ لين', nameEn: 'Leen Madd', goldenLen: 2 },
  9: { nameAr: 'شدّة', nameEn: 'Shaddah', goldenLen: 1 },
  10: { nameAr: 'غنّة مشدّدة', nameEn: 'Mushaddad Ghunnah', goldenLen: 1 },
};

/**
 * Instantiate a canonical TajweedRule from a dataset WordTajweedRule.
 * Exact port of Natlu's `instantiateTajweedRule(wRule, config)` — including
 * the per-rule harakat counts taken from `config.recitationSpeed` (the config
 * argument IS used in Natlu's switch, contrary to an earlier draft's comment).
 */
export function instantiateTajweedRule(
  wRule: { ruleId: number; nameAr: string; nameEn: string; goldenLen: number },
  config?: Pick<EngineConfig, 'recitationSpeed'>,
): TajweedRule {
  const speed = config?.recitationSpeed ?? DEFAULT_ENGINE_CONFIG.recitationSpeed;
  const named = (id: number): TajweedRule => ({
    ruleId: id,
    nameAr: TAJWEED_RULES[id]?.nameAr ?? wRule.nameAr,
    nameEn: TAJWEED_RULES[id]?.nameEn ?? wRule.nameEn,
    goldenLen: TAJWEED_RULES[id]?.goldenLen ?? wRule.goldenLen,
  });
  switch (wRule.ruleId) {
    case 1: // NormalMaddRule() — fixed natural madd
      return named(1);
    case 2: // MonfaselMaddRule(speed.monfaselMaddHarakat)
      return { ...named(2), goldenLen: speed.monfaselMaddHarakat };
    case 3: // MottaselMaddRule(speed.mottaselMaddHarakat)
      return { ...named(3), goldenLen: speed.mottaselMaddHarakat };
    case 4: // MottaselMaddPauseRule(speed.mottaselMaddPauseHarakat)
      return { ...named(4), goldenLen: speed.mottaselMaddPauseHarakat };
    case 5: // AaredMaddRule(speed.aaredMaddHarakat)
      return { ...named(5), goldenLen: speed.aaredMaddHarakat };
    case 6: // LazemMaddRule() — fixed 6
      return named(6);
    case 7: // LeenMaddRule(speed.leenMaddHarakat)
      return { ...named(7), goldenLen: speed.leenMaddHarakat };
    case 9: // ShaddahRule()
      return named(9);
    case 10: // MushaddadGhunnahRule.withNames(nameAr, nameEn) — uses dataset names
      return { ruleId: 10, nameAr: wRule.nameAr, nameEn: wRule.nameEn, goldenLen: 1 };
    default: // MaddRule(name: LangName(ar, en), goldenLen: wRule.goldenLen)
      return { ruleId: wRule.ruleId, nameAr: wRule.nameAr, nameEn: wRule.nameEn, goldenLen: wRule.goldenLen };
  }
}

/**
 * Hydrate a lightweight ReciterError into a complete model with canonical
 * Tajweed rule metadata + duration status. Exact port of Natlu's
 * `HighlightingController.hydrateRemoteError`:
 *
 *   if (e.expectedRule != null && e.durationStatus != null) return e;
 *   … for errorType == tajweed:
 *       rule   ← verse.wordRules[wordIndex] firstWhere(r.goldenLen ==
 *                e.expectedPh.length, orElse: rules.first) → instantiateTajweedRule
 *       durStatus ← underheld if expectedPh > predictedPh || predictedPh empty
 *                   overheld  if predictedPh > expectedPh
 *                   underheld otherwise (equal)
 */
export function hydrateReciterError(
  e: ReciterError,
  ctx?: {
    /** Natlu: verse.wordRules[wordIndex] — canonical rules of this word */
    wordRules?: { ruleId: number; nameAr: string; nameEn: string; goldenLen: number }[];
    config?: Pick<EngineConfig, 'recitationSpeed'>;
  },
): ReciterError {
  // Natlu early-return: already hydrated errors pass through untouched.
  if (e.expectedRule != null && e.durationStatus != null) return e;

  let rule = e.expectedRule;
  let durStatus = e.durationStatus;

  if (e.errorType === 'tajweed') {
    if (rule == null && ctx?.wordRules && ctx.wordRules.length > 0) {
      // firstWhere(goldenLen == expectedPh.length, orElse: first)
      const matched =
        ctx.wordRules.find((r) => r.goldenLen === e.expectedPh.length) ?? ctx.wordRules[0];
      rule = instantiateTajweedRule(matched, ctx.config);
    }
    if (durStatus == null) {
      if (e.expectedPh.length > e.predictedPh.length || e.predictedPh.length === 0) {
        durStatus = 'underheld';
      } else if (e.predictedPh.length > e.expectedPh.length) {
        durStatus = 'overheld';
      } else {
        durStatus = 'underheld';
      }
    }
  }

  return {
    errorType: e.errorType,
    speechErrorType: e.speechErrorType,
    durationStatus: durStatus,
    expectedPh: e.expectedPh,
    predictedPh: e.predictedPh,
    expectedRule: rule,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Build the session options the model.listen() call needs.
 * ────────────────────────────────────────────────────────────────────────── */

export function buildSessionOptions(
  config: EngineConfig,
  overrides?: Partial<TajweedSessionOptions>,
): TajweedSessionOptions {
  return {
    endOnSilenceMs: config.endOnSilenceMs,
    heads: [...config.scoringHeads],
    context: config.streamingContext,
    ...overrides,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Calibration / reference access helpers
 * ────────────────────────────────────────────────────────────────────────── */

export function getCalibration(model: TajweedModel): Calibration | null {
  return model.calibration ?? null;
}

export function getReference(model: TajweedModel): Reference | null {
  return model.reference ?? null;
}

/**
 * Resolve the active context key the loaded model runs in.
 * Engine doc: "name it in the session options, or read the `context` of the
 * client's diagnosis right before the take, since a new config can change it
 * later." — so: session-named context → diagnosed context → first context
 * key of the calibration → 'default'.
 */
export function resolveContext(model: TajweedModel, namedOrDiagnosed?: string): string {
  if (namedOrDiagnosed) return namedOrDiagnosed;
  const json = model.calibration?.json;
  if (json?.contexts && Object.keys(json.contexts).length > 0) {
    return Object.keys(json.contexts)[0];
  }
  return 'default';
}

/**
 * Validate a requested context against the LOADED model's own list.
 * Docs/concepts: "Read the list of contexts from the loaded model, never from
 * a fixed list." Falls back to the model's default when the requested one is
 * not present (a session on an unknown context is `invalid_argument`).
 */
export function resolveStreamingContext(model: TajweedModel, requested: string): string {
  const list = model.contexts;
  if (Array.isArray(list) && list.length > 0) {
    if (list.includes(requested)) return requested;
    if (list.includes(DEFAULT_STREAMING_CONTEXT)) return DEFAULT_STREAMING_CONTEXT;
    return list[0];
  }
  // Old builds without a contexts list: trust the documented default.
  return requested || DEFAULT_STREAMING_CONTEXT;
}

export { DEFAULT_ENGINE_CONFIG as default };
