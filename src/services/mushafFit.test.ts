import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMushafPageFit, REF_LINE_PITCH_TO_WIDTH_RATIO } from './mushafFit';

test('computeMushafPageFit respects 360px reference pitch (~36.5px) and fits 15 lines without scroll', () => {
  const fit = computeMushafPageFit({
    containerWidth: 340,
    containerHeight: 620,
    totalLines: 15,
    lineWidthsAtRefPx: [1400, 1520, 1380],
    lineGapCounts: [8, 9, 7],
  });

  assert.ok(Math.abs(fit.lineHeightPx - 360 * REF_LINE_PITCH_TO_WIDTH_RATIO) < 0.2);
  assert.ok(fit.totalBlockHeightPx <= 620);
  assert.ok(fit.fontSizePx > 16 && fit.fontSizePx < 28);
});

test('computeMushafPageFit shrinks uniformly when widest line exceeds narrow 320px viewport', () => {
  const fit320 = computeMushafPageFit({
    containerWidth: 300,
    containerHeight: 600,
    totalLines: 15,
    lineWidthsAtRefPx: [1550, 1620, 1480],
    lineGapCounts: [10, 11, 9],
  });

  const fit430 = computeMushafPageFit({
    containerWidth: 410,
    containerHeight: 780,
    totalLines: 15,
    lineWidthsAtRefPx: [1550, 1620, 1480],
    lineGapCounts: [10, 11, 9],
  });

  assert.equal(fit320.boundBy, 'width');
  assert.ok(fit320.fontSizePx < fit430.fontSizePx);
  // Confirm widest line + min gaps fits strictly inside 300px
  const renderedWidth = (1620 / 100) * fit320.fontSizePx + 11 * 0.08 * fit320.fontSizePx;
  assert.ok(renderedWidth <= 300.01, `Rendered width ${renderedWidth} must fit 300px`);
});

test('computeMushafPageFit shrinks uniformly when short viewport height constrains 15 lines', () => {
  const fit = computeMushafPageFit({
    containerWidth: 410,
    containerHeight: 450,
    totalLines: 15,
    lineWidthsAtRefPx: [1100],
    lineGapCounts: [8],
  });

  assert.equal(fit.boundBy, 'height');
  assert.ok(fit.lineHeightPx <= 30.0);
  assert.ok(fit.totalBlockHeightPx <= 450.0);
});

test('computeMushafPageFit keeps 8-line pages (1 and 2) centered and unclipped', () => {
  const fit = computeMushafPageFit({
    containerWidth: 340,
    containerHeight: 620,
    totalLines: 8,
    lineWidthsAtRefPx: [980, 1050, 620],
    lineGapCounts: [5, 6, 2],
  });

  assert.ok(fit.totalBlockHeightPx <= 620);
  assert.ok(fit.fontSizePx >= 18);
});
