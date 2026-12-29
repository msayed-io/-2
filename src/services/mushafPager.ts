import { QCF_TOTAL_PAGES } from './qcfPackConfig';

export type PagerDirection = 'next' | 'prev' | null;

export interface PagerGestureInput {
  dx: number;
  width: number;
  velocityPxPerMs: number;
  currentPage: number;
  totalPages?: number;
  distanceRatioThreshold?: number;
  velocityThresholdPxPerMs?: number;
  minFlickDistancePx?: number;
}

export interface PagerDecision {
  direction: PagerDirection;
  commit: boolean;
  targetPage: number;
  /** Offset in px the active page should animate to (0 for cancel, ±width for commit). */
  settleOffsetPx: number;
  /** Clamped transition duration in ms tuned to remaining distance. */
  durationMs: number;
}

export interface PagerVisualState {
  direction: PagerDirection;
  /** 0 at rest, 1 at full page turn. */
  progress: number;
  /** Horizontal translateX in px for the active page sheet. */
  activeTranslateX: number;
  /** Horizontal translateX in px for the revealed neighbor sheet. */
  neighborTranslateX: number;
  /** Subtle scale for the revealed neighbor sheet (0.978 -> 1.0). */
  neighborScale: number;
  /** Dim overlay opacity on the revealed neighbor sheet (0.48 -> 0). */
  neighborDimOpacity: number;
  /** Soft trailing-edge sheet shadow opacity (0..1). */
  edgeShadowOpacity: number;
  /** Which side of the active sheet carries the cast shadow. */
  shadowSide: 'left' | 'right' | null;
}

export const PAGER_DRAG_START_SLOP_PX = 8;
export const PAGER_AXIS_LOCK_RATIO = 1.15;
export const PAGER_SETTLE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const PAGER_CANCEL_EASING = 'cubic-bezier(0.25, 1, 0.5, 1)';

/**
 * Classifies an initial pointer displacement as horizontal page drag, vertical gesture, or undecided.
 */
export function resolveDragAxis(
  dx: number,
  dy: number,
  slopPx = PAGER_DRAG_START_SLOP_PX,
  axisRatio = PAGER_AXIS_LOCK_RATIO,
): 'horizontal' | 'vertical' | 'pending' {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < slopPx && absY < slopPx) return 'pending';
  if (absX >= absY * axisRatio) return 'horizontal';
  if (absY >= absX * axisRatio) return 'vertical';
  return 'pending';
}

/**
 * Maps raw horizontal pointer delta to RTL Mushaf page direction.
 * In an Arabic Mushaf, dragging left-to-right (dx > 0) turns forward to page N+1.
 * Dragging right-to-left (dx < 0) turns backward to page N-1.
 */
export function resolveRtlDirection(dx: number): PagerDirection {
  if (dx > 0) return 'next';
  if (dx < 0) return 'prev';
  return null;
}

/**
 * Applies smooth asymptotic rubber-band resistance when dragging past page 1 or page 604.
 */
export function computeConstrainedDragOffset(
  rawDx: number,
  width: number,
  currentPage: number,
  totalPages = QCF_TOTAL_PAGES,
): number {
  const safeW = Math.max(1, width);
  const clampedRaw = Math.max(-safeW, Math.min(safeW, rawDx));

  const goingPastEnd = clampedRaw > 0 && currentPage >= totalPages;
  const goingPastStart = clampedRaw < 0 && currentPage <= 1;

  if (!goingPastEnd && !goingPastStart) {
    return clampedRaw;
  }

  const maxOverscroll = Math.min(68, safeW * 0.18);
  const abs = Math.abs(clampedRaw);
  const damped = maxOverscroll * (1 - 1 / (1 + abs / (maxOverscroll * 2.2)));
  return clampedRaw > 0 ? damped : -damped;
}

/**
 * Decides whether a pointer release commits to turning the page or springs back cleanly.
 */
export function decidePagerSettle(input: PagerGestureInput): PagerDecision {
  const totalPages = input.totalPages ?? QCF_TOTAL_PAGES;
  const safeW = Math.max(1, input.width);
  const ratioThreshold = input.distanceRatioThreshold ?? 0.22;
  const velocityThreshold = input.velocityThresholdPxPerMs ?? 0.42;
  const minFlickDistance = input.minFlickDistancePx ?? 24;

  const dir = resolveRtlDirection(input.dx);
  const canGoNext = input.currentPage < totalPages;
  const canGoPrev = input.currentPage > 1;
  const allowed = (dir === 'next' && canGoNext) || (dir === 'prev' && canGoPrev);

  if (!dir || !allowed) {
    const remainingRatio = Math.min(1, Math.abs(input.dx) / safeW);
    return {
      direction: null,
      commit: false,
      targetPage: input.currentPage,
      settleOffsetPx: 0,
      durationMs: Math.round(200 + remainingRatio * 100),
    };
  }

  const absDx = Math.abs(input.dx);
  const distPassed = absDx >= safeW * ratioThreshold;
  const sameSignVelocity =
    (dir === 'next' && input.velocityPxPerMs >= velocityThreshold) ||
    (dir === 'prev' && input.velocityPxPerMs <= -velocityThreshold);
  const flickPassed = sameSignVelocity && absDx >= minFlickDistance;

  if (distPassed || flickPassed) {
    const settleOffsetPx = dir === 'next' ? safeW : -safeW;
    const targetPage = dir === 'next' ? input.currentPage + 1 : input.currentPage - 1;
    const remainingPx = Math.max(0, safeW - absDx);
    const speedFactor = Math.min(1.6, Math.max(0.75, Math.abs(input.velocityPxPerMs) / 0.8));
    const baseMs = 190 + (remainingPx / safeW) * 140;
    const durationMs = Math.round(Math.max(190, Math.min(330, baseMs / Math.sqrt(speedFactor))));
    return {
      direction: dir,
      commit: true,
      targetPage,
      settleOffsetPx,
      durationMs,
    };
  }

  const returnedRatio = Math.min(1, absDx / safeW);
  return {
    direction: dir,
    commit: false,
    targetPage: input.currentPage,
    settleOffsetPx: 0,
    durationMs: Math.round(Math.max(185, Math.min(275, 185 + returnedRatio * 90))),
  };
}

/**
 * Computes GPU-friendly transform & opacity parameters for the active sheet and peeking neighbor.
 * Active page slides over the neighbor like a real sheet, while the neighbor subtly settles up
 * from 0.98 scale and mild parallax with a gentle depth veil fading cleanly to zero.
 */
export function computePagerVisualState(
  offsetPx: number,
  width: number,
  currentPage: number,
  totalPages = QCF_TOTAL_PAGES,
): PagerVisualState {
  const safeW = Math.max(1, width);
  const rawDir = resolveRtlDirection(offsetPx);
  const canShowNeighbor =
    (rawDir === 'next' && currentPage < totalPages) ||
    (rawDir === 'prev' && currentPage > 1);

  if (!rawDir || !canShowNeighbor) {
    return {
      direction: null,
      progress: 0,
      activeTranslateX: offsetPx,
      neighborTranslateX: 0,
      neighborScale: 1,
      neighborDimOpacity: 0,
      edgeShadowOpacity: 0,
      shadowSide: null,
    };
  }

  const progress = Math.max(0, Math.min(1, Math.abs(offsetPx) / safeW));
  const parallaxDistance = safeW * 0.16;
  const neighborTranslateX =
    (rawDir === 'next'
      ? -parallaxDistance * (1 - progress)
      : parallaxDistance * (1 - progress)) || 0;

  const neighborScale = 0.976 + 0.024 * progress;
  const neighborDimOpacity = 0.44 * (1 - progress);
  // Shadow peaks smoothly in the middle of the turn and softens right at rest/finish
  const edgeShadowOpacity = Math.min(1, Math.sin(progress * Math.PI) * 1.15);

  return {
    direction: rawDir,
    progress,
    activeTranslateX: offsetPx,
    neighborTranslateX,
    neighborScale,
    neighborDimOpacity,
    edgeShadowOpacity,
    shadowSide: rawDir === 'next' ? 'left' : 'right',
  };
}

/**
 * Estimates recent horizontal velocity in px/ms from a short sliding buffer of pointer samples.
 */
export function estimatePointerVelocity(
  samples: ReadonlyArray<{ x: number; t: number }>,
): number {
  if (samples.length < 2) return 0;
  const latest = samples[samples.length - 1];
  // Look back up to 90ms for a clean, noise-resistant instantaneous velocity estimate
  let earliest = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    if (latest.t - samples[i].t <= 90) {
      earliest = samples[i];
    } else {
      break;
    }
  }
  const dt = latest.t - earliest.t;
  if (dt <= 4) return 0;
  return (latest.x - earliest.x) / dt;
}
