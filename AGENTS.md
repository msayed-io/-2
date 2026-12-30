# Project guidance

The Quran display uses QCF V2 page fonts and layout data.

Recitation is powered by the official `quran_tarteel` 2.1.0 engine (WebAssembly build of the
sakina-quran-tarteel-bundle). Rules that must never be broken:

- `public/quran-tarteel/` (engine runtime, `assets/`, `canvaskit/`), `src/quran-tarteel/bridge.js`,
  `bridge.d.ts`, `quranTarteelBridge.ts` and `scripts/quran-tarteel/verify_word_index.mjs` are the
  package's files used exactly as shipped (Zero-Diff). Do not edit, rebuild or retune them; all
  application logic lives in `engineService.ts`, `wordIndex.ts`, `voiceSearch.ts`,
  `src/ui/recitationShell.ts` and the ported correction system under `src/correction/`
  (Natlu commit 95702d4; every module names the Dart lines it mirrors) with its cards under
  `src/components/correction/`.
- One microphone take at a time; never call `resetBuffer` on stop or at the end of an ayah; end the
  take on `TajweedEnded`; no reciter audio while listening (the audio hooks pause/resume the take).
- Word numbers: engine keys are 1-based and mapped to the application's `${ayah}:${index}` keys
  through `wordIndex.ts` (four ayahs with one merged token). Ignore events whose `key` is `null`.
  The correction modules keep the engine's 0-based `wordInAyah`; the page and the cards convert
  through `engineWordToAppIndex` / `appIndexToEngineWord`.
- Verdicts, notes and the mistake log are shown live, as the engine reports them, while the take is
  open: nothing is collected to be shown after «إيقاف». The teacher's voice and the word played from
  the notes are the only sounds allowed during a take; the engine is ignored while they play.
- The QuranLab key is read at run time from `VITE_QURANLAB_KEY` only; never write it to a file.
- Voice-search text handed to the engine is clipped to 50 characters (`voiceSearch.ts`); the
  engine's live `voiceSearch: true` take is not used on the web.
- CSP lives in `securityHeaders.ts` (mirrored into `vercel.json`, verified by tests); the QuranLab
  hosts and `'wasm-unsafe-eval'` are required. Do not add COOP/COEP headers.
