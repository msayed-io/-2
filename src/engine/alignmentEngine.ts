/**
 * alignmentEngine.ts — Strict lip-sync alignment & phoneme→word matching.
 *
 * Consumes the v4 decoded layer (`chunk.decoded.tokens`, `chunk.decoded.settled`)
 * and the expected units of the active ayah (`model.reference.units`) to drive a
 * floating capsule that tracks the reciter's actual voice — at the speed they
 * are reciting (tahqiq or hadr alike).
 *
 * The reference shape comes from the v4 engine doc: "Read the units in order: a
 * word bar ends a word and is dropped, and every other unit keeps the number of
 * its word." So the expected path of an ayah is `units` with the word bar
 * (id 1) between words — `splitWords()` below rebuilds the per-word phoneme
 * arrays exactly that way, and each spoken token is matched BY TOKEN ID against
 * the expected phoneme ("مطابقة المصحف طبق الأصل").
 *
 * STRICT LIP-SYNC RULE (per the brief, non-negotiable):
 *   • Settled tokens (`chunk.decoded.settled`, the count of leading tokens that
 *     will not change any more in this take) are the ONLY thing that advances
 *     the alignment TRUTH (`_currentWord` / `_matchedInWord`) — consumed once,
 *     matched by identity, word boundaries committed authoritatively.
 *   • The capsule's VISUAL position (`visualWord` / `visualProgress`) merges
 *     that truth with high-confidence ACTIVE phonemes: an active phoneme moves
 *     the capsule ONLY when its confidence ≥ 0.75 AND its id matches the
 *     expected next phoneme of the CURRENT word — or, once the current word is
 *     audibly complete, the START of the NEXT word (window: current word +
 *     next 1 word, never further). Any other active phoneme stops the scan.
 *     Pre-emptive forward jumps are therefore impossible: the visual cursor is
 *     at most ONE word ahead of the settled truth, and only when that word's
 *     first phoneme was actually heard at ≥0.75.
 *   • Because the visual layer NEVER mutates the truth, the settled stream can
 *     never double-advance: when the settled tokens arrive they re-confirm
 *     exactly what the capsule already showed (zero flicker, zero jump).
 *   • Intra-word progress = matchedPhonemes / expectedPhonemes, and the capsule
 *     timing (startMs/endMs) comes from the tokens' `firstMs`/`lastMs` so the
 *     capsule moves in lock-step with the real utterance timing — whether the
 *     reciter reads at tahqiq (slow) or hadr (fast) speed.
 *
 * Ingestion model — monotonic, no double counting:
 *   `decoded.tokens` is the full greedy decode of the take so far, and
 *   `decoded.settled` is a prefix count that only grows. The engine keeps one
 *   cursor `_consumed` (index into `tokens`) and:
 *     (a) consumes tokens [ _consumed .. settledCount ) ONCE, updating truth;
 *     (b) evaluates the ACTIVE tail [ settledCount .. tokens.length ) fresh on
 *         every chunk (it may change — that is why it is not settled), updating
 *         only the visual layer.
 *   A reanchor moves the WORD cursor (truth + visual together) but not the
 *   token cursor: tokens already spoken stay spoken; matching resumes from the
 *   new word position.
 */

import {
  DecodedLayer,
  isWordBar,
  ReferenceUnits,
  TajweedToken,
  WordProgress,
} from './types';
import { EngineConfig } from './config';

/** Provides the expected units for an ayah (async — the reference may fetch). */
export type ReferenceProvider = (
  surah: number,
  ayah: number,
) => Promise<ReferenceUnits> | ReferenceUnits;

export interface AlignmentState {
  surah: number;
  ayah: number;
  /** 0-based index of the word currently being spoken (settled truth). */
  currentWord: number;
  /** last word fully locked by settled tokens (0-based, -1 if none). */
  settledWord: number;
  /** phonemes matched (settled) within the current word. */
  matchedInWord: number;
  /** the word the CAPSULE shows — truth + trusted live advance (≤ truth+1). */
  visualWord: number;
  /** 0..1 completion of the visual word (matched/expected, live-aware). */
  progress: number;
  /** ms within the take at which the visual word started. */
  wordStartMs: number;
  /** ms within the take at which the visual word is estimated to end. */
  wordEndMs: number;
  /** true while a word is actively being spoken (not yet settled). */
  live: boolean;
  /** true once the whole ayah's words are settled. */
  ayahDone: boolean;
  /** wall-clock ms of the last chunk that advanced settled progress. */
  lastSettledAtMs: number;
  /** wall-clock ms of the last chunk that advanced any progress. */
  lastProgressAtMs: number;
}

export class AlignmentEngine {
  private readonly config: EngineConfig;
  private readonly refProvider: ReferenceProvider;

  // ── per-ayah expected layout ──
  private _surah = 0;
  private _ayah = 0;
  private _perWordUnits: number[][] = []; // expected phoneme ids per word (word bars removed)
  private _wordStartMs: number[] = []; // estimated start ms per word
  private _wordEndMs: number[] = []; // estimated end ms per word

  // ── settled truth (advanced ONLY by the settled stream / reanchor) ──
  private _currentWord = 0;
  private _settledWord = -1;
  private _matchedInWord = 0;
  private _ayahDone = false;
  private _lastSettledAtMs = 0;

  // ── visual layer (what the capsule shows; never mutates the truth) ──
  private _visualWord = 0;
  private _visualProgress = 0;
  private _visualLive = false;
  private _lastEmittedWord = -1;
  private _lastProgressAtMs = 0;

  // ── token-stream cursor (monotonic within a take) ──
  private _consumed = 0; // index into decoded.tokens; everything before it is settled+consumed

  // ── callbacks ──
  private _onWordChange?: (surah: number, ayah: number, wordIndex: number) => void;
  private _onWordProgress?: (p: WordProgress) => void;
  private _onAyahSettled?: (surah: number, ayah: number) => void;
  /** reanchor hook: invoked when a stall is detected (policy in reanchorEngine). */
  onStall?: (engine: AlignmentEngine) => void;

  constructor(config: EngineConfig, refProvider: ReferenceProvider) {
    this.config = config;
    this.refProvider = refProvider;
  }

  setHandlers(handlers: {
    onWordChange?: (surah: number, ayah: number, wordIndex: number) => void;
    onWordProgress?: (p: WordProgress) => void;
    onAyahSettled?: (surah: number, ayah: number) => void;
  }) {
    this._onWordChange = handlers.onWordChange;
    this._onWordProgress = handlers.onWordProgress;
    this._onAyahSettled = handlers.onAyahSettled;
  }

  get state(): AlignmentState {
    return {
      surah: this._surah,
      ayah: this._ayah,
      currentWord: this._currentWord,
      settledWord: this._settledWord,
      matchedInWord: this._matchedInWord,
      visualWord: this._visualWord,
      progress: this._visualProgress,
      wordStartMs: this._wordStartMs[this._visualWord] ?? 0,
      wordEndMs: this._wordEndMs[this._visualWord] ?? 0,
      live: this._visualLive,
      ayahDone: this._ayahDone,
      lastSettledAtMs: this._lastSettledAtMs,
      lastProgressAtMs: this._lastProgressAtMs,
    };
  }

  get currentWord(): number {
    return this._currentWord;
  }
  get settledWord(): number {
    return this._settledWord;
  }
  /** the word the floating capsule is currently on (visual). */
  get capsuleWord(): number {
    return this._visualWord;
  }
  get wordCount(): number {
    return this._perWordUnits.length;
  }
  /** expected phoneme ids of a word (empty when out of range). */
  expectedUnitsOfWord(wordIndex: number): readonly number[] {
    return this._perWordUnits[wordIndex] ?? [];
  }
  get surah(): number {
    return this._surah;
  }
  get ayah(): number {
    return this._ayah;
  }

  /** Load a new ayah's expected units and reset the live cursor. */
  async loadAyah(surah: number, ayah: number): Promise<void> {
    const ref = await this.refProvider(surah, ayah);
    this._surah = surah;
    this._ayah = ayah;
    this._perWordUnits = splitWords(ref.units, ref.wordOfUnit);
    this._wordStartMs = new Array(this._perWordUnits.length).fill(0);
    this._wordEndMs = new Array(this._perWordUnits.length).fill(0);
    this._currentWord = 0;
    this._settledWord = -1;
    this._matchedInWord = 0;
    this._ayahDone = false;
    this._visualWord = 0;
    this._visualProgress = 0;
    this._visualLive = false;
    this._lastEmittedWord = -1;
    this._lastSettledAtMs = now();
    this._lastProgressAtMs = now();
    this._emitWordChange();
    this._emitProgress(false);
  }

  /** Reset the token cursor for a NEW take (call when a take starts). */
  startNewTake(): void {
    this._consumed = 0;
  }

  /**
   * Re-lock the cursor to a given word, dropping any un-settled live progress.
   * Called by the reanchor engine on stalls, self-corrections, repeats and
   * cross-ayah jumps. Moves truth AND visual together — the capsule snaps back
   * to the correct word, never scattered.
   */
  reanchorTo(wordIndex: number): void {
    const w = Math.max(0, Math.min(wordIndex, Math.max(0, this._perWordUnits.length - 1)));
    this._currentWord = w;
    this._matchedInWord = 0;
    this._ayahDone = false;
    this._visualWord = w;
    this._visualProgress = 0;
    this._visualLive = false;
    this._lastProgressAtMs = now();
    this._emitWordChange();
    this._emitProgress(false);
  }

  /** Advance the settled cursor directly (used by the reanchor catch-up). */
  setSettledWord(wordIndex: number): void {
    if (wordIndex > this._settledWord) {
      this._settledWord = wordIndex;
    }
  }

  /**
   * Ingest one decoded chunk and update the live capsule.
   * Split into: (a) consume newly-settled tokens ONCE, matching each against
   * the expected phoneme ids and locking finished words (truth); then
   * (b) update the visual capsule from trusted active phonemes (strict lip-sync).
   */
  ingestChunk(decoded: DecodedLayer): void {
    const tokens = decoded.tokens;
    const settledCount = Math.min(decoded.settled, tokens.length);

    // ── (a) TRUTH: consume the newly settled slice, never re-consumed ──
    let settledAdvanced = false;
    for (let i = this._consumed; i < settledCount; i++) {
      const t = tokens[i];
      this._consumeSettledToken(t);
      settledAdvanced = true;
    }
    this._consumed = Math.max(this._consumed, settledCount);
    if (settledAdvanced) {
      this._lastSettledAtMs = now();
      this._lastProgressAtMs = now();
      // truth moved → the capsule follows the settled stream exactly
      this._syncVisualToTruth();
    }

    // ── (b) VISUAL: trusted active phonemes move the capsule, no forward jumps ──
    this._advanceLive(tokens, settledCount);

    // stall detection (Natlu: reanchorStallThreshold, 100ms in app_state.dart)
    if (this.config.enableAutoReanchor) {
      const since = now() - this._lastSettledAtMs;
      if (since > this.config.reanchorStallThresholdMs && this._visualLive) {
        this.onStall?.(this);
      }
    }
  }

  /**
   * Match ONE settled token against the expected sequence. Identity matching:
   * the token must BE the expected phoneme at the cursor, or a word bar. A
   * mismatch (noise, foreign, mispronunciation) does not move the alignment —
   * the tajweed evaluator reports it after the take, the capsule never jumps.
   */
  private _consumeSettledToken(t: TajweedToken): void {
    if (this._ayahDone) return;

    if (isWordBar(t.id)) {
      // a word boundary is reached in the settled stream → close the word
      this._commitWordBoundary(t.lastMs);
      return;
    }
    if (t.id === 0) return; // blank (shouldn't appear in greedy decode)

    const expected = this._perWordUnits[this._currentWord] ?? [];
    const pos = this._matchedInWord;
    if (pos < expected.length && t.id === expected[pos]) {
      // exact phoneme match — advance within the word
      const wordAt = this._currentWord;
      this._matchedInWord++;
      this._touchWordTiming(wordAt, t);
      if (this._matchedInWord >= expected.length) {
        this._commitWordBoundary(t.lastMs);
      }
      return;
    }

    // The settled token does NOT match the expected phoneme at the cursor.
    // Narrow window only: does it match the START of the next word? That means
    // the current word ended with fewer (or dropped) phonemes and the reciter
    // moved on — close the current word, then consume it into the next word.
    const next = this._perWordUnits[this._currentWord + 1];
    if (next && next.length > 0 && t.id === next[0]) {
      const wordAt = this._currentWord;
      this._commitWordBoundary(this._wordEndMs[wordAt] || t.firstMs);
      // now currentWord is the next word; consume the token there.
      const exp2 = this._perWordUnits[this._currentWord] ?? [];
      if (exp2.length > 0 && t.id === exp2[0]) {
        const w2 = this._currentWord;
        this._matchedInWord = 1;
        this._touchWordTiming(w2, t);
        if (this._matchedInWord >= exp2.length) {
          this._commitWordBoundary(t.lastMs);
        }
      }
      return;
    }

    // Anything else: ignored for movement. The capsule holds still — a wrong
    // or foreign sound must never make it jump. (No Red-marking here either:
    // the calibrated evaluator owns verdicts, per the v4 docs.)
  }

  private _commitWordBoundary(atMs: number): void {
    const done = this._currentWord;
    if (done > this._settledWord) {
      this._settledWord = done;
    }
    if (atMs > 0) {
      this._wordEndMs[done] = Math.max(this._wordEndMs[done], atMs);
    }
    const next = this._currentWord + 1;
    if (next < this._perWordUnits.length) {
      this._currentWord = next;
      this._matchedInWord = 0;
      // the next word's earliest possible start is this word's end
      if (this._wordStartMs[next] < this._wordEndMs[done]) {
        this._wordStartMs[next] = this._wordEndMs[done];
      }
    } else {
      // last word of the ayah settled
      this._matchedInWord = this._perWordUnits[done]?.length ?? 0;
      if (!this._ayahDone) {
        this._ayahDone = true;
        this._onAyahSettled?.(this._surah, this._ayah);
      }
    }
  }

  /** Truth moved → capsule follows exactly (called after settled consumption). */
  private _syncVisualToTruth(): void {
    const len = this._perWordUnits[this._currentWord]?.length ?? 0;
    this._visualWord = this._currentWord;
    this._visualProgress = this._ayahDone ? 1 : len > 0 ? Math.min(1, this._matchedInWord / len) : 0;
    this._visualLive = false;
    this._emitWordChange();
    this._emitProgress(false);
  }

  private _touchWordTiming(wordIndex: number, t: TajweedToken): void {
    if (this._wordStartMs[wordIndex] === 0 && t.firstMs > 0) {
      this._wordStartMs[wordIndex] = t.firstMs;
    }
    if (t.lastMs > this._wordEndMs[wordIndex]) {
      this._wordEndMs[wordIndex] = t.lastMs;
    }
    // carry timing forward for not-yet-spoken words (monotonic timeline)
    for (let w = wordIndex + 1; w < this._wordStartMs.length; w++) {
      if (this._wordStartMs[w] < this._wordEndMs[wordIndex]) {
        this._wordStartMs[w] = this._wordEndMs[wordIndex];
      }
    }
  }

  /**
   * STRICT LIP-SYNC live advancement — VISUAL LAYER ONLY.
   *
   * The active tail is re-evaluated from scratch each chunk, against the
   * settled truth. Only phonemes with confidence ≥ 0.75 that match the
   * expected next phoneme of the CURRENT word — or the START of the NEXT word,
   * once the current word is audibly complete — are trusted. The first
   * untrusted phoneme stops the scan. Intra-word progress uses the live token's
   * firstMs/lastMs so the capsule width/position flows with the reciter's real
   * speed (tahqiq or hadr alike).
   *
   * The visual word may be at most truth + 1 (the trusted switch below); the
   * truth itself is NEVER touched here, so the settled stream can never
   * double-advance — forward jumps are impossible by construction.
   */
  private _advanceLive(tokens: TajweedToken[], settledCount: number): void {
    if (!this.config.enableEarlyMatching || this._ayahDone) {
      if (this._visualLive) {
        this._visualLive = false;
        this._emitProgress(false);
      }
      return;
    }
    const floor = this.config.liveConfidenceFloor; // 0.75
    const window = this.config.liveWindowWords; // 2 → current + next 1

    const expectedCurrent = this._perWordUnits[this._currentWord] ?? [];
    const expectedNext = this._perWordUnits[this._currentWord + 1];

    let liveMatched = 0;
    let firstLiveFirstMs = 0;
    let lastLiveMs = 0;
    let nextWordStartHeard = false;

    for (let i = settledCount; i < tokens.length; i++) {
      const t = tokens[i];
      // Stop at the first unreliable phoneme — never trust beyond it.
      if (t.confidence < floor) break;
      if (isWordBar(t.id) || t.id === 0) break; // boundaries settle on their own

      const pos = this._matchedInWord + liveMatched;
      // (1) matches the expected next phoneme of the current word → fill progress
      if (pos < expectedCurrent.length && t.id === expectedCurrent[pos]) {
        liveMatched++;
        if (firstLiveFirstMs === 0 && t.firstMs > 0) firstLiveFirstMs = t.firstMs;
        lastLiveMs = t.lastMs;
        continue;
      }
      // (2) matches the START of the next word (within the narrow window) — only
      //     once the CURRENT word is audibly complete (settled+live cover it
      //     fully). This is the ONE trusted moment the capsule may switch
      //     forward: the current word is finished AND the next word's first
      //     phoneme was actually heard at ≥0.75. Anything beyond this single
      //     next word is never matched — forward jumps are impossible.
      if (
        window >= 2 &&
        expectedNext &&
        expectedNext.length > 0 &&
        t.id === expectedNext[0] &&
        this._matchedInWord + liveMatched >= expectedCurrent.length
      ) {
        nextWordStartHeard = true;
        if (firstLiveFirstMs === 0 && t.firstMs > 0) firstLiveFirstMs = t.firstMs;
        lastLiveMs = t.lastMs;
      }
      // (3) any other active phoneme → stop live advancement (no jump)
      break;
    }

    const total = expectedCurrent.length || 1;
    const complete = this._matchedInWord + liveMatched >= expectedCurrent.length;

    // Smooth capsule timing from the live phoneme's own span (firstMs/lastMs):
    // start = word start (or the first live phoneme's firstMs),
    // end   = max(settled end, last live lastMs).
    if (liveMatched > 0) {
      if (this._wordStartMs[this._currentWord] === 0 && firstLiveFirstMs > 0) {
        this._wordStartMs[this._currentWord] = firstLiveFirstMs;
      }
      this._wordEndMs[this._currentWord] = Math.max(
        this._wordEndMs[this._currentWord],
        lastLiveMs,
      );
      this._lastProgressAtMs = now();
    }

    // ── The one trusted forward switch (visual only, ≤ 1 word ahead of truth) ──
    if (complete && nextWordStartHeard && expectedNext && expectedNext.length > 0) {
      const truthWord = this._currentWord;
      // finish showing the old word as complete…
      if (this._wordEndMs[truthWord] < lastLiveMs) this._wordEndMs[truthWord] = lastLiveMs;
      // …then the capsule moves to the next word, seeded by the heard phoneme.
      this._visualWord = truthWord + 1;
      if (this._wordStartMs[this._visualWord] === 0 && firstLiveFirstMs > 0) {
        this._wordStartMs[this._visualWord] = firstLiveFirstMs;
      }
      this._wordEndMs[this._visualWord] = Math.max(
        this._wordEndMs[this._visualWord],
        lastLiveMs,
      );
      this._visualProgress = Math.min(1, 1 / expectedNext.length);
      this._visualLive = true;
      this._lastProgressAtMs = now();
      this._emitWordChange();
      this._emitProgress(true);
      return;
    }

    // ── Normal live progress within the current word ──
    this._visualWord = this._currentWord;
    const raw = (this._matchedInWord + liveMatched) / total;
    this._visualProgress = raw > 1 ? 1 : raw;
    this._visualLive = liveMatched > 0 && !complete;

    if (liveMatched > 0) this._lastProgressAtMs = now();
    this._emitWordChange(); // no-op unless the visual word actually changed
    this._emitProgress(this._visualLive);

    // Word audibly complete but nothing heard of the next word yet (or it is
    // the last word): hold progress at 1. The settled stream commits the
    // boundary authoritatively.
    if (complete && this._visualProgress < 1) {
      this._visualProgress = 1;
      this._visualLive = false;
      this._emitProgress(false);
    }
  }

  /** Emits onWordChange only when the VISUAL word actually changed. */
  private _emitWordChange(): void {
    if (this._visualWord !== this._lastEmittedWord) {
      this._lastEmittedWord = this._visualWord;
      this._onWordChange?.(this._surah, this._ayah, this._visualWord);
    }
  }

  private _emitProgress(live: boolean): void {
    const p: WordProgress = {
      surah: this._surah,
      ayah: this._ayah,
      wordIndex: this._visualWord,
      progress: this._visualProgress,
      startMs: this._wordStartMs[this._visualWord] ?? 0,
      endMs: this._wordEndMs[this._visualWord] ?? 0,
      live,
    };
    this._onWordProgress?.(p);
  }
}

/**
 * Split a reference unit sequence into per-word phoneme-id arrays, using the
 * word-bar token (id 1) as the boundary. Mirrors the v4 engine doc: "Read the
 * units in order: a word bar ends a word and is dropped, and every other unit
 * keeps the number of its word." (A defensive fallback also honours
 * `ref.wordOfUnit` when a build supplies it with bars stripped.)
 */
export function splitWords(units: number[], wordOfUnit?: number[]): number[][] {
  const words: number[][] = [];
  if (Array.isArray(wordOfUnit) && wordOfUnit.length === units.length && !units.includes(1)) {
    // bars already stripped — group by word index
    for (let i = 0; i < units.length; i++) {
      const w = wordOfUnit[i];
      (words[w] ??= []).push(units[i]);
    }
    return words.map((w) => w ?? []);
  }
  let cur: number[] = [];
  for (const u of units) {
    if (u === 1) {
      // word bar → close current word (bar is dropped)
      if (cur.length > 0) words.push(cur);
      cur = [];
    } else if (u === 0) {
      // blank → ignore (only between words in a CTC path, not in reference)
    } else {
      cur.push(u);
    }
  }
  if (cur.length > 0) words.push(cur);
  return words;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
