/**
 * Port of the recitation-correction settings Natlu keeps in `lib/core/app_state.dart`
 * (commit 95702d4): `AppMode` (line 28), `tajweedClickCount`/mode (351‑368), the teacher switch
 * (440‑456), `defaultTajweedConfig` and its persistence (635‑670), matching strictness
 * (672‑692), `trackerConfig` (698‑712) and the load from stored values (1031‑1050).
 *
 * Storage: Natlu uses SharedPreferences (one boolean/string per key); the same keys are kept
 * here in `localStorage`, so the stored values mean the same on both.
 */
import { ChangeNotifier, ValueNotifier } from './notifier';
import type { TrackerConfigJson } from '../quran-tarteel/engineService';

/** `enum AppMode { wordChecker, tajweed }` (app_state.dart:28). */
export type AppMode = 'wordChecker' | 'tajweed';
export type MatchingStrictness = 'general' | 'strict';

/** `TajweedConfig` of the quran_tarteel package: the rules the engine checks. */
export interface TajweedConfig {
  checkMadd: boolean;
  checkTashkeel: boolean;
  checkGhunnah: boolean;
  checkShaddah: boolean;
  checkQalqalah: boolean;
  checkLetterSwap: boolean;
  checkPlainLetters: boolean;
}

/** `TajweedConfig.operator ==` (quran_tarteel, config.dart:95): every rule the same. */
export function sameTajweedConfig(a: TajweedConfig, b: TajweedConfig): boolean {
  return RULE_FIELDS.every((field) => a[field] === b[field]);
}

/** `AppState.defaultTajweedConfig` (app_state.dart:636‑644): off until the reader chooses a rule. */
export const DEFAULT_TAJWEED_CONFIG: Readonly<TajweedConfig> = {
  checkMadd: false,
  checkTashkeel: false,
  checkGhunnah: false,
  checkShaddah: false,
  checkQalqalah: false,
  checkLetterSwap: false,
  checkPlainLetters: false,
};

/** `TajweedConfig.isAnyCheckEnabled` (quran_tarteel, config.dart:63‑70). */
export function isAnyCheckEnabled(config: TajweedConfig): boolean {
  return (
    config.checkMadd || config.checkTashkeel || config.checkGhunnah || config.checkShaddah ||
    config.checkQalqalah || config.checkLetterSwap || config.checkPlainLetters
  );
}

const RULE_FIELDS: Array<keyof TajweedConfig> = [
  'checkMadd', 'checkTashkeel', 'checkGhunnah', 'checkShaddah', 'checkQalqalah', 'checkLetterSwap', 'checkPlainLetters',
];

export const STRICT_MATCHING_KEY = 'strict_matching';
export const TEACHER_KEY = 'teacher_on';
const MODE_KEY = 'app_mode';
const RULE_KEYS: Array<[keyof TajweedConfig, string]> = [
  ['checkMadd', 'tajweed_check_madd'],
  ['checkTashkeel', 'tajweed_check_tashkeel'],
  ['checkGhunnah', 'tajweed_check_ghunnah'],
  ['checkShaddah', 'tajweed_check_shaddah'],
  ['checkQalqalah', 'tajweed_check_qalqalah'],
  ['checkLetterSwap', 'tajweed_check_letter_swap'],
  ['checkPlainLetters', 'tajweed_check_plain_letters'],
];

/**
 * Reads one stored value as SharedPreferences does: a boolean for the keys saved as booleans
 * (`getBool`: `null` when it was never set), the text for the mode (`getString`).
 */
export type StorageReader = (key: string) => boolean | string | null;
export type StorageWriter = (key: string, value: boolean | string) => void;

function localStorageReader(): StorageReader {
  return (key) => {
    const raw = globalThis.localStorage?.getItem(key) ?? null;
    if (raw === null) return null;
    if (raw === 'true' || raw === 'false') return raw === 'true';
    return raw;
  };
}

function localStorageWriter(): StorageWriter {
  return (key, value) => {
    globalThis.localStorage?.setItem(key, String(value));
  };
}

export interface StoredRecitationSettings {
  savedMode: string | null;
  rules: Record<keyof TajweedConfig, boolean | null>;
  teacher: boolean | null;
  strict: boolean | null;
}

/**
 * The values as they were stored (app_state.dart:1031‑1051 reads them one by one).
 * Up to version 1.2 tajweed came with the tashkeel rule and saved nothing, so that rule
 * falls back to "the mode is tajweed".
 */
export function readStoredRecitationSettings(read: StorageReader): StoredRecitationSettings {
  // `prefs.getBool` answers null for anything that is not a boolean.
  const bool = (key: string): boolean | null => {
    const value = read(key);
    return typeof value === 'boolean' ? value : null;
  };
  const rules = {} as Record<keyof TajweedConfig, boolean | null>;
  for (const [field, key] of RULE_KEYS) rules[field] = bool(key);
  const savedMode = read(MODE_KEY);
  return {
    savedMode: typeof savedMode === 'string' ? savedMode : null,
    rules,
    teacher: bool(TEACHER_KEY),
    strict: bool(STRICT_MATCHING_KEY),
  };
}

/**
 * The settings the correction system reads, with their notifiers, exactly the fields of
 * `AppState` that the engine follows: mode, tajweed rules, strictness and the teacher.
 */
export class RecitationSettings extends ChangeNotifier {
  readonly modeNotifier = new ValueNotifier<AppMode>('wordChecker');
  readonly teacherNotifier = new ValueNotifier<boolean>(false);
  readonly tajweedConfigNotifier = new ValueNotifier<TajweedConfig>({ ...DEFAULT_TAJWEED_CONFIG });
  readonly matchingStrictnessNotifier = new ValueNotifier<MatchingStrictness>('general');

  constructor(
    private readonly write: StorageWriter = localStorageWriter(),
    read: StorageReader = localStorageReader(),
  ) {
    super();
    // app_state.dart:1031‑1050
    const stored = readStoredRecitationSettings(read);
    const isTajweed = stored.savedMode === 'tajweed';
    const config: TajweedConfig = {
      checkMadd: stored.rules.checkMadd ?? false,
      // Up to version 1.2, tajweed came with this rule and saved nothing.
      checkTashkeel: stored.rules.checkTashkeel ?? isTajweed,
      checkGhunnah: stored.rules.checkGhunnah ?? false,
      checkShaddah: stored.rules.checkShaddah ?? false,
      checkQalqalah: stored.rules.checkQalqalah ?? false,
      checkLetterSwap: stored.rules.checkLetterSwap ?? false,
      checkPlainLetters: stored.rules.checkPlainLetters ?? false,
    };
    this.tajweedConfigNotifier.value = config;
    // It was also on without being saved: whoever chose rules keeps it on.
    this.modeNotifier.value =
      isTajweed || (stored.savedMode === null && isAnyCheckEnabled(config)) ? 'tajweed' : 'wordChecker';
    this.teacherNotifier.value = stored.teacher ?? (this.modeNotifier.value === 'tajweed');
    this.matchingStrictnessNotifier.value = stored.strict === true ? 'strict' : 'general';
    for (const notifier of [this.modeNotifier, this.teacherNotifier, this.tajweedConfigNotifier, this.matchingStrictnessNotifier]) {
      notifier.addListener(() => this.notifyListeners());
    }
  }

  get currentMode(): AppMode {
    return this.modeNotifier.value;
  }

  get isTajweedMode(): boolean {
    return this.modeNotifier.value === 'tajweed';
  }

  get isTeacherOn(): boolean {
    return this.teacherNotifier.value;
  }

  get tajweedConfig(): TajweedConfig {
    return this.tajweedConfigNotifier.value;
  }

  get matchingStrictness(): MatchingStrictness {
    return this.matchingStrictnessNotifier.value;
  }

  /** app_state.dart:356‑366 */
  setMode(mode: AppMode): void {
    if (this.currentMode === mode) return;
    this.modeNotifier.value = mode;
    this.write(MODE_KEY, mode);
  }

  /** app_state.dart:448‑454 */
  setTeacher(on: boolean): void {
    if (this.teacherNotifier.value === on) return;
    this.teacherNotifier.value = on;
    this.write(TEACHER_KEY, on);
  }

  /** app_state.dart:651‑670. `TajweedConfig` compares by value (quran_tarteel, config.dart:95). */
  setTajweedConfig(config: TajweedConfig): void {
    if (sameTajweedConfig(this.tajweedConfigNotifier.value, config)) return;
    this.tajweedConfigNotifier.value = config;
    for (const [field, key] of RULE_KEYS) this.write(key, config[field]);
  }

  /** app_state.dart:680‑690 */
  setMatchingStrictness(strictness: MatchingStrictness): void {
    if (this.matchingStrictness === strictness) return;
    this.matchingStrictnessNotifier.value = strictness;
    this.write(STRICT_MATCHING_KEY, strictness === 'strict');
  }

  /**
   * `AppState.trackerConfig` (app_state.dart:699‑712), as the bridge accepts it. Fields the
   * original leaves to the engine's defaults are left out here too, so the bridge's defaults
   * (`trackerConfigFromJson`) apply exactly as the Dart constructor's do.
   */
  get trackerConfig(): TrackerConfigJson {
    return {
      recitationSpeed: this.currentMode === 'tajweed' ? 'normal' : 'fast',
      matchingStrictness: this.matchingStrictness,
      enableAutoReanchor: true,
      reanchor: { allowBackward: false, maxDistRatio: 0.15 },
      // The teacher says at once that something was left out: he knows after 22
      // letters instead of 34, with as many false jumps.
      reanchorStallThreshold: this.isTeacherOn ? 20 : 30,
      tajweed: this.tajweedConfig,
    };
  }
}
