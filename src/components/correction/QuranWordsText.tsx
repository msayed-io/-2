import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { pageFontFamily, useAyahWords, type AyahWord } from '../../correction/ayahWords';
import { COLOR } from './tokens';

export interface QuranWordsTextProps {
  surah: number;
  ayah: number;
  /** The first word shown, by the engine's 0‑based number, as `VerseRow.getWordsForAyah` orders them. */
  start?: number;
  count?: number | null;
  size: number;
  color: string;
  /** Colour of the word at `i` (inside the shown range) when it differs from `color`. */
  colorOf?: (i: number) => string | null | undefined;
  align?: 'start' | 'right' | 'left';
  maxLines?: number;
  /** How small the text may get to show the whole range in `maxLines`. */
  minSize?: number;
  /** The words (first and last inside the shown range) that must be seen when the range is too long. */
  focus?: [number, number];
  style?: CSSProperties;
}

/** Natlu's text height for these words (`QuranWords._span`, quran_words.dart:126). */
const LINE_HEIGHT = 1.6;

/** One piece for all the words in a row that have the same color (`_pieces`, quran_words.dart:138‑151). */
interface Piece {
  text: string;
  color: string | null;
  page: number;
}

function pieces(words: AyahWord[], from: number, end: number, colorOf?: (i: number) => string | null | undefined): Piece[] {
  const out: Piece[] = [];
  for (let start = from, next; start < end; start = next) {
    const color = colorOf?.(start) ?? null;
    next = start + 1;
    while (next < end && (colorOf?.(next) ?? null) === color && words[next].page === words[start].page) next++;
    const text = words.slice(start, next).map((w) => w.glyph).join(' ');
    out.push({ text: next === end ? text : `${text} `, color, page: words[start].page });
  }
  return out;
}

/** The ellipsis in the application's own font: the Mushaf font has none (`_ellipsis`). */
function Ellipsis({ text }: { text: string }) {
  return <span style={{ fontFamily: 'var(--font-ui)', color: COLOR.textSecondary }}>{text}</span>;
}

function Words({ words, from, end, color, colorOf }: { words: AyahWord[]; from: number; end: number; color: string; colorOf?: (i: number) => string | null | undefined }) {
  return (
    <>
      {pieces(words, from, end, colorOf).map((piece, i) => (
        <span key={i} style={{ color: piece.color ?? color, fontFamily: pageFontFamily(piece.page) }}>
          {piece.text}
        </span>
      ))}
    </>
  );
}

/**
 * Port of Natlu `QuranWords` (`lib/ui/widgets/quran_words.dart`, commit 95702d4, lines 13‑209):
 * real words of a verse for use outside the reading view, drawn in the Mushaf font. Where the
 * verse is longer than `maxLines` and `focus` is given, it starts shortly before the focused words
 * and ends at a whole word (`_fit`, lines 160‑208).
 */
export function QuranWordsText({ surah, ayah, start = 0, count, size, color, colorOf, align = 'start', maxLines, minSize, focus, style }: QuranWordsTextProps) {
  const loaded = useAyahWords(surah, ayah);
  const box = useRef<HTMLSpanElement | null>(null);
  const measurer = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [fitted, setFitted] = useState<{ key: string; size: number; from: number; to: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loaded !== undefined]);

  const words = loaded === undefined || loaded === null ? [] : loaded.slice(start, count == null ? undefined : start + count);
  const min = minSize ?? size;
  const needsFit = focus !== undefined && maxLines !== undefined && width > 0 && words.length > 0;

  useLayoutEffect(() => {
    if (!needsFit || !measurer.current) return;
    const key = `${surah}:${ayah}:${start}:${words.length}:${size}:${min}:${focus}:${maxLines}:${width}`;
    if (fitted?.key === key) return;
    const el = measurer.current;
    el.style.width = `${width}px`;
    el.style.lineHeight = `${LINE_HEIGHT}`;
    const isWhole = (at: number, from: number, to: number): boolean => {
      el.style.fontSize = `${at}px`;
      el.replaceChildren();
      const holder = document.createElement('span');
      holder.style.direction = 'rtl';
      holder.style.whiteSpace = 'pre-wrap';
      holder.style.color = color;
      for (const piece of pieces(words, from, to, colorOf)) {
        const span = document.createElement('span');
        span.style.color = piece.color ?? color;
        span.style.fontFamily = pageFontFamily(piece.page);
        span.textContent = piece.text;
        holder.appendChild(span);
      }
      el.appendChild(holder);
      return el.offsetHeight <= maxLines! * at * LINE_HEIGHT + 0.5;
    };
    const endFrom = (from: number): number => {
      let low = from + 1;
      let high = words.length;
      while (low < high) {
        const middle = Math.floor((low + high + 1) / 2);
        if (isWhole(min, from, middle)) low = middle;
        else high = middle - 1;
      }
      return low;
    };
    let sizeFound = min;
    let from = 0;
    let to = words.length;
    let whole = false;
    for (let at = size; at >= min; at -= 0.5) {
      if (isWhole(at, 0, words.length)) {
        sizeFound = at;
        whole = true;
        break;
      }
    }
    if (!whole) {
      const [first, last] = focus!;
      const end = endFrom(0);
      if (end > last) {
        to = end;
      } else {
        // Two words before them, or fewer where the line is too short for that.
        let found = false;
        for (let f = Math.max(0, first - 2); f < first; f++) {
          const e = endFrom(f);
          if (e > first) {
            from = f;
            to = e;
            found = true;
            break;
          }
        }
        if (!found) {
          from = first;
          to = endFrom(first);
        }
      }
    }
    setFitted({ key, size: sizeFound, from, to });
  }, [needsFit, surah, ayah, start, size, min, maxLines, width, color, colorOf, words, focus, fitted]);

  if (loaded === undefined) return <span ref={box} style={{ display: 'block', ...style }} />;
  if (loaded === null || words.length === 0) return <span ref={box} style={{ display: 'block', ...style }} />;

  const textAlign = align === 'start' ? 'start' : align;
  const base: CSSProperties = {
    display: 'block',
    direction: 'rtl',
    textAlign,
    color,
    lineHeight: LINE_HEIGHT,
    whiteSpace: 'pre-wrap',
    ...style,
  };

  if (!needsFit) {
    return (
      <span ref={box} aria-hidden="true" className="mushaf-qpc-text" style={maxLines === undefined ? base : { ...base, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: maxLines, WebkitBoxOrient: 'vertical' }}>
        <span style={{ fontSize: size, fontFamily: words[0] ? pageFontFamily(words[0].page) : undefined }}>
          <Words words={words} from={0} end={words.length} color={color} colorOf={colorOf} />
        </span>
      </span>
    );
  }

  const show = fitted && fitted.key.startsWith(`${surah}:${ayah}:${start}:${words.length}`) ? fitted : null;
  const at = show?.size ?? size;
  const from = show?.from ?? 0;
  const to = show?.to ?? words.length;
  return (
    <>
      <span ref={box} aria-hidden="true" className="mushaf-qpc-text" style={base}>
        <span style={{ fontSize: at }}>
          {from > 0 && <Ellipsis text="… " />}
          <Words words={words} from={from} end={to} color={color} colorOf={colorOf} />
          {to < words.length && <Ellipsis text=" …" />}
        </span>
      </span>
      <div
        ref={measurer}
        aria-hidden="true"
        className="mushaf-qpc-text pointer-events-none invisible absolute top-0 left-0"
        style={{ fontFamily: 'var(--font-ui)', height: 'auto', minHeight: 0 }}
      />
    </>
  );
}
