/**
 * tracking/alignmentEngine.ts — High-level stateful phoneme alignment wrapper
 * over `liveAligner` with strict settled/pending separation and reference provider.
 */

import type { EngineConfig } from '../core/config';
import {
  isWordBar,
  type ReferenceUnits,
  type TajweedDecoded,
  type TajweedToken,
  type WordProgress,
} from '../core/types';
import {
  alignStreamingTake,
  buildPhonemeTimeline,
  createInitialAlignState,
  type LiveAlignState,
  type PhonemeTimeline,
} from './liveAligner';

export type ReferenceProvider = (
  surah: number,
  ayah: number,
) => Promise<ReferenceUnits> | ReferenceUnits;

export interface AlignmentState {
  surah: number;
  ayah: number;
  currentWord: number;
  settledWord: number;
  matchedInWord: number;
  visualWord: number;
  progress: number;
  wordStartMs: number;
  wordEndMs: number;
  live: boolean;
  ayahDone: boolean;
  lastSettledAtMs: number;
  lastProgressAtMs: number;
  phonemesPerSec: number | null;
  estimatedTransitionMs: number;
}

export class AlignmentEngine {
  private readonly config: EngineConfig;
  private readonly refProvider: ReferenceProvider;

  private _surah = 0;
  private _ayah = 0;
  private _perWordUnits: number[][] = [];
  private _timeline: PhonemeTimeline | null = null;
  private _alignState: LiveAlignState | null = null;
  private _lastSettledAtMs = now();
  private _lastProgressAtMs = now();
  private _lastSettledCount = 0;
  private _lastEmittedWord = -1;

  private _onWordChange?: (surah: number, ayah: number, wordIndex: number) => void;
  private _onWordProgress?: (p: WordProgress) => void;
  private _onAyahSettled?: (surah: number, ayah: number) => void;
  onStall?: (engine: AlignmentEngine) => void;

  constructor(config: EngineConfig, refProvider: ReferenceProvider) {
    this.config = config;
    this.refProvider = refProvider;
  }

  setHandlers(handlers: {
    onWordChange?: (surah: number, ayah: number, wordIndex: number) => void;
    onWordProgress?: (p: WordProgress) => void;
    onAyahSettled?: (surah: number, ayah: number) => void;
  }): void {
    this._onWordChange = handlers.onWordChange;
    this._onWordProgress = handlers.onWordProgress;
    this._onAyahSettled = handlers.onAyahSettled;
  }

  get state(): AlignmentState {
    const st = this._alignState;
    const currentWord = st?.activeWordIndex ?? 0;
    const committedValues = Object.values(st?.committedWords ?? {});
    const settledWord =
      committedValues.length > 0
        ? Math.max(...committedValues.map((c) => c.wordIndex))
        : -1;
    const expectedLen = this._perWordUnits[currentWord]?.length ?? 1;
    const progress = st?.subwordProgress ?? 0;
    return {
      surah: this._surah,
      ayah: st?.activeAyah ?? this._ayah,
      currentWord,
      settledWord,
      matchedInWord: Math.round(progress * expectedLen),
      visualWord: currentWord,
      progress,
      wordStartMs: st?.activeWordStartMs ?? 0,
      wordEndMs: st?.activeWordLastMs ?? 0,
      live: progress > 0 && progress < 1,
      ayahDone: Boolean(
        this._perWordUnits.length > 0 &&
          committedValues.some((c) => c.wordIndex >= this._perWordUnits.length - 1),
      ),
      lastSettledAtMs: this._lastSettledAtMs,
      lastProgressAtMs: this._lastProgressAtMs,
      phonemesPerSec: st?.phonemesPerSec ?? null,
      estimatedTransitionMs: st?.estimatedTransitionMs ?? 115,
    };
  }

  get currentWord(): number {
    return this._alignState?.activeWordIndex ?? 0;
  }

  get wordCount(): number {
    return this._perWordUnits.length;
  }

  expectedUnitsOfWord(wordIndex: number): readonly number[] {
    return this._perWordUnits[wordIndex] ?? [];
  }

  async loadAyah(surah: number, ayah: number, startWordIndex = 0): Promise<void> {
    const ref = await this.refProvider(surah, ayah);
    this._surah = surah;
    this._ayah = ayah;
    this._perWordUnits = splitWords(ref.units, ref.wordOfUnit);
    this._timeline = buildPhonemeTimeline([
      {
        ayah,
        words: this._perWordUnits.map((units, index) => ({ index, units })),
      },
    ]);
    this._alignState = createInitialAlignState(this._timeline, ayah, startWordIndex);
    this._lastSettledCount = 0;
    this._lastEmittedWord = -1;
    this._lastSettledAtMs = now();
    this._lastProgressAtMs = now();
    this._emitWordChange();
    this._emitProgress(false);
  }

  startNewTake(): void {
    this._lastSettledCount = 0;
    if (this._timeline) {
      this._alignState = createInitialAlignState(this._timeline, this._ayah, 0);
    }
  }

  reanchorTo(wordIndex: number): void {
    if (!this._timeline) return;
    const clamped = Math.max(0, Math.min(wordIndex, Math.max(0, this._perWordUnits.length - 1)));
    this._alignState = createInitialAlignState(this._timeline, this._ayah, clamped);
    this._lastProgressAtMs = now();
    this._emitWordChange();
    this._emitProgress(false);
  }

  ingestChunk(decoded: TajweedDecoded): LiveAlignState | null {
    if (!this._timeline || !this._alignState) return null;
    const prevAyahDone = this.state.ayahDone;
    const next = alignStreamingTake(
      this._timeline,
      this._alignState,
      decoded.tokens,
      decoded.settled,
      { isFinal: decoded.isFinal },
    );
    this._alignState = next;
    const ts = now();
    if (decoded.settled > this._lastSettledCount) {
      this._lastSettledCount = decoded.settled;
      this._lastSettledAtMs = ts;
      this._lastProgressAtMs = ts;
    } else if (next.activeWordIndex !== this._lastEmittedWord) {
      this._lastProgressAtMs = ts;
    }

    this._emitWordChange();
    this._emitProgress(true);
    if (!prevAyahDone && this.state.ayahDone) {
      this._onAyahSettled?.(this._surah, this._ayah);
    }
    if (
      this.config.enableAutoReanchor &&
      ts - this._lastSettledAtMs > this.config.reanchorStallThresholdMs &&
      next.subwordProgress > 0 &&
      next.subwordProgress < 1
    ) {
      this.onStall?.(this);
    }
    return next;
  }

  private _emitWordChange(): void {
    const w = this.currentWord;
    if (w !== this._lastEmittedWord) {
      this._lastEmittedWord = w;
      this._onWordChange?.(this._surah, this.state.ayah, w);
    }
  }

  private _emitProgress(live: boolean): void {
    const st = this.state;
    this._onWordProgress?.({
      surah: st.surah,
      ayah: st.ayah,
      wordIndex: st.visualWord,
      progress: st.progress,
      startMs: st.wordStartMs,
      endMs: st.wordEndMs,
      live,
    });
  }
}

export function splitWords(units: number[], wordOfUnit?: number[]): number[][] {
  const words: number[][] = [];
  if (Array.isArray(wordOfUnit) && wordOfUnit.length === units.length && !units.includes(1)) {
    for (let i = 0; i < units.length; i++) {
      const w = wordOfUnit[i];
      (words[w] ??= []).push(units[i]);
    }
    return words.map((w) => w ?? []);
  }
  let cur: number[] = [];
  for (const u of units) {
    if (isWordBar(u)) {
      if (cur.length > 0) words.push(cur);
      cur = [];
    } else if (u !== 0) {
      cur.push(u);
    }
  }
  if (cur.length > 0) words.push(cur);
  return words;
}

export function isRegressionToken(
  tokens: TajweedToken[],
  settled: number,
  currentWordFirstUnit: number | null,
): boolean {
  if (settled >= tokens.length) return false;
  const head = tokens[settled];
  if (isWordBar(head.id) || head.id === 0) return false;
  return currentWordFirstUnit != null && head.id !== currentWordFirstUnit;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
