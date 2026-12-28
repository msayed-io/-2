/**
 * tracking/liveAligner.ts — Real-time phonetic alignment, temporal pace estimation,
 * and auto-reanchor engine.
 *
 * Aligns streaming TajweedFormer chunks (`chunk.decoded.tokens` split into
 * `settled` and pending tokens) against `model.reference.words(surah, ayah)`
 * across an active Mushaf ayah window.
 *
 * Note: Used strictly for live Mushaf tracking & adaptive capsule lip-sync.
 * Calibrated Tajweed judgements run only after the take ends via `evaluateTake`.
 */

import { MIN_LIVE_TOKEN_CONFIDENCE } from '../core/sessionConfig';
import type {
  LiveWordMatchStatus,
  TajweedReferenceWord,
  TajweedToken,
} from '../core/types';

export type { LiveWordMatchStatus };

export interface UthmaniDisplayToken {
  kind: 'word' | 'ornament';
  text: string;
  /** 0-based phonetic word index inside the ayah when `kind === 'word'`. */
  wordIndex: number | null;
}

const ORNAMENT_REGEX = /^[\u06D6-\u06ED\u06DE\u06E9۞۩]+$/;

export function tokenizeUthmaniAyah(text: string): {
  tokens: UthmaniDisplayToken[];
  phoneticWordCount: number;
} {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const tokens: UthmaniDisplayToken[] = [];
  let phoneticWordCount = 0;

  for (const part of parts) {
    if (ORNAMENT_REGEX.test(part)) {
      tokens.push({ kind: 'ornament', text: part, wordIndex: null });
    } else {
      tokens.push({ kind: 'word', text: part, wordIndex: phoneticWordCount });
      phoneticWordCount++;
    }
  }

  return { tokens, phoneticWordCount };
}

export function mapRefWordToDisplayWordIndex(
  refWordIdx: number,
  refWordCount: number,
  displayWordCount: number,
): number {
  if (displayWordCount <= 0) return 0;
  if (refWordCount <= 1 || displayWordCount === 1) return 0;
  if (refWordCount === displayWordCount) {
    return Math.max(0, Math.min(displayWordCount - 1, refWordIdx));
  }
  const ratio = refWordIdx / Math.max(1, refWordCount - 1);
  return Math.max(0, Math.min(displayWordCount - 1, Math.round(ratio * (displayWordCount - 1))));
}

export interface AlignableWordInput {
  index: number;
  units: number[];
  forms?: Array<{ units: number[] }>;
}

export interface AlignableAyahInput {
  ayah: number;
  words: AlignableWordInput[];
  crossAyah?: {
    previous?: Array<{ units: number[] }>;
    next?: Array<{ units: number[] }>;
  };
}

export interface TimelineWord {
  globalIndex: number;
  ayah: number;
  wordIndex: number;
  refWordCountInAyah: number;
  wordKey: string;
  forms: number[][];
  canonicalLen: number;
}

export interface PhonemeTimeline {
  words: TimelineWord[];
  ayahStartGlobalIndex: Map<number, number>;
}

export interface CleanPhonemeToken {
  id: number;
  firstMs: number;
  peakMs: number;
  lastMs: number;
  confidence: number | null;
}

export interface LiveWordCommit {
  wordKey: string;
  ayah: number;
  wordIndex: number;
  normalizedCost: number;
  status: LiveWordMatchStatus;
}

export interface LiveAlignState {
  /** Committed word index derived from settled tokens. */
  committedGlobalIdx: number;
  /** Currently displayed word index (may preview +1/+2 words cleanly from stable pending tail). */
  activeGlobalIdx: number;
  /** Current active ayah & wordIndex. */
  activeAyah: number;
  activeWordIndex: number;
  /** Key `${ayah}:${wordIndex}` matching Mushaf DOM span. */
  activeWordKey: string | null;
  /** Smooth intra-word progress [0.08..1]. */
  subwordProgress: number;
  /** Measured ms of active word onset & last token end inside take. */
  activeWordStartMs: number;
  activeWordLastMs: number;
  /** Real-time speaking pace (phonemes/sec) over trailing window, null until established. */
  phonemesPerSec: number | null;
  /** Adaptive CSS capsule transition duration in ms (65..185ms) matched to voice speed. */
  estimatedTransitionMs: number;
  /** Number of clean (non-blank, non-bar) settled tokens consumed so far. */
  consumedSettledCount: number;
  /** Word keys skipped during forward lookahead jumps. */
  skippedWordKeys: string[];
  /** Per-word real-time tracking outcomes committed from settled tokens after post-word settlement. */
  committedWords: Record<string, LiveWordCommit>;
  /** Last matched word awaiting the next phoneme/word or isFinal before committing. */
  pendingCommit: LiveWordCommit | null;
  /** True if the last step auto-reanchored due to repeat or page jump. */
  reanchored: boolean;
  /** Ayahs touched during this take. */
  visitedAyahs: number[];
  /** Estimated [startMs, endMs] span per ayah touched in this take. */
  ayahSpansMs: Record<number, { startMs: number; endMs: number }>;
}

const BLANK_ID = 0;
const WORD_BAR_ID = 1;
const CONS_MIN = 2;
const CONS_MAX = 29;
const VOWEL_SHORT_MIN = 31;
const VOWEL_SHORT_MAX = 33;
const MIN_BREATH_DURATION_MS = 25;
const HIGH_CONFIDENCE_SHORT_TOKEN = 0.80;
const DEFAULT_TRANSITION_MS = 115;

function isConsonantId(id: number): boolean {
  return id >= CONS_MIN && id <= CONS_MAX;
}

function isShortVowelId(id: number): boolean {
  return id >= VOWEL_SHORT_MIN && id <= VOWEL_SHORT_MAX;
}

function dedupeForms(
  word: AlignableWordInput,
  extraForms?: Array<{ units: number[] }>,
  prevWordLastUnit?: number | null,
): number[][] {
  const seen = new Set<string>();
  const forms: number[][] = [];
  const pushIfNew = (arr: number[]) => {
    const clean = arr.filter((id) => id !== BLANK_ID && id !== WORD_BAR_ID);
    if (clean.length === 0) return;
    const key = clean.join(',');
    if (!seen.has(key)) {
      seen.add(key);
      forms.push(clean);
    }
  };

  pushIfNew(word.units);
  if (word.forms) {
    for (const f of word.forms) {
      pushIfNew(f.units);
    }
  }
  if (extraForms) {
    for (const f of extraForms) {
      pushIfNew(f.units);
    }
  }

  // Phonetic waqf tolerance: allow dropping a single trailing short vowel at a natural stop.
  const baseForms = forms.slice();
  for (const f of baseForms) {
    if (f.length >= 2 && isShortVowelId(f[f.length - 1])) {
      pushIfNew(f.slice(0, f.length - 1));
    }
  }

  // Phonetic wasl tolerance: idgham mutamathilayn across word boundary.
  if (prevWordLastUnit !== null && prevWordLastUnit !== undefined && isConsonantId(prevWordLastUnit)) {
    for (const f of baseForms) {
      if (f.length >= 2 && f[0] === prevWordLastUnit) {
        pushIfNew(f.slice(1));
      }
    }
  }

  return forms.length > 0 ? forms : [[]];
}

export function buildPhonemeTimeline(
  ayahs: Array<{
    ayah: number;
    words: AlignableWordInput[] | TajweedReferenceWord[];
    crossAyah?: {
      previous?: Array<{ units: number[] }>;
      next?: Array<{ units: number[] }>;
    };
  }>,
): PhonemeTimeline {
  const words: TimelineWord[] = [];
  const ayahStartGlobalIndex = new Map<number, number>();
  let prevLastUnit: number | null = null;

  for (const entry of ayahs) {
    if (!ayahStartGlobalIndex.has(entry.ayah)) {
      ayahStartGlobalIndex.set(entry.ayah, words.length);
    }
    const count = entry.words.length;
    for (let idx = 0; idx < count; idx++) {
      const w = entry.words[idx];
      const extraForms: Array<{ units: number[] }> = [];
      if (idx === 0 && entry.crossAyah?.previous) {
        extraForms.push(...entry.crossAyah.previous);
      }
      if (idx === count - 1 && entry.crossAyah?.next) {
        extraForms.push(...entry.crossAyah.next);
      }
      const forms = dedupeForms(w, extraForms, prevLastUnit);
      const canonical = forms[0];
      if (canonical.length > 0) {
        prevLastUnit = canonical[canonical.length - 1];
      }
      words.push({
        globalIndex: words.length,
        ayah: entry.ayah,
        wordIndex: w.index,
        refWordCountInAyah: count,
        wordKey: `${entry.ayah}:${w.index}`,
        forms,
        canonicalLen: Math.max(1, canonical.length),
      });
    }
  }

  return { words, ayahStartGlobalIndex };
}

export type TokenLike = Pick<TajweedToken, 'id' | 'firstMs' | 'peakMs' | 'lastMs'> & {
  confidence?: number | null;
};

export function extractCleanPhonemes(
  tokens: ReadonlyArray<TokenLike>,
): CleanPhonemeToken[] {
  const out: CleanPhonemeToken[] = [];
  for (const t of tokens) {
    if (t.id === BLANK_ID || t.id === WORD_BAR_ID) continue;
    const conf = typeof t.confidence === 'number' ? t.confidence : null;
    if (conf !== null && conf < MIN_LIVE_TOKEN_CONFIDENCE) continue;
    const durationMs = Math.max(0, t.lastMs - t.firstMs);
    if (conf !== null && durationMs < MIN_BREATH_DURATION_MS && conf < HIGH_CONFIDENCE_SHORT_TOKEN) {
      continue;
    }
    out.push({
      id: t.id,
      firstMs: t.firstMs,
      peakMs: t.peakMs,
      lastMs: t.lastMs,
      confidence: conf,
    });
  }
  return out;
}

function bestPrefixMatchAgainstForm(
  stream: number[],
  form: number[],
): { cost: number; consumeLen: number; normalizedCost: number } {
  const N = form.length;
  const maxS = Math.min(stream.length, N + Math.max(2, Math.ceil(N * 0.45)));
  if (N === 0) return { cost: 0, consumeLen: 0, normalizedCost: 0 };
  if (maxS === 0) return { cost: N * 1.15, consumeLen: 0, normalizedCost: 1 };

  let prev = new Float64Array(maxS + 1);
  let curr = new Float64Array(maxS + 1);
  for (let j = 0; j <= maxS; j++) prev[j] = j * 1.15;

  for (let i = 1; i <= N; i++) {
    curr[0] = i * 1.15;
    const fId = form[i - 1];
    for (let j = 1; j <= maxS; j++) {
      const subCost = prev[j - 1] + (fId === stream[j - 1] ? 0 : 1.0);
      const delCost = prev[j] + 1.15;
      const insCost = curr[j - 1] + 1.15;
      let m = subCost;
      if (delCost < m) m = delCost;
      if (insCost < m) m = insCost;
      curr[j] = m;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  let bestJ = 1;
  let bestCost = Infinity;
  for (let j = 1; j <= maxS; j++) {
    if (prev[j] < bestCost) {
      bestCost = prev[j];
      bestJ = j;
    }
  }

  return {
    cost: bestCost,
    consumeLen: bestJ,
    normalizedCost: bestCost / Math.max(1, N),
  };
}

function partialWordPrefixMatch(
  stream: number[],
  form: number[],
): { normalizedCost: number; coverage: number } {
  if (form.length === 0) return { normalizedCost: 0, coverage: 1 };
  if (stream.length === 0) return { normalizedCost: 0, coverage: 0 };

  const S = Math.min(stream.length, form.length + 2);
  const N = form.length;
  let prev = new Float64Array(N + 1);
  let curr = new Float64Array(N + 1);
  for (let j = 0; j <= N; j++) prev[j] = j * 1.15;

  for (let i = 1; i <= S; i++) {
    curr[0] = i * 1.15;
    const sId = stream[i - 1];
    for (let j = 1; j <= N; j++) {
      const subCost = prev[j - 1] + (sId === form[j - 1] ? 0 : 1.0);
      const delCost = curr[j - 1] + 1.15;
      const insCost = prev[j] + 1.15;
      let m = subCost;
      if (delCost < m) m = delCost;
      if (insCost < m) m = insCost;
      curr[j] = m;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  let bestJ = 1;
  let bestCost = Infinity;
  for (let j = 1; j <= N; j++) {
    if (prev[j] < bestCost) {
      bestCost = prev[j];
      bestJ = j;
    }
  }

  return {
    normalizedCost: bestCost / Math.max(1, S),
    coverage: Math.min(1, bestJ / Math.max(1, N)),
  };
}

function bestWordFullMatch(
  streamIds: number[],
  word: TimelineWord,
): { cost: number; consumeLen: number; normalizedCost: number; formLen: number } {
  let best = { cost: Infinity, consumeLen: 0, normalizedCost: Infinity, formLen: word.canonicalLen };
  for (const form of word.forms) {
    const res = bestPrefixMatchAgainstForm(streamIds, form);
    if (
      res.normalizedCost < best.normalizedCost ||
      (Math.abs(res.normalizedCost - best.normalizedCost) < 1e-6 &&
        res.consumeLen > best.consumeLen)
    ) {
      best = { ...res, formLen: Math.max(1, form.length) };
    }
  }
  return best;
}

function bestWordPartialMatch(
  streamIds: number[],
  word: TimelineWord,
): { normalizedCost: number; coverage: number } {
  let best = { normalizedCost: Infinity, coverage: 0 };
  for (const form of word.forms) {
    const res = partialWordPrefixMatch(streamIds, form);
    const canonicalCoverage = Math.min(1, streamIds.length / Math.max(1, word.canonicalLen));
    const coverage = form.length === word.canonicalLen ? res.coverage : Math.min(res.coverage, canonicalCoverage);
    if (
      res.normalizedCost < best.normalizedCost ||
      (Math.abs(res.normalizedCost - best.normalizedCost) < 1e-6 && coverage > best.coverage)
    ) {
      best = { normalizedCost: res.normalizedCost, coverage };
    }
  }
  return best;
}

export function createInitialAlignState(
  timeline: PhonemeTimeline,
  startAyah: number,
  startWordIndex = 0,
): LiveAlignState {
  const baseIdx = timeline.ayahStartGlobalIndex.get(startAyah) ?? 0;
  let clampedIdx = Math.max(0, Math.min(timeline.words.length - 1, baseIdx + startWordIndex));
  if (timeline.words.length === 0) clampedIdx = 0;
  const word = timeline.words[clampedIdx];
  return {
    committedGlobalIdx: clampedIdx,
    activeGlobalIdx: clampedIdx,
    activeAyah: word ? word.ayah : startAyah,
    activeWordIndex: word ? word.wordIndex : 0,
    activeWordKey: word ? word.wordKey : null,
    subwordProgress: 0.12,
    activeWordStartMs: 0,
    activeWordLastMs: 0,
    phonemesPerSec: null,
    estimatedTransitionMs: DEFAULT_TRANSITION_MS,
    consumedSettledCount: 0,
    skippedWordKeys: [],
    committedWords: {},
    pendingCommit: null,
    reanchored: false,
    visitedAyahs: word ? [word.ayah] : [startAyah],
    ayahSpansMs: {},
  };
}

function recordAyahTime(
  spans: Record<number, { startMs: number; endMs: number }>,
  visited: number[],
  ayah: number,
  firstMs: number,
  lastMs: number,
) {
  if (!visited.includes(ayah)) visited.push(ayah);
  const cur = spans[ayah];
  if (!cur) {
    spans[ayah] = { startMs: firstMs, endMs: lastMs };
  } else {
    if (firstMs < cur.startMs) cur.startMs = firstMs;
    if (lastMs > cur.endMs) cur.endMs = lastMs;
  }
}

function computeAcousticPace(
  allClean: CleanPhonemeToken[],
  prevTransitionMs: number,
): { phonemesPerSec: number | null; estimatedTransitionMs: number } {
  if (allClean.length < 3) {
    return { phonemesPerSec: null, estimatedTransitionMs: prevTransitionMs };
  }
  const window = allClean.slice(Math.max(0, allClean.length - 12));
  const firstMs = window[0].firstMs;
  const lastMs = window[window.length - 1].lastMs;
  const spanSec = Math.max(0.18, (lastMs - firstMs) / 1000);
  const pps = Math.round((window.length / spanSec) * 10) / 10;
  // Map speaking pace to capsule transition duration:
  // Hadr (~14 pps) -> ~72ms | Tadwir (~9 pps) -> ~110ms | Tahqiq (~5 pps) -> ~168ms
  const rawTarget = Math.round(920 / Math.max(4, Math.min(18, pps)));
  const clampedTarget = Math.max(65, Math.min(185, rawTarget));
  const smoothed = Math.round(prevTransitionMs * 0.4 + clampedTarget * 0.6);
  return { phonemesPerSec: pps, estimatedTransitionMs: smoothed };
}

export function alignStreamingTake(
  timeline: PhonemeTimeline,
  prevState: LiveAlignState,
  rawTokens: ReadonlyArray<TokenLike>,
  rawSettledCount: number,
  options?: { isFinal?: boolean },
): LiveAlignState {
  if (timeline.words.length === 0) return prevState;

  const isFinal = Boolean(options?.isFinal);
  const clampedSettledRaw = Math.max(0, Math.min(rawTokens.length, rawSettledCount));
  const settledClean = extractCleanPhonemes(rawTokens.slice(0, clampedSettledRaw));
  const pendingClean = extractCleanPhonemes(rawTokens.slice(clampedSettledRaw));

  let committedIdx = Math.max(
    0,
    Math.min(timeline.words.length - 1, prevState.committedGlobalIdx),
  );
  let consumed = Math.min(prevState.consumedSettledCount, settledClean.length);
  const skipped = [...prevState.skippedWordKeys];
  const committedWords: Record<string, LiveWordCommit> = { ...prevState.committedWords };
  let pendingCommit: LiveWordCommit | null = prevState.pendingCommit;
  const visited = [...prevState.visitedAyahs];
  const spans: Record<number, { startMs: number; endMs: number }> = {};
  for (const [k, v] of Object.entries(prevState.ayahSpansMs)) {
    spans[Number(k)] = { ...v };
  }
  let reanchored = false;

  if (pendingCommit && (isFinal || settledClean.length > consumed || pendingClean.length > 0)) {
    committedWords[pendingCommit.wordKey] = pendingCommit;
    pendingCommit = null;
  }

  // Step 1: Forward windowed alignment across unread settled phonemes
  let safetyCounter = 0;
  while (consumed < settledClean.length && committedIdx < timeline.words.length && safetyCounter < 48) {
    safetyCounter++;
    const unread = settledClean.slice(consumed);
    const unreadIds = unread.map((t) => t.id);

    let bestSkip = -1;
    let bestScore = Infinity;
    let bestNormCost = Infinity;
    let bestConsumeLen = 0;

    const maxLookahead = Math.min(2, timeline.words.length - 1 - committedIdx);
    for (let skip = 0; skip <= maxLookahead; skip++) {
      const candWord = timeline.words[committedIdx + skip];
      const minNeeded = Math.max(
        candWord.canonicalLen >= 2 ? 2 : 1,
        Math.floor(candWord.canonicalLen * 0.65),
      );
      if (unreadIds.length < minNeeded) continue;

      const match = bestWordFullMatch(unreadIds, candWord);
      const skipPenalty = skip * 0.30;
      const totalScore = match.normalizedCost + skipPenalty;
      const maxAllowedNorm = skip === 0 ? 0.36 : 0.24;

      if (match.normalizedCost <= maxAllowedNorm && totalScore < bestScore) {
        bestScore = totalScore;
        bestNormCost = match.normalizedCost;
        bestSkip = skip;
        bestConsumeLen = match.consumeLen;
      }
    }

    if (bestSkip >= 0 && bestConsumeLen > 0) {
      for (let s = 0; s < bestSkip; s++) {
        const skippedWord = timeline.words[committedIdx + s];
        if (!skipped.includes(skippedWord.wordKey)) {
          skipped.push(skippedWord.wordKey);
        }
      }
      const matchedWord = timeline.words[committedIdx + bestSkip];
      const hasFollowingTokens =
        isFinal ||
        unread.length > bestConsumeLen ||
        pendingClean.length > 0;
      const commitEntry: LiveWordCommit = {
        wordKey: matchedWord.wordKey,
        ayah: matchedWord.ayah,
        wordIndex: matchedWord.wordIndex,
        normalizedCost: bestNormCost,
        status: 'matched',
      };

      if (hasFollowingTokens) {
        committedWords[matchedWord.wordKey] = commitEntry;
        pendingCommit = null;
      } else {
        pendingCommit = commitEntry;
      }
      const sliceStart = unread[0];
      const sliceEnd = unread[Math.min(unread.length - 1, bestConsumeLen - 1)];
      recordAyahTime(spans, visited, matchedWord.ayah, sliceStart.firstMs, sliceEnd.lastMs);

      consumed += bestConsumeLen;
      committedIdx = Math.min(timeline.words.length - 1, committedIdx + bestSkip + 1);
      continue;
    }

    // Step 2: Check if unread settled tokens represent an in-progress prefix of current word
    const currentPartial = bestWordPartialMatch(unreadIds, timeline.words[committedIdx]);
    if (unreadIds.length < timeline.words[committedIdx].canonicalLen + 2 && currentPartial.normalizedCost <= 0.38) {
      break;
    }

    // Step 3: Auto-Reanchor check when local window fails on >= 6 settled phonemes
    if (unreadIds.length >= 6) {
      const tailSlice = unread.slice(Math.max(0, unread.length - 14));
      const tailIds = tailSlice.map((t) => t.id);

      const currentWord = timeline.words[committedIdx];
      let bestAnchorIdx = -1;
      let bestAnchorScore = Infinity;
      let bestAnchorConsume = 0;

      for (let wIdx = 0; wIdx < timeline.words.length; wIdx++) {
        const w1 = timeline.words[wIdx];
        // Never hijack backward to an earlier ayah in the Surah (stops recurring words
        // like "المؤمنون" from jumping back to an earlier ayah/page).
        if (w1.ayah < currentWord.ayah) continue;

        const m1 = bestWordFullMatch(tailIds, w1);
        if (m1.normalizedCost > 0.32 || m1.consumeLen === 0) continue;

        let combinedScore = m1.normalizedCost;
        let totalConsume = m1.consumeLen;
        let hasCorroboratingSecondWord = false;

        if (wIdx + 1 < timeline.words.length && tailIds.length - m1.consumeLen >= 2) {
          const remIds = tailIds.slice(m1.consumeLen);
          const w2 = timeline.words[wIdx + 1];
          if (remIds.length >= Math.max(2, Math.floor(w2.canonicalLen * 0.6))) {
            const m2 = bestWordFullMatch(remIds, w2);
            if (m2.normalizedCost <= 0.32 && m2.consumeLen > 0) {
              hasCorroboratingSecondWord = true;
            }
            combinedScore = (m1.normalizedCost + m2.normalizedCost) / 2;
            totalConsume += m2.consumeLen;
          } else {
            const p2 = bestWordPartialMatch(remIds, w2);
            if (p2.normalizedCost <= 0.28 && p2.coverage >= 0.4) {
              hasCorroboratingSecondWord = true;
            }
            combinedScore = (m1.normalizedCost + p2.normalizedCost) / 2;
          }
        }

        const isCrossAyah = w1.ayah !== currentWord.ayah;
        const isFarJump = Math.abs(wIdx - committedIdx) > 2;
        if ((isCrossAyah || isFarJump || wIdx < committedIdx) && !hasCorroboratingSecondWord) {
          continue;
        }
        if (!hasCorroboratingSecondWord && w1.canonicalLen < 5) {
          continue;
        }

        const distPenalty = Math.min(0.08, Math.abs(wIdx - committedIdx) * 0.005);
        const boundaryBonus = w1.wordIndex === 0 ? -0.04 : 0;
        const candidateScore = combinedScore + distPenalty + boundaryBonus;

        if (combinedScore <= 0.25 && candidateScore < bestAnchorScore) {
          bestAnchorScore = candidateScore;
          bestAnchorIdx = wIdx;
          bestAnchorConsume = totalConsume;
        }
      }

      if (bestAnchorIdx >= 0) {
        const anchorWord = timeline.words[bestAnchorIdx];
        const tailOffsetInSettled = settledClean.length - tailSlice.length;
        const advanceWords =
          bestAnchorConsume > anchorWord.canonicalLen + 1 && bestAnchorIdx + 1 < timeline.words.length
            ? 2
            : 1;
        committedWords[anchorWord.wordKey] = {
          wordKey: anchorWord.wordKey,
          ayah: anchorWord.ayah,
          wordIndex: anchorWord.wordIndex,
          normalizedCost: Math.max(0, bestAnchorScore),
          status: 'matched',
        };
        if (advanceWords === 2 && bestAnchorIdx + 1 < timeline.words.length) {
          const secondAnchor = timeline.words[bestAnchorIdx + 1];
          committedWords[secondAnchor.wordKey] = {
            wordKey: secondAnchor.wordKey,
            ayah: secondAnchor.ayah,
            wordIndex: secondAnchor.wordIndex,
            normalizedCost: Math.max(0, bestAnchorScore),
            status: 'matched',
          };
        }
        const targetIdx = Math.min(timeline.words.length - 1, bestAnchorIdx + advanceWords);
        recordAyahTime(
          spans,
          visited,
          anchorWord.ayah,
          tailSlice[0].firstMs,
          tailSlice[Math.min(tailSlice.length - 1, bestAnchorConsume - 1)].lastMs,
        );
        committedIdx = targetIdx;
        consumed = Math.min(settledClean.length, tailOffsetInSettled + bestAnchorConsume);
        reanchored = true;
        if (anchorWord.ayah !== prevState.activeAyah || anchorWord.wordIndex === 0) {
          skipped.length = 0;
        }
        continue;
      }
    }

    if (unreadIds.length > 12) {
      consumed += 2;
    } else {
      break;
    }
  }

  // Step 4: Optimistic UI capsule tracking
  const tailTokens = [...settledClean.slice(consumed), ...pendingClean];
  const tailIds = tailTokens.map((t) => t.id);

  let activeIdx = committedIdx;
  let progress = 0.14;
  let activeWordStartMs = prevState.activeWordStartMs;
  let activeWordLastMs = prevState.activeWordLastMs;

  if (tailIds.length > 0 && committedIdx < timeline.words.length) {
    let curIdx = committedIdx;
    let remIds = tailIds;

    for (let hop = 0; hop < 2 && curIdx + 1 < timeline.words.length; hop++) {
      const curWord = timeline.words[curIdx];
      const fullCheck = bestWordFullMatch(remIds, curWord);
      const hasOverflow = remIds.length > fullCheck.consumeLen;

      if (hasOverflow && fullCheck.normalizedCost <= 0.40) {
        const nextWord = timeline.words[curIdx + 1];
        const afterIds = remIds.slice(fullCheck.consumeLen);
        const nextPartial = bestWordPartialMatch(afterIds, nextWord);
        if (nextPartial.normalizedCost <= 0.36 && afterIds.length >= 1) {
          curIdx += 1;
          remIds = afterIds;
          activeIdx = curIdx;
          progress = Math.max(0.18, Math.min(1, nextPartial.coverage));
          continue;
        }
      }
      break;
    }

    if (activeIdx === committedIdx) {
      const curWord = timeline.words[committedIdx];
      const curPartial = bestWordPartialMatch(tailIds, curWord);
      if (curPartial.normalizedCost <= 0.5) {
        progress = Math.max(0.16, Math.min(1, curPartial.coverage));
      } else {
        progress = Math.max(0.14, Math.min(0.95, tailIds.length / Math.max(1, curWord.canonicalLen)));
      }
    }

    const activeW = timeline.words[activeIdx];
    const lastTok = tailTokens[tailTokens.length - 1];
    activeWordStartMs = tailTokens[0].firstMs;
    activeWordLastMs = lastTok.lastMs;
    recordAyahTime(spans, visited, activeW.ayah, tailTokens[0].firstMs, lastTok.lastMs);
  }

  const allClean = [...settledClean, ...pendingClean];
  const pace = computeAcousticPace(allClean, prevState.estimatedTransitionMs);
  const finalWord = timeline.words[activeIdx];

  return {
    committedGlobalIdx: committedIdx,
    activeGlobalIdx: activeIdx,
    activeAyah: finalWord.ayah,
    activeWordIndex: finalWord.wordIndex,
    activeWordKey: finalWord.wordKey,
    subwordProgress: progress,
    activeWordStartMs,
    activeWordLastMs,
    phonemesPerSec: pace.phonemesPerSec,
    estimatedTransitionMs: pace.estimatedTransitionMs,
    consumedSettledCount: consumed,
    skippedWordKeys: skipped,
    committedWords,
    pendingCommit,
    reanchored,
    visitedAyahs: visited,
    ayahSpansMs: spans,
  };
}
