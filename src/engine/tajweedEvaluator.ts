/**
 * tajweedEvaluator.ts — Deterministic, calibration-bound tajweed evaluator.
 *
 * This is the faithful TypeScript port of the v4 engine's "Your feedback
 * engine" (sdk.quranlab.ai/docs/engine, steps 01–14, verified verbatim against
 * the doc). It reads ONLY:
 *   • the take's heads  →  session.finish()  (log_probs, inter1_log_probs,
 *                            timing_log_probs, attr_qalqalah, gem — "Never the
 *                            heads of single chunks while the take runs: the
 *                            thresholds were fitted on whole takes")
 *   • the thresholds    →  model.calibration  (read-only, never copied into
 *                            code: "each model version has its own")
 *   • the expected units→  model.reference    (Hafs 'an 'Asim; null → the
 *                            dataset join supplies the same units)
 *   • lengthening/shadda→  the quran-tajweed-phonetics dataset join, supplied
 *                            by the app once at build time (AyahPhoneticJoin)
 *
 * Hard guarantees (the brief's "no false positives"), mirroring the docs:
 *   1. No calibration (`model.calibration === null`) → NOTHING is flagged:
 *      "show what was heard, and no thresholds of your own in its place."
 *   2. No reference AND no supplied join → nothing is judged for that ayah.
 *   3. Another riwaya → "shown as heard, never flagged" (set `riwaya` ≠ 'hafs').
 *   4. Status protocol ("What may show"): `validated` shows by default;
 *      `experimental`/`unverified` show ONLY when the app opted in for that
 *      check AND the screen says it is not validated yet; `off` NEVER shows.
 *      V4.0.0 marks gemination `off` and qalqalah `experimental` — read each
 *      status from the LOADED model, never assume.
 *   5. The thresholds apply ONLY to the fused value of the two heads they were
 *      fitted for: "never apply them to another head."
 *
 * Doc-mandated honesty line for the UI (ENGINE_GUIDE repeats it):
 *   "Say what was heard against what the ayah has, never a ruling on the
 *    learner's recitation." + "Automatic tajweed feedback can be wrong. It
 *    does not replace a qualified teacher."
 */

import {
  AyahPhoneticJoin,
  CONSONANT_GROUP,
  Calibration,
  ContextBlock,
  Head,
  LengtheningEntry,
  MaddClass,
  QALQALAH_IDS,
  Reference,
  ReferenceUnits,
  ReciterError,
  TajweedHeads,
  TajweedModel,
  TajweedRule,
  ThresholdSet,
  VOWEL_GROUP,
  WordStatus,
  WordThresholdSet,
  isConsonant,
  isConsonantLike,
  isLongVowel,
  isShortVowel,
  isVowel,
  readHead,
} from './types';
import { EngineConfig, hydrateReciterError, instantiateTajweedRule } from './config';

/* ═══════════════════════════════════════════════════════════════════════════
 * Numerics — "Compute in double precision" (engine doc, The steps)
 * ═══════════════════════════════════════════════════════════════════════════ */

const NEG_INF = -Infinity;

function logAdd(a: number, b: number): number {
  if (a === NEG_INF) return b;
  if (b === NEG_INF) return a;
  const m = Math.max(a, b);
  return m + Math.log1p(Math.exp(-Math.abs(a - b)));
}
function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
function isFiniteNum(x: number): boolean {
  return typeof x === 'number' && Number.isFinite(x);
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Head access — normalise to [frame][class]
 * ═══════════════════════════════════════════════════════════════════════════ */

function toMatrix(head: Head | undefined): number[][] | null {
  if (!head) return null;
  const { frames, classes, values } = head;
  if (!(frames > 0) || !(classes > 0) || !values) return null;
  const out: number[][] = new Array(frames);
  if (ArrayBuffer.isView(values)) {
    const f = values as Float32Array;
    for (let t = 0; t < frames; t++) {
      const row = new Array<number>(classes);
      const base = t * classes;
      for (let c = 0; c < classes; c++) row[c] = f[base + c];
      out[t] = row;
    }
  } else {
    const a = values as number[][];
    for (let t = 0; t < frames; t++) out[t] = a[t] ?? new Array<number>(classes).fill(NEG_INF);
  }
  return out;
}

/**
 * Step 02 — fold the word bar (id 1) into blank (id 0) for head B, as the
 * calibration's `fusion.inter1_prep` says: "in every frame, blank becomes
 * log(exp(blank) + exp(word bar)), and the word bar becomes minus infinity."
 */
function foldWordBarIntoBlank(M: number[][]): number[][] {
  return M.map((row) => {
    const out = row.slice();
    out[0] = logAdd(row[0], row[1]);
    out[1] = NEG_INF;
    return out;
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
 * CTC forward log-likelihood (Step 03) — full sequence, log space, doubles.
 * "blank around and between the units, a unit may last several frames, the
 *  blank between two different units may be skipped, summed over every path."
 * ═══════════════════════════════════════════════════════════════════════════ */

function buildTarget(ids: number[]): number[] {
  const t: number[] = [0];
  for (const u of ids) t.push(u, 0);
  return t;
}

function ctcLogLikelihood(target: number[], M: number[][]): number {
  const T = M.length;
  const L = target.length;
  if (T === 0 || L === 0) return NEG_INF;
  let prev = new Float64Array(L).fill(NEG_INF);
  prev[0] = M[0][target[0]];
  if (L > 1) prev[1] = M[0][target[1]];
  for (let t = 1; t < T; t++) {
    const cur = new Float64Array(L).fill(NEG_INF);
    const row = M[t];
    for (let s = 0; s < L; s++) {
      const c = row[target[s]] ?? NEG_INF;
      let a = prev[s] + c; // stay
      if (s - 1 >= 0) {
        a = logAdd(a, prev[s - 1] + c); // move
        if (target[s] !== 0 && s - 2 >= 0 && target[s] !== target[s - 2]) {
          a = logAdd(a, prev[s - 2] + c); // skip the blank between two different units
        }
      }
      cur[s] = a;
    }
    prev = cur;
  }
  return logAdd(prev[L - 1], L > 1 ? prev[L - 2] : NEG_INF);
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Calibration reader — context-scoped, tolerant over json + documented helpers
 * (web: json, sha256, threshold/status/fusionWeight helpers, context(name))
 * ═══════════════════════════════════════════════════════════════════════════ */

function getPath(obj: any, path: (string | number)[]): any {
  let cur = obj;
  for (const k of path) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

export class CalibrationReader {
  private cal: Calibration;
  private json: any;
  private contextName: string;

  constructor(cal: Calibration, contextName: string) {
    this.cal = cal;
    this.json = cal.json ?? {};
    this.contextName = contextName;
  }

  /** The context block (per-context first, then top-level fallbacks). */
  private block(): ContextBlock | undefined {
    const byCtx = this.json?.contexts?.[this.contextName];
    if (byCtx) return byCtx;
    // documented web helper: calibration.context(name)
    if (typeof this.cal.context === 'function') {
      try {
        const b = this.cal.context(this.contextName) as ContextBlock | undefined;
        if (b) return b;
      } catch {
        /* fall through */
      }
    }
    return undefined;
  }

  threshold(cls: string, set: string): number | undefined {
    if (typeof this.cal.threshold === 'function') {
      const v = this.cal.threshold(this.contextName, cls, set);
      return typeof v === 'number' ? v : undefined;
    }
    const b = this.block();
    let v = getPath(b, ['sites', cls, 'thresholds', set]);
    if (v == null) v = getPath(this.json, ['sites', cls, 'thresholds', set]);
    return typeof v === 'number' ? v : undefined;
  }

  /** `sites.<class>.status` — validated | experimental | unverified | off */
  statusOfClass(cls: string): string | undefined {
    if (typeof this.cal.status === 'function') {
      const v = this.cal.status(this.contextName, cls);
      return typeof v === 'string' ? v : undefined;
    }
    const b = this.block();
    let v = getPath(b, ['sites', cls, 'status']);
    if (v == null) v = getPath(this.json, ['sites', cls, 'status']);
    return typeof v === 'string' ? v : undefined;
  }

  /** fusion.a.<class>, else fusion.a.default (engine doc, step 07). */
  fusionWeight(cls: string): number {
    if (typeof this.cal.fusionWeight === 'function') {
      const w = this.cal.fusionWeight(this.contextName, cls);
      if (typeof w === 'number') return w;
    }
    const b = this.block();
    let v = getPath(b, ['fusion', 'a', cls]) ?? getPath(b, ['fusion', 'a', 'default']);
    if (v == null) v = getPath(this.json, ['fusion', 'a', cls]) ?? getPath(this.json, ['fusion', 'a', 'default']);
    return typeof v === 'number' ? v : 0.5;
  }

  /** fusion.clip — [-30, 30] in 4.0.0; clip AFTER fusing (step 07). */
  fusionClip(): number {
    const b = this.block();
    const v = getPath(b, ['fusion', 'clip']) ?? getPath(this.json, ['fusion', 'clip']);
    if (Array.isArray(v)) {
      const m = Math.max(Math.abs(v[0] ?? 30), Math.abs(v[1] ?? 30));
      return isFiniteNum(m) && m > 0 ? m : 30;
    }
    return typeof v === 'number' && v > 0 ? v : 30;
  }

  /** the calibration's `classes` order (step 09 tie-break) */
  classesOrder(): string[] | undefined {
    return Array.isArray(this.json.classes) ? this.json.classes : undefined;
  }

  /** madd.preset_cuts.<set>.<class>, else madd.cuts.<class> (step 11) */
  maddCuts(set: string, cls: string): string | undefined {
    const b = this.block();
    let v = getPath(b, ['madd', 'preset_cuts', set, cls]);
    if (v == null) v = getPath(b, ['madd', 'cuts', cls]);
    if (v == null) v = getPath(this.json, ['madd', 'preset_cuts', set, cls]);
    if (v == null) v = getPath(this.json, ['madd', 'cuts', cls]);
    return typeof v === 'string' ? v : undefined;
  }
  /** madd.status (or madd chosen) — gates the whole madd check */
  maddStatus(): string | undefined {
    const b = this.block();
    const v = getPath(b, ['madd', 'status']) ?? getPath(this.json, ['madd', 'status']);
    return typeof v === 'string' ? v : undefined;
  }
  /** madd.cuts.lazim.status (or lazim chosen) — gates the lazim class (step 11) */
  lazimStatus(): string | undefined {
    const b = this.block();
    let v = getPath(b, ['madd', 'cuts', 'lazim', 'status']);
    if (v == null) v = getPath(b, ['madd', 'lazim', 'status']);
    if (v == null) v = getPath(this.json, ['madd', 'cuts', 'lazim', 'status']);
    if (v == null) v = getPath(this.json, ['madd', 'lazim', 'status']);
    return typeof v === 'string' ? v : undefined;
  }
  /** madd.min_short_vowels — below this many short vowels there is no reading */
  maddMinShortVowels(): number {
    const b = this.block();
    const v = getPath(b, ['madd', 'min_short_vowels']) ?? getPath(this.json, ['madd', 'min_short_vowels']);
    return typeof v === 'number' ? v : 2;
  }

  qalqalahTau(set: string): number | undefined {
    const b = this.block();
    let v = getPath(b, ['qalqalah', 'preset_tau', set]);
    if (v == null) v = getPath(b, ['qalqalah', 'tau']);
    if (v == null) v = getPath(this.json, ['qalqalah', 'preset_tau', set]);
    if (v == null) v = getPath(this.json, ['qalqalah', 'tau']);
    return typeof v === 'number' ? v : undefined;
  }
  qalqalahStatus(): string | undefined {
    const b = this.block();
    const v = getPath(b, ['qalqalah', 'status']) ?? getPath(this.json, ['qalqalah', 'status']);
    return typeof v === 'string' ? v : undefined;
  }

  geminationTau(set: string): number | undefined {
    const b = this.block();
    let v = getPath(b, ['gemination', 'preset_tau', set]);
    if (v == null) v = getPath(b, ['gemination', 'tau']);
    if (v == null) v = getPath(this.json, ['gemination', 'preset_tau', set]);
    if (v == null) v = getPath(this.json, ['gemination', 'tau']);
    return typeof v === 'number' ? v : undefined;
  }
  geminationStatus(): string | undefined {
    const b = this.block();
    const v = getPath(b, ['gemination', 'status']) ?? getPath(this.json, ['gemination', 'status']);
    return typeof v === 'string' ? v : undefined;
  }

  hasWordBlock(): boolean {
    const b = this.block();
    return (b?.word ?? this.json?.word) != null;
  }
  /** word.presets.<set>.tau — word sets are strict/general/beginner (step 14) */
  wordTau(set: string): number | undefined {
    const b = this.block();
    let v = getPath(b, ['word', 'presets', set, 'tau']);
    if (v == null) v = getPath(this.json, ['word', 'presets', set, 'tau']);
    return typeof v === 'number' ? v : undefined;
  }
  wordFloor(): number {
    const b = this.block();
    const v = getPath(b, ['word', 'floor']) ?? getPath(this.json, ['word', 'floor']);
    return typeof v === 'number' ? v : 0;
  }
  wordStatusOf(): string | undefined {
    const b = this.block();
    const v = getPath(b, ['word', 'status']) ?? getPath(this.json, ['word', 'status']);
    return typeof v === 'string' ? v : undefined;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Status protocol (engine doc, "What may show")
 * ═══════════════════════════════════════════════════════════════════════════ */

/**
 * A check shows when:
 *   validated                    → always
 *   experimental / unverified    → only when the app/learner opted in
 *   off                          → never
 * A MISSING status is treated as 'off' — the doc says "Compute every value
 * whatever the status; the status and the checks chosen decide only whether a
 * flag shows", and a class without status has no claim to show.
 */
export function statusAllows(
  status: string | undefined,
  opts: { optInExperimental: boolean; optInUnverified: boolean },
): boolean {
  if (status === 'validated') return true;
  if (status === 'experimental') return opts.optInExperimental;
  if (status === 'unverified') return opts.optInUnverified;
  return false; // 'off' or absent → never shows
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Expected-unit path (Step 01)
 * "the ayah's units without the word bars: P, with the word of each unit. A
 *  unit is the last of its word when the next unit belongs to another word."
 * ═══════════════════════════════════════════════════════════════════════════ */

interface UnitPath {
  ids: number[]; // P: units without word bars
  wordOf: number[]; // word index of each unit
  isLastOfWord: boolean[];
  /** word index → [start, end) index range into ids */
  wordRanges: [number, number][];
  words: number;
}

function buildUnitPath(ref: ReferenceUnits): UnitPath {
  const ids: number[] = [];
  const wordOf: number[] = [];
  let curWord = 0;
  const hasBars = ref.units.includes(1);
  if (hasBars) {
    for (const u of ref.units) {
      if (u === 1) {
        curWord++;
        continue;
      }
      if (u === 0) continue;
      ids.push(u);
      wordOf.push(curWord);
    }
  } else if (Array.isArray(ref.wordOfUnit) && ref.wordOfUnit.length === ref.units.length) {
    // bars stripped — trust wordOfUnit
    for (let i = 0; i < ref.units.length; i++) {
      const u = ref.units[i];
      if (u === 0) continue;
      ids.push(u);
      wordOf.push(ref.wordOfUnit[i]);
    }
  } else {
    for (const u of ref.units) {
      if (u === 0) continue;
      ids.push(u);
      wordOf.push(0);
    }
  }
  const isLastOfWord: boolean[] = ids.map((_, i) => i === ids.length - 1 || wordOf[i + 1] !== wordOf[i]);
  const words = ref.words ?? (wordOf.length ? wordOf[wordOf.length - 1] + 1 : 0);
  const wordRanges: [number, number][] = new Array(words).fill(null).map(() => [0, 0]);
  for (let w = 0; w < words; w++) wordRanges[w] = [-1, -1];
  for (let i = 0; i < ids.length; i++) {
    const w = wordOf[i];
    if (wordRanges[w][0] === -1) wordRanges[w][0] = i;
    wordRanges[w][1] = i + 1;
  }
  return { ids, wordOf, isLastOfWord, wordRanges, words };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Alternatives + classes (Steps 04–06)
 *
 * Step 04 — "A site starts at each unit of P that is one of the 28 consonants
 * (2 to 29). Its window is that consonant and the vowel after it when one
 * follows (31 to 36), else the consonant alone. The ikhfa nasal and the
 * vowels start no site."
 *
 * Step 05 — "For each position of the window, in order: first every
 * substitution, by each other id in the same group in ascending order (a
 * consonant or the ikhfa nasal: ids 2 to 30; a vowel: ids 31 to 36); then the
 * deletion of that unit; then, for a consonant or the ikhfa nasal with no
 * vowel after it inside the window, the insertion right after it of each
 * vowel, 31 to 36 in order. An alternative is P with the window replaced by
 * the changed window."
 *
 * Step 06 — "A vowel replaced by the same vowel of the other length (a and aa,
 * i and ii, u and uu) is `short_to_long` from a short vowel and
 * `long_to_short` from a long one. Any other vowel for a vowel is `vowel_sub`.
 * Any other substitution is `cons_sub`. A deleted vowel is `vowel_del`, any
 * other deletion `cons_del`. An insertion is `vowel_ins`. The class
 * `insertion` never comes from this list."
 * ═══════════════════════════════════════════════════════════════════════════ */

export type SiteClass =
  | 'short_to_long'
  | 'long_to_short'
  | 'vowel_sub'
  | 'cons_sub'
  | 'vowel_del'
  | 'cons_del'
  | 'vowel_ins';

export interface Alternative {
  /** ids of the whole P with the window replaced by `window` */
  ids: number[];
  /** the changed window (expected window → alternative window) */
  window: number[];
  expectedWindow: number[];
  cls: SiteClass;
}

/** true when `a` and `b` are the same vowel of the other length (a↔aa …) */
function isLengthPair(a: number, b: number): boolean {
  return (
    (a === 31 && b === 34) || (a === 34 && b === 31) || // a ↔ aa
    (a === 32 && b === 35) || (a === 35 && b === 32) || // i ↔ ii
    (a === 33 && b === 36) || (a === 36 && b === 33)    // u ↔ uu
  );
}

/** Step 06, exact. `pos` is the window position the change is at. */
function classifyChange(expectedWindow: number[], altWindow: number[], kind: 'sub' | 'del' | 'ins', pos: number): SiteClass {
  if (kind === 'ins') return 'vowel_ins';
  if (kind === 'del') {
    return isVowel(expectedWindow[pos]) ? 'vowel_del' : 'cons_del';
  }
  // substitution at position pos
  const e = expectedWindow[pos];
  const a = altWindow[pos];
  if (isVowel(e) && isVowel(a)) {
    if (isLengthPair(e, a)) return isShortVowel(e) ? 'short_to_long' : 'long_to_short';
    return 'vowel_sub';
  }
  return 'cons_sub';
}

/** Step 05, exact order: per window position — substitutions (ascending),
 *  deletion, then (consonant/nasal with no vowel after it inside the window)
 *  insertions of each vowel after it. */
function buildAlternatives(P: UnitPath, siteStart: number, siteLen: number): Alternative[] {
  const expectedWindow = P.ids.slice(siteStart, siteStart + siteLen);
  const out: Alternative[] = [];
  const append = (window: number[], kind: 'sub' | 'del' | 'ins', pos: number) => {
    const ids = P.ids.slice();
    ids.splice(siteStart, siteLen, ...window);
    out.push({ ids, window, expectedWindow, cls: classifyChange(expectedWindow, window, kind, pos) });
  };

  for (let pos = 0; pos < expectedWindow.length; pos++) {
    const unit = expectedWindow[pos];
    const group = isConsonantLike(unit) ? CONSONANT_GROUP : isVowel(unit) ? VOWEL_GROUP : [];
    // 1) every substitution, by each other id in the same group, ascending
    for (const id of group) {
      if (id === unit) continue;
      const w = expectedWindow.slice();
      w[pos] = id;
      append(w, 'sub', pos);
    }
    // 2) the deletion of that unit
    {
      const w = expectedWindow.slice();
      w.splice(pos, 1);
      if (w.length > 0) append(w, 'del', pos);
    }
    // 3) for a consonant or ikhfa nasal with no vowel after it inside the
    //    window, the insertion right after it of each vowel, 31..36 in order
    const hasVowelAfter = pos + 1 < expectedWindow.length && isVowel(expectedWindow[pos + 1]);
    if (isConsonantLike(unit) && !hasVowelAfter) {
      for (const v of VOWEL_GROUP) {
        const w = expectedWindow.slice();
        w.splice(pos + 1, 0, v);
        append(w, 'ins', pos);
      }
    }
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Timing spans (Step 10) — Viterbi, exact state structure.
 *
 * "Align the path on timing_log_probs (20 ms frames). The states are a blank,
 * the units of the first word, a blank, the units of the next word, and so
 * on, ending with a blank: one blank between words and at both ends, none
 * inside a word. Find the best path (Viterbi, maximum of summed
 * log-probabilities): it starts in the first blank or the first unit; at each
 * frame it stays, moves to the next state, or jumps over a blank to the unit
 * after it; it ends in the last blank or the last unit. On a tie, staying
 * comes before moving and moving before jumping, and of the two ends the last
 * blank wins. A unit's span is the frames its state holds, from its first
 * frame to the frame after its last."
 * ═══════════════════════════════════════════════════════════════════════════ */

interface TimingState {
  tokenId: number; // 0 for blank states
  unitIndex: number; // index in P.ids, or -1 for blanks
}

function buildTimingStates(P: UnitPath): TimingState[] {
  const states: TimingState[] = [];
  let i = 0;
  for (let w = 0; w < P.words; w++) {
    states.push({ tokenId: 0, unitIndex: -1 }); // leading blank / blank between words
    while (i < P.ids.length && P.wordOf[i] === w) {
      states.push({ tokenId: P.ids[i], unitIndex: i });
      i++;
    }
  }
  states.push({ tokenId: 0, unitIndex: -1 }); // trailing blank
  return states;
}

interface UnitSpan {
  startFrame: number; // first frame
  endFrame: number; // frame AFTER the last ("from its first frame to the frame after its last")
}

function viterbiTiming(timing: number[][], P: UnitPath): UnitSpan[] {
  const T = timing.length;
  const states = buildTimingStates(P);
  const L = states.length;
  const spans: UnitSpan[] = P.ids.map(() => ({ startFrame: 0, endFrame: 0 }));
  if (T === 0 || L === 0) return spans;

  const tokenOf = states.map((s) => s.tokenId);
  // allowed transition from sPrev → sNext: stay, move +1, or jump +2 over a blank
  const canJump = (s: number) =>
    s + 2 < L && tokenOf[s] === 0 && tokenOf[s + 1] !== 0 && tokenOf[s + 2] !== 0 ? false : false;
  // NOTE: the doc's "jumps over a blank to the unit after it" means: from a unit
  // state at s, when s+1 is a blank and s+2 is a unit, you may go s → s+2.
  const isBlank = states.map((s) => s.tokenId === 0);

  let delta = new Float64Array(L).fill(NEG_INF);
  let psi = new Int32Array(T * L).fill(-1);
  // "it starts in the first blank or the first unit"
  delta[0] = timing[0][tokenOf[0]] ?? NEG_INF;
  if (L > 1) delta[1] = timing[0][tokenOf[1]] ?? NEG_INF;

  for (let t = 1; t < T; t++) {
    const cur = new Float64Array(L).fill(NEG_INF);
    const row = timing[t];
    for (let s = 0; s < L; s++) {
      const emit = row[tokenOf[s]] ?? NEG_INF;
      // tie order: stay (0) < move (1) < jump (2) — strictly-greater comparisons keep the earlier option
      let best = delta[s] + emit; // stay
      let arg = s;
      if (s - 1 >= 0) {
        const v = delta[s - 1] + emit; // move to the next state
        if (v > best) {
          best = v;
          arg = s - 1;
        }
      }
      if (s - 2 >= 0 && isBlank[s - 1] && !isBlank[s] && !isBlank[s - 2]) {
        const v = delta[s - 2] + emit; // jump over a blank to the unit after it
        if (v > best) {
          best = v;
          arg = s - 2;
        }
      }
      cur[s] = best;
      psi[t * L + s] = arg;
    }
    delta = cur;
  }
  void canJump;

  // "it ends in the last blank or the last unit. … of the two ends the last blank wins."
  let s = L - 1; // last blank (states always end with a blank)
  if (L > 1 && delta[L - 1] < delta[L - 2]) s = L - 2; // last unit only when strictly better

  const path = new Int32Array(T);
  path[T - 1] = s;
  for (let t = T - 1; t > 0; t--) {
    s = psi[t * L + s];
    if (s < 0) s = 0;
    path[t - 1] = s;
  }

  // A unit's span is the frames its state holds, from its first frame to the
  // frame after its last.
  const first = new Int32Array(L).fill(-1);
  const last = new Int32Array(L).fill(-1);
  for (let t = 0; t < T; t++) {
    const st = path[t];
    if (first[st] === -1) first[st] = t;
    last[st] = t;
  }
  for (let st = 0; st < L; st++) {
    const u = states[st].unitIndex;
    if (u >= 0 && first[st] >= 0) {
      spans[u] = { startFrame: first[st], endFrame: last[st] + 1 };
    }
  }
  return spans;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Madd classification (Step 11) — exact rule-id prefixes from the doc:
 *
 * "class `lazim` if one of its rule ids starts with R187, R188 or
 *  R011_MUQATTAAT, else `muttasil` if one starts with R185_MUTTASIL, else
 *  `free` if one starts with R186_MUNFASIL, R189_AARED or R184_SILAH_KUBRA,
 *  else `fixed2`; its counts are the `scoring` of its `length`."
 *
 * The entries come from the quran-tajweed-phonetics join (AyahPhoneticJoin).
 * ═══════════════════════════════════════════════════════════════════════════ */

export function maddClassFromRuleIds(rules: string[]): MaddClass {
  const starts = (p: string) => rules.some((r) => r === p || r.startsWith(p));
  if (starts('R187') || starts('R188') || starts('R011_MUQATTAAT')) return 'lazim';
  if (starts('R185_MUTTASIL')) return 'muttasil';
  if (starts('R186_MUNFASIL') || starts('R189_AARED') || starts('R184_SILAH_KUBRA')) return 'free';
  return 'fixed2';
}

/** Madd counts parser (step 11): "the count is 2 when r is below "2|4", 4 when
 *  r is below "4|6" (when "4|6" is not above "2|4", "2|4" is used for it), and
 *  6 otherwise." */
export function maddCountFromRatio(r: number, cuts: string): number {
  const parse = (s: string | undefined, fallback: number): number => {
    if (!s) return fallback;
    const n = Number(s);
    return Number.isFinite(n) ? n : fallback;
  };
  const parts = cuts.split(',');
  const c1 = (parts[0] ?? '').split('|'); // "2|4" → count 2 below 4
  const c2 = (parts[1] ?? '').split('|'); // "4|6" → count 4 below 6
  const bound1 = parse(c1[1], 4);
  const bound2raw = parse(c2[1], 6);
  const bound2 = bound2raw > bound1 ? bound2raw : bound1;
  if (r < bound1) return parse(c1[0], 2);
  if (r < bound2) return parse(c2[0], 4);
  return 6;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Result types
 * ═══════════════════════════════════════════════════════════════════════════ */

export interface SiteFlag {
  wordIndex: number;
  unitIndex: number;
  cls: SiteClass | 'madd' | 'qalqalah' | 'gemination' | 'word';
  expectedPh: number[];
  predictedPh: number[];
  /** fused evidence in nats (steps 07–09), when applicable */
  fused?: number;
  /** true when this flag's check is NOT 'validated' (doc: "the screen says
   *  that it is not validated yet") */
  notValidatedYet?: boolean;
  rule?: TajweedRule;
}

export interface WordVerdict {
  wordIndex: number;
  status: WordStatus;
  errors: ReciterError[];
}

export interface MaddItem {
  unit: number;
  cls: MaddClass;
  counts: number[];
  ratio: number | null;
  count: number | null;
  flagged: boolean;
}

export interface TakeEvaluation {
  surah: number;
  ayah: number;
  words: WordVerdict[];
  sites: SiteFlag[];
  madd: MaddItem[];
  /**
   * true when nothing was judged (no calibration / no reference / other
   * riwaya / missing heads) — "show what was heard" only.
   */
  heardOnly: boolean;
  /** why heardOnly, for the UI */
  heardOnlyReason?:
    | 'no_calibration'
    | 'no_reference'
    | 'other_riwaya'
    | 'missing_heads'
    | 'retargeting';
  /** model.calibration.sha256 this evaluation was bound to (audit trail) */
  calibrationSha256?: string;
  /** the threshold set actually used */
  setUsed?: ThresholdSet;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Evaluator
 * ═══════════════════════════════════════════════════════════════════════════ */

export interface EvaluatorDeps {
  /** the loaded model (calibration + reference + contexts) */
  model: TajweedModel;
  config: EngineConfig;
  /**
   * The active streaming context of the take (engine doc: name it in the
   * session options, or read it from client.diagnose() right before the take).
   */
  diagnoseContext?: string;
  /**
   * Build-time join table provider: (surah, ayah) → AyahPhoneticJoin.
   * Engine doc: "Make this table once, when you build the app."
   * Used for madd classes/counts, geminate letters and (when model.reference
   * is null) the expected units themselves.
   */
  phoneticJoinProvider?: (surah: number, ayah: number) => AyahPhoneticJoin | null;
  /**
   * Riwaya guard: only Hafs 'an 'Asim is judged. Default 'hafs'.
   * "A recitation in another riwaya is shown as heard, never flagged."
   */
  riwaya?: string;
  /**
   * Natlu parity: verse.wordRules[surah][ayah][wordIndex] — canonical rules of
   * each word, used to hydrate ReciterError.expectedRule (instantiateTajweedRule).
   */
  wordRulesProvider?: (
    surah: number,
    ayah: number,
    wordIndex: number,
  ) => { ruleId: number; nameAr: string; nameEn: string; goldenLen: number }[];
  /**
   * Retarget guard (Natlu `_ingestEngineState`): while true, evaluation bails —
   * transient coordinates are never judged.
   */
  isRetargeting?: () => boolean;
}

export class TajweedEvaluator {
  private readonly deps: EvaluatorDeps;

  constructor(deps: EvaluatorDeps) {
    this.deps = deps;
  }

  /** The honest line the doc encourages next to any automatic feedback. */
  static readonly DISCLAIMER_AR =
    'التقييم التجويدي التلقائي قد يخطئ، ولا يغني عن الشيخ المتقن.';
  static readonly DISCLAIMER_EN =
    'Automatic tajweed feedback can be wrong. It does not replace a qualified teacher.';

  /** Steps 01–14 for ONE ayah recited start → stop, over the whole take's heads. */
  async evaluate(surah: number, ayah: number, heads: TajweedHeads): Promise<TakeEvaluation> {
    const { model, config } = this.deps;
    const set: ThresholdSet = config.listeningContext;

    // Natlu gate: never judge while the coordinate is mid-retarget.
    if (this.deps.isRetargeting?.()) {
      return this._heard(surah, ayah, 'retargeting');
    }
    // Riwaya guard.
    if ((this.deps.riwaya ?? 'hafs').toLowerCase() !== 'hafs') {
      return this._heard(surah, ayah, 'other_riwaya');
    }
    // HARD GUARD 1: no calibration → nothing may be flagged.
    const cal = model.calibration;
    if (!cal) return this._heard(surah, ayah, 'no_calibration');

    // HARD GUARD 2: expected units — model.reference, else the dataset join.
    let refUnits: ReferenceUnits | null = null;
    const ref: Reference | null = model.reference;
    if (ref) {
      refUnits = await ref.units(surah, ayah);
    } else if (this.deps.phoneticJoinProvider) {
      // "When model.reference is null, the units of the ayah come from the same
      //  dataset join, which gives exactly the units model.reference gives."
      const join = this.deps.phoneticJoinProvider(surah, ayah);
      if (!join) return this._heard(surah, ayah, 'no_reference');
      // The join supplies lengthening/geminate positions; the unit ids must
      // also come from it in this fallback. We accept them via an optional
      // extension field filled by the app's build step.
      const anyJoin = join as unknown as { units?: number[]; wordOfUnit?: number[]; words?: number };
      if (!Array.isArray(anyJoin.units)) return this._heard(surah, ayah, 'no_reference');
      refUnits = {
        units: anyJoin.units,
        wordOfUnit: anyJoin.wordOfUnit ?? [],
        words: anyJoin.words ?? 0,
      };
    } else {
      return this._heard(surah, ayah, 'no_reference');
    }

    const P = buildUnitPath(refUnits);

    // The five heads, over the WHOLE take.
    const A = toMatrix(readHead(heads, 'log_probs'));
    const Braw = toMatrix(readHead(heads, 'inter1_log_probs'));
    const timing = toMatrix(readHead(heads, 'timing_log_probs'));
    const attrQ = toMatrix(readHead(heads, 'attr_qalqalah'));
    const gem = toMatrix(readHead(heads, 'gem'));
    if (!A || !Braw || !timing) {
      return this._heard(surah, ayah, 'missing_heads', P.words);
    }
    const B = foldWordBarIntoBlank(Braw); // step 02

    const reader = new CalibrationReader(cal, this.deps.diagnoseContext ?? this._firstContext(cal));
    const llA_P = ctcLogLikelihood(buildTarget(P.ids), A); // step 03, once per head
    const llB_P = ctcLogLikelihood(buildTarget(P.ids), B);
    const clip = reader.fusionClip();
    const statusOpts = {
      optInExperimental: config.optInExperimental,
      optInUnverified: config.optInUnverified,
    };

    // The dataset join for madd/geminate (may be absent → those checks skip).
    const join = this.deps.phoneticJoinProvider?.(surah, ayah) ?? null;

    const classesOrder = reader.classesOrder();
    const spans = viterbiTiming(timing, P); // step 10 (exact state structure)
    const sites: SiteFlag[] = [];

    /* ── Steps 04–09: per-site calibrated check ─────────────────────────── */
    for (let i = 0; i < P.ids.length; i++) {
      const u = P.ids[i];
      if (!isConsonant(u)) continue; // sites start at the 28 consonants only (2..29)
      let siteLen = 1;
      if (i + 1 < P.ids.length && isVowel(P.ids[i + 1])) siteLen = 2;
      const wordIndex = P.wordOf[i];

      const alts = buildAlternatives(P, i, siteLen); // steps 05–06
      // step 08: best fused per class; ties keep the FIRST in step-5 order
      const bestByClass: Record<string, { fused: number; alt: Alternative }> = {};
      for (const alt of alts) {
        const llA_S = ctcLogLikelihood(buildTarget(alt.ids), A);
        const llB_S = ctcLogLikelihood(buildTarget(alt.ids), B);
        const llrA = llA_S - llA_P;
        const llrB = llB_S - llB_P;
        const a = reader.fusionWeight(alt.cls); // fusion.a.<class> else .default
        let fused = a * llrA + (1 - a) * llrB; // fuse
        if (!isFiniteNum(fused)) fused = -30; // NaN → -30
        fused = clamp(fused, -clip, clip); // clip AFTER fusing
        const prev = bestByClass[alt.cls];
        if (!prev || fused > prev.fused) {
          bestByClass[alt.cls] = { fused, alt }; // strict > keeps first on tie
        }
      }

      // step 09: flag when status lets it show AND fused STRICTLY greater
      const order = classesOrder ?? Object.keys(bestByClass);
      for (const cls of order) {
        const best = bestByClass[cls];
        if (!best) continue;
        const st = reader.statusOfClass(cls); // validated/experimental/unverified/off
        const tau = reader.threshold(cls, set); // sites.<class>.thresholds.<set>
        // "Compute every value whatever the status" — computed above;
        // "the status and the checks chosen decide only whether a flag shows."
        if (tau == null) continue; // no threshold for this class/set → no flag
        if (!statusAllows(st, statusOpts)) continue;
        if (best.fused <= tau) continue; // strictly greater: equal is not flagged
        const notValidated = st !== 'validated';
        sites.push({
          wordIndex,
          unitIndex: i,
          cls: cls as SiteClass,
          expectedPh: best.alt.expectedWindow,
          predictedPh: best.alt.window,
          fused: best.fused,
          notValidatedYet: notValidated || undefined,
          rule: this._ruleForSiteClass(cls as SiteClass, best.alt.window, surah, ayah, wordIndex),
        });
      }
    }

    /* ── Step 11: Madd (lengthening) ────────────────────────────────────── */
    const madd = this._evaluateMadd(P, spans, reader, set, statusOpts, join, sites);

    /* ── Step 12: Qalqalah ──────────────────────────────────────────────── */
    this._evaluateQalqalah(P, spans, attrQ, reader, set, statusOpts, sites);

    /* ── Step 13: Gemination (shadda) ───────────────────────────────────── */
    this._evaluateGemination(P, spans, gem, reader, set, statusOpts, join, sites);

    /* ── Step 14: the per-word readout ──────────────────────────────────── */
    this._evaluateWordReadout(P, A, B, llA_P, llB_P, reader, statusOpts, sites);

    /* ── Assemble per-word verdicts (Natlu taxonomy: green / yellow) ────── */
    const byWord = new Map<number, ReciterError[]>();
    for (const s of sites) {
      const err: ReciterError = {
        errorType: 'tajweed',
        expectedPh: s.expectedPh,
        predictedPh: s.predictedPh,
        expectedRule: s.rule,
      };
      const hydrated = hydrateReciterError(err, {
        wordRules: this.deps.wordRulesProvider?.(surah, ayah, s.wordIndex),
        config: this.deps.config,
      });
      const list = byWord.get(s.wordIndex) ?? [];
      list.push(hydrated);
      byWord.set(s.wordIndex, list);
    }
    const words: WordVerdict[] = [];
    for (let w = 0; w < P.words; w++) {
      const errors = byWord.get(w) ?? [];
      words.push({
        wordIndex: w,
        status: errors.length > 0 ? WordStatus.Yellow : WordStatus.Green,
        errors,
      });
    }

    return {
      surah,
      ayah,
      words,
      sites,
      madd,
      heardOnly: false,
      calibrationSha256: cal.sha256,
      setUsed: set,
    };
  }

  private _firstContext(cal: Calibration): string {
    const j = cal.json as any;
    if (j?.contexts && Object.keys(j.contexts).length > 0) return Object.keys(j.contexts)[0];
    return 'default';
  }

  private _heard(
    surah: number,
    ayah: number,
    reason: TakeEvaluation['heardOnlyReason'],
    words = 0,
  ): TakeEvaluation {
    return {
      surah,
      ayah,
      words: Array.from({ length: words }, (_, w) => ({
        wordIndex: w,
        status: WordStatus.Neutral,
        errors: [],
      })),
      sites: [],
      madd: [],
      heardOnly: true,
      heardOnlyReason: reason,
    };
  }

  /* ── Step 11 (exact): lengthening ───────────────────────────────────────
   * "Each long vowel that the dataset join gives a `length` (a phone of kind
   *  `madd`) has an entry: class lazim … muttasil … free … else fixed2; its
   *  counts are the `scoring` of its `length`. The last word is read with its
   *  stop: there, a long vowel followed by exactly one more unit, one of the 28
   *  consonants, is `free` with counts 2, 4 and 6 when its entry was fixed2 or
   *  it had none. The ratio r is the long vowel's span length over the median
   *  span length of the path's short vowels (31, 32 and 33; for an even number,
   *  the mean of the two in the middle); with fewer than madd.min_short_vowels
   *  short vowels there is no reading … The cuts are madd.preset_cuts.<set>.<class>,
   *  else madd.cuts.<class>, and for a class with no cuts the free ones …
   *  Flag the vowel when its count is not one of its counts. The lazim class
   *  shows only where both madd.status (or madd chosen) and madd.cuts.lazim.status
   *  (or lazim chosen) let it."                                              */
  private _evaluateMadd(
    P: UnitPath,
    spans: UnitSpan[],
    reader: CalibrationReader,
    set: ThresholdSet,
    statusOpts: { optInExperimental: boolean; optInUnverified: boolean },
    join: AyahPhoneticJoin | null,
    sites: SiteFlag[],
  ): MaddItem[] {
    const items: MaddItem[] = [];
    if (!join) return items; // no join → no lengthening entries → no reading

    // short-vowel span lengths of the path (31, 32, 33)
    const shortSpans: number[] = [];
    for (let i = 0; i < P.ids.length; i++) {
      if (isShortVowel(P.ids[i])) {
        const sp = spans[i];
        if (sp && sp.endFrame > sp.startFrame) shortSpans.push(sp.endFrame - sp.startFrame);
      }
    }
    const enoughShort = shortSpans.length >= reader.maddMinShortVowels();
    const med = medianMean(shortSpans); // even → mean of the two in the middle

    const maddOk = statusAllows(reader.maddStatus(), statusOpts);
    const lazimOk = statusAllows(reader.maddStatus(), statusOpts) && statusAllows(reader.lazimStatus(), statusOpts);

    const entryByUnit = new Map<number, LengtheningEntry>();
    for (const e of join.lengthening) entryByUnit.set(e.unit, e);

    for (let i = 0; i < P.ids.length; i++) {
      const id = P.ids[i];
      if (!isLongVowel(id)) continue;

      let entry = entryByUnit.get(i) ?? null;
      let cls: MaddClass;
      let counts: number[];
      if (entry) {
        cls = entry.cls;
        counts = entry.counts;
      } else {
        cls = 'fixed2';
        counts = [2];
      }

      // "The last word is read with its stop: there, a long vowel followed by
      //  exactly one more unit, one of the 28 consonants, is free with counts
      //  2, 4 and 6 when its entry was fixed2 or it had none."
      // (The long vowel is NOT the last unit of the word here — the following
      //  consonant is; so no isLastOfWord condition applies.)
      {
        const inLastWord = P.wordOf[i] === P.words - 1;
        const followedByOneConsonant =
          i + 2 === P.ids.length && isConsonant(P.ids[i + 1]);
        if (inLastWord && followedByOneConsonant && (entry == null || entry.cls === 'fixed2')) {
          cls = 'free';
          counts = [2, 4, 6];
        }
      }

      const sp = spans[i];
      const hasSpan = !!sp && sp.endFrame > sp.startFrame;
      let ratio: number | null = null;
      let count: number | null = null;
      let flagged = false;

      if (enoughShort && hasSpan) {
        ratio = (sp.endFrame - sp.startFrame) / (med || 1);
        // cuts: madd.preset_cuts.<set>.<class>, else madd.cuts.<class>,
        // and for a class with no cuts the free ones
        const cuts =
          reader.maddCuts(set, cls) ??
          reader.maddCuts(set, 'free') ??
          '2|4,4|6';
        count = maddCountFromRatio(ratio, cuts);
        flagged = !counts.includes(count);
      }

      const shows = cls === 'lazim' ? lazimOk : maddOk;
      const willFlag = flagged && shows;

      items.push({ unit: i, cls, counts, ratio, count, flagged: willFlag });

      if (willFlag) {
        sites.push({
          wordIndex: P.wordOf[i],
          unitIndex: i,
          cls: 'madd',
          expectedPh: [id],
          predictedPh: [id],
          notValidatedYet: (cls === 'lazim' ? reader.lazimStatus() : reader.maddStatus()) !== 'validated' || undefined,
          rule: this._maddRule(cls, counts),
        });
      }
    }
    return items;
  }

  private _maddRule(cls: MaddClass, counts: number[]): TajweedRule {
    const ruleId = cls === 'lazim' ? 6 : cls === 'muttasil' ? 3 : cls === 'free' ? 5 : 1;
    return instantiateTajweedRule(
      { ruleId, nameAr: '', nameEn: '', goldenLen: counts[0] ?? 2 },
      this.deps.config,
    );
  }

  /* ── Step 12 (exact): qalqalah ──────────────────────────────────────────
   * "A site is each of the five qalqalah letters (ids 3, 6, 9, 17 and 22) with
   *  no vowel after it. With e the end of its span: P(burst) is the mean of
   *  attr_qalqalah classes 1 plus 2 over frames e + 2 to e + 13 (12 frames),
   *  or to the last frame of the take if it comes first; no reading, and no
   *  flag, when frame e + 2 does not exist. Flag 'qalqalah missing' when
   *  P(burst) is below qalqalah.preset_tau.<set>, else qalqalah.tau."
   *  Status note (docs/feedback): 4.0.0 marks qalqalah `experimental`.       */
  private _evaluateQalqalah(
    P: UnitPath,
    spans: UnitSpan[],
    attrQ: number[][] | null,
    reader: CalibrationReader,
    set: ThresholdSet,
    statusOpts: { optInExperimental: boolean; optInUnverified: boolean },
    sites: SiteFlag[],
  ): void {
    if (!attrQ) return;
    const st = reader.qalqalahStatus();
    if (!statusAllows(st, statusOpts)) return; // off / not opted in → no flag
    for (let i = 0; i < P.ids.length; i++) {
      const id = P.ids[i];
      if (!QALQALAH_IDS.includes(id)) continue;
      // no vowel after it
      if (i + 1 < P.ids.length && isVowel(P.ids[i + 1])) continue;
      const sp = spans[i];
      if (!sp || sp.endFrame <= sp.startFrame) continue;
      const e = sp.endFrame; // "the frame after its last" — the doc's `e`
      if (e + 2 >= attrQ.length) continue; // "no reading when frame e+2 does not exist"
      const lastFrame = Math.min(e + 13, attrQ.length - 1);
      let sum = 0;
      let n = 0;
      for (let f = e + 2; f <= lastFrame; f++) {
        const p1 = Math.exp(attrQ[f][1] ?? NEG_INF);
        const p2 = Math.exp(attrQ[f][2] ?? NEG_INF);
        sum += p1 + p2;
        n++;
      }
      const pBurst = n > 0 ? sum / n : 0;
      const tau = reader.qalqalahTau(set);
      if (tau == null) continue;
      if (pBurst < tau) {
        sites.push({
          wordIndex: P.wordOf[i],
          unitIndex: i,
          cls: 'qalqalah',
          expectedPh: [id],
          predictedPh: [id],
          notValidatedYet: st !== 'validated' || undefined,
          rule: instantiateTajweedRule(
            { ruleId: 0, nameAr: 'قلقلة', nameEn: 'Qalqalah', goldenLen: 1 },
            this.deps.config,
          ),
        });
      }
    }
  }

  /* ── Step 13 (exact): gemination ─────────────────────────────────────────
   * "A site is each geminate letter of the dataset join. P(held) is the mean
   *  of `gem` class 1 over the letter's span (at least its first frame).
   *  Flag 'shadda missing' when P(held) is below gemination.preset_tau.<set>,
   *  else gemination.tau."
   *  Status note (docs/feedback): 4.0.0 marks gemination `off`.             */
  private _evaluateGemination(
    P: UnitPath,
    spans: UnitSpan[],
    gem: number[][] | null,
    reader: CalibrationReader,
    set: ThresholdSet,
    statusOpts: { optInExperimental: boolean; optInUnverified: boolean },
    join: AyahPhoneticJoin | null,
    sites: SiteFlag[],
  ): void {
    if (!gem || !join) return; // "A site is each geminate letter of the dataset join"
    const st = reader.geminationStatus();
    if (!statusAllows(st, statusOpts)) return; // 4.0.0: off → never flags
    for (const unitIdx of join.geminate) {
      if (unitIdx < 0 || unitIdx >= P.ids.length) continue;
      const sp = spans[unitIdx];
      if (!sp) continue;
      const firstF = sp.startFrame;
      const endF = Math.max(sp.endFrame, sp.startFrame + 1); // "at least its first frame"
      let sum = 0;
      let n = 0;
      for (let f = firstF; f < endF && f < gem.length; f++) {
        sum += Math.exp(gem[f]?.[1] ?? NEG_INF);
        n++;
      }
      const pHeld = n > 0 ? sum / n : 0;
      const tau = reader.geminationTau(set);
      if (tau == null) continue;
      if (pHeld < tau) {
        const id = P.ids[unitIdx];
        sites.push({
          wordIndex: P.wordOf[unitIdx],
          unitIndex: unitIdx,
          cls: 'gemination',
          expectedPh: [id, id], // a geminate is one held unit — shown doubled
          predictedPh: [id],
          notValidatedYet: st !== 'validated' || undefined,
          rule: instantiateTajweedRule(
            { ruleId: 9, nameAr: 'شدّة', nameEn: 'Shaddah', goldenLen: 1 },
            this.deps.config,
          ),
        });
      }
    }
  }

  /* ── Step 14 (exact): the per-word readout ───────────────────────────────
   * "… when the context has a `word` block. For each word, the window is all
   *  its units, and its alternatives are those of step 5 over that window,
   *  leaving out one that empties it, whatever the status of their site
   *  class. The word's value is the largest fused value of step 7, the first
   *  on a tie. Flag the word when its value is at least the larger of
   *  word.presets.<set>.tau and word.floor. The word's sets are strict,
   *  general and beginner; use strict unless the learner or you chose
   *  another."                                                              */
  private _evaluateWordReadout(
    P: UnitPath,
    A: number[][],
    B: number[][],
    llA_P: number,
    llB_P: number,
    reader: CalibrationReader,
    statusOpts: { optInExperimental: boolean; optInUnverified: boolean },
    sites: SiteFlag[],
  ): void {
    if (!reader.hasWordBlock()) return; // "when the context has a word block"
    const wst = reader.wordStatusOf();
    if (!statusAllows(wst, statusOpts)) return;

    const wordSet: WordThresholdSet = this.deps.config.wordLevel ?? 'strict';
    const wordTau = reader.wordTau(wordSet);
    const floor = reader.wordFloor();
    if (wordTau == null) return;
    const bound = Math.max(wordTau, floor);
    const clip = reader.fusionClip();

    for (let w = 0; w < P.words; w++) {
      const [start, end] = P.wordRanges[w];
      if (start < 0 || end <= start) continue;
      const windowLen = end - start;
      // alternatives of step 5 over the whole-word window, leaving out one
      // that empties it
      const alts = buildAlternatives(P, start, windowLen).filter((a) => a.window.length > 0);
      let bestFused = NEG_INF;
      for (const alt of alts) {
        const llA_S = ctcLogLikelihood(buildTarget(alt.ids), A);
        const llB_S = ctcLogLikelihood(buildTarget(alt.ids), B);
        const llrA = llA_S - llA_P;
        const llrB = llB_S - llB_P;
        const a = reader.fusionWeight(alt.cls);
        let fused = a * llrA + (1 - a) * llrB;
        if (!isFiniteNum(fused)) fused = -30;
        fused = clamp(fused, -clip, clip);
        if (fused > bestFused) bestFused = fused; // first on a tie → strict >
      }
      // "Flag the word when its value is AT LEAST the larger of …" — ≥, not >
      if (isFiniteNum(bestFused) && bestFused >= bound) {
        sites.push({
          wordIndex: w,
          unitIndex: start,
          cls: 'word',
          expectedPh: P.ids.slice(start, end),
          predictedPh: P.ids.slice(start, end),
          fused: bestFused,
          notValidatedYet: wst !== 'validated' || undefined,
          rule: instantiateTajweedRule(
            { ruleId: 0, nameAr: 'خطأ في الكلمة', nameEn: 'Word-level difference', goldenLen: 0 },
            this.deps.config,
          ),
        });
      }
    }
  }

  /* ── Rule metadata for site classes (Natlu taxonomy glue) ──────────────
   * docs/engine "Which rule id": "The site classes and the per-word readout
   * (a letter or a vowel heard in place of another) have no tajweed rule: no
   * citation." So these are DESCRIPTIVE names, not rulings.                 */
  private _ruleForSiteClass(
    cls: SiteClass,
    predicted: number[],
    surah: number,
    ayah: number,
    wordIndex: number,
  ): TajweedRule {
    // Prefer the app's canonical word rules (Natlu verse.wordRules) when given.
    const wrs = this.deps.wordRulesProvider?.(surah, ayah, wordIndex);
    if (wrs && wrs.length > 0 && (cls === 'short_to_long' || cls === 'long_to_short')) {
      const m = wrs.find((r) => r.goldenLen === predicted.length) ?? wrs[0];
      return instantiateTajweedRule(m, this.deps.config);
    }
    const nameMap: Record<SiteClass, [string, string]> = {
      short_to_long: ['حركة قصيرة نُطقت طويلة', 'Short vowel read long'],
      long_to_short: ['مدّ نُطق قصيرًا', 'Long vowel read short'],
      vowel_sub: ['حركة في موضع حركة أخرى', 'A vowel heard in place of another'],
      cons_sub: ['حرف في موضع حرف آخر', 'A consonant heard in place of another'],
      vowel_del: ['حركة محذوفة', 'Vowel deletion'],
      cons_del: ['حرف محذوف', 'Consonant deletion'],
      vowel_ins: ['حركة زائدة', 'Vowel insertion'],
    };
    const [ar, en] = nameMap[cls];
    return { ruleId: 0, nameAr: ar, nameEn: en };
  }
}

/* ── small numeric utils ── */

/** median of short-vowel spans; "for an even number of them, the mean of the
 *  two in the middle" (step 11, verbatim). */
export function medianMean(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
