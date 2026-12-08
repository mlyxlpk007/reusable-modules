export const STUDIO_PROTOCOL = 'xstudio.tools.v1';
export const TASK_KINDS = Object.freeze(['File', 'Text', 'WordArt', 'DateTime', 'Timer', 'Sensor', 'Weather', 'Table']);
export const TRANSITIONS = Object.freeze(['立即显示', '向左滚动', '向右滚动', '向上滚动', '向下滚动', '向左覆盖', '向右覆盖', '向下覆盖', '向上覆盖', '垂直合拢', '水平合拢', '中间向外', '外侧向中间', '水平斑马', '水平交叉', '垂直交叉', '水平百叶窗', '垂直百叶窗', '激光向下', '激光向上', '激光向右', '激光向左', '右下对角', '右上对角']);
export const IMAGE_FILTERS = Object.freeze(['无', '反色', '灰度', '棕褐色', '浮雕', '雕刻', '像素化', '亮度(原生保留无操作)', '对比度(原生保留无操作)', '模糊', '高斯模糊', '锐化', '着色', '扩散', '偏移', '黑白', '边缘检测', '发光边缘', '直方图均衡', '中值', '色调分离', '曝光']);
export const FILL_TYPES = Object.freeze(['NO_FILL', 'GRADIENTFILL', 'PATTERNFILL ', 'PICTUREFILL ', 'VIDEOFILL   ']);
const string = (maxLength = 4096) => ({ type: 'string', maxLength });
const number = (minimum, maximum) => ({ type: 'number', minimum, maximum });
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const boolean = { type: 'boolean' };
const choice = values => ({ type: 'string', enum: values });
const array = (items, maxItems = 1000, minItems = 0) => ({ type: 'array', items, minItems, maxItems });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const reference = { ...string(128), description: 'ID from the active document, or $callId referencing an object created earlier in this batch.' };
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Native RGB color, e.g. #00ffcc. No CSS expressions.' };
const assetId = { ...string(1024), description: 'An ID from context.assets. Never a remote URL or a filesystem path supplied by the model.' };
const family = { ...string(128), minLength: 1, pattern: '^[^"\\\\;<>\\r\\n\\t{}]+$' };
export const FONT_SCHEMA = object({ family, size: number(1, 512), bold: boolean, italic: boolean, underline: boolean, color, background: color, align: choice(['left', 'center', 'right']) });
const DYNAMIC_FONT_SCHEMA = object(Object.fromEntries(Object.entries(FONT_SCHEMA.properties).filter(([key]) => !['background', 'align'].includes(key))));
export const RUN_SCHEMA = object({ text: string(262144), ...FONT_SCHEMA.properties }, ['text']);
export const BOUNDS_SCHEMA = object({ x: integer(0, 16383), y: integer(0, 16383), width: integer(1, 16384), height: integer(1, 16384) }, ['x', 'y', 'width', 'height']);
const transition = { ...integer(0, 23), description: TRANSITIONS.map((name, index) => `${index}: ${name}`).join('; ') };
export const EFFECT_SCHEMA = object({ in: transition, out: transition, inSpeedMs: integer(1, 10000), outSpeedMs: integer(1, 10000), inStep: integer(1, 86400), outStep: integer(1, 86400), holdSeconds: number(0, 86400), delaySeconds: number(0, 86400), blink: boolean, blinkIntervalMs: integer(20, 10000), waitForEnd: boolean });
export const BACKGROUND_SCHEMA = object({ type: choice(['transparent', 'solid', 'image', 'animation']), color, assetId, opacity: number(0, 100), colorKeyEnabled: boolean, colorKey: color });
export const FILL_SCHEMA = object({ type: choice(['none', 'gradient', 'pattern', 'image', 'animation']), startColor: color, endColor: color, direction: choice(['horizontal', 'vertical', 'diagonal', 'reverseDiagonal']), foreground: color, background: color, pattern: integer(0, 52), assetId });
export const OUTLINE_SCHEMA = object({ width1: integer(0, 64), width2: integer(0, 64), shadowWidth: integer(0, 64), offsetX: integer(-100, 100), offsetY: integer(-100, 100), color1: color, color2: color, shadowColor: color, alpha1: integer(0, 255), alpha2: integer(0, 255), shadowAlpha: integer(0, 255) });
export const BORDER_SCHEMA = object({ type: choice(['none', 'solid', 'moving']), width: integer(0, 64), color });
export const TEXT_LAYOUT_SCHEMA = object({ offsetX: integer(-10000, 10000), offsetY: integer(-10000, 10000), characterSpacing: number(-10000, 10000), lineSpacing: number(-10000, 10000), multiline: boolean, textType: choice(['paged', 'singleLine', 'fixedPitch']), lineSpacingMode: choice(['fixed', 'auto']), shadow: boolean, shadowColor: color, binaryColor: boolean, angle: number(-360, 360) });
const dateTime = object({ format: integer(0, 2), shortYear: boolean, year: boolean, month: boolean, day: boolean, week: boolean, hour: boolean, minute: boolean, second: boolean, multiline: boolean, prefix: string(), font: DYNAMIC_FONT_SCHEMA });
const timer = object({ target: { ...string(64), description: 'An ISO 8601 date/time with explicit timezone.' }, showDay: boolean, showHour: boolean, showMinute: boolean, showSecond: boolean, multiline: boolean, prefix: string(), playback: choice(['start', 'pause', 'resume', 'stop']), font: DYNAMIC_FONT_SCHEMA });
const sensor = object({ temperatureLabel: string(), humidityLabel: string(), showTemperature: boolean, showHumidity: boolean, unit: choice(['C', 'F']), multiline: boolean, font: DYNAMIC_FONT_SCHEMA });
const weather = object({ province: string(), city: string(), description: string(262144), font: DYNAMIC_FONT_SCHEMA });
export const TASK_PROPERTIES_SCHEMA = object({ effects: EFFECT_SCHEMA, background: BACKGROUND_SCHEMA, fill: FILL_SCHEMA, outline: OUTLINE_SCHEMA, border: BORDER_SCHEMA, textLayout: TEXT_LAYOUT_SCHEMA, dateTime, timer, sensor, weather });
const crop = object({ left: number(0, 399), top: number(0, 299), right: number(1, 400), bottom: number(1, 300) }, ['left', 'top', 'right', 'bottom']);
const media = object({ assetId, crop, filter: { ...integer(0, 21), description: IMAGE_FILTERS.map((name, index) => `${index}: ${name}`).join('; ') }, effects: EFFECT_SCHEMA, background: BACKGROUND_SCHEMA }, ['assetId']);
const cell = object({ value: string(262144), width: number(1, 16384), padding: number(0, 8192), background: color, color, font: FONT_SCHEMA, horizontal: choice(['left', 'center', 'right']), vertical: choice(['top', 'center', 'bottom']), wrap: boolean, singleLine: boolean }, ['value']);
const dateRange = { ...object({ start: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, end: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }, ['start', 'end']), type: ['object', 'null'] };
const timeRange = { ...object({ start: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$' }, end: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$' } }, ['start', 'end']), type: ['object', 'null'] };
const tool = (suffix, description, properties = {}, required = [], mutatesDocument = true, exclusive = false) => ({ name: `studio_${suffix}`, description, parameters: object(properties, required), mutatesDocument, exclusive });
export const STUDIO_CAPABILITIES = Object.freeze([
  tool('inspect', 'Read native document counts and current selection. The full document, assets and editor revision are in context; use check_design for measured design findings. No HTML or device operations.', {}, [], false),
  tool('check_design', 'Read-only native design review: window bounds, text line measurements, missing assets and contrast where a solid backdrop is known. Run after composing or changing layout, then repair unintended findings and preview. Pagination/scrolling can be intentional. Defaults to at most 64 windows, also bounded by result size; pass unchecked taskIds (up to 128) for the rest. Dynamic text, tables, compositing, fonts on devices and physical playback still require preview/verification.', { programId: reference, taskIds: array(reference, 128, 1) }, [], false),
  tool('create_screen', 'Create a native LED screen and its initial program. At most 16777216 logical pixels.', { name: string(256), width: integer(1, 16384), height: integer(1, 16384) }, ['width', 'height']),
  tool('update_screen', 'Update native screen name/dimensions; shrinking must still contain every window.', { screenId: reference, name: string(256), width: integer(1, 16384), height: integer(1, 16384) }, ['screenId']),
  tool('remove_screen', 'Remove a native screen; one screen must remain.', { screenId: reference }, ['screenId']),
  tool('create_program', 'Create an enabled native program on a screen.', { screenId: reference, name: string(256), background: color, enabled: boolean }, []),
  tool('update_program', 'Update a native program name, background and enabled state.', { programId: reference, name: string(256), background: color, enabled: boolean }, ['programId']),
  tool('remove_program', 'Delete a native program and its content windows.', { programId: reference }, ['programId']),
  tool('reorder_program', 'Move a native program before another program on the same screen; omit beforeProgramId to move to the end.', { programId: reference, beforeProgramId: reference }, ['programId']),
  tool('create_task', 'Create one of all eight native window kinds. Use $callId to configure it in later calls of this batch.', { programId: reference, kind: choice(TASK_KINDS), name: string(256), bounds: BOUNDS_SCHEMA, properties: TASK_PROPERTIES_SCHEMA }, ['kind']),
  tool('update_task', 'Update typed native properties only. Effects on a File task apply to all its clips; use set_media for per-clip effects. Date/time and sensor values are never fabricated.', { taskId: reference, name: string(256), bounds: BOUNDS_SCHEMA, locked: boolean, properties: TASK_PROPERTIES_SCHEMA }, ['taskId']),
  tool('remove_task', 'Delete a native content window.', { taskId: reference }, ['taskId']),
  tool('move_task', 'Move or duplicate a window into a native program; unknown native metadata is preserved.', { taskId: reference, programId: reference, beforeTaskId: reference, duplicate: boolean }, ['taskId', 'programId']),
  tool('arrange', 'Native screen-relative alignment and tiling, respecting locked windows.', { taskIds: array(reference), action: choice(['Center', 'Horizontal center', 'Vertical center', 'Left', 'Right', 'Top', 'Bottom', 'Full screen', 'Tile horizontally', 'Tile vertically', 'Width 1/2', 'Width 1/3', 'Width 1/4', 'Width 1/5', 'Width 1/6', 'Width 1/8', 'Height 1/2', 'Height 1/3', 'Height 1/4', 'Height 1/5', 'Height 1/6', 'Height 1/8']) }, ['taskIds', 'action']),
  tool('layout', 'Compute actual logical-pixel bounds with native padding/gaps. Does not generate HTML/CSS.', { taskIds: array(reference, 1000, 1), strategy: choice(['grid', 'vertical', 'horizontal', 'headerBody']), padding: integer(0, 8192), gap: integer(0, 8192), columns: integer(1, 1000), headerRatio: number(0.05, 0.95) }, ['taskIds', 'strategy']),
  tool('layer', 'Adjust native drawing order.', { taskIds: array(reference, 1000, 1), direction: choice(['front', 'back', 'up', 'down']) }, ['taskIds', 'direction']),
  tool('select', 'Select existing screens/programs/windows in the real editor.', { screenId: reference, programId: reference, taskIds: array(reference) }, [], false),
  tool('clipboard', 'Copy/cut/paste native windows or a native program. Uses the editor clipboard, not system clipboard or XML supplied by the model.', { action: choice(['copy', 'cut', 'paste']), taskIds: array(reference), programId: reference }, ['action']),
  tool('set_text', 'Write native RTF through structured text runs. Font, color and paragraph alignment are native properties, never HTML. Text/WordArt only.', { taskId: reference, text: string(262144), style: FONT_SCHEMA, runs: array(RUN_SCHEMA, 4096), layout: TEXT_LAYOUT_SCHEMA }, ['taskId']),
  tool('set_media', 'Replace or append native file-list entries from authorized asset IDs; supports original 400x300 crop coordinates, all 22 filters and per-clip timing/background.', { taskId: reference, append: boolean, entries: array(media, 1000) }, ['taskId', 'entries']),
  tool('set_table', 'Set native table cells and supported styles, preserving other native attributes. Merged-cell metadata is preserved but not rendered.', { taskId: reference, rows: array(array({ anyOf: [{ type: 'string', maxLength: 262144 }, cell] }, 256), 5000), rowHeight: number(1, 16384), columnWidth: number(1, 16384), rowHeights: array(number(1, 16384), 5000), columnWidths: array(number(1, 16384), 256), background: color, gridColor: color, textColor: color, font: FONT_SCHEMA }, ['taskId', 'rows']),
  tool('set_schedule', 'Store native program date/time/week/hour rules. These are exported; preview does not filter programs by schedule and physical player execution is unverified.', { programId: reference, enabled: boolean, dateRange, timeRange, days: { ...array(integer(0, 6), 7, 1), type: ['array', 'null'], uniqueItems: true }, hours: { ...array(integer(0, 23), 24, 1), type: ['array', 'null'], uniqueItems: true } }, ['programId']),
  tool('fit_text', 'Choose the largest fitting size using actual native-renderer glyph/line boxes, alignment and offsets at logical pixels. Text/WordArt only. Signed spacing uses bounded descending search; STUDIO_TEXT_MEASUREMENT_LIMIT means narrow the range, simplify the text or split the batch. Cannot repair clipping caused by alignment/offset alone: adjust textLayout and retry. Rotation and outline/shadow effects may still clip; inspect native preview.', { taskId: reference, minimum: integer(1, 512), maximum: integer(1, 512), family }, ['taskId']),
  tool('apply_theme', 'Apply the program background and a native color/font palette to a program or selected windows, including rich-text runs, dynamic fonts, and table cells. gradient=true enables gradient text fill; false clears text fill; omit it to preserve existing fills. Window backgrounds, rich-text run highlights and outlines are preserved; use update_task or set_text for those.', { programId: reference, taskIds: array(reference), background: color, textColor: color, accentColor: color, family, gradient: boolean }, ['background', 'textColor', 'accentColor']),
  tool('refresh_weather', 'Fetch real weather using the existing authenticated platform endpoint, then update one Weather task if the context is still current.', { taskId: reference }, ['taskId'], true, true),
  tool('import_asset', 'Import an already authorized project/library RTF, plain-text or CSV/TSV asset into an existing native text/table window. Never reads external URLs or arbitrary paths. Embedded RTF OLE objects are preserved but not rendered.', { taskId: reference, assetId, format: choice(['rtf', 'text', 'csv', 'tsv']) }, ['taskId', 'assetId', 'format'], true, true),
  tool('undo', 'Undo the last native edit. Must be the only call in the batch.', {}, [], true, true),
  tool('redo', 'Redo the last native edit. Must be the only call in the batch.', {}, [], true, true),
  tool('preview', 'Render the native program and open the existing editor preview. Returns actual render warnings, not a device-playback claim.', { programId: reference, time: number(0, 86400) }, [], false, true),
  tool('save', 'Save using the existing local/server project workflow and return actual metadata. A name can rename the project. Only a verified serverProject proof permits a cloud-save claim.', { name: string(256), saveAs: boolean }, [], true, true),
  tool('export', 'Generate native JSON/project-package/frame-PNG/playback-package or one window RTF/CSV using existing exporter callbacks. This requests a browser download, not proof of disk or device delivery.', { format: choice(['json', 'project', 'png', 'playback', 'rtf', 'csv']), taskId: reference }, ['format'], false, true)
]);

export function validateSchema(value, schema, path = 'arguments') {
  if (schema.anyOf) {
    if (!schema.anyOf.some(option => { try { validateSchema(value, option, path); return true; } catch { return false; } })) throw new Error(`${path}: unsupported value`);
    return;
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (!(types.includes(type) || type === 'number' && types.includes('integer') && Number.isInteger(value))) throw new Error(`${path}: expected ${types.join('|')}`);
  if (type === 'null') return;
  if (type === 'number' && (!Number.isFinite(value) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) throw new Error(`${path}: number is outside the permitted range`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${path}: unsupported enum value`);
  if (type === 'string' && (value.length > (schema.maxLength ?? Infinity) || value.length < (schema.minLength ?? 0) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(value) || schema.pattern && !new RegExp(schema.pattern).test(value))) throw new Error(`${path}: invalid string`);
  if (type === 'array') {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity) || schema.uniqueItems && new Set(value).size !== value.length) throw new Error(`${path}: invalid array size or duplicate value`);
    value.forEach((item, index) => validateSchema(item, schema.items, `${path}[${index}]`));
  }
  if (type === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error(`${path}: plain JSON objects required`);
    for (const key of Object.keys(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key) || !Object.hasOwn(schema.properties || {}, key)) throw new Error(`${path}.${key}: unknown or forbidden field`);
      validateSchema(value[key], schema.properties[key], `${path}.${key}`);
    }
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) throw new Error(`${path}.${key}: required field`);
  }
}

export function validateStudioCall(call) {
  if (!call || typeof call !== 'object' || typeof call.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(call.id)) throw new Error('Invalid native tool call ID');
  if (Object.keys(call).some(key => !['id', 'name', 'arguments'].includes(key))) throw new Error('Unknown native tool call field');
  const capability = STUDIO_CAPABILITIES.find(tool => tool.name === call.name);
  if (!capability) throw new Error('Unknown native Studio tool');
  validateSchema(call.arguments, capability.parameters);
  return capability;
}
