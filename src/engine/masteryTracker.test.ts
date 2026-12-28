import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MasteryTracker,
  WordStatus,
  type AyahFeedbackSummary,
  type WordFeedbackItem,
} from './index';

function makeWord(
  ayah: number,
  dispIdx: number,
  status: 'matched' | 'warning' | 'missed',
  titleAr = '',
): WordFeedbackItem {
  return {
    wordKey: `${ayah}:${dispIdx}`,
    ayah,
    displayWordIndex: dispIdx,
    status,
    notes:
      status === 'matched'
        ? []
        : [
            {
              kind: status === 'missed' ? 'omitted' : 'tajweed',
              titleAr: titleAr || (status === 'missed' ? 'نقص كلمة' : 'تنبيه مدّ'),
              detailAr: 'تفصيل تعليمي للمراجعة.',
              unverified: false,
            },
          ],
  };
}

function makeAyahSummary(ayah: number, items: WordFeedbackItem[]): AyahFeedbackSummary {
  const words: Record<string, WordFeedbackItem> = {};
  let matchedCount = 0;
  let warningCount = 0;
  let missedCount = 0;
  for (const w of items) {
    words[w.wordKey] = w;
    if (w.status === 'matched') matchedCount++;
    else if (w.status === 'warning') warningCount++;
    else missedCount++;
  }
  return {
    ayah,
    words,
    matchedCount,
    warningCount,
    missedCount,
    outcome: { correct: warningCount === 0 && missedCount === 0 },
  };
}

test('MasteryTracker preserves completed prior ayahs & mid-ayah prefix words across retakes', () => {
  const tracker = new MasteryTracker();
  const dismissed = new Set<string>();

  // Take 1: Ayah 1 (all green), Ayah 2 (word 0 green, word 1 warning, word 2 missed)
  tracker.beginTakeAt(1, 1, 0);
  tracker.ingestAyahFeedback(1, makeAyahSummary(1, [makeWord(1, 0, 'matched'), makeWord(1, 1, 'matched')]), dismissed);
  tracker.ingestAyahFeedback(
    1,
    makeAyahSummary(2, [
      makeWord(2, 0, 'matched'),
      makeWord(2, 1, 'warning', 'قصر المد الطبيعي'),
      makeWord(2, 2, 'missed', 'حذف حرف'),
    ]),
    dismissed,
  );

  let mastery = tracker.getMasterySummary(1);
  assert.deepEqual(mastery.completedAyahs, [1]);
  assert.equal(mastery.reviewedWords, 5);
  assert.equal(mastery.weakSpots.length, 2);
  // Weak spots sort missed BEFORE warning
  assert.equal(mastery.weakSpots[0].wordKey, '2:2');
  assert.equal(mastery.weakSpots[0].severity, 'missed');
  assert.equal(mastery.weakSpots[1].wordKey, '2:1');
  assert.equal(mastery.weakSpots[1].severity, 'warning');

  // Take 2: Retry from Ayah 2 wordIndex 1 -> Ayah 1 and word 2:0 MUST remain preserved!
  tracker.beginTakeAt(1, 2, 1);
  assert.equal(tracker.store.getWordStatus(1, 1, 0), WordStatus.Green);
  assert.equal(tracker.store.getWordStatus(1, 1, 1), WordStatus.Green);
  assert.equal(tracker.store.getWordStatus(1, 2, 0), WordStatus.Green);
  assert.equal(tracker.store.getWordStatus(1, 2, 1), WordStatus.Unread);
  assert.equal(tracker.store.getWordStatus(1, 2, 2), WordStatus.Unread);

  // Now user fixes word 2:1 and 2:2 -> Ayah 2 should merge cleanly & become completed
  tracker.ingestAyahFeedback(
    1,
    makeAyahSummary(2, [makeWord(2, 1, 'matched'), makeWord(2, 2, 'matched')]),
    dismissed,
  );

  mastery = tracker.getMasterySummary(1);
  assert.deepEqual(mastery.completedAyahs, [1, 2]);
  assert.equal(mastery.reviewedWords, 5);
  assert.equal(mastery.matchedWords, 5);
  assert.equal(mastery.weakSpots.length, 0);
});

test('MasteryTracker removes dismissed words from HighlightStore and WeakSpotQueue', () => {
  const tracker = new MasteryTracker();
  tracker.beginTakeAt(1, 1, 0);
  tracker.ingestAyahFeedback(
    1,
    makeAyahSummary(1, [makeWord(1, 0, 'matched'), makeWord(1, 1, 'warning')]),
    new Set(),
  );

  assert.equal(tracker.getMasterySummary(1).weakSpots.length, 1);
  tracker.dismissWord(1, '1:1');
  assert.equal(tracker.store.getWordStatus(1, 1, 1), WordStatus.Unread);
  assert.equal(tracker.getMasterySummary(1).weakSpots.length, 0);
});
