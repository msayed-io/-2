import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, ChevronLeft, ChevronUp, ListChecks, Mic } from 'lucide-react';
import { appIndexOfEngineWord, useAyahWords } from '../../correction/ayahWords';
import { errorNameOf } from '../../correction/errorNote';
import { AR } from '../../correction/l10nAr';
import type { Mistake, MistakeLog } from '../../correction/mistakeLog';
import { toArabicDigits, packAyahKey } from '../../correction/quranCoordinate';
import type { WordEvaluationVerdict } from '../../correction/types';
import { CorrectionSheet, type CorrectionSheetHandle } from './CorrectionSheet';
import { QuranWordsText } from './QuranWordsText';
import { useNotifier, useValue } from './useNotifier';
import { COLOR, INK, MOTION, RADIUS, mutedAlpha, tintOf } from './tokens';

export interface MistakeLogSheetProps {
  log: MistakeLog;
  /** Where the reader is. The list opens there. */
  current: { surah: number; ayah: number };
  surahName: (surah: number) => string;
  /** `MistakeLogSheet.onRecite`. */
  onRecite: (surah: number, ayah: number) => void;
  /** `ErrorDetailDialog.show` for a row with notes (`_MistakeRow.onTap`). */
  onShowNotes: (mistake: Mistake) => void;
  onClose: () => void;
}

/** `QuranHighlightPalette.inkForVerdict` (app_state.dart:1178‑1187). */
function inkOf(kind: WordEvaluationVerdict): string {
  switch (kind) {
    case 'correct':
      return INK.correct;
    case 'tajweedWarning':
      return INK.tajweedWarning;
    case 'skipped':
      return INK.skipped;
  }
}

/** `Curves.easeInOutCubic`. */
const EASE_IN_OUT_CUBIC = 'cubic-bezier(0.645, 0.045, 0.355, 1)';
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

const HAIRLINE = 'rgba(255, 255, 255, 0.08)';

/**
 * Port of Natlu `MistakeLogSheet` (`lib/ui/widgets/dialogs/mistake_log_sheet.dart`,
 * commit 95702d4, lines 21‑872): the words that went wrong, each in its ayah. The list
 * follows the log while it is open, so it changes while the microphone is still recording.
 */
export function MistakeLogSheet({ log, current, surahName, onRecite, onShowNotes, onClose }: MistakeLogSheetProps) {
  useNotifier(log);
  const count = useValue(log.count);
  const [kind, setKind] = useState<WordEvaluationVerdict | null>(null);
  const sheet = useRef<CorrectionSheetHandle>(null);
  /** `_recite` (mistake_log_sheet.dart:59‑62): the card goes, and the ayah is recited. */
  const recite = (surah: number, ayah: number) => {
    onRecite(surah, ayah);
    sheet.current?.close();
  };

  /** `_buildList` (mistake_log_sheet.dart:95‑128) */
  const buildList = (): ReactNode => {
    if (log.isEmpty) return <NoMistakes />;
    const all = log.byAyah();
    const counts = new Map<WordEvaluationVerdict, number>();
    // Wrong words before tajweed (`WordEvaluationVerdict.values.reversed`).
    for (const k of ['skipped', 'tajweedWarning', 'correct'] as WordEvaluationVerdict[]) {
      const n = log.countOf(k);
      if (n > 0) counts.set(k, n);
    }
    // The last one of a kind may have been corrected meanwhile.
    const selected = counts.has(kind as WordEvaluationVerdict) ? kind : null;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {counts.size > 1 && (
          <KindBar counts={counts} selected={selected} onSelected={(tapped) => setKind(tapped === selected ? null : tapped)} />
        )}
        <AyahList
          key={selected ?? 'all'}
          ayahs={selected === null ? all : log.byAyah(selected)}
          current={current}
          surahName={surahName}
          onRecite={recite}
          onShowNotes={onShowNotes}
        />
      </div>
    );
  };

  return (
    <CorrectionSheet
      ref={sheet}
      title={AR.dockMistakes}
      onClose={onClose}
      testId="mistakes-sheet"
      // Not before the sheet is gone: it would empty on its way (`_clear`, lines 49‑57).
      action={count === 0 ? undefined : { label: AR.clear, testId: 'mistakes-clear', onClick: () => () => log.clear() }}
    >
      {buildList()}
    </CorrectionSheet>
  );
}

/** How many there are in each color. A tap lists only those, a second one all (`_KindBar`, lines 139‑212). */
function KindBar({ counts, selected, onSelected }: { counts: Map<WordEvaluationVerdict, number>; selected: WordEvaluationVerdict | null; onSelected: (kind: WordEvaluationVerdict) => void }) {
  return (
    <div className="no-scrollbar overflow-x-auto px-4 pb-1" dir="rtl">
      <div className="flex w-max gap-1.5">
        {Array.from(counts.entries()).map(([k, n]) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === selected}
            data-testid={`mistakes-kind-${k}`}
            onClick={() => onSelected(k)}
            className="flex items-center gap-1.5 rounded-[12px] px-[11px] py-2"
            style={{
              backgroundColor: k === selected ? tintOf(inkOf(k)) : COLOR.quiet,
              transition: `background-color ${MOTION.fast}ms ${MOTION.curve}`,
            }}
          >
            <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ backgroundColor: inkOf(k) }} />
            <span className="text-[12.5px] font-semibold" style={{ color: k === selected ? COLOR.text : COLOR.textSecondary }}>
              {k === 'tajweedWarning' ? AR.dockTajweed : AR.mistakeWords}
            </span>
            <span className="text-[12.5px] font-semibold" style={{ color: COLOR.textSecondary }}>
              {toArabicDigits(n)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Opened before anything went wrong (`_NoMistakes`, lines 215‑237). */
function NoMistakes() {
  return (
    <div className="px-8 pt-3 pb-9" data-testid="mistakes-empty">
      <div className="flex flex-col items-center">
        {/* `UiIconTile(FeatureHint.mistakes.icon, color: c.primary, size: 52)` (ui_style.dart:312‑333). */}
        <div className="flex h-[52px] w-[52px] items-center justify-center rounded-[12px]" style={{ backgroundColor: 'rgba(255, 255, 255, 0.18)' }}>
          <ListChecks className="h-[27px] w-[27px] text-white" strokeWidth={1.8} />
        </div>
        <p className="mt-3.5 text-center text-[14px] leading-[1.55]" style={{ color: COLOR.textSecondary }}>
          {AR.hintMistakesBody}
        </p>
      </div>
    </div>
  );
}

interface AyahListProps {
  ayahs: Mistake[][];
  current: { surah: number; ayah: number };
  surahName: (surah: number) => string;
  onRecite: (surah: number, ayah: number) => void;
  onShowNotes: (mistake: Mistake) => void;
}

const keyOf = (ayah: Mistake[]) => packAyahKey(ayah[0].word.surah, ayah[0].word.ayah);

/**
 * The ayahs, with the one that opens taken to the top of the list (`_AyahList`, lines 239‑550).
 */
function AyahList({ ayahs, current, surahName, onRecite, onShowNotes }: AyahListProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const tileRefs = useRef(new Map<number, HTMLDivElement>());
  /** The ayah the list started at: the reader's, or else the last before it (`initState`, lines 284‑301). */
  const [startKey] = useState(() => {
    const currentKey = packAyahKey(current.surah, current.ayah);
    let before = -1;
    for (let i = 0; i < ayahs.length; i++) if (keyOf(ayahs[i]) <= currentKey) before = i;
    return keyOf(ayahs[Math.max(0, before)]);
  });
  /** The first ayah on the screen (`_shown`). */
  const [shown, setShown] = useState(() => Math.max(0, ayahs.findIndex((a) => keyOf(a) === startKey)));
  /** The only ayah that is open (`_open`). */
  const [open, setOpen] = useState<number | null>(startKey);
  const fingerDown = useRef(false);

  /** How far the top of the open ayah is below the top of the list (`_distance`, lines 315‑321). */
  const distanceOf = useCallback((key: number | null): number | null => {
    const tile = key === null ? undefined : tileRefs.current.get(key);
    const list = listRef.current;
    if (!tile || !list) return null;
    // A little past its margin, so that nothing of the ayah above still counts.
    return tile.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop + 2;
  }, []);

  /** Returns how far it could scroll (`_scrollBy`, lines 324‑334). */
  const scrollBy = useCallback((distance: number): number => {
    const list = listRef.current;
    if (!list) return 0;
    const target = Math.min(Math.max(list.scrollTop + distance, 0), list.scrollHeight - list.clientHeight);
    const step = target - list.scrollTop;
    if (Math.abs(step) <= 0.5) return 0;
    list.scrollTop = target;
    return step;
  }, []);

  const travel = useRef({ running: false, from: 0, at: 0, started: 0, frame: 0 });

  /** Corrects what the last layout changed (`_settle`, lines 349‑358). */
  const settle = useCallback(
    (key: number | null, tries: number) => {
      requestAnimationFrame(() => {
        const distance = distanceOf(key);
        if (distance === null || travel.current.running) return;
        scrollBy(distance);
        if (tries > 0) settle(key, tries - 1);
      });
    },
    [distanceOf, scrollBy],
  );

  /** Each step starts from where the ayah really is (`_onTravel`, lines 339‑346). */
  const onTravel = useCallback(
    (key: number) => {
      const t = travel.current;
      const distance = distanceOf(key);
      if (distance === null) {
        t.running = false;
        return;
      }
      const progress = Math.min(1, (performance.now() - t.started) / MOTION.slow);
      const left = 1 - easeInOutCubic(progress);
      const shift = distance - t.at;
      t.at = distance - scrollBy(distance + shift - t.from * left);
      if (progress >= 1) {
        t.running = false;
        settle(key, 4);
        return;
      }
      t.frame = requestAnimationFrame(() => onTravel(key));
    },
    [distanceOf, scrollBy, settle],
  );

  /** `_openAyah` (lines 365‑374) */
  const openAyah = useCallback(
    (key: number) => {
      cancelAnimationFrame(travel.current.frame);
      travel.current.running = false;
      const distance = distanceOf(key);
      setOpen(key);
      if (distance === null) {
        // Too far away to be laid out: after it is, take it to the top (`_jumpTo`).
        settle(key, 4);
        return;
      }
      const t = travel.current;
      t.from = t.at = distance;
      t.started = performance.now();
      t.running = true;
      t.frame = requestAnimationFrame(() => onTravel(key));
    },
    [distanceOf, onTravel, settle],
  );

  const onTap = (key: number) => (open === key ? setOpen(null) : openAyah(key));

  useLayoutEffect(() => {
    const start = ayahs.findIndex((a) => keyOf(a) === startKey);
    if (start > 0) settle(startKey, 4);
    return () => cancelAnimationFrame(travel.current.frame);
    // Only when the list is (re)built, as `initState` does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The finger decides; and the first ayah on the screen names the surah (`_onScroll`, lines 379‑391). */
  const onScroll = () => {
    if (travel.current.running && fingerDown.current) {
      cancelAnimationFrame(travel.current.frame);
      travel.current.running = false;
    }
    const list = listRef.current;
    if (!list) return;
    const top = list.getBoundingClientRect().top;
    for (let i = ayahs.length - 1; i >= 0; i--) {
      const tile = tileRefs.current.get(keyOf(ayahs[i]));
      if (tile && tile.getBoundingClientRect().bottom > top) {
        setShown(i);
        break;
      }
    }
  };

  const count = ayahs.length;
  const firstShown = Math.min(Math.max(shown, 0), count - 1);
  const openIndex = ayahs.findIndex((a) => keyOf(a) === open);
  const at = openIndex < 0 ? firstShown : openIndex;

  /** `_buildBar` (lines 401‑438): the surah on the screen, and the way to the ayah before and after. */
  const step = (Icon: typeof ChevronUp, label: string, to: number, testId: string) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={to < 0 || to >= count}
      data-testid={testId}
      onClick={() => openAyah(keyOf(ayahs[to]))}
      className="inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors enabled:hover:bg-white/10"
      style={{ color: to < 0 || to >= count ? mutedAlpha(0.4) : COLOR.text }}
    >
      <Icon className="h-6 w-6" />
    </button>
  );

  const surahNameOf = (i: number) => (
    <div key={`name-${i}`} className="min-w-0 truncate text-[14.5px] font-semibold leading-[1.25] text-white">
      {surahName(ayahs[i][0].word.surah)}
    </div>
  );

  return (
    <>
      <div className="flex shrink-0 items-center pb-0.5 ps-[22px] pe-3.5">
        {surahNameOf(firstShown)}
        {count > 1 && (
          <>
            <span className="text-[13px] font-semibold" style={{ color: COLOR.textSecondary }} data-testid="mistakes-position">
              {toArabicDigits(`${at + 1} / ${count}`)}
            </span>
            <span className="w-1.5" />
            {step(ChevronUp, AR.previousSurah, at - 1, 'mistakes-prev')}
            {step(ChevronDown, AR.nextSurah, at + 1, 'mistakes-next')}
          </>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          className="correction-list h-full overflow-y-auto overscroll-contain px-3 pb-3"
          onScroll={onScroll}
          onPointerDown={() => {
            fingerDown.current = true;
          }}
          onPointerUp={() => {
            fingerDown.current = false;
          }}
          onPointerCancel={() => {
            fingerDown.current = false;
          }}
          data-testid="mistakes-list"
        >
          {ayahs.map((ayah, i) => (
            <div key={keyOf(ayah)} className="flex flex-col">
              {i > 0 && ayahs[i - 1][0].word.surah !== ayah[0].word.surah ? (
                <div className="px-2.5 pt-4 pb-1">{surahNameOf(i)}</div>
              ) : i > 0 ? (
                // The open ayah has its own edge (`UiDivider(indent: 48, endIndent: 10)`).
                <div
                  className="h-px"
                  style={{
                    marginInlineStart: 48,
                    marginInlineEnd: 10,
                    backgroundColor: HAIRLINE,
                    opacity: open === keyOf(ayah) || open === keyOf(ayahs[i - 1]) ? 0 : 1,
                  }}
                />
              ) : null}
              <AyahTile
                mistakes={ayah}
                id={keyOf(ayah)}
                open={open}
                isStart={keyOf(ayah) === startKey}
                onTap={onTap}
                onRecite={onRecite}
                onShowNotes={onShowNotes}
                ref={(el) => {
                  if (el) tileRefs.current.set(keyOf(ayah), el);
                  else tileRefs.current.delete(keyOf(ayah));
                }}
              />
            </div>
          ))}
        </div>
        {/* Drawn over the ayahs: fading the list itself would cost a layer in every frame. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-2" style={{ background: `linear-gradient(to bottom, ${COLOR.sheet}, transparent)` }} />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5" style={{ background: `linear-gradient(to top, ${COLOR.sheet}, transparent)` }} />
      </div>
    </>
  );
}

interface AyahTileProps {
  mistakes: Mistake[];
  id: number;
  open: number | null;
  isStart: boolean;
  onTap: (key: number) => void;
  onRecite: (surah: number, ayah: number) => void;
  onShowNotes: (mistake: Mistake) => void;
}

/**
 * One ayah: its number, its words with the wrong ones coloured, and when open what was wrong
 * (`_AyahTile`, lines 552‑754). Only the open one is a card; the others rest on the sheet.
 */
function AyahTile({ mistakes, id, open, isStart, onTap, onRecite, onShowNotes, ref }: AyahTileProps & { ref?: Ref<HTMLDivElement> }) {
  const isOpen = open === id;
  const { surah, ayah } = mistakes[0].word;
  const words = useAyahWords(surah, ayah);
  /** The colours of the words that went wrong, by printed position. */
  const inks = new Map<number, string>();
  let first: number | null = null;
  let last: number | null = null;
  if (words) {
    for (const m of mistakes) {
      const index = appIndexOfEngineWord(surah, ayah, m.word.wordInAyah, words.length);
      if (index === null) continue;
      inks.set(index, inkOf(m.word.verdict));
      if (first === null) first = index;
      last = index;
    }
  }
  const inksList = Array.from(inks.values());
  // A wrong word matters more than its tajweed.
  const ink = inksList.includes(COLOR.red) ? COLOR.red : (inksList[0] ?? COLOR.textSecondary);

  /** What opens below the ayah: made when it opens, kept until it has closed. */
  const [details, setDetails] = useState<ReactNode | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const [contentHeight, setContentHeight] = useState(0);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const update = () => setContentHeight(el.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [details]);

  useEffect(() => {
    setHeight(isOpen ? contentHeight : 0);
  }, [isOpen, contentHeight]);

  /** Words next to each other with the same reason share a row (`_rows`, lines 606‑620). */
  const rows = (): Mistake[][] => {
    const out: Mistake[][] = [];
    for (const mistake of mistakes) {
      const lastRow = out[out.length - 1];
      const lastMistake = lastRow?.[lastRow.length - 1];
      if (lastMistake && mistake.word.wordInAyah === lastMistake.word.wordInAyah + 1 && mistake.times === lastMistake.times && mistake.isLike(lastMistake.word)) {
        lastRow.push(mistake);
      } else {
        out.push([mistake]);
      }
    }
    return out;
  };

  /** `_buildDetails` (lines 622‑649) */
  const buildDetails = (): ReactNode => (
    <div className="flex flex-col">
      <div className="mx-3.5 h-px" style={{ backgroundColor: HAIRLINE }} />
      <div className="h-1" />
      {rows().map((row, i) => (
        <MistakeRow key={`${row[0].word.wordInAyah}-${i}`} mistakes={row} onShowNotes={onShowNotes} />
      ))}
      <div className="px-3 pt-1.5 pb-3">
        <button
          type="button"
          data-testid="mistake-recite-again"
          onClick={() => onRecite(surah, ayah)}
          className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] border-0 text-[13px] font-semibold transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'rgba(255, 255, 255, 0.12)', color: COLOR.primary }}
        >
          <Mic className="h-[17px] w-[17px]" />
          {AR.mistakeReciteAgain}
        </button>
      </div>
    </div>
  );

  useLayoutEffect(() => {
    if (isOpen) setDetails(buildDetails());
    // The log changes while the card is open; the rows follow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mistakes]);

  return (
    <div
      ref={ref}
      data-testid="mistake-ayah"
      data-open={isOpen ? 'true' : 'false'}
      data-surah={surah}
      data-ayah={ayah}
      className="flex flex-col"
      style={{
        marginBlock: isOpen ? 9 : 0,
        backgroundColor: isOpen ? COLOR.card : 'transparent',
        border: `1px solid ${isOpen ? COLOR.line : 'transparent'}`,
        borderRadius: RADIUS.card,
        transition: `margin ${MOTION.normal}ms ${MOTION.curve}, background-color ${MOTION.normal}ms ${MOTION.curve}, border-color ${MOTION.normal}ms ${MOTION.curve}`,
      }}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => onTap(id)}
        className="flex w-full cursor-pointer items-start rounded-[16px] border-0 bg-transparent p-0 text-start"
        style={{ paddingInlineStart: 9, paddingInlineEnd: 7, paddingBlock: 8 }}
      >
        <AyahNumber text={toArabicDigits(ayah)} ink={ink} isStart={isStart} />
        <span className="w-2.5 shrink-0" />
        {/* The other words stay quiet, so that the eye goes to these. */}
        <span className="mushaf-qpc-text min-w-0 flex-1 text-[15px]">
          <QuranWordsText
            surah={surah}
            ayah={ayah}
            size={15}
            minSize={13}
            maxLines={4}
            color={COLOR.textSecondary}
            colorOf={(word) => inks.get(word)}
            focus={first !== null && last !== null ? [first, last] : undefined}
          />
        </span>
        <span className="w-1 shrink-0" />
        <span className="pt-1" style={{ transform: `rotate(${isOpen ? 180 : 0}deg)`, transition: `transform ${MOTION.normal}ms ${MOTION.curve}` }}>
          <ChevronDown className="h-[18px] w-[18px]" style={{ color: COLOR.muted }} />
        </span>
      </button>
      {/* `TweenAnimationBuilder` on `heightFactor` (lines 734‑748). */}
      <div
        className="overflow-hidden"
        style={{ height, transition: `height ${MOTION.normal}ms ${EASE_IN_OUT_CUBIC}` }}
        onTransitionEnd={(e) => {
          if (e.propertyName === 'height' && !isOpen) setDetails(null);
        }}
        data-testid="mistake-ayah-details"
      >
        <div ref={content}>{details}</div>
      </div>
    </div>
  );
}

/** The number of an ayah in the color of what went wrong there; with a ring where the reader is (`_AyahNumber`, lines 758‑782). */
function AyahNumber({ text, ink, isStart }: { text: string; ink: string; isStart: boolean }) {
  return (
    <div
      className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold leading-[1.1]"
      style={{ backgroundColor: tintOf(ink), color: ink, border: isStart ? `1.4px solid ${ink}` : 'none' }}
    >
      {text}
    </div>
  );
}

/** One word, or a few in a row: what was wrong, and how often (`_MistakeRow`, lines 785‑872). */
function MistakeRow({ mistakes, onShowNotes }: { mistakes: Mistake[]; onShowNotes: (mistake: Mistake) => void }) {
  const { word, times, errors } = mistakes[0];
  const { surah, ayah } = word;
  const words = useAyahWords(surah, ayah);
  const start = words ? (appIndexOfEngineWord(surah, ayah, word.wordInAyah, words.length) ?? 0) : 0;

  /** `_reason` (lines 790‑803) */
  const reason = (): string => {
    if (word.verdict === 'tajweedWarning') {
      const names = new Set(errors.map((error) => errorNameOf(error)));
      return names.size === 0 ? AR.noteTajweed : Array.from(names).join(' · ');
    }
    switch (word.skipReason) {
      case 'skipped':
        return AR.mistakeSkipped;
      case 'mismatch':
        return AR.mistakeMisread;
      default:
        return AR.mistakeUnclear;
    }
  };

  const tappable = errors.length > 0;
  return (
    <button
      type="button"
      disabled={!tappable}
      onClick={() => tappable && onShowNotes(mistakes[0])}
      className="flex w-full items-center border-0 bg-transparent p-0 text-start disabled:cursor-default"
      style={{ paddingInlineStart: 14, paddingInlineEnd: 12, paddingBlock: 3 }}
      data-testid="mistake-row"
    >
      <span className="mushaf-qpc-text min-w-0 flex-[4] basis-0 text-[15px]" style={{ color: inkOf(word.verdict) }}>
        <QuranWordsText surah={surah} ayah={ayah} start={start} count={mistakes.length} size={15} minSize={13} maxLines={2} color={inkOf(word.verdict)} align="right" focus={[0, 0]} />
      </span>
      <span className="w-3 shrink-0" />
      <span className="flex min-w-0 flex-[6] basis-0 items-center">
        <span className="min-w-0 flex-1 text-[12.5px] leading-[1.3] text-white">{reason()}</span>
        {times > 1 && (
          <>
            <span className="w-2 shrink-0" />
            <span className="shrink-0 text-[12.5px] font-semibold" style={{ color: COLOR.textSecondary }}>
              {toArabicDigits(`×${times}`)}
            </span>
          </>
        )}
        {errors.length > 0 && (
          <>
            <span className="w-1.5 shrink-0" />
            {/* Material's directional chevron mirrors itself in Arabic: it points back, to the left. */}
            <ChevronLeft className="h-5 w-5 shrink-0" style={{ color: mutedAlpha(0.75) }} />
          </>
        )}
      </span>
    </button>
  );
}
