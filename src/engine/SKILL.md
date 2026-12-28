---
name: quran-tracking-engine
description: Self-contained, framework-agnostic Quran speech tracking and calibrated Tajweed evaluation umbrella module (`src/engine/`). Drop this entire folder into any Web, React, Next.js, or Capacitor project to gain instant streaming word tracking, adaptive capsule pace estimation, software-muted mic streaming, bit-packed HighlightStore, cross-take MasteryTracker, WeakSpotQueue, calibrated CTC evaluation (`evaluateTake`), and verified acoustic precision telemetry.
---

# Portable Quran Speech & Tajweed Tracking Engine (`src/engine/`)

Everything needed to run on-device Quran recitation tracking, Hifdh memorization helpers, calibrated Tajweed feedback, and multi-take mastery persistence lives cleanly inside **`src/engine/`** with zero framework coupling (`@quran-lab/tajweedformer` is the only external package).

## Complete Folder & File Blueprint

```text
src/
└── engine/                         # <--- PORTABLE UMBRELLA MODULE (copy this folder!)
    ├── index.ts                    # Single public barrel exporting all APIs & contracts
    ├── QuranTrackingEngine.ts      # Stateful headless brain (useSyncExternalStore-compatible)
    ├── SKILL.md                    # Portable architecture & drop-in integration blueprint
    │
    ├── core/                       # SDK lifecycle, audio pump & phonetic references
    │   ├── types.ts                # Unified TypeScript contracts & Natlu bit-packers
    │   ├── config.ts               # Default thresholds, rule hydration & session builders
    │   ├── sessionConfig.ts        # Calibrated context selection, head resolution & status audit
    │   ├── modelManager.ts         # Singleton SDK client/model, RMS mic meter & software mute gate
    │   └── referenceManager.ts     # Ayah reference cache, background range pre-warmer & Reference adapter
    │
    ├── tracking/                   # Streaming live phonetic alignment & re-anchoring
    │   ├── liveAligner.ts          # Windowed DP aligner, Uthmani tokenizer & adaptive speech velocity estimator
    │   ├── alignmentEngine.ts      # Stateful live cursor & progress tracker
    │   ├── reanchorEngine.ts       # Hesitation, self-correction & mid-page jump auto-reanchor guard
    │   └── capsuleController.ts    # Optical glyph capsule geometry, line-wrap ghost & cross-page guards
    │
    ├── evaluation/                 # Whole-take calibrated judgment (Strict Quran Lab spec)
    │   ├── feedbackEngine.ts       # Double-precision CTC forward-backward + Viterbi spans (`evaluateTake`)
    │   ├── phoneticInspector.ts    # Viterbi frame-ms spans, Madd ratios & nats margin extractor
    │   ├── wordFeedback.ts         # Per-word localized feedback mapper + window slicer
    │   └── tajweedEvaluator.ts     # Clean OO wrapper over `evaluateTake` + `summarizeAyahFeedback`
    │
    ├── memory/                     # Cross-take continuity, O(1) highlights & Hifdh logic
    │   ├── highlightStore.ts       # Flat O(1) bit-packed coordinate highlight & error store
    │   ├── masteryTracker.ts       # Cross-take state preservation & prioritized WeakSpotQueue
    │   └── hifdh.ts                # Pure memorization reveal, pause prompt & session summary helpers
    │
    ├── localization/               # Localized labels & classical Tajweed rule citations
    │   ├── labelsAr.ts             # Arabic phoneme/rule labels, error strings & Arabic-Indic digits
    │   └── rulings.ts              # Verified Quran Lab rulings/citations JSONL loader
    │
    ├── fixtures/                   # Official calibration & test vectors
    └── *.test.ts                   # Automated node:test suites (official 29 vectors + engine tests)
```

---

## Core Architectural Rules & Guarantees

1. **Zero Judgment During Live Streaming**:
   While the reciter speaks, only `tracking/liveAligner.ts` maps streaming phonemes to Mushaf word positions and computes real-time speech pace (`estimatedTransitionMs` & `phonemesPerSec`). Calibrated errors never fire mid-chunk.
2. **Double-Precision Whole-Take Evaluation (`evaluateTake`)**:
   After `session.finish()` completes, `evaluation/feedbackEngine.ts` scores exact CTC forward-backward log-likelihood ratios and Viterbi `20ms` timing spans strictly using signed `model.calibration` thresholds. Zero text diffs, zero custom thresholds, zero LLMs.
3. **Calibrated Acoustic Precision (`phoneticInspector.ts`)**:
   Extracts exact Viterbi timing bounds (`wordStartMs..wordEndMs`), aligned phoneme counts, measured Madd harakat durations/ratios vs short-vowel medians, and calibration threshold margins — strictly omitting fabricated values if Viterbi spans collapse (`-1`).
4. **Cross-Take Continuity (`MasteryTracker` + `HighlightStore`)**:
   Sequential takes and mid-ayah *"Retry from word N"* preserve previously mastered ayahs and earlier words before `N`, clearing only the forward range while maintaining a deduplicated priority `WeakSpotQueue`.
5. **Software Mute Gate (`modelManager.ts`)**:
   Calling `engine.setVerseAudioPlaying(true)` immediately zeroes microphone PCM energy and skips `session.push(block)` so speaker playback never corrupts live alignment.

---

## Copying `src/engine/` Into Any New Project

### 1. Copy & Install
Copy `src/engine/` into your target repo's `src/engine/` folder and ensure `@quran-lab/tajweedformer` (`>= 4.1.2`) and `VITE_QURANLAB_KEY` (or passing `key` directly) are configured. Copy `public/data/quranlab/` if using `rulings.ts`.

### 2. Framework-Agnostic TypeScript Usage
```ts
import { QuranTrackingEngine } from './engine';

const engine = new QuranTrackingEngine({
  key: 'qlk_v1_your_key',
  preset: 'strict',
  contextMode: 'accurate',
  onEnergy: (rms01) => updateOrbGlow(rms01),
});

const unsubscribe = engine.subscribe(() => {
  const snap = engine.getSnapshot();
  renderWordCursor(snap.tracking?.activeWordKey);
  renderMasteryQueue(snap.masterySummary.weakSpots);
});

await engine.ensureReady();
await engine.startMic(1, 1, verses);
// Later on stop button:
await engine.stop();
```

### 3. React 18/19 One-File Binding
Wrap `QuranTrackingEngine` with `useSyncExternalStore(engine.subscribe, engine.getSnapshot)` inside a thin hook (~150 lines) like `src/hooks/useTajweedSession.ts` — keep all audio, calibration, and word-memory logic inside `src/engine/`!
