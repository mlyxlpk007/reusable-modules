import { tr } from './i18n.js';
import { encodeDocumentJson, decodeDocumentJson } from './documentJson.js';

// The DOM is an internal compatibility bridge. New XStudio files use structured
// JSON; legacy spellings and unknown nodes remain intact through both formats.
export const TYPE_NAMES = Object.freeze({ File: 'VIDEOTASKOBJECT', Text: 'TEXTTASKOBJECT', WordArt: 'WordArtProgramObject', DateTime: 'DATETASKOBJECT', Timer: 'TIMETASKOBJECT', Sensor: 'TANDHTASKOBJECT', Weather: 'WEATHERTASKOBJECT', Table: 'EXCELGRIDOBJECT' });
export const kindLabels = Object.freeze({ File: '文件', Text: '文字', WordArt: '艺术字', DateTime: '日期时间', Timer: '计时', Sensor: '温湿度', Weather: '天气', Table: '表格', Unknown: '旧版内容' });
const taskNames = { File: 'File', Text: 'Text', WordArt: 'WordArt', DateTime: 'Date Time', Timer: 'Count Time', Sensor: 'T/H', Weather: 'Weather', Table: 'Table' };
const ids = new WeakMap();
let nextId = 1;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const int = (value, fallback = 0) => Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback;
const children = (element, name) => Array.from(element?.childNodes || []).filter(n => n.nodeType === 1 && (!name || n.nodeName === name));
const newElement = name => new DOMParser().parseFromString(`<${name}/>`, 'application/xml').documentElement;
const xmlString = element => new XMLSerializer().serializeToString(element);

export function fromColorRef(value) {
  const n = int(value) >>> 0;
  return `#${[n & 255, (n >>> 8) & 255, (n >>> 16) & 255].map(c => c.toString(16).padStart(2, '0')).join('')}`;
}

export function toColorRef(value) {
  if (typeof value === 'number') return value | 0;
  const hex = String(value || '#000000').replace('#', '');
  const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex;
  if (!/^[\da-f]{6}$/i.test(full)) return 0;
  return parseInt(full.slice(0, 2), 16) | (parseInt(full.slice(2, 4), 16) << 8) | (parseInt(full.slice(4, 6), 16) << 16);
}

export function constrain(value, screen) {
  const width = clamp(int(value.width, 1), 1, Math.max(1, int(screen.width, 1)));
  const height = clamp(int(value.height, 1), 1, Math.max(1, int(screen.height, 1)));
  return { x: clamp(int(value.x), 0, screen.width - width), y: clamp(int(value.y), 0, screen.height - height), width, height };
}

export function autoZoom(viewport, screen) {
  const zoom = Math.max(1, Math.floor(Math.min(viewport.width / screen.width, viewport.height / screen.height)));
  return zoom === 2 ? 1 : Math.min(zoom, 100);
}

export class XmlObject {
  constructor(data) {
    this.data = data;
    if (!ids.has(data)) ids.set(data, `icreate-${nextId++}`);
  }
  get id() { return ids.get(this.data); }
  find(path = '') {
    return String(path).split('/').filter(Boolean).reduce((node, name) => children(node, name)[0] || null, this.data);
  }
  node(path = '') {
    return String(path).split('/').filter(Boolean).reduce((node, name) => {
      let child = children(node, name)[0];
      if (!child) { child = node.ownerDocument.createElement(name); node.appendChild(child); }
      return child;
    }, this.data);
  }
  get(path, attribute, fallback = '') { return this.find(path)?.getAttribute(attribute) ?? String(fallback); }
  number(path, attribute, fallback = 0) {
    // Match the desktop's fallback-on-missing-node, zero-on-missing-attribute rule.
    const node = this.find(path);
    return node ? int(node.getAttribute(attribute) ?? 0) : fallback;
  }
  set(path, attribute, value) { this.node(path).setAttribute(attribute, String(value ?? '')); }
  value(path, fallback = '') { return this.find(path)?.textContent ?? fallback; }
  setValue(path, value) { this.node(path).textContent = String(value ?? ''); }
  toXml() { return xmlString(this.data); }
}

export class ProgramTask extends XmlObject {
  get kind() { return Object.keys(TYPE_NAMES).find(k => TYPE_NAMES[k] === this.get('', 'PLAY_TYPE')) || 'Unknown'; }
  get name() { return this.get('', 'Object_Name', 'Window'); }
  set name(value) { this.set('', 'Object_Name', value); }
  get bounds() {
    const p = 'Window_info/WINDOW_RECT';
    return { x: this.number(p, 'WINDOW_X'), y: this.number(p, 'WINDOW_Y'), width: Math.max(1, this.number(p, 'WINDOW_WEITH', 128)), height: Math.max(1, this.number(p, 'WINDOW_HEIGHT', 64)) };
  }
  set bounds(value) {
    const p = 'Window_info/WINDOW_RECT';
    for (const [field, attribute] of Object.entries({ x: 'WINDOW_X', y: 'WINDOW_Y', width: 'WINDOW_WEITH', height: 'WINDOW_HEIGHT' })) this.set(p, attribute, int(value[field], field === 'width' || field === 'height' ? 1 : 0));
  }
  get locked() { return this.number('Effect', 'Lock') !== 0; }
  set locked(value) { this.set('Effect', 'Lock', value ? 1 : 0); }
  get rtf() { return this.value('Content'); }
  set rtf(value) { this.setValue('Content', value); }
  get binaryTextColor() { return this.number('TextRendering', 'BinaryColor') !== 0; }
  set binaryTextColor(value) { this.set('TextRendering', 'BinaryColor', value ? 1 : 0); }
  get files() { return children(this.find('FILE_LIST'), 'FILE_OBJECT'); }
  addFile(path) {
    const extension = String(path).split('.').pop().toLowerCase();
    if (!['bmp', 'jpg', 'jpeg', 'png', 'gif', 'mp4', 'avi', 'wmv', 'mpg', 'mpeg', 'webp', 'webm', 'mov'].includes(extension)) throw new Error(tr('请选择图片或视频素材。Flash/SWF 不再支持，请替换为视频。'));
    const node = this.data.ownerDocument.createElement('FILE_OBJECT');
    node.setAttribute('FILE_PTAH', path);
    node.setAttribute('FILE_DESTPTAH', '');
    node.setAttribute('FILE_ISRGBFILE', '0');
    node.setAttribute('File_Type', extension === 'gif' ? '3' : ['bmp', 'jpg', 'jpeg', 'png', 'webp'].includes(extension) ? '1' : '2');
    node.appendChild(this.node('Effect').cloneNode(true));
    this.node('FILE_LIST').appendChild(node);
    return node;
  }
  replaceFileWithVideo(file, path) {
    if (!this.files.includes(file)) throw new Error(tr('素材不属于当前文件窗口。'));
    if (!/\.(mp4|avi|wmv|mpg|mpeg|webm|mov)$/i.test(path)) throw new Error(tr('请选择视频文件替换原素材。'));
    file.setAttribute('FILE_PTAH', path);
    file.setAttribute('FILE_DESTPTAH', '');
    file.setAttribute('FILE_ISRGBFILE', '0');
    file.setAttribute('File_Type', '2');
  }
  static create(kind, bounds = { x: 0, y: 0, width: 128, height: 64 }) {
    if (!TYPE_NAMES[kind]) throw new Error(tr('不支持的内容类型：{kind}', { kind }));
    const task = new ProgramTask(newElement('PLAY_TASK'));
    task.set('', 'PLAY_TYPE', TYPE_NAMES[kind]); task.name = taskNames[kind]; task.bounds = bounds;
    task.set('Window_info/WINDOWENTITY', 'WindowEntityType', 1);
    for (const [key, value] of Object.entries({ WINDOW_BORER_TYPE: 0, WINDOW_BORER_SIZE: 0, WINDOW_BORER_COLOR: 16711680 })) task.set('Window_info/WINDOW_BORER', key, value);
    for (const [key, value] of Object.entries({ EffectType: 0, EffectIn: 0, EffectOut: 0, EffectInSpeed: 100, EffectOutSpeed: 100, EffectStop: 1, EffectStopTime: 1, EffectDelay: 0, Lock: 0, EFFECT_WAITFOREND: 1, EffectInSpace: 1, EffectOutSpace: 1, StopFlash: 0, StopFlashSpeed: 100, BackgroundType: 0, Backgroup: 0, Alpha: 100, Transparent: 0, clsAlphaColor: 0 })) task.set('Effect', key, value);
    if (kind === 'Text') {
      task.rtf = '';
      task.set('Text_offset', 'X', 0); task.set('Text_offset', 'Y', 0);
      task.set('Text_spacing', 'character', 0); task.set('Text_spacing', 'line', 0);
      for (const [key, value] of Object.entries({ LineSpaceType: 1, CheckShadow: 1, ShadowColor: 65536, TXT_MULTILINE: 1, TXT_TYPE: 0 })) task.setValue(key, value);
    }
    if (kind === 'DateTime') for (const [key, value] of Object.entries({ DateType: 0, bYear: 1, bMonth: 1, bDay: 1, Hour: 1, Minute: 1, Second: 1, Week: 0, dateColor: 65280, Multiline: 1 })) task.set('clock', key, value);
    if (kind === 'Timer') {
      for (const key of ['ShowDay', 'ShowHour', 'ShowMinute', 'ShowSecond']) task.set('TimeEffect', key, 1);
      task.set('TimeEffect', 'strInputWord', 'Count Time'); task.set('TimeEffect', 'colorInputWord', 65280);
      task.set('TimeEffect', 'Target', new Date(Date.now() + 86400000).toISOString());
    }
    if (kind === 'Sensor') for (const [key, value] of Object.entries({ Temperature: 'Temperature:', Humidity: 'Humidity:', ShowTemperature: 1, ShowHumidity: 1 })) task.set('TandH', key, value);
    if (kind === 'WordArt') { task.setValue('WORDART/ART_TEXT', 'Word Art'); task.set('WORDART/ART_TEXT', 'ART_ANGLE', 0); }
    if (kind === 'Table') { task.set('TableList', 'TABLE_NUMBER', 1); task.set('TableList', 'TABLE_PATH', ''); }
    return task;
  }
}

export class ProgramFrame extends XmlObject {
  constructor(data) { super(data); this.tasks = children(data, 'PLAY_TASK').map(node => new ProgramTask(node)); }
  get name() { return this.get('', 'Object_Name', 'Program task'); }
  set name(value) { this.set('', 'Object_Name', value); }
  get enabled() { return this.number('', 'VALID') !== 0; }
  set enabled(value) { this.set('', 'VALID', value ? 1 : 0); }
  get background() { return fromColorRef(this.number('', 'FRAMEBACKGROUND_COLOR')); }
  set background(value) { this.set('', 'FRAMEBACKGROUND_COLOR', toColorRef(value)); }
  add(task) {
    let index = task.kind === 'Text' ? this.tasks.length : this.tasks.findIndex(t => t.kind === 'Text');
    if (index < 0) index = this.tasks.length;
    this.tasks.splice(index, 0, task); this.sync(); return task;
  }
  remove(task) {
    const index = this.tasks.indexOf(task);
    if (index >= 0) this.tasks.splice(index, 1);
    if (task.data.parentNode === this.data) this.data.removeChild(task.data);
  }
  sync() {
    for (const node of children(this.data, 'PLAY_TASK')) this.data.removeChild(node);
    for (const task of this.tasks) this.data.appendChild(task.data);
  }
  static create(index = 1) {
    const frame = new ProgramFrame(newElement('FRAMETASK'));
    frame.name = `Program task${index}`; frame.background = '#000000'; frame.enabled = true;
    return frame;
  }
}

export class LedScreen extends XmlObject {
  constructor(data) { super(data); this.frames = children(data, 'FRAMETASK').map(node => new ProgramFrame(node)); }
  get name() { return this.get('', 'LED_NAME', 'Screen'); }
  set name(value) { this.set('', 'LED_NAME', value); }
  get width() { return clamp(this.number('', 'LED_WEITH', 128), 1, 16384); }
  set width(value) { this.set('', 'LED_WEITH', clamp(int(value, 128), 1, 16384)); }
  get height() { return clamp(this.number('', 'LED_HEIGHT', 64), 1, 16384); }
  set height(value) { this.set('', 'LED_HEIGHT', clamp(int(value, 64), 1, 16384)); }
  get zoom() { return this.number('', 'LED_ZOOM'); }
  set zoom(value) { this.set('', 'LED_ZOOM', clamp(int(value), 0, 100)); }
  get bounds() { return { x: 0, y: 0, width: this.width, height: this.height }; }
  add(frame) { this.frames.push(frame); this.data.appendChild(frame.data); return frame; }
  remove(frame) {
    const index = this.frames.indexOf(frame);
    if (index >= 0) this.frames.splice(index, 1);
    if (frame.data.parentNode === this.data) this.data.removeChild(frame.data);
  }
  sync() {
    for (const node of children(this.data, 'FRAMETASK')) this.data.removeChild(node);
    for (const frame of this.frames) this.data.appendChild(frame.data);
  }
  static create(name = 'Screen', width = 128, height = 64) {
    const screen = new LedScreen(newElement('LEDSYSTEM'));
    screen.name = name; screen.width = width; screen.height = height; screen.zoom = 0;
    screen.add(ProgramFrame.create()); return screen;
  }
}

export class LedProject {
  constructor(document) {
    if (document?.documentElement?.nodeName !== 'LedDoc') throw new Error(tr('工程结构无效：缺少 LedDoc 根节点。'));
    this.document = document;
    this.screens = children(document.documentElement, 'LEDSYSTEM').map(node => new LedScreen(node));
    if (!this.screens.length) throw new Error(tr('项目没有 LEDSYSTEM 屏幕。'));
    this.name = '未命名项目';
  }
  static parse(xml) {
    if (typeof xml !== 'string' || xml.length > 64 * 1024 * 1024) throw new Error(tr('项目不是有效 XML，或超过 64 MB 大小限制。'));
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error(tr('不支持包含 DTD 或实体定义的项目。'));
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    if (document.getElementsByTagName('parsererror').length) throw new Error(tr('项目 XML 格式错误，请检查原文件。'));
    return new LedProject(document);
  }
  static create() {
    const document = new DOMParser().parseFromString('<LedDoc/>', 'application/xml');
    document.documentElement.appendChild(LedScreen.create().data);
    return new LedProject(document);
  }
  static fromJson(document) { return new LedProject(decodeDocumentJson(document)); }
  toJson() { return encodeDocumentJson(this.document); }
  add(screen) { this.screens.push(screen); this.document.documentElement.appendChild(screen.data); return screen; }
  remove(screen) {
    const index = this.screens.indexOf(screen);
    if (index >= 0) this.screens.splice(index, 1);
    if (screen.data.parentNode === this.document.documentElement) this.document.documentElement.removeChild(screen.data);
  }
  toXml() { return `<?xml version="1.0" encoding="utf-8"?>\n${xmlString(this.document).replace(/^<\?xml[^?]*\?>\s*/, '')}`; }
}

export class EditorSession {
  constructor(project = LedProject.create()) {
    this.project = project; this.screen = project.screens[0]; this.frame = this.screen.frames[0] || null;
    this.selection = []; this.revision = 0; this.listeners = new Set();
    this.undoStack = []; this.redoStack = []; this.clipboard = null;
    this.savedXml = this.snapshot(); this.lastEdit = null; this.depth = 0;
    this.subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
    this.getSnapshot = () => this.revision;
  }
  get task() { return this.selection.at(-1) || null; }
  get modified() { return this.savedXml !== this.snapshot(); }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get canPaste() { return !!this.clipboard; }
  snapshot() { return this.project.toXml(); }
  notify() { this.revision++; for (const listener of this.listeners) listener(); }
  load(project) {
    this.project = project; this.screen = project.screens[0]; this.frame = this.screen.frames[0] || null;
    this.selection = []; this.undoStack = []; this.redoStack = []; this.lastEdit = null;
    this.savedXml = this.snapshot(); this.notify();
  }
  saved() { this.savedXml = this.snapshot(); this.notify(); }
  checkpoint(label = '编辑') {
    this.undoStack.push({ xml: this.snapshot(), label });
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = []; this.lastEdit = null;
  }
  transact(label, action, options = {}) {
    if (typeof label === 'function') { options = action || {}; action = label; label = '编辑'; }
    if (this.depth) return action();
    const before = this.snapshot();
    const location = this.location();
    let result;
    try { this.depth++; result = action(); }
    catch (error) { this.restoreXml(before, location); this.notify(); throw error; }
    finally { this.depth--; }
    if (this.snapshot() !== before) {
      const now = Date.now();
      const key = options.coalesceKey;
      const coalescing = key && this.lastEdit?.key === key && now - this.lastEdit.time < (options.coalesceMs ?? 850);
      if (!coalescing) {
        this.undoStack.push({ xml: before, label });
        if (this.undoStack.length > 100) this.undoStack.shift();
      }
      this.redoStack = []; this.lastEdit = key ? { key, time: now } : null;
      this.notify();
    }
    return result;
  }
  edit(action, label = '编辑') { return this.transact(label, action); }
  selectScreen(screen) {
    if (!this.project.screens.includes(screen)) return;
    this.screen = screen; this.frame = screen.frames[0] || null; this.selection = []; this.lastEdit = null; this.notify();
  }
  selectFrame(frame) {
    const owner = this.project.screens.find(screen => screen.frames.includes(frame));
    if (!owner) return;
    this.screen = owner; this.frame = frame; this.selection = []; this.lastEdit = null; this.notify();
  }
  selectTask(task, additive = false) {
    if (!additive) this.selection = [];
    if (task) {
      const owner = this.project.screens.flatMap(screen => screen.frames.map(frame => ({ screen, frame }))).find(pair => pair.frame.tasks.includes(task));
      if (!owner) return;
      if (owner.frame !== this.frame) this.selection = [];
      this.screen = owner.screen; this.frame = owner.frame;
      this.selection = this.selection.includes(task) ? this.selection.filter(t => t !== task) : [...this.selection, task];
    }
    this.lastEdit = null; this.notify();
  }
  select(task, toggle = false) { this.selectTask(task, toggle); }
  clearSelection() { this.selectTask(null); }
  selectAll() { this.selection = [...(this.frame?.tasks || [])]; this.notify(); }
  addScreen(name = 'Screen', width = 128, height = 64) {
    let screen;
    this.transact('新建屏幕', () => { screen = this.project.add(LedScreen.create(name, width, height)); this.screen = screen; this.frame = screen.frames[0]; this.selection = []; });
    return screen;
  }
  removeScreen(screen = this.screen) {
    if (this.project.screens.length <= 1) throw new Error(tr('项目至少保留一个屏幕。'));
    this.transact('关闭屏幕', () => {
      this.project.remove(screen);
      if (this.screen === screen) { this.screen = this.project.screens[0]; this.frame = this.screen.frames[0] || null; this.selection = []; }
    });
  }
  addFrame(name) {
    let frame;
    this.transact('新建节目', () => { frame = ProgramFrame.create(this.screen.frames.length + 1); if (name) frame.name = name; this.screen.add(frame); this.frame = frame; this.selection = []; });
    return frame;
  }
  removeFrame(frame = this.frame) {
    if (!frame) return;
    this.transact('删除节目', () => { this.screen.remove(frame); if (this.frame === frame) { this.frame = this.screen.frames[0] || null; this.selection = []; } });
  }
  addTask(kind, fromContextMenu = false) {
    let task;
    this.transact('添加内容', () => {
      if (!this.frame || !this.screen.frames.includes(this.frame)) { this.frame = ProgramFrame.create(this.screen.frames.length + 1); this.screen.add(this.frame); }
      let bounds = this.screen.bounds;
      if (fromContextMenu && kind !== 'Text') {
        const offset = this.frame.tasks.length * 10;
        bounds = constrain({ x: offset, y: offset, width: Math.min(95, this.screen.width), height: Math.min(95, this.screen.height) }, this.screen.bounds);
      }
      task = ProgramTask.create(kind, bounds); this.frame.add(task); this.selection = [task];
    });
    return task;
  }
  add(kind, fromContextMenu = false) { return this.addTask(kind, fromContextMenu); }
  deleteSelected() {
    if (!this.frame || !this.selection.length) return;
    this.transact('删除内容', () => { for (const task of this.selection) this.frame.remove(task); this.selection = []; });
  }
  delete() { this.deleteSelected(); }
  copy(frame = false) {
    if (frame && this.frame) this.clipboard = this.frame.toXml();
    else if (this.selection.length) this.clipboard = `<Selection>${this.selection.map(task => task.toXml()).join('')}</Selection>`;
    this.notify();
  }
  cut(frame = false) { this.copy(frame); if (frame) this.removeFrame(); else this.deleteSelected(); }
  paste() {
    if (!this.clipboard) return;
    this.transact('粘贴', () => {
      const data = new DOMParser().parseFromString(this.clipboard, 'application/xml').documentElement;
      this.selection = [];
      if (data.nodeName === 'FRAMETASK') { const frame = new ProgramFrame(data); frame.name += ' Copy'; this.screen.add(frame); this.frame = frame; }
      else {
        if (!this.frame) { this.frame = ProgramFrame.create(this.screen.frames.length + 1); this.screen.add(this.frame); }
        for (const node of children(data, 'PLAY_TASK')) { const task = new ProgramTask(node); this.frame.add(task); this.selection.push(task); }
      }
    });
  }
  move(dx, dy, resize = false) {
    this.transact(resize ? '调整尺寸' : '移动窗口', () => {
      for (const task of this.selection.filter(t => !t.locked)) {
        const r = task.bounds;
        task.bounds = constrain(resize ? { ...r, width: r.width + dx, height: r.height + dy } : { ...r, x: r.x + dx, y: r.y + dy }, this.screen.bounds);
      }
    });
  }
  resize(bounds, task = this.task) { if (task && !task.locked) this.transact('窗口位置尺寸', () => { task.bounds = constrain(bounds, this.screen.bounds); }); }
  moveFrame(frame, target) {
    if (frame === target || !this.screen.frames.includes(frame) || !this.screen.frames.includes(target)) return;
    this.transact('节目排序', () => { this.screen.frames.splice(this.screen.frames.indexOf(frame), 1); this.screen.frames.splice(this.screen.frames.indexOf(target), 0, frame); this.screen.sync(); this.frame = frame; this.selection = []; });
  }
  moveTask(task, target, before = null, copy = false) {
    const owner = this.project.screens.flatMap(s => s.frames).find(frame => frame.tasks.includes(task));
    if (!owner || !target || task === before) return;
    this.transact(copy ? '复制内容到节目' : '移动内容到节目', () => {
      const moved = copy ? new ProgramTask(task.data.cloneNode(true)) : task;
      if (!copy) owner.remove(task);
      if (before && target.tasks.includes(before)) { target.tasks.splice(target.tasks.indexOf(before), 0, moved); target.sync(); } else target.add(moved);
      this.screen = this.project.screens.find(s => s.frames.includes(target)); this.frame = target; this.selection = [moved];
    });
  }
  sort(item, direction) {
    if (item instanceof ProgramFrame) {
      const index = this.screen.frames.indexOf(item), target = this.screen.frames[index + direction];
      if (!target) return;
      this.transact('节目排序', () => { [this.screen.frames[index], this.screen.frames[index + direction]] = [target, item]; this.screen.sync(); });
    } else if (item instanceof ProgramTask) { this.selectTask(item); this.order(direction); }
  }
  order(direction, extreme = false) {
    if (!this.frame) return;
    this.transact('调整层次', () => {
      const selected = direction > 0 ? [...this.selection].reverse() : this.selection;
      for (const task of selected) {
        const index = this.frame.tasks.indexOf(task); if (index < 0) continue;
        this.frame.tasks.splice(index, 1);
        this.frame.tasks.splice(extreme ? direction > 0 ? this.frame.tasks.length : 0 : clamp(index + direction, 0, this.frame.tasks.length), 0, task);
      }
      this.frame.sync();
    });
  }
  layer(direction, extreme = false) { this.order(direction, extreme); }
  align(action) { this.arrange(action); }
  arrange(action) {
    if (!this.selection.length) return;
    this.transact('排列窗口', () => {
      let index = 0;
      for (const task of this.selection.filter(t => !t.locked)) {
        const r = task.bounds, s = this.screen.bounds;
        const changes = {
          Center: { x: Math.trunc((s.width - r.width) / 2), y: Math.trunc((s.height - r.height) / 2) },
          'Horizontal center': { x: Math.trunc((s.width - r.width) / 2) },
          'Vertical center': { y: Math.trunc((s.height - r.height) / 2) },
          Left: { x: 0 }, Right: { x: s.width - r.width }, Top: { y: 0 }, Bottom: { y: s.height - r.height },
          'Full screen': s,
          'Tile horizontally': { x: Math.trunc(index * s.width / this.selection.length), y: 0, width: Math.max(1, Math.trunc(s.width / this.selection.length)), height: s.height },
          'Tile vertically': { x: 0, y: Math.trunc(index * s.height / this.selection.length), width: s.width, height: Math.max(1, Math.trunc(s.height / this.selection.length)) }
        };
        let changed = changes[action];
        if (action.startsWith('Width 1/')) changed = { width: Math.max(1, Math.trunc(s.width / Number(action.slice(8)))) };
        if (action.startsWith('Height 1/')) changed = { height: Math.max(1, Math.trunc(s.height / Number(action.slice(9)))) };
        if (changed) task.bounds = constrain({ ...r, ...changed }, s);
        index++;
      }
    });
  }
  location() { return { screen: this.project.screens.indexOf(this.screen), frame: this.screen.frames.indexOf(this.frame), tasks: this.selection.map(t => this.frame?.tasks.indexOf(t)).filter(i => i >= 0) }; }
  restoreXml(xml, where) {
    const name = this.project.name;
    this.project = LedProject.parse(xml); this.project.name = name;
    this.screen = this.project.screens[clamp(where.screen, 0, this.project.screens.length - 1)];
    this.frame = this.screen.frames[Math.max(0, where.frame)] || this.screen.frames[0] || null;
    this.selection = where.tasks.map(i => this.frame?.tasks[i]).filter(Boolean);
  }
  restore(source, destination) {
    if (!source.length) return;
    const where = this.location(), state = source.pop();
    destination.push({ xml: this.snapshot(), label: state.label });
    this.restoreXml(state.xml, where); this.lastEdit = null; this.notify();
  }
  undo() { this.restore(this.undoStack, this.redoStack); }
  redo() { this.restore(this.redoStack, this.undoStack); }
}
