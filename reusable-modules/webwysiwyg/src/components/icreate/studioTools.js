import { EditorSession, LedProject, ProgramTask, constrain, fromColorRef, toColorRef } from './model.js';
import { plainTextToRtf, rtfToRuns, rtfToText, runsToRtf } from './rtf.js';
import { STUDIO_CAPABILITIES, validateStudioCall } from './studioCapabilities.js';
import { authorizedAsset, describeNativeProperties, NATIVE_FIELDS, setNativeBackground, setNativeFont, setNativeProperties, setNativeTextLayout } from './studioNativeProperties.js';
import { computeNativeLayout, fitNativeText } from './studioLayout.js';
import { checkStudioDesign } from './studioDesignReview.js';

const own = (object, key) => Object.hasOwn(object, key);
const elementChildren = (node, name) => Array.from(node?.childNodes || []).filter(child => child.nodeType === 1 && (!name || child.nodeName === name));
const targets = session => session.project.screens.flatMap(screen => [screen, ...screen.frames.flatMap(frame => [frame, ...frame.tasks])]);
const fontStyle = style => ({ ...style, ...(style?.family ? { font: style.family } : {}) });
const taskTextPath = task => task.kind === 'WordArt' ? 'WORDART/ART_TEXT' : 'Content';
const validBounds = (bounds, screen) => {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isInteger) || bounds.x < 0 || bounds.y < 0 || bounds.width < 1 || bounds.height < 1 || bounds.x + bounds.width > screen.width || bounds.y + bounds.height > screen.height) throw new Error('STUDIO_BOUNDS_OUTSIDE_SCREEN');
};
const screenSize = (width, height) => { if (width * height > 16777216) throw new Error('STUDIO_SCREEN_PIXEL_LIMIT'); };

export function describeStudioDocument(session, name = session.project.name) {
  const assetPaths = task => task.files.map((file, index) => {
    const effect = elementChildren(file, 'Effect')[0];
    const read = (attr, fallback = 0) => Number(effect ? effect.getAttribute(attr) ?? fallback : task.get('Effect', attr, fallback)) || 0;
    const defaults = { inSpeedMs: 100, outSpeedMs: 100, inStep: 1, outStep: 1, holdSeconds: 1, blinkIntervalMs: 100, waitForEnd: 1 };
    const effects = Object.fromEntries(Object.entries(NATIVE_FIELDS.effects).map(([key, [, attr, type]]) => [key, type === 'bool' ? Boolean(read(attr, defaults[key])) : read(attr, defaults[key])]));
    const type = read('BackgroundType');
    return { index, path: file.getAttribute('FILE_PTAH'), type: file.getAttribute('File_Type'), effects,
      background: { type: ['transparent', 'solid', 'image', 'animation'][type], color: fromColorRef(read('Backgroup')),
        opacity: read('Alpha', 100), colorKeyEnabled: Boolean(read('Transparent')), colorKey: fromColorRef(read('clsAlphaColor')),
        assetPath: effect ? effect.getAttribute(type === 3 ? 'BackgroupAnimation' : 'BackgroupImage') : task.get('Effect', type === 3 ? 'BackgroupAnimation' : 'BackgroupImage') },
      crop: Object.fromEntries(Array.from(elementChildren(file, 'IMAGE_CUT')[0]?.attributes || []).map(attr => [attr.name, attr.value])) };
  });
  return {
    name, selected: { screenId: session.screen?.id, programId: session.frame?.id, taskIds: session.selection.map(task => task.id) },
    screens: session.project.screens.map(screen => ({ id: screen.id, name: screen.name, width: screen.width, height: screen.height,
      programs: screen.frames.map(frame => ({ id: frame.id, name: frame.name, enabled: frame.enabled, background: frame.background,
        schedule: Object.fromEntries(Array.from(frame.find('TIME_RULE2')?.attributes || []).map(attr => [attr.name, attr.value])),
        tasks: frame.tasks.map(task => ({ id: task.id, kind: task.kind, name: task.name, bounds: task.bounds, locked: task.locked,
          properties: describeNativeProperties(task),
          ...(['Text', 'WordArt'].includes(task.kind) ? { runs: rtfToRuns(task.value(taskTextPath(task))).map(({ font, ...run }) => ({ ...run, family: font })), text: rtfToText(task.value(taskTextPath(task))) } : {}),
          ...(task.kind === 'File' ? { media: assetPaths(task) } : {}),
          ...(task.kind === 'Table' ? { table: Object.fromEntries(Array.from(task.find('TableData')?.attributes || []).map(attr => [attr.name, attr.value])), rows: elementChildren(task.find('TableData'), 'Row').map(row => elementChildren(row, 'Cell').map(cell => ({ value: cell.textContent, attributes: Object.fromEntries(Array.from(cell.attributes || []).map(attr => [attr.name, attr.value])) }))) } : {})
        })) })) }))
  };
}

export function describeStudioAssets(assets) {
  return [...assets].map(([path, asset]) => ({ id: asset.id || path, name: asset.name || path, path,
    type: asset.blob?.type || asset.type || '', size: asset.blob?.size ?? asset.size ?? 0, available: Boolean(asset.blob) }));
}

export function validateStudioCalls(calls) {
  if (!Array.isArray(calls) || calls.length < 1 || calls.length > 256) throw new Error('STUDIO_CALL_LIMIT');
  if (JSON.stringify(calls).length > 2 * 1024 * 1024) throw new Error('STUDIO_ARGUMENT_LIMIT');
  const seen = new Set();
  for (const call of calls) {
    const capability = validateStudioCall(call);
    if (seen.has(call.id)) throw new Error('STUDIO_DUPLICATE_CALL_ID');
    seen.add(call.id);
    if (capability.exclusive && calls.length !== 1) throw new Error('STUDIO_EXCLUSIVE_CALL_REQUIRED');
  }
}

export function cloneStudioSession(session) {
  const clone = new EditorSession(LedProject.fromJson(session.project.toJson()));
  clone.project.name = session.project.name;
  clone.clipboard = session.clipboard;
  const map = new Map();
  session.project.screens.forEach((screen, si) => {
    const other = clone.project.screens[si]; map.set(screen.id, other);
    screen.frames.forEach((frame, fi) => { const next = other.frames[fi]; map.set(frame.id, next);
      frame.tasks.forEach((task, ti) => map.set(task.id, next.tasks[ti])); });
  });
  clone.screen = map.get(session.screen?.id) || clone.project.screens[0];
  clone.frame = map.get(session.frame?.id) || null;
  clone.selection = session.selection.map(task => map.get(task.id)).filter(Boolean);
  return { session: clone, references: map };
}

function getTaskOwner(session, task) {
  for (const screen of session.project.screens) for (const frame of screen.frames) if (frame.tasks.includes(task)) return { screen, frame };
  throw new Error('STUDIO_OBJECT_NOT_FOUND');
}
function getFrameOwner(session, frame) {
  const screen = session.project.screens.find(screen => screen.frames.includes(frame));
  if (!screen) throw new Error('STUDIO_OBJECT_NOT_FOUND'); return screen;
}

function setTable(task, args) {
  if (task.kind !== 'Table') throw new Error('STUDIO_KIND_MISMATCH');
  const table = task.node('TableData');
  for (const [key, attr] of [['rowHeight', 'RowHeight'], ['columnWidth', 'ColumnWidth']]) if (own(args, key)) table.setAttribute(attr, args[key]);
  for (const [key, attr] of [['background', 'BackgroundColor'], ['gridColor', 'GridColor'], ['textColor', 'TextColor']]) if (own(args, key)) table.setAttribute(attr, toColorRef(args[key]));
  for (const [key, attr] of [['rowHeights', 'RowHeights'], ['columnWidths', 'ColumnWidths']]) if (own(args, key)) table.setAttribute(attr, JSON.stringify(args[key]));
  if (args.font?.family) table.setAttribute('FontName', args.font.family);
  if (args.font?.size) table.setAttribute('FontSize', args.font.size);
  const oldRows = elementChildren(table, 'Row'); oldRows.forEach(row => table.removeChild(row));
  args.rows.forEach((values, rowIndex) => {
    const row = oldRows[rowIndex] || table.ownerDocument.createElement('Row');
    const oldCells = elementChildren(row, 'Cell'); oldCells.forEach(cell => row.removeChild(cell));
    values.forEach((input, column) => {
      const value = typeof input === 'string' ? { value: input } : input;
      const cell = oldCells[column] || table.ownerDocument.createElement('Cell');
      cell.textContent = value.value;
      const font = { ...(args.font || {}), ...(value.font || {}) };
      if (font.family) cell.setAttribute('FaceName', font.family);
      if (font.size) cell.setAttribute('FontSize', font.size);
      for (const [key, attr] of [['bold', 'Bold'], ['italic', 'Italic'], ['underline', 'Underline']]) if (own(font, key)) cell.setAttribute(attr, Number(font[key]));
      for (const [key, attr] of [['color', 'Color'], ['background', 'BackgroundColor']]) if (own(value, key) || own(font, key)) cell.setAttribute(attr, toColorRef(value[key] ?? font[key]));
      if (own(value, 'width')) cell.setAttribute('Width', value.width);
      if (own(value, 'padding')) cell.setAttribute('Padding', value.padding);
      let format = Number(cell.getAttribute('Format') ?? 0x24);
      const horizontal = value.horizontal || font.align;
      if (horizontal) { if (!['left', 'center', 'right'].includes(horizontal)) throw new Error('STUDIO_TABLE_ALIGNMENT'); format = format & ~3 | ({ left: 0, center: 1, right: 2 }[horizontal]); }
      if (value.vertical) format = format & ~12 | ({ top: 0, center: 4, bottom: 8 }[value.vertical]);
      if (own(value, 'wrap')) format = value.wrap ? format | 16 : format & ~16;
      if (own(value, 'singleLine')) format = value.singleLine ? format | 32 : format & ~32;
      else if (value.wrap) format &= ~32;
      cell.setAttribute('Format', format); row.appendChild(cell);
    });
    table.appendChild(row);
  });
  task.set('TableList', 'TABLE_NUMBER', 1);
}

function setSchedule(frame, args) {
  const path = 'TIME_RULE2'; frame.set(path, 'TIME_RULE_ISUSE', Number(args.enabled ?? true));
  if (own(args, 'dateRange')) {
    frame.set(path, 'TIME_RULE_USE_DATERULE', Number(args.dateRange !== null));
    if (args.dateRange) {
      if (args.dateRange.end < args.dateRange.start) throw new Error('STUDIO_INVALID_DATE');
      for (const [which, prefix] of [['start', 'TIME_RULE_BEIGNDATE'], ['end', 'TIME_RULE_ENDDATE']]) {
        const [year, month, day] = args.dateRange[which].split('-').map(Number);
        const date = new Date(`${args.dateRange[which]}T00:00:00Z`);
        if (year < 1 || !Number.isFinite(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) throw new Error('STUDIO_INVALID_DATE');
        ['YEAR', 'MONTH', 'DAY'].forEach((key, index) => frame.set(path, `${prefix}_${key}`, [year, month, day][index]));
      }
    }
  }
  if (own(args, 'timeRange')) {
    frame.set(path, 'TIME_RULE_USETIMERULE', Number(args.timeRange !== null));
    if (args.timeRange) for (const [which, prefix] of [['start', 'TIME_RULE_BEGINTIME'], ['end', 'TIME_RULE_ENDTIMETIME']]) args.timeRange[which].split(':').forEach((value, index) => frame.set(path, `${prefix}_${['HOUR', 'MINUTE', 'SECOND'][index]}`, Number(value)));
  }
  for (const [key, attr] of [['days', 'TIME_RULE_WEEKRULE'], ['hours', 'TIME_RULE_HOURSRULE']]) if (own(args, key)) frame.set(path, attr, args[key] === null ? 0 : args[key].reduce((bits, index) => bits | 1 << index + 1, 1));
}

function mapInitialReferences(session) { return new Map(targets(session).map(object => [object.id, object])); }

export function applyNativeStudioCalls(session, calls, assets, { references = mapInitialReferences(session), canvasFactory, now = new Date() } = {}) {
  const aliases = new Map(), results = [], textMeasurementBudget = { remaining: 4194304 };
  const resolve = (id, type) => {
    if (typeof id !== 'string') throw new Error('STUDIO_OBJECT_NOT_FOUND');
    if (id.startsWith('$')) {
      const match = /^\$([a-zA-Z0-9_-]+)(?:\.(id|programId|screenId))?$/.exec(id);
      const result = match && aliases.get(match[1]);
      id = result && own(result, match[2] || 'id') ? result[match[2] || 'id'] : null;
    }
    const object = references.get(id) || targets(session).find(object => object.id === id);
    if (!object || !targets(session).includes(object) || type === 'task' && !(object instanceof ProgramTask) || type === 'program' && !object.tasks || type === 'screen' && !object.frames) throw new Error('STUDIO_OBJECT_NOT_FOUND');
    return object;
  };
  const frame = id => id ? resolve(id, 'program') : session.frame;
  const activate = target => {
    if (target instanceof ProgramTask) { const owner = getTaskOwner(session, target); session.screen = owner.screen; session.frame = owner.frame; session.selection = [target]; }
    else if (target?.tasks) { session.screen = getFrameOwner(session, target); session.frame = target; session.selection = []; }
    else if (target?.frames) { session.screen = target; session.frame = target.frames[0] || null; session.selection = []; }
  };
  const selectTasks = ids => {
    const tasks = ids.map(id => resolve(id, 'task'));
    if (new Set(tasks).size !== tasks.length) throw new Error('STUDIO_DUPLICATE_TARGET');
    if (tasks.length) { const owner = getTaskOwner(session, tasks[0]); if (tasks.some(task => getTaskOwner(session, task).frame !== owner.frame)) throw new Error('STUDIO_SAME_PROGRAM_REQUIRED'); activate(tasks[0]); }
    session.selection = tasks; return tasks;
  };
  for (const call of calls) {
    const args = call.arguments, name = call.name.slice('studio_'.length); let result;
    if (name === 'inspect') result = { screens: session.project.screens.length, programs: session.project.screens.reduce((sum, screen) => sum + screen.frames.length, 0), windows: session.project.screens.reduce((sum, screen) => sum + screen.frames.reduce((n, frame) => n + frame.tasks.length, 0), 0), selectedTaskIds: session.selection.map(task => task.id) };
    else if (name === 'check_design') {
      const item = frame(args.programId); if (!item) throw new Error('STUDIO_OBJECT_NOT_FOUND');
      const tasks = args.taskIds?.map(id => resolve(id, 'task'));
      if (tasks && (new Set(tasks).size !== tasks.length || tasks.some(task => !item.tasks.includes(task)))) throw new Error('STUDIO_SAME_PROGRAM_REQUIRED');
      result = checkStudioDesign(item, getFrameOwner(session, item), assets, { tasks, canvasFactory });
    }
    else if (name === 'create_screen') { screenSize(args.width, args.height); const screen = session.addScreen(args.name, args.width, args.height); result = { id: screen.id, screenId: screen.id, programId: screen.frames[0].id }; }
    else if (name === 'update_screen') {
      const screen = resolve(args.screenId, 'screen'), width = args.width ?? screen.width, height = args.height ?? screen.height; screenSize(width, height);
      for (const frame of screen.frames) for (const task of frame.tasks) validBounds(task.bounds, { width, height });
      if (own(args, 'name')) screen.name = args.name; screen.width = width; screen.height = height; result = { id: screen.id, width, height };
    } else if (name === 'remove_screen') { const screen = resolve(args.screenId, 'screen'); session.removeScreen(screen); references.delete(screen.id); result = { id: screen.id, removed: true }; }
    else if (name === 'create_program') { if (args.screenId) activate(resolve(args.screenId, 'screen')); const item = session.addFrame(args.name); if (own(args, 'background')) item.background = args.background; if (own(args, 'enabled')) item.enabled = args.enabled; result = { id: item.id, programId: item.id, screenId: session.screen.id }; }
    else if (name === 'update_program') { const item = resolve(args.programId, 'program'); if (own(args, 'name')) item.name = args.name; if (own(args, 'background')) item.background = args.background; if (own(args, 'enabled')) item.enabled = args.enabled; result = { id: item.id }; }
    else if (name === 'remove_program') { const item = resolve(args.programId, 'program'); activate(item); session.removeFrame(item); references.delete(item.id); result = { id: item.id, removed: true }; }
    else if (name === 'reorder_program') {
      const item = resolve(args.programId, 'program'), screen = getFrameOwner(session, item), before = args.beforeProgramId ? resolve(args.beforeProgramId, 'program') : null;
      if (before && getFrameOwner(session, before) !== screen) throw new Error('STUDIO_SAME_SCREEN_REQUIRED');
      if (before !== item) { screen.frames.splice(screen.frames.indexOf(item), 1); screen.frames.splice(before ? screen.frames.indexOf(before) : screen.frames.length, 0, item); screen.sync(); }
      result = { id: item.id };
    } else if (name === 'create_task') {
      if (args.programId) activate(resolve(args.programId, 'program'));
      const task = session.addTask(args.kind); if (own(args, 'name')) task.name = args.name;
      if (args.bounds) { validBounds(args.bounds, session.screen); task.bounds = args.bounds; }
      if (args.properties) setNativeProperties(task, args.properties, assets, now);
      result = { id: task.id, kind: task.kind, programId: session.frame.id, screenId: session.screen.id };
    } else if (name === 'update_task') {
      const task = resolve(args.taskId, 'task'); activate(task);
      if (own(args, 'locked')) task.locked = args.locked;
      if (args.bounds) { if (task.locked) throw new Error('STUDIO_WINDOW_LOCKED'); validBounds(args.bounds, session.screen); task.bounds = args.bounds; }
      if (own(args, 'name')) task.name = args.name;
      if (args.properties) setNativeProperties(task, args.properties, assets, now);
      result = { id: task.id, bounds: task.bounds };
    } else if (name === 'remove_task') { const task = resolve(args.taskId, 'task'); activate(task); session.deleteSelected(); references.delete(task.id); result = { id: task.id, removed: true }; }
    else if (name === 'move_task') {
      const task = resolve(args.taskId, 'task'), target = resolve(args.programId, 'program'), before = args.beforeTaskId ? resolve(args.beforeTaskId, 'task') : null;
      if (before && !target.tasks.includes(before)) throw new Error('STUDIO_SAME_PROGRAM_REQUIRED');
      if (before === task) throw new Error('STUDIO_DUPLICATE_TARGET');
      session.moveTask(task, target, before, args.duplicate); const moved = session.task; moved.bounds = constrain(moved.bounds, session.screen.bounds);
      result = { id: moved.id, kind: moved.kind, programId: target.id };
    } else if (name === 'arrange' || name === 'layout' || name === 'layer') {
      const tasks = selectTasks(args.taskIds), unlocked = tasks.filter(task => !task.locked);
      if (name === 'arrange') session.arrange(args.action);
      else if (name === 'layer') session.layer(['front', 'up'].includes(args.direction) ? 1 : -1, ['front', 'back'].includes(args.direction));
      else if (unlocked.length) { const bounds = computeNativeLayout(session.screen, unlocked.length, args); unlocked.forEach((task, index) => { task.bounds = bounds[index]; }); }
      result = { taskIds: tasks.map(task => task.id), bounds: tasks.map(task => ({ id: task.id, ...task.bounds })), skippedLocked: name === 'layer' ? [] : tasks.filter(task => task.locked).map(task => task.id) };
    } else if (name === 'select') { if (args.screenId) activate(resolve(args.screenId, 'screen')); if (args.programId) activate(resolve(args.programId, 'program')); if (args.taskIds) selectTasks(args.taskIds); result = { id: session.task?.id || session.frame?.id || session.screen.id }; }
    else if (name === 'clipboard') {
      if (args.programId) activate(resolve(args.programId, 'program')); else if (args.taskIds) selectTasks(args.taskIds);
      if (args.action === 'paste') session.paste();
      else if (args.action === 'cut') session.cut(Boolean(args.programId)); else session.copy(Boolean(args.programId));
      result = { id: session.task?.id || session.frame?.id, clipboardAvailable: session.canPaste };
    } else if (name === 'set_text') {
      const task = resolve(args.taskId, 'task'); if (!['Text', 'WordArt'].includes(task.kind)) throw new Error('STUDIO_KIND_MISMATCH');
      if (own(args, 'text') === own(args, 'runs')) throw new Error('STUDIO_TEXT_OR_RUNS_REQUIRED');
      const style = fontStyle(args.style || {});
      task.setValue(taskTextPath(task), args.runs ? runsToRtf(args.runs.map(run => fontStyle({ ...style, ...run }))) : plainTextToRtf(args.text, style));
      if (args.layout) setNativeTextLayout(task, args.layout); activate(task); result = { id: task.id, characters: rtfToText(task.value(taskTextPath(task))).length };
    } else if (name === 'set_media') {
      const task = resolve(args.taskId, 'task'); if (task.kind !== 'File') throw new Error('STUDIO_KIND_MISMATCH');
      const old = [...task.files]; if (!args.append) old.forEach(file => file.parentNode.removeChild(file));
      args.entries.forEach((entry, index) => {
        const { path } = authorizedAsset(assets, entry.assetId);
        const previous = !args.append && old[index]?.getAttribute('FILE_PTAH') === path ? old[index] : null;
        const file = previous || task.addFile(path); if (previous) task.node('FILE_LIST').appendChild(file);
        if (entry.crop) { const crop = entry.crop; if (crop.right <= crop.left || crop.bottom <= crop.top) throw new Error('STUDIO_INVALID_CROP'); const cut = elementChildren(file, 'IMAGE_CUT')[0] || file.appendChild(file.ownerDocument.createElement('IMAGE_CUT')); for (const [key, value] of Object.entries(crop)) cut.setAttribute(`IMAGE_CUT_${key.toUpperCase()}`, value); }
        if (own(entry, 'filter')) { const cut = elementChildren(file, 'IMAGE_CUT')[0] || file.appendChild(file.ownerDocument.createElement('IMAGE_CUT')); cut.setAttribute('IMAGE_EFFECT', entry.filter); }
        const wrapper = { get: (path, attr, fallback = '') => elementChildren(file, path)[0]?.getAttribute(attr) ?? fallback, number: (path, attr) => Number(elementChildren(file, path)[0]?.getAttribute(attr)) || 0, set: (path, attr, value) => { const node = elementChildren(file, path)[0] || file.appendChild(file.ownerDocument.createElement(path)); node.setAttribute(attr, value); } };
        if (entry.effects) for (const [name, value] of Object.entries(entry.effects)) { const [path, attr, type] = NATIVE_FIELDS.effects[name]; wrapper.set(path, attr, type === 'bool' ? Number(value) : value); }
        if (entry.background) setNativeBackground(wrapper, entry.background, assets);
      }); activate(task); result = { id: task.id, mediaCount: task.files.length };
    } else if (name === 'set_table') { const task = resolve(args.taskId, 'task'); setTable(task, args); activate(task); result = { id: task.id, rows: args.rows.length, columns: Math.max(0, ...args.rows.map(row => row.length)) }; }
    else if (name === 'set_schedule') { const item = resolve(args.programId, 'program'); setSchedule(item, args); result = { id: item.id, scheduleStored: true, deviceScheduleVerified: false }; }
    else if (name === 'fit_text') { const task = resolve(args.taskId, 'task'); result = { id: task.id, ...fitNativeText(task, args, canvasFactory, textMeasurementBudget) }; }
    else if (name === 'apply_theme') {
      const item = frame(args.programId); if (!item) throw new Error('STUDIO_OBJECT_NOT_FOUND');
      item.background = args.background;
      const selected = args.taskIds ? args.taskIds.map(id => resolve(id, 'task')) : item.tasks;
      for (const task of selected) {
        if (!item.tasks.includes(task)) throw new Error('STUDIO_SAME_PROGRAM_REQUIRED');
        if (['Text', 'WordArt'].includes(task.kind)) {
          task.setValue(taskTextPath(task), runsToRtf(rtfToRuns(task.value(taskTextPath(task))).map(run => ({ ...run, color: args.textColor, ...(args.family ? { font: args.family } : {}) }))));
          if (own(args, 'gradient')) setNativeProperties(task, { fill: args.gradient
            ? { type: 'gradient', startColor: args.textColor, endColor: args.accentColor }
            : { type: 'none' } }, assets, now);
        } else if (['DateTime', 'Timer', 'Sensor', 'Weather'].includes(task.kind)) setNativeFont(task, { color: args.textColor, ...(args.family ? { family: args.family } : {}) });
        else if (task.kind === 'Table') { task.set('TableData', 'BackgroundColor', toColorRef(args.background)); task.set('TableData', 'TextColor', toColorRef(args.textColor)); task.set('TableData', 'GridColor', toColorRef(args.accentColor)); for (const row of elementChildren(task.find('TableData'), 'Row')) for (const cell of elementChildren(row, 'Cell')) { cell.setAttribute('Color', toColorRef(args.textColor)); cell.setAttribute('BackgroundColor', toColorRef(args.background)); if (args.family) cell.setAttribute('FaceName', args.family); } }
      }
      result = { id: item.id, taskIds: selected.map(task => task.id), palette: { background: args.background, textColor: args.textColor, accentColor: args.accentColor } };
    } else throw new Error('STUDIO_EXTERNAL_CALL_REQUIRED');
    for (const object of targets(session)) if (!references.has(object.id)) references.set(object.id, object);
    aliases.set(call.id, result); results.push({ id: call.id, name: call.name, ok: true, result });
  }
  if (targets(session).length > 4096) throw new Error('STUDIO_OBJECT_LIMIT');
  return results;
}

export function preflightStudioCalls(session, calls, assets, options = {}) {
  validateStudioCalls(calls);
  const clone = cloneStudioSession(session);
  let results;
  clone.session.transact('XMate preflight', () => { results = applyNativeStudioCalls(clone.session, calls, assets, { ...options, references: clone.references }); });
  return results;
}

export function commitStudioCalls(session, calls, assets, options = {}) {
  preflightStudioCalls(session, calls, assets, options);
  let results;
  const clipboard = session.clipboard;
  try { session.transact('XMate · native Studio edit', () => { results = applyNativeStudioCalls(session, calls, assets, options); }); }
  catch (error) { session.clipboard = clipboard; throw error; }
  // Selection/clipboard-only actions need an editor redraw but do not increment
  // the bridge's content revision when the document fingerprint is unchanged.
  session.notify();
  return results;
}

export const findStudioObject = (session, id) => targets(session).find(object => object.id === id) || null;
export const getStudioCapability = name => STUDIO_CAPABILITIES.find(capability => capability.name === name) || null;
