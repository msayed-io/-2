/**
 * tracking/reanchorEngine.ts — Natlu retarget window guard & hesitation / self-correction policy.
 */

import type { EngineConfig } from '../core/config';
import { isBlank, isWordBar, type TajweedDecoded, type TajweedToken } from '../core/types';
import type { AlignmentEngine } from './alignmentEngine';

export interface ReanchorEvents {
  onAyahComplete?: (surah: number, ayah: number) => void;
  onRetargetChange?: (retargeting: boolean) => void;
  onReanchor?: (reason: ReanchorReason, fromWord: number, toWord: number) => void;
}

export type ReanchorReason =
  | 'stall'
  | 'self_correction'
  | 'reread_ayah'
  | 'hesitation_back'
  | 'manual';

export class ReanchorEngine {
  private readonly config: EngineConfig;
  private readonly alignment: AlignmentEngine;
  private readonly events: ReanchorEvents;

  private _retargeting = false;
  private _lastIngested: { surah: number; ayah: number } | null = null;

  constructor(config: EngineConfig, alignment: AlignmentEngine, events: ReanchorEvents = {}) {
    this.config = config;
    this.alignment = alignment;
    this.events = events;
    this.alignment.onStall = () => this.onStall();
  }

  get isRetargeting(): boolean {
    return this._retargeting;
  }

  get isCoordinateSettled(): boolean {
    return !this._retargeting;
  }

  private _beginRetarget(): void {
    if (this._retargeting) return;
    this._retargeting = true;
    this.events.onRetargetChange?.(true);
  }

  private _endRetarget(): void {
    if (!this._retargeting) return;
    this._retargeting = false;
    this.events.onRetargetChange?.(false);
  }

  async setTargetAyah(surah: number, ayah: number): Promise<void> {
    this._beginRetarget();
    try {
      await this.alignment.loadAyah(surah, ayah);
      this._lastIngested = { surah, ayah };
    } finally {
      this._endRetarget();
    }
  }

  catchUpForward(surah: number, fromAyah: number, toAyah: number): void {
    const last = this._lastIngested;
    const startFrom = last != null && last.surah === surah ? last.ayah : fromAyah;
    if (toAyah > startFrom) {
      for (let a = startFrom; a < toAyah; a++) {
        this.events.onAyahComplete?.(surah, a);
      }
    }
    this._lastIngested = { surah, ayah: toAyah };
  }

  noteIngested(surah: number, ayah: number): void {
    this._lastIngested = { surah, ayah };
  }

  onStall(): void {
    if (!this.config.enableAutoReanchor || this._retargeting) return;
    const from = this.alignment.currentWord;
    this.alignment.reanchorTo(from);
    this.events.onReanchor?.('stall', from, from);
  }

  handleChunk(decoded: TajweedDecoded): void {
    if (this._retargeting || !this.config.enableAutoReanchor || this.alignment.state.ayahDone) {
      return;
    }

    const tokens = decoded.tokens;
    const settled = Math.min(decoded.settled, tokens.length);
    if (settled >= tokens.length) return;

    const floor = this.config.liveConfidenceFloor;
    let head: TajweedToken | null = null;
    for (let i = settled; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.confidence !== null && t.confidence < floor) break;
      if (isWordBar(t.id) || isBlank(t.id)) continue;
      head = t;
      break;
    }
    if (!head) return;

    const cur = this.alignment.currentWord;
    const progress = this.alignment.state.progress;

    if (cur > 0) {
      const w0 = this.alignment.expectedUnitsOfWord(0);
      if (w0.length > 0 && head.id === w0[0]) {
        this.alignment.reanchorTo(0);
        this.events.onReanchor?.('reread_ayah', cur, 0);
        return;
      }
    }

    const curUnits = this.alignment.expectedUnitsOfWord(cur);
    if (
      curUnits.length >= 2 &&
      head.id === curUnits[0] &&
      (this.alignment.state.matchedInWord >= 2 || progress > 0.4)
    ) {
      this.alignment.reanchorTo(cur);
      this.events.onReanchor?.('self_correction', cur, cur);
      return;
    }

    if (cur >= 1) {
      const prevUnits = this.alignment.expectedUnitsOfWord(cur - 1);
      if (prevUnits.length > 0 && head.id === prevUnits[0] && this.alignment.state.matchedInWord === 0) {
        this.alignment.reanchorTo(cur - 1);
        this.events.onReanchor?.('hesitation_back', cur, cur - 1);
      }
    }
  }
}

export function isRegression(
  tokens: TajweedToken[],
  settled: number,
  currentWordFirstUnit: number | null,
): boolean {
  if (settled >= tokens.length) return false;
  const head = tokens[settled];
  if (isWordBar(head.id) || isBlank(head.id)) return false;
  return currentWordFirstUnit != null && head.id !== currentWordFirstUnit;
}
