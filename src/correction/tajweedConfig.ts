/**
 * Port of Natlu `TarteelRecitationEngine.resolveTajweedConfig`
 * (`lib/engine/tarteel_engine.dart`, commit 95702d4, lines 394‑407) with the rule of
 * `canCheckQalqalah` (lines 419‑421) beside it.
 */
import type { TajweedConfig } from './recitationSettings';

/** What the engine receives: the user's checks as the bridge's JSON takes them, with the calibration. */
export type EngineTajweedConfig = Partial<TajweedConfig> & { qalqalahTau?: number | null };

/**
 * Without a calibration qalqalah cannot be judged, and the scorer would fail on every such letter:
 * the check is then turned off for the engine whatever the reader chose. With one, the tau goes in.
 */
export function resolveTajweedConfig<T extends EngineTajweedConfig>(base: T, calibratedQalqalahTau: number | null): T {
  if (base.qalqalahTau != null) return base;
  return calibratedQalqalahTau === null
    ? ({ ...base, checkQalqalah: false } as T)
    : ({ ...base, qalqalahTau: calibratedQalqalahTau } as T);
}

/** `canCheckQalqalah`: before the SDK is initialised the check is offered; afterwards only with a calibration. */
export function canCheckQalqalah(modelLoaded: boolean, calibratedQalqalahTau: number | null): boolean {
  return !modelLoaded || calibratedQalqalahTau !== null;
}
