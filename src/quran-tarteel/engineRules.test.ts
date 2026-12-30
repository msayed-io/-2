import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipVoiceSearchText, VOICE_SEARCH_MAX_CHARS, voiceSearchQueryOf } from './voiceSearch';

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
