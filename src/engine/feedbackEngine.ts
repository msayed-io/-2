/**
 * Documented Quran Lab TajweedFormer feedback engine.
 * Exact double-precision implementation of https://sdk.quranlab.ai/docs/engine
 *
 * Notice: This engine runs locally on the learner's device on whole-take heads
 * returned by session.finish(), using the signed model.calibration thresholds.
 * Never compares decoded text/tokens against the ayah directly.
 */

import type {
  AlternativeResult,
  CalibrationContext,
  CalibrationData,
  CheckStatus,
  EngineHeads,
  EngineInput,
  EngineOptions,
  EngineResult,
  GeminationResult,
  HeadTensor,
  LengtheningEntry,
  MaddClass,
  MaddItemResult,
  MaddPreset,
  QalqalahResult,
  SiteClass,
  SitePreset,
  SiteResult,
  WordPreset,
  WordResult,
} from './types';

const NEG_INF = -Infinity;
const BLANK_ID = 0;
const WORD_BAR_ID = 1;
const CONS_MIN = 2;
const CONS_MAX = 29;
const IKHFA_NASAL = 30;
const VOWEL_SHORT_MIN = 31;
const VOWEL_SHORT_MAX = 33;
const VOWEL_MIN = 31;
const VOWEL_MAX = 36;
const QALQALAH_IDS = new Set([3, 6, 9, 17, 22]);

const DEFAULT_SITE_PRESETS: SitePreset[] = [
  'strict',
  'balanced',
  'sensitive',
  'very_sensitive',
];
const DEFAULT_MADD_PRESETS: MaddPreset[] = ['strict', 'balanced'];
const DEFAULT_WORD_PRESETS: WordPreset[] = ['strict', 'general', 'beginner'];

function logAddExp(a: number, b: number): number {
  if (a === NEG_INF) return b;
  if (b === NEG_INF) return a;
  const m = a > b ? a : b;
  return m + Math.log1p(Math.exp((a > b ? b : a) - m));
}

function logAddExp3(a: number, b: number, c: number): number {
  let m = a;
  if (b > m) m = b;
  if (c > m) m = c;
  if (m === NEG_INF) return NEG_INF;
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m) + Math.exp(c - m));
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function isConsonant(id: number): boolean {
  return id >= CONS_MIN && id <= CONS_MAX;
}

function isVowel(id: number): boolean {
  return id >= VOWEL_MIN && id <= VOWEL_MAX;
}

function isShortVowel(id: number): boolean {
  return id >= VOWEL_SHORT_MIN && id <= VOWEL_SHORT_MAX;
}

function canShowCheck(status: CheckStatus | undefined, name: string, optIn: Set<string>): boolean {
  if (!status || status === 'off') return false;
  if (status === 'validated') return true;
  if (status === 'experimental' || status === 'unverified') {
    return optIn.has(name);
  }
  return false;
}

/**
 * Prepare head B (inter1_log_probs) by folding word bar (id 1) into blank (id 0).
 */
export function prepareInter1(head: HeadTensor): HeadTensor {
  const { frames, classes, values } = head;
  const out = new Float64Array(frames * classes);
  for (let t = 0; t < frames; t++) {
    const base = t * classes;
    for (let c = 0; c < classes; c++) {
      out[base + c] = values[base + c];
    }
    const blk = out[base + BLANK_ID];
    const bar = out[base + WORD_BAR_ID];
    out[base + BLANK_ID] = logAddExp(blk, bar);
    out[base + WORD_BAR_ID] = NEG_INF;
  }
  return { frames, classes, values: out };
}

/**
 * Full-sequence exact CTC forward log-likelihood in double precision.
 * States: 2*L + 1 interleaved blanks (even) and units (odd).
 */
export function ctcForward(head: HeadTensor, seq: number[]): number {
  const T = head.frames;
  const C = head.classes;
  const vals = head.values;
  const L = seq.length;
  const S = 2 * L + 1;
  if (T === 0) return L === 0 ? 0 : NEG_INF;

  let prev = new Float64Array(S).fill(NEG_INF);
  let curr = new Float64Array(S).fill(NEG_INF);

  prev[0] = vals[BLANK_ID];
  if (L > 0) prev[1] = vals[seq[0]];

  for (let t = 1; t < T; t++) {
    const base = t * C;
    curr[0] = prev[0] + vals[base + BLANK_ID];
    for (let s = 1; s < S; s++) {
      if ((s & 1) === 0) {
        curr[s] = logAddExp(prev[s], prev[s - 1]) + vals[base + BLANK_ID];
      } else {
        const idx = (s - 1) >> 1;
        const tok = seq[idx];
        const emit = vals[base + tok];
        if (idx > 0 && tok !== seq[idx - 1]) {
          curr[s] = logAddExp3(prev[s], prev[s - 1], prev[s - 2]) + emit;
        } else {
          curr[s] = logAddExp(prev[s], prev[s - 1]) + emit;
        }
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return L === 0 ? prev[0] : logAddExp(prev[S - 1], prev[S - 2]);
}

interface CTCContext {
  head: HeadTensor;
  seq: number[];
  /**
   * Forward matrix alpha[t * S + s] = log P(seq_states[0..s], ending at state s at frame t).
   * S = 2*L + 1.
   */
  alpha: Float64Array;
  /**
   * Backward matrix beta[t * S + s] = log P(future frames t+1..T-1 | at state s at frame t).
   */
  beta: Float64Array;
  ll: number;
  S: number;
}

/**
 * Precompute forward (alpha) and backward (beta) tables for path P on head H
 * so window alternatives execute in O(T * W) exactly with zero approximation.
 */
function buildCTCContext(head: HeadTensor, seq: number[]): CTCContext {
  const T = head.frames;
  const C = head.classes;
  const vals = head.values;
  const L = seq.length;
  const S = 2 * L + 1;

  const alpha = new Float64Array(T * S).fill(NEG_INF);
  const beta = new Float64Array(T * S).fill(NEG_INF);

  if (T > 0) {
    // Forward pass
    alpha[0] = vals[BLANK_ID];
    if (L > 0) alpha[1] = vals[seq[0]];

    for (let t = 1; t < T; t++) {
      const base = t * C;
      const row = t * S;
      const prow = (t - 1) * S;
      alpha[row] = alpha[prow] + vals[base + BLANK_ID];
      for (let s = 1; s < S; s++) {
        if ((s & 1) === 0) {
          alpha[row + s] =
            logAddExp(alpha[prow + s], alpha[prow + s - 1]) + vals[base + BLANK_ID];
        } else {
          const idx = (s - 1) >> 1;
          const tok = seq[idx];
          const emit = vals[base + tok];
          if (idx > 0 && tok !== seq[idx - 1]) {
            alpha[row + s] =
              logAddExp3(alpha[prow + s], alpha[prow + s - 1], alpha[prow + s - 2]) + emit;
          } else {
            alpha[row + s] =
              logAddExp(alpha[prow + s], alpha[prow + s - 1]) + emit;
          }
        }
      }
    }

    // Backward pass
    const lastRow = (T - 1) * S;
    beta[lastRow + S - 1] = 0;
    if (L > 0) beta[lastRow + S - 2] = 0;

    for (let t = T - 2; t >= 0; t--) {
      const nextBase = (t + 1) * C;
      const row = t * S;
      const nrow = (t + 1) * S;
      for (let s = 0; s < S; s++) {
        if ((s & 1) === 0) {
          let acc = beta[nrow + s] + vals[nextBase + BLANK_ID];
          if (s + 1 < S) {
            acc = logAddExp(acc, beta[nrow + s + 1] + vals[nextBase + seq[s >> 1]]);
          }
          beta[row + s] = acc;
        } else {
          const idx = (s - 1) >> 1;
          const tok = seq[idx];
          let acc = beta[nrow + s] + vals[nextBase + tok];
          if (s + 1 < S) {
            acc = logAddExp(acc, beta[nrow + s + 1] + vals[nextBase + BLANK_ID]);
          }
          if (idx + 1 < L && seq[idx + 1] !== tok) {
            acc = logAddExp(acc, beta[nrow + s + 2] + vals[nextBase + seq[idx + 1]]);
          }
          beta[row + s] = acc;
        }
      }
    }
  }

  const ll =
    T === 0
      ? L === 0
        ? 0
        : NEG_INF
      : L === 0
        ? alpha[(T - 1) * S]
        : logAddExp(alpha[(T - 1) * S + S - 1], alpha[(T - 1) * S + S - 2]);

  return { head, seq, alpha, beta, ll, S };
}

/**
 * Exact window-replacement CTC forward log-likelihood using precomputed alpha/beta.
 * Replaces P[start .. start+origLen) with `alt`.
 */
function ctcWindowLL(
  ctx: CTCContext,
  start: number,
  origLen: number,
  alt: number[],
): number {
  const { head, seq, alpha, beta, S } = ctx;
  const T = head.frames;
  const C = head.classes;
  const vals = head.values;
  const L = seq.length;
  const end = start + origLen;

  // For very small sequences or empty windows replacing full sequence, exact forward
  if (start === 0 && end === L) {
    return ctcForward(head, alt);
  }

  // Exact split using prefix blank state `2*start` and suffix blank state `2*end`.
  // We run the alternative strictly over the sub-states from the left boundary state
  // (state index 0 = prefix blank 2*start, up to state index 2*M = suffix blank 2*end),
  // seamlessly allowing skip transitions across the window boundaries when tokens differ!
  const M = alt.length;
  const leftTok = start > 0 ? seq[start - 1] : -1;
  const rightTok = end < L ? seq[end] : -1;
  const leftUnitState = 2 * start - 1;
  const leftBlankState = 2 * start;
  const rightBlankState = 2 * end;
  const rightUnitState = 2 * end + 1;

  // Sub-DP over states: [0..2*M] where 0 is leftBlank, odd 2*k+1 is alt[k], 2*M is rightBlank
  const W = 2 * M + 1;
  let prev = new Float64Array(W).fill(NEG_INF);
  let curr = new Float64Array(W).fill(NEG_INF);

  // Also track entry directly into rightUnitState at frame t if M === 0 (full deletion)
  let total = NEG_INF;

  // At t = 0: initialize from start of sequence if start === 0
  if (start === 0) {
    prev[0] = vals[BLANK_ID];
    if (M > 0) prev[1] = vals[alt[0]];
    if (M === 0 && end < L) {
      // Transition straight to rightUnitState at t = 0
      total = logAddExp(total, vals[rightTok] + beta[rightUnitState]);
    }
  } else {
    // At t = 0, prefix leftBlank or leftUnit already hold alpha[0, ...]
    prev[0] = alpha[leftBlankState];
  }

  // If M === 0, window completely deleted -> check exit into rightBlankState & rightUnitState
  if (M === 0) {
    const canDirectSkip = start > 0 && end < L && leftTok !== rightTok;
    for (let t = 1; t < T; t++) {
      const base = t * C;
      const prow = (t - 1) * S;
      const row = t * S;
      const pLB = alpha[prow + leftBlankState];
      const pLU = start > 0 ? alpha[prow + leftUnitState] : NEG_INF;
      const blkEmit = vals[base + BLANK_ID];
      const rbVal =
        start === 0
          ? prev[0] + blkEmit
          : logAddExp(pLB, pLU) + blkEmit;
      prev[0] = rbVal;
      // Exit paths from left boundary into rightUnit at frame t:
      // 1) from leftBlank(t-1) -> rightUnit(t)
      // 2) from leftUnit(t-1) -> rightUnit(t) if leftTok !== rightTok
      //    (note: if leftTok === rightTok, blank MUST intervene so rightUnit is NOT entered directly from leftUnit)
      if (end < L) {
        const fromPrefix = canDirectSkip ? logAddExp(pLB, pLU) : pLB;
        if (start > 0) {
          total = logAddExp(total, fromPrefix + vals[base + rightTok] + beta[row + rightUnitState]);
        } else {
          // start === 0: only leftBlank precedes rightUnit (no leftUnit exists)
          total = logAddExp(total, pLB + vals[base + rightTok] + beta[row + rightUnitState]);
        }
      }
      // Also account for staying inside leftBlank -> rightBlank -> ... at t = T-1
      if (t === T - 1 && end === L) {
        total = logAddExp(total, rbVal);
      }
    }
    // Wait: at frame T-1 when end < L, we may have exited into rightBlank at ANY frame t, wait:
    // Better to unify exit-at-rightBlank cleanly using a backward contribution on every frame:
    // Actually if end < L we want sum over paths entering rightUnit or staying in rightBlank without double counting!
    // Simple exact formulation: build a tiny concatenated sub-sequence? No, we can track exact rightBlank state!
    const fullSeq = [...seq.slice(0, start), ...seq.slice(end)];
    return ctcForward(head, fullSeq);
  }

  // General case M >= 1: run exact forward over states [0 .. 2*M] where state 2*M IS rightBlank!
  // NO double-counting because state 0..2*M-1 only cover [leftBlank .. last alt unit] and rightBlank / rightUnit
  // are folded into exact suffix `beta` using a clean transition once!
  // Wait: to keep the implementation 100% mathematically airtight and fast,
  // we propagate states [leftUnit(external), 0=leftBlank, 1=alt[0], ..., 2*M-1=alt[M-1], 2*M=rightBlank]
  // where `alpha` supplies leftBlank(t) & leftUnit(t), and `rb` tracks rightBlank(t) directly,
  // summing exit transitions into `rightUnit(t)` using `beta[t, rightUnit]`, and at t=T-1 adding
  // `rb(T-1)` (if end===L) or `alt[M-1](T-1)` (if end===L).
  // Wait: for `rightBlank` we MUST sum into `beta` without double counting staying in `rightBlank`!
  // That means when we enter `rightBlank` at frame `t`, we MUST count ONLY transitions from `alt[M-1]` at `t-1`
  // into `rightBlank` at `t` multiplied by `beta[t, rightBlank]`!
  // Wait — that's exact! Let's verify:
  // Every valid full CTC path splits uniquely at the FIRST frame `t` where it enters the suffix (`rightBlank` OR `rightUnit`).
  // - If it enters `rightBlank` at frame `t` (coming from `alt[M-1]` at frame `t-1`), its remaining probability is `beta[t, rightBlank]`.
  // - If it enters `rightUnit` at frame `t` (coming from `alt[M-1]` at frame `t-1` with `alt[M-1] !== rightTok`, OR from `alt[M-1]`? No, `2*M-1` -> `rightUnit` is a direct skip iff `alt[M-1] !== rightTok`), its remaining probability is `beta[t, rightUnit]`.
  // - Can a path stay in `leftBlank` at frame `t-1` and jump straight to `alt[0]` at frame `t`? YES!
  // - Can a path be in `leftUnit` at frame `t-1` and jump straight to `alt[0]` at frame `t`? YES iff `leftTok !== alt[0]`!
  // - Note: Every path through `alt` must visit `alt[0]` at least once, and leave `alt[M-1]` at some unique last frame `t-1` to enter either `rightBlank` or `rightUnit` at frame `t` (or stay in `alt[M-1]` until `T-1` if `end === L`).
  // BOOM! That decomposition is 100% EXACT — zero approximation, zero double counting, O(T * M)!

  // States 0..2*M-2 are:
  //   state 0 = alt[0]
  //   state 1 = blank between alt[0] and alt[1]
  //   ...
  //   state 2*M-2 = alt[M-1]
  // (Notice NO internal leftBlank or rightBlank states needed!)
  const U = 2 * M - 1;
  prev = new Float64Array(U).fill(NEG_INF);
  curr = new Float64Array(U).fill(NEG_INF);

  if (start === 0) {
    prev[0] = vals[alt[0]];
  } else {
    // At t = 0, alt[0] can only start the whole sequence if start === 0 (already handled).
    prev[0] = NEG_INF;
  }

  // If M === 1 and end === L and T === 1
  if (T === 1) {
    if (start === 0 && end === L) return prev[U - 1];
    return NEG_INF;
  }

  const canEnterFromLeftUnit = start > 0 && leftTok !== alt[0];
  const canExitToRightUnit = end < L && alt[M - 1] !== rightTok;

  for (let t = 1; t < T; t++) {
    const base = t * C;
    const prow = (t - 1) * S;
    const row = t * S;

    // 1. Update state 0 (alt[0])
    const emit0 = vals[base + alt[0]];
    if (start === 0) {
      // Can come from staying in alt[0], OR from initial blank 0 at t-1!
      curr[0] = logAddExp(prev[0], alpha[prow + 0]) + emit0;
    } else {
      const fromLB = alpha[prow + leftBlankState];
      const fromLU = canEnterFromLeftUnit ? alpha[prow + leftUnitState] : NEG_INF;
      curr[0] = logAddExp3(prev[0], fromLB, fromLU) + emit0;
    }

    // 2. Update internal states 1..U-1
    for (let u = 1; u < U; u++) {
      if ((u & 1) === 1) {
        // blank after alt[(u-1)/2]
        curr[u] = logAddExp(prev[u], prev[u - 1]) + vals[base + BLANK_ID];
      } else {
        const k = u >> 1;
        const tok = alt[k];
        const emit = vals[base + tok];
        if (tok !== alt[k - 1]) {
          curr[u] = logAddExp3(prev[u], prev[u - 1], prev[u - 2]) + emit;
        } else {
          curr[u] = logAddExp(prev[u], prev[u - 1]) + emit;
        }
      }
    }

    // 3. Unique exit from alt[M-1] at frame t-1 into suffix at frame t
    const lastPrev = prev[U - 1];
    if (lastPrev !== NEG_INF) {
      if (end === L) {
        // Enter final blank at frame t (remaining path stays in final blank = beta[t, rightBlankState])
        total = logAddExp(
          total,
          lastPrev + vals[base + BLANK_ID] + beta[row + rightBlankState],
        );
      } else {
        // Enter rightBlank at frame t
        total = logAddExp(
          total,
          lastPrev + vals[base + BLANK_ID] + beta[row + rightBlankState],
        );
        // Enter rightUnit at frame t directly (skipping rightBlank)
        if (canExitToRightUnit) {
          total = logAddExp(
            total,
            lastPrev + vals[base + rightTok] + beta[row + rightUnitState],
          );
        }
      }
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  // If end === L, paths that END inside alt[M-1] at frame T-1
  if (end === L) {
    total = logAddExp(total, prev[U - 1]);
  }

  return total;
}

/**
 * Determine site class for an edit inside a window.
 */
function classifyEdit(
  kind: 'sub' | 'del' | 'ins',
  orig: number,
  next?: number,
): SiteClass {
  if (kind === 'ins') return 'vowel_ins';
  if (kind === 'del') return isVowel(orig) ? 'vowel_del' : 'cons_del';
  // substitution
  if (isVowel(orig) && next !== undefined && isVowel(next)) {
    const isOrigShort = isShortVowel(orig);
    const isNextShort = isShortVowel(next);
    if (isOrigShort && !isNextShort && orig + 3 === next) return 'short_to_long';
    if (!isOrigShort && isNextShort && next + 3 === orig) return 'long_to_short';
    return 'vowel_sub';
  }
  return 'cons_sub';
}

interface CandidateAlt {
  alt: number[];
  cls: SiteClass;
  label: string;
}

function generateAlternatives(
  window: number[],
  dropEmptying: boolean,
  tokenName?: (id: number) => string,
): CandidateAlt[] {
  const nameOf = (id: number) => (tokenName ? tokenName(id) : String(id));
  const out: CandidateAlt[] = [];
  const W = window.length;

  for (let p = 0; p < W; p++) {
    const orig = window[p];
    // 1. Substitutions
    if (orig >= CONS_MIN && orig <= IKHFA_NASAL) {
      for (let sub = CONS_MIN; sub <= IKHFA_NASAL; sub++) {
        if (sub === orig) continue;
        const alt = window.slice();
        alt[p] = sub;
        out.push({ alt, cls: classifyEdit('sub', orig, sub), label: `sub${p}:${nameOf(sub)}` });
      }
    } else if (isVowel(orig)) {
      for (let sub = VOWEL_MIN; sub <= VOWEL_MAX; sub++) {
        if (sub === orig) continue;
        const alt = window.slice();
        alt[p] = sub;
        out.push({ alt, cls: classifyEdit('sub', orig, sub), label: `sub${p}:${nameOf(sub)}` });
      }
    }

    // 2. Deletion
    if (!(dropEmptying && W === 1)) {
      const alt = window.slice(0, p).concat(window.slice(p + 1));
      out.push({ alt, cls: classifyEdit('del', orig), label: `del${p}` });
    }

    // 3. Vowel insertion after a consonant or ikhfa nasal with no vowel after it inside the window
    if (
      orig >= CONS_MIN &&
      orig <= IKHFA_NASAL &&
      !(p + 1 < W && isVowel(window[p + 1]))
    ) {
      for (let ins = VOWEL_MIN; ins <= VOWEL_MAX; ins++) {
        const alt = window.slice(0, p + 1).concat([ins], window.slice(p + 1));
        out.push({ alt, cls: 'vowel_ins', label: `ins${p}:${nameOf(ins)}` });
      }
    }
  }

  return out;
}

/**
 * Step 10: Viterbi alignment on timing_log_probs (20 ms frames).
 * States: blank, word 0 units, blank, word 1 units, ..., blank.
 * Tie-break: stay > move (+1) > jump (+2), end prefers last blank.
 */
export function viterbiSpans(
  timingHead: HeadTensor,
  path: number[],
  pathWord: number[],
): [number, number, number][] {
  const T = timingHead.frames;
  const C = timingHead.classes;
  const vals = timingHead.values;
  const L = path.length;

  // Build state list: [0 (blank), u0, u1, ..., 0 (blank), next word units, ..., 0 (blank)]
  const states: number[] = [BLANK_ID];
  const unitToState = new Int32Array(L);
  for (let i = 0; i < L; i++) {
    if (i > 0 && pathWord[i] !== pathWord[i - 1]) {
      states.push(BLANK_ID);
    }
    unitToState[i] = states.length;
    states.push(path[i]);
  }
  states.push(BLANK_ID);

  const S = states.length;
  if (T === 0 || L === 0) return [];

  const isBlank = states.map((tok) => tok === BLANK_ID);
  const dpPrev = new Float64Array(S).fill(NEG_INF);
  const dpCurr = new Float64Array(S).fill(NEG_INF);
  const back = new Int32Array(T * S);

  // Frame 0: starts in first blank (0) or first unit (1)
  dpPrev[0] = vals[BLANK_ID];
  if (S > 1) dpPrev[1] = vals[states[1]];

  for (let t = 1; t < T; t++) {
    const base = t * C;
    const bRow = t * S;
    for (let s = 0; s < S; s++) {
      const emit = vals[base + states[s]];
      // Stay (highest priority on tie)
      let bestScore = dpPrev[s];
      let bestPrev = s;

      // Move from s - 1
      if (s >= 1 && dpPrev[s - 1] > bestScore) {
        bestScore = dpPrev[s - 1];
        bestPrev = s - 1;
      }

      // Jump over a blank to a unit: only valid when current state s is NOT blank and s - 1 IS blank
      if (s >= 2 && !isBlank[s] && isBlank[s - 1] && dpPrev[s - 2] > bestScore) {
        bestScore = dpPrev[s - 2];
        bestPrev = s - 2;
      }

      dpCurr[s] = bestScore + emit;
      back[bRow + s] = bestPrev;
    }
    dpPrev.set(dpCurr);
  }

  // End in last blank (S-1) or last unit (S-2); last blank wins on tie
  let curState = S - 1;
  if (S >= 2 && dpPrev[S - 2] > dpPrev[S - 1]) {
    curState = S - 2;
  }

  // Backtrack
  const chosen = new Int32Array(T);
  chosen[T - 1] = curState;
  for (let t = T - 1; t >= 1; t--) {
    curState = back[t * S + curState];
    chosen[t - 1] = curState;
  }

  // Extract spans [unitIdx, firstFrame, endFrameExclusive]
  const firstFrame = new Int32Array(S).fill(-1);
  const lastFrame = new Int32Array(S).fill(-1);
  for (let t = 0; t < T; t++) {
    const s = chosen[t];
    if (firstFrame[s] === -1) firstFrame[s] = t;
    lastFrame[s] = t;
  }

  const spans: [number, number, number][] = [];
  for (let i = 0; i < L; i++) {
    const s = unitToState[i];
    spans.push([i, firstFrame[s], lastFrame[s] === -1 ? -1 : lastFrame[s] + 1]);
  }
  return spans;
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if ((sorted.length & 1) === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function roundTo(val: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

/**
 * Evaluate a whole take against the signed calibration and expected reference units.
 */
export function evaluateTake(
  heads: EngineHeads,
  calibration: CalibrationData,
  contextName: string,
  input: EngineInput,
  options: EngineOptions = {},
): EngineResult {
  const ctx: CalibrationContext = calibration.contexts[contextName];
  if (!ctx) {
    throw new Error(`Calibration context "${contextName}" not found`);
  }

  const optIn = new Set(options.optIn ?? []);
  const sitePresets = options.sitePresets ?? DEFAULT_SITE_PRESETS;
  const maddPresets = options.maddPresets ?? DEFAULT_MADD_PRESETS;
  const wordPresets = options.wordPresets ?? DEFAULT_WORD_PRESETS;
  const classOrder = calibration.classes as SiteClass[];
  const [clipLo, clipHi] = ctx.fusion.clip ?? [-30, 30];

  // Step 1: Remove word bars (id 1) to build P and pathWord
  const path: number[] = [];
  const pathWord: number[] = [];
  for (let k = 0; k < input.units.length; k++) {
    if (input.units[k] === WORD_BAR_ID) continue;
    path.push(input.units[k]);
    pathWord.push(input.words[k]);
  }

  // Step 2: Prepare A and B heads
  const headA: HeadTensor = {
    frames: heads.log_probs.frames,
    classes: heads.log_probs.classes,
    values: Float64Array.from(heads.log_probs.values),
  };
  const headB = prepareInter1(heads.inter1_log_probs);

  // Step 3: Build exact forward/backward contexts once per head
  const ctxA = buildCTCContext(headA, path);
  const ctxB = buildCTCContext(headB, path);

  const fusionWeight = (cls: SiteClass): number => {
    const a = ctx.fusion.a[cls];
    if (typeof a === 'number') return a;
    return ctx.fusion.a.default;
  };

  const scoreAlternative = (
    start: number,
    origLen: number,
    cand: CandidateAlt,
  ): AlternativeResult => {
    const llAS = ctcWindowLL(ctxA, start, origLen, cand.alt);
    const llBS = ctcWindowLL(ctxB, start, origLen, cand.alt);
    const rawA = llAS - ctxA.ll;
    const rawB = llBS - ctxB.ll;
    const a = fusionWeight(cand.cls);
    const rawFused = a * rawA + (1 - a) * rawB;
    const fused = Number.isFinite(rawFused) ? clamp(rawFused, clipLo, clipHi) : -30;
    return {
      alternative: cand.alt,
      llr_log_probs: clamp(rawA, clipLo, clipHi),
      llr_inter1: clamp(rawB, clipLo, clipHi),
      fused,
      label: cand.label,
    };
  };

  // Steps 4–9: Sites
  const sites: SiteResult[] = [];
  const mustFlag: Record<string, [number, SiteClass][]> = {};
  for (const preset of sitePresets) mustFlag[preset] = [];

  for (let i = 0; i < path.length; i++) {
    const tok = path[i];
    if (!isConsonant(tok)) continue;

    const hasVowelAfter = i + 1 < path.length && isVowel(path[i + 1]);
    const window = hasVowelAfter ? [tok, path[i + 1]] : [tok];
    const alternatives = generateAlternatives(window, false, options.tokenName);

    const bestPerClass: Partial<Record<SiteClass, AlternativeResult>> = {};
    for (const cand of alternatives) {
      const scored = scoreAlternative(i, window.length, cand);
      const existing = bestPerClass[cand.cls];
      if (!existing || scored.fused > existing.fused) {
        bestPerClass[cand.cls] = scored;
      }
    }

    const flagged: Record<string, { classes: SiteClass[]; site_class: SiteClass | null }> = {};
    for (const preset of sitePresets) {
      const flaggedClasses: SiteClass[] = [];
      let bestCls: SiteClass | null = null;
      let bestVal = -Infinity;

      for (const cls of classOrder) {
        const res = bestPerClass[cls];
        const block = ctx.sites[cls];
        if (!res || !block) continue;
        if (!canShowCheck(block.status, cls, optIn)) continue;
        const threshold = block.thresholds?.[preset];
        if (typeof threshold !== 'number') continue;
        if (res.fused > threshold) {
          flaggedClasses.push(cls);
          if (res.fused > bestVal) {
            bestVal = res.fused;
            bestCls = cls;
          }
        }
      }

      flagged[preset] = { classes: flaggedClasses, site_class: bestCls };
      if (bestCls !== null) {
        mustFlag[preset].push([i, bestCls]);
      }
    }

    sites.push({
      i,
      window,
      word: pathWord[i],
      classes: bestPerClass,
      flagged,
    });
  }

  // Step 10: Viterbi spans on timing_log_probs
  const spans = viterbiSpans(heads.timing_log_probs, path, pathWord);

  // Step 11: Lengthening (madd)
  const shortVowelLens: number[] = [];
  for (let i = 0; i < path.length; i++) {
    if (isShortVowel(path[i])) {
      const [, s, e] = spans[i];
      if (s >= 0 && e > s) shortVowelLens.push(e - s);
    }
  }
  const hasMedian = shortVowelLens.length >= ctx.madd.min_short_vowels;
  const svMedian = hasMedian ? median(shortVowelLens) : null;

  const entryByUnit = new Map<number, LengtheningEntry>();
  for (const e of input.lengthening) entryByUnit.set(e.unit, e);

  // Check last word aared-at-stop rule: long vowel followed by exactly one consonant at the end of P
  const aaredCandidates = new Set<number>();
  if (path.length >= 2) {
    const lastIdx = path.length - 1;
    const prevIdx = path.length - 2;
    if (isConsonant(path[lastIdx]) && isVowel(path[prevIdx]) && !isShortVowel(path[prevIdx])) {
      aaredCandidates.add(prevIdx);
    }
  }

  const maddUnitSet = new Set<number>(entryByUnit.keys());
  for (const idx of aaredCandidates) {
    const existing = entryByUnit.get(idx);
    if (!existing || existing.class === 'fixed2') maddUnitSet.add(idx);
  }
  const sortedMaddUnits = Array.from(maddUnitSet).sort((a, b) => a - b);

  const maddItems: MaddItemResult[] = [];
  for (const i of sortedMaddUnits) {
    const existing = entryByUnit.get(i);
    let mClass: MaddClass = existing ? existing.class : 'fixed2';
    let scoring = existing ? existing.scoring : [2, 4, 6];
    let aaredAtStop = false;

    if (aaredCandidates.has(i) && (!existing || existing.class === 'fixed2')) {
      mClass = 'free';
      scoring = [2, 4, 6];
      aaredAtStop = true;
    }

    const [, s, e] = spans[i] ?? [i, -1, -1];
    const spanLen = s >= 0 && e > s ? e - s : 0;
    const ratio = svMedian !== null && svMedian > 0 ? spanLen / svMedian : null;

    const count: Record<string, number | null> = {};
    const flagged: Record<string, boolean> = {};
    const showMadd = canShowCheck(ctx.madd.status, 'madd', optIn);
    const lazimStatus = ctx.madd.cuts.lazim?.status;
    const showLazim = mClass !== 'lazim' || canShowCheck(lazimStatus, 'lazim', optIn);

    for (const preset of maddPresets) {
      if (ratio === null) {
        count[preset] = null;
        flagged[preset] = false;
        continue;
      }
      const presetCuts = ctx.madd.preset_cuts?.[preset]?.[mClass];
      const baseCuts = ctx.madd.cuts[mClass];
      const cuts = presetCuts ?? baseCuts ?? ctx.madd.cuts.free;
      const c24 = cuts['2|4'];
      const c46 = cuts['4|6'] > c24 ? cuts['4|6'] : c24;
      const cVal = ratio < c24 ? 2 : ratio < c46 ? 4 : 6;
      count[preset] = cVal;
      flagged[preset] = showMadd && showLazim && !scoring.includes(cVal);
    }

    maddItems.push({
      i,
      class: mClass,
      scoring,
      aared_at_stop: aaredAtStop,
      ratio: ratio === null ? null : roundTo(ratio, 6),
      count,
      flagged,
    });
  }

  // Step 12: Qalqalah
  const qalqalah: QalqalahResult[] = [];
  const qHead = heads.attr_qalqalah;
  const showQal = canShowCheck(ctx.qalqalah.status, 'qalqalah', optIn);
  for (let i = 0; i < path.length; i++) {
    if (!QALQALAH_IDS.has(path[i])) continue;
    const hasVowelAfter = i + 1 < path.length && isVowel(path[i + 1]);
    if (hasVowelAfter) continue;

    const [, , endFrame] = spans[i];
    const startF = endFrame + 2;
    const stopF = Math.min(endFrame + 14, qHead.frames);
    let pBurst: number | null = null;
    if (endFrame >= 0 && startF < qHead.frames) {
      let sum = 0;
      let n = 0;
      for (let f = startF; f < stopF; f++) {
        const base = f * qHead.classes;
        sum += qHead.values[base + 1] + qHead.values[base + 2];
        n++;
      }
      pBurst = n > 0 ? sum / n : null;
    }

    const flagged: Record<string, boolean> = {};
    for (const preset of maddPresets) {
      const tau = ctx.qalqalah.preset_tau?.[preset] ?? ctx.qalqalah.tau;
      flagged[preset] = showQal && pBurst !== null && pBurst < tau;
    }
    qalqalah.push({ i, p_burst: pBurst, flagged });
  }

  // Step 13: Gemination (shadda)
  const gemination: GeminationResult[] = [];
  const gHead = heads.gem;
  const showGem = canShowCheck(ctx.gemination.status, 'gemination', optIn);
  for (const i of input.geminate) {
    const [, s, e] = spans[i] ?? [i, -1, -1];
    let pHeld: number | null = null;
    if (s >= 0 && s < gHead.frames) {
      const endF = Math.min(Math.max(e, s + 1), gHead.frames);
      let sum = 0;
      let n = 0;
      for (let f = s; f < endF; f++) {
        sum += gHead.values[f * gHead.classes + 1];
        n++;
      }
      pHeld = n > 0 ? sum / n : null;
    }
    const flagged: Record<string, boolean> = {};
    for (const preset of maddPresets) {
      const tau = ctx.gemination.preset_tau?.[preset] ?? ctx.gemination.tau;
      flagged[preset] = showGem && pHeld !== null && pHeld < tau;
    }
    gemination.push({ i, p_held: pHeld, flagged });
  }

  // Step 14: Optional per-word readout
  let words: WordResult[] | undefined;
  if (ctx.word) {
    const showWord = canShowCheck(ctx.word.status, 'word', optIn);
    const wordRanges = new Map<number, { start: number; end: number }>();
    for (let i = 0; i < path.length; i++) {
      const w = pathWord[i];
      const existing = wordRanges.get(w);
      if (!existing) wordRanges.set(w, { start: i, end: i + 1 });
      else existing.end = i + 1;
    }

    words = [];
    for (const [w, range] of wordRanges.entries()) {
      const wUnits = path.slice(range.start, range.end);
      const alts = generateAlternatives(wUnits, true, options.tokenName);
      let best: { score: AlternativeResult; cls: SiteClass } | null = null;
      for (const cand of alts) {
        const sc = scoreAlternative(range.start, wUnits.length, cand);
        if (!best || sc.fused > best.score.fused) {
          best = { score: sc, cls: cand.cls };
        }
      }
      if (!best) continue;
      const flagged: Record<string, boolean> = {};
      for (const preset of wordPresets) {
        const pTau = ctx.word.presets[preset]?.tau ?? Infinity;
        const cut = Math.max(pTau, ctx.word.floor);
        flagged[preset] = showWord && best.score.fused >= cut;
      }
      words.push({
        word: w,
        fused: best.score.fused,
        class: best.cls,
        label: best.score.label,
        flagged,
      });
    }
  }

  return {
    path,
    path_word: pathWord,
    spans,
    sites,
    words,
    madd: {
      short_vowel_median_frames: svMedian,
      items: maddItems,
    },
    qalqalah,
    gemination,
    must_flag: mustFlag,
  };
}
