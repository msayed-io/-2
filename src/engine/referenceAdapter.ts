import type { TajweedReferenceWord } from '@quran-lab/tajweedformer';
import type { EngineInput, LengtheningEntry, MaddClass } from './types';

/**
 * Convert SDK 4.1.2's model.reference.units() and model.reference.words() output
 * into the documented feedback engine's EngineInput structure.
 */
export function buildEngineInputFromReference(
  refUnits: { units: number[]; words: number[] },
  refWords: TajweedReferenceWord[],
): EngineInput {
  const lengthening: LengtheningEntry[] = [];
  const geminate: number[] = [];

  let pathOffset = 0;
  for (const w of refWords) {
    for (let j = 0; j < w.units.length; j++) {
      if (w.flags[j]?.geminate) {
        geminate.push(pathOffset + j);
      }
    }
    for (const m of w.madd) {
      if (!m.maddLetter) continue;
      if (
        m.maddClass === 'fixed2' ||
        m.maddClass === 'muttasil' ||
        m.maddClass === 'free' ||
        m.maddClass === 'lazim'
      ) {
        lengthening.push({
          unit: pathOffset + m.unit,
          class: m.maddClass as MaddClass,
          scoring: m.accepted,
        });
      }
    }
    pathOffset += w.units.length;
  }

  return {
    units: refUnits.units,
    words: refUnits.words,
    lengthening,
    geminate,
  };
}
