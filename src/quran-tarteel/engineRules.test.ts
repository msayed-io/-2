import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipVoiceSearchText, VOICE_SEARCH_MAX_CHARS, voiceSearchQueryOf } from './voiceSearch';
import { describeReciterError, feedbackItemForVerdict, VERDICT_STATUS_MAP } from './tajweedFeedback';

const AYAT_KURSI_START = 'اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ ۚ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ ۚ لَهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ';

test('voice search: input is clipped to 50 characters (PARITY_REPORT rule)', () => {
  assert.equal(VOICE_SEARCH_MAX_CHARS, 50);
  const clipped = clipVoiceSearchText(AYAT_KURSI_START);
  assert.ok(Array.from(clipped).length <= 50, `got ${Array.from(clipped).length}`);
  assert.ok(AYAT_KURSI_START.startsWith(clipped.trimEnd()), 'the clip keeps the beginning of the query');
  assert.equal(voiceSearchQueryOf({ text: AYAT_KURSI_START }), clipped);
});

test('voice search: short queries are returned unchanged and blank text stays empty', () => {
  assert.equal(clipVoiceSearchText('  بِسْمِ اللَّهِ  '), 'بِسْمِ اللَّهِ');
  assert.equal(clipVoiceSearchText(''), '');
  assert.equal(clipVoiceSearchText(null as unknown as string), '');
  assert.equal(clipVoiceSearchText(undefined as unknown as string), '');
});

test('voice search: the clip never leaves an orphan combining mark at the end', () => {
  // A string where a base letter + marks straddles the limit.
  const base = 'ا'.repeat(49);
  const text = `${base}بِسْمِ`; // 50th char is "ب" followed by marks
  const clipped = clipVoiceSearchText(text);
  const chars = Array.from(clipped);
  assert.ok(chars.length <= 50);
  const last = chars[chars.length - 1]?.codePointAt(0) ?? 0;
  const isMark = (cp: number) => (cp >= 0x064b && cp <= 0x065f) || (cp >= 0x06d6 && cp <= 0x06ed);
  assert.equal(isMark(last), false, 'last character is a base letter, not a tashkeel mark');
});

test('verdicts: correct → matched, tajweedWarning → warning, skipped → missed', () => {
  assert.deepEqual(VERDICT_STATUS_MAP, { correct: 'matched', tajweedWarning: 'warning', skipped: 'missed' });
  assert.deepEqual(feedbackItemForVerdict('correct', null, null), { status: 'matched', notes: [] });
  const skipped = feedbackItemForVerdict('skipped', 'mismatch', null);
  assert.equal(skipped.status, 'missed');
  assert.equal(skipped.notes[0]?.titleAr, 'كلمة مختلفة عن نص المصحف');
  const warning = feedbackItemForVerdict('tajweedWarning', null, []);
  assert.equal(warning.status, 'warning');
  assert.deepEqual(warning.notes, []);
});

test('verdicts: tajweed errors are named in Arabic with the engine details kept', () => {
  const [item] = [feedbackItemForVerdict('tajweedWarning', null, [
    {
      errorType: 'tajweed',
      speechErrorType: 'delete',
      durationStatus: 'underheld',
      expectedPh: 'بiسمi',
      predictedPh: 'بiسم',
      expectedRule: { ruleType: 'madd', ruleId: 2, goldenLen: 2.5, level: 1 },
      expectedDuration: 0.25,
      actualDuration: 0.12,
      refSpan: null,
    },
  ])];
  assert.equal(item.status, 'warning');
  assert.equal(item.notes.length, 1);
  const note = item.notes[0]!;
  assert.match(note.titleAr, /المد/);
  assert.match(note.detailAr, /المتوقع/);
  assert.match(note.detailAr, /المد ناقص/);
  assert.equal(note.ruleCategory, 'madd');

  const swap = describeReciterError({
    errorType: 'normal',
    speechErrorType: 'replace',
    durationStatus: null,
    expectedPh: 'ض',
    predictedPh: 'د',
    expectedRule: {},
    expectedDuration: null,
    actualDuration: null,
    refSpan: null,
  });
  assert.equal(swap.titleAr, 'خطأ في نطق الحرف');
  assert.match(swap.detailAr, /تبديل في النطق/);
  assert.match(swap.detailAr, /ض/);
});
