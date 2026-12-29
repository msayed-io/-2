import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeConstrainedDragOffset,
  computePagerVisualState,
  decidePagerSettle,
  estimatePointerVelocity,
  resolveDragAxis,
  resolveRtlDirection,
} from './mushafPager';

describe('mushafPager RTL gesture & animation math', () => {
  it('disambiguates horizontal drags from taps and vertical motion', () => {
    assert.equal(resolveDragAxis(2, 3), 'pending');
    assert.equal(resolveDragAxis(14, 4), 'horizontal');
    assert.equal(resolveDragAxis(-12, 3), 'horizontal');
    assert.equal(resolveDragAxis(4, 15), 'vertical');
    assert.equal(resolveDragAxis(10, 10), 'pending');
  });

  it('maps drag direction using Arabic RTL Mushaf reading order', () => {
    assert.equal(resolveRtlDirection(45), 'next');
    assert.equal(resolveRtlDirection(-45), 'prev');
    assert.equal(resolveRtlDirection(0), null);
  });

  it('passes through in-bounds drag and rubber-bands at page 1 and page 604', () => {
    assert.equal(computeConstrainedDragOffset(120, 360, 3, 604), 120);
    assert.equal(computeConstrainedDragOffset(-120, 360, 3, 604), -120);

    const pastStart = computeConstrainedDragOffset(-200, 360, 1, 604);
    assert.ok(pastStart < 0 && pastStart > -70, `expected bounded rubber-band, got ${pastStart}`);

    const pastEnd = computeConstrainedDragOffset(200, 360, 604, 604);
    assert.ok(pastEnd > 0 && pastEnd < 70, `expected bounded rubber-band, got ${pastEnd}`);
  });

  it('commits on distance threshold or fast same-direction flick, and springs back otherwise', () => {
    const byDist = decidePagerSettle({
      dx: 95,
      width: 360,
      velocityPxPerMs: 0.05,
      currentPage: 3,
    });
    assert.equal(byDist.commit, true);
    assert.equal(byDist.targetPage, 4);
    assert.equal(byDist.settleOffsetPx, 360);
    assert.ok(byDist.durationMs >= 190 && byDist.durationMs <= 330);

    const byFlick = decidePagerSettle({
      dx: -42,
      width: 360,
      velocityPxPerMs: -0.75,
      currentPage: 3,
    });
    assert.equal(byFlick.commit, true);
    assert.equal(byFlick.targetPage, 2);
    assert.equal(byFlick.settleOffsetPx, -360);

    const shortDrag = decidePagerSettle({
      dx: 38,
      width: 360,
      velocityPxPerMs: 0.08,
      currentPage: 3,
    });
    assert.equal(shortDrag.commit, false);
    assert.equal(shortDrag.targetPage, 3);
    assert.equal(shortDrag.settleOffsetPx, 0);

    const blockedStart = decidePagerSettle({
      dx: -200,
      width: 360,
      velocityPxPerMs: -1.2,
      currentPage: 1,
    });
    assert.equal(blockedStart.commit, false);
    assert.equal(blockedStart.targetPage, 1);

    const blockedEnd = decidePagerSettle({
      dx: 200,
      width: 360,
      velocityPxPerMs: 1.2,
      currentPage: 604,
    });
    assert.equal(blockedEnd.commit, false);
    assert.equal(blockedEnd.targetPage, 604);
  });

  it('computes continuous parallax, scale, veil dim, and trailing edge shadow', () => {
    const midNext = computePagerVisualState(180, 360, 3, 604);
    assert.equal(midNext.direction, 'next');
    assert.equal(midNext.progress, 0.5);
    assert.equal(midNext.shadowSide, 'left');
    assert.ok(midNext.neighborTranslateX < 0);
    assert.ok(midNext.neighborScale > 0.98 && midNext.neighborScale < 1);
    assert.ok(midNext.neighborDimOpacity > 0 && midNext.neighborDimOpacity < 0.44);
    assert.ok(midNext.edgeShadowOpacity > 0.9);

    const fullNext = computePagerVisualState(360, 360, 3, 604);
    assert.equal(fullNext.progress, 1);
    assert.equal(fullNext.neighborTranslateX, 0);
    assert.equal(fullNext.neighborScale, 1);
    assert.equal(fullNext.neighborDimOpacity, 0);

    const midPrev = computePagerVisualState(-180, 360, 3, 604);
    assert.equal(midPrev.direction, 'prev');
    assert.equal(midPrev.shadowSide, 'right');
    assert.ok(midPrev.neighborTranslateX > 0);
  });

  it('estimates horizontal pointer velocity from recent samples', () => {
    assert.equal(estimatePointerVelocity([{ x: 10, t: 100 }]), 0);
    const v = estimatePointerVelocity([
      { x: 0, t: 0 },
      { x: 20, t: 100 },
      { x: 60, t: 140 },
    ]);
    assert.ok(Math.abs(v - 1.0) < 0.01, `expected ~1.0 px/ms, got ${v}`);
  });
});
