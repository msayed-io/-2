import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Pause, Volume2 } from 'lucide-react';
import { appIndexOfEngineWord, useAyahWords } from '../../correction/ayahWords';
import { describeError, durationVerdict, isDoubled, seconds } from '../../correction/errorNote';
import { AR, notesTarget } from '../../correction/l10nAr';
import { comparePhonemes, writePhonemes } from '../../correction/phonemeLetters';
import type { ReciterErrorJson } from '../../correction/types';
import { CorrectionSheet } from './CorrectionSheet';
import { QuranWordsText } from './QuranWordsText';
import { COLOR, INK, RADIUS, mutedAlpha, PRIMARY_TINT } from './tokens';

export interface ErrorDetailSheetProps {
  /** Shown when there is no position to draw the word from (`ErrorDetailDialog.word`). */
  word: string;
  errors: ReciterErrorJson[];
  /** The engine's 0‑based number of the word in the ayah, with its surah and ayah. */
  surah?: number | null;
  ayah?: number | null;
  wordIndex?: number | null;
  /** `audio.isPlaying` for this very word (`_buildListenButton`, error_detail_dialog.dart:128‑132). */
  isPlaying: boolean;
  onPlayWord: () => void;
  onClose: () => void;
}

const HAIRLINE = 'rgba(255, 255, 255, 0.08)';

/** `FittedBox(fit: BoxFit.scaleDown)`: shrinks what is wider than its box, never enlarges it. */
function FitScale({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const update = () => {
      if (!box.current || !inner.current) return;
      const width = box.current.clientWidth;
      setScale(width > 0 && inner.current.scrollWidth > width ? width / inner.current.scrollWidth : 1);
    };
    update();
    const observer = new ResizeObserver(update);
    if (box.current) observer.observe(box.current);
    if (inner.current) observer.observe(inner.current);
    return () => observer.disconnect();
  }, [children]);
  return (
    <div ref={box} className="min-w-0 max-w-full overflow-hidden">
      <div ref={inner} className="origin-right whitespace-nowrap" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

/**
 * Port of Natlu `ErrorDetailDialog` (`lib/ui/widgets/dialogs/error_detail_dialog.dart`,
 * commit 95702d4, lines 15‑550): «ملاحظات التلاوة». The word and its sound stay in view while
 * the notes scroll. The caller stops the word's sound when the card closes (`show`, lines 39‑51).
 */
export function ErrorDetailSheet({ word, errors, surah, ayah, wordIndex, isPlaying, onPlayWord, onClose }: ErrorDetailSheetProps) {
  const hasPosition = surah != null && ayah != null && wordIndex != null;
  const words = useAyahWords(hasPosition ? (surah as number) : 0, hasPosition ? (ayah as number) : 0);
  const printed = hasPosition && words ? appIndexOfEngineWord(surah!, ayah!, wordIndex!, words.length) : null;

  return (
    <CorrectionSheet title={AR.notesTitle} onClose={onClose} maxHeightFactor={0.82} testId="notes-sheet">
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center pb-3.5 ps-[22px] pe-4">
          <div className="min-w-0 flex-1">
            {_buildWordDisplay()}
          </div>
          {hasPosition && (
            <>
              <div className="w-3 shrink-0" />
              <button
                type="button"
                data-testid="notes-listen"
                aria-pressed={isPlaying}
                onClick={onPlayWord}
                className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[14px] border-0 px-4 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
                style={{ backgroundColor: PRIMARY_TINT }}
              >
                {isPlaying ? <Pause className="h-5 w-5" fill="currentColor" /> : <Volume2 className="h-5 w-5" />}
                {isPlaying ? AR.notesPause : AR.notesListen}
              </button>
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">
          <div className="flex flex-col" style={{ backgroundColor: COLOR.card, borderRadius: RADIUS.card, border: `1px solid ${COLOR.line}` }}>
            {errors.map((error, i) => (
              <div key={i}>
                {i > 0 && <div className="mx-4 h-px" style={{ backgroundColor: HAIRLINE }} />}
                <ErrorNote error={error} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </CorrectionSheet>
  );

  /** `_buildWordDisplay` (lines 164‑217): the word as the Mushaf prints it, else its text. */
  function _buildWordDisplay(): ReactNode {
    if (words === undefined) return <div className="h-11" />;
    if (printed !== null) {
      return (
        <FitScale>
          <div className="mushaf-qpc-text text-white">
            <QuranWordsText surah={surah!} ayah={ayah!} start={printed} count={1} size={32} color={COLOR.text} style={{ lineHeight: 1.375 }} />
          </div>
        </FitScale>
      );
    }
    return (
      <div dir="rtl" className="truncate text-[26px] font-bold leading-[1.25] text-white" style={{ fontFamily: 'var(--font-ui)' }} data-testid="notes-word-text">
        {word}
      </div>
    );
  }
}

/** One correction: what it is, how to fix it, and the proof (`_ErrorNote`, lines 221‑417). */
function ErrorNote({ error }: { error: ReciterErrorJson }) {
  const { title, advice } = describeError(error);
  const { expected, heard } = comparePhonemes(error);
  const hasDuration = error.expectedDuration != null && error.actualDuration != null;
  const isTajweed = hasDuration || error.errorType === 'tajweed';
  const ruleLetter = isTajweed ? writePhonemes(error.expectedPh, { shaddah: isDoubled(error) }) : '';

  return (
    <div className="flex flex-col px-4 pt-3.5 pb-4" data-testid="notes-item">
      <div className="flex items-center">
        <div className="min-w-0 flex-1 text-[17px] font-semibold leading-[1.25] text-white">{title}</div>
        {ruleLetter.length > 0 && (
          <div
            dir="rtl"
            className="flex h-10 min-w-10 shrink-0 items-center justify-center rounded-[10px] px-2.5 text-[18px] font-semibold text-white"
            style={{ backgroundColor: PRIMARY_TINT }}
            data-testid="notes-rule-letter"
          >
            {ruleLetter}
          </div>
        )}
      </div>
      {advice.length > 0 && <p className="mt-1 text-[15px] leading-[1.55]" style={{ color: COLOR.textSecondary }}>{advice}</p>}
      {hasDuration ? (
        <DurationBar expected={error.expectedDuration!} actual={error.actualDuration!} status={error.durationStatus} />
      ) : !isTajweed && (expected.length > 0 || heard.length > 0) ? (
        <div className="flex pt-3.5">
          <Reading label={AR.notesYours} letters={heard} color={COLOR.red} />
          <div className="w-2.5 shrink-0" />
          <Reading label={AR.notesCorrect} letters={expected} color={COLOR.green} />
        </div>
      ) : null}
    </div>
  );
}

/** `_reading` (lines 395‑416): what was said, or what should have been, in its colour. */
function Reading({ label, letters, color }: { label: string; letters: string; color: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center rounded-[12px] px-3 py-2.5" style={{ backgroundColor: `color-mix(in srgb, ${color} 9%, transparent)` }}>
      <div className="text-[13px] font-semibold leading-[1.45]" style={{ color }}>{label}</div>
      <FitScale>
        <div dir="rtl" className="text-[28px] font-bold leading-[1.4]" style={{ color, fontFamily: 'var(--font-uthmani)' }}>
          {letters.length === 0 ? '—' : letters}
        </div>
      </FitScale>
    </div>
  );
}

/** How long the sound was held, with a mark where it should have ended (`_DurationBar`, lines 420‑550). */
function DurationBar({ expected, actual, status }: { expected: number; actual: number; status: ReciterErrorJson['durationStatus'] }) {
  const verdict = durationVerdict(expected, actual, status);
  const color = verdict.color === 'red' ? INK.skipped : verdict.color === 'warning' ? INK.tajweedWarning : INK.correct;
  // `TweenAnimationBuilder` from 0 to the heard share, 600 ms, `Curves.easeOutCubic`.
  const [fill, setFill] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setFill(verdict.fill), 0);
    return () => window.clearTimeout(timer);
  }, [verdict.fill]);

  /** The three bars and the mark, laid from the start edge of the text (`_DurationPainter.paint`). */
  const bar = (share: number, background: string): CSSProperties => ({
    position: 'absolute',
    insetInlineStart: 0,
    top: 6,
    height: 8,
    width: `${share * 100}%`,
    borderRadius: 4,
    background,
  });

  return (
    <div className="flex flex-col pt-3.5" data-testid="notes-duration">
      <div dir="rtl" className="relative h-5 w-full" role="img" aria-label={`${verdict.label} ${seconds(actual)}، ${notesTarget(seconds(expected))}`}>
        <div style={bar(1, mutedAlpha(0.13))} />
        <div style={bar(verdict.mark, mutedAlpha(0.32))} />
        <div style={{ ...bar(fill, color), transition: `width 600ms cubic-bezier(0.215, 0.61, 0.355, 1)` }} />
        <div
          style={{
            position: 'absolute',
            insetInlineStart: `calc(${verdict.mark * 100}% - 1.5px)`,
            top: 0,
            width: 3,
            height: '100%',
            borderRadius: 1.5,
            background: COLOR.text,
          }}
        />
      </div>
      <div className="h-1.5" />
      <div className="flex items-center">
        <div className="min-w-0 flex-1 text-[14px] font-semibold leading-[1.25]" style={{ color }} data-testid="notes-duration-verdict">
          {verdict.label} · {seconds(actual)}
        </div>
        <div className="text-[13px] leading-[1.45]" style={{ color: COLOR.textSecondary }}>
          {notesTarget(seconds(expected))}
        </div>
      </div>
    </div>
  );
}
