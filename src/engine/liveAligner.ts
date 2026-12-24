/**
 * Pure TypeScript real-time phonetic alignment and auto-reanchor engine.
 *
 * Aligns streaming TajweedFormer chunks (`chunk.decoded.tokens` split into
 * `settled` and pending tokens) against `model.reference.words(surah, ayah)`
 * across an active Mushaf ayah window.
 *
 * Note: Used strictly for live Mushaf tracking & capsule positioning.
 * Calibrated Tajweed judgements run only after the take ends via `evaluateTake`.
 */

import type { TajweedReferenceWord, TajweedToken } from '@quran-lab/tajweedformer';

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
}

export type LiveWordMatchStatus = 'matched' | 'warning' | 'missed';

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
  /** Currently displayed word index (may preview +1 word cleanly from stable pending tail). */
  activeGlobalIdx: number;
  /** Current active ayah & wordIndex. */
  activeAyah: number;
  activeWordIndex: number;
  /** Key `${ayah}:${wordIndex}` matching Mushaf DOM span. */
  activeWordKey: string | null;
  /** Smooth intra-word progress [0.08..1]. */
  subwordProgress: number;
  /** Number of clean (non-blank, non-bar) settled tokens consumed so far. */
  consumedSettledCount: number;
  /** Word keys skipped during forward lookahead jumps. */
  skippedWordKeys: string[];
  /** Per-word real-time tracking outcomes committed from settled tokens. */
  committedWords: Record<string, LiveWordCommit>;
  /** True if the last step auto-reanchored due to repeat or page jump. */
  reanchored: boolean;
  /** Ayahs touched during this take. */
  visitedAyahs: number[];
  /** Estimated [startMs, endMs] span per ayah touched in this take. */
  ayahSpansMs: Record<number, { startMs: number; endMs: number }>;
}

const BLANK_ID = 0;
const WORD_BAR_ID = 1;

function dedupeForms(word: AlignableWordInput): number[][] {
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
  return forms.length > 0 ? forms : [[]];
}

export function buildPhonemeTimeline(
  ayahs: Array<{ ayah: number; words: AlignableWordInput[] | TajweedReferenceWord[] }>,
): PhonemeTimeline {
  const words: TimelineWord[] = [];
  const ayahStartGlobalIndex = new Map<number, number>();

  for (const entry of ayahs) {
    if (!ayahStartGlobalIndex.has(entry.ayah)) {
      ayahStartGlobalIndex.set(entry.ayah, words.length);
    }
    const count = entry.words.length;
    for (const w of entry.words) {
      const forms = dedupeForms(w);
      words.push({
        globalIndex: words.length,
        ayah: entry.ayah,
        wordIndex: w.index,
        refWordCountInAyah: count,
        wordKey: `${entry.ayah}:${w.index}`,
        forms,
        canonicalLen: Math.max(1, forms[0].length),
      });
    }
  }

  return { words, ayahStartGlobalIndex };
}

export function extractCleanPhonemes(
  tokens: ReadonlyArray<Pick<TajweedToken, 'id' | 'firstMs' | 'peakMs' | 'lastMs'>>,
): CleanPhonemeToken[] {
  const out: CleanPhonemeToken[] = [];
  for (const t of tokens) {
    if (t.id === BLANK_ID || t.id === WORD_BAR_ID) continue;
    out.push({
      id: t.id,
      firstMs: t.firstMs,
      peakMs: t.peakMs,
      lastMs: t.lastMs,
    });
  }
  return out;
}

/**
 * Semi-global Levenshtein: finds the prefix length `consumeLen` (1..stream.length)
 * of `stream` that aligns best to the entire `form` with minimum weighted edit distance.
 * Substitutions cost 1.0, insertions/deletions cost 1.15.
 */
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

/**
 * Partial prefix match when the reciter is still INSIDE a word (`stream` may be shorter than `form`).
 * Returns normalized distance against the best matching prefix of `form` plus coverage ratio.
 */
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
    if (
      res.normalizedCost < best.normalizedCost ||
      (Math.abs(res.normalizedCost - best.normalizedCost) < 1e-6 && res.coverage > best.coverage)
    ) {
      best = res;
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
    consumedSettledCount: 0,
    skippedWordKeys: [],
    committedWords: {},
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

/**
 * Align a single streaming chunk (`tokens` and `settled` count) onto the timeline.
 * Deterministic and pure — returns the updated `LiveAlignState`.
 */
export function alignStreamingTake(
  timeline: PhonemeTimeline,
  prevState: LiveAlignState,
  rawTokens: ReadonlyArray<Pick<TajweedToken, 'id' | 'firstMs' | 'peakMs' | 'lastMs'>>,
  rawSettledCount: number,
): LiveAlignState {
  if (timeline.words.length === 0) return prevState;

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
  const visited = [...prevState.visitedAyahs];
  const spans: Record<number, { startMs: number; endMs: number }> = {};
  for (const [k, v] of Object.entries(prevState.ayahSpansMs)) {
    spans[Number(k)] = { ...v };
  }
  let reanchored = false;

  // Step 1: Forward greedy/windowed alignment across unread settled phonemes
  let safetyCounter = 0;
  while (consumed < settledClean.length && committedIdx < timeline.words.length && safetyCounter < 48) {
    safetyCounter++;
    const unread = settledClean.slice(consumed);
    const unreadIds = unread.map((t) => t.id);

    // Search window: current word + up to 2 skipped words (+3 total window)
    let bestSkip = -1;
    let bestScore = Infinity;
    let bestNormCost = Infinity;
    let bestConsumeLen = 0;

    const maxLookahead = Math.min(2, timeline.words.length - 1 - committedIdx);
    for (let skip = 0; skip <= maxLookahead; skip++) {
      const candWord = timeline.words[committedIdx + skip];
      const minNeeded = Math.max(1, Math.floor(candWord.canonicalLen * 0.65));
      if (unreadIds.length < minNeeded) continue;

      const match = bestWordFullMatch(unreadIds, candWord);
      // Penalty for skipping words prevents accidental forward jumps on minor noise
      const skipPenalty = skip * 0.28;
      const totalScore = match.normalizedCost + skipPenalty;
      const maxAllowedNorm = skip === 0 ? 0.45 : 0.28;

      if (match.normalizedCost <= maxAllowedNorm && totalScore < bestScore) {
        bestScore = totalScore;
        bestNormCost = match.normalizedCost;
        bestSkip = skip;
        bestConsumeLen = match.consumeLen;
      }
    }

    if (bestSkip >= 0 && bestConsumeLen > 0) {
      // Mark any skipped words cleanly
      for (let s = 0; s < bestSkip; s++) {
        const skippedWord = timeline.words[committedIdx + s];
        if (!skipped.includes(skippedWord.wordKey)) {
          skipped.push(skippedWord.wordKey);
        }
        committedWords[skippedWord.wordKey] = {
          wordKey: skippedWord.wordKey,
          ayah: skippedWord.ayah,
          wordIndex: skippedWord.wordIndex,
          normalizedCost: 1,
          status: 'missed',
        };
      }
      const matchedWord = timeline.words[committedIdx + bestSkip];
      committedWords[matchedWord.wordKey] = {
        wordKey: matchedWord.wordKey,
        ayah: matchedWord.ayah,
        wordIndex: matchedWord.wordIndex,
        normalizedCost: bestNormCost,
        status: bestNormCost <= 0.22 ? 'matched' : 'warning',
      };
      const sliceStart = unread[0];
      const sliceEnd = unread[Math.min(unread.length - 1, bestConsumeLen - 1)];
      recordAyahTime(spans, visited, matchedWord.ayah, sliceStart.firstMs, sliceEnd.lastMs);

      consumed += bestConsumeLen;
      committedIdx = Math.min(timeline.words.length - 1, committedIdx + bestSkip + 1);
      continue;
    }

    // Step 2: Check if unread settled tokens represent an in-progress prefix of current word
    const currentPartial = bestWordPartialMatch(unreadIds, timeline.words[committedIdx]);
    if (unreadIds.length < timeline.words[committedIdx].canonicalLen + 2 && currentPartial.normalizedCost <= 0.35) {
      break;
    }

    // Step 3: Auto-Reanchor check when local window fails on >= 6 settled phonemes
    if (unreadIds.length >= 6) {
      const tailSlice = unread.slice(Math.max(0, unread.length - 14));
      const tailIds = tailSlice.map((t) => t.id);

      let bestAnchorIdx = -1;
      let bestAnchorScore = Infinity;
      let bestAnchorConsume = 0;

      for (let wIdx = 0; wIdx < timeline.words.length; wIdx++) {
        const w1 = timeline.words[wIdx];
        // Require at least 2 words combined (>= 5 phonemes) or a 5+ phoneme word to reanchor confidently
        const m1 = bestWordFullMatch(tailIds, w1);
        if (m1.normalizedCost > 0.32 || m1.consumeLen === 0) continue;

        let combinedScore = m1.normalizedCost;
        let totalConsume = m1.consumeLen;

        if (wIdx + 1 < timeline.words.length && tailIds.length - m1.consumeLen >= 2) {
          const remIds = tailIds.slice(m1.consumeLen);
          const w2 = timeline.words[wIdx + 1];
          if (remIds.length >= Math.max(2, Math.floor(w2.canonicalLen * 0.6))) {
            const m2 = bestWordFullMatch(remIds, w2);
            combinedScore = (m1.normalizedCost + m2.normalizedCost) / 2;
            totalConsume += m2.consumeLen;
          } else {
            const p2 = bestWordPartialMatch(remIds, w2);
            combinedScore = (m1.normalizedCost + p2.normalizedCost) / 2;
          }
        } else if (w1.canonicalLen < 5) {
          continue;
        }

        // Slight preference for starting at an ayah boundary (`wordIndex === 0`)
        const boundaryBonus = w1.wordIndex === 0 ? -0.05 : 0;
        const candidateScore = combinedScore + boundaryBonus;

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
          status: bestAnchorScore <= 0.22 ? 'matched' : 'warning',
        };
        if (advanceWords === 2 && bestAnchorIdx + 1 < timeline.words.length) {
          const secondAnchor = timeline.words[bestAnchorIdx + 1];
          committedWords[secondAnchor.wordKey] = {
            wordKey: secondAnchor.wordKey,
            ayah: secondAnchor.ayah,
            wordIndex: secondAnchor.wordIndex,
            normalizedCost: Math.max(0, bestAnchorScore),
            status: bestAnchorScore <= 0.22 ? 'matched' : 'warning',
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
        // Clear skipped list if we reanchored cleanly onto a repeated/new ayah
        if (anchorWord.ayah !== prevState.activeAyah || anchorWord.wordIndex === 0) {
          skipped.length = 0;
        }
        continue;
      }
    }

    // If still unaligned and too many stale tokens piled up (> 12), drop oldest 2 settled tokens to keep moving
    if (unreadIds.length > 12) {
      consumed += 2;
    } else {
      break;
    }
  }

  // Step 4: Smooth anti-jitter pending preview & intra-word progress calculation
  const tailTokens = [...settledClean.slice(consumed), ...pendingClean];
  const tailIds = tailTokens.map((t) => t.id);

  let activeIdx = committedIdx;
  let progress = 0.14;

  if (tailIds.length > 0 && committedIdx < timeline.words.length) {
    const curWord = timeline.words[committedIdx];
    const fullCheck = bestWordFullMatch(tailIds, curWord);

    // Only preview +1 word if current word is completed cleanly AND >= 2 pending phonemes fit the next word
    if (
      committedIdx + 1 < timeline.words.length &&
      tailIds.length > fullCheck.consumeLen + 1 &&
      fullCheck.normalizedCost <= 0.35
    ) {
      const nextWord = timeline.words[committedIdx + 1];
      const remIds = tailIds.slice(fullCheck.consumeLen);
      const nextPartial = bestWordPartialMatch(remIds, nextWord);
      if (nextPartial.normalizedCost <= 0.35 && remIds.length >= 2) {
        activeIdx = committedIdx + 1;
        progress = Math.max(0.16, Math.min(1, nextPartial.coverage));
      } else {
        const curPartial = bestWordPartialMatch(tailIds, curWord);
        progress = Math.max(0.16, Math.min(1, curPartial.coverage));
      }
    } else {
      const curPartial = bestWordPartialMatch(tailIds, curWord);
      if (curPartial.normalizedCost <= 0.5) {
        progress = Math.max(0.16, Math.min(1, curPartial.coverage));
      } else {
        progress = Math.max(0.14, Math.min(0.95, tailIds.length / Math.max(1, curWord.canonicalLen)));
      }
    }

    // Record latest active timestamp into ayah span
    const activeW = timeline.words[activeIdx];
    const lastTok = tailTokens[tailTokens.length - 1];
    recordAyahTime(spans, visited, activeW.ayah, tailTokens[0].firstMs, lastTok.lastMs);
  }

  const finalWord = timeline.words[activeIdx];
  return {
    committedGlobalIdx: committedIdx,
    activeGlobalIdx: activeIdx,
    activeAyah: finalWord.ayah,
    activeWordIndex: finalWord.wordIndex,
    activeWordKey: finalWord.wordKey,
    subwordProgress: progress,
    consumedSettledCount: consumed,
    skippedWordKeys: skipped,
    committedWords,
    reanchored,
    visitedAyahs: visited,
    ayahSpansMs: spans,
  };
}
