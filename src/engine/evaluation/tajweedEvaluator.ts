/**
 * evaluation/tajweedEvaluator.ts — Slim calibrated evaluator adapter delegating
 * strictly to `evaluateTake` + `summarizeAyahFeedback`.
 */

import { readCalibrationContext, collectOptInChecks, summarizeCalibrationStatuses } from '../core/sessionConfig';
import { buildEngineInputFromReference } from '../core/referenceManager';
import { evaluateTake } from './feedbackEngine';
import { extractEngineHeadsWindow, summarizeAyahFeedback } from './wordFeedback';
import {
  WordStatus,
  type AyahFeedbackSummary,
  type CalibrationData,
  type EngineResult,
  type SitePreset,
  type TajweedHeads,
  type TajweedModel,
  type TajweedReferenceWord,
} from '../core/types';

export interface EvaluatorTakeInput {
  model: TajweedModel;
  heads: TajweedHeads;
  ayah: number;
  refUnits: { units: number[]; words: number[] };
  refWords: TajweedReferenceWord[];
  displayWordCount: number;
  contextName: string;
  preset: SitePreset;
  includeUnverified?: boolean;
  includeExperimentalTajweed?: boolean;
  isCompleteAyah?: boolean;
  startWordIndex?: number;
  skipFinalWordWasl?: boolean;
  windowMs?: { startMs: number; endMs: number; exact?: boolean };
  riwaya?: string;
}

export interface EvaluatedAyahTake {
  heardOnly: boolean;
  heardOnlyReason?: 'no_calibration' | 'no_reference' | 'other_riwaya' | 'missing_heads';
  result?: EngineResult;
  summary?: AyahFeedbackSummary;
  wordStatuses: Array<{ wordIndex: number; status: WordStatus }>;
}

export class TajweedEvaluator {
  static readonly DISCLAIMER_AR =
    'التقييم التجويدي التلقائي قد يخطئ، ولا يغني عن الشيخ المتقن.';
  static readonly DISCLAIMER_EN =
    'Automatic tajweed feedback can be wrong. It does not replace a qualified teacher.';

  evaluateAyah(params: EvaluatorTakeInput): EvaluatedAyahTake {
    const { model, heads, ayah, refUnits, refWords, displayWordCount, contextName, preset } = params;

    if ((params.riwaya ?? 'hafs').toLowerCase() !== 'hafs') {
      return { heardOnly: true, heardOnlyReason: 'other_riwaya', wordStatuses: [] };
    }
    if (!model.calibration) {
      return { heardOnly: true, heardOnlyReason: 'no_calibration', wordStatuses: [] };
    }
    if (!refWords.length) {
      return { heardOnly: true, heardOnlyReason: 'no_reference', wordStatuses: [] };
    }

    const engHeads = extractEngineHeadsWindow(heads, params.windowMs);
    if (!engHeads || engHeads.log_probs.frames < 1) {
      return { heardOnly: true, heardOnlyReason: 'missing_heads', wordStatuses: [] };
    }

    const calData = model.calibration.json as unknown as CalibrationData;
    const resolved = readCalibrationContext(calData, contextName);
    if (!resolved) {
      return { heardOnly: true, heardOnlyReason: 'no_calibration', wordStatuses: [] };
    }

    const optIn = collectOptInChecks(resolved.context, Boolean(params.includeUnverified), {
      includeExperimentalTajweed: Boolean(params.includeExperimentalTajweed),
    });
    const calibrationStatus = summarizeCalibrationStatuses(resolved.context);
    const consOmissionChecked =
      optIn.includes('cons_del') ||
      optIn.includes('cons_sub') ||
      calibrationStatus.sites.cons_del === 'validated' ||
      calibrationStatus.sites.cons_sub === 'validated';

    const input = buildEngineInputFromReference(refUnits, refWords);
    const result = evaluateTake(engHeads, calData, resolved.contextName, input, {
      optIn,
      tokenName: (id) => model.tokens.name(id) ?? String(id),
    });

    const summary = summarizeAyahFeedback({
      ayah,
      refWordCount: refWords.length,
      displayWordCount,
      result,
      preset,
      calibrationStatus,
      calibrationContext: resolved.context,
      tokenName: (id) => model.tokens.name(id) ?? null,
      refWordUnitCounts: refWords.map((w) => w.units.length),
      isCompleteAyah: params.isCompleteAyah ?? true,
      startWordIndex: params.startWordIndex ?? 0,
      skipFinalWordWasl: params.skipFinalWordWasl ?? false,
      consOmissionChecked,
    });

    const wordStatuses = Object.values(summary.words).map((w) => ({
      wordIndex: w.displayWordIndex,
      status:
        w.status === 'matched'
          ? WordStatus.Green
          : w.status === 'warning'
            ? WordStatus.Yellow
            : WordStatus.Red,
    }));

    return {
      heardOnly: false,
      result,
      summary,
      wordStatuses,
    };
  }
}
