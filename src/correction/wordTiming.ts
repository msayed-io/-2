/**
 * Port of Natlu `lib/audio/quran_timing_service.dart` (commit 95702d4, lines 7‑103).
 * The timing files are Natlu's `assets/audio_timings/husary/<surah>.json`, copied unchanged.
 */

/** `WordTiming` (quran_timing_service.dart:8‑14): when one word is recited, from the start of its ayah's recording. */
export class WordTiming {
  constructor(
    /** 0‑based position of the word in the ayah. */
    readonly wordIndex: number,
    readonly startMs: number,
    readonly endMs: number,
  ) {}
}

/** `AyahTiming` (quran_timing_service.dart:17‑44): the words of one ayah in the order they are heard. */
export class AyahTiming {
  constructor(readonly words: WordTiming[]) {}

  /** The word heard at `ms`. It stays the current one through the silence after it. */
  wordAt(ms: number): number {
    let i = -1;
    for (let k = this.words.length - 1; k >= 0; k--) {
      if (this.words[k].startMs <= ms) {
        i = k;
        break;
      }
    }
    return this.words[i < 0 ? 0 : i].wordIndex;
  }

  /** When the word after the one heard at `ms` begins, or null at the last one. */
  nextWordMs(ms: number): number | null {
    for (const word of this.words) if (word.startMs > ms) return word.startMs;
    return null;
  }

  /** When to play `wordIndex` alone. A few words are not timed by themselves but together with the one before them. */
  timingOf(wordIndex: number): WordTiming {
    const exact = this.words.find((word) => word.wordIndex === wordIndex);
    if (exact) return exact;
    let before: WordTiming | undefined;
    for (const word of this.words) if (word.wordIndex < wordIndex) before = word;
    return before ?? this.words[0];
  }
}

const MAX_SURAHS = 5;
const TIMINGS_URL = '/data/audio-timings/husary';

/** Least recently used first, as the original's map order. */
const surahs = new Map<number, Map<number, AyahTiming>>();
const loading = new Map<number, Promise<void>>();

/** `timingOf` (quran_timing_service.dart:60‑67). */
export function ayahTiming(surah: number, ayah: number): AyahTiming | null {
  const ayahs = surahs.get(surah);
  if (ayahs !== undefined && !isLastKey(surahs, surah)) {
    surahs.delete(surah);
    surahs.set(surah, ayahs);
  }
  return ayahs?.get(ayah) ?? null;
}

function isLastKey(map: Map<number, unknown>, key: number): boolean {
  let last = -1;
  for (const k of map.keys()) last = k;
  return last === key;
}

/** `ensureSurahLoaded` (quran_timing_service.dart:69‑74). */
export function ensureSurahTiming(surah: number): Promise<void> {
  if (surah < 1 || surah > 114 || surahs.has(surah)) return Promise.resolve();
  const running = loading.get(surah);
  if (running) return running;
  const task = load(surah).finally(() => loading.delete(surah));
  loading.set(surah, task);
  return task;
}

/** `_load` (quran_timing_service.dart:76‑91). */
async function load(surah: number): Promise<void> {
  try {
    const json = await (await fetch(`${TIMINGS_URL}/${surah}.json`)).text();
    surahs.set(surah, parse(json));
    if (surahs.size > MAX_SURAHS) {
      const first = surahs.keys().next().value;
      if (first !== undefined) surahs.delete(first);
    }
  } catch (err) {
    // Only when the connection is lost: the next call retries.
    console.warn('[word timing] surah', surah, err);
  }
}

/**
 * `{"ayah": [[word, startMs, endMs], ...]}`: words count from 1, and times from the start of
 * the ayah's own recording (`_parse`, quran_timing_service.dart:95‑102).
 */
function parse(json: string): Map<number, AyahTiming> {
  const data = JSON.parse(json) as Record<string, Array<[number, number, number]>>;
  const out = new Map<number, AyahTiming>();
  for (const key of Object.keys(data)) {
    out.set(Number.parseInt(key, 10), new AyahTiming(data[key].map(([word, startMs, endMs]) => new WordTiming(word - 1, startMs, endMs))));
  }
  return out;
}
