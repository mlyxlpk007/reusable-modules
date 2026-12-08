const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const positive = value => Number.isFinite(Number(value)) ? Math.max(1, Number(value)) : 1;
export const ZOOM_STEPS = Object.freeze([1 / 64, .125, .25, .5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 32, 48, 64, 100]);

// All distances here are CSS pixels; logical pixels are converted only at the
// boundary. A large screen scrolls independently on each axis, while a small
// screen has equal gutters on both sides of that axis.
export function canvasStage(screen, viewport, zoom = 0) {
  const viewportWidth = positive(viewport.width), viewportHeight = positive(viewport.height);
  const padding = viewportWidth < 480 ? 16 : 32;
  const fit = Math.min(Math.max(1, viewportWidth - padding * 2) / positive(screen.width), Math.max(1, viewportHeight - padding * 2) / positive(screen.height));
  const factor = Number.isFinite(Number(zoom)) && Number(zoom) > 0 ? Math.min(100, Number(zoom)) : Math.min(fit, 100);
  const screenWidth = positive(screen.width) * factor, screenHeight = positive(screen.height) * factor;
  const width = Math.max(viewportWidth, screenWidth + padding * 2), height = Math.max(viewportHeight, screenHeight + padding * 2);
  return { factor, width, height, viewportWidth, viewportHeight, screenWidth, screenHeight, insetX: (width - screenWidth) / 2, insetY: (height - screenHeight) / 2, padding };
}

export function logicalPoint(position, stage, scroll = {}) {
  return { x: ((scroll.left || 0) + position.x - stage.insetX) / stage.factor, y: ((scroll.top || 0) + position.y - stage.insetY) / stage.factor };
}

export function anchorScroll(stage, logical, position) {
  return {
    left: clamp(stage.insetX + logical.x * stage.factor - position.x, 0, Math.max(0, stage.width - stage.viewportWidth)),
    top: clamp(stage.insetY + logical.y * stage.factor - position.y, 0, Math.max(0, stage.height - stage.viewportHeight))
  };
}

export function panScroll(stage, initial, start, current) {
  return {
    left: clamp(initial.left + start.x - current.x, 0, Math.max(0, stage.width - stage.viewportWidth)),
    top: clamp(initial.top + start.y - current.y, 0, Math.max(0, stage.height - stage.viewportHeight))
  };
}

export function visibleLogicalBounds(stage, screen, scroll = {}) {
  const first = logicalPoint({ x: 0, y: 0 }, stage, scroll), last = logicalPoint({ x: stage.viewportWidth, y: stage.viewportHeight }, stage, scroll);
  return { left: clamp(Math.floor(first.x), 0, screen.width), top: clamp(Math.floor(first.y), 0, screen.height), right: clamp(Math.ceil(last.x), 0, screen.width), bottom: clamp(Math.ceil(last.y), 0, screen.height) };
}

export function stepZoom(factor, direction) {
  return direction > 0 ? ZOOM_STEPS.find(value => value > factor + 1e-9) ?? Math.max(factor, ZOOM_STEPS.at(-1)) : [...ZOOM_STEPS].reverse().find(value => value < factor - 1e-9) ?? Math.min(factor, ZOOM_STEPS[0]);
}
