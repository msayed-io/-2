/**
 * index.ts — Public surface of the Quran Tracking Engine.
 *
 * Usage (web / Capacitor):
 *   import { QuranTrackingEngine } from './engine';
 *   const engine = new QuranTrackingEngine({ key: 'qlk_v1_…', onWordChange, … });
 *   const teardown = engine.init();            // page load: background prewarm
 *   micButton.onclick = () => engine.isRecording
 *     ? engine.stopRecitation()                // finish + calibrated check
 *     : engine.startRecitation(surah, ayah);   // instant when warm
 */

export * from './types';
export * from './config';
export { TajweedModelManager, augmentSessionError, errorMessage } from './modelManager';
export type { ModelManagerOptions, EngineError } from './modelManager';
export { AlignmentEngine, splitWords } from './alignmentEngine';
export type { AlignmentState, ReferenceProvider } from './alignmentEngine';
export { ReanchorEngine, isRegression } from './reanchorEngine';
export type { ReanchorEvents, ReanchorReason } from './reanchorEngine';
export {
  TajweedEvaluator,
  CalibrationReader,
  statusAllows,
  maddClassFromRuleIds,
  maddCountFromRatio,
  medianMean,
} from './tajweedEvaluator';
export type {
  EvaluatorDeps,
  SiteFlag,
  SiteClass,
  WordVerdict,
  MaddItem,
  TakeEvaluation,
} from './tajweedEvaluator';
export { HighlightStore, catchUpAyahs } from './highlightStore';
export {
  QuranTrackingEngine,
  QuranTrackingEngine as default,
} from './QuranTrackingEngine';
export type { QuranTrackingEngineOptions } from './QuranTrackingEngine';
