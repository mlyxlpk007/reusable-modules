import assert from 'node:assert/strict';
import { canvasStage, logicalPoint, anchorScroll, panScroll, visibleLogicalBounds, stepZoom } from './canvasGeometry.js';

let checks = 0;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
function test(name, action) { action(); checks++; console.log(`PASS ${name}`); }

test('a small screen is centered on both axes with exact pointer coordinates', () => {
  const stage = canvasStage({ width: 128, height: 64 }, { width: 800, height: 450 }, 1);
  assert.equal(stage.width, 800); assert.equal(stage.height, 450);
  assert.equal(stage.insetX, 336); assert.equal(stage.insetY, 193);
  assert.deepEqual(logicalPoint({ x: 400, y: 225 }, stage), { x: 64, y: 32 });
  assert.deepEqual(logicalPoint({ x: 336, y: 193 }, stage), { x: 0, y: 0 });
  assert.deepEqual(visibleLogicalBounds(stage, { width: 128, height: 64 }), { left: 0, top: 0, right: 128, bottom: 64 });
});

test('only the oversized axis scrolls and hit/drop coordinates include gutters and scroll', () => {
  const screen = { width: 1000, height: 100 }, stage = canvasStage(screen, { width: 800, height: 450 }, 1);
  assert.equal(stage.width, 1064); assert.equal(stage.height, 450);
  assert.equal(stage.insetX, 32); assert.equal(stage.insetY, 175);
  assert.deepEqual(logicalPoint({ x: 10, y: 175 }, stage, { left: 200, top: 0 }), { x: 178, y: 0 });
  assert.deepEqual(visibleLogicalBounds(stage, screen, { left: 200, top: 0 }), { left: 168, top: 0, right: 968, bottom: 100 });
});

test('fit supports fractional scale and extremely wide LED strips without an artificial minimum zoom', () => {
  for (const screen of [{ width: 1920, height: 1080 }, { width: 1000, height: 10000 }, { width: 16777216, height: 1 }]) {
    const stage = canvasStage(screen, { width: 320, height: 240 }, 0);
    assert.equal(stage.padding, 16); assert.ok(stage.factor > 0 && stage.factor < 1);
    assert.ok(stage.screenWidth <= stage.viewportWidth - 32 + 1e-8);
    assert.ok(stage.screenHeight <= stage.viewportHeight - 32 + 1e-8);
    assert.equal(stage.width, stage.viewportWidth); assert.equal(stage.height, stage.viewportHeight);
  }
});

test('zoom keeps the pointer over the same logical pixel when centering becomes scrolling', () => {
  const screen = { width: 128, height: 64 }, viewport = { width: 800, height: 450 };
  const before = canvasStage(screen, viewport, 1), after = canvasStage(screen, viewport, 8), position = { x: 416, y: 225 };
  const logical = logicalPoint(position, before), scroll = anchorScroll(after, logical, position), actual = logicalPoint(position, after, scroll);
  assert.deepEqual(logical, { x: 80, y: 32 }); assert.deepEqual(scroll, { left: 256, top: 63 });
  close(actual.x, logical.x); close(actual.y, logical.y);
  assert.deepEqual(anchorScroll(after, { x: 96, y: 32 }, { x: 432, y: 225 }), { left: 288, top: 63 }, 'anchors beyond the scroll extent clamp instead of exposing blank space');
});

test('toolbar zoom and panel resizing preserve the visible center whenever scroll bounds permit it', () => {
  const screen = { width: 1000, height: 100 }, before = canvasStage(screen, { width: 800, height: 450 }, 1);
  const logical = logicalPoint({ x: 400, y: 225 }, before, { left: 200, top: 0 });
  const after = canvasStage(screen, { width: 1100, height: 600 }, 2), position = { x: 550, y: 300 };
  const scroll = anchorScroll(after, logical, position), actual = logicalPoint(position, after, scroll);
  assert.equal(scroll.left, 618); assert.equal(scroll.top, 0);
  close(actual.x, logical.x); close(actual.y, logical.y);
});

test('space/middle dragging pans by CSS pixels and preserves the grabbed logical point', () => {
  const stage = canvasStage({ width: 320, height: 240 }, { width: 400, height: 300 }, 3);
  const scroll = { left: 100, top: 80 }, start = { x: 200, y: 150 }, current = { x: 160, y: 110 };
  const next = panScroll(stage, scroll, start, current);
  assert.deepEqual(next, { left: 140, top: 120 });
  const before = logicalPoint(start, stage, scroll), after = logicalPoint(current, stage, next);
  close(before.x, after.x); close(before.y, after.y);
  assert.deepEqual(panScroll(stage, scroll, start, { x: 10000, y: -10000 }), { left: 0, top: stage.height - stage.viewportHeight });
});

test('move, resize, marquee and handles all use the same inverse factor at fractional and integer zoom', () => {
  for (const factor of [.5, 3, 8.5]) {
    const stage = canvasStage({ width: 1000, height: 800 }, { width: 600, height: 450 }, factor), scroll = { left: 40, top: 20 };
    const first = logicalPoint({ x: 200, y: 150 }, stage, scroll), last = logicalPoint({ x: 224, y: 174 }, stage, scroll);
    close(last.x - first.x, 24 / factor); close(last.y - first.y, 24 / factor);
    const handle = { x: stage.insetX + 20 * factor - scroll.left, y: stage.insetY + 10 * factor - scroll.top };
    const logical = logicalPoint(handle, stage, scroll); close(logical.x, 20); close(logical.y, 10);
  }
});

test('virtual pixel/grid bounds remain within the logical screen at scroll and gutter extremes', () => {
  for (const factor of [.25, 1, 5, 32]) {
    const screen = { width: 256, height: 128 }, stage = canvasStage(screen, { width: 640, height: 480 }, factor);
    for (const scroll of [{ left: 0, top: 0 }, { left: stage.width - stage.viewportWidth, top: stage.height - stage.viewportHeight }]) {
      const bounds = visibleLogicalBounds(stage, screen, scroll);
      assert.ok(bounds.left >= 0 && bounds.left <= bounds.right && bounds.right <= screen.width);
      assert.ok(bounds.top >= 0 && bounds.top <= bounds.bottom && bounds.bottom <= screen.height);
    }
  }
});

test('zoom steps stay directional for auto/fractional scales and clamp safely at the extremes', () => {
  assert.equal(stepZoom(.01, 1), 1 / 64); assert.equal(stepZoom(.01, -1), .01);
  assert.equal(stepZoom(.75, 1), 1); assert.equal(stepZoom(.75, -1), .5);
  assert.equal(stepZoom(2, 1), 3); assert.equal(stepZoom(2, -1), 1);
  assert.equal(stepZoom(100, 1), 100);
});

console.log(`${checks} canvas geometry checks passed.`);
