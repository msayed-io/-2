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
import type { AyahVerse } from '../data/quranLoader';
import { toArabicIndic } from '../engine/labelsAr';
import { tokenizeUthmaniAyah } from '../engine/liveAligner';
import type { WordFeedbackItem } from '../engine/wordFeedback';
import type { LiveTrackingSnapshot } from '../hooks/useTajweedSession';

interface CapsuleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MushafCapsuleStageProps {
  verses: AyahVerse[];
  versesLoading: boolean;
  showAllSurah: boolean;
  bismillahPre: boolean;
  selectedAyah: number;
  totalVersesCount: number;
  listening: boolean;
  tracking: LiveTrackingSnapshot | null;
  wordFeedbackByKey: Record<string, WordFeedbackItem>;
  onSelectAyah: (ayah: number) => void;
  onSelectManualWord: (ayah: number, wordIndex: number) => void;
  onSkipToNextAyah: (nextAyah: number) => void;
  onRetryFromWord: (ayah: number, wordIndex: number) => void;
  onOpenRules: () => void;
}

const BISMILLAH_UTHMANI = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ';

function AyahMarker({ number }: { number: number }) {
  return (
    <span
      className="mx-1.5 inline-flex items-center justify-center align-middle text-[#8C5A2B]"
      aria-label={`آية ${number}`}
    >
      <svg
        width="30"
        height="30"
        viewBox="0 0 36 36"
        className="inline-block"
        aria-hidden="true"
      >
        <path
          d="M18 2l3.8 4.4 5.8-.7.7 5.8L33 15.3 29.7 20l1.9 5.5-5.5 1.9L23.3 32 18 29.5 12.7 32l-2.8-4.6-5.5-1.9L6.3 20 3 15.3l4.7-3.8.7-5.8 5.8.7L18 2z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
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
  verses,
  versesLoading,
  showAllSurah,
  bismillahPre,
  selectedAyah,
  totalVersesCount,
  listening,
  tracking,
  wordFeedbackByKey,
  onSelectAyah,
  onSelectManualWord,
  onSkipToNextAyah,
  onRetryFromWord,
  onOpenRules,
}: MushafCapsuleStageProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevRectRef = useRef<CapsuleRect | null>(null);
  const lastScrolledLineRef = useRef<number | null>(null);

  const [capsuleRect, setCapsuleRect] = useState<CapsuleRect | null>(null);
  const [ghostRect, setGhostRect] = useState<CapsuleRect | null>(null);
  const [activePopoverKey, setActivePopoverKey] = useState<string | null>(null);

  const visibleVerses = useMemo(() => {
    if (showAllSurah) return verses;
    const single = verses.find((v) => v.ayah === selectedAyah) ?? verses[0];
    return single ? [single] : [];
  }, [selectedAyah, showAllSurah, verses]);

  const tokenizedVerses = useMemo(() => {
    return visibleVerses.map((v) => ({
      verse: v,
      parsed: tokenizeUthmaniAyah(v.text),
    }));
  }, [visibleVerses]);

  // Active word key is driven by streaming aligner while listening, or defaults to first word of selectedAyah
  const activeWordKey = useMemo(() => {
    if (tracking?.activeWordKey && visibleVerses.some((v) => v.ayah === tracking.activeAyah)) {
      return tracking.activeWordKey;
    }
    const fallbackAyah = visibleVerses.some((v) => v.ayah === selectedAyah)
      ? selectedAyah
      : visibleVerses[0]?.ayah;
    return fallbackAyah !== undefined ? `${fallbackAyah}:0` : null;
  }, [selectedAyah, tracking, visibleVerses]);

  const subwordProgress = tracking?.subwordProgress ?? (listening ? 0.14 : 1);
  const skippedSet = useMemo(() => new Set(tracking?.skippedWordKeys ?? []), [tracking]);

  // Compute precise floating capsule rectangle relative to the Mushaf sheet container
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

      const padX = 11;
      const padY = 4;
      const fontSizePx = Number.parseFloat(window.getComputedStyle(targetEl).fontSize) || 36;
      const maxPillH = Math.round(fontSizePx * 1.62);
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
      // Spawn smooth ghost-pill fade when wrapping across lines (matches HTML reference `gh`)
      if (prev && Math.abs(next.y - prev.y) > prev.h * 0.55) {
        setGhostRect(prev);
        window.setTimeout(() => {
          setGhostRect(null);
        }, 220);
      }

      prevRectRef.current = next;
      setCapsuleRect(next);

      // Auto-center active word on screen when line changes during recitation or reanchor
      const quantizedLine = Math.round(next.y / 28);
      if (listening && lastScrolledLineRef.current !== quantizedLine) {
        lastScrolledLineRef.current = quantizedLine;
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    };
  }, [activeWordKey, listening]);

  useLayoutEffect(() => {
    updateCapsulePosition();
  }, [updateCapsulePosition, tokenizedVerses, showAllSurah]);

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

  // Clear popover if a new take starts
  useEffect(() => {
    if (listening) setActivePopoverKey(null);
  }, [listening]);

  const activeFeedbackItem = activePopoverKey ? wordFeedbackByKey[activePopoverKey] : null;
  const currentActiveAyah = tracking?.activeAyah ?? selectedAyah;

  return (
    <div className="relative rounded-[18px_18px_8px_8px] bg-[#EFE7D8] p-3 shadow-[0_18px_48px_rgba(0,0,0,0.28)] sm:p-5">
      {/* Authentic Inner Parchment Sheet with Double Bronze Border (#8C5A2B on #FBF3E6) */}
      <div
        ref={sheetRef}
        data-testid="mushaf-sheet"
        className="no-scrollbar relative max-h-[62vh] overflow-y-auto rounded-[12px] border-[3px] border-double border-[#8C5A2B] bg-[#FBF3E6] px-5 py-6 text-[#1C1917] sm:px-10 sm:py-8"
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

        {/* Active Floating Glass Capsule + Intra-word Timing Progress */}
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
              opacity: listening || tracking ? 1 : 0.72,
            }}
          >
            <div
              className="ayah-capsule-fill"
              style={{
                transform: `scaleX(${Math.max(0.08, Math.min(1, subwordProgress))})`,
              }}
            />
          </div>
        )}

        {/* Bismillah header when applicable */}
        {bismillahPre && (
          <div className="font-uthmani relative z-20 mb-4 text-center text-2xl text-[#1C1917]/90 sm:text-3xl">
            {BISMILLAH_UTHMANI}
          </div>
        )}

        {versesLoading ? (
          <div className="py-14 text-center text-sm font-medium text-[#6B4E2E]">
            جارٍ تحميل آيات السورة بالرسم العثماني...
          </div>
        ) : (
          <div
            className={`font-uthmani relative z-20 text-center text-[#1C1917] ${
              showAllSurah
                ? 'text-[1.95rem] leading-[2.65] sm:text-[2.25rem]'
                : 'my-4 text-[2.25rem] leading-[2.7] sm:text-[2.7rem]'
            }`}
            dir="rtl"
          >
            {tokenizedVerses.map(({ verse, parsed }) => {
              const isAyahSelected = verse.ayah === currentActiveAyah;
              const lastIdx = parsed.tokens.length - 1;

              const renderToken = (tok: (typeof parsed.tokens)[number], tIdx: number) => {
                if (tok.kind === 'ornament' || tok.wordIndex === null) {
                  return (
                    <span
                      key={`${verse.key}-orn-${tIdx}`}
                      className="mx-1 text-[#8C5A2B] select-none"
                    >
                      {tok.text}{' '}
                    </span>
                  );
                }

                const wKey = `${verse.ayah}:${tok.wordIndex}`;
                const isActiveWord = activeWordKey === wKey;
                const fb = wordFeedbackByKey[wKey];
                const isSkippedLive = listening && skippedSet.has(wKey);

                let wordToneClass = 'hover:bg-[#DEAB65]/22';
                if (fb) {
                  if (fb.status === 'matched') {
                    wordToneClass =
                      'text-[#14533B] underline decoration-[#1B7A54]/60 decoration-2 underline-offset-[11px] hover:bg-[#1B7A54]/10';
                  } else if (fb.status === 'warning') {
                    wordToneClass =
                      'rounded-md bg-[#DEAB65]/28 text-[#5E3A0D] underline decoration-[#B87314] decoration-wavy decoration-2 underline-offset-[11px] hover:bg-[#DEAB65]/42';
                  } else if (fb.status === 'missed') {
                    wordToneClass =
                      'rounded-md bg-[#B54534]/14 text-[#8F2418] underline decoration-[#B54534] decoration-2 underline-offset-[11px] hover:bg-[#B54534]/22';
                  }
                } else if (isSkippedLive) {
                  wordToneClass = 'opacity-55 underline decoration-[#B54534]/60 decoration-dotted';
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
                      onClick={() => {
                        if (fb) {
                          setActivePopoverKey((prev) => (prev === wKey ? null : wKey));
                        } else {
                          onSelectAyah(verse.ayah);
                          onSelectManualWord(verse.ayah, tok.wordIndex!);
                        }
                      }}
                      aria-label={
                        fb
                          ? `${tok.text} — ${
                              fb.status === 'matched'
                                ? 'متطابقة'
                                : fb.status === 'warning'
                                  ? 'تنبيه تجويد أو تشكيل'
                                  : 'موضع للمراجعة أو التخطي'
                            }`
                          : `${tok.text} — الآية ${verse.ayah}`
                      }
                      className={`relative inline-block cursor-pointer rounded-md px-1.5 py-0.5 font-inherit leading-[1.38] align-baseline transition-colors focus-visible:outline-2 focus-visible:outline-[#8C5A2B] ${wordToneClass} ${
                        isActiveWord ? 'font-normal text-[#1C1917]' : ''
                      }`}
                    >
                      {tok.text}
                    </button>{' '}
                  </span>
                );
              };

              return (
                <span
                  key={verse.key}
                  data-ayah-number={verse.ayah}
                  className={`inline rounded-xl px-1 py-0.5 transition-colors ${
                    isAyahSelected && showAllSurah ? 'bg-[#DEAB65]/12' : ''
                  }`}
                >
                  {parsed.tokens.slice(0, Math.max(0, lastIdx)).map((tok, tIdx) => renderToken(tok, tIdx))}
                  {lastIdx >= 0 ? (
                    <span className="whitespace-nowrap">
                      {renderToken(parsed.tokens[lastIdx], lastIdx)}
                      <AyahMarker number={verse.ayah} />
                    </span>
                  ) : (
                    <AyahMarker number={verse.ayah} />
                  )}{' '}
                </span>
              );
            })}
          </div>
        )}

        <p className="mt-5 border-t border-[#8C5A2B]/20 pt-3 text-center text-xs text-[#6B4E2E]">
          الرسم العثماني الأصلي: مجمع الملك فهد لطباعة المصحف الشريف (رواية حفص عن عاصم · الإصدار ١٨)
        </p>
      </div>

      {/* Educational Clickable Word Feedback Popover */}
      {activeFeedbackItem && (
        <div
          role="dialog"
          aria-label="تفاصيل تقييم الكلمة المعاير"
          className="mt-3 rounded-xl border border-[#8C5A2B]/40 bg-[#FBF3E6] p-4 text-[#1C1917] shadow-lg"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              {activeFeedbackItem.status === 'matched' && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#1B7A54]" />
              )}
              {activeFeedbackItem.status === 'warning' && (
                <AlertTriangle className="h-5 w-5 shrink-0 text-[#B87314]" />
              )}
              {activeFeedbackItem.status === 'missed' && (
                <XCircle className="h-5 w-5 shrink-0 text-[#B54534]" />
              )}
              <div>
                <h3 className="text-sm font-bold">
                  {activeFeedbackItem.status === 'matched'
                    ? 'نطق متطابق وفق القراءة المعايرة'
                    : activeFeedbackItem.status === 'warning'
                      ? 'تنبيه تجويد أو تشكيل (آلي)'
                      : 'موضع للمراجعة أو التخطي'}
                </h3>
                <p className="text-xs text-[#6B4E2E]">
                  الآية {toArabicIndic(activeFeedbackItem.ayah)} · الكلمة{' '}
                  {toArabicIndic(activeFeedbackItem.displayWordIndex + 1)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActivePopoverKey(null)}
              aria-label="إغلاق تفاصيل الكلمة"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#8C5A2B]/25 text-[#6B4E2E] hover:bg-[#EFE7D8]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {activeFeedbackItem.notes.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {activeFeedbackItem.notes.map((n, idx) => (
                <li
                  key={idx}
                  className="rounded-lg border border-[#8C5A2B]/20 bg-[#EFE7D8]/65 px-3 py-2 text-xs leading-relaxed"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#5E3A0D]">
                    <span>{n.titleAr}</span>
                    {n.unverified && (
                      <span className="text-[11px] font-normal text-[#8C5A2B]">
                        فحص تجريبي غير متحقق منه بعد
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[#2E251B]">{n.detailAr}</p>
                  {n.ruleCategory && (
                    <button
                      type="button"
                      onClick={onOpenRules}
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0C332E] underline"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>موضع القاعدة في كتب التجويد</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2.5 text-xs text-[#2E251B]">
              لم تُسجَّل ملاحظات تجويد أو تشكيل في هذه الكلمة ضمن مستوى الدقة المحدد.
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2.5 border-t border-[#8C5A2B]/20 pt-3">
            <button
              type="button"
              onClick={() => {
                setActivePopoverKey(null);
                onRetryFromWord(activeFeedbackItem.ayah, activeFeedbackItem.displayWordIndex);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#06201D] px-3.5 py-2 text-xs font-semibold text-[#F3E9D6] transition-opacity hover:opacity-90"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#DEAB65]" />
              <span>إعادة التلاوة من هنا</span>
            </button>
            {activeFeedbackItem.ayah < totalVersesCount && (
              <button
                type="button"
                onClick={() => {
                  setActivePopoverKey(null);
                  onSkipToNextAyah(activeFeedbackItem.ayah + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#8C5A2B]/40 bg-white/70 px-3.5 py-2 text-xs font-semibold text-[#5E3A0D] hover:bg-white"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>تخطي إلى الآية {toArabicIndic(activeFeedbackItem.ayah + 1)}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
