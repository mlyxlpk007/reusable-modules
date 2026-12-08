import { rtfToRuns, runsToRtf } from './rtf.js';
import { layoutNativeText } from './nativeTextLayout.js';

export function computeNativeLayout(screen, count, { strategy = 'grid', padding = 0, gap = 0, columns, headerRatio = .2 } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new Error('STUDIO_LAYOUT_EMPTY');
  const region = { x: padding, y: padding, width: screen.width - padding * 2, height: screen.height - padding * 2 };
  const grid = (box, n, cols) => {
    const rows = Math.ceil(n / cols), availableW = box.width - gap * (cols - 1), availableH = box.height - gap * (rows - 1);
    if (availableW < cols || availableH < rows) throw new Error('STUDIO_LAYOUT_NO_SPACE');
    return Array.from({ length: n }, (_, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const left = Math.floor(col * availableW / cols), right = Math.floor((col + 1) * availableW / cols);
      const top = Math.floor(row * availableH / rows), bottom = Math.floor((row + 1) * availableH / rows);
      return { x: box.x + left + col * gap, y: box.y + top + row * gap, width: right - left, height: bottom - top };
    });
  };
  if (region.width < 1 || region.height < 1) throw new Error('STUDIO_LAYOUT_NO_SPACE');
  if (strategy === 'headerBody' && count > 1) {
    const headerHeight = Math.max(1, Math.floor((region.height - gap) * headerRatio));
    const body = { ...region, y: region.y + headerHeight + gap, height: region.height - headerHeight - gap };
    return [{ ...region, height: headerHeight }, ...grid(body, count - 1, Math.min(count - 1, columns || Math.ceil(Math.sqrt(count - 1))))];
  }
  return grid(region, count, strategy === 'horizontal' ? count : strategy === 'vertical' ? 1 : Math.min(count, columns || Math.ceil(Math.sqrt(count))));
}

const canvasFactory = () => globalThis.document.createElement('canvas');
// Reads the renderer's actual alignment, offsets and glyph/line boxes. Signed
// spacing can reverse glyph origins; a smaller total advance is not proof of fit.
export function measureNativeText(task, makeCanvas = canvasFactory) {
  const { lines, lineBounds, multiline } = layoutNativeText(task, makeCanvas().getContext('2d'));
  const { left, top, right, bottom } = lineBounds, bounds = task.bounds;
  return { width: right - left, height: bottom - top, lines: lines.length, lineBounds,
    fits: left >= 0 && top >= 0 && right <= bounds.width && bottom <= bounds.height && (multiline || lines.length <= 1) };
}

export function fitNativeText(task, { minimum = 1, maximum = 512, family } = {}, makeCanvas, budget = { remaining: 4194304 }) {
  if (!['Text', 'WordArt'].includes(task.kind)) throw new Error('STUDIO_KIND_MISMATCH');
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum < 1 || maximum > 512 || minimum > maximum) throw new Error('STUDIO_FONT_RANGE');
  const path = task.kind === 'WordArt' ? 'WORDART/ART_TEXT' : 'Content';
  const source = task.value(path), original = rtfToRuns(source);
  if (!original.some(run => run.text.trim())) throw new Error('STUDIO_TEXT_EMPTY');
  const largest = Math.max(1, ...original.map(run => run.size));
  const characters = original.reduce((sum, run) => sum + run.text.length, 0);
  const apply = size => task.setValue(path, runsToRtf(original.map(run => ({ ...run, size: Math.max(1, run.size * size / largest), ...(family ? { font: family } : {}) }))));
  try {
    let winner = 0, measured;
    const fits = size => {
      // A bounded budget also applies across fit calls in one native batch.
      // Models can narrow the range or remove signed spacing before retrying.
      if (!Number.isFinite(budget.remaining) || characters > budget.remaining) throw new Error('STUDIO_TEXT_MEASUREMENT_LIMIT');
      budget.remaining -= characters;
      apply(size);
      const result = measureNativeText(task, makeCanvas);
      if (!result.fits) return false;
      winner = size; measured = result;
      return true;
    };
    const signedSpacing = Number(task.get('Text_spacing', 'character', 0)) < 0 || Number(task.get('Text_spacing', 'line', 0)) < 0;
    if (signedSpacing) {
      // Negative gaps can fit at large sizes while small sizes run backwards
      // outside the window. Binary search would incorrectly discard that range.
      for (let size = maximum; size >= minimum; size--) if (fits(size)) break;
    } else {
      let low = minimum, high = maximum;
      while (low <= high) {
        const size = Math.floor((low + high) / 2);
        if (fits(size)) low = size + 1; else high = size - 1;
      }
    }
    if (!winner) throw new Error('STUDIO_TEXT_CANNOT_FIT');
    apply(winner);
    return { fontSize: winner, ...measured, relativeRunStylesPreserved: true,
      fitScope: 'native-text-advance-and-line-boxes', visualEffectsMayClip: task.kind === 'WordArt' && Number(task.get('WORDART/ART_TEXT', 'ART_ANGLE', 0)) !== 0 || ['OutLinePathsize1', 'OutLinePathsize2', 'OutLineShadowsize'].some(attr => Number(task.get('OutLineEffect', attr, 0)) > 0) };
  } catch (error) {
    task.setValue(path, source);
    throw error;
  }
}
