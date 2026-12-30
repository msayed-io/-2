import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AyahVerse, ChapterMeta } from '../data/quranLoader';
import {
  resolveCapsuleActiveWordKey,
  resolveCapsuleTransitionMs,
  toArabicIndic,
  type LiveTrackingSnapshot,
  type CorrectionApi,
} from '../ui/recitationShell';
import { computeOpticalCapsuleRect, type CapsuleRect } from '../ui/capsuleGeometry';
import {
  MushafLayoutService,
  type MushafPageLayout,
  type MushafPageWord,
} from '../services/MushafLayoutService';
import { QcfFontStorage } from '../services/QcfFontStorage';
import { computeMushafPageFit, type MushafFitResult } from '../services/mushafFit';
import {
  computeConstrainedDragOffset,
  computePagerVisualState,
  decidePagerSettle,
  estimatePointerVelocity,
  PAGER_CANCEL_EASING,
  PAGER_SETTLE_EASING,
  resolveDragAxis,
  resolveRtlDirection,
} from '../services/mushafPager';
import { fontId, QCF_TOTAL_PAGES } from '../services/qcfPackConfig';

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
  selectedAyah: number;
  listening: boolean;
  tracking: LiveTrackingSnapshot | null;
  /** Verdicts, notes and the cards of the ported correction system, fed live by the engine. */
  correction: CorrectionApi;
  hifdhMode: boolean;
  revealedKeys: ReadonlySet<string>;
  hintedKeys: ReadonlySet<string>;
  hiddenAnchorAyahs: ReadonlySet<number>;
  pausePromptWordKey: string | null;
  playingAyahKey: string | null;
  loadingAyahKey: string | null;
  onToggleAyahAudio: (surah: number, ayah: number) => void;
  onPlayAyahAudio: (surah: number, ayah: number) => void;
  /** `QuranInteractionService.handleWordTap` on a word of the page (application word index). */
  onWordTap: (surah: number, ayah: number, wordIndex: number) => void;
  onSelectPage: (page: number) => void;
  onSelectSurahAyah: (surah: number, ayah: number, wordIndex: number) => void;
  onPeekWord: (wordKey: string) => void;
  onToggleAnchorHidden: (ayah: number) => void;
}

const BISMILLAH_QPC_HAFS = 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ';
const REF_MEASURE_SIZE_PX = 100;

/** Nearest ancestor that can actually scroll vertically, or `null` when the layout is fixed. */
function findScrollableAncestor(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node) {
    if (node.scrollHeight > node.clientHeight + 1) {
      const { overflowY } = getComputedStyle(node);
      if (overflowY === 'auto' || overflowY === 'scroll') return node;
    }
    node = node.parentElement;
  }
  return document.scrollingElement && document.scrollingElement.scrollHeight > window.innerHeight + 1
    ? (document.scrollingElement as HTMLElement)
    : null;
}

function measureLineWidths(
  layout: MushafPageLayout,
  fontFamily: string,
): { widths: number[]; gaps: number[] } {
  const widths: number[] = [];
  const gaps: number[] = [];

  if (typeof document === 'undefined') {
    return { widths, gaps };
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return { widths, gaps };

  ctx.font = `${REF_MEASURE_SIZE_PX}px "${fontFamily}"`;

  for (const line of layout.lines) {
    if (line.line_type !== 'ayah' || !line.words || line.words.length === 0) continue;
    let totalW = 0;
    for (const w of line.words) {
      totalW += ctx.measureText(w.code_v2).width;
    }
    widths.push(totalW);
    gaps.push(Math.max(0, line.words.length - 1));
  }
  return { widths, gaps };
}

function computePageFitForLayout(
  layout: MushafPageLayout | null,
  fontFamily: string | null,
  pageNumber: number,
  containerWidth: number,
  containerHeight: number,
): MushafFitResult {
  if (!layout || !fontFamily || layout.page_number !== pageNumber) {
    return computeMushafPageFit({
      containerWidth,
      containerHeight,
      totalLines: pageNumber <= 2 ? 8 : 15,
      lineWidthsAtRefPx: [],
      lineGapCounts: [],
      maxFontSizePx: 46,
    });
  }
  const { widths, gaps } = measureLineWidths(layout, fontFamily);
  const hasCenteredAyah = layout.lines.some((l) => l.line_type === 'ayah' && l.is_centered);
  return computeMushafPageFit({
    containerWidth,
    containerHeight,
    totalLines: layout.total_lines,
    lineWidthsAtRefPx: widths,
    lineGapCounts: gaps,
    referenceFontSizePx: REF_MEASURE_SIZE_PX,
    minWordGapEm: hasCenteredAyah ? 0.14 : 0.08,
    maxFontSizePx: 46,
  });
}

interface GestureRefState {
  active: boolean;
  pointerId: number | null;
  startX: number;
  startY: number;
  axis: 'pending' | 'horizontal' | 'vertical';
  width: number;
  samples: Array<{ x: number; t: number }>;
  offsetPx: number;
  peekPage: number | null;
}

export function MushafCapsuleStage({
  chapter,
  mushafPage,
  qcfFontFamily,
  qcfFontLoaded,
  qcfFontError,
  qcfPageLayout,
  verses,
  selectedAyah,
  listening,
  tracking,
  correction,
  hifdhMode,
  revealedKeys,
  hintedKeys,
  hiddenAnchorAyahs,
  pausePromptWordKey,
  playingAyahKey,
  loadingAyahKey,
  onToggleAyahAudio,
  onPlayAyahAudio,
  onWordTap,
  onSelectPage,
  onSelectSurahAyah,
  onPeekWord,
  onToggleAnchorHidden,
}: MushafCapsuleStageProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const activePaneRef = useRef<HTMLDivElement | null>(null);
  const neighborPaneRef = useRef<HTMLDivElement | null>(null);
  const neighborDimRef = useRef<HTMLDivElement | null>(null);
  const edgeShadowRef = useRef<HTMLDivElement | null>(null);
  const pageBlockRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const glyphRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const prevRectRef = useRef<CapsuleRect | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef<boolean>(false);
  const suppressClickRef = useRef<boolean>(false);
  const settleTimerRef = useRef<number | null>(null);
  const pendingCommitPageRef = useRef<number | null>(null);
  const rafDragRef = useRef<number>(0);

  const gestureRef = useRef<GestureRefState>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    axis: 'pending',
    width: 360,
    samples: [],
    offsetPx: 0,
    peekPage: null,
  });

  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({
    w: 340,
    h: 600,
  });
  const [viewportWidth, setViewportWidth] = useState<number>(360);
  const [capsuleRect, setCapsuleRect] = useState<CapsuleRect | null>(null);
  const [peekPage, setPeekPage] = useState<number | null>(null);
  const [isDraggingUI, setIsDraggingUI] = useState<boolean>(false);

  // Strict rule: never render glyphs before the exact page QPC V2 font is fully loaded.
  const canRenderPage = Boolean(
    qcfFontLoaded &&
      qcfFontFamily &&
      qcfPageLayout &&
      qcfPageLayout.page_number === mushafPage,
  );

  // Measure viewport slot size cleanly
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const fullW = Math.max(200, Math.floor(box.width));
      // Subtract exact 10px horizontal side margins defined by spec
      const innerW = Math.max(120, Math.floor(box.width - 20));
      const innerH = Math.max(180, Math.floor(box.height));
      setViewportWidth((prev) => (prev === fullW ? prev : fullW));
      setContainerSize((prev) =>
        prev.w === innerW && prev.h === innerH ? prev : { w: innerW, h: innerH },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure exact rendered glyph widths in the loaded QPC V2 font -> compute ONE uniform font-size
  const fit = useMemo(() => {
    if (!canRenderPage) {
      return computePageFitForLayout(null, null, mushafPage, containerSize.w, containerSize.h);
    }
    return computePageFitForLayout(
      qcfPageLayout,
      qcfFontFamily,
      mushafPage,
      containerSize.w,
      containerSize.h,
    );
  }, [canRenderPage, containerSize.h, containerSize.w, mushafPage, qcfFontFamily, qcfPageLayout]);

  // Resolve adjacent peeking page synchronously from already-prefetched ±2 cache
  const neighborBundle = useMemo(() => {
    if (peekPage === null || peekPage < 1 || peekPage > QCF_TOTAL_PAGES) return null;
    const layout = MushafLayoutService.getCachedPage(peekPage);
    const loaded = QcfFontStorage.isPageFontLoaded(peekPage);
    const family = loaded ? fontId(peekPage) : null;
    if (!layout || !loaded || !family || layout.page_number !== peekPage) return null;
    const neighborFit = computePageFitForLayout(
      layout,
      family,
      peekPage,
      containerSize.w,
      containerSize.h,
    );
    return { page: peekPage, layout, family, fit: neighborFit };
  }, [containerSize.h, containerSize.w, peekPage]);

  // Direct GPU layer style writer — zero React re-renders during drag!
  const applyVisualTransform = useCallback(
    (offsetPx: number, width: number, transition?: { durationMs: number; easing: string } | null) => {
      const activeEl = activePaneRef.current;
      const neighborEl = neighborPaneRef.current;
      const dimEl = neighborDimRef.current;
      const shadowEl = edgeShadowRef.current;
      const visual = computePagerVisualState(offsetPx, width, mushafPage, QCF_TOTAL_PAGES);

      const tStyle = transition
        ? `transform ${transition.durationMs}ms ${transition.easing}`
        : 'none';
      const oStyle = transition
        ? `opacity ${transition.durationMs}ms ${transition.easing}`
        : 'none';

      if (activeEl) {
        activeEl.style.transition = tStyle;
        activeEl.style.transform = `translate3d(${visual.activeTranslateX.toFixed(2)}px, 0, 0)`;
      }

      if (neighborEl) {
        neighborEl.style.transition = tStyle;
        if (visual.direction) {
          neighborEl.style.transform = `translate3d(${visual.neighborTranslateX.toFixed(2)}px, 0, 0) scale(${visual.neighborScale.toFixed(4)})`;
          neighborEl.style.visibility = 'visible';
        } else {
          neighborEl.style.visibility = 'hidden';
        }
      }

      if (dimEl) {
        dimEl.style.transition = oStyle;
        dimEl.style.opacity = visual.direction ? visual.neighborDimOpacity.toFixed(3) : '0';
      }

      if (shadowEl) {
        shadowEl.style.transition = oStyle;
        shadowEl.style.opacity = visual.edgeShadowOpacity.toFixed(3);
        if (visual.shadowSide === 'left') {
          shadowEl.style.left = '-42px';
          shadowEl.style.right = 'auto';
          shadowEl.style.background =
            'linear-gradient(to left, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.36) 45%, rgba(0,0,0,0) 100%)';
          shadowEl.style.borderRight = '1px solid rgba(255,255,255,0.08)';
          shadowEl.style.borderLeft = '0';
        } else if (visual.shadowSide === 'right') {
          shadowEl.style.right = '-42px';
          shadowEl.style.left = 'auto';
          shadowEl.style.background =
            'linear-gradient(to right, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.36) 45%, rgba(0,0,0,0) 100%)';
          shadowEl.style.borderLeft = '1px solid rgba(255,255,255,0.08)';
          shadowEl.style.borderRight = '0';
        }
      }
    },
    [mushafPage],
  );

  // Immediately reset layers with zero flash once committed page becomes active
  useLayoutEffect(() => {
    if (pendingCommitPageRef.current !== null && mushafPage === pendingCommitPageRef.current) {
      pendingCommitPageRef.current = null;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      if (activePaneRef.current) {
        activePaneRef.current.style.transition = 'none';
        activePaneRef.current.style.transform = 'translate3d(0px, 0, 0)';
      }
      if (neighborPaneRef.current) {
        neighborPaneRef.current.style.transition = 'none';
        neighborPaneRef.current.style.visibility = 'hidden';
      }
      if (edgeShadowRef.current) {
        edgeShadowRef.current.style.transition = 'none';
        edgeShadowRef.current.style.opacity = '0';
      }
      if (neighborDimRef.current) {
        neighborDimRef.current.style.transition = 'none';
        neighborDimRef.current.style.opacity = '0';
      }
      setPeekPage(null);
      setIsDraggingUI(false);
    }
  }, [mushafPage]);

  // Keep layers aligned at rest if page changes via keyboard / Surah Index
  useEffect(() => {
    if (pendingCommitPageRef.current === null && !gestureRef.current.active) {
      if (activePaneRef.current) {
        activePaneRef.current.style.transition = 'none';
        activePaneRef.current.style.transform = 'translate3d(0px, 0, 0)';
      }
      if (edgeShadowRef.current) {
        edgeShadowRef.current.style.opacity = '0';
      }
      setPeekPage(null);
      setIsDraggingUI(false);
    }
  }, [mushafPage]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (rafDragRef.current) window.cancelAnimationFrame(rafDragRef.current);
    };
  }, []);

  const activeWordKey = useMemo(() => {
    return resolveCapsuleActiveWordKey({ tracking, verses, selectedAyah });
  }, [selectedAyah, tracking, verses]);

  const subwordProgress = tracking?.subwordProgress ?? (listening ? 0.14 : 1);

  const updateCapsulePosition = useCallback(() => {
    const block = pageBlockRef.current;
    if (!block || !activeWordKey || !canRenderPage || !listening) {
      setCapsuleRect(null);
      return;
    }
    const targetEl = wordRefs.current.get(activeWordKey);
    if (!targetEl) {
      setCapsuleRect(null);
      return;
    }

    const blockBox = block.getBoundingClientRect();
    const wordBox = targetEl.getBoundingClientRect();
    const glyphEl = glyphRefs.current.get(activeWordKey);
    let glyphBox: { left: number; top: number; width: number; height: number } | null = null;
    if (glyphEl) {
      try {
        const range = document.createRange();
        range.selectNodeContents(glyphEl);
        const rangeBox = range.getBoundingClientRect();
        glyphBox =
          rangeBox.width > 0 && rangeBox.height > 0 ? rangeBox : glyphEl.getBoundingClientRect();
      } catch {
        glyphBox = glyphEl.getBoundingClientRect();
      }
    }

    const placement = computeOpticalCapsuleRect({
      container: {
        left: blockBox.left,
        top: blockBox.top,
        scrollLeft: 0,
        scrollTop: 0,
      },
      wordBox,
      glyphBox,
      fontSizePx: fit.fontSizePx,
      prevRect: prevRectRef.current,
      renderMode: 'qpcV2',
    });

    if (!placement.rect) return;
    prevRectRef.current = placement.rect;
    setCapsuleRect(placement.rect);
  }, [activeWordKey, canRenderPage, fit.fontSizePx, listening]);

  useLayoutEffect(() => {
    updateCapsulePosition();
  }, [updateCapsulePosition, fit.fontSizePx, fit.lineHeightPx, qcfPageLayout, hifdhMode]);

  // Keep the active ayah centred while reciting: the QPC page fits the screen without scrolling,
  // so this only scrolls when the page block itself is inside a scrollable area (e.g. small
  // screens or zoomed text) and the active word has left the central band of the viewport.
  const activeAyahForScroll = listening ? tracking?.activeAyah ?? null : null;
  useEffect(() => {
    if (activeAyahForScroll === null || !activeWordKey) return;
    const el = wordRefs.current.get(activeWordKey);
    if (!el) return;
    const scroller = findScrollableAncestor(el);
    if (!scroller) return;
    const rect = el.getBoundingClientRect();
    const topBar = 68;
    const bottomBar = 80;
    const inBand = rect.top >= topBar && rect.bottom <= window.innerHeight - bottomBar;
    if (inBand) return;
    const targetTop = (window.innerHeight - topBar - bottomBar) / 2 + topBar - rect.height / 2;
    const delta = rect.top - targetTop;
    const nextTop = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + delta));
    scroller.scrollTo({ top: nextTop, behavior: 'smooth' });
  }, [activeAyahForScroll, activeWordKey]);

  // Copy handler: always copy independent QPC Hafs text, NEVER raw PUA display glyphs!
  const handleCopy = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const block = pageBlockRef.current;
    if (!block) return;

    const range = sel.getRangeAt(0);
    const buttons = block.querySelectorAll<HTMLElement>('[data-qpc-hafs]');
    const picked: string[] = [];
    buttons.forEach((btn) => {
      if (range.intersectsNode(btn)) {
        const txt = btn.getAttribute('data-qpc-hafs');
        if (txt) picked.push(txt);
      }
    });
    if (picked.length > 0) {
      e.preventDefault();
      e.clipboardData.setData('text/plain', picked.join(' '));
    }
  }, []);

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  // Real-time Pointer-driven RTL Mushaf Page-Turner (supports touch swipe + desktop mouse drag)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (listening || pendingCommitPageRef.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }

    const g = gestureRef.current;
    g.active = true;
    g.pointerId = e.pointerId;
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.axis = 'pending';
    g.width = viewportWidth;
    g.samples = [{ x: e.clientX, t: e.timeStamp }];
    g.offsetPx = 0;
    g.peekPage = null;
    suppressClickRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;

    const rawDx = e.clientX - g.startX;
    const rawDy = e.clientY - g.startY;

    if (g.axis === 'pending') {
      const axis = resolveDragAxis(rawDx, rawDy);
      if (axis === 'pending') return;
      if (axis === 'vertical') {
        g.active = false;
        g.pointerId = null;
        return;
      }
      g.axis = 'horizontal';
      suppressClickRef.current = true;
      cancelLongPress();
      setIsDraggingUI(true);
      try {
        viewportRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture not available
      }
    }

    const offsetPx = computeConstrainedDragOffset(rawDx, g.width, mushafPage, QCF_TOTAL_PAGES);
    g.offsetPx = offsetPx;
    g.samples.push({ x: e.clientX, t: e.timeStamp });
    if (g.samples.length > 8) g.samples.shift();

    const dir = resolveRtlDirection(offsetPx);
    const nextPeek =
      dir === 'next' && mushafPage < QCF_TOTAL_PAGES
        ? mushafPage + 1
        : dir === 'prev' && mushafPage > 1
          ? mushafPage - 1
          : null;

    if (nextPeek !== g.peekPage) {
      g.peekPage = nextPeek;
      setPeekPage(nextPeek);
    }

    if (!rafDragRef.current) {
      rafDragRef.current = window.requestAnimationFrame(() => {
        rafDragRef.current = 0;
        applyVisualTransform(gestureRef.current.offsetPx, gestureRef.current.width, null);
      });
    }
  };

  const finishPointerDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;

    const wasHorizontal = g.axis === 'horizontal';
    const capturedId = g.pointerId;
    const offsetPx = g.offsetPx;
    const width = g.width;
    const velocity = cancelled ? 0 : estimatePointerVelocity(g.samples);

    g.active = false;
    g.pointerId = null;
    g.axis = 'pending';
    g.samples = [];

    if (!wasHorizontal) return;

    try {
      if (viewportRef.current?.hasPointerCapture(capturedId)) {
        viewportRef.current.releasePointerCapture(capturedId);
      }
    } catch {
      // Ignore
    }

    if (rafDragRef.current) {
      window.cancelAnimationFrame(rafDragRef.current);
      rafDragRef.current = 0;
    }

    const decision = decidePagerSettle({
      dx: cancelled ? 0 : offsetPx,
      width,
      velocityPxPerMs: velocity,
      currentPage: mushafPage,
      totalPages: QCF_TOTAL_PAGES,
    });

    const easing = decision.commit ? PAGER_SETTLE_EASING : PAGER_CANCEL_EASING;
    applyVisualTransform(decision.settleOffsetPx, width, {
      durationMs: decision.durationMs,
      easing,
    });

    if (decision.commit) {
      pendingCommitPageRef.current = decision.targetPage;
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        onSelectPage(decision.targetPage);
      }, decision.durationMs);
    } else {
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        if (activePaneRef.current) {
          activePaneRef.current.style.transition = 'none';
          activePaneRef.current.style.transform = 'translate3d(0px, 0, 0)';
        }
        if (neighborPaneRef.current) {
          neighborPaneRef.current.style.transition = 'none';
          neighborPaneRef.current.style.visibility = 'hidden';
        }
        if (edgeShadowRef.current) {
          edgeShadowRef.current.style.opacity = '0';
        }
        setPeekPage(null);
        setIsDraggingUI(false);
      }, decision.durationMs);
    }

    // Clear click suppression after synthetic click dispatch turn
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 60);
  };

  const renderWordToken = (w: MushafPageWord, interactive: boolean) => {
    const isEndMarker = w.char_type_name === 'end';
    const isActiveSurah = !chapter || w.surah === chapter.id;
    const wordIndex = w.position - 1;
    const wKey = interactive && isActiveSurah && !isEndMarker ? `${w.ayah}:${wordIndex}` : null;
    const audioKey = `${w.surah}:${w.ayah}`;
    const isAudioActive =
      interactive && (playingAyahKey === audioKey || loadingAyahKey === audioKey);

    if (isEndMarker) {
      return (
        <button
          key={`end-${w.id}`}
          type="button"
          tabIndex={interactive ? 0 : -1}
          data-word-key={interactive ? w.location : undefined}
          data-qpc-hafs={interactive ? w.text_qpc_hafs : undefined}
          data-testid={
            interactive
              ? isActiveSurah
                ? `ayah-audio-btn-${w.ayah}`
                : `ayah-audio-btn-${w.surah}-${w.ayah}`
              : undefined
          }
          data-audio-state={
            interactive
              ? playingAyahKey === audioKey
                ? 'playing'
                : loadingAyahKey === audioKey
                  ? 'loading'
                  : 'idle'
              : undefined
          }
          onClick={(e) => {
            if (!interactive || suppressClickRef.current) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            onToggleAyahAudio(w.surah, w.ayah);
          }}
          aria-label={
            isAudioActive
              ? `إيقاف تلاوة الآية ${toArabicIndic(w.ayah)}`
              : `الآية ${toArabicIndic(w.ayah)} — اضغط للاستماع`
          }
          className={`mushaf-glyph-btn inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap border-0 bg-transparent p-0 align-baseline leading-none focus-visible:outline-1 focus-visible:outline-white/60 ${
            isAudioActive ? 'text-[#D4B483]' : 'text-white'
          }`}
        >
          <span aria-hidden="true" className="leading-none">
            {w.code_v2}
          </span>
        </button>
      );
    }

    // The word wears the ink of its verdict (`MushafView._dress`, mushaf_view.dart:301‑346): green,
    // yellow or red once it is recited, and nothing before.
    const verdict = wKey ? correction.verdictOf(w.surah, w.ayah, wordIndex) : null;

    const isFirstWordAnchor = wordIndex === 0;
    const isHinted = wKey ? hintedKeys.has(wKey) : false;
    // Hifdh: a hidden word is revealed the moment the engine places the reciter on it or rules on it.
    const isRevealedByRecite = wKey
      ? revealedKeys.has(wKey) || verdict !== null || Boolean(tracking?.placedWords?.[wKey])
      : false;
    const isMasked =
      Boolean(wKey) &&
      isActiveSurah &&
      hifdhMode &&
      !isRevealedByRecite &&
      !isHinted &&
      (!isFirstWordAnchor || hiddenAnchorAyahs.has(w.ayah));
    const isPausePrompt = Boolean(wKey) && hifdhMode && isMasked && pausePromptWordKey === wKey;

    let toneClass = 'text-white';
    if (isMasked) {
      toneClass = isPausePrompt ? 'hifdh-mask-pill hifdh-pause-prompt' : 'hifdh-mask-pill';
    } else if (isHinted && verdict === null) {
      toneClass =
        'text-[#93C5FD] underline decoration-[#60A5FA]/70 decoration-2 underline-offset-[6px]';
    } else if (verdict === 'correct') {
      toneClass = 'text-[#86EFAC]';
    } else if (verdict === 'tajweedWarning') {
      toneClass = 'text-[#FCD34D]';
    } else if (verdict === 'skipped') {
      toneClass = 'text-[#FCA5A5]';
    }

    return (
      <button
        key={`w-${w.id}`}
        type="button"
        tabIndex={interactive ? 0 : -1}
        ref={
          interactive
            ? (el) => {
                if (!wKey) return;
                if (el) wordRefs.current.set(wKey, el);
                else wordRefs.current.delete(wKey);
              }
            : undefined
        }
        data-word-key={interactive ? (wKey ?? w.location) : undefined}
        data-qcf-glyph="true"
        data-qpc-hafs={interactive ? w.text_qpc_hafs : undefined}
        data-masked={isMasked ? 'true' : 'false'}
        data-hinted={isHinted ? 'true' : 'false'}
        data-verdict={verdict ?? 'none'}
        data-pause-prompt={isPausePrompt ? 'true' : 'false'}
        onPointerDown={
          interactive
            ? () => {
                longPressFiredRef.current = false;
                cancelLongPress();
                if (hifdhMode && isFirstWordAnchor && isActiveSurah) {
                  longPressTimerRef.current = window.setTimeout(() => {
                    longPressFiredRef.current = true;
                    onToggleAnchorHidden(w.ayah);
                  }, 500);
                  return;
                }
                longPressTimerRef.current = window.setTimeout(() => {
                  longPressFiredRef.current = true;
                  onPlayAyahAudio(w.surah, w.ayah);
                }, 480);
              }
            : undefined
        }
        onPointerUp={interactive ? cancelLongPress : undefined}
        onPointerLeave={interactive ? cancelLongPress : undefined}
        onPointerCancel={interactive ? cancelLongPress : undefined}
        onClick={
          interactive
            ? () => {
                if (suppressClickRef.current) return;
                if (longPressFiredRef.current) {
                  longPressFiredRef.current = false;
                  return;
                }
                if (!isActiveSurah) {
                  onSelectSurahAyah(w.surah, w.ayah, wordIndex);
                  return;
                }
                if (wKey && isMasked) {
                  onPeekWord(wKey);
                  return;
                }
                onWordTap(w.surah, w.ayah, wordIndex);
              }
            : undefined
        }
        aria-label={
          isMasked
            ? `كلمة مخفية — الآية ${toArabicIndic(w.ayah)}`
            : isHinted
              ? `${w.text_qpc_hafs} — تلميح`
              : verdict === 'correct'
                ? `${w.text_qpc_hafs} — صحيحة`
                : verdict === 'tajweedWarning'
                  ? `${w.text_qpc_hafs} — ملاحظة تجويد`
                  : verdict === 'skipped'
                    ? `${w.text_qpc_hafs} — خطأ`
                    : w.text_qpc_hafs
        }
        className={`mushaf-glyph-btn relative inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap border-0 bg-transparent p-0 align-baseline leading-none focus-visible:outline-1 focus-visible:outline-white/60 ${toneClass}`}
      >
        <span
          ref={
            interactive
              ? (el) => {
                  if (!wKey) return;
                  if (el) glyphRefs.current.set(wKey, el);
                  else glyphRefs.current.delete(wKey);
                }
              : undefined
          }
          aria-hidden="true"
          className={`leading-none ${isMasked ? 'select-none opacity-0' : 'opacity-100'}`}
        >
          {w.code_v2}
        </span>
      </button>
    );
  };

  const renderPageLines = (
    pageNum: number,
    layout: MushafPageLayout,
    fontFamily: string,
    pageFit: MushafFitResult,
    interactive: boolean,
  ) => {
    return layout.lines.map((line) => {
      if (line.line_type === 'surah_name') {
        return (
          <div
            key={`p${pageNum}-l${line.line_number}`}
            data-line-number={line.line_number}
            data-line-type="surah_name"
            data-centered="true"
            className="flex w-full shrink-0 items-center justify-center overflow-hidden whitespace-nowrap text-center font-bold text-white"
            style={{
              height: `${pageFit.lineHeightPx}px`,
              fontSize: `${Math.round(pageFit.fontSizePx * 0.92 * 10) / 10}px`,
              lineHeight: 1,
              letterSpacing: 0,
            }}
          >
            سورة {line.surah_name}
          </div>
        );
      }

      if (line.line_type === 'basmallah') {
        return (
          <div
            key={`p${pageNum}-l${line.line_number}`}
            data-line-number={line.line_number}
            data-line-type="basmallah"
            data-centered="true"
            className="font-uthmani flex w-full shrink-0 items-center justify-center overflow-hidden whitespace-nowrap text-center text-white"
            style={{
              height: `${pageFit.lineHeightPx}px`,
              fontSize: `${Math.round(pageFit.fontSizePx * 0.96 * 10) / 10}px`,
              lineHeight: 1,
              letterSpacing: 0,
            }}
          >
            {BISMILLAH_QPC_HAFS}
          </div>
        );
      }

      const words = line.words ?? [];
      return (
        <div
          key={`p${pageNum}-l${line.line_number}`}
          data-line-number={line.line_number}
          data-line-type="ayah"
          data-centered={line.is_centered ? 'true' : 'false'}
          data-first-word-id={line.first_word_id ?? ''}
          data-last-word-id={line.last_word_id ?? ''}
          className={`flex w-full shrink-0 flex-nowrap items-center text-white ${
            line.is_centered ? 'justify-center' : 'justify-between'
          }`}
          style={{
            height: `${pageFit.lineHeightPx}px`,
            fontFamily: `"${fontFamily}"`,
            fontSize: `${pageFit.fontSizePx}px`,
            lineHeight: 1,
            letterSpacing: 0,
            gap: line.is_centered ? '0.12em' : '0px',
            fontFeatureSettings: '"kern" 1, "liga" 1, "calt" 1',
            fontSynthesis: 'none',
            textRendering: 'geometricPrecision',
          }}
        >
          {words.map((w) => renderWordToken(w, interactive))}
        </div>
      );
    });
  };

  return (
    <div
      ref={viewportRef}
      data-testid="mushaf-sheet"
      data-dragging={isDraggingUI ? 'true' : 'false'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishPointerDrag(e, false)}
      onPointerCancel={(e) => finishPointerDrag(e, true)}
      onCopy={handleCopy}
      className={`fixed inset-x-0 z-10 overflow-hidden bg-black ${
        isDraggingUI ? 'cursor-grabbing select-none' : 'cursor-grab'
      }`}
      style={{
        top: 'calc(env(safe-area-inset-top, 0px) + 56px)',
        bottom: 'calc(env(safe-area-inset-bottom, 0px) + 67px)',
        touchAction: 'pan-y',
      }}
    >
      {/* Peeking Neighbor Sheet Layer (renders underneath active sheet during RTL drag) */}
      <div
        ref={neighborPaneRef}
        aria-hidden="true"
        data-testid="mushaf-neighbor-pane"
        data-peek-page={peekPage ?? ''}
        className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black px-[10px]"
        style={{
          visibility: peekPage !== null ? 'visible' : 'hidden',
          transformOrigin: 'center center',
          willChange: 'transform',
        }}
      >
        {neighborBundle ? (
          <div
            dir="rtl"
            className="mushaf-qpc-text relative flex flex-col justify-center bg-black text-white"
            style={{
              width: `${neighborBundle.fit.contentWidthPx}px`,
              maxWidth: '100%',
              height: `${neighborBundle.fit.totalBlockHeightPx}px`,
            }}
          >
            {renderPageLines(
              neighborBundle.page,
              neighborBundle.layout,
              neighborBundle.family,
              neighborBundle.fit,
              false,
            )}
          </div>
        ) : peekPage !== null ? (
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/15 border-t-white/70" />
        ) : null}

        {/* Subtle depth veil fading out smoothly as the revealed page rises into full clarity */}
        <div
          ref={neighborDimRef}
          className="pointer-events-none absolute inset-0 bg-black"
          style={{ opacity: 0, willChange: 'opacity' }}
        />
      </div>

      {/* Active Sheet Layer (tracks finger / pointer 1:1 in real time) */}
      <div
        ref={activePaneRef}
        className="absolute inset-0 flex items-center justify-center bg-black px-[10px]"
        style={{
          transform: 'translate3d(0px, 0, 0)',
          willChange: isDraggingUI ? 'transform' : 'auto',
        }}
      >
        {/* Subtle crisp cast shadow + paper-rim highlight on the active sheet's trailing edge */}
        <div
          ref={edgeShadowRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-[42px]"
          style={{ opacity: 0, willChange: 'opacity' }}
        />

        {/* Strict Font Gate: NEVER show Quran text before its exact QPC V2 font is loaded */}
        {!canRenderPage ? (
          qcfFontError ? (
            <div
              role="alert"
              data-testid="mushaf-font-error"
              className="max-w-xs rounded-2xl bg-[#161616] px-5 py-4 text-center text-xs leading-relaxed text-white"
            >
              {qcfFontError}
            </div>
          ) : (
            <div
              data-testid="mushaf-page-loader"
              aria-label={`جارٍ تحميل الصفحة ${toArabicIndic(mushafPage)}`}
              className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-white"
            />
          )
        ) : (
          <div
            ref={pageBlockRef}
            dir="rtl"
            data-testid="mushaf-verses-stage"
            data-mushaf-page={mushafPage}
            data-qcf-font={qcfFontFamily ?? ''}
            data-qcf-ready="true"
            data-qcf-render-mode="qpcV2"
            data-line-count={qcfPageLayout!.lines.length}
            data-font-size={fit.fontSizePx}
            data-line-height={fit.lineHeightPx}
            className="mushaf-qpc-text relative flex flex-col justify-center bg-black text-white"
            style={{
              width: `${fit.contentWidthPx}px`,
              maxWidth: '100%',
              height: `${fit.totalBlockHeightPx}px`,
            }}
          >
            {/* Active word frosted tracking lens shown only during live recitation */}
            {listening && capsuleRect && (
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
                  opacity: 1,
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

            {renderPageLines(mushafPage, qcfPageLayout!, qcfFontFamily!, fit, true)}
          </div>
        )}
      </div>

    </div>
  );
}
