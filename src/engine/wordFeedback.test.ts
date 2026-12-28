import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeAyahFeedback, type EngineResult } from './index';

function makeBaseResult(): EngineResult {
  return {
    path: [4, 31, 14, 24, 32, 2, 23, 23, 34, 26, 32, 12, 31, 8, 24, 34, 25, 32],
    path_word: [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2],
    spans: [
      [0, 1, 3],
      [1, 3, 5],
      [2, 5, 7],
      [3, 7, 9],
      [4, 9, 11],
      [5, 12, 14],
      [6, 14, 16],
      [7, 16, 18],
      [8, 18, 22],
      [9, 22, 24],
      [10, 24, 26],
      // word 2 has zero frames in this simulated take!
      [11, -1, -1],
      [12, -1, -1],
      [13, -1, -1],
      [14, -1, -1],
      [15, -1, -1],
      [16, -1, -1],
      [17, -1, -1],
    ],
    sites: [
      {
        i: 0,
        window: [4, 31],
        word: 0,
        classes: {
          vowel_sub: {
            alternative: [4, 32],
            llr_log_probs: 4.5,
            llr_inter1: 4.1,
            fused: 4.3,
            label: 'sub1:i',
          },
        },
        flagged: {
          strict: { classes: ['vowel_sub'], site_class: 'vowel_sub' },
          balanced: { classes: ['vowel_sub'], site_class: 'vowel_sub' },
        },
      },
    ],
    madd: {
      short_vowel_median_frames: 2,
      items: [
        {
          i: 8,
          class: 'fixed2',
          scoring: [2],
          aared_at_stop: false,
          ratio: 1.5,
          count: { strict: 2, balanced: 2 },
          flagged: { strict: false, balanced: false },
        },
      ],
    },
    qalqalah: [],
    gemination: [
      {
        i: 6, // word 1
        p_held: 0.12,
        flagged: { strict: true, balanced: true },
      },
    ],
    must_flag: { strict: [[0, 'vowel_sub']], balanced: [[0, 'vowel_sub']] },
  };
}

test('summarizeAyahFeedback classifies warning, gemination warning, and missed word correctly', () => {
  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: makeBaseResult(),
    preset: 'strict',
    calibrationStatus: {
      sites: { vowel_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
  });

  assert.equal(summary.words['1:0'].status, 'warning');
  assert.equal(summary.words['1:0'].notes[0].kind, 'harakat');
  assert.equal(summary.words['1:1'].status, 'warning');
  assert.equal(summary.words['1:1'].notes[0].ruleCategory, 'shadda');
  assert.equal(summary.words['1:2'].status, 'missed');
  assert.equal(summary.words['1:2'].notes[0].kind, 'omitted');
  assert.equal(summary.outcome.correct, false);
});

test('summarizeAyahFeedback ignores trailing unrecited words when isCompleteAyah is false', () => {
  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: makeBaseResult(),
    preset: 'strict',
    calibrationStatus: {
      sites: { vowel_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    isCompleteAyah: false,
  });

  assert.equal(summary.words['1:0'].status, 'warning');
  assert.equal(summary.words['1:1'].status, 'warning');
  assert.equal(summary.words['1:2'], undefined);
  assert.equal(summary.missedCount, 0);
});

test('summarizeAyahFeedback produces zero false flags on a completely silent take', () => {
  const silent = makeBaseResult();
  silent.sites = [];
  silent.madd.items = [];
  silent.gemination = [];
  silent.qalqalah = [];
  silent.spans = silent.path.map((_, i) => [i, -1, -1]);

  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: silent,
    preset: 'strict',
    calibrationStatus: {
      sites: { vowel_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
  });

  assert.equal(Object.keys(summary.words).length, 0);
  assert.equal(summary.missedCount, 0);
  assert.equal(summary.warningCount, 0);
  assert.equal(summary.outcome.correct, true);
});

test('summarizeAyahFeedback explains vowel_sub, cons_sub, madd, and qalqalah in clear Arabic without raw label codes', () => {
  const res = makeBaseResult();
  res.sites = [
    {
      i: 0,
      window: [4, 31],
      word: 0,
      classes: {
        vowel_sub: {
          alternative: [4, 32],
          llr_log_probs: 4.5,
          llr_inter1: 4.1,
          fused: 4.3,
          label: 'sub1:i',
        },
      },
      flagged: {
        strict: { classes: ['vowel_sub'], site_class: 'vowel_sub' },
        balanced: { classes: ['vowel_sub'], site_class: 'vowel_sub' },
      },
    },
    {
      i: 5,
      window: [3, 31],
      word: 1,
      classes: {
        cons_sub: {
          alternative: [25, 31],
          llr_log_probs: 5.2,
          llr_inter1: 4.8,
          fused: 5.0,
          label: 'sub0:m',
        },
      },
      flagged: {
        strict: { classes: ['cons_sub'], site_class: 'cons_sub' },
        balanced: { classes: ['cons_sub'], site_class: 'cons_sub' },
      },
    },
  ];
  res.madd.items = [
    {
      i: 8,
      class: 'muttasil',
      scoring: [4, 5],
      aared_at_stop: false,
      ratio: 1.1,
      count: { strict: 2, balanced: 2 },
      flagged: { strict: true, balanced: true },
    },
  ];
  res.qalqalah = [
    {
      i: 11, // ref letter 12 -> ز or let's pick 22=ق on path
      p_burst: 0.1,
      flagged: { strict: true, balanced: false },
    },
  ];
  res.path[11] = 22; // ق

  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: { vowel_sub: 'validated', cons_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    isCompleteAyah: false,
  });

  const w0Notes = summary.words['1:0'].notes;
  assert.ok(w0Notes[0].titleAr.includes('تبديل الحركة'));
  assert.ok(w0Notes[0].titleAr.includes('الفتحة'));
  assert.ok(w0Notes[0].titleAr.includes('الكسرة'));
  assert.ok(!w0Notes[0].detailAr.includes('sub1:i'));
  assert.ok(!w0Notes[0].detailAr.includes('قراءة النموذج'));

  const w1 = summary.words['1:1'];
  assert.equal(w1.status, 'missed');
  assert.ok(w1.notes[0].titleAr.includes('إبدال حرف'));
  assert.ok(w1.notes.some((n) => n.titleAr.includes('تقصير') && n.ruleCategory === 'madd'));
  assert.ok(!w1.notes[0].detailAr.includes('sub0:m'));
});

test('summarizeAyahFeedback skips short 1-2 phoneme particles omitted only by Viterbi collapse', () => {
  const res = makeBaseResult();
  res.sites = [];
  res.gemination = [];
  res.madd.items = [];
  res.qalqalah = [];
  // Mark word 0 as 1 phoneme omitted inside an incomplete take
  res.path = [4, 2, 23, 23, 34, 26, 32];
  res.path_word = [0, 1, 1, 1, 1, 1, 1];
  res.spans = [
    [0, -1, -1],
    [1, 5, 8],
    [2, 8, 10],
    [3, 10, 12],
    [4, 12, 16],
    [5, 16, 19],
    [6, 19, 22],
  ];

  const summary = summarizeAyahFeedback({
    ayah: 2,
    refWordCount: 2,
    displayWordCount: 2,
    refWordUnitCounts: [2, 6],
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: {},
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    isCompleteAyah: true,
  });

  assert.equal(summary.words['2:0']?.status, 'matched');
  assert.equal(summary.missedCount, 0);
});

test('summarizeAyahFeedback returns clean outcome when alignedWordCount is 0 even if sites has noise entries', () => {
  const silent = makeBaseResult();
  silent.spans = silent.path.map((_, i) => [i, -1, -1]);

  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: silent,
    preset: 'strict',
    calibrationStatus: {
      sites: { vowel_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
  });

  assert.equal(Object.keys(summary.words).length, 0);
  assert.equal(summary.outcome.correct, true);
});

test('summarizeAyahFeedback respects startWordIndex and skipFinalWordWasl boundaries', () => {
  const res = makeBaseResult();
  res.madd.items.push({
    i: 12, // word 2 (last word)
    class: 'fixed2',
    scoring: [2],
    aared_at_stop: false,
    ratio: 0.9,
    count: { strict: 1, balanced: 1 },
    flagged: { strict: true, balanced: true },
  });
  res.spans[11] = [11, 26, 28];
  res.spans[12] = [12, 28, 30];

  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: { vowel_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    startWordIndex: 1,
    skipFinalWordWasl: true,
    isCompleteAyah: true,
  });

  // Word 0 skipped (before startWordIndex)
  assert.equal(summary.words['1:0'], undefined);
  // Word 1 keeps gemination warning
  assert.equal(summary.words['1:1']?.status, 'warning');
  // Word 2 keeps matched without wasl final-word penalty
  assert.equal(summary.words['1:2']?.status, 'matched');
});

test('summarizeAyahFeedback guards against false omitted flag when CTC sites checked word consonants', () => {
  const res = makeBaseResult();
  res.sites = [
    {
      i: 11,
      window: [12, 31],
      word: 2,
      classes: {},
      flagged: {
        strict: { classes: [], site_class: null },
        balanced: { classes: [], site_class: null },
      },
    },
  ];
  res.gemination = [];

  const summary = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: { cons_sub: 'validated', cons_del: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    consOmissionChecked: true,
    isCompleteAyah: true,
  });

  assert.equal(summary.words['1:2']?.status, 'matched');
  assert.equal(summary.missedCount, 0);
});

test('summarizeAyahFeedback deduplicates long_to_short against madd and suppresses cascading gemination/qalqalah on cons_sub word', () => {
  const res = makeBaseResult();
  res.sites = [
    {
      i: 7,
      window: [23, 34],
      word: 1,
      classes: {
        long_to_short: {
          alternative: [23, 32],
          llr_log_probs: 4.5,
          llr_inter1: 4.2,
          fused: 4.3,
          label: 'long_to_short:u',
        },
        cons_sub: {
          alternative: [25, 34],
          llr_log_probs: 5.0,
          llr_inter1: 4.8,
          fused: 4.9,
          label: 'sub0:m',
        },
      },
      flagged: {
        strict: { classes: ['long_to_short'], site_class: 'long_to_short' },
        balanced: { classes: ['long_to_short'], site_class: 'long_to_short' },
      },
    },
  ];
  res.madd.items = [
    {
      i: 8, // matches s.i + 1
      class: 'fixed2',
      scoring: [2],
      aared_at_stop: false,
      ratio: 1.0,
      count: { strict: 1, balanced: 1 },
      flagged: { strict: true, balanced: true },
    },
  ];
  res.qalqalah = [];
  res.gemination = [];

  const deduped = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: { long_to_short: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    isCompleteAyah: false,
  });

  // Only one note for long_to_short; duplicate madd note suppressed
  assert.equal(deduped.words['1:1']?.notes.length, 1);

  // Now check severe cons_sub suppresses secondary gemination/qalqalah on the same word
  res.sites[0].flagged.strict = { classes: ['cons_sub'], site_class: 'cons_sub' };
  res.madd.items = [];
  res.gemination = [{ i: 6, p_held: 0.12, flagged: { strict: true, balanced: true } }];
  res.qalqalah = [{ i: 5, p_burst: 0.1, flagged: { strict: true, balanced: true } }];
  res.path[5] = 22;

  const severeWord = summarizeAyahFeedback({
    ayah: 1,
    refWordCount: 3,
    displayWordCount: 3,
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: { cons_sub: 'validated' },
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    isCompleteAyah: false,
  });

  assert.equal(severeWord.words['1:1']?.status, 'missed');
  assert.equal(severeWord.words['1:1']?.notes.length, 1);
  assert.equal(severeWord.words['1:1']?.notes[0].kind, 'letter');
});

test('summarizeAyahFeedback never marks skipped zero-frame gap words as green matched in incomplete takes', () => {
  const res = makeBaseResult();
  res.sites = [];
  res.gemination = [];
  res.madd.items = [];
  res.qalqalah = [];
  // Only word 0 (5 units) and word 6 aligned; words 1..5 have 0 frames (<40% of 7 words aligned)
  res.path = [4, 31, 14, 24, 32, 3, 31, 4, 32, 5, 31, 6, 32, 7, 31, 8, 32, 9, 31, 10, 32, 11, 31, 12, 32];
  res.path_word = [0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 6, 6];
  res.spans = res.path.map((_id, i) => {
    const rw = res.path_word[i];
    if (rw === 0 || rw === 6) return [i, i * 2 + 1, i * 2 + 3] as [number, number, number];
    return [i, -1, -1] as [number, number, number];
  });

  const summary = summarizeAyahFeedback({
    ayah: 3,
    refWordCount: 7,
    displayWordCount: 7,
    result: res,
    preset: 'strict',
    calibrationStatus: {
      sites: {},
      madd: 'validated',
      qalqalah: 'validated',
      gemination: 'validated',
    },
    isCompleteAyah: false,
  });

  for (let skippedDisp = 1; skippedDisp <= 5; skippedDisp++) {
    assert.notEqual(
      summary.words[`3:${skippedDisp}`]?.status,
      'matched',
      `Skipped zero-frame word 3:${skippedDisp} must NEVER be marked matched green`,
    );
  }
});

