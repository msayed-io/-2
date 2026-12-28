/**
 * src/engine/index.ts — Unified Portable Public API for Murattal Speech & Tajweed Engine.
 *
 * Self-contained umbrella directory:
 *  - `core/`          — Types, config, SDK/mic lifecycle (with software mute), reference cache
 *  - `tracking/`      — Streaming phoneme alignment, velocity estimation, auto-reanchor
 *  - `evaluation/`    — Calibrated CTC engine (`evaluateTake`), acoustic precision telemetry, feedback mapper
 *  - `memory/`        — Bit-packed `HighlightStore`, cross-take `MasteryTracker`, Hifdh helpers
 *  - `localization/`  — Arabic labels & verified classical rulings catalog
 *  - `QuranTrackingEngine` — Framework-agnostic orchestrator class
 */

export * from './core/types';
export * from './core/config';
export * from './core/sessionConfig';
export * from './core/modelManager';
export * from './core/referenceManager';

export * from './tracking/liveAligner';
export * from './tracking/alignmentEngine';
export * from './tracking/reanchorEngine';
export * from './tracking/capsuleController';

export * from './evaluation/feedbackEngine';
export * from './evaluation/phoneticInspector';
export * from './evaluation/wordFeedback';
export * from './evaluation/tajweedEvaluator';

export * from './memory/highlightStore';
export * from './memory/masteryTracker';
export * from './memory/hifdh';

export * from './localization/labelsAr';
export * from './localization/rulings';

export {
  QuranTrackingEngine,
  type QuranTrackingEngineOptions,
  type TrackingEnginePreferences,
  type TrackingEngineSnapshot,
} from './QuranTrackingEngine';
