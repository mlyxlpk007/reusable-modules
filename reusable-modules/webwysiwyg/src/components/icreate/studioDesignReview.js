import { fromColorRef } from './model.js';
import { rtfToRuns } from './rtf.js';
import { measureNativeText } from './studioLayout.js';
import { findAsset } from './renderer.js';

const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const luminance = color => {
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) return null;
  const channels = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
};
const contrast = (foreground, background) => {
  const a = luminance(foreground), b = luminance(background);
  return a === null || b === null ? null : (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
};

// These are measurements and conservative authoring hints, not a raster/LED
// certification. In particular, scrolling, pagination and overlapping windows
// can be intentional; the model must preserve the user's requested behavior.
export function checkStudioDesign(program, screen, assets, { tasks = program.tasks.slice(0, 64), canvasFactory } = {}) {
  const findings = [], windows = [];
  let omittedFindings = 0;
  const add = (task, code, severity, details = {}) => {
    if (findings.length < 128) findings.push({ taskId: task.id, code, severity, ...details });
    else omittedFindings++;
  };
  for (const task of tasks) {
    const box = task.bounds, entry = { id: task.id, kind: task.kind, bounds: box };
    windows.push(entry);
    if (![box.x, box.y, box.width, box.height].every(Number.isFinite)
      || box.x < 0 || box.y < 0 || box.width < 1 || box.height < 1
      || box.x + box.width > screen.width || box.y + box.height > screen.height)
      add(task, 'WINDOW_OUTSIDE_SCREEN', 'warning');

    const paths = task.files.map(file => file.getAttribute('FILE_PTAH'));
    for (const file of task.files) {
      const effect = Array.from(file.childNodes).find(node => node.nodeName === 'Effect');
      const type = Number(effect?.getAttribute('BackgroundType'));
      if (type >= 2) paths.push(effect.getAttribute(type === 3 ? 'BackgroupAnimation' : 'BackgroupImage'));
    }
    const backgroundType = task.number('Effect', 'BackgroundType');
    if (backgroundType >= 2) paths.push(task.get('Effect', backgroundType === 3 ? 'BackgroupAnimation' : 'BackgroupImage'));
    const fill = task.get('FillEffect', 'strFillType').trim();
    if (['PICTUREFILL', 'VIDEOFILL'].includes(fill)) paths.push(task.get('FillEffect', 'fileName'));
    const unavailable = [...new Set(paths)].filter(path => !path || !findAsset(assets, path)?.blob);
    if (unavailable.length) add(task, 'ASSET_UNAVAILABLE', 'warning', { missingAssetCount: unavailable.length,
      samplePaths: unavailable.slice(0, 2).map(path => String(path || '').slice(0, 128)) });

    if (!['Text', 'WordArt'].includes(task.kind)) {
      if (['DateTime', 'Timer', 'Sensor', 'Weather', 'Table'].includes(task.kind))
        entry.textMeasurement = { available: false, reason: 'dynamic-or-table-content-requires-native-preview' };
      continue;
    }
    const runs = rtfToRuns(task.kind === 'WordArt' ? task.value('WORDART/ART_TEXT') : task.rtf);
    const hasText = runs.some(run => run.text.trim());
    if (!hasText) { add(task, 'TEXT_EMPTY', 'advisory'); continue; }
    const singleLine = task.value('TXT_TYPE', '0') === '1';
    const scrolling = task.kind === 'Text' && singleLine && [1, 2].includes(task.number('Effect', 'EffectIn'));
    try {
      entry.textMeasurement = { available: true, ...measureNativeText(task, canvasFactory), renderMode: scrolling ? 'horizontal-scroll' : singleLine ? 'single-line' : 'paged' };
      if (!entry.textMeasurement.fits) {
        const lineTooTall = runs.some(run => Math.ceil(run.size * 1.2) > box.height);
        add(task, lineTooTall || singleLine && !scrolling ? 'TEXT_MAY_CLIP' : 'TEXT_USES_SCROLL_OR_PAGES',
          lineTooTall || singleLine && !scrolling ? 'warning' : 'advisory', { suggestedTool: 'studio_fit_text', preserveIntentionalMotion: true });
      }
    } catch {
      entry.textMeasurement = { available: false, reason: 'native-measurement-unavailable' };
      add(task, 'TEXT_MEASUREMENT_UNAVAILABLE', 'advisory');
    }

    const outlined = ['OutLinePathsize1', 'OutLinePathsize2', 'OutLineShadowsize'].some(attr => task.number('OutLineEffect', attr) > 0);
    const rotated = task.kind === 'WordArt' && task.number('WORDART/ART_TEXT', 'ART_ANGLE') !== 0;
    const underlying = program.tasks.slice(0, program.tasks.indexOf(task)).some(other => intersects(box, other.bounds));
    const effectiveBackground = backgroundType === 1 ? fromColorRef(task.number('Effect', 'Backgroup')) : backgroundType === 0 && !underlying ? program.background : null;
    const knownContrast = effectiveBackground !== null && (!fill || fill === 'NO_FILL') && !outlined && !rotated
      && !task.binaryTextColor && task.number('Effect', 'Alpha', 100) === 100;
    if (knownContrast) {
      const ratios = runs.filter(run => run.text.trim()).map(run => contrast(run.color,
        run.background && run.background !== '#000000' ? run.background : effectiveBackground));
      const minimum = ratios.every(value => value !== null) ? Math.min(...ratios) : null;
      entry.contrast = { available: minimum !== null, minimumRatio: minimum === null ? null : Math.round(minimum * 100) / 100, advisoryTarget: 4.5 };
      if (minimum !== null && minimum < 4.5) add(task, 'LOW_TEXT_CONTRAST', 'warning', { minimumRatio: entry.contrast.minimumRatio, advisoryTarget: 4.5 });
      // The native transparent bitmap treats pure black as a color key.
      if (backgroundType === 0 && runs.some(run => run.text.trim() && run.color.toLowerCase() === '#000000'))
        add(task, 'BLACK_TEXT_USES_TRANSPARENT_COLOR_KEY', 'warning');
    } else entry.contrast = { available: false, reason: 'composited-background-fill-or-raster-effects-require-preview' };
    if (outlined || rotated) add(task, 'TEXT_EFFECTS_REQUIRE_PREVIEW', 'advisory');
  }
  const result = { programId: program.id, screenId: screen.id, logicalPixels: true, windows, findings,
    checkedTasks: windows.length, omittedTasks: program.tasks.length - windows.length, omittedFindings,
    complete: windows.length === program.tasks.length && !omittedFindings,
    scope: 'native-bounds-text-line-metrics-and-known-solid-color-contrast',
    next: 'Repair unintended findings, check omitted tasks by ID, then use studio_preview. Preserve requested scrolling, pagination and layering.',
    physicalPlayerVerified: false };
  // Server tool history has a 16k character ceiling. Reserve room for its
  // envelope and conservative JSON escaping so a large review stays useful
  // instead of being replaced wholesale by a "result truncated" message.
  const modelLength = () => JSON.stringify(result).replace(/[^\x00-\x7f]|[<>&'`+]/g, '______').length;
  while (modelLength() > 12000 && windows.length > 1) {
    const removed = windows.pop();
    for (let i = findings.length - 1; i >= 0; i--) if (findings[i].taskId === removed.id) { findings.splice(i, 1); omittedFindings++; }
    result.checkedTasks = windows.length; result.omittedTasks = program.tasks.length - windows.length;
    result.omittedFindings = omittedFindings; result.complete = false;
  }
  return result;
}
