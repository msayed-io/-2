import type { EngineStatus } from '../engine';

export const FIRST_LOAD_BANNER_DELAY_MS = 2000;

export function isActiveModelLoadingStatus(status: EngineStatus): boolean {
  return status === 'downloading' || status === 'warming';
}

export function shouldShowFirstLoadBanner(params: {
  firstLoadDone: boolean;
  status: EngineStatus;
  loadingExceededDelay: boolean;
  fraction?: number | null;
}): boolean {
  const { firstLoadDone, status, loadingExceededDelay, fraction } = params;
  if (firstLoadDone) return false;
  if (!loadingExceededDelay) return false;
  if (!isActiveModelLoadingStatus(status)) return false;
  if (typeof fraction === 'number' && fraction >= 1) return false;
  return true;
}

export function getNextAyahInSurah(
  currentAyah: number,
  totalVersesCount: number,
): number | null {
  if (!Number.isInteger(currentAyah) || currentAyah < 1) return null;
  if (!Number.isInteger(totalVersesCount) || totalVersesCount < 1) return null;
  return currentAyah < totalVersesCount ? currentAyah + 1 : null;
}

export function clampWordIndexForAyah(
  wordIndex: number,
  phoneticWordCount: number,
): number {
  if (!Number.isInteger(phoneticWordCount) || phoneticWordCount <= 0) return 0;
  if (!Number.isInteger(wordIndex) || wordIndex < 0) return 0;
  return Math.min(wordIndex, phoneticWordCount - 1);
}
