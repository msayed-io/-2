export interface UthmaniDisplayToken {
  kind: 'word' | 'ornament';
  text: string;
  /** 0-based phonetic word index inside the ayah when `kind === 'word'`. */
  wordIndex: number | null;
}

const ORNAMENT_REGEX = /^[\u06D6-\u06ED\u06DE\u06E9۞۩]+$/;

export function tokenizeUthmaniAyah(text: string): {
  tokens: UthmaniDisplayToken[];
  phoneticWordCount: number;
} {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const tokens: UthmaniDisplayToken[] = [];
  let phoneticWordCount = 0;

  for (const part of parts) {
    if (ORNAMENT_REGEX.test(part)) {
      tokens.push({ kind: 'ornament', text: part, wordIndex: null });
    } else {
      tokens.push({ kind: 'word', text: part, wordIndex: phoneticWordCount });
      phoneticWordCount++;
    }
  }

  return { tokens, phoneticWordCount };
}
