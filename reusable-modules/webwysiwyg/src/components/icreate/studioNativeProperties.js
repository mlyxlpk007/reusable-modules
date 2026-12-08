import { fromColorRef, toColorRef } from './model.js';
import { FILL_TYPES } from './studioCapabilities.js';

const own = (value, key) => Object.hasOwn(value, key);
export const NATIVE_FIELDS = Object.freeze({
  effects: { in: ['Effect', 'EffectIn'], out: ['Effect', 'EffectOut'], inSpeedMs: ['Effect', 'EffectInSpeed'], outSpeedMs: ['Effect', 'EffectOutSpeed'], inStep: ['Effect', 'EffectInSpace'], outStep: ['Effect', 'EffectOutSpace'], holdSeconds: ['Effect', 'EffectStopTime'], delaySeconds: ['Effect', 'EffectDelay'], blink: ['Effect', 'StopFlash', 'bool'], blinkIntervalMs: ['Effect', 'StopFlashSpeed'], waitForEnd: ['Effect', 'EFFECT_WAITFOREND', 'bool'] },
  outline: { width1: ['OutLineEffect', 'OutLinePathsize1'], width2: ['OutLineEffect', 'OutLinePathsize2'], shadowWidth: ['OutLineEffect', 'OutLineShadowsize'], offsetX: ['OutLineEffect', 'OutLineOffsetx'], offsetY: ['OutLineEffect', 'OutLineOffsety'], color1: ['OutLineEffect', 'OutLineColor1', 'color'], color2: ['OutLineEffect', 'OutLineColor2', 'color'], shadowColor: ['OutLineEffect', 'OutLineShadowColor', 'color'], alpha1: ['OutLineEffect', 'OutLineAlpha1'], alpha2: ['OutLineEffect', 'OutLineAlpha2'], shadowAlpha: ['OutLineEffect', 'OutLineAlphaShadow'] },
  dateTime: { format: ['clock', 'DateType'], shortYear: ['clock', 'YearStyle', 'bool'], year: ['clock', 'bYear', 'bool'], month: ['clock', 'bMonth', 'bool'], day: ['clock', 'bDay', 'bool'], week: ['clock', 'bWeek', 'bool'], hour: ['clock', 'Hour', 'bool'], minute: ['clock', 'Minute', 'bool'], second: ['clock', 'Second', 'bool'], multiline: ['clock', 'Multiline', 'bool'], prefix: ['clock', 'InputWord', 'text'] },
  timer: { target: ['TimeEffect', 'Target', 'text'], showDay: ['TimeEffect', 'ShowDay', 'bool'], showHour: ['TimeEffect', 'ShowHour', 'bool'], showMinute: ['TimeEffect', 'ShowMinute', 'bool'], showSecond: ['TimeEffect', 'ShowSecond', 'bool'], multiline: ['TimeEffect', 'MuliteLine', 'bool'], prefix: ['TimeEffect', 'strInputWord', 'text'] },
  sensor: { temperatureLabel: ['TandH', 'Temperature', 'text'], humidityLabel: ['TandH', 'Humidity', 'text'], showTemperature: ['TandH', 'ShowTemperature', 'bool'], showHumidity: ['TandH', 'ShowHumidity', 'bool'], multiline: ['TandH', 'MuliteLine', 'bool'] },
  weather: { province: ['Weather', 'nProvince', 'text'], city: ['Weather', 'strCurCity', 'text'], description: ['Weather', 'Description', 'text'] }
});
const FONT_PATHS = { DateTime: ['clock/dateFont', 'clock', 'dateColor'], Timer: ['TimeEffect/fontInputWord', 'TimeEffect', 'colorInputWord'], Sensor: ['TandH/TextLogFont', 'TandH', 'TextColor'], Weather: ['Weather/fontText', 'Weather', 'colorText'] };

export function authorizedAsset(assets, id) {
  const found = [...assets.entries()].filter(([path, asset]) => path === id || asset?.id === id);
  if (found.length !== 1) throw new Error('STUDIO_ASSET_UNAVAILABLE');
  const [path, asset] = found[0];
  if (!asset || typeof asset !== 'object' || !asset.blob) throw new Error('STUDIO_ASSET_UNAVAILABLE');
  return { path, asset };
}

function applyFields(target, values, fields) {
  for (const [name, value] of Object.entries(values)) {
    if (!own(fields, name)) continue;
    const [path, attr, type] = fields[name];
    target.set(path, attr, type === 'color' ? toColorRef(value) : type === 'bool' ? Number(value) : value);
  }
}

export function setNativeBackground(target, values, assets) {
  if (own(values, 'type')) target.set('Effect', 'BackgroundType', ['transparent', 'solid', 'image', 'animation'].indexOf(values.type));
  if (own(values, 'color')) target.set('Effect', 'Backgroup', toColorRef(values.color));
  if (own(values, 'opacity')) target.set('Effect', 'Alpha', values.opacity);
  if (own(values, 'colorKeyEnabled')) target.set('Effect', 'Transparent', Number(values.colorKeyEnabled));
  if (own(values, 'colorKey')) target.set('Effect', 'clsAlphaColor', toColorRef(values.colorKey));
  const type = target.number('Effect', 'BackgroundType');
  const field = type === 3 ? 'BackgroupAnimation' : 'BackgroupImage';
  if (own(values, 'assetId')) target.set('Effect', field, authorizedAsset(assets, values.assetId).path);
  if (own(values, 'type') && type >= 2 && ![...assets.keys()].includes(target.get('Effect', field))) throw new Error('STUDIO_ASSET_UNAVAILABLE');
}

export function setNativeFont(task, values) {
  const entry = FONT_PATHS[task.kind];
  if (!entry) throw new Error('STUDIO_KIND_MISMATCH');
  const [path, property, color] = entry;
  if (own(values, 'family')) task.set(path, 'FaceName', values.family);
  if (own(values, 'size')) task.set(path, 'Height', -values.size);
  for (const [key, attr] of [['bold', 'Weight'], ['italic', 'Italic'], ['underline', 'Underline']]) if (own(values, key)) task.set(path, attr, key === 'bold' ? values[key] ? 700 : 400 : Number(values[key]));
  if (own(values, 'color')) task.set(property, color, toColorRef(values.color));
  if (own(values, 'background') || own(values, 'align')) throw new Error('STUDIO_DYNAMIC_FONT_LAYOUT_UNSUPPORTED');
}

export function setNativeTextLayout(task, values) {
  if (!['Text', 'WordArt'].includes(task.kind)) throw new Error('STUDIO_KIND_MISMATCH');
  for (const [key, path, attr] of [['offsetX', 'Text_offset', 'X'], ['offsetY', 'Text_offset', 'Y'], ['characterSpacing', 'Text_spacing', 'character'], ['lineSpacing', 'Text_spacing', 'line']]) if (own(values, key)) task.set(path, attr, values[key]);
  for (const [key, path] of [['multiline', 'TXT_MULTILINE'], ['shadow', 'CheckShadow']]) if (own(values, key)) task.setValue(path, Number(values[key]));
  if (own(values, 'textType')) task.setValue('TXT_TYPE', ['paged', 'singleLine', 'fixedPitch'].indexOf(values.textType));
  if (own(values, 'lineSpacingMode')) task.setValue('LineSpaceType', ['fixed', 'auto'].indexOf(values.lineSpacingMode));
  if (own(values, 'shadowColor')) task.setValue('ShadowColor', toColorRef(values.shadowColor));
  if (own(values, 'binaryColor')) task.binaryTextColor = values.binaryColor;
  if (own(values, 'angle')) {
    if (task.kind !== 'WordArt') throw new Error('STUDIO_KIND_MISMATCH');
    task.set('WORDART/ART_TEXT', 'ART_ANGLE', values.angle);
  }
}

export function setNativeProperties(task, properties, assets, now = new Date()) {
  for (const [group, values] of Object.entries(properties)) {
    if (group === 'effects') applyFields(task, values, NATIVE_FIELDS.effects);
    else if (group === 'background') setNativeBackground(task, values, assets);
    else if (group === 'fill') {
      if (!['Text', 'WordArt'].includes(task.kind)) throw new Error('STUDIO_KIND_MISMATCH');
      if (own(values, 'type')) { const type = ['none', 'gradient', 'pattern', 'image', 'animation'].indexOf(values.type); task.set('FillEffect', 'strFillType', FILL_TYPES[type]); task.set('FillEffect', 'effectpage', Math.max(0, type - 1)); }
      for (const [key, attr] of [['startColor', 'StartColor'], ['endColor', 'EndColor'], ['foreground', 'ForeColor'], ['background', 'BackColor']]) if (own(values, key)) task.set('FillEffect', attr, toColorRef(values[key]));
      if (own(values, 'direction')) task.set('FillEffect', 'linearFillMode', ['horizontal', 'vertical', 'diagonal', 'reverseDiagonal'].indexOf(values.direction));
      if (own(values, 'pattern')) task.set('FillEffect', 'hatchStyle', values.pattern);
      if (own(values, 'assetId')) task.set('FillEffect', 'fileName', authorizedAsset(assets, values.assetId).path);
      if (['image', 'animation'].includes(values.type) && !assets.has(task.get('FillEffect', 'fileName'))) throw new Error('STUDIO_ASSET_UNAVAILABLE');
    } else if (group === 'outline') {
      if (!['Text', 'WordArt'].includes(task.kind)) throw new Error('STUDIO_KIND_MISMATCH');
      applyFields(task, values, NATIVE_FIELDS.outline);
    } else if (group === 'border') {
      if (own(values, 'type')) task.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE', ['none', 'solid', 'moving'].indexOf(values.type));
      if (own(values, 'width')) task.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE', values.width);
      if (own(values, 'color')) task.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_COLOR', toColorRef(values.color));
    } else if (group === 'textLayout') setNativeTextLayout(task, values);
    else {
      const kind = { dateTime: 'DateTime', timer: 'Timer', sensor: 'Sensor', weather: 'Weather' }[group];
      if (!kind || task.kind !== kind) throw new Error('STUDIO_KIND_MISMATCH');
      applyFields(task, values, NATIVE_FIELDS[group]);
      if (values.font) setNativeFont(task, values.font);
      if (group === 'sensor' && own(values, 'unit')) task.set('TandH', 'TemperatureType', values.unit === 'F' ? 1 : 0);
      if (group === 'weather' && own(values, 'description')) task.set('Weather', 'WebSource', 'manual');
      if (group === 'timer') {
        if (own(values, 'target')) {
          const date = new Date(values.target);
          if (!/(?:Z|[+-]\d\d:\d\d)$/.test(values.target) || !Number.isFinite(date.getTime())) throw new Error('STUDIO_INVALID_DATE');
          task.set('TimeEffect', 'Target', date.toISOString());
          ['Year', 'Month', 'Day'].forEach((key, index) => task.set('TimeEffect/arriveDate', key, [date.getFullYear(), date.getMonth() + 1, date.getDate()][index]));
          ['Hour', 'Minute', 'Second'].forEach((key, index) => task.set('TimeEffect/arriveTime', key, [date.getHours(), date.getMinutes(), date.getSeconds()][index]));
        }
        if (values.playback) {
          const state = task.get('TimeEffect', 'PlaybackState');
          if (values.playback === 'stop') { task.set('TimeEffect', 'PlaybackState', 'stopped'); task.set('TimeEffect', 'PausedAt', now.toISOString()); task.set('TimeEffect', 'ElapsedSeconds', 0); }
          else if (values.playback === 'pause') { task.set('TimeEffect', 'PlaybackState', 'paused'); task.set('TimeEffect', 'PausedAt', now.toISOString()); }
          else {
            const started = new Date(task.get('TimeEffect', 'StartedAt')), paused = new Date(task.get('TimeEffect', 'PausedAt'));
            task.set('TimeEffect', 'StartedAt', state === 'paused' && values.playback === 'resume' && Number.isFinite(started.getTime()) && Number.isFinite(paused.getTime()) ? new Date(started.getTime() + now.getTime() - paused.getTime()).toISOString() : now.toISOString());
            task.set('TimeEffect', 'PlaybackState', 'running');
          }
        }
      }
    }
  }
  // Each FILE_OBJECT owns its transition. Window-wide operations must update
  // every clip, rather than leaving the renderer's preferred per-file value stale.
  if (task.kind === 'File') for (const file of task.files) for (const key of ['effects', 'background']) if (own(properties, key)) {
    const effect = Array.from(file.childNodes).find(node => node.nodeName === 'Effect');
    if (effect) file.removeChild(effect);
    file.appendChild(task.find('Effect').cloneNode(true));
    break;
  }
}

export function describeNativeProperties(task) {
  const result = {};
  const groups = ['effects', ...(task.kind === 'Text' || task.kind === 'WordArt' ? ['outline'] : []), ...Object.entries({ dateTime: 'DateTime', timer: 'Timer', sensor: 'Sensor', weather: 'Weather' }).filter(([, kind]) => task.kind === kind).map(([group]) => group)];
  for (const group of groups) {
    result[group] = {};
    for (const [name, [path, attr, type]] of Object.entries(NATIVE_FIELDS[group])) {
      const raw = task.get(path, attr);
      result[group][name] = type === 'color' ? fromColorRef(Number(raw)) : type === 'text' ? raw : type === 'bool' ? Boolean(Number(raw)) : Number(raw) || 0;
    }
  }
  result.background = { type: ['transparent', 'solid', 'image', 'animation'][task.number('Effect', 'BackgroundType')], color: fromColorRef(task.number('Effect', 'Backgroup')), opacity: Number(task.get('Effect', 'Alpha', 100)), colorKeyEnabled: Boolean(task.number('Effect', 'Transparent')), colorKey: fromColorRef(task.number('Effect', 'clsAlphaColor')) };
  result.background.assetPath = task.get('Effect', result.background.type === 'animation' ? 'BackgroupAnimation' : 'BackgroupImage');
  result.border = { type: ['none', 'solid', 'moving'][task.number('Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE')], width: task.number('Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE'), color: fromColorRef(task.number('Window_info/WINDOW_BORER', 'WINDOW_BORER_COLOR')) };
  if (['Text', 'WordArt'].includes(task.kind)) {
    result.fill = { type: ['none', 'gradient', 'pattern', 'image', 'animation'][Math.max(0, FILL_TYPES.findIndex(type => type.trim() === task.get('FillEffect', 'strFillType').trim()))], direction: ['horizontal', 'vertical', 'diagonal', 'reverseDiagonal'][task.number('FillEffect', 'linearFillMode')], pattern: task.number('FillEffect', 'hatchStyle'), assetPath: task.get('FillEffect', 'fileName') };
    for (const [key, attr] of [['startColor', 'StartColor'], ['endColor', 'EndColor'], ['foreground', 'ForeColor'], ['background', 'BackColor']]) result.fill[key] = fromColorRef(task.number('FillEffect', attr));
    result.textLayout = { offsetX: task.number('Text_offset', 'X'), offsetY: task.number('Text_offset', 'Y'), characterSpacing: task.number('Text_spacing', 'character'), lineSpacing: task.number('Text_spacing', 'line'), multiline: task.value('TXT_MULTILINE', '1') !== '0', textType: ['paged', 'singleLine', 'fixedPitch'][Number(task.value('TXT_TYPE', '0'))], lineSpacingMode: ['fixed', 'auto'][Number(task.value('LineSpaceType', '0'))], shadow: task.value('CheckShadow', '1') !== '0', shadowColor: fromColorRef(Number(task.value('ShadowColor', '0'))), binaryColor: task.binaryTextColor };
    if (task.kind === 'WordArt') result.textLayout.angle = task.number('WORDART/ART_TEXT', 'ART_ANGLE');
  }
  if (FONT_PATHS[task.kind]) {
    const [path, property, color] = FONT_PATHS[task.kind], group = { DateTime: 'dateTime', Timer: 'timer', Sensor: 'sensor', Weather: 'weather' }[task.kind];
    result[group].font = { family: task.get(path, 'FaceName'), size: Math.abs(task.number(path, 'Height')), bold: task.number(path, 'Weight') >= 700, italic: Boolean(task.number(path, 'Italic')), underline: Boolean(task.number(path, 'Underline')), color: fromColorRef(task.number(property, color)) };
    if (group === 'timer') { result.timer.playbackState = task.get('TimeEffect', 'PlaybackState'); result.timer.pausedAt = task.get('TimeEffect', 'PausedAt'); }
    if (group === 'weather') { result.weather.source = task.get('Weather', 'WebSource'); result.weather.queriedAt = task.get('Weather', 'WebUpdatedAt'); }
  }
  if (task.kind === 'Sensor') result.sensor.unit = task.number('TandH', 'TemperatureType') ? 'F' : 'C';
  return result;
}
