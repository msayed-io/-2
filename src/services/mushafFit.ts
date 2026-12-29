/**
 * Pure line-fitting and uniform font-size calculator for KFGQPC V2 (1421H) Mushaf pages.
 * Reference baseline (from 360px printed-proportion spec):
 * - Horizontal page margin: 10px each side (340px content width at 360px viewport)
 * - Line-center vertical spacing: ~36.5px at 360px viewport (scaled proportionally)
 * - Single uniform font-size for ALL ayah lines on a page (never shrink one line alone)
 * - Zero letter-spacing, zero horizontal glyph scaling (scaleX), zero automatic wrapping.
 */

export interface MushafFitInput {
  /** Available width of the Mushaf text area (already excluding 10px side margins). */
  containerWidth: number;
  /** Available height between the top capsule and bottom bar. */
  containerHeight: number;
  /** Total number of lines on the page (8 for pages 1-2, 15 for pages 3-604). */
  totalLines: number;
  /** Measured width (in px) of each ayah line rendered at `referenceFontSizePx` with natural zero gap. */
  lineWidthsAtRefPx: number[];
  /** Number of gaps (words - 1) on each ayah line corresponding to `lineWidthsAtRefPx`. */
  lineGapCounts: number[];
  /** Reference font size (px) used for measurement. Defaults to 100. */
  referenceFontSizePx?: number;
  /** Minimum natural space between adjacent words, expressed in `em`. */
  minWordGapEm?: number;
  /** Maximum font size cap for very large desktop screens so pages keep balanced proportion. */
  maxFontSizePx?: number;
}

export interface MushafFitResult {
  fontSizePx: number;
  lineHeightPx: number;
  totalBlockHeightPx: number;
  /** Exact horizontal width to constrain centered-page blocks (e.g. pages 1-2). */
  contentWidthPx: number;
  /** Which constraint governed the font size (useful for diagnostics/testing). */
  boundBy: 'width' | 'height' | 'cap';
}

/** Reference ratio of line-center pitch to viewport width (36.5 / 360). */
export const REF_LINE_PITCH_TO_WIDTH_RATIO = 36.5 / 360;

/** Ideal font size relative to line pitch for QPC V2 glyph fonts (zero clipping of harakat/tashkeel). */
export const QPC_FONT_SIZE_TO_LINE_PITCH_RATIO = 0.65;

export function computeMushafPageFit(input: MushafFitInput): MushafFitResult {
  const refSize = input.referenceFontSizePx ?? 100;
  const minWordGapEm = input.minWordGapEm ?? 0.08;
  const totalLines = Math.max(1, Math.trunc(input.totalLines));
  const width = Math.max(120, input.containerWidth);
  const height = Math.max(180, input.containerHeight);

  // Target line-center pitch from viewport width, clamped to fit completely inside available height
  // with zero vertical scroll and zero clipping.
  const approxViewportW = width + 20;
  const idealLinePitch = approxViewportW * REF_LINE_PITCH_TO_WIDTH_RATIO;
  const maxLinePitchByHeight = height / totalLines;
  const maxLinePitchCap = input.maxFontSizePx ? input.maxFontSizePx / QPC_FONT_SIZE_TO_LINE_PITCH_RATIO : Infinity;

  // On 8-line opening pages (pages 1 & 2), allow comfortable generous pitch up to ideal * 1.18
  const desiredPitch = totalLines <= 8 ? idealLinePitch * 1.12 : idealLinePitch;
  const lineHeightPx = Math.min(maxLinePitchByHeight, desiredPitch, maxLinePitchCap);

  const fontByHeight = lineHeightPx * QPC_FONT_SIZE_TO_LINE_PITCH_RATIO;

  // Compute the tightest width constraint across EVERY ayah line on the page:
  // lineWidth(S) = (measuredWidthAtRef / refSize) * S + (gapCount * minWordGapEm) * S <= containerWidth
  // => S <= containerWidth / ((measuredWidthAtRef / refSize) + gapCount * minWordGapEm)
  let fontByWidth = Infinity;
  for (let i = 0; i < input.lineWidthsAtRefPx.length; i++) {
    const rawW = input.lineWidthsAtRefPx[i];
    const gaps = Math.max(0, input.lineGapCounts[i] ?? 0);
    if (!Number.isFinite(rawW) || rawW <= 0) continue;
    const widthPerPxOfFont = rawW / refSize + gaps * minWordGapEm;
    const candidate = width / widthPerPxOfFont;
    if (candidate < fontByWidth) {
      fontByWidth = candidate;
    }
  }

  let boundBy: 'width' | 'height' | 'cap' = 'height';
  let fontSizePx = fontByHeight;

  if (fontByWidth < fontSizePx) {
    fontSizePx = fontByWidth;
    boundBy = 'width';
  }
  if (input.maxFontSizePx && fontSizePx > input.maxFontSizePx) {
    fontSizePx = input.maxFontSizePx;
    boundBy = 'cap';
  }

  // Round down slightly (0.1px) to avoid subpixel overflow on exact boundary widths
  fontSizePx = Math.max(10, Math.floor(fontSizePx * 10) / 10);
  const finalLineHeightPx = Math.floor(lineHeightPx * 10) / 10;

  // If the page is on a wide desktop screen, compute a natural max block width proportional to height
  // so 15 lines don't stretch across a 1440px monitor with giant gaps between words.
  const maxNaturalWidth = Math.min(width, totalLines <= 8 ? finalLineHeightPx * 9.5 : finalLineHeightPx * 10.6);

  return {
    fontSizePx,
    lineHeightPx: finalLineHeightPx,
    totalBlockHeightPx: finalLineHeightPx * totalLines,
    contentWidthPx: Math.max(Math.min(width, 280), Math.floor(maxNaturalWidth)),
    boundBy,
  };
}
