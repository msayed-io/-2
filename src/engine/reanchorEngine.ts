/**
 * reanchorEngine.ts — Path-correction & auto-reanchor.
 *
 * PART 1 — Faithful port of Natlu's `HighlightingController` retarget logic
 * (highlighting_controller.dart, verified line-by-line):
 *
 *   // ── Retarget window ──
 *   // A cross-surah merge (setTargetSurah / setManualAyah retargeting the
 *   // engine) makes the package write transient coordinates through the shared
 *   // activeAyah notifier: first a null wipe, then reset() hard-codes ayah 1
 *   // and notifies mid-merge. Those writes are merge noise, not coordinate
 *   // truth — a view that follows the coordinate would chase them. The
 *   // merge's final write re-broadcasts the settled coordinate, which is what
 *   // the view follows.
 *   bool _isRetargeting = false;
 *   bool get isCoordinateSettled => !_isRetargeting;
 *   _beginRetarget() / _endRetarget()
 *
 *   // Coordinate-advance catch-up (from _ingestEngineState):
 *   // The package writes the next ayah into the coordinate BEFORE notifying:
 *   // an ayah's last-word event both commits the word and advances the
 *   // coordinate in the same synchronous block, so reading only the
 *   // coordinate's ayah would lose the finished ayah's final verdicts. One
 *   // general rule, reanchor jumps included: on a forward move within the
 *   // same surah, ingest every ayah the coordinate passed.
 *
 * PART 2 — The brief's behaviour requirements (capsule must not freeze or
 * scatter on): hesitation, self-correction, re-reading the ayah from the
 * start, jumping to the next ayah. Implemented as narrow-window re-locks on
 * the AlignmentEngine, gated by Natlu's `enableAutoReanchor` and
 * `reanchorStallThreshold` (100ms in app_state.dart).
 */

import { AlignmentEngine } from './alignmentEngine';
import { DecodedLayer, isBlank, isWordBar, TajweedToken } from './types';
import { EngineConfig } from './config';

export interface ReanchorEvents {
  /**
   * fired ONLY for ayahs the coordinate JUMPED OVER (Natlu _ingestEngineState
   * catch-up loop) — the ayah actually recited/judged is reported by the
   * coordinator itself, never twice.
   */
  onAyahComplete?: (surah: number, ayah: number) => void;
  /** fired when the retarget window opens/closes */
  onRetargetChange?: (retargeting: boolean) => void;
  /** fired when a reanchor actually moved the cursor (debuggable) */
  onReanchor?: (reason: ReanchorReason, fromWord: number, toWord: number) => void;
}

export type ReanchorReason =
  | 'stall' // no settled progress for reanchorStallThresholdMs
  | 'self_correction' // reciter restarted the current word
  | 'reread_ayah' // reciter returned to the ayah's first word
  | 'hesitation_back' // active phoneme matches an earlier word's start
  | 'manual'; // caller-driven setTargetAyah / reanchorTo

export class ReanchorEngine {
  private readonly config: EngineConfig;
  private readonly alignment: AlignmentEngine;
  private readonly events: ReanchorEvents;

  /** Mirrors Natlu's `_isRetargeting`. Views must not follow the coordinate while true. */
  private _retargeting = false;

  /**
   * Natlu's `_lastIngestedCoordinate` — the last (surah, ayah) the ingestion
   * ran for; drives the coordinate-advance catch-up.
   */
  private _lastIngested: { surah: number; ayah: number } | null = null;

  constructor(config: EngineConfig, alignment: AlignmentEngine, events: ReanchorEvents = {}) {
    this.config = config;
    this.alignment = alignment;
    this.events = events;
    // Wire the alignment's stall signal to our re-lock policy.
    this.alignment.onStall = () => this.onStall();
  }

  /** Whether a cross-ayah/surah retarget is mid-flight (coordinate is not settled). */
  get isRetargeting(): boolean {
    return this._retargeting;
  }
  /** Natlu `isCoordinateSettled` → safe for views to follow. */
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
    // The merge's final write re-broadcasts the settled coordinate; the view follows it.
    this.events.onRetargetChange?.(false);
  }

  /**
   * Retarget the engine to a new ayah. Opens the retarget window so no
   * transient coordinate write chases the view, loads the new ayah's expected
   * units, then closes the window so the view re-follows the settled coordinate.
   */
  async setTargetAyah(surah: number, ayah: number): Promise<void> {
    this._beginRetarget();
    try {
      await this.alignment.loadAyah(surah, ayah);
      this._lastIngested = { surah, ayah };
    } finally {
      this._endRetarget();
    }
  }

  /**
   * Forward coordinate-advance catch-up — exact port of Natlu's
   * `_ingestEngineState` loop:
   *
   *   final last = _lastIngestedCoordinate;
   *   if (last != null && last.surah == surah && ayah > last.ayah) {
   *     for (int a = last.ayah; a < ayah; a++) { _ingestAyah(surah, a); }
   *   }
   *   _lastIngestedCoordinate = (surah: surah, ayah: ayah);
   *
   * Every ayah STRICTLY BEFORE `toAyah` that the coordinate passed reports
   * completion — including ayahs the engine bulk-completed when the reciter
   * jumped ahead ("bulk-completed-but-unspoken ayahs are still reported, exactly
   * as Natlu does"). `toAyah` itself is NOT reported here: its completion is
   * the coordinator's own job when its take is judged — never twice.
   */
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

  /** Mark one ayah as the ingestion coordinate without a jump. */
  noteIngested(surah: number, ayah: number): void {
    this._lastIngested = { surah, ayah };
  }

  /**
   * Stall → re-lock to the current word, dropping un-settled live progress.
   * Natlu `TrackerConfig.normal(reanchorStallThreshold: 100)` — the value
   * shipped in app_state.dart (the nearby comment mentions a 50ms variant;
   * the code's 100 is what we ship, configurable).
   */
  onStall(): void {
    if (!this.config.enableAutoReanchor) return;
    if (this._retargeting) return;
    const from = this.alignment.currentWord;
    this.alignment.reanchorTo(from);
    this.events.onReanchor?.('stall', from, from);
  }

  /**
   * Per-chunk policy: detect hesitation / self-correction / re-read and
   * re-lock accordingly. Skipped entirely while retargeting (transient
   * coordinates — Natlu: `_ingestEngineState` bails while `_isRetargeting`).
   *
   * All detection is NARROW-WINDOW and confidence-gated (≥ liveConfidenceFloor):
   * a reanchor may only pull the cursor BACK toward what the voice is actually
   * saying, never push it forward. Forward motion is exclusively the settled
   * stream's job (strict lip-sync).
   */
  handleChunk(decoded: DecodedLayer): void {
    if (this._retargeting) return;
    if (!this.config.enableAutoReanchor) return;
    if (this.alignment.state.ayahDone) return;

    const tokens = decoded.tokens;
    const settled = Math.min(decoded.settled, tokens.length);
    if (settled >= tokens.length) return; // nothing active

    const floor = this.config.liveConfidenceFloor;
    // first TRUSTED active phoneme (blank/word bars skipped)
    let head: TajweedToken | null = null;
    for (let i = settled; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.confidence < floor) break; // stop at the first unreliable phoneme
      if (isWordBar(t.id) || isBlank(t.id)) continue;
      head = t;
      break;
    }
    if (!head) return;

    const cur = this.alignment.currentWord;
    const progress = this.alignment.state.progress;

    // (1) Re-read from the start: the reciter returns to word 0's first phoneme
    //     while we already had meaningful progress elsewhere.
    if (cur > 0) {
      const w0 = this.alignment.expectedUnitsOfWord(0);
      if (w0.length > 0 && head.id === w0[0]) {
        this.alignment.reanchorTo(0);
        this.events.onReanchor?.('reread_ayah', cur, 0);
        return;
      }
    }

    // (2) Self-correction within the current word: the active phoneme matches
    //     the FIRST expected phoneme of the current word while we already
    //     matched well into it → the reciter restarted the word.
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

    // (3) Hesitation that landed on a phoneme belonging to the PREVIOUS word's
    //     start (window: 1 word back — narrow, never scattered): pull the
    //     cursor back one so the capsule stays glued to the voice.
    if (cur >= 1) {
      const prevUnits = this.alignment.expectedUnitsOfWord(cur - 1);
      if (prevUnits.length > 0 && head.id === prevUnits[0] && this.alignment.state.matchedInWord === 0) {
        this.alignment.reanchorTo(cur - 1);
        this.events.onReanchor?.('hesitation_back', cur, cur - 1);
        return;
      }
    }
  }
}

/**
 * Detect whether the active tail of a chunk indicates a *regression* (the
 * reciter went backwards) relative to the current word's expected first
 * phoneme. Exposed separately so the coordinator can log / debug without
 * coupling to ReanchorEngine internals.
 */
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
