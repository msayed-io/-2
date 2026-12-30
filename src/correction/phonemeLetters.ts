/**
 * Port of Natlu `lib/core/phoneme_letters.dart` (commit 95702d4, lines 10‑146).
 * Writes the sounds the engine reports in Arabic letters: `a` `i` `u` are the short vowels
 * (fathah, kasrah, dammah) and `aa` `ii` `uu` the long ones.
 *
 * Dart indexes strings by UTF‑16 code unit (`text[i]`); this port does the same so that every
 * step, including the run lengths, is identical.
 */
import type { ReciterErrorJson } from './types';

const SHADDAH = '\u0651';
const SUKOON = '\u0652';
/** Carries a mark that has no letter of its own. */
const CARRIER = '\u0640';
const HIDDEN_NOON = '\u06BA';

const MARKS: Readonly<Record<string, string>> = {
  a: '\u064E',
  i: '\u0650',
  u: '\u064F',
  '\u064E': '\u064E',
  '\u0650': '\u0650',
  '\u064F': '\u064F',
};

const LONG_VOWELS: Readonly<Record<string, string>> = { a: 'ا', i: 'ي', u: 'و' };

/** Letters whose repetition is only length: never a shaddah. */
const HELD_LETTERS: Readonly<Record<string, string>> = {
  'ا': 'ا',
  '\u06E5': 'و', // small waaw
  '\u06E6': 'ي', // small yaa
  [HIDDEN_NOON]: 'ن',
  '\u06FE': 'م', // hidden meem
};

/** Signs that say how a letter sounds, not which letter it is. */
const SIGNS = /[\u0640\u0687\u06DC\u06EA\u0619\u200B-\u200D\s]/g;

export interface WriteOptions {
  /** Doubles a lone letter. */
  shaddah?: boolean;
  /** Marks a noon that is pronounced in full. */
  clearNoon?: boolean;
  /** Ends in a sukoon. */
  vowelDropped?: boolean;
}

/** `PhonemeLetters.write` (phoneme_letters.dart:52‑120). */
export function writePhonemes(phonemes: string, options: WriteOptions = {}): string {
  const shaddah = options.shaddah ?? false;
  const clearNoon = options.clearNoon ?? false;
  const vowelDropped = options.vowelDropped ?? false;
  const text = phonemes.replace(SIGNS, '');
  let out = '';
  // Whether the last thing written is a letter still without a mark.
  let isBare = false;

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    let end = i + 1;
    while (end < text.length && text[end] === ch) end++;
    const length = end - i;
    const next: string | null = end < text.length ? text[end] : null;
    i = end;

    const mark = MARKS[ch];
    if (mark !== undefined) {
      const longVowel = length > 1 ? LONG_VOWELS[ch] : undefined;
      if (isBare) {
        out += mark;
      } else if (longVowel === undefined) {
        out += `${CARRIER}${mark}${CARRIER}`;
      }
      if (longVowel !== undefined) out += longVowel;
      isBare = false;
      continue;
    }

    if (ch === 'ء') {
      // The seat of the hamzah follows its vowel.
      if (next === 'a' && end + 1 < text.length && text[end + 1] === 'a') {
        out += 'آ';
        while (i < text.length && text[i] === 'a') i++;
        isBare = false;
        continue;
      }
      out += next === null ? 'ء' : next === '\u0650' ? 'إ' : MARKS[next] !== undefined ? 'أ' : 'ء';
      isBare = true;
      continue;
    }

    const held = HELD_LETTERS[ch];
    out += held ?? (ch === 'ٲ' ? 'أ' : ch);
    if (held === undefined && (length > 1 || (shaddah && text.length === length))) {
      out += SHADDAH;
    } else if (clearNoon && ch === 'ن' && (next === null || MARKS[next] === undefined)) {
      out += SUKOON;
    }
    isBare = ch !== 'ا';
  }

  if (vowelDropped && (isBare || out.length === 0)) {
    out += isBare ? SUKOON : `${CARRIER}${SUKOON}${CARRIER}`;
  }
  return out;
}

/** `PhonemeLetters.compare` (phoneme_letters.dart:124‑142): what had to be said and what was heard. */
export function comparePhonemes(error: ReciterErrorJson): { expected: string; heard: string } {
  const expected = error.expectedPh;
  const heard = error.predictedPh;
  // Both noons are the same letter, and the Mushaf tells them apart the same way:
  // only the one pronounced in full has a sukoon.
  const noons = expected.includes(HIDDEN_NOON) !== heard.includes(HIDDEN_NOON);
  return {
    expected: writePhonemes(expected, { clearNoon: noons }),
    heard: writePhonemes(heard, {
      clearNoon: noons,
      vowelDropped: error.errorType === 'tashkeel' && hasVowel(expected) && !hasVowel(heard),
    }),
  };
}

/** phoneme_letters.dart:144‑145 */
function hasVowel(phonemes: string): boolean {
  for (let i = 0; i < phonemes.length; i++) if (MARKS[phonemes[i]] !== undefined) return true;
  return false;
}
