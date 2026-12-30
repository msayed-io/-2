/**
 * Port of the note logic of Natlu `lib/ui/widgets/dialogs/error_detail_dialog.dart`
 * (commit 95702d4): `ErrorDetailDialog.nameOf` (57‑65), `_ErrorNote._isDoubled` (227‑230),
 * `_ErrorNote._describe` (233‑312) and the duration bar arithmetic of `_DurationBar` (435‑454).
 */
import type { ReciterErrorJson } from './types';
import { AR, adviceHoldLonger, seconds } from './l10nAr';

/** `nameOf` (error_detail_dialog.dart:57‑65): what `error` is about, as the notes call it. */
export function errorNameOf(error: ReciterErrorJson): string {
  const rule = ruleOf(error);
  const isGhunnah = error.errorType === 'tajweed' && rule?.ruleType === 'ghunnah';
  const name = isGhunnah ? AR.noteGhunnah : describeError(error).title;
  return name.split(' (')[0];
}

/** The rule of an error, or `null` when the engine sent `{}` (no rule). */
function ruleOf(error: ReciterErrorJson): TajweedRule | null {
  const rule = error.expectedRule;
  if (!rule || typeof rule !== 'object' || !('ruleType' in rule)) return null;
  return rule as TajweedRule;
}

interface TajweedRule {
  ruleType: string;
  goldenLen?: number;
  ghunnaExpected?: number;
  level?: number;
}

/** `_isDoubled` (error_detail_dialog.dart:227‑230): whether the rule is about a letter with a shaddah on it. */
export function isDoubled(error: ReciterErrorJson): boolean {
  const rule = ruleOf(error);
  if (!rule) return false;
  if (rule.ruleType === 'ghunnah' && rule.ghunnaExpected !== undefined) return rule.ghunnaExpected === 2;
  return rule.ruleType === 'shaddah';
}

/** `_describe` (error_detail_dialog.dart:233‑312): name and advice of this correction. */
export function describeError(e: ReciterErrorJson): { title: string; advice: string } {
  let title: string;
  let advice = '';

  if (e.errorType === 'tajweed') {
    const rule = ruleOf(e);
    let ruleName: string;
    if (rule !== null) {
      switch (rule.ruleType) {
        case 'maddNormal': ruleName = AR.noteMaddNormal; break;
        case 'maddMonfasel': ruleName = AR.noteMaddMonfasel; break;
        case 'maddMottasel': ruleName = AR.noteMaddMottasel; break;
        case 'maddMottaselPause': ruleName = AR.noteMaddMottaselPause; break;
        case 'maddAared': ruleName = AR.noteMaddAared; break;
        case 'maddLazem': ruleName = AR.noteMaddLazem; break;
        case 'maddLeen': ruleName = AR.noteMaddLeen; break;
        case 'ghunnah':
          switch (rule.ghunnaExpected ?? 0) {
            case 2: ruleName = AR.noteGhunnahMushaddad; break;
            case 3: ruleName = AR.noteGhunnahIkhfaa; break;
            case 4: ruleName = AR.noteGhunnahIdgham; break;
            default: ruleName = AR.noteGhunnah;
          }
          break;
        case 'shaddah': ruleName = AR.noteShaddah; break;
        case 'qalqalah':
          ruleName = rule.level === 2 ? AR.noteQalqalahMajor : AR.noteQalqalahMinor;
          break;
        case 'plainLetter': ruleName = AR.notePlainLetter; break;
        default: ruleName = (AR as Record<string, string>)[`note_${rule.ruleType}`] ?? AR.noteTajweed;
      }
    } else {
      ruleName = AR.noteTajweed;
    }
    title = ruleName;

    if (rule?.ruleType === 'shaddah') {
      advice = AR.adviceShaddah;
    } else if (rule?.ruleType === 'ghunnah') {
      const ghClass = rule.ghunnaExpected ?? 2;
      advice = ghClass === 3 ? AR.adviceGhunnahIkhfaa : ghClass === 4 ? AR.adviceGhunnahIdgham : AR.adviceGhunnah;
    } else if (rule?.ruleType === 'qalqalah') {
      advice = AR.adviceQalqalah;
    } else if (rule?.ruleType === 'plainLetter') {
      advice = AR.advicePlainLetter;
    } else if (e.durationStatus === 'underheld') {
      // `l10n.digits(l10n.adviceHoldLonger(...))`: the advice is written with Arabic digits already.
      advice = adviceHoldLonger(Math.trunc(rule?.goldenLen ?? 2));
    } else {
      advice = AR.adviceHoldShorter;
    }
  } else if (e.errorType === 'tashkeel') {
    title = AR.noteVowelMark;
    advice = AR.adviceVowelMark;
  } else {
    if (e.speechErrorType === 'insert') title = AR.noteExtraLetter;
    else if (e.speechErrorType === 'delete') title = AR.noteMissingLetter;
    else title = AR.notePronunciation;
    advice = AR.advicePronunciation;
  }

  return { title, advice };
}

export interface DurationVerdict {
  isShort: boolean;
  isLong: boolean;
  color: 'red' | 'warning' | 'green';
  label: string;
  /** Share of the bar filled by what was heard. */
  fill: number;
  /** Where the mark of the expected end stands. */
  mark: number;
}

/** `_DurationBar.build` (error_detail_dialog.dart:437‑454). */
export function durationVerdict(expected: number, actual: number, status: ReciterErrorJson['durationStatus']): DurationVerdict {
  const isShort = status === 'underheld' || (status === null && actual < expected);
  const isLong = status === 'overheld' || (status === null && actual > expected);
  return {
    isShort,
    isLong,
    color: isShort ? 'red' : isLong ? 'warning' : 'green',
    label: isShort ? AR.notesTooShort : isLong ? AR.notesTooLong : AR.notesHeldRight,
    // Room after the longer of the two, so the mark never touches the edge.
    fill: actual / (Math.max(Math.max(expected, actual), 0.01) * 1.12),
    mark: expected / (Math.max(Math.max(expected, actual), 0.01) * 1.12),
  };
}

export { seconds };
