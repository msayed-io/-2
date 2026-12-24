import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  RotateCcw,
  SkipForward,
  X,
  XCircle,
} from 'lucide-react';
import type { AyahVerse, ChapterMeta } from '../data/quranLoader';
import { WordStatus, type WordEvaluation, type WordProgress } from '../engine';
import type { ActiveWordCursor } from '../hooks/useQuranTracking';
import {
  computeCapsuleTransitionMs,
  formatReciterErrorAr,
  toArabicIndic,
} from '../utils/arabicLabels';
import { clampWordIndexForAyah } from '../utils/trackingLifecycle';
import { tokenizeUthmaniAyah } from '../utils/uthmaniText';

interface CapsuleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MushafCapsuleStageProps {
  chapter: ChapterMeta | null;
  verses: AyahVerse[];
  versesLoading: boolean;
  selectedAyah: number;
  totalVersesCount: number;
  listening: boolean;
  activeWord: ActiveWordCursor;
  wordProgress: WordProgress | null;
  evaluationsByKey: Record<string, WordEvaluation>;
  completedAyahs: ReadonlySet<number>;
  hasPostTakeEvaluations: boolean;
  disclaimerAr: string;
  hifdhMode: boolean;
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  hiddenAnchorAyahs: ReadonlySet<number>;
  pausePromptWordKey: string | null;
  onSelectAyah: (ayah: number) => void;
  onSelectManualWord: (ayah: number, wordIndex: number) => void;
  onPeekWord: (wordKey: string) => void;
  onToggleAnchorHidden: (ayah: number) => void;
  onSkipToNextAyah: (nextAyah: number) => void;
  onRetryFromWord: (ayah: number, wordIndex: number) => void;
  onOpenRules: () => void;
}

const BISMILLAH_UTHMANI = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ';

function AyahMarker({ number, completed }: { number: number; completed?: boolean }) {
  return (
    <span
      className={`mx-1.5 inline-flex items-center justify-center align-middle transition-colors ${
        completed ? 'text-[#14533B] dark:text-[#6EE7B7]' : 'text-[#5C5549] dark:text-white/65'
      }`}
      aria-label={`آية ${number}${completed ? ' — مكتملة' : ''}`}
    >
      <svg
        width="28"
        height="28"
        viewBox="0 0 36 36"
        className="inline-block"
        aria-hidden="true"
      >
        <circle
          cx="18"
          cy="18"
          r="14.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
        />
        <circle
          cx="18"
          cy="18"
          r="11.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="0.65"
          strokeDasharray="1.5 2"
        />
        <text
          x="18"
          y="22.5"
          textAnchor="middle"
          fontSize="12.5"
          fontFamily="IBM Plex Sans Arabic, sans-serif"
          fontWeight="600"
          fill="currentColor"
        >
          {toArabicIndic(number)}
        </text>
      </svg>
    </span>
  );
}

export function MushafCapsuleStage({
  chapter,
  verses,
  versesLoading,
  selectedAyah,
  totalVersesCount,
  listening,
  activeWord,
  wordProgress,
  evaluationsByKey,
  completedAyahs,
  hasPostTakeEvaluations,
  disclaimerAr,
  hifdhMode,
  revealedKeys,
  hintedKeys,
  hiddenAnchorAyahs,
  pausePromptWordKey,
  onSelectAyah,
  onSelectManualWord,
  onPeekWord,
  onToggleAnchorHidden,
  onSkipToNextAyah,
  onRetryFromWord,
  onOpenRules,
}: MushafCapsuleStageProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevRectRef = useRef<CapsuleRect | null>(null);
  const lastScrolledWordRef = useRef<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef<boolean>(false);

  const [capsuleRect, setCapsuleRect] = useState<CapsuleRect | null>(null);
  const [ghostRect, setGhostRect] = useState<CapsuleRect | null>(null);
  const [activePopoverKey, setActivePopoverKey] = useState<string | null>(null);

  const tokenizedVerses = useMemo(() => {
    return verses.map((v) => ({
      verse: v,
      parsed: tokenizeUthmaniAyah(v.text),
    }));
  }, [verses]);

  const wordCountByAyah = useMemo(() => {
    const map = new Map<number, number>();
    for (const { verse, parsed } of tokenizedVerses) {
      map.set(verse.ayah, parsed.phoneticWordCount);
    }
    return map;
  }, [tokenizedVerses]);

  const activeWordKey = useMemo(() => {
    if (
      wordProgress &&
      chapter?.id === wordProgress.surah &&
      wordCountByAyah.has(wordProgress.ayah)
    ) {
      const clamped = clampWordIndexForAyah(
        wordProgress.wordIndex,
        wordCountByAyah.get(wordProgress.ayah) ?? 0,
      );
      return `${wordProgress.ayah}:${clamped}`;
    }
    if (
      chapter?.id === activeWord.surah &&
      wordCountByAyah.has(activeWord.ayah)
    ) {
      const clamped = clampWordIndexForAyah(
        activeWord.wordIndex,
        wordCountByAyah.get(activeWord.ayah) ?? 0,
      );
      return `${activeWord.ayah}:${clamped}`;
    }
    const fallbackAyah = wordCountByAyah.has(selectedAyah)
      ? selectedAyah
      : verses[0]?.ayah;
    return fallbackAyah !== undefined ? `${fallbackAyah}:0` : null;
  }, [activeWord, chapter?.id, selectedAyah, verses, wordCountByAyah, wordProgress]);

  const subwordProgress = wordProgress
    ? Math.max(0.08, Math.min(1, wordProgress.progress))
    : listening
      ? 0.14
      : 1;

  const transitionMs = wordProgress
    ? computeCapsuleTransitionMs(wordProgress.startMs, wordProgress.endMs)
    : 115;

  const updateCapsulePosition = useMemo(() => {
    return () => {
      const sheet = sheetRef.current;
      if (!sheet || !activeWordKey) {
        setCapsuleRect(null);
        return;
      }
      const targetEl = wordRefs.current.get(activeWordKey);
      if (!targetEl) {
        setCapsuleRect(null);
        return;
      }

      const sheetBox = sheet.getBoundingClientRect();
      const wordBox = targetEl.getBoundingClientRect();
      if (wordBox.width === 0 || wordBox.height === 0) return;

      const padX = 10;
      const padY = 4;
      const fontSizePx = Number.parseFloat(window.getComputedStyle(targetEl).fontSize) || 34;
      const maxPillH = Math.round(fontSizePx * 1.56);
      const rawH = Math.min(wordBox.height + padY * 2, maxPillH);
      const rawW = Math.max(wordBox.width + padX * 2, rawH * 1.15);
      const centerX = wordBox.left - sheetBox.left + sheet.scrollLeft + wordBox.width / 2;
      const centerY = wordBox.top - sheetBox.top + sheet.scrollTop + wordBox.height / 2;

      const next: CapsuleRect = {
        x: Math.round((centerX - rawW / 2) * 10) / 10,
        y: Math.round((centerY - rawH / 2) * 10) / 10,
        w: Math.round(rawW * 10) / 10,
        h: Math.round(rawH * 10) / 10,
      };

      const prev = prevRectRef.current;
      if (prev && Math.abs(next.y - prev.y) > prev.h * 0.55) {
        setGhostRect(prev);
        window.setTimeout(() => {
          setGhostRect(null);
        }, 220);
      }

      prevRectRef.current = next;
      setCapsuleRect(next);

      if (listening && lastScrolledWordRef.current !== activeWordKey) {
        lastScrolledWordRef.current = activeWordKey;
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    };
  }, [activeWordKey, listening]);

  useLayoutEffect(() => {
    updateCapsulePosition();
  }, [updateCapsulePosition, tokenizedVerses, hifdhMode]);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const ro = new ResizeObserver(() => {
      updateCapsulePosition();
    });
    ro.observe(sheet);
    let active = true;
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (active) updateCapsulePosition();
      });
    }
    return () => {
      active = false;
      ro.disconnect();
    };
  }, [updateCapsulePosition]);

  useEffect(() => {
    if (listening) setActivePopoverKey(null);
  }, [listening]);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const activeEvaluation = activePopoverKey ? evaluationsByKey[activePopoverKey] : null;

  return (
    <div
      ref={sheetRef}
      data-testid="mushaf-sheet"
      className="no-scrollbar relative mx-auto h-full w-full overflow-y-auto px-5 pt-20 pb-36 sm:px-10 sm:pt-22 sm:pb-40"
    >
      {/* Ghost Capsule Trail on Line Wrap */}
      {ghostRect && (
        <div
          aria-hidden="true"
          className="ayah-capsule-ghost opacity-0"
          style={{
            width: `${ghostRect.w}px`,
            height: `${ghostRect.h}px`,
            transform: `translate3d(${ghostRect.x}px, ${ghostRect.y}px, 0) scale(0.94)`,
          }}
        />
      )}

      {/* Smooth Floating Word-Tracking Capsule synced to onWordChange + onWordProgress */}
      {capsuleRect && (
        <div
          data-testid="ayah-glass-capsule"
          data-active-word={activeWordKey ?? ''}
          aria-hidden="true"
          className="ayah-capsule-glass"
          style={{
            width: `${capsuleRect.w}px`,
            height: `${capsuleRect.h}px`,
            transform: `translate3d(${capsuleRect.x}px, ${capsuleRect.y}px, 0)`,
            transitionDuration: `${transitionMs}ms`,
            opacity: listening || wordProgress ? 1 : 0.65,
          }}
        >
          <div
            className="ayah-capsule-fill"
            style={{
              transform: `scaleX(${subwordProgress})`,
              transitionDuration: `${transitionMs}ms`,
            }}
          />
        </div>
      )}

      <div className="relative z-10 mx-auto max-w-[44rem]">
        {/* Authentic Minimal Calligraphic Surah Banner */}
        {chapter && (
          <div className="mb-5 text-center">
            <div className="inline-flex items-center justify-center gap-4 border-y border-black/10 px-8 py-2 dark:border-white/12">
              <span className="h-1 w-1 rounded-full bg-[#8C5A2B]/40 dark:bg-white/35" />
              <h2 className="font-uthmani text-2xl text-[#141413] sm:text-3xl dark:text-[#F5F2EA]">
                سورة {chapter.nameArabic}
              </h2>
              <span className="h-1 w-1 rounded-full bg-[#8C5A2B]/40 dark:bg-white/35" />
            </div>
          </div>
        )}

        {/* Bismillah centered beneath banner */}
        {chapter?.bismillahPre && (
          <div className="font-uthmani mb-7 text-center text-[1.75rem] text-[#141413]/90 sm:text-[2.1rem] dark:text-[#F5F2EA]/92">
            {BISMILLAH_UTHMANI}
          </div>
        )}

        {versesLoading ? (
          <div className="py-24 text-center text-sm text-[#6B655B] dark:text-white/55">
            جارٍ فتح صفحة المصحف...
          </div>
        ) : (
          <div
            dir="rtl"
            className="font-uthmani text-center text-[1.68rem] leading-[2.45] text-[#141413] sm:text-[2.45rem] sm:leading-[2.85] dark:text-[#F5F2EA]"
          >
            {tokenizedVerses.map(({ verse, parsed }) => {
              const lastIdx = parsed.tokens.length - 1;
              const isAyahCompleted = completedAyahs.has(verse.ayah);

              const renderToken = (tok: (typeof parsed.tokens)[number], tIdx: number) => {
                if (tok.kind === 'ornament' || tok.wordIndex === null) {
                  return (
                    <span
                      key={`${verse.key}-orn-${tIdx}`}
                      className="mx-1 select-none text-[#8C5A2B] dark:text-white/60"
                    >
                      {tok.text}{' '}
                    </span>
                  );
                }

                const wKey = `${verse.ayah}:${tok.wordIndex}`;
                const ev = evaluationsByKey[wKey];
                const evalStatus = ev?.status;

                const isFirstWordAnchor = tok.wordIndex === 0;
                const isHinted = hintedKeys.has(wKey);
                const isRevealedByEngine =
                  revealedKeys.has(wKey) ||
                  (evalStatus !== undefined && evalStatus !== WordStatus.Unread);
                const isMasked =
                  hifdhMode &&
                  !isRevealedByEngine &&
                  !isHinted &&
                  (!isFirstWordAnchor || hiddenAnchorAyahs.has(verse.ayah));

                const isPausePrompt = hifdhMode && isMasked && pausePromptWordKey === wKey;

                let toneClass = 'hover:bg-black/5 dark:hover:bg-white/8';
                if (isMasked) {
                  toneClass = isPausePrompt
                    ? 'hifdh-mask-pill hifdh-pause-prompt'
                    : 'hifdh-mask-pill';
                } else if (isHinted && (!ev || ev.status === WordStatus.Green || ev.status === WordStatus.Neutral)) {
                  toneClass =
                    'rounded-md text-[#1D4ED8] underline decoration-[#3B82F6]/60 decoration-2 underline-offset-[10px] dark:text-[#93C5FD] dark:decoration-[#60A5FA]/70';
                } else if (evalStatus === WordStatus.Green) {
                  toneClass =
                    'text-[#14533B] dark:text-[#86EFAC] hover:bg-[#10B981]/10';
                } else if (evalStatus === WordStatus.Yellow) {
                  toneClass =
                    'rounded-md bg-[#F59E0B]/16 text-[#92400E] underline decoration-[#D97706] decoration-wavy decoration-2 underline-offset-[10px] dark:bg-[#F59E0B]/20 dark:text-[#FCD34D] dark:decoration-[#FBBF24]';
                } else if (evalStatus === WordStatus.Red) {
                  toneClass =
                    'rounded-md bg-[#EF4444]/14 text-[#991B1B] underline decoration-[#DC2626] decoration-2 underline-offset-[10px] dark:bg-[#EF4444]/22 dark:text-[#FCA5A5] dark:decoration-[#F87171]';
                } else if (evalStatus === WordStatus.Neutral) {
                  toneClass =
                    'text-[#4A463E] dark:text-white/85 hover:bg-black/5 dark:hover:bg-white/8';
                }

                return (
                  <span key={wKey} className="inline">
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) wordRefs.current.set(wKey, el);
                        else wordRefs.current.delete(wKey);
                      }}
                      data-word-key={wKey}
                      data-masked={isMasked ? 'true' : 'false'}
                      data-hinted={isHinted ? 'true' : 'false'}
                      data-word-status={evalStatus ?? WordStatus.Unread}
                      data-pause-prompt={isPausePrompt ? 'true' : 'false'}
                      onPointerDown={() => {
                        if (!hifdhMode || !isFirstWordAnchor) return;
                        longPressFiredRef.current = false;
                        cancelLongPress();
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressFiredRef.current = true;
                          onToggleAnchorHidden(verse.ayah);
                        }, 500);
                      }}
                      onPointerUp={cancelLongPress}
                      onPointerLeave={cancelLongPress}
                      onPointerCancel={cancelLongPress}
                      onClick={() => {
                        if (longPressFiredRef.current) {
                          longPressFiredRef.current = false;
                          return;
                        }
                        if (isMasked) {
                          onPeekWord(wKey);
                          return;
                        }
                        if (ev && ev.status !== WordStatus.Unread) {
                          setActivePopoverKey((prev) => (prev === wKey ? null : wKey));
                          return;
                        }
                        onSelectAyah(verse.ayah);
                        onSelectManualWord(verse.ayah, tok.wordIndex!);
                      }}
                      aria-label={
                        isMasked
                          ? `كلمة مخفية — اضغط لإظهار التلميح (آية ${verse.ayah})`
                          : isHinted
                            ? `${tok.text} — كُشفت عبر تلميح`
                            : evalStatus === WordStatus.Green
                              ? `${tok.text} — صحيحة`
                              : evalStatus === WordStatus.Yellow
                                ? `${tok.text} — تنبيه تجويد`
                                : evalStatus === WordStatus.Red
                                  ? `${tok.text} — خطأ نطق أو موضع للمراجعة`
                                  : evalStatus === WordStatus.Neutral
                                    ? `${tok.text} — نُطقت`
                                    : `${tok.text} — الآية ${verse.ayah}`
                      }
                      className={`relative inline-block cursor-pointer rounded-md px-1.5 py-0.5 align-baseline font-inherit leading-[1.36] transition-colors focus-visible:outline-2 focus-visible:outline-[#63b3ff] ${toneClass}`}
                    >
                      <span
                        className={`transition-opacity duration-150 ease-out ${
                          isMasked ? 'select-none opacity-0' : 'opacity-100'
                        }`}
                      >
                        {tok.text}
                      </span>
                    </button>{' '}
                  </span>
                );
              };

              return (
                <span
                  key={verse.key}
                  data-ayah-number={verse.ayah}
                  data-completed={isAyahCompleted ? 'true' : 'false'}
                  className="inline"
                >
                  {parsed.tokens.slice(0, Math.max(0, lastIdx)).map((tok, tIdx) => renderToken(tok, tIdx))}
                  {lastIdx >= 0 ? (
                    <span className="whitespace-nowrap">
                      {renderToken(parsed.tokens[lastIdx], lastIdx)}
                      <AyahMarker number={verse.ayah} completed={isAyahCompleted} />
                    </span>
                  ) : (
                    <AyahMarker number={verse.ayah} completed={isAyahCompleted} />
                  )}{' '}
                </span>
              );
            })}
          </div>
        )}

        <div className="mt-10 space-y-1.5 text-center">
          <p className="text-[11px] text-[#6B655B]/75 dark:text-white/35">
            الرسم العثماني: مجمع الملك فهد لطباعة المصحف الشريف (حفص عن عاصم · الإصدار ١٨)
          </p>
          {hasPostTakeEvaluations && (
            <p
              data-testid="tajweed-disclaimer"
              className="text-[11px] font-medium text-[#6B655B] dark:text-white/50"
            >
              {disclaimerAr}
            </p>
          )}
        </div>
      </div>

      {/* Clickable Educational Feedback Popover */}
      {activeEvaluation && activePopoverKey && (
        <div
          role="dialog"
          aria-label="تفاصيل تقييم الكلمة"
          className="fixed inset-x-4 bottom-24 z-30 mx-auto max-w-md rounded-2xl border border-black/10 bg-[#FAF7F2] p-4 text-[#141413] shadow-2xl dark:border-white/14 dark:bg-[#141416] dark:text-[#F5F2EA]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              {activeEvaluation.status === WordStatus.Green && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" />
              )}
              {activeEvaluation.status === WordStatus.Yellow && (
                <AlertTriangle className="h-5 w-5 shrink-0 text-[#F59E0B]" />
              )}
              {activeEvaluation.status === WordStatus.Red && (
                <XCircle className="h-5 w-5 shrink-0 text-[#EF4444]" />
              )}
              <div>
                <h3 className="text-sm font-bold">
                  {activeEvaluation.status === WordStatus.Green
                    ? 'قراءة صحيحة'
                    : activeEvaluation.status === WordStatus.Yellow
                      ? 'تنبيه تجويد (آلي)'
                      : activeEvaluation.status === WordStatus.Red
                        ? 'موضع للمراجعة أو التخطي'
                        : 'كلمة مسموعة'}
                </h3>
                <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                  الآية {toArabicIndic(activeEvaluation.ayah)} · الكلمة{' '}
                  {toArabicIndic(activeEvaluation.wordIndex + 1)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActivePopoverKey(null)}
              aria-label="إغلاق تفاصيل الكلمة"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#6B655B] hover:bg-black/6 dark:text-white/60 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {activeEvaluation.errors.length > 0 ? (
            <ul className="mt-2.5 space-y-1.5">
              {activeEvaluation.errors.map((err, idx) => {
                const formatted = formatReciterErrorAr(err);
                return (
                  <li
                    key={idx}
                    className="rounded-xl bg-black/4 px-3 py-2 text-xs leading-relaxed dark:bg-white/6"
                  >
                    <div className="font-semibold">{formatted.titleAr}</div>
                    <p className="mt-0.5 text-[#4A463E] dark:text-white/70">
                      {formatted.detailAr}
                    </p>
                    {formatted.hasRuleCitation && (
                      <button
                        type="button"
                        onClick={onOpenRules}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] underline dark:text-[#93C5FD]"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>موضع القاعدة في كتب التجويد</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[#4A463E] dark:text-white/70">
              لم تُسجَّل تنبيهات تجويد أو نطق في هذه الكلمة ضمن مستوى الدقة المحدد.
            </p>
          )}

          <p className="mt-2.5 text-[10px] leading-snug text-[#6B655B] dark:text-white/45">
            {disclaimerAr}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActivePopoverKey(null);
                onRetryFromWord(activeEvaluation.ayah, activeEvaluation.wordIndex);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#141416] px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-[#141416]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>إعادة من الآية</span>
            </button>
            {activeEvaluation.ayah < totalVersesCount && (
              <button
                type="button"
                onClick={() => {
                  setActivePopoverKey(null);
                  onSkipToNextAyah(activeEvaluation.ayah + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3.5 py-1.5 text-xs font-medium text-[#4A463E] dark:border-white/15 dark:text-white/80"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>الآية {toArabicIndic(activeEvaluation.ayah + 1)}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
