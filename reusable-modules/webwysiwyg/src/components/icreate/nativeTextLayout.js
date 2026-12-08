import { rtfToRuns } from './rtf.js';

const num = (task, path, attribute, fallback = 0) => Number(task.get(path, attribute, String(fallback))) || 0;
export const nativeFontCss = run => `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${Math.max(1, run.size)}px "${String(run.font || 'Arial').replace(/"/g, '')}", "Microsoft YaHei", sans-serif`;

// Shared by rasterization and XMate measurements. Coordinates describe glyph
// advance/line boxes before paging, rotation, outlines or shadows are applied.
export function layoutNativeText(task, measure) {
  const bounds = task.bounds;
  const runs = rtfToRuns(task.kind === 'WordArt' ? task.value('WORDART/ART_TEXT') : task.rtf);
  const spacing = num(task, 'Text_spacing', 'character');
  const lineSpacing = num(task, 'Text_spacing', 'line');
  const offsetX = num(task, 'Text_offset', 'X'), offsetY = num(task, 'Text_offset', 'Y');
  const single = task.value('TXT_TYPE', '0') === '1';
  const rows = [];
  const widths = new Map();
  let row = [], rowWidth = 0;
  const finish = () => {
    rows.push({ glyphs: row, advance: row.reduce((sum, glyph) => sum + glyph.width, 0) + Math.max(0, row.length - 1) * spacing });
    row = []; rowWidth = 0;
  };
  for (const run of runs) {
    const font = nativeFontCss(run);
    measure.font = font;
    let measured = widths.get(font);
    if (!measured) { measured = new Map(); widths.set(font, measured); }
    for (const char of Array.from(run.text)) {
      if (char === '\r') continue;
      if (char === '\n') { finish(); continue; }
      let width = measured.get(char);
      if (width === undefined) {
        width = Math.max(1, Math.ceil(measure.measureText(char === '\t' ? '    ' : char).width));
        measured.set(char, width);
      }
      const glyph = { ...run, text: char, width, height: Math.max(1, Math.ceil(run.size * 1.2)) };
      if (!single && row.length && rowWidth + glyph.width + spacing + offsetX > bounds.width) finish();
      row.push(glyph);
      rowWidth += glyph.width + (row.length > 1 ? spacing : 0);
    }
  }
  if (row.length || !rows.length) finish();
  const surfaceWidth = single ? rows.reduce((maximum, line) => Math.max(maximum, line.advance + offsetX), bounds.width) : bounds.width;
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity, y = offsetY;
  for (const line of rows) {
    line.height = line.glyphs.reduce((height, glyph) => Math.max(height, glyph.height), line.glyphs.length ? 1 : 19);
    const align = line.glyphs[0]?.align;
    line.x = offsetX + (align === 'center' ? (surfaceWidth - line.advance) / 2 : align === 'right' ? surfaceWidth - line.advance : 0);
    let x = line.x;
    if (!line.glyphs.length) { left = Math.min(left, x); right = Math.max(right, x); }
    for (const glyph of line.glyphs) {
      left = Math.min(left, x);
      right = Math.max(right, x + glyph.width);
      x += glyph.width + spacing;
    }
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + line.height);
    y += line.height + lineSpacing;
  }
  return { lines: rows, surfaceWidth, spacing, lineSpacing, offsetY,
    lineBounds: { left, top, right, bottom }, multiline: task.value('TXT_MULTILINE', '1') !== '0' };
}
