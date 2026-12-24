/**
 * Types for the documented Quran Lab TajweedFormer feedback engine.
 * Implements the exact specification of https://sdk.quranlab.ai/docs/engine
 */

export type CheckStatus = 'validated' | 'experimental' | 'unverified' | 'off';

export type SiteClass =
  | 'vowel_sub'
  | 'vowel_del'
  | 'vowel_ins'
  | 'short_to_long'
  | 'long_to_short'
  | 'cons_sub'
  | 'cons_del'
  | 'insertion';

export type SitePreset = 'strict' | 'balanced' | 'sensitive' | 'very_sensitive';
export type MaddPreset = 'strict' | 'balanced';
export type WordPreset = 'strict' | 'general' | 'beginner';
export type MaddClass = 'fixed2' | 'muttasil' | 'free' | 'lazim';

export interface HeadTensor {
  frames: number;
  classes: number;
  values: Float32Array | Float64Array;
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
}

export interface EngineInput {
  /** Expected unit IDs as returned by model.reference.units(), including word bar (id 1). */
  units: number[];
  /** Word index of each unit in `units`. */
  words: number[];
  /** Long vowels with lengthening rules, indexed by position in path P (without word bars). */
  lengthening: LengtheningEntry[];
  /** Expected geminate letter positions in path P (without word bars). */
  geminate: number[];
}

export interface CalibrationFusion {
  heads?: string[];
  a: Record<string, number>;
  clip: [number, number];
}

export interface CalibrationSiteBlock {
  status: CheckStatus;
  thresholds: Record<string, number>;
}

export interface CalibrationMaddCut {
  '2|4': number;
  '4|6': number;
  status?: CheckStatus;
}

export interface CalibrationMaddBlock {
  status: CheckStatus;
  min_short_vowels: number;
  cuts: Record<string, CalibrationMaddCut>;
  preset_cuts?: Record<string, Record<string, CalibrationMaddCut>>;
}

export interface CalibrationScalarCheck {
  status: CheckStatus;
  tau: number;
  preset_tau?: Record<string, number>;
}

export interface CalibrationWordBlock {
  status: CheckStatus;
  floor: number;
  presets: Record<string, { tau: number }>;
}

export interface CalibrationContext {
  fusion: CalibrationFusion;
  sites: Record<string, CalibrationSiteBlock>;
  madd: CalibrationMaddBlock;
  qalqalah: CalibrationScalarCheck;
  gemination: CalibrationScalarCheck;
  word?: CalibrationWordBlock;
}

export interface CalibrationData {
  default_context: string;
  classes: string[];
  contexts: Record<string, CalibrationContext>;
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

export interface MaddResult {
  short_vowel_median_frames: number | null;
  items: MaddItemResult[];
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
  madd: MaddResult;
  qalqalah: QalqalahResult[];
  gemination: GeminationResult[];
  must_flag: Record<string, [number, SiteClass][]>;
}

export interface EngineOptions {
  /** Checks explicitly opted into beyond `validated` (e.g. ['vowel_sub', 'madd']). */
  optIn?: string[];
  /** Optional token name lookup from model.tokens.name(id) for readable labels. */
  tokenName?: (id: number) => string;
  /** Presets to compute flags for. Defaults to all published sets. */
  sitePresets?: SitePreset[];
  maddPresets?: MaddPreset[];
  wordPresets?: WordPreset[];
}
