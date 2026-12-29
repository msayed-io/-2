/**
 * Voice-search input guard (mandatory on the web — see PARITY_REPORT.md / reports/PERF_WEB.md).
 *
 * On the web the engine runs on the main thread without an isolate. A voice-search query is
 * scanned against the whole 6,236-ayah index in several passes, and its cost grows with the
 * length of the text: ~50 characters cost a few milliseconds, while a long query (Ayat
 * al-Kursi, 304 characters) blocks the main thread for about four seconds on a desktop and
 * several times that on a phone. Every text this application hands to the search is therefore
 * cut to `VOICE_SEARCH_MAX_CHARS` characters.
 *
 * The engine's own live search take (`startListen({ voiceSearch: true })`) feeds the complete
 * heard text to the search internally and cannot be bounded from the application, so it is
 * not used on the web platform; the application drives the search itself with clipped text.
 */
export const VOICE_SEARCH_MAX_CHARS = 50;

/**
 * Cuts a voice-search query to the first `VOICE_SEARCH_MAX_CHARS` characters, never splitting
 * inside an Arabic combining mark sequence: if the cut would fall between a base letter and
 * its diacritics, the base letter is dropped as well so no orphan mark is sent.
 */
export function clipVoiceSearchText(text: string, maxChars: number = VOICE_SEARCH_MAX_CHARS): string {
  const trimmed = String(text ?? '').trim();
  if (trimmed.length <= maxChars) return trimmed;
  const head = Array.from(trimmed);
  if (head.length <= maxChars) return head.join('');
  const kept = head.slice(0, maxChars);
  // Drop trailing combining marks (tashkeel, Quranic annotation signs) left without a base.
  const isMark = (ch: string) => {
    const cp = ch.codePointAt(0) ?? 0;
    return (
      (cp >= 0x0610 && cp <= 0x061a) ||
      (cp >= 0x064b && cp <= 0x065f) ||
      cp === 0x0670 ||
      (cp >= 0x06d6 && cp <= 0x06ed) ||
      (cp >= 0x08f0 && cp <= 0x08f3)
    );
  };
  while (kept.length > 0 && isMark(kept[kept.length - 1])) kept.pop();
  // If the base letter before those marks fell just outside the limit, the remaining marks
  // were all removed above; a trailing base letter is kept as-is.
  return kept.join('').trimEnd();
}

/** Options for the application-driven search; the text is always clipped before it is sent. */
export interface VoiceSearchRequest {
  text: string;
  errorRatio?: number;
  minLength?: number;
  maxCandidates?: number;
  /** Restrict the search to these `[surah, ayah]` pairs (e.g. the open page). */
  ayahFilter?: Array<[number, number]>;
  requireUnique?: boolean;
}

/** Returns the text exactly as it will be handed to the engine (clipped) — used by tests and logs. */
export function voiceSearchQueryOf(request: Pick<VoiceSearchRequest, 'text'>): string {
  return clipVoiceSearchText(request.text);
}
