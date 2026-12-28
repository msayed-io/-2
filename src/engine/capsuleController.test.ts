import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOpticalCapsuleRect,
  resolveCapsuleActiveWordKey,
  resolveCapsuleTransitionMs,
  resolveSafeAutoPageTarget,
} from './index';

test('computeOpticalCapsuleRect centers strictly around tight glyphBox when provided and triggers ghost on line wrap', () => {
  const container = { left: 0, top: 0, scrollLeft: 0, scrollTop: 0 };
  // Button line-box has extra upper ascender headroom compared to tight glyph bounds
  const wordBox = { left: 200, top: 100, width: 64, height: 52 };
  const glyphBox = { left: 204, top: 114, width: 56, height: 32 };

  const first = computeOpticalCapsuleRect({
    container,
    wordBox,
    glyphBox,
    fontSizePx: 36,
    prevRect: null,
    renderMode: 'qpcV2',
  });

  assert.ok(first.rect);
  const glyphCenterX = glyphBox.left + glyphBox.width / 2;
  const glyphCenterY = glyphBox.top + glyphBox.height / 2;
  const expectedOpticalOffsetY = Math.round(36 * 0.08 * 10) / 10;
  const pillCenterX = first.rect.x + first.rect.w / 2;
  const pillCenterY = first.rect.y + first.rect.h / 2;
  assert.ok(Math.abs(pillCenterX - glyphCenterX) <= 0.2);
  assert.ok(Math.abs(pillCenterY - (glyphCenterY + expectedOpticalOffsetY)) <= 0.2);
  assert.equal(first.isLineWrap, false);

  // Move to next line (> 55% height offset) -> triggers ghostRect
  const second = computeOpticalCapsuleRect({
    container,
    wordBox: { left: 310, top: 190, width: 70, height: 52 },
    glyphBox: { left: 314, top: 204, width: 62, height: 32 },
    fontSizePx: 36,
    prevRect: first.rect,
    renderMode: 'qpcV2',
  });

  assert.equal(second.isLineWrap, true);
  assert.deepEqual(second.ghostRect, first.rect);
});

test('resolveSafeAutoPageTarget never flips backward onto an earlier page while advancing forward stays enabled', () => {
  // Reciter is on page 345 starting at ayah 35; spurious activeAyah=12 on page 342 must NEVER flip back
  const backwardBlocked = resolveSafeAutoPageTarget({
    listening: true,
    activeAyah: 12,
    selectedAyah: 35,
    currentPage: 345,
    surahPages: [342, 349],
    hasAyahOnCurrentPage: false,
    cachedTargetPage: 342,
  });
  assert.equal(backwardBlocked, null);

  // Advancing forward onto next cached page works cleanly
  const forwardPage = resolveSafeAutoPageTarget({
    listening: true,
    activeAyah: 44,
    selectedAyah: 35,
    currentPage: 345,
    surahPages: [342, 349],
    hasAyahOnCurrentPage: false,
    cachedTargetPage: 346,
  });
  assert.equal(forwardPage, 346);
});

test('resolveCapsuleActiveWordKey & resolveCapsuleTransitionMs handle idle and live states cleanly', () => {
  assert.equal(
    resolveCapsuleActiveWordKey({
      tracking: { activeAyah: 5, activeWordKey: '5:2' },
      verses: [{ ayah: 4 }, { ayah: 5 }],
      selectedAyah: 4,
    }),
    '5:2',
  );
  assert.equal(
    resolveCapsuleActiveWordKey({
      tracking: null,
      verses: [{ ayah: 4 }, { ayah: 5 }],
      selectedAyah: 5,
    }),
    '5:0',
  );
  assert.equal(resolveCapsuleTransitionMs(null), 115);
  assert.equal(resolveCapsuleTransitionMs({ estimatedTransitionMs: 74 }), 74);
});
