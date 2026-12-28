import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignStreamingTake,
  buildPhonemeTimeline,
  createInitialAlignState,
  mapRefWordToDisplayWordIndex,
  tokenizeUthmaniAyah,
} from './index';

function makeTok(id: number, idx: number) {
  return {
    id,
    name: `t${id}`,
    firstMs: idx * 60,
    peakMs: idx * 60 + 20,
    lastMs: idx * 60 + 50,
    confidence: 0.9,
  };
}

const SAMPLE_TIMELINE = buildPhonemeTimeline([
  {
    ayah: 1,
    words: [
      { index: 0, units: [4, 31, 14, 24, 32] }, // بِسْمِ (5)
      {
        index: 1,
        units: [2, 23, 23, 34, 26, 32], // ٱللَّهِ (6)
        forms: [
          { units: [2, 23, 23, 34, 26, 32] },
          { units: [23, 23, 34, 26, 32] }, // wasl form without hamzat wasl
        ],
      },
      { index: 2, units: [12, 31, 8, 24, 34, 25, 32] }, // ٱلرَّحْمَـٰنِ (7)
      { index: 3, units: [12, 31, 8, 35, 24] }, // ٱلرَّحِيمِ (5)
    ],
  },
  {
    ayah: 2,
    words: [
      { index: 0, units: [2, 23, 8, 31, 24, 5, 33] }, // ٱلْحَمْدُ (7)
      { index: 1, units: [23, 32, 23, 23, 34, 26, 32] }, // لِلَّهِ (7)
      { index: 2, units: [12, 31, 4, 4, 32] }, // رَبِّ (5)
    ],
  },
]);

test('tokenizeUthmaniAyah skips waqf/hizb ornaments from word indexing', () => {
  const res = tokenizeUthmaniAyah('۞ ذَٰلِكَ ٱلْكِتَـٰبُ ۛ فِيهِ');
  assert.equal(res.phoneticWordCount, 3);
  assert.equal(res.tokens[0].kind, 'ornament');
  assert.equal(res.tokens[1].wordIndex, 0);
  assert.equal(res.tokens[2].wordIndex, 1);
  assert.equal(res.tokens[3].kind, 'ornament');
  assert.equal(res.tokens[4].wordIndex, 2);
});

test('mapRefWordToDisplayWordIndex handles exact and unequal lengths', () => {
  assert.equal(mapRefWordToDisplayWordIndex(2, 4, 4), 2);
  assert.equal(mapRefWordToDisplayWordIndex(3, 4, 3), 2);
});

test('streaming early match advances smoothly word by word without pending jitter', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 0);

  // Chunk 1: settled [4, 31], pending [14] -> still on word 0 with ~60% progress
  state = alignStreamingTake(
    SAMPLE_TIMELINE,
    state,
    [makeTok(4, 0), makeTok(31, 1), makeTok(14, 2)],
    2,
  );
  assert.equal(state.activeAyah, 1);
  assert.equal(state.activeWordIndex, 0);
  assert.ok(state.subwordProgress >= 0.5 && state.subwordProgress <= 0.7);

  // Chunk 2: word 0 completes (with word bar id=1 ignored) + 2 pending tokens in wasl word 1
  state = alignStreamingTake(
    SAMPLE_TIMELINE,
    state,
    [
      makeTok(4, 0),
      makeTok(31, 1),
      makeTok(14, 2),
      makeTok(24, 3),
      makeTok(32, 4),
      makeTok(1, 5), // word bar
      makeTok(23, 6),
      makeTok(23, 7),
    ],
    6, // word 0 settled + bar settled, [23, 23] pending
  );
  assert.equal(state.committedGlobalIdx, 1);
  assert.equal(state.activeWordKey, '1:1');
  assert.equal(state.skippedWordKeys.length, 0);
});

test('windowed lookahead handles skipped word and records skipped key', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 0);
  // Recite word 0 cleanly, skip word 1, recite word 2
  const stream = [
    4, 31, 14, 24, 32, // word 0
    12, 31, 8, 24, 34, 25, 32, // word 2 (skipped word 1)
  ].map((id, i) => makeTok(id, i));

  state = alignStreamingTake(SAMPLE_TIMELINE, state, stream, stream.length);
  assert.ok(state.skippedWordKeys.includes('1:1'));
  assert.equal(state.activeWordKey, '1:3');
});

test('auto-reanchor detects jumping to another ayah on the page', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 0);
  // Start in ayah 1 word 0 partially, then jump directly to ayah 2 (words 0 & 1)
  const stream = [
    4, 31, // brief hesitation on 1:0
    2, 23, 8, 31, 24, 5, 33, // 2:0
    23, 32, 23, 23, 34, 26, 32, // 2:1
  ].map((id, i) => makeTok(id, i));

  state = alignStreamingTake(SAMPLE_TIMELINE, state, stream, stream.length);
  assert.equal(state.reanchored, true);
  assert.equal(state.activeAyah, 2);
  assert.ok(state.activeWordIndex >= 1);
});

test('auto-reanchor detects repeating current ayah from start', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 2); // anchored at word 2
  // Reciter repeats from ayah 1 word 0 & word 1
  const stream = [
    4, 31, 14, 24, 32, // 1:0
    2, 23, 23, 34, 26, 32, // 1:1
  ].map((id, i) => makeTok(id, i));

  state = alignStreamingTake(SAMPLE_TIMELINE, state, stream, stream.length);
  assert.equal(state.reanchored, true);
  assert.equal(state.activeAyah, 1);
  assert.ok(state.activeWordIndex <= 2);
});

test('zero false positives: live streaming never emits warning or missed into committedWords', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 0);
  // Word 0 exact, Word 1 skipped, Word 2 with 1 substitution
  const stream = [
    4, 31, 14, 24, 32, // 1:0 exact
    12, 99, 8, 24, 34, 25, 32, // 1:2 slight mismatch
  ].map((id, i) => makeTok(id, i));
  state = alignStreamingTake(SAMPLE_TIMELINE, state, stream, stream.length, { isFinal: true });
  assert.equal(state.committedWords['1:0']?.status, 'matched');
  assert.equal(state.committedWords['1:1'], undefined); // skipped key used only for recovery, not live red flag
  assert.equal(state.committedWords['1:2']?.status, 'matched');

  // Even noisy words never get flagged warning/missed during live streaming
  let state2 = createInitialAlignState(SAMPLE_TIMELINE, 2, 0);
  const noisy = [2, 99, 8, 99, 24, 5, 33].map((id, i) => makeTok(id, i));
  state2 = alignStreamingTake(SAMPLE_TIMELINE, state2, noisy, noisy.length, { isFinal: true });
  for (const entry of Object.values(state2.committedWords)) {
    assert.equal(entry.status, 'matched');
  }
});

test('confidence & breath filtering ignores low-confidence noise and ultra-short breath blips', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 0);
  const stream = [
    { id: 19, name: 'noise', firstMs: 0, peakMs: 10, lastMs: 40, confidence: 0.42 }, // dropped (<0.65)
    { id: 20, name: 'breath', firstMs: 50, peakMs: 55, lastMs: 65, confidence: 0.70 }, // dropped (<25ms, <0.80)
    makeTok(4, 1),
    makeTok(31, 2),
    makeTok(14, 3),
    makeTok(24, 4),
    makeTok(32, 5),
    makeTok(23, 6), // single pending token of next word triggers optimistic move!
  ];
  // First 7 tokens settled (2 noise dropped + 5 clean word 0), last token [23] pending
  state = alignStreamingTake(SAMPLE_TIMELINE, state, stream, 7);
  assert.equal(state.committedWords['1:0']?.status, 'matched');
  assert.equal(state.activeWordKey, '1:1');
});

test('post-word settlement defers committing word until next phoneme or isFinal', () => {
  let state = createInitialAlignState(SAMPLE_TIMELINE, 1, 0);
  const word0Only = [4, 31, 14, 24, 32].map((id, i) => makeTok(id, i));
  state = alignStreamingTake(SAMPLE_TIMELINE, state, word0Only, word0Only.length, { isFinal: false });
  assert.equal(state.committedWords['1:0'], undefined);

  // Finalize take -> now committed cleanly
  state = alignStreamingTake(SAMPLE_TIMELINE, state, word0Only, word0Only.length, { isFinal: true });
  assert.equal(state.committedWords['1:0']?.status, 'matched');
});

test('waqf sukun tolerance and boundary idgham mutamathilayn match cleanly', () => {
  const timeline = buildPhonemeTimeline([
    {
      ayah: 1,
      words: [
        { index: 0, units: [12, 31, 4, 32] }, // ends with short vowel 32 -> waqf drops 32 -> [12,31,4]
        { index: 1, units: [4, 31, 5, 31] }, // starts with consonant 4 (matches previous waqf consonant 4 -> idgham!)
      ],
    },
  ]);

  let state = createInitialAlignState(timeline, 1, 0);
  const stream = [
    12, 31, 4, // word 0 in waqf (dropped trailing short vowel 32)
    31, 5, 31, // word 1 assimilated leading consonant 4
  ].map((id, i) => makeTok(id, i));
  state = alignStreamingTake(timeline, state, stream, stream.length, { isFinal: true });
  assert.equal(state.committedWords['1:0']?.status, 'matched');
  assert.equal(state.committedWords['1:1']?.status, 'matched');
});

test('single recurring word across ayahs never hijacks cursor backward to an earlier ayah', () => {
  // Simulate ayah 1 (earlier page) AND ayah 2 (current page) both containing a long word like "المؤمنون"
  const recurringWordUnits = [2, 23, 25, 33, 2, 25, 32, 26, 33, 26]; // 10 units
  const timeline = buildPhonemeTimeline([
    {
      ayah: 1,
      words: [
        { index: 0, units: [22, 31, 5] },
        { index: 1, units: recurringWordUnits },
      ],
    },
    {
      ayah: 2,
      words: [
        { index: 0, units: [24, 31, 23, 34, 15] }, // 2:0 (hesitation / mismatch start)
        { index: 1, units: recurringWordUnits }, // 2:1 (current ayah's occurrence)
      ],
    },
  ]);

  // Cursor anchored on ayah 2 word 0 -> noise followed by speaking the long recurring word once
  let state = createInitialAlignState(timeline, 2, 0);
  const stream = [
    19, 19, 19, 19, 19, 19, // unrelated opening noise forcing Step 3 reanchor evaluation
    ...recurringWordUnits,
  ].map((id, i) => makeTok(id, i));

  state = alignStreamingTake(timeline, state, stream, stream.length, { isFinal: true });
  // Must stay on ayah 2 and NEVER jump backward to ayah 1!
  assert.equal(state.activeAyah, 2);
});

