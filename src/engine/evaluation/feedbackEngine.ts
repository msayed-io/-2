/**
 * evaluation/feedbackEngine.ts — Documented Quran Lab TajweedFormer feedback engine.
 * Exact double-precision implementation of https://sdk.quranlab.ai/docs/engine
 *
 * Runs locally on the learner's device on whole-take heads returned by
 * `session.finish()`, using the signed `model.calibration` thresholds.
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
} from '../core/types';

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
  alpha: Float64Array;
  beta: Float64Array;
  ll: number;
  S: number;
}

function buildCTCContext(head: HeadTensor, seq: number[]): CTCContext {
  const T = head.frames;
  const C = head.classes;
  const vals = head.values;
  const L = seq.length;
  const S = 2 * L + 1;

  const alpha = new Float64Array(T * S).fill(NEG_INF);
  const beta = new Float64Array(T * S).fill(NEG_INF);

  if (T > 0) {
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

  if (start === 0 && end === L) {
    return ctcForward(head, alt);
  }

  const M = alt.length;
  if (M === 0) {
    const fullSeq = [...seq.slice(0, start), ...seq.slice(end)];
    return ctcForward(head, fullSeq);
  }

  const leftTok = start > 0 ? seq[start - 1] : -1;
  const rightTok = end < L ? seq[end] : -1;
  const leftUnitState = 2 * start - 1;
  const leftBlankState = 2 * start;
  const rightBlankState = 2 * end;
  const rightUnitState = 2 * end + 1;

  const U = 2 * M - 1;
  let prev = new Float64Array(U).fill(NEG_INF);
  let curr = new Float64Array(U).fill(NEG_INF);
  let total = NEG_INF;

  if (start === 0) {
    prev[0] = vals[alt[0]];
  } else {
    prev[0] = NEG_INF;
  }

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

    const emit0 = vals[base + alt[0]];
    if (start === 0) {
      curr[0] = logAddExp(prev[0], alpha[prow + 0]) + emit0;
    } else {
      const fromLB = alpha[prow + leftBlankState];
      const fromLU = canEnterFromLeftUnit ? alpha[prow + leftUnitState] : NEG_INF;
      curr[0] = logAddExp3(prev[0], fromLB, fromLU) + emit0;
    }

    for (let u = 1; u < U; u++) {
      if ((u & 1) === 1) {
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

    const lastPrev = prev[U - 1];
    if (lastPrev !== NEG_INF) {
      total = logAddExp(
        total,
        lastPrev + vals[base + BLANK_ID] + beta[row + rightBlankState],
      );
      if (end < L && canExitToRightUnit) {
        total = logAddExp(
          total,
          lastPrev + vals[base + rightTok] + beta[row + rightUnitState],
        );
      }
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  if (end === L) {
    total = logAddExp(total, prev[U - 1]);
  }

  return total;
}

function classifyEdit(
  kind: 'sub' | 'del' | 'ins',
  orig: number,
  next?: number,
): SiteClass {
  if (kind === 'ins') return 'vowel_ins';
  if (kind === 'del') return isVowel(orig) ? 'vowel_del' : 'cons_del';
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
  tokenName?: (id: number) => string | undefined | null,
): CandidateAlt[] {
  const nameOf = (id: number) => tokenName?.(id) ?? String(id);
  const out: CandidateAlt[] = [];
  const W = window.length;

  for (let p = 0; p < W; p++) {
    const orig = window[p];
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

    if (!(dropEmptying && W === 1)) {
      const alt = window.slice(0, p).concat(window.slice(p + 1));
      out.push({ alt, cls: classifyEdit('del', orig), label: `del${p}` });
    }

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

  dpPrev[0] = vals[BLANK_ID];
  if (S > 1) dpPrev[1] = vals[states[1]];

  for (let t = 1; t < T; t++) {
    const base = t * C;
    const bRow = t * S;
    for (let s = 0; s < S; s++) {
      const emit = vals[base + states[s]];
      let bestScore = dpPrev[s];
      let bestPrev = s;

      if (s >= 1 && dpPrev[s - 1] > bestScore) {
        bestScore = dpPrev[s - 1];
        bestPrev = s - 1;
      }

      if (s >= 2 && !isBlank[s] && isBlank[s - 1] && dpPrev[s - 2] > bestScore) {
        bestScore = dpPrev[s - 2];
        bestPrev = s - 2;
      }

      dpCurr[s] = bestScore + emit;
      back[bRow + s] = bestPrev;
    }
    dpPrev.set(dpCurr);
  }

  let curState = S - 1;
  if (S >= 2 && dpPrev[S - 2] > dpPrev[S - 1]) {
    curState = S - 2;
  }

  const chosen = new Int32Array(T);
  chosen[T - 1] = curState;
  for (let t = T - 1; t >= 1; t--) {
    curState = back[t * S + curState];
    chosen[t - 1] = curState;
  }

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
  const ctx: CalibrationContext | undefined = calibration.contexts[contextName];
  if (!ctx) {
    throw new Error(`Calibration context "${contextName}" not found`);
  }

  const optIn = new Set<string>(options.optIn ?? []);
  const sitePresets = options.sitePresets ?? DEFAULT_SITE_PRESETS;
  const maddPresets = options.maddPresets ?? DEFAULT_MADD_PRESETS;
  const wordPresets = options.wordPresets ?? DEFAULT_WORD_PRESETS;
  const classOrder = calibration.classes as SiteClass[];
  const [clipLo, clipHi] = ctx.fusion.clip ?? [-30, 30];

  const path: number[] = [];
  const pathWord: number[] = [];
  for (let k = 0; k < input.units.length; k++) {
    if (input.units[k] === WORD_BAR_ID) continue;
    path.push(input.units[k]);
    pathWord.push(input.words[k]);
  }

  const headA: HeadTensor = {
    frames: heads.log_probs.frames,
    classes: heads.log_probs.classes,
    values: Float64Array.from(heads.log_probs.values),
  };
  const headB = prepareInter1(heads.inter1_log_probs);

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

  const spans = viterbiSpans(heads.timing_log_probs, path, pathWord);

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
