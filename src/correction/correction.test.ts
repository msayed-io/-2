/**
 * Input/output parity of the ported correction modules against Natlu's Dart (commit 95702d4).
 * Each test names the Dart lines it mirrors; the expected values are read off that code.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ayahTiming, AyahTiming, WordTiming } from './wordTiming';
import { comparePhonemes, writePhonemes } from './phonemeLetters';
import { describeError, durationVerdict, errorNameOf, isDoubled } from './errorNote';
import { HighlightStore } from './highlightStore';
import { adviceHoldLonger, notesTarget, seconds } from './l10nAr';
import { Mistake, MistakeLog } from './mistakeLog';
import { ValueNotifier } from './notifier';
import { packAyahKey, packWordKey, toArabicDigits, unpackAyahKey, unpackWordKey } from './quranCoordinate';
import {
  DEFAULT_TAJWEED_CONFIG,
  readStoredRecitationSettings,
  RecitationSettings,
  sameTajweedConfig,
} from './recitationSettings';
import { Teacher, type TeacherHost, type TeacherVoice, type TeacherWord } from './teacher';
import { canCheckQalqalah, resolveTajweedConfig } from './tajweedConfig';
import type { ReciterErrorJson, WordJudged } from './types';

const judged = (wordInAyah: number, verdict: WordJudged['verdict'], extra: Partial<WordJudged> = {}): WordJudged => ({
  surah: 1,
  ayah: 2,
  wordInAyah,
  verdict,
  tajweedErrors: null,
  skipReason: verdict === 'skipped' ? 'skipped' : verdict === 'correct' ? null : 'mismatch',
  isUpdate: false,
  ...extra,
});

test('quran_coordinate.dart: keys pack surah, ayah and word; digits become Arabic‑Indic', () => {
  assert.equal(packWordKey(1, 2, 3), (1 << 20) | (2 << 8) | 3);
  assert.deepEqual(unpackWordKey(packWordKey(114, 286, 255)), { surah: 114, ayah: 286, word0: 255 });
  assert.equal(packAyahKey(2, 255), (2 << 16) | 255);
  assert.deepEqual(unpackAyahKey(packAyahKey(2, 255)), { surah: 2, ayah: 255 });
  assert.equal(toArabicDigits('12 / 7'), '١٢ / ٧');
  assert.equal(toArabicDigits(0), '٠');
  assert.equal(toArabicDigits('×3'), '×٣');
});

test('mistake_log.dart: a wrong word is listed once however often it does, and leaves when read right', () => {
  let tajweed = false;
  const log = new MistakeLog(() => tajweed);
  assert.equal(log.isEmpty, true);
  assert.equal(log.count.value, 0);

  log.add(judged(0, 'skipped'));
  log.add(judged(1, 'skipped'));
  assert.equal(log.count.value, 2);
  assert.equal(log.countOf('skipped'), 2);
  assert.equal(log.countOf('tajweedWarning'), 0);
  assert.deepEqual(log.byAyah().map((a) => a.map((m) => m.word.wordInAyah)), [[0, 1]]);

  // The same look at the same recitation again is not another time (mistake_log.dart:66‑69).
  log.add(judged(0, 'skipped', { isUpdate: true }));
  assert.equal(log.byAyah()[0][0].times, 1);
  // A new time is.
  log.add(judged(0, 'skipped'));
  assert.equal(log.byAyah()[0][0].times, 2);
  // A different way of going wrong is kept as the last one, and counts as a time.
  log.add(judged(1, 'skipped', { skipReason: 'mismatch' }));
  assert.equal(log.byAyah()[0][1].times, 2);
  assert.equal(log.byAyah()[0][1].word.skipReason, 'mismatch');

  // Read correctly: gone. A word never listed stays unlisted.
  log.add(judged(0, 'correct'));
  assert.equal(log.count.value, 1);
  log.add(judged(5, 'correct'));
  assert.equal(log.count.value, 1);

  // Without tajweed a correct word does not clear a tajweed note (mistake_log.dart:60‑63).
  log.add(judged(2, 'tajweedWarning', { skipReason: null }));
  log.add(judged(2, 'correct'));
  assert.equal(log.countOf('tajweedWarning'), 1);
  tajweed = true;
  log.add(judged(2, 'correct'));
  assert.equal(log.countOf('tajweedWarning'), 0);

  log.clear();
  assert.equal(log.isEmpty, true);
  assert.equal(log.count.value, 0);
});

test('mistake_log.dart: with notes on the tajweed two mistakes are never alike', () => {
  const a = judged(0, 'tajweedWarning', { tajweedErrors: [{ errorType: 'tajweed' } as ReciterErrorJson] });
  const b = judged(0, 'tajweedWarning', { tajweedErrors: [{ errorType: 'tajweed' } as ReciterErrorJson] });
  assert.equal(new Mistake(a, 1).isLike(b), false);
  assert.equal(new Mistake(judged(0, 'skipped'), 1).isLike(judged(0, 'skipped')), true);
  assert.equal(new Mistake(judged(0, 'skipped'), 1).isLike(judged(0, 'skipped', { skipReason: 'mismatch' })), false);
  assert.equal(new Mistake(judged(0, 'tajweedWarning'), 1).isLike(judged(0, 'tajweedWarning')), true, 'a yellow word without notes is like another');
});

test('highlighting_controller.dart: verdicts, notes and what clearing takes away', () => {
  const store = new HighlightStore();
  const note = { errorType: 'tajweed', expectedRule: { ruleType: 'maddNormal' } } as ReciterErrorJson;
  assert.equal(store.setWordVerdict(1, 1, 0, 'correct'), true);
  assert.equal(store.setWordVerdict(1, 1, 0, 'correct'), false, 'the same verdict again changes nothing');
  assert.equal(store.isRead(1, 1, 0), true);
  assert.equal(store.isYellow(1, 1, 0), false);
  assert.equal(store.hasAyahHighlights(1, 1), true);

  assert.equal(store.setWordVerdict(1, 1, 1, 'tajweedWarning', [note]), true);
  assert.equal(store.isYellow(1, 1, 1), true);
  assert.deepEqual(store.errorsFor(1, 1, 1), [note]);
  // A later look without notes keeps the notes it had (highlighting_controller.dart:48‑54).
  assert.equal(store.setWordVerdict(1, 1, 1, 'tajweedWarning', null), false);
  assert.deepEqual(store.errorsFor(1, 1, 1), [note]);
  // Only a yellow word keeps notes.
  assert.equal(store.errorsFor(1, 1, 0), null);
  store.setWordVerdict(1, 1, 1, 'correct');
  assert.equal(store.errorsFor(1, 1, 1), null);
  assert.equal(store.hasAyahHighlights(1, 2), false);

  store.setWordVerdict(1, 2, 0, 'skipped');
  store.setWordVerdict(1, 3, 0, 'skipped');
  assert.equal(store.clearFrom(1, 2), true);
  assert.equal(store.isRead(1, 1, 0), true);
  assert.equal(store.isRead(1, 2, 0), false);
  assert.equal(store.isRead(1, 3, 0), false);
  assert.equal(store.clearFrom(1, 4), false, 'nothing was there to clear');
  // Out of range is no word at all.
  assert.equal(store.setWordVerdict(0, 1, 0, 'correct'), false);
  assert.equal(store.setWordVerdict(1, 1, -1, 'correct'), false);
  assert.equal(store.wordVerdict(1, 1, -1), null);
});

test('phoneme_letters.dart: letters are written with their mark, and what was heard is set against what should be', () => {
  // The engine sends Arabic consonants with Latin vowels (phoneme_letters.dart:5‑9).
  assert.equal(writePhonemes('دi'), 'د\u0650');
  assert.equal(writePhonemes('بa'), 'ب\u064E');
  assert.equal(writePhonemes('بu'), 'ب\u064F');
  // A doubled letter is written with a shaddah; a lone one only when asked.
  assert.equal(writePhonemes('ببa'), 'ب\u0651\u064E');
  assert.equal(writePhonemes('بa'), 'ب\u064E');
  assert.equal(writePhonemes('ب', { shaddah: true }), 'ب\u0651');
  assert.equal(writePhonemes('بa', { shaddah: true }), 'ب\u064E', 'a letter with a vowel is not doubled');
  // Long vowels are letters; a mark with no letter of its own sits on a carrier.
  assert.equal(writePhonemes('بaa'), 'ب\u064Eا');
  assert.equal(writePhonemes('بii'), 'ب\u0650ي');
  assert.equal(writePhonemes('a'), '\u0640\u064E\u0640');
  // Alif is never doubled: its repetition is length.
  assert.equal(writePhonemes('اا'), 'ا', 'a held letter is written once, however long it was held');
  // A noon said in full wears a sukoon; a dropped vowel ends in one.
  assert.equal(writePhonemes('ن', { clearNoon: true }), 'ن\u0652');
  assert.equal(writePhonemes('ن'), 'ن');
  assert.equal(writePhonemes('ب', { vowelDropped: true }), 'ب\u0652');
  assert.equal(writePhonemes('', { vowelDropped: true }), '\u0640\u0652\u0640');
  // The signs of the other engine are dropped.
  assert.equal(writePhonemes('\u0640ب\u200Ca'), 'ب\u064E');
  assert.equal(writePhonemes('\u200Fبa'), '\u200Fب\u064E', 'a right‑to‑left mark is a letter of the text, not a sign');

  const said = (expectedPh: string, predictedPh: string, errorType = 'pronunciation'): ReciterErrorJson => ({ errorType, expectedPh, predictedPh } as unknown as ReciterErrorJson);
  assert.deepEqual(comparePhonemes(said('بa', 'بi')), { expected: 'ب\u064E', heard: 'ب\u0650' });
  assert.deepEqual(comparePhonemes(said('بa', '')), { expected: 'ب\u064E', heard: '' });
  // A tashkeel error with no vowel heard shows the dropped vowel (phoneme_letters.dart:135‑141).
  assert.deepEqual(comparePhonemes(said('بa', 'ب', 'tashkeel')), { expected: 'ب\u064E', heard: 'ب\u0652' });
  // Both noons are one letter: only the one said in full has a sukoon.
  assert.deepEqual(comparePhonemes(said('ن', '\u06BA')), { expected: 'ن\u0652', heard: 'ن' });
});

test('error_detail_dialog.dart: name and advice of every kind of correction', () => {
  const tajweed = (rule: Record<string, unknown> | undefined, extra: Partial<ReciterErrorJson> = {}): ReciterErrorJson =>
    ({ errorType: 'tajweed', expectedRule: rule, ...extra }) as unknown as ReciterErrorJson;
  assert.deepEqual(describeError(tajweed({ ruleType: 'maddNormal' }, { durationStatus: 'underheld', expectedRule: { ruleType: 'maddNormal', goldenLen: 2 } as unknown as ReciterErrorJson['expectedRule'] })), {
    title: 'المد الطبيعي',
    advice: adviceHoldLonger(2),
  });
  assert.equal(describeError(tajweed({ ruleType: 'maddNormal' }, { durationStatus: 'overheld' })).advice, 'لا تبالغ في مد الصوت');
  assert.equal(describeError(tajweed({ ruleType: 'shaddah' })).advice, 'اضغط على مخرج الحرف المشدد');
  assert.equal(describeError(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 3 })).title, 'غنة الإخفاء أو الإقلاب');
  assert.equal(describeError(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 3 })).advice, 'أعطِ غنة الإخفاء أو الإقلاب زمن حركتين كاملتين مع إخفاء النون');
  assert.equal(describeError(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 4 })).title, 'غنة الإدغام بغنة');
  assert.equal(describeError(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 2 })).title, 'غنة النون أو الميم المشددتين');
  assert.equal(describeError(tajweed({ ruleType: 'ghunnah' })).title, 'غنة (حركتان)');
  assert.equal(describeError(tajweed({ ruleType: 'qalqalah', level: 2 })).title, 'قلقلة كبرى');
  assert.equal(describeError(tajweed({ ruleType: 'qalqalah' })).title, 'قلقلة صغرى');
  assert.equal(describeError(tajweed({ ruleType: 'plainLetter' })).title, 'حرف بدون مد (التمطيط)');
  assert.equal(describeError(tajweed(undefined)).title, 'حكم تجويد');
  assert.deepEqual(describeError({ errorType: 'tashkeel' } as unknown as ReciterErrorJson), { title: 'خطأ في التشكيل', advice: 'احرص على ضبط الحركة الصحيحة (فتحة، ضمة، كسرة)' });
  assert.equal(describeError({ errorType: 'pronunciation', speechErrorType: 'insert' } as unknown as ReciterErrorJson).title, 'إضافة حرف زائد');
  assert.equal(describeError({ errorType: 'pronunciation', speechErrorType: 'delete' } as unknown as ReciterErrorJson).title, 'حرف ساقط');
  assert.equal(describeError({ errorType: 'pronunciation' } as unknown as ReciterErrorJson).title, 'خطأ في النطق');
  assert.equal(adviceHoldLonger(1), 'أطل زمن مد الصوت بمقدار حركتين');
  assert.equal(adviceHoldLonger(2), 'أطل زمن مد الصوت بمقدار حركتين');
  assert.equal(adviceHoldLonger(4), 'أطل زمن مد الصوت بمقدار ٤ حركات');

  // `nameOf`: every kind of ghunnah is just Ghunnah; the rest is the name without what the notes add in brackets.
  assert.equal(errorNameOf(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 4 })), 'غنة', 'every kind of ghunnah is just Ghunnah');
  assert.equal(errorNameOf(tajweed({ ruleType: 'plainLetter' })), 'حرف بدون مد');
  assert.equal(errorNameOf({ errorType: 'pronunciation', speechErrorType: 'insert' } as unknown as ReciterErrorJson), 'إضافة حرف زائد');
  // `_isDoubled`: a shaddah rule, or a ghunnah that expects two.
  assert.equal(isDoubled(tajweed({ ruleType: 'shaddah' })), true);
  assert.equal(isDoubled(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 2 })), true);
  assert.equal(isDoubled(tajweed({ ruleType: 'ghunnah', ghunnaExpected: 3 })), false);
  assert.equal(isDoubled(tajweed({ ruleType: 'maddNormal' })), false);
});

test('error_detail_dialog.dart: the duration bar keeps room after the longer of the two', () => {
  const short = durationVerdict(0.6, 0.2, 'underheld');
  assert.equal(short.label, 'نقص');
  assert.equal(short.color, 'red');
  assert.equal(short.fill, 0.2 / (0.6 * 1.12));
  assert.equal(short.mark, 1 / 1.12);
  const long = durationVerdict(0.6, 0.9, null);
  assert.equal(long.isLong, true);
  assert.equal(long.color, 'warning');
  assert.equal(long.fill, 0.9 / (0.9 * 1.12), 'the longer one never touches the edge');
  assert.equal(long.mark, 0.6 / (0.9 * 1.12));
  const right = durationVerdict(0.6, 0.6, 'valid');
  assert.equal(right.isShort || right.isLong, false);
  assert.equal(right.color, 'green');
  assert.equal(right.label, 'صحيح');
  assert.equal(durationVerdict(0, 0, null).fill, 0);
  assert.equal(seconds(0.2), '٠.٢٠ ث');
  assert.equal(seconds(1.5), '١.٥٠ ث');
  assert.equal(notesTarget(seconds(0.6)), 'المطلوب ٠.٦٠ ث');
});

test('app_state.dart: settings map onto the engine tracker config as Natlu builds it', () => {
  const settings = new RecitationSettings();
  assert.equal(settings.isTajweedMode, false);
  assert.equal(settings.isTeacherOn, false);
  assert.deepEqual(settings.tajweedConfig, { ...DEFAULT_TAJWEED_CONFIG });
  const base = settings.trackerConfig;
  assert.equal(base.recitationSpeed, 'fast');
  assert.equal(base.matchingStrictness, 'general');
  assert.equal(base.enableAutoReanchor, true);
  assert.deepEqual(base.reanchor, { allowBackward: false, maxDistRatio: 0.15 });
  assert.equal(base.reanchorStallThreshold, 30);
  assert.equal(base.tajweed, settings.tajweedConfig);

  settings.setTeacher(true);
  assert.equal(settings.trackerConfig.reanchorStallThreshold, 20);
  settings.setMode('tajweed');
  assert.equal(settings.trackerConfig.recitationSpeed, 'normal');
  settings.setMatchingStrictness('strict');
  assert.equal(settings.trackerConfig.matchingStrictness, 'strict');

  // The user's stored choices come back on the next visit, each under its own key (app_state.dart:1031‑1051).
  const store: Record<string, boolean | string> = { tajweed_check_madd: false, tajweed_check_tashkeel: true, teacher_on: true, strict_matching: true };
  const read = (key: string): boolean | string | null => store[key] ?? null;
  const stored = readStoredRecitationSettings(read);
  assert.equal(stored.savedMode, null, 'nothing was saved in a bare process');
  assert.deepEqual(stored.rules, { checkMadd: false, checkTashkeel: true, checkGhunnah: null, checkShaddah: null, checkQalqalah: null, checkLetterSwap: null, checkPlainLetters: null });
  assert.equal(stored.teacher, true);
  assert.equal(stored.strict, true);
  store.tajweed_check_madd = true;
  store.teacher_on = false;
  delete store.tajweed_check_tashkeel;
  const restored = new RecitationSettings(() => {}, read);
  assert.equal(restored.isTajweedMode, true, 'whoever chose a rule keeps tajweed on');
  assert.equal(restored.isTeacherOn, false);
  assert.equal(restored.matchingStrictness, 'strict');
  assert.equal(restored.tajweedConfig.checkMadd, true);
  assert.equal(restored.tajweedConfig.checkTashkeel, false, 'the tashkeel rule falls back to the saved mode only');
  // The teacher was on without being saved.
  store.app_mode = 'tajweed';
  store.teacher_on = true;
  const legacy = new RecitationSettings(() => {}, read);
  assert.equal(legacy.tajweedConfig.checkTashkeel, true);
  assert.equal(legacy.isTeacherOn, true);
  assert.equal(sameTajweedConfig(DEFAULT_TAJWEED_CONFIG, { ...DEFAULT_TAJWEED_CONFIG }), true);
  assert.equal(sameTajweedConfig(DEFAULT_TAJWEED_CONFIG, { ...DEFAULT_TAJWEED_CONFIG, checkMadd: !DEFAULT_TAJWEED_CONFIG.checkMadd }), false);

  // The reader the application uses, with a storage as the browser keeps it: booleans as text, the
  // mode as text. Whoever turned tajweed off keeps it off on the next visit, whatever rules are ticked.
  const backing: Record<string, string> = { app_mode: 'wordChecker', tajweed_check_madd: 'true', teacher_on: 'false', strict_matching: 'true' };
  globalThis.localStorage = { getItem: (k: string) => backing[k] ?? null, setItem: (k: string, v: string) => { backing[k] = v; } } as unknown as Storage;
  const fromBrowser = new RecitationSettings();
  assert.equal(fromBrowser.isTajweedMode, false);
  assert.equal(fromBrowser.isTeacherOn, false);
  assert.equal(fromBrowser.tajweedConfig.checkMadd, true);
  assert.equal(fromBrowser.matchingStrictness, 'strict');
  delete (globalThis as { localStorage?: unknown }).localStorage;
  // Listeners hear a change, and only a change.
  const heard: boolean[] = [];
  settings.modeNotifier.addListener(() => heard.push(settings.isTajweedMode));
  settings.setMode('tajweed');
  settings.setMode('wordChecker');
  assert.deepEqual(heard, [false]);
  const n = new ValueNotifier(1);
  const seen: number[] = [];
  n.addListener(() => seen.push(n.value));
  n.value = 1;
  n.value = 2;
  assert.deepEqual(seen, [2]);
});

test('tarteel_engine.dart: qalqalah is checked only with a calibration', () => {
  const base = { checkMadd: true, checkQalqalah: true };
  assert.equal(canCheckQalqalah(false, null), true, 'before the model is there the check is offered');
  assert.equal(canCheckQalqalah(true, null), false);
  assert.equal(canCheckQalqalah(true, 0.42), true);
  assert.deepEqual(resolveTajweedConfig(base, null), { checkMadd: true, checkQalqalah: false });
  assert.deepEqual(resolveTajweedConfig(base, 0.42), { checkMadd: true, checkQalqalah: true, qalqalahTau: 0.42 });
  const set = { checkMadd: true, checkQalqalah: true, qalqalahTau: 0.1 };
  assert.equal(resolveTajweedConfig(set, 0.42), set, 'a tau already given is kept');
});

test('quran_timing_service.dart: words count from 1 in the files and from 0 in memory', () => {
  const timing = new AyahTiming([new WordTiming(0, 2, 540), new WordTiming(1, 540, 1260), new WordTiming(2, 1260, 2421)]);
  assert.equal(timing.wordAt(0), 0);
  assert.equal(timing.wordAt(540), 1);
  assert.equal(timing.wordAt(6000), 2);
  assert.equal(timing.nextWordMs(100), 540);
  assert.equal(timing.nextWordMs(1300), null);
  // A word not timed by itself shares the time of the one before it.
  const gapped = new AyahTiming([new WordTiming(0, 0, 100), new WordTiming(2, 100, 300)]);
  assert.deepEqual(gapped.timingOf(1), new WordTiming(0, 0, 100));
  assert.deepEqual(gapped.timingOf(9), new WordTiming(2, 100, 300));
  assert.equal(ayahTiming(0, 0), null, 'nothing is loaded in a bare process');
});

test('teacher.dart: he helps at once, is muted while he speaks, and gives up after two tries', async () => {
  const calls: string[] = [];
  // Not `assert.deepEqual`: its typing narrows the array to the expected tuple.
  const same = (a: unknown, b: unknown) => assert.deepStrictEqual(a, b);
  const voice: TeacherVoice = {
    play: async (sound) => {
      calls.push(`play ${sound.startMs}-${sound.endMs}`);
    },
    stop: async () => {
      calls.push('stop');
    },
  };
  let next: TeacherWord | null = { surah: 1, ayah: 1, word: 3 };
  const host: TeacherHost = {
    nextWord: () => next,
    soundOf: async (word, count) => ({ url: 'x', startMs: word.word * 10, endMs: word.word * 10 + count * 5 }),
    listenFrom: (word, options) => calls.push(`listen ${word.word}${options?.after ? ' after' : ''}`),
    mark: (word) => calls.push(`mark ${word.word}`),
  };
  const teacher = new Teacher(host, voice);
  // Not listening: nothing he is told matters.
  teacher.judged(next!, { isWrong: true });
  same(calls, []);

  teacher.begin();
  teacher.judged(next!, { isWrong: true });
  // At once, before any sound: the page shows the word while he goes to say it.
  same(calls, ['stop', 'listen 3']);
  assert.equal(teacher.talking, true);
  // The sound follows once it is had, then he keeps the word for the echo of his voice.
  await new Promise((r) => setTimeout(r, 5));
  same(calls, ['stop', 'listen 3', 'play 30-35']);
  // What the engine says meanwhile is not his business (he would hear himself).
  teacher.heard(10, { isVoice: true, isFinal: false });
  teacher.judged({ surah: 1, ayah: 1, word: 9 }, { isWrong: true });
  assert.equal(calls.filter((c) => c.startsWith('listen')).length, 1);

  // `hush` breaks off what he says; the play that was running gives up.
  teacher.hush();
  assert.equal(teacher.talking, false);
  teacher.heard(3, { isVoice: true, isFinal: false });

  // Two tries at the same word, then peace: the third is left alone, without a sound.
  teacher.hush();
  await new Promise((r) => setTimeout(r, 5));
  calls.length = 0;
  teacher.judged(next!, { isWrong: true });
  assert.deepStrictEqual(calls.slice(), ['listen 3'], 'the second try helps again');
  teacher.hush();
  await new Promise((r) => setTimeout(r, 5));
  calls.length = 0;
  teacher.judged(next!, { isWrong: true });
  assert.deepStrictEqual(calls.slice(), [], 'the third wrong try is left alone');
  assert.equal(teacher.talking, false);

  // Read rightly from the helped word on: he forgets the tries.
  teacher.hush();
  teacher.judged({ surah: 1, ayah: 1, word: 3 });
  calls.length = 0;
  teacher.judged(next!, { isWrong: true });
  assert.ok(calls.includes('listen 3'));

  // A jump forward past a word that was never read is helped with three words.
  teacher.stop();
  assert.equal(teacher.listening, false);
  teacher.begin();
  teacher.judged({ surah: 1, ayah: 1, word: 1 });
  teacher.hush();
  await new Promise((r) => setTimeout(r, 10));
  calls.length = 0;
  teacher.jumped({ surah: 1, ayah: 1, word: 1 }, { surah: 1, ayah: 1, word: 4 });
  same(calls, ['listen 1']);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(calls.includes('play 10-25'), `three words from word 1: ${calls.join(', ')}`);
  teacher.stop();
  next = null;
});
