/**
 * Port of Natlu `lib/core/quran_coordinate.dart` (commit 95702d4).
 * `QuranTypography.toArabicDigits` (lines 26‑41) and `QuranCoordinate` (lines 55‑70).
 */
const EASTERN_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

/** `QuranTypography.toArabicDigits` (quran_coordinate.dart:26‑41). */
export function toArabicDigits(value: number | string): string {
  const s = String(value);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out += code >= 48 && code <= 57 ? EASTERN_DIGITS[code - 48] : s[i];
  }
  return out;
}

/** `QuranCoordinate.packWordKey` (quran_coordinate.dart:55‑56): surah in 8 bits, ayah in 12, word in 8. */
export function packWordKey(surah: number, ayah: number, word0: number): number {
  return (((surah & 0xff) << 20) | ((ayah & 0xfff) << 8) | (word0 & 0xff)) >>> 0;
}

export function unpackWordKey(key: number): { surah: number; ayah: number; word0: number } {
  return { surah: (key >> 20) & 0xff, ayah: (key >> 8) & 0xfff, word0: key & 0xff };
}

/** `QuranCoordinate.packAyahKey` (quran_coordinate.dart:64‑65). */
export function packAyahKey(surah: number, ayah: number): number {
  return (((surah & 0xffff) << 16) | (ayah & 0xffff)) >>> 0;
}

export function unpackAyahKey(key: number): { surah: number; ayah: number } {
  return { surah: (key >> 16) & 0xffff, ayah: key & 0xffff };
}
