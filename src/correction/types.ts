/**
 * Engine word events as Natlu shapes them (`lib/engine/recitation_engine.dart:174‑224`,
 * commit 95702d4). Numbers: `surah`/`ayah` are 1‑based, `wordInAyah` is 0‑based.
 * The engine's own JSON types come from the shipped bridge (`quranTarteelBridge.ts`).
 */
import type { ReciterErrorJson, SkipReason, WordEvaluationVerdict } from '../quran-tarteel/quranTarteelBridge';

export type { ReciterErrorJson, SkipReason, WordEvaluationVerdict };

/** `WordPlaced` (recitation_engine.dart:187‑193): the reciter reached this word. */
export interface WordPlaced {
  surah: number;
  ayah: number;
  wordInAyah: number;
}

/** `WordJudged` (recitation_engine.dart:196‑215). `isUpdate`: a later look at the same recitation. */
export interface WordJudged extends WordPlaced {
  verdict: WordEvaluationVerdict;
  tajweedErrors: ReciterErrorJson[] | null;
  skipReason: SkipReason | null;
  isUpdate: boolean;
}

/** `CursorReanchored` (recitation_engine.dart:218‑224): the reciter jumped to this word. */
export type CursorReanchored = WordPlaced;
