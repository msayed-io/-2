/**
 * Pure session & context selection helpers for @quran-lab/tajweedformer 4.x.
 *
 * Ensures every take runs on the fastest calibrated context available (e.g. c16_l64
 * at 160 ms chunkMs), requests the `conf` head when available for noise filtering,
 * and reads check statuses exclusively from the loaded `model.calibration`.
 */

import type { CalibrationContext, CalibrationData } from './types';

export const CORE_ENGINE_HEADS = [
  'log_probs',
  'inter1_log_probs',
  'timing_log_probs',
  'attr_qalqalah',
  'gem',
] as const;

export const OPTIONAL_CONF_HEAD = 'conf' as const;

/** Minimum token confidence from `conf` head used only to ignore live breath/noise blips. */
export const MIN_LIVE_TOKEN_CONFIDENCE = 0.65;

export interface SelectedContextInfo {
  context: string;
  chunkMs: number;
  isFastest: boolean;
  calibrated: boolean;
}

/**
 * Selects the lowest-latency context from `availableContexts` (lowest `chunkMs`),
 * strongly preferring contexts that have an exact entry in `calibrationContexts` so
 * post-take evaluation always uses the exact calibration fitted for that context.
 */
export function selectFastestContext(params: {
  availableContexts: readonly string[];
  defaultContext: string;
  chunkMs: (context: string) => number;
  calibrationContexts?: readonly string[] | null;
}): SelectedContextInfo {
  const { availableContexts, defaultContext, chunkMs, calibrationContexts } = params;

  const uniqueContexts = Array.from(
    new Set(
      (availableContexts.length > 0 ? availableContexts : [defaultContext]).filter(Boolean),
    ),
  );

  if (uniqueContexts.length === 0) {
    return {
      context: defaultContext,
      chunkMs: safeChunkMs(chunkMs, defaultContext),
      isFastest: true,
      calibrated: false,
    };
  }

  const calSet =
    calibrationContexts && calibrationContexts.length > 0
      ? new Set(calibrationContexts)
      : null;

  const calibratedPool = calSet
    ? uniqueContexts.filter((c) => calSet.has(c))
    : [];

  const pool = calibratedPool.length > 0 ? calibratedPool : uniqueContexts;

  const ranked = pool
    .map((name) => ({
      name,
      ms: safeChunkMs(chunkMs, name),
      isPreferred160: name === 'c16_l64',
      isDefault: name === defaultContext,
    }))
    .sort((a, b) => {
      if (a.ms !== b.ms) return a.ms - b.ms;
      if (a.isPreferred160 !== b.isPreferred160) return a.isPreferred160 ? -1 : 1;
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  const best = ranked[0];
  const absoluteFastestMs = Math.min(
    ...uniqueContexts.map((c) => safeChunkMs(chunkMs, c)),
  );

  return {
    context: best.name,
    chunkMs: best.ms,
    isFastest: best.ms <= absoluteFastestMs,
    calibrated: calSet ? calSet.has(best.name) : false,
  };
}

export type StreamingContextMode = 'accurate' | 'fast';

/**
 * Selects the best calibrated streaming context for the chosen mode:
 * - 'accurate' (default): prefers `calibrationDefaultContext` (e.g. c16_l128) or
 *   `defaultContext` present in `calibrationContexts`, yielding longer acoustic
 *   left-context for lower false-positive rates on Madd, Qalqalah, and Harakat.
 * - 'fast': delegates to `selectFastestContext` for minimum chunk latency.
 */
export function selectOptimalContext(params: {
  mode: StreamingContextMode;
  availableContexts: readonly string[];
  defaultContext: string;
  calibrationDefaultContext?: string | null;
  chunkMs: (context: string) => number;
  calibrationContexts?: readonly string[] | null;
}): SelectedContextInfo {
  const {
    mode,
    availableContexts,
    defaultContext,
    calibrationDefaultContext,
    chunkMs,
    calibrationContexts,
  } = params;

  if (mode === 'fast') {
    return selectFastestContext({
      availableContexts,
      defaultContext,
      chunkMs,
      calibrationContexts,
    });
  }

  const availSet = new Set(availableContexts);
  const calSet =
    calibrationContexts && calibrationContexts.length > 0
      ? new Set(calibrationContexts)
      : null;

  const isEligible = (name: string | null | undefined): name is string =>
    Boolean(name && availSet.has(name) && (!calSet || calSet.has(name)));

  const candidates = [
    calibrationDefaultContext,
    defaultContext,
    'c16_l128',
    'c16_l256',
    'c16_l64',
    'c24_l256',
  ];

  for (const cand of candidates) {
    if (isEligible(cand)) {
      const ms = safeChunkMs(chunkMs, cand);
      const absoluteFastestMs = Math.min(
        ...Array.from(availSet).map((c) => safeChunkMs(chunkMs, c)),
      );
      return {
        context: cand,
        chunkMs: ms,
        isFastest: ms <= absoluteFastestMs,
        calibrated: calSet ? calSet.has(cand) : false,
      };
    }
  }

  return selectFastestContext({
    availableContexts,
    defaultContext,
    chunkMs,
    calibrationContexts,
  });
}

function safeChunkMs(fn: (ctx: string) => number, ctx: string): number {
  try {
    const val = fn(ctx);
    return Number.isFinite(val) && val > 0 ? val : 320;
  } catch {
    return 320;
  }
}

/**
 * Resolves the exact list of heads to request for a session.
 * Always includes the five required engine heads and adds `conf` when declared by the model
 * so streaming tokens carry real 0..1 confidence values.
 */
export function resolveSessionHeads(
  declaredHeadNames?: readonly string[] | null,
): string[] {
  const result: string[] = [...CORE_ENGINE_HEADS];
  if (!declaredHeadNames || declaredHeadNames.length === 0) {
    result.push(OPTIONAL_CONF_HEAD);
    return result;
  }
  const available = new Set(declaredHeadNames);
  if (available.has(OPTIONAL_CONF_HEAD) && !result.includes(OPTIONAL_CONF_HEAD)) {
    result.push(OPTIONAL_CONF_HEAD);
  }
  return result.filter((name) => available.has(name));
}

export interface CalibrationStatusSummary {
  sites: Record<string, string>;
  madd: string;
  qalqalah: string;
  gemination: string;
  word?: string;
}

/**
 * Reads check statuses strictly from `model.calibration.json` for `contextName`.
 * Returns `null` if calibration or the context entry is missing.
 */
export function readCalibrationContext(
  calibration: CalibrationData | null | undefined,
  preferredContext: string,
): { contextName: string; context: CalibrationContext } | null {
  if (!calibration || !calibration.contexts) return null;
  if (calibration.contexts[preferredContext]) {
    return {
      contextName: preferredContext,
      context: calibration.contexts[preferredContext],
    };
  }
  if (calibration.default_context && calibration.contexts[calibration.default_context]) {
    return {
      contextName: calibration.default_context,
      context: calibration.contexts[calibration.default_context],
    };
  }
  return null;
}

export function summarizeCalibrationStatuses(
  ctx: CalibrationContext,
): CalibrationStatusSummary {
  const sites: Record<string, string> = {};
  for (const [cls, block] of Object.entries(ctx.sites)) {
    sites[cls] = block.status;
  }
  const summary: CalibrationStatusSummary = {
    sites,
    madd: ctx.madd.status,
    qalqalah: ctx.qalqalah.status,
    gemination: ctx.gemination.status,
  };
  if (ctx.word) {
    summary.word = ctx.word.status;
  }
  return summary;
}

export function collectOptInChecks(
  ctx: CalibrationContext,
  includeUnverified: boolean,
  options?: { includeExperimentalTajweed?: boolean },
): string[] {
  if (!includeUnverified) return [];
  const includeExpTajweed = options?.includeExperimentalTajweed ?? true;
  const optIn: string[] = [];
  for (const [cls, block] of Object.entries(ctx.sites)) {
    if (block?.status === 'unverified' || block?.status === 'experimental') {
      optIn.push(cls);
    }
  }
  if (includeExpTajweed) {
    if (ctx.madd.status === 'unverified' || ctx.madd.status === 'experimental') {
      optIn.push('madd');
    }
    if (ctx.qalqalah.status === 'unverified' || ctx.qalqalah.status === 'experimental') {
      optIn.push('qalqalah');
    }
    if (ctx.gemination.status === 'unverified' || ctx.gemination.status === 'experimental') {
      optIn.push('gemination');
    }
    if (ctx.word && (ctx.word.status === 'unverified' || ctx.word.status === 'experimental')) {
      optIn.push('word');
    }
  }
  return optIn;
}

export type EngineReadinessPhase = 'loading' | 'ready' | 'listening' | 'processing' | 'error';

export function formatReadinessLabelAr(phase: EngineReadinessPhase): string {
  switch (phase) {
    case 'loading':
      return 'جارٍ التهيئة';
    case 'ready':
      return 'جاهز';
    case 'listening':
      return 'يستمع';
    case 'processing':
      return 'يعالج';
    case 'error':
      return 'غير جاهز';
  }
}
