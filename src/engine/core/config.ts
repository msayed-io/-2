/**
 * core/config.ts — Optimal engine configuration & rule metadata hydration.
 */

import type {
  ReciterError,
  TajweedModel,
  TajweedRule,
  TajweedSessionOptions,
  ThresholdSet,
  WordThresholdSet,
} from './types';

export interface EngineConfig {
  listeningContext: ThresholdSet;
  wordLevel: WordThresholdSet;
  streamingContext: string;
  enableAutoReanchor: boolean;
  enableEarlyMatching: boolean;
  reanchorStallThresholdMs: number;
  liveConfidenceFloor: number;
  liveWindowWords: number;
  endOnSilenceMs: number;
  scoringHeads: string[];
  optInExperimental: boolean;
  optInUnverified: boolean;
  recitationSpeed: RecitationSpeed;
}

export interface RecitationSpeed {
  monfaselMaddHarakat: number;
  mottaselMaddHarakat: number;
  mottaselMaddPauseHarakat: number;
  aaredMaddHarakat: number;
  leenMaddHarakat: number;
}

export const THRESHOLD_SETS: readonly ThresholdSet[] = [
  'strict',
  'balanced',
  'sensitive',
  'very_sensitive',
];

export const DEFAULT_THRESHOLD_SET: ThresholdSet = 'strict';
export const DEFAULT_STREAMING_CONTEXT = 'c16_l64';

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  listeningContext: DEFAULT_THRESHOLD_SET,
  wordLevel: 'general',
  streamingContext: DEFAULT_STREAMING_CONTEXT,
  enableAutoReanchor: true,
  enableEarlyMatching: true,
  reanchorStallThresholdMs: 100,
  liveConfidenceFloor: 0.75,
  liveWindowWords: 2,
  endOnSilenceMs: 1500,
  scoringHeads: ['log_probs', 'inter1_log_probs', 'timing_log_probs', 'attr_qalqalah', 'gem'],
  optInExperimental: false,
  optInUnverified: true,
  recitationSpeed: {
    monfaselMaddHarakat: 4,
    mottaselMaddHarakat: 4,
    mottaselMaddPauseHarakat: 2,
    aaredMaddHarakat: 2,
    leenMaddHarakat: 2,
  },
};

export const TAJWEED_RULES: Record<number, { nameAr: string; nameEn: string; goldenLen?: number }> = {
  1: { nameAr: 'مدّ عادي', nameEn: 'Normal Madd', goldenLen: 2 },
  2: { nameAr: 'مدّ منفصل', nameEn: 'Munfasil Madd', goldenLen: 4 },
  3: { nameAr: 'مدّ متصل', nameEn: 'Muttasil Madd', goldenLen: 4 },
  4: { nameAr: 'مدّ متصل بالوقف', nameEn: 'Muttasil Madd (pause)', goldenLen: 2 },
  5: { nameAr: 'مدّ عارض للسكون', nameEn: 'Aarid Madd (sukun)', goldenLen: 2 },
  6: { nameAr: 'مدّ لازم', nameEn: 'Lazim Madd', goldenLen: 6 },
  7: { nameAr: 'مدّ لين', nameEn: 'Leen Madd', goldenLen: 2 },
  9: { nameAr: 'شدّة', nameEn: 'Shaddah', goldenLen: 1 },
  10: { nameAr: 'غنّة مشدّدة', nameEn: 'Mushaddad Ghunnah', goldenLen: 1 },
};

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
    case 1:
      return named(1);
    case 2:
      return { ...named(2), goldenLen: speed.monfaselMaddHarakat };
    case 3:
      return { ...named(3), goldenLen: speed.mottaselMaddHarakat };
    case 4:
      return { ...named(4), goldenLen: speed.mottaselMaddPauseHarakat };
    case 5:
      return { ...named(5), goldenLen: speed.aaredMaddHarakat };
    case 6:
      return named(6);
    case 7:
      return { ...named(7), goldenLen: speed.leenMaddHarakat };
    case 9:
      return named(9);
    case 10:
      return { ruleId: 10, nameAr: wRule.nameAr, nameEn: wRule.nameEn, goldenLen: 1 };
    default:
      return {
        ruleId: wRule.ruleId,
        nameAr: wRule.nameAr,
        nameEn: wRule.nameEn,
        goldenLen: wRule.goldenLen,
      };
  }
}

export function hydrateReciterError(
  e: ReciterError,
  ctx?: {
    wordRules?: { ruleId: number; nameAr: string; nameEn: string; goldenLen: number }[];
    config?: Pick<EngineConfig, 'recitationSpeed'>;
  },
): ReciterError {
  if (e.expectedRule != null && e.durationStatus != null) return e;

  let rule = e.expectedRule;
  let durStatus = e.durationStatus;

  if (e.errorType === 'tajweed') {
    if (rule == null && ctx?.wordRules && ctx.wordRules.length > 0) {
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

export function resolveStreamingContext(model: TajweedModel, requested: string): string {
  const list = model.contexts;
  if (Array.isArray(list) && list.length > 0) {
    if (list.includes(requested)) return requested;
    if (list.includes(DEFAULT_STREAMING_CONTEXT)) return DEFAULT_STREAMING_CONTEXT;
    return list[0];
  }
  return requested || DEFAULT_STREAMING_CONTEXT;
}
