/**
 * Design tokens of the ported cards. Structure, spacing, radii and motion come from Natlu's
 * `lib/ui/design/ui_style.dart` (commit 95702d4): `UiRadius` (35‑49) and `UiMotion` (60‑70).
 * The colours are this application's own (dark OLED, white text, the word inks of the Mushaf page).
 */
export const RADIUS = {
  xs: 10,
  sm: 12,
  md: 14,
  lg: 16,
  dialog: 20,
  sheet: 22,
  /** Only for what is really round or a thin track. */
  pill: 999,
  /** Buttons, fields, and the notes that float above the bottom bar. */
  button: 14,
  card: 16,
} as const;

export const MOTION = {
  instant: 110,
  fast: 180,
  normal: 220,
  slow: 300,
  /** Sheet enter / exit. */
  sheetIn: 280,
  sheetOut: 190,
  curve: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
} as const;

/** The colours of the page's words, as `QuranHighlightPalette.inkForVerdict` (app_state.dart:1178‑1187). */
export const INK = {
  correct: '#86EFAC',
  tajweedWarning: '#FCD34D',
  skipped: '#FCA5A5',
} as const;

export const COLOR = {
  text: '#FFFFFF',
  textSecondary: '#BCBCBC',
  /** Muted ink (`c.muted`): neutral, for what recedes. Used with `mutedAlpha` as `c.muted.withValues(alpha: x)`. */
  muted: '#9B968E',
  green: INK.correct,
  warning: INK.tajweedWarning,
  red: INK.skipped,
  /** The application's accent on its dark surfaces: white. */
  primary: '#FFFFFF',
  sheet: '#161616',
  card: '#1C1C1C',
  line: 'rgba(255, 255, 255, 0.10)',
  quiet: 'rgba(255, 255, 255, 0.05)',
} as const;

/** `primary.withValues(alpha: 0.12)`: the fill of the application's accent buttons. */
export const PRIMARY_TINT = 'rgba(255, 255, 255, 0.12)';

/** `_tintOf` (mistake_log_sheet.dart:135‑136): an ink at 20% on the dark surface. */
export function tintOf(ink: string): string {
  return `color-mix(in srgb, ${ink} 20%, transparent)`;
}

/** `c.muted.withValues(alpha: alpha)` on the application's dark surfaces. */
export function mutedAlpha(alpha: number): string {
  return `rgba(155, 150, 142, ${alpha})`;
}
