import type { LiveTrackingSnapshot } from './recitationShell';

export interface CapsuleRect { x: number; y: number; w: number; h: number }
export interface DOMRectLike { left: number; top: number; width: number; height: number }
export interface CapsulePlacementInput {
  container: { left: number; top: number; scrollLeft: number; scrollTop: number };
  wordBox: DOMRectLike;
  glyphBox?: DOMRectLike | null;
  fontSizePx: number;
  prevRect: CapsuleRect | null;
  renderMode?: 'qpcV2' | 'uthmani-fallback';
}
export interface CapsulePlacementResult { rect: CapsuleRect | null; isLineWrap: boolean; ghostRect: CapsuleRect | null; quantizedLine: number | null }

export function computeOpticalCapsuleRect(input: CapsulePlacementInput): CapsulePlacementResult {
  const { container, wordBox, glyphBox, fontSizePx, prevRect } = input;
  if (wordBox.width <= 0 || wordBox.height <= 0) return { rect: null, isLineWrap: false, ghostRect: null, quantizedLine: null };
  const hasGlyph = Boolean(glyphBox && glyphBox.width > 0 && glyphBox.height > 0);
  const anchor = hasGlyph && glyphBox ? glyphBox : wordBox;
  const font = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 34;
  const padX = Math.max(9, Math.round(font * 0.28));
  const padY = hasGlyph ? Math.max(5, Math.round(font * 0.14)) : Math.max(4, Math.round(font * 0.1));
  const minH = Math.round(font * 1.18); const maxH = Math.round(font * 1.56);
  const h = Math.max(minH, Math.min(anchor.height + padY * 2, maxH));
  const w = Math.max(anchor.width + padX * 2, h * 1.15);
  const cx = anchor.left - container.left + container.scrollLeft + anchor.width / 2;
  const offset = Math.round(font * (input.renderMode === 'uthmani-fallback' ? 0.05 : 0.08) * 10) / 10;
  const cy = anchor.top - container.top + container.scrollTop + anchor.height / 2 + offset;
  const rect = { x: Math.round((cx - w / 2) * 10) / 10, y: Math.round((cy - h / 2) * 10) / 10, w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 };
  const wrap = Boolean(prevRect && Math.abs(rect.y - prevRect.y) > prevRect.h * 0.55);
  return { rect, isLineWrap: wrap, ghostRect: wrap ? prevRect : null, quantizedLine: Math.round(rect.y / 32) };
}

export function resolveCapsuleActiveWordKey(params: { tracking: Pick<LiveTrackingSnapshot, 'activeWordKey' | 'activeAyah'> | null; verses: ReadonlyArray<{ ayah: number }>; selectedAyah: number }): string | null {
  const { tracking, verses, selectedAyah } = params;
  if (tracking?.activeWordKey && verses.some((v) => v.ayah === tracking.activeAyah)) return tracking.activeWordKey;
  const ayah = verses.some((v) => v.ayah === selectedAyah) ? selectedAyah : verses[0]?.ayah;
  return ayah === undefined ? null : `${ayah}:0`;
}
export function resolveCapsuleTransitionMs(tracking: Pick<LiveTrackingSnapshot, 'estimatedTransitionMs'> | null): number {
  const ms = tracking?.estimatedTransitionMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.max(60, Math.min(220, Math.round(ms))) : 115;
}
