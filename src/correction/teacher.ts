/**
 * Port of Natlu `lib/teacher/teacher.dart` (commit 95702d4, lines 23‑212): a teacher who listens
 * to a recitation and helps by voice. The application talks to it through `TeacherHost` only,
 * and gives the engine nothing while it `isTalking` (it would hear it from the speaker).
 *
 * Timers are `setTimeout` as Flutter `Timer`s; the step order and every constant are the original's.
 */

/** `TeacherWord` (teacher.dart:23‑24): `surah` and `ayah` are 1‑based; `word` is 0‑based. */
export interface TeacherWord {
  surah: number;
  ayah: number;
  word: number;
}

/** What the teacher asks of the application (`TeacherHost`, teacher.dart:27‑39). */
export interface TeacherHost {
  /** The word to be recited next. Null while no help is wanted. */
  nextWord(): TeacherWord | null;
  /** The recitation of `count` words from `word` on. Null if it cannot be had. */
  soundOf(word: TeacherWord, count: number): Promise<TeacherSound | null>;
  /** Follows the reciter from `word` on, or from the one after it. */
  listenFrom(word: TeacherWord, options?: { after?: boolean }): void;
  /** Shows `word` as a mistake. */
  mark(word: TeacherWord): void;
}

/** A sound the teacher's player can play: a recording and the part of it to hear. */
export interface TeacherSound {
  url: string;
  startMs: number;
  endMs: number;
}

/** His player (`TeacherVoice`, teacher_voice.dart:8‑57). */
export interface TeacherVoice {
  /** Resolves when the sound was heard, or was stopped. Never rejects. */
  play(sound: TeacherSound): Promise<void>;
  stop(): Promise<void>;
}

/** The silence that ends an attempt at a word. */
const BREATH_MS = 800;
/** How long someone who forgot is left to remember, after that silence. */
const PATIENCE_MS = 8000;
/** How long the room and the microphone still hold his voice. */
export const ECHO_MS = 250;
const MAX_TRIES = 2;
/** Fewer unknown letters than this are a noise, not a word. */
const MIN_LETTERS = 5;

export interface Heard {
  isVoice: boolean;
  isFinal: boolean;
}

export interface Judged {
  isWrong?: boolean;
  isLast?: boolean;
}

function sameWord(a: TeacherWord | null, b: TeacherWord | null): boolean {
  return a !== null && b !== null && a.surah === b.surah && a.ayah === b.ayah && a.word === b.word;
}

/** teacher.dart:163 */
function order(w: TeacherWord): number {
  return (w.surah * 1000 + w.ayah) * 1000 + w.word;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Decides when to help and how. He helps with a word `MAX_TRIES` times, then lets it go:
 * the one who heard wrong may be the application.
 */
export class Teacher {
  private isListening = false;
  private isTalking = false;
  /** The reciter found their place. Whatever they say before is no mistake. */
  private hasStarted = false;
  /** The word helped with last, and how often. */
  private helped: TeacherWord | null = null;
  private tries = 0;
  /** Letters written since the last word that was recognized. */
  private letters = 0;
  private length = 0;
  /** Runs while the reciter is silent. */
  private silence: ReturnType<typeof setTimeout> | null = null;
  /** Everything he begins to say has its own number; what is older gives up. */
  private talk = 0;

  constructor(
    private readonly host: TeacherHost,
    private readonly voice: TeacherVoice,
  ) {}

  get listening(): boolean {
    return this.isListening;
  }

  get talking(): boolean {
    return this.isTalking;
  }

  // ── What the application tells him ──────────────────────────────────────────

  /** A recitation runs, and he listens to it from now on (teacher.dart:88‑91). */
  begin(): void {
    this.restart();
    this.isListening = true;
  }

  /** The reciter chose another place (teacher.dart:94‑99). */
  restart(): void {
    this.hush();
    this.hasStarted = false;
    this.helped = null;
    this.tries = this.letters = this.length = 0;
  }

  /** The reciter stopped (teacher.dart:102‑105). */
  stop(): void {
    this.isListening = false;
    this.hush();
  }

  /** Breaks off what he is saying (teacher.dart:108‑113). */
  hush(): void {
    this.talk += 1;
    this.isTalking = false;
    this.rest();
    void this.voice.stop();
  }

  /**
   * What the engine answers to every bit of sound, in silence too: the transcript is now
   * `length` letters long, and whether it hears a voice (teacher.dart:118‑131).
   */
  heard(length: number, { isVoice, isFinal }: Heard): void {
    if (!this.isListening || this.isTalking) return;
    if (length > this.length) this.letters += length - this.length;
    const isSilent = !isVoice && length <= this.length;
    this.length = isFinal ? 0 : length;
    if (!isSilent) {
      this.rest();
      return;
    }
    if (!this.hasStarted) return;
    // After helping he waits longer: the reciter may begin the ayah again and take a breath on the way.
    this.silence ??= setTimeout(() => {
      if (this.letters >= MIN_LETTERS) {
        void this.helpNext(true);
        return;
      }
      this.silence = setTimeout(() => {
        void this.helpNext(false);
      }, PATIENCE_MS);
    }, BREATH_MS * (this.tries + 1));
  }

  /** `word` was recited, `isWrong` if with a mistake or not at all (teacher.dart:135‑149). */
  judged(word: TeacherWord, { isWrong = false, isLast = false }: Judged = {}): void {
    if (!this.isListening || this.isTalking) return;
    this.hasStarted = true;
    this.letters = 0;
    if (isWrong) {
      void this.help(word);
    } else if (this.helped !== null && order(word) >= order(this.helped)) {
      this.helped = null;
      this.tries = 0;
    }
    if (isLast && !this.isTalking) {
      this.hasStarted = false;
      this.rest();
    }
  }

  /** The reciter went on at `to` instead of `from` (teacher.dart:152‑159). */
  jumped(from: TeacherWord | null, to: TeacherWord): void {
    if (!this.isListening || this.isTalking) return;
    if (this.hasStarted && from !== null && order(to) > order(from)) {
      void this.help(from, { count: 3 });
    }
    this.hasStarted = true;
    this.letters = 0;
  }

  // ── How he helps ────────────────────────────────────────────────────────────

  private rest(): void {
    if (this.silence !== null) clearTimeout(this.silence);
    this.silence = null;
  }

  /** The engine still waits for a word: it `isStuck` on one that was said wrong, or the reciter forgot it. */
  private async helpNext(isStuck: boolean): Promise<void> {
    this.rest();
    const word = this.host.nextWord();
    if (word === null) return;
    await this.help(word, { isStuck });
  }

  private async help(word: TeacherWord, { count = 1, isStuck = false }: { count?: number; isStuck?: boolean } = {}): Promise<void> {
    this.tries = sameWord(word, this.helped) ? this.tries + 1 : 1;
    this.helped = word;
    if (this.tries > MAX_TRIES) {
      // Who forgot a word is left in peace, and who said it wrong goes on.
      if (!isStuck) return;
      this.letters = 0;
      this.host.listenFrom(word, { after: true });
      return;
    }
    // At once, so the page shows the word while he says it.
    this.host.listenFrom(word);
    if (isStuck) this.host.mark(word);
    await this.say(this.host.soundOf(word, count));
  }

  /** Without a `sound` he is silent: the page shows the word (teacher.dart:196‑211). */
  private async say(sound: Promise<TeacherSound | null>): Promise<void> {
    const talk = ++this.talk;
    this.isTalking = true;
    this.rest();
    let ready: TeacherSound | null = null;
    try {
      ready = await sound;
    } catch {
      /* he stays silent */
    }
    if (talk !== this.talk) return;
    if (ready !== null) await this.voice.play(ready);
    if (talk !== this.talk) return;
    await delay(ECHO_MS);
    if (talk !== this.talk) return;
    this.isTalking = false;
    this.letters = this.length = 0;
  }
}
