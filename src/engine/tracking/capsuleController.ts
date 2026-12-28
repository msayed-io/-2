/**
 * tracking/capsuleController.ts — Pure headless controller for the floating
 * glassmorphic word-tracking capsule, optical Arabic glyph centering, line-wrap
 * ghost trails, scroll pacing, and cross-page navigation guards.
 *
 * Keeps all capsule geometry, progression, and tracking decisions cleanly under
 * the `src/engine/` umbrella so React / DOM layers stay thin view adapters.
 */

import type { LiveTrackingSnapshot } from '../core/types';

export interface CapsuleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DOMRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CapsulePlacementInput {
  container: {
    left: number;
    top: number;
    scrollLeft: number;
    scrollTop: number;
  };
  /** Outer button bounding box in viewport coordinates. */
  wordBox: DOMRectLike;
  /** Tight glyph ink / inner text span bounding box in viewport coordinates, when available. */
  glyphBox?: DOMRectLike | null;
  fontSizePx: number;
  prevRect: CapsuleRect | null;
  renderMode?: 'qpcV2' | 'uthmani-fallback';
}

export interface CapsulePlacementResult {
  rect: CapsuleRect | null;
  isLineWrap: boolean;
  ghostRect: CapsuleRect | null;
  quantizedLine: number | null;
}

export const DEFAULT_CAPSULE_TRANSITION_MS = 115;

/**
 * Resolves which `${ayah}:${wordIndex}` word key the floating capsule should
 * track given live streaming state or idle manual cursor selection.
 */
export function resolveCapsuleActiveWordKey(params: {
  tracking: Pick<LiveTrackingSnapshot, 'activeWordKey' | 'activeAyah'> | null;
  verses: ReadonlyArray<{ ayah: number }>;
  selectedAyah: number;
}): string | null {
  const { tracking, verses, selectedAyah } = params;
  if (tracking?.activeWordKey && verses.some((v) => v.ayah === tracking.activeAyah)) {
    return tracking.activeWordKey;
  }
  const fallbackAyah = verses.some((v) => v.ayah === selectedAyah)
    ? selectedAyah
    : verses[0]?.ayah;
  return fallbackAyah !== undefined ? `${fallbackAyah}:0` : null;
}

/**
 * Computes optical capsule geometry around an Arabic/QCF word so the visible
 * glyphs sit dead-center vertically and horizontally inside the pill rather
 * than riding on the tall Uthmani ascender line-box offset.
 */
export function computeOpticalCapsuleRect(
  input: CapsulePlacementInput,
): CapsulePlacementResult {
  const { container, wordBox, glyphBox, fontSizePx, prevRect } = input;
  if (wordBox.width <= 0 || wordBox.height <= 0) {
    return { rect: null, isLineWrap: false, ghostRect: null, quantizedLine: null };
  }

  const hasValidGlyphBox = Boolean(glyphBox && glyphBox.width > 0 && glyphBox.height > 0);
  const anchorBox = hasValidGlyphBox && glyphBox ? glyphBox : wordBox;

  const safeFontPx = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 34;
  const padX = Math.max(9, Math.round(safeFontPx * 0.28));
  const padY = hasValidGlyphBox
    ? Math.max(5, Math.round(safeFontPx * 0.14))
    : Math.max(4, Math.round(safeFontPx * 0.1));

  const minPillH = Math.round(safeFontPx * 1.18);
  const maxPillH = Math.round(safeFontPx * 1.56);
  const measuredH = anchorBox.height + padY * 2;
  const rawH = Math.max(minPillH, Math.min(measuredH, maxPillH));
  const rawW = Math.max(anchorBox.width + padX * 2, rawH * 1.15);

  const centerX = anchorBox.left - container.left + container.scrollLeft + anchorBox.width / 2;
  // Arabic & QCF V2 font metrics reserve extra top headroom for tall ascenders and
  // diacritics, so the geometric em-box midpoint sits slightly above visual ink.
  // A modest downward shift balances top and bottom breathing room around glyphs.
  const opticalOffsetY =
    input.renderMode === 'uthmani-fallback'
      ? Math.round(safeFontPx * 0.05 * 10) / 10
      : Math.round(safeFontPx * 0.08 * 10) / 10;
  const centerY =
    anchorBox.top - container.top + container.scrollTop + anchorBox.height / 2 + opticalOffsetY;

  const next: CapsuleRect = {
    x: Math.round((centerX - rawW / 2) * 10) / 10,
    y: Math.round((centerY - rawH / 2) * 10) / 10,
    w: Math.round(rawW * 10) / 10,
    h: Math.round(rawH * 10) / 10,
  };

  const isLineWrap = Boolean(prevRect && Math.abs(next.y - prevRect.y) > prevRect.h * 0.55);
  const quantizedLine = Math.round(next.y / 32);

  return {
    rect: next,
    isLineWrap,
    ghostRect: isLineWrap ? prevRect : null,
    quantizedLine,
  };
}

/**
 * Pure engine guard deciding whether the reader should auto-turn pages during
 * live recitation. Prevents a transient live hypothesis on an earlier ayah from
 * flipping the reader backward onto a previous page.
 */
export function resolveSafeAutoPageTarget(params: {
  listening: boolean;
  activeAyah: number;
  selectedAyah: number;
  currentPage: number;
  surahPages: readonly [number, number];
  hasAyahOnCurrentPage: boolean;
  cachedTargetPage: number | null;
}): number | null {
  const {
    listening,
    activeAyah,
    selectedAyah,
    currentPage,
    surahPages,
    hasAyahOnCurrentPage,
    cachedTargetPage,
  } = params;

  if (!listening || hasAyahOnCurrentPage) return null;

  // Never auto-flip backward during active forward recitation on the current page.
  if (activeAyah <= selectedAyah) return null;

  const [, endPage] = surahPages;
  if (cachedTargetPage !== null && cachedTargetPage > currentPage && cachedTargetPage <= endPage) {
    return cachedTargetPage;
  }

  if (currentPage < endPage) {
    return currentPage + 1;
  }

  return null;
}

/**
 * Computes calm, non-distracting capsule transition duration in ms synced to
 * live speaking pace.
 */
export function resolveCapsuleTransitionMs(tracking: Pick<LiveTrackingSnapshot, 'estimatedTransitionMs'> | null): number {
  const ms = tracking?.estimatedTransitionMs;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    return Math.max(60, Math.min(220, Math.round(ms)));
  }
  return DEFAULT_CAPSULE_TRANSITION_MS;
}
