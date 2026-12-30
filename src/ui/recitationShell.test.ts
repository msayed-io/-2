import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildHifdhSummary,
  describeEngineError,
  findNextHiddenWordKey,
  lastAyahOfSurah,
  READINESS_LABELS_AR,
  resolveSafeAutoPageTarget,
  shouldShowPausePrompt,
  toArabicIndic,
  trackIndexOfWord,
  UNSUPPORTED_WEBGL_LABEL_AR,
  wordKeySortValue,
  type WordFeedbackItem,
} from './recitationShell';
import { PRODUCTION_CONTENT_SECURITY_POLICY, buildContentSecurityPolicy, QURANLAB_SCRIPT_SRC, QURANLAB_CONNECT_SRC } from '../../securityHeaders';
import { QuranTarteelError } from '../quran-tarteel/quranTarteelBridge';

const verses = [{ ayah: 1 }, { ayah: 2 }, { ayah: 3 }];

test('shell helpers: numeric formatting and sort keys', () => {
  assert.equal(toArabicIndic(604), '٦٠٤');
  assert.deepEqual(wordKeySortValue('2:7'), [2, 7]);
  assert.deepEqual(wordKeySortValue('bad'), [0, 0]);
});

test('shell helpers: auto page turn only when the target page is certain', () => {
  const base = { listening: true, selectedAyah: 1, currentPage: 1, hasAyahOnCurrentPage: false, cachedTargetPage: null };
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 1 }), null, 'same ayah → no turn');
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 6, listening: false }), null, 'not listening → no turn');
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 6, hasAyahOnCurrentPage: true }), null, 'ayah is on the page');
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 6, cachedTargetPage: 3 }), 3, 'cached layout wins');
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 6, surahPages: [1, 1] }), null, 'last page of the surah → nothing certain');
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 6, surahPages: [1, 2] }), 2, 'next page of the same surah');
  assert.equal(resolveSafeAutoPageTarget({ ...base, activeAyah: 6, surahPages: [1, 5], cachedTargetPage: null }), 2);
});

test('shell helpers: pause prompt after silence in Hifdh mode only', () => {
  assert.equal(shouldShowPausePrompt({ hifdhMode: false, listening: true, lastActivityAtMs: 1000, nowMs: 5000, thresholdMs: 1800 }), false);
  assert.equal(shouldShowPausePrompt({ hifdhMode: true, listening: false, lastActivityAtMs: 1000, nowMs: 5000, thresholdMs: 1800 }), false);
  assert.equal(shouldShowPausePrompt({ hifdhMode: true, listening: true, lastActivityAtMs: 1000, nowMs: 2000, thresholdMs: 1800 }), false);
  assert.equal(shouldShowPausePrompt({ hifdhMode: true, listening: true, lastActivityAtMs: 1000, nowMs: 2800, thresholdMs: 1800 }), true);
  assert.equal(shouldShowPausePrompt({ hifdhMode: true, listening: true, lastActivityAtMs: 0, nowMs: 5000, thresholdMs: 1800 }), false);
});

test('shell helpers: next hidden word skips revealed, hinted and anchor words using Mushaf counts', () => {
  const wordCountOfAyah = (ayah: number) => ({ 1: 4, 2: 3, 3: 2 })[ayah] ?? null;
  const params = {
    verses,
    startAyah: 1,
    activeAyah: 1,
    activeWordIndex: 0,
    revealedKeys: new Set<string>(),
    hintedKeys: new Set<string>(),
    hiddenAnchorAyahs: new Set<number>(),
    wordCountOfAyah,
  };
  assert.equal(findNextHiddenWordKey(params), '1:1', 'word 0 of an ayah is the visible anchor');
  assert.equal(findNextHiddenWordKey({ ...params, revealedKeys: new Set(['1:1']) }), '1:2');
  assert.equal(findNextHiddenWordKey({ ...params, hintedKeys: new Set(['1:1', '1:2']) }), '1:3');
  assert.equal(findNextHiddenWordKey({ ...params, hiddenAnchorAyahs: new Set([1]) }), '1:0', 'anchor hidden by the user');
  assert.equal(findNextHiddenWordKey({ ...params, activeAyah: 2, activeWordIndex: 2 }), '2:2', 'words before the cursor are never prompted');
  assert.equal(findNextHiddenWordKey({ ...params, activeAyah: 2, activeWordIndex: 0 }), '2:1', 'anchor of the cursor ayah is visible');
  assert.equal(findNextHiddenWordKey({ ...params, activeAyah: 3, activeWordIndex: 1, revealedKeys: new Set(['3:1']) }), null, 'end of the page');
  assert.equal(findNextHiddenWordKey({ ...params, wordCountOfAyah: undefined }), null, 'no counts → no guess');
});

test('shell helpers: Hifdh summary counts matched / warnings / missed / hints per Mushaf word', () => {
  const wordFeedbackByKey: Record<string, WordFeedbackItem> = {
    '1:1': { status: 'matched', notes: [] },
    '1:2': { status: 'warning', notes: [{ titleAr: 'خطأ تجويد — المد', detailAr: 'المد ناقص' }] },
    '1:3': { status: 'missed', notes: [{ titleAr: 'كلمة لم تُقرأ', detailAr: 'لم يصل' }] },
  };
  const summary = buildHifdhSummary({
    verses: [{ ayah: 1, words: ['ا', 'ب', 'ج', 'د'] }],
    visitedAyahs: [1, 1],
    revealedKeys: new Set(['1:1', '1:2', '1:3']),
    hintedKeys: new Set(['1:3']),
    wordFeedbackByKey,
    wordCountOfAyah: () => 4,
  });
  assert.equal(summary.totalEvaluatedWords, 3);
  assert.equal(summary.matchedCount, 1);
  assert.equal(summary.tajweedWarningsCount, 1);
  assert.equal(summary.missedCount, 1);
  assert.equal(summary.hintsCount, 0, 'a hinted word that also has a verdict is not a hint');
  assert.equal(summary.accuracyPct, 33);
  assert.equal(summary.ayahsRecited, 1);
  assert.deepEqual(summary.weakSpots.map((w) => [w.wordKey, w.reason, w.text]), [
    ['1:2', 'tajweed', 'ج'],
    ['1:3', 'missed', 'د'],
  ]);
  const hintedOnly = buildHifdhSummary({
    verses: [{ ayah: 1, words: ['ا', 'ب'] }],
    visitedAyahs: [1],
    revealedKeys: new Set(),
    hintedKeys: new Set(['1:1']),
    wordFeedbackByKey: {},
    wordCountOfAyah: () => 2,
  });
  assert.equal(hintedOnly.hintsCount, 1);
  assert.equal(hintedOnly.totalEvaluatedWords, 0);
  assert.deepEqual(buildHifdhSummary({ verses, visitedAyahs: [], revealedKeys: new Set(), hintedKeys: new Set(), wordFeedbackByKey: {} }), {
    weakSpots: [], accuracyPct: 0, matchedCount: 0, missedCount: 0, hintsCount: 0, tajweedWarningsCount: 0, ayahsRecited: 0, totalEvaluatedWords: 0, reviewItems: [],
  });
});

test('shell helpers: engine keys are placed on the track by counting engine words', () => {
  const counts = new Map([['1:1', 4], ['1:2', 3], ['1:3', 1]]);
  assert.equal(lastAyahOfSurah(1, counts), 3);
  assert.equal(lastAyahOfSurah(2, counts), 1);
  const start = { surah: 1, ayah: 1, word: 2 };
  assert.equal(trackIndexOfWord(1, 1, 1, start, counts), 0, 'first word of the track');
  assert.equal(trackIndexOfWord(1, 1, 0, start, counts), null, 'before the range start');
  assert.equal(trackIndexOfWord(1, 2, 0, start, counts), 3, '4 − 2 + 1');
  assert.equal(trackIndexOfWord(1, 3, 0, start, counts), 6, '3 + 3 + 1');
  assert.equal(trackIndexOfWord(2, 1, 0, start, counts), null, 'another surah');
});

test('shell helpers: engine errors become short Arabic messages without technical text', () => {
  assert.match(describeEngineError(new Error('WebAssembly GC is not supported')), /لا يدعم/);
  assert.equal(describeEngineError(new Error('boom')), READINESS_LABELS_AR.error, 'unknown errors get the general message');
  assert.equal(describeEngineError('x'), READINESS_LABELS_AR.error);
  const engine = (code: string, message: string | null, fix?: string) =>
    new QuranTarteelError({ source: 'sdk', code, message, fix });
  assert.equal(describeEngineError(engine('unknown', null, 'retry')), READINESS_LABELS_AR.error);
  const refusedKey = describeEngineError(
    engine('sdkRefused', 'Invalid argument: a web key qlk_v1_... is needed (from sdk.quranlab.ai).', 'Pass a value the API accepts.'),
  );
  assert.match(refusedKey, /مفتاح/);
  assert.doesNotMatch(refusedKey, /sdk\.quranlab|Invalid argument/);
  assert.match(describeEngineError(engine('transport', 'Network request failed')), /الاتصال/);
  assert.match(describeEngineError(engine('microphoneDenied', 'NotAllowedError')), /الميكروفون/);
});

test('security headers: production CSP is the one in vercel.json and carries the QuranLab hosts', () => {
  const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
  const all = vercel.headers.find((h: { source: string }) => h.source === '/(.*)');
  const csp = all.headers.find((h: { key: string }) => h.key === 'Content-Security-Policy');
  assert.equal(csp.value, PRODUCTION_CONTENT_SECURITY_POLICY);
  for (const directive of ['script-src', 'frame-src', 'connect-src']) {
    assert.ok(csp.value.includes(`${directive} `), directive);
  }
  for (const host of QURANLAB_SCRIPT_SRC.split(' ')) {
    assert.ok(csp.value.includes(host), `${host} missing`);
  }
  for (const host of QURANLAB_CONNECT_SRC.split(' ')) {
    assert.ok(csp.value.includes(host), `${host} missing`);
  }
  assert.match(csp.value, /'wasm-unsafe-eval'/);
  assert.doesNotMatch(csp.value, /'unsafe-eval'/, 'no unsafe-eval in production');
  assert.equal(all.headers.find((h: { key: string }) => h.key === 'Permissions-Policy').value, 'microphone=(self)');
  const headerNames = new Set(vercel.headers.flatMap((h: { headers: Array<{ key: string }> }) => h.headers.map((x) => x.key)));
  assert.equal(headerNames.has('Cross-Origin-Embedder-Policy'), false, 'COEP must not be set');
  assert.equal(headerNames.has('Cross-Origin-Opener-Policy'), false, 'COOP must not be set');
  // The engine runtime must bypass the SPA rewrite or it would receive index.html.
  assert.match(vercel.rewrites[0].source, /quran-tarteel\//);
  assert.ok(vercel.headers.some((h: { source: string }) => h.source === '/quran-tarteel/(.*)'));
});

test('security headers: dev CSP adds only what the dev server needs', () => {
  const dev = buildContentSecurityPolicy({ dev: true });
  assert.match(dev, /ws: wss:/);
  assert.match(dev, /'unsafe-eval'/);
  assert.ok(dev.includes(QURANLAB_SCRIPT_SRC));
});

test('user-facing engine text never names engines, models or SDKs', () => {
  const technical = /نموذج|QuranLab|SDK|WASM|Wasm|WebGL|محرك/i;
  for (const label of Object.values(READINESS_LABELS_AR)) assert.doesNotMatch(label, technical, label);
  assert.doesNotMatch(UNSUPPORTED_WEBGL_LABEL_AR, technical);
});
