/**
 * Port of Natlu `lib/teacher/teacher_voice.dart` (commit 95702d4, lines 8‑57) on a browser
 * `HTMLAudioElement`, and of `QuranAudioService.cut` (`lib/audio/quran_audio_service.dart`
 * lines 145‑161) with the audio source of `AyahAudioFiles` (`quran_download_service.dart:24,44`).
 */
import type { TeacherSound, TeacherVoice } from './teacher';
import { ayahTiming, ensureSurahTiming } from './wordTiming';

/** He never talks this long. A player that hangs must not end the lesson. */
const LONGEST_MS = 12_000;
/** A busy computer can miss that the sound has loaded. It plays all the same when it is told to. */
const MAX_LOAD_MS = 1500;
/** How long a verse that is not saved yet may take to arrive (`TeacherLink._maxWait`, teacher_link.dart:21). */
const MAX_WAIT_MS = 1500;

/** Al-Husary's ayah recordings, as Natlu fetches them (`quran_download_service.dart:24,44`). */
const HUSARY_BASE_URL = 'https://everyayah.com/data/Husary_64kbps';
const AUDIO_CACHE = 'murattal-husary-ayah-audio-v1';

export function ayahAudioUrl(surah: number, ayah: number): string {
  const name = `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}.mp3`;
  return `${HUSARY_BASE_URL}/${name}`;
}

/**
 * Makes the recording of an ayah available: the kept copy at once, else the network within
 * `MAX_WAIT_MS`. Kept in the Cache Storage so the word can be heard offline later too.
 */
export async function ensureAyahAudio(surah: number, ayah: number): Promise<boolean> {
  const url = ayahAudioUrl(surah, ayah);
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(AUDIO_CACHE);
      if (await cache.match(url)) return true;
    } catch {
      /* no storage: the network decides */
    }
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(MAX_WAIT_MS) });
    if (!response.ok) return false;
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(AUDIO_CACHE);
        await cache.put(url, response.clone());
      } catch {
        /* keeping it is optional */
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** `QuranAudioService.cut` (quran_audio_service.dart:145‑161): `count` words from `word` on, to the end of the ayah at most. */
export async function cutWord(surah: number, ayah: number, word: number, count = 1): Promise<TeacherSound | null> {
  await ensureSurahTiming(surah);
  const timing = ayahTiming(surah, ayah);
  if (timing === null) return null;
  const first = timing.timingOf(word);
  const last = timing.timingOf(word + count - 1);
  return {
    url: ayahAudioUrl(surah, ayah),
    startMs: first.startMs,
    endMs: Math.max(first.endMs, last.endMs),
  };
}

/**
 * The teacher's own player (`TeacherVoice`). It asks for no audio focus, so the microphone
 * stays open beside it.
 */
export class WebTeacherVoice implements TeacherVoice {
  private player: HTMLAudioElement | null = null;
  private turn = 0;
  private stopPlayback: (() => void) | null = null;

  /** Resolves when `sound` was heard, or was stopped. Never rejects. */
  async play(sound: TeacherSound): Promise<void> {
    const turn = ++this.turn;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const tooLong = new Promise<null>((resolve) => {
      timeout = setTimeout(() => resolve(null), LONGEST_MS);
    });
    try {
      await Promise.race([
        (async () => {
          const player = (this.player ??= new Audio());
          player.preload = 'auto';
          // Or the browser says the first sound again and again.
          player.pause();
          await Promise.race([
            new Promise<void>((resolve, reject) => {
              player.oncanplaythrough = () => resolve();
              player.onerror = () => reject(new Error('audio could not be loaded'));
              if (player.src !== sound.url) {
                player.src = sound.url;
                player.load();
              } else if (player.readyState >= 3) resolve();
            }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), MAX_LOAD_MS)),
          ]);
          if (turn !== this.turn) return;
          player.currentTime = sound.startMs / 1000;
          await player.play().catch(() => undefined);
          await new Promise<void>((resolve) => {
            const finish = () => {
              this.stopPlayback = null;
              resolve();
            };
            this.stopPlayback = finish;
            player.onended = finish;
            const watch = () => {
              if (turn !== this.turn || player.ended) return finish();
              if (player.currentTime * 1000 >= sound.endMs) {
                player.pause();
                return finish();
              }
              requestAnimationFrame(watch);
            };
            requestAnimationFrame(watch);
          });
        })(),
        tooLong,
      ]);
    } catch (err) {
      console.warn('[teacher]', err);
    } finally {
      if (timeout !== null) clearTimeout(timeout);
    }
    if (turn === this.turn) await this.stop();
  }

  async stop(): Promise<void> {
    this.turn += 1;
    this.stopPlayback?.();
    try {
      await this.player?.pause();
    } catch {
      /* nothing to stop */
    }
  }
}
