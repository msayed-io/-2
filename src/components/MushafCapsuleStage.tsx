import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  SkipForward,
  Square,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import type { AyahVerse, ChapterMeta } from '../data/quranLoader';
import {
  computeOpticalCapsuleRect,
  MADD_CLASS_LABELS_AR,
  resolveCapsuleActiveWordKey,
  resolveCapsuleTransitionMs,
  toArabicIndic,
  tokenizeUthmaniAyah,
  type CapsuleRect,
  type LiveTrackingSnapshot,
  type LiveWordMatchStatus,
  type MasterySummary,
  type WordFeedbackItem,
} from '../engine';
import {
  parseWordLocation,
  splitQcfWordGlyphs,
  stripArabicTrailingAyahNumber,
  type MushafPageLayout,
} from '../services/MushafLayoutService';
import { QCF_TOTAL_PAGES } from '../services/qcfPackConfig';

interface MushafCapsuleStageProps {
  chapter: ChapterMeta | null;
  mushafPage: number;
  qcfFontFamily: string | null;
  qcfFontLoaded: boolean;
  qcfFontLoading: boolean;
  qcfFontError: string | null;
  qcfPageLayout: MushafPageLayout | null;
  qcfLayoutLoading: boolean;
  verses: AyahVerse[];
  versesLoading: boolean;
  selectedAyah: number;
  totalVersesCount: number;
  listening: boolean;
  tracking: LiveTrackingSnapshot | null;
  wordFeedbackByKey: Record<string, WordFeedbackItem>;
  masterySummary?: MasterySummary | null;
  hifdhMode: boolean;
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  hiddenAnchorAyahs: ReadonlySet<number>;
  pausePromptWordKey: string | null;
  playingAyahKey: string | null;
  loadingAyahKey: string | null;
  onToggleAyahAudio: (surah: number, ayah: number) => void;
  onPlayAyahAudio: (surah: number, ayah: number) => void;
  onDismissWordFeedback: (wordKey: string) => void;
  onSelectAyah: (ayah: number) => void;
  onSelectPage: (page: number) => void;
  onSelectSurahAyah: (surah: number, ayah: number, wordIndex: number) => void;
  onSelectManualWord: (ayah: number, wordIndex: number) => void;
  onPeekWord: (wordKey: string) => void;
  onToggleAnchorHidden: (ayah: number) => void;
  onSkipToNextAyah: (nextAyah: number) => void;
  onRetryFromWord: (ayah: number, wordIndex: number) => void;
  onOpenRules: () => void;
  onOpenFontManager: () => void;
}

const BISMILLAH_UTHMANI = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ';

function AyahMarkerButton({
  surah,
  ayah,
  isActiveSurah = true,
  glyph,
  audioState,
  onToggle,
}: {
  surah: number;
  ayah: number;
  isActiveSurah?: boolean;
  glyph?: string;
  audioState: 'idle' | 'loading' | 'playing';
  onToggle: () => void;
}) {
  const isActive = audioState === 'playing' || audioState === 'loading';
  const testId = isActiveSurah ? `ayah-audio-btn-${ayah}` : `ayah-audio-btn-${surah}-${ayah}`;

  return (
    <button
      type="button"
      data-testid={testId}
      data-ayah-btn={ayah}
      data-audio-state={audioState}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-label={
        isActive
          ? `إيقاف تلاوة الآية ${ayah}`
          : `الاستماع إلى الآية ${ayah}`
      }
      title={isActive ? 'إيقاف تلاوة الآية' : 'اضغط للاستماع إلى الآية'}
      className={`group relative mx-1 inline-flex cursor-pointer items-center justify-center align-middle transition-transform focus-visible:outline-2 focus-visible:outline-[#63b3ff] ${
        isActive
          ? 'h-7 w-7 rounded-full border border-[#8C5A2B]/65 bg-[#8C5A2B]/14 text-[#8C5A2B] dark:border-[#D4B483]/70 dark:bg-[#D4B483]/18 dark:text-[#D4B483]'
          : 'rounded-full text-[#8C5A2B] hover:scale-105 hover:text-[#6B421D] dark:text-[#D4B483] dark:hover:text-[#F3DFBC]'
      }`}
    >
      {isActive ? (
        <>
          <span
            aria-hidden="true"
            className={`absolute inset-0 rounded-full border border-current ${
              audioState === 'loading' ? 'animate-ping opacity-40' : 'animate-pulse opacity-35'
            }`}
          />
          <Square className="relative z-10 h-2.5 w-2.5 fill-current" aria-hidden="true" />
        </>
      ) : glyph ? (
        <span className="inline-block select-none font-inherit leading-none">
          {glyph}
        </span>
      ) : (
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
            {toArabicIndic(ayah)}
          </text>
        </svg>
      )}
    </button>
  );
}

export function MushafCapsuleStage({
  chapter,
  mushafPage,
  qcfFontFamily,
  qcfFontLoaded,
  qcfFontLoading,
  qcfFontError,
  qcfPageLayout,
  qcfLayoutLoading,
  verses,
  versesLoading,
  selectedAyah,
  totalVersesCount,
  listening,
  tracking,
  wordFeedbackByKey,
  masterySummary,
  hifdhMode,
  revealedKeys,
  hintedKeys,
  hiddenAnchorAyahs,
  pausePromptWordKey,
  playingAyahKey,
  loadingAyahKey,
  onToggleAyahAudio,
  onPlayAyahAudio,
  onDismissWordFeedback,
  onSelectAyah,
  onSelectPage,
  onSelectSurahAyah,
  onSelectManualWord,
  onPeekWord,
  onToggleAnchorHidden,
  onSkipToNextAyah,
  onRetryFromWord,
  onOpenRules,
  onOpenFontManager,
}: MushafCapsuleStageProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const glyphRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const prevRectRef = useRef<CapsuleRect | null>(null);
  const lastScrolledLineRef = useRef<number | null>(null);
  const pendingPageScrollRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef<boolean>(false);
  const awaitAutoSurfaceRef = useRef<boolean>(false);

  const [capsuleRect, setCapsuleRect] = useState<CapsuleRect | null>(null);
  const [ghostRect, setGhostRect] = useState<CapsuleRect | null>(null);
  const [activePopoverKey, setActivePopoverKey] = useState<string | null>(null);

  const tokenizedVerses = useMemo(() => {
    return verses.map((v) => ({
      verse: v,
      parsed: tokenizeUthmaniAyah(v.text),
    }));
  }, [verses]);

  const activeWordKey = useMemo(() => {
    return resolveCapsuleActiveWordKey({ tracking, verses, selectedAyah });
  }, [selectedAyah, tracking, verses]);

  const subwordProgress = tracking?.subwordProgress ?? (listening ? 0.14 : 1);
  const liveCommitted = tracking?.committedWords ?? {};
  const renderQcfMode = Boolean(qcfFontLoaded && qcfFontFamily && qcfPageLayout);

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
      const glyphEl = glyphRefs.current.get(activeWordKey);
      let glyphBox: { left: number; top: number; width: number; height: number } | null = null;
      if (glyphEl) {
        try {
          const range = document.createRange();
          range.selectNodeContents(glyphEl);
          const rangeBox = range.getBoundingClientRect();
          if (rangeBox.width > 0 && rangeBox.height > 0) {
            glyphBox = rangeBox;
          } else {
            glyphBox = glyphEl.getBoundingClientRect();
          }
        } catch {
          glyphBox = glyphEl.getBoundingClientRect();
        }
      }

      const fontSizePx = Number.parseFloat(window.getComputedStyle(targetEl).fontSize) || 34;
      const placement = computeOpticalCapsuleRect({
        container: {
          left: sheetBox.left,
          top: sheetBox.top,
          scrollLeft: sheet.scrollLeft,
          scrollTop: sheet.scrollTop,
        },
        wordBox,
        glyphBox,
        fontSizePx,
        prevRect: prevRectRef.current,
        renderMode: renderQcfMode ? 'qpcV2' : 'uthmani-fallback',
      });

      if (!placement.rect) return;

      if (placement.isLineWrap && placement.ghostRect) {
        setGhostRect(placement.ghostRect);
        window.setTimeout(() => {
          setGhostRect(null);
        }, 220);
      }

      prevRectRef.current = placement.rect;
      setCapsuleRect(placement.rect);

      if (
        pendingPageScrollRef.current === mushafPage &&
        !versesLoading &&
        !qcfFontLoading &&
        !qcfLayoutLoading
      ) {
        if (renderQcfMode) {
          pendingPageScrollRef.current = null;
        } else if (selectedAyah > 1 && activeWordKey === `${selectedAyah}:0`) {
          pendingPageScrollRef.current = null;
          targetEl.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
        }
      }

      if (
        listening &&
        placement.quantizedLine !== null &&
        lastScrolledLineRef.current !== placement.quantizedLine
      ) {
        lastScrolledLineRef.current = placement.quantizedLine;
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    };
  }, [
    activeWordKey,
    listening,
    mushafPage,
    qcfFontLoading,
    qcfLayoutLoading,
    renderQcfMode,
    selectedAyah,
    versesLoading,
  ]);

  useEffect(() => {
    pendingPageScrollRef.current = mushafPage;
  }, [mushafPage]);

  useLayoutEffect(() => {
    updateCapsulePosition();
  }, [updateCapsulePosition, tokenizedVerses, hifdhMode, qcfFontLoaded, qcfFontFamily, qcfPageLayout]);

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
    if (listening) {
      awaitAutoSurfaceRef.current = true;
      setActivePopoverKey(null);
      return;
    }
    if (awaitAutoSurfaceRef.current && masterySummary && masterySummary.weakSpots.length > 0) {
      awaitAutoSurfaceRef.current = false;
      // In Hifdh mode, the dedicated HifdhSummaryCard owns post-take review cleanly
      // without overlapping popovers.
      if (hifdhMode) return;
      const first = masterySummary.weakSpots.find((ws) =>
        verses.some((v) => v.ayah === ws.ayah),
      ) ?? masterySummary.weakSpots[0];
      if (first) {
        setActivePopoverKey(first.wordKey);
        const el = wordRefs.current.get(first.wordKey);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }
    }
  }, [hifdhMode, listening, masterySummary, verses]);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const activeFeedbackItem = activePopoverKey ? wordFeedbackByKey[activePopoverKey] : null;
  const liveStatusOfPopover = activePopoverKey ? liveCommitted[activePopoverKey] : undefined;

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

      {/* Smooth Frosted-Glass Word-Tracking Capsule (velocity calibrated & optically centered) */}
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
            transitionDuration: `${resolveCapsuleTransitionMs(tracking)}ms`,
            opacity: listening || tracking ? 1 : 0.72,
          }}
        >
          {listening && (
            <div
              className="ayah-capsule-fill"
              style={{
                transform: `scaleX(${Math.max(0.08, Math.min(1, subwordProgress))})`,
              }}
            />
          )}
        </div>
      )}

      <div className="relative z-10 mx-auto max-w-[44rem]">
        {/* Fallback Surah Header & Bismillah when not rendering authentic QCF page lines */}
        {!renderQcfMode && chapter && (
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

        {!renderQcfMode && chapter?.bismillahPre && (
          <div className="font-uthmani mb-7 text-center text-[1.75rem] text-[#141413]/90 sm:text-[2.1rem] dark:text-[#F5F2EA]/92">
            {BISMILLAH_UTHMANI}
          </div>
        )}

        {versesLoading || qcfFontLoading || (qcfFontLoaded && !qcfPageLayout && qcfLayoutLoading) ? (
          <div
            data-testid="mushaf-page-loader"
            className="py-24 text-center text-sm text-[#6B655B] dark:text-white/55"
          >
            {qcfFontLoading || qcfLayoutLoading
              ? `جارٍ تهيئة خط الصفحة ${toArabicIndic(mushafPage)}...`
              : 'جارٍ فتح صفحة المصحف...'}
          </div>
        ) : (
          <>
            {qcfFontError && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2.5 text-xs text-[#92400E] dark:border-[#FBBF24]/30 dark:bg-[#F59E0B]/12 dark:text-[#FCD34D]">
                <span>{qcfFontError}</span>
                <button
                  type="button"
                  onClick={onOpenFontManager}
                  className="rounded-full bg-[#141413] px-3 py-1 text-[11px] font-semibold text-white dark:bg-[#F5F2EA] dark:text-[#141413]"
                >
                  تنزيل خطوط المصحف
                </button>
              </div>
            )}

            {renderQcfMode && qcfPageLayout ? (
              <div
                dir="rtl"
                data-testid="mushaf-verses-stage"
                data-mushaf-page={mushafPage}
                data-qcf-font={qcfFontFamily ?? 'fallback'}
                data-qcf-ready="true"
                data-qcf-render-mode="qpcV2"
                className="space-y-1.5 text-center text-[#141413] dark:text-[#F5F2EA]"
              >
                {qcfPageLayout.lines.map((line) => {
                  if (line.type === 'surah-header') {
                    const headerLabel = (line.text || '').trim();
                    return (
                      <div key={`line-${line.line}`} className="my-4 text-center">
                        <div className="inline-flex items-center justify-center gap-4 border-y border-black/10 px-8 py-2 dark:border-white/12">
                          <span className="h-1 w-1 rounded-full bg-[#8C5A2B]/40 dark:bg-white/35" />
                          <h2 className="font-uthmani text-2xl text-[#141413] sm:text-3xl dark:text-[#F5F2EA]">
                            {headerLabel}
                          </h2>
                          <span className="h-1 w-1 rounded-full bg-[#8C5A2B]/40 dark:bg-white/35" />
                        </div>
                      </div>
                    );
                  }

                  if (line.type === 'basmala') {
                    return (
                      <div
                        key={`line-${line.line}`}
                        className="font-uthmani mb-4 mt-1 text-center text-[1.65rem] text-[#141413]/90 sm:text-[2rem] dark:text-[#F5F2EA]/92"
                      >
                        {BISMILLAH_UTHMANI}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={`line-${line.line}`}
                      style={{
                        fontFamily: `"${qcfFontFamily}", var(--font-uthmani)`,
                        fontFeatureSettings: '"kern" 1, "liga" 1, "calt" 1',
                        letterSpacing: 0,
                      }}
                      className="flex flex-wrap items-baseline justify-center gap-x-0.5 text-[1.62rem] leading-[2.08] sm:gap-x-1 sm:text-[2.28rem] sm:leading-[2.15]"
                    >
                      {(line.words ?? []).map((w, wIdx) => {
                        const loc = parseWordLocation(w.location);
                        const isActiveSurah = !chapter || (loc !== null && loc.surah === chapter.id);
                        const wKey = loc && isActiveSurah ? `${loc.ayah}:${loc.wordIndex}` : null;
                        const { wordGlyphs, ayahEndGlyph } = splitQcfWordGlyphs(w.qpcV2);
                        const cleanArabic = stripArabicTrailingAyahNumber(w.word);

                        const fb = wKey ? wordFeedbackByKey[wKey] : undefined;
                        const liveStatus: LiveWordMatchStatus | undefined = wKey
                          ? liveCommitted[wKey]
                          : undefined;
                        const effectiveStatus: LiveWordMatchStatus | undefined = fb
                          ? fb.status
                          : liveStatus === 'matched'
                            ? 'matched'
                            : undefined;

                        const isFirstWordAnchor = loc?.wordIndex === 0;
                        const isHinted = wKey ? hintedKeys.has(wKey) : false;
                        const isRevealedByRecite = wKey
                          ? listening
                            ? revealedKeys.has(wKey) || liveStatus === 'matched'
                            : revealedKeys.has(wKey) || liveStatus === 'matched' || Boolean(fb)
                          : false;
                        const isMasked =
                          Boolean(wKey) &&
                          isActiveSurah &&
                          hifdhMode &&
                          !isRevealedByRecite &&
                          !isHinted &&
                          (!isFirstWordAnchor || (loc !== null && hiddenAnchorAyahs.has(loc.ayah)));
                        const isPausePrompt =
                          Boolean(wKey) && hifdhMode && isMasked && pausePromptWordKey === wKey;

                        let toneClass = 'hover:bg-black/5 dark:hover:bg-white/8';
                        if (isMasked) {
                          toneClass = isPausePrompt
                            ? 'hifdh-mask-pill hifdh-pause-prompt'
                            : 'hifdh-mask-pill';
                        } else if (isHinted && (!fb || fb.status === 'matched')) {
                          toneClass =
                            'rounded-md text-[#1D4ED8] underline decoration-[#3B82F6]/60 decoration-2 underline-offset-[10px] dark:text-[#93C5FD] dark:decoration-[#60A5FA]/70';
                        } else if (effectiveStatus === 'matched') {
                          toneClass =
                            'text-[#14533B] dark:text-[#86EFAC] hover:bg-[#10B981]/10';
                        } else if (effectiveStatus === 'warning') {
                          toneClass =
                            'rounded-md bg-[#F59E0B]/16 text-[#92400E] underline decoration-[#D97706] decoration-wavy decoration-2 underline-offset-[10px] dark:bg-[#F59E0B]/20 dark:text-[#FCD34D] dark:decoration-[#FBBF24]';
                        } else if (effectiveStatus === 'missed') {
                          toneClass =
                            'rounded-md bg-[#EF4444]/14 text-[#991B1B] underline decoration-[#DC2626] decoration-2 underline-offset-[10px] dark:bg-[#EF4444]/22 dark:text-[#FCA5A5] dark:decoration-[#F87171]';
                        }

                        return (
                          <span key={`${w.location}-${wIdx}`} className="inline-flex items-baseline">
                            <button
                              type="button"
                              ref={(el) => {
                                if (!wKey) return;
                                if (el) wordRefs.current.set(wKey, el);
                                else wordRefs.current.delete(wKey);
                              }}
                              data-word-key={wKey ?? w.location}
                              data-qcf-glyph="true"
                              data-masked={isMasked ? 'true' : 'false'}
                              data-hinted={isHinted ? 'true' : 'false'}
                              data-status={effectiveStatus ?? 'none'}
                              data-pause-prompt={isPausePrompt ? 'true' : 'false'}
                              onPointerDown={() => {
                                longPressFiredRef.current = false;
                                cancelLongPress();
                                if (hifdhMode && isFirstWordAnchor && loc && isActiveSurah) {
                                  longPressTimerRef.current = window.setTimeout(() => {
                                    longPressFiredRef.current = true;
                                    onToggleAnchorHidden(loc.ayah);
                                  }, 500);
                                  return;
                                }
                                if (loc) {
                                  longPressTimerRef.current = window.setTimeout(() => {
                                    longPressFiredRef.current = true;
                                    onPlayAyahAudio(loc.surah, loc.ayah);
                                  }, 480);
                                }
                              }}
                              onPointerUp={cancelLongPress}
                              onPointerLeave={cancelLongPress}
                              onPointerCancel={cancelLongPress}
                              onClick={() => {
                                if (longPressFiredRef.current) {
                                  longPressFiredRef.current = false;
                                  return;
                                }
                                if (!loc) return;
                                if (!isActiveSurah) {
                                  onSelectSurahAyah(loc.surah, loc.ayah, loc.wordIndex);
                                  return;
                                }
                                if (wKey && isMasked) {
                                  onPeekWord(wKey);
                                  return;
                                }
                                if (wKey && fb) {
                                  setActivePopoverKey((prev) => (prev === wKey ? null : wKey));
                                  return;
                                }
                                if (wKey && liveStatus && liveStatus !== 'matched') {
                                  setActivePopoverKey((prev) => (prev === wKey ? null : wKey));
                                  return;
                                }
                                onSelectAyah(loc.ayah);
                                onSelectManualWord(loc.ayah, loc.wordIndex);
                              }}
                              aria-label={
                                isMasked && loc
                                  ? `كلمة مخفية — اضغط لإظهار التلميح (آية ${loc.ayah})`
                                  : isHinted
                                    ? `${cleanArabic} — كُشفت عبر تلميح`
                                    : effectiveStatus === 'matched'
                                      ? `${cleanArabic} — متطابقة`
                                      : effectiveStatus === 'warning'
                                        ? `${cleanArabic} — تنبيه تجويد أو تشكيل`
                                        : effectiveStatus === 'missed'
                                          ? `${cleanArabic} — موضع للمراجعة أو التخطي`
                                          : loc
                                            ? `${cleanArabic} — الآية ${loc.ayah}`
                                            : cleanArabic
                              }
                              className={`relative inline-block cursor-pointer rounded-md px-0.5 py-0.5 align-baseline font-inherit leading-[1.36] transition-colors focus-visible:outline-2 focus-visible:outline-[#63b3ff] ${toneClass}`}
                            >
                              <span
                                ref={(el) => {
                                  if (!wKey) return;
                                  if (el) glyphRefs.current.set(wKey, el);
                                  else glyphRefs.current.delete(wKey);
                                }}
                                className={`inline transition-opacity duration-150 ease-out ${
                                  isMasked ? 'select-none opacity-0' : 'opacity-100'
                                }`}
                              >
                                {wordGlyphs}
                              </span>
                            </button>
                            {ayahEndGlyph && loc && (
                              <AyahMarkerButton
                                surah={loc.surah}
                                ayah={loc.ayah}
                                isActiveSurah={isActiveSurah}
                                glyph={ayahEndGlyph}
                                audioState={
                                  playingAyahKey === `${loc.surah}:${loc.ayah}`
                                    ? 'playing'
                                    : loadingAyahKey === `${loc.surah}:${loc.ayah}`
                                      ? 'loading'
                                      : 'idle'
                                }
                                onToggle={() => onToggleAyahAudio(loc.surah, loc.ayah)}
                              />
                            )}
                            {ayahEndGlyph && !loc && (
                              <span
                                aria-label="نهاية الآية"
                                className="mx-0.5 inline-block select-none font-inherit text-[#8C5A2B] dark:text-[#D4B483]"
                              >
                                {ayahEndGlyph}
                              </span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                dir="rtl"
                data-testid="mushaf-verses-stage"
                data-mushaf-page={mushafPage}
                data-qcf-font={qcfFontLoaded && qcfFontFamily ? qcfFontFamily : 'fallback'}
                data-qcf-ready={qcfFontLoaded ? 'true' : 'false'}
                data-qcf-render-mode="uthmani-fallback"
                className="font-uthmani text-center text-[1.68rem] leading-[2.45] text-[#141413] sm:text-[2.45rem] sm:leading-[2.85] dark:text-[#F5F2EA]"
              >
              {tokenizedVerses.map(({ verse, parsed }) => {
              const lastIdx = parsed.tokens.length - 1;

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
                const fb = wordFeedbackByKey[wKey];
                const liveStatus: LiveWordMatchStatus | undefined = liveCommitted[wKey];

                // Zero False Positives rule: during streaming, only show calm 'matched' tracking
                // for post-word-settled words; yellow/red judgements come strictly from post-take
                // calibrated evaluation (`fb.status`).
                const effectiveStatus: LiveWordMatchStatus | undefined = fb
                  ? fb.status
                  : liveStatus === 'matched'
                    ? 'matched'
                    : undefined;

                const isFirstWordAnchor = tok.wordIndex === 0;
                const isHinted = hintedKeys.has(wKey);
                const isRevealedByRecite = listening
                  ? revealedKeys.has(wKey) || liveStatus === 'matched'
                  : revealedKeys.has(wKey) || liveStatus === 'matched' || Boolean(fb);
                const isMasked =
                  hifdhMode &&
                  !isRevealedByRecite &&
                  !isHinted &&
                  (!isFirstWordAnchor || hiddenAnchorAyahs.has(verse.ayah));

                const isPausePrompt = hifdhMode && isMasked && pausePromptWordKey === wKey;

                let toneClass = 'hover:bg-black/5 dark:hover:bg-white/8';
                if (isMasked) {
                  toneClass = isPausePrompt
                    ? 'hifdh-mask-pill hifdh-pause-prompt'
                    : 'hifdh-mask-pill';
                } else if (isHinted && (!fb || fb.status === 'matched')) {
                  toneClass =
                    'rounded-md text-[#1D4ED8] underline decoration-[#3B82F6]/60 decoration-2 underline-offset-[10px] dark:text-[#93C5FD] dark:decoration-[#60A5FA]/70';
                } else if (effectiveStatus === 'matched') {
                  toneClass =
                    'text-[#14533B] dark:text-[#86EFAC] hover:bg-[#10B981]/10';
                } else if (effectiveStatus === 'warning') {
                  toneClass =
                    'rounded-md bg-[#F59E0B]/16 text-[#92400E] underline decoration-[#D97706] decoration-wavy decoration-2 underline-offset-[10px] dark:bg-[#F59E0B]/20 dark:text-[#FCD34D] dark:decoration-[#FBBF24]';
                } else if (effectiveStatus === 'missed') {
                  toneClass =
                    'rounded-md bg-[#EF4444]/14 text-[#991B1B] underline decoration-[#DC2626] decoration-2 underline-offset-[10px] dark:bg-[#EF4444]/22 dark:text-[#FCA5A5] dark:decoration-[#F87171]';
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
                      data-status={effectiveStatus ?? 'none'}
                      data-pause-prompt={isPausePrompt ? 'true' : 'false'}
                      onPointerDown={() => {
                        longPressFiredRef.current = false;
                        cancelLongPress();
                        if (hifdhMode && isFirstWordAnchor) {
                          longPressTimerRef.current = window.setTimeout(() => {
                            longPressFiredRef.current = true;
                            onToggleAnchorHidden(verse.ayah);
                          }, 500);
                          return;
                        }
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressFiredRef.current = true;
                          onPlayAyahAudio(chapter?.id ?? 1, verse.ayah);
                        }, 480);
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
                        if (fb) {
                          setActivePopoverKey((prev) => (prev === wKey ? null : wKey));
                          return;
                        }
                        if (liveStatus && liveStatus !== 'matched') {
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
                            : effectiveStatus === 'matched'
                              ? `${tok.text} — متطابقة`
                              : effectiveStatus === 'warning'
                                ? `${tok.text} — تنبيه تجويد أو تشكيل`
                                : effectiveStatus === 'missed'
                                  ? `${tok.text} — موضع للمراجعة أو التخطي`
                                  : `${tok.text} — الآية ${verse.ayah}`
                      }
                      className={`relative inline-block cursor-pointer rounded-md px-1.5 py-0.5 align-baseline font-inherit leading-[1.36] transition-colors focus-visible:outline-2 focus-visible:outline-[#63b3ff] ${toneClass}`}
                    >
                      <span
                        ref={(el) => {
                          if (el) glyphRefs.current.set(wKey, el);
                          else glyphRefs.current.delete(wKey);
                        }}
                        className={`inline transition-opacity duration-150 ease-out ${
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
                  className="inline"
                >
                  {parsed.tokens.slice(0, Math.max(0, lastIdx)).map((tok, tIdx) => renderToken(tok, tIdx))}
                  {lastIdx >= 0 ? (
                    <span className="whitespace-nowrap">
                      {renderToken(parsed.tokens[lastIdx], lastIdx)}
                      <AyahMarkerButton
                        surah={chapter?.id ?? 1}
                        ayah={verse.ayah}
                        isActiveSurah
                        audioState={
                          playingAyahKey === `${chapter?.id ?? 1}:${verse.ayah}`
                            ? 'playing'
                            : loadingAyahKey === `${chapter?.id ?? 1}:${verse.ayah}`
                              ? 'loading'
                              : 'idle'
                        }
                        onToggle={() => onToggleAyahAudio(chapter?.id ?? 1, verse.ayah)}
                      />
                    </span>
                  ) : (
                    <AyahMarkerButton
                      surah={chapter?.id ?? 1}
                      ayah={verse.ayah}
                      isActiveSurah
                      audioState={
                        playingAyahKey === `${chapter?.id ?? 1}:${verse.ayah}`
                          ? 'playing'
                          : loadingAyahKey === `${chapter?.id ?? 1}:${verse.ayah}`
                            ? 'loading'
                            : 'idle'
                      }
                      onToggle={() => onToggleAyahAudio(chapter?.id ?? 1, verse.ayah)}
                    />
                  )}{' '}
                </span>
              );
            })}
            </div>
            )}

            {/* Mushaf Page Navigator */}
            <div className="mt-8 flex items-center justify-center gap-3 text-xs text-[#6B655B] dark:text-white/60">
              <button
                type="button"
                disabled={mushafPage <= 1 || listening}
                onClick={() => onSelectPage(mushafPage - 1)}
                data-testid="mushaf-prev-page-btn"
                className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-black/[0.03] px-3.5 py-1.5 font-medium text-[#141413] transition-colors hover:bg-black/[0.07] disabled:opacity-40 dark:border-white/12 dark:bg-white/[0.05] dark:text-[#F5F2EA] dark:hover:bg-white/[0.1]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
                <span>الصفحة السابقة</span>
              </button>
              <span className="tabular-nums font-semibold text-[#4A463E] dark:text-white/75">
                صفحة {toArabicIndic(mushafPage)} من {toArabicIndic(QCF_TOTAL_PAGES)}
              </span>
              <button
                type="button"
                disabled={mushafPage >= QCF_TOTAL_PAGES || listening}
                onClick={() => onSelectPage(mushafPage + 1)}
                data-testid="mushaf-next-page-btn"
                className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-black/[0.03] px-3.5 py-1.5 font-medium text-[#141413] transition-colors hover:bg-black/[0.07] disabled:opacity-40 dark:border-white/12 dark:bg-white/[0.05] dark:text-[#F5F2EA] dark:hover:bg-white/[0.1]"
              >
                <span>الصفحة التالية</span>
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}

        <p className="mt-5 text-center text-[11px] text-[#6B655B]/75 dark:text-white/35">
          الرسم العثماني: مجمع الملك فهد لطباعة المصحف الشريف (حفص عن عاصم · خطوط QCF V2)
        </p>
      </div>

      {/* Compact Weak-Spot Remediation Queue Pill (only shown idle with pending spots) */}
      {!listening && !activePopoverKey && masterySummary && masterySummary.weakSpots.length > 0 && (
        <div className="pointer-events-none fixed inset-x-4 bottom-24 z-20 flex justify-center">
          <button
            type="button"
            data-testid="weak-spots-queue-pill"
            onClick={() => {
              const first = masterySummary.weakSpots[0];
              if (!first) return;
              onSelectAyah(first.ayah);
              setActivePopoverKey(first.wordKey);
              const el = wordRefs.current.get(first.wordKey);
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
              }
            }}
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-[#F59E0B]/35 bg-[#FAF7F2]/95 px-4 py-1.5 text-xs font-semibold text-[#92400E] shadow-lg backdrop-blur-md transition-transform hover:scale-[1.02] dark:border-[#FBBF24]/30 dark:bg-[#141416]/95 dark:text-[#FCD34D]"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              مواضع المراجعة ({toArabicIndic(masterySummary.weakSpots.length)})
            </span>
          </button>
        </div>
      )}

      {/* Clickable Educational Feedback Popover (anchored cleanly above the bottom capsule) */}
      {(activeFeedbackItem || liveStatusOfPopover) && activePopoverKey && (
        <div
          role="dialog"
          aria-label="تفاصيل تقييم الكلمة"
          data-testid="word-review-popover"
          className="fixed inset-x-4 bottom-24 z-30 mx-auto max-w-md rounded-2xl border border-black/10 bg-[#FAF7F2] p-4 text-[#141413] shadow-2xl dark:border-white/14 dark:bg-[#141416] dark:text-[#F5F2EA]"
        >
          {(() => {
            const status = activeFeedbackItem?.status ?? liveStatusOfPopover ?? 'matched';
            const [ayahStr, wordStr] = activePopoverKey.split(':');
            const ayahNum = Number(ayahStr);
            const wordIdx = Number(wordStr);
            const surahNum = chapter?.id ?? 1;
            const ayahAudioKey = `${surahNum}:${ayahNum}`;
            const isPlayingThisAyah =
              playingAyahKey === ayahAudioKey || loadingAyahKey === ayahAudioKey;
            const hasUnverifiedNotes = Boolean(
              activeFeedbackItem?.notes.some((n) => n.unverified),
            );
            const insight = activeFeedbackItem?.acousticInsight;
            const weakSpots = masterySummary?.weakSpots ?? [];
            const curWeakIdx = weakSpots.findIndex((ws) => ws.wordKey === activePopoverKey);
            const stepToWeakSpot = (idx: number) => {
              const target = weakSpots[idx];
              if (!target) return;
              onSelectAyah(target.ayah);
              setActivePopoverKey(target.wordKey);
              const el = wordRefs.current.get(target.wordKey);
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
              }
            };

            return (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {status === 'matched' && <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" />}
                    {status === 'warning' && <AlertTriangle className="h-5 w-5 shrink-0 text-[#F59E0B]" />}
                    {status === 'missed' && <XCircle className="h-5 w-5 shrink-0 text-[#EF4444]" />}
                    <div>
                      <h3 className="text-sm font-bold">
                        {status === 'matched'
                          ? 'نطق متطابق'
                          : status === 'warning'
                            ? 'تنبيه نطق أو تجويد (آلي)'
                            : 'موضع للمراجعة أو التخطي'}
                      </h3>
                      <p className="text-[11px] text-[#6B655B] dark:text-white/55">
                        الآية {toArabicIndic(ayahNum)} · الكلمة {toArabicIndic(wordIdx + 1)}
                        {!activeFeedbackItem && ' · تتبع مباشر'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {weakSpots.length > 1 && curWeakIdx >= 0 && (
                      <div className="inline-flex items-center gap-0.5 rounded-full border border-black/10 bg-black/[0.03] px-1.5 py-0.5 text-[10px] text-[#4A463E] dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75">
                        <button
                          type="button"
                          onClick={() => stepToWeakSpot((curWeakIdx - 1 + weakSpots.length) % weakSpots.length)}
                          aria-label="الموضع السابق للمراجعة"
                          className="rounded-full p-0.5 hover:bg-black/8 dark:hover:bg-white/12"
                        >
                          <ChevronRight className="h-3 w-3" />
                        </button>
                        <span className="tabular-nums px-1">
                          {toArabicIndic(curWeakIdx + 1)}/{toArabicIndic(weakSpots.length)}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepToWeakSpot((curWeakIdx + 1) % weakSpots.length)}
                          aria-label="الموضع التالي للمراجعة"
                          className="rounded-full p-0.5 hover:bg-black/8 dark:hover:bg-white/12"
                        >
                          <ChevronLeft className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setActivePopoverKey(null)}
                      aria-label="إغلاق تفاصيل الكلمة"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#6B655B] hover:bg-black/6 dark:text-white/60 dark:hover:bg-white/10"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {activeFeedbackItem && activeFeedbackItem.notes.length > 0 ? (
                  <ul className="mt-2.5 space-y-1.5">
                    {activeFeedbackItem.notes.map((n, idx) => (
                      <li
                        key={idx}
                        className="rounded-xl bg-black/4 px-3 py-2 text-xs leading-relaxed dark:bg-white/6"
                      >
                        <div className="font-semibold">{n.titleAr}</div>
                        <p className="mt-0.5 text-[#4A463E] dark:text-white/70">{n.detailAr}</p>
                        {n.ruleCategory && (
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
                    ))}
                  </ul>
                ) : !activeFeedbackItem ? (
                  <p className="mt-2 text-xs text-[#4A463E] dark:text-white/70">
                    تم رصد اختلاف صوتي لحظي أثناء التتبع؛ يُعتمد التقييم المعاير النهائي فور إيقاف التلاوة.
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-[#4A463E] dark:text-white/70">
                    لم تُسجَّل ملاحظات تجويد أو تشكيل في هذه الكلمة ضمن مستوى الدقة المحدد.
                  </p>
                )}

                {insight && (insight.durationMs !== null || insight.maddTelemetry.length > 0) && (
                  <div
                    data-testid="acoustic-telemetry-row"
                    className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#6B655B] dark:text-white/65"
                  >
                    {insight.durationMs !== null && (
                      <span className="tabular-nums rounded-full border border-black/10 bg-black/[0.03] px-2.5 py-0.5 dark:border-white/12 dark:bg-white/[0.05]">
                        الزمن الصوتي: {toArabicIndic(insight.durationMs)} مللي ثانية
                      </span>
                    )}
                    {insight.totalPhonemes > 0 && (
                      <span className="tabular-nums rounded-full border border-black/10 bg-black/[0.03] px-2.5 py-0.5 dark:border-white/12 dark:bg-white/[0.05]">
                        وحدات النطق: {toArabicIndic(insight.alignedPhonemes)}/{toArabicIndic(insight.totalPhonemes)}
                      </span>
                    )}
                    {insight.maddTelemetry.map((mt, mIdx) => (
                      <span
                        key={mIdx}
                        className="tabular-nums rounded-full border border-black/10 bg-black/[0.03] px-2.5 py-0.5 dark:border-white/12 dark:bg-white/[0.05]"
                      >
                        {MADD_CLASS_LABELS_AR[mt.maddClass]}:{' '}
                        {mt.measuredCount !== null ? `${toArabicIndic(mt.measuredCount)} حركات` : '—'}
                        {mt.ratioToShortVowel !== null ? ` (${mt.ratioToShortVowel}×)` : ''}
                      </span>
                    ))}
                  </div>
                )}

                {hasUnverifiedNotes && (
                  <p className="mt-2 text-[11px] leading-snug text-[#6B655B] dark:text-white/55">
                    ملاحظة آلية أولية غير متحقق منها بعد — قد تخطئ، ولا تغني عن التلقي على الشيخ المتقن.
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActivePopoverKey(null);
                      onRetryFromWord(ayahNum, wordIdx);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#141416] px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-[#141416]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>إعادة من هنا</span>
                  </button>
                  <button
                    type="button"
                    data-testid="popover-listen-ayah-btn"
                    onClick={() => onToggleAyahAudio(surahNum, ayahNum)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-black/5 dark:border-white/15 dark:text-white/85 dark:hover:bg-white/10"
                  >
                    {isPlayingThisAyah ? (
                      <>
                        <Square className="h-3 w-3 fill-current" />
                        <span>إيقاف التلاوة</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" />
                        <span>استماع للآية</span>
                      </>
                    )}
                  </button>
                  {status !== 'matched' && (
                    <button
                      type="button"
                      data-testid="popover-dismiss-error-btn"
                      onClick={() => {
                        const target = activePopoverKey;
                        setActivePopoverKey(null);
                        onDismissWordFeedback(target);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-black/12 px-3 py-1.5 text-xs font-medium text-[#4A463E] hover:bg-black/5 dark:border-white/15 dark:text-white/80 dark:hover:bg-white/10"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>تجاهل الملاحظة</span>
                    </button>
                  )}
                  {ayahNum < totalVersesCount && (
                    <button
                      type="button"
                      onClick={() => {
                        setActivePopoverKey(null);
                        onSkipToNextAyah(ayahNum + 1);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/12 px-3.5 py-1.5 text-xs font-medium text-[#4A463E] dark:border-white/15 dark:text-white/80"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      <span>الآية {toArabicIndic(ayahNum + 1)}</span>
                    </button>
                  )}
                </div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
