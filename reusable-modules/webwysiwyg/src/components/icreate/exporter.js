import { ProgramTask } from './model.js';
import { resolveMediaAsset } from './storage.js';
import { buildDynamicGlyphAtlas } from './dynamicGlyphs.js';
import { encodeDocumentJson } from './documentJson.js';
import { tr } from './i18n.js';

const encoder = new TextEncoder();
const MAX_RESOURCE = 512 * 1024 * 1024;
const MAX_FRAMES = 36000;
const MAX_DECODED_BYTES = 256 * 1024 * 1024;
const basename = path => String(path).replace(/\\/g, '/').split('/').pop();
const kids = node => Array.from(node?.childNodes || []).filter(child => child.nodeType === 1);
const child = (node, name) => kids(node).find(n => n.nodeName === name);
const fillMode = task => ({ NO_FILL: 0, GRADIENTFILL: 1, PATTERNFILL: 2, PICTUREFILL: 3, VIDEOFILL: 4 }[task.get('FillEffect', 'strFillType').trim().toUpperCase()] ?? Math.max(0, Math.min(4, Number(task.get('FillEffect', 'effectpage', '0')))));

function concat(parts) {
  const total = parts.reduce((n, part) => n + part.length, 0);
  if (total > 0xffffffff) throw new Error(tr('导出文件超过 4 GB 格式上限，请拆分节目。'));
  const bytes = new Uint8Array(total); let cursor = 0;
  for (const part of parts) { bytes.set(part, cursor); cursor += part.length; }
  return bytes;
}

export function encodeBmp24(image) {
  const { width, height, data } = image;
  if (!width || !height || width * height > 16777216 || data.length < width * height * 4) throw new Error(tr('无效或过大的导出位图。'));
  const stride = Math.ceil(width * 3 / 4) * 4;
  const bytes = new Uint8Array(54 + stride * height), view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]); view.setUint32(2, bytes.length, true); view.setUint32(10, 54, true);
  view.setUint32(14, 40, true); view.setInt32(18, width, true); view.setInt32(22, height, true);
  view.setUint16(26, 1, true); view.setUint16(28, 24, true); view.setUint32(34, stride * height, true);
  view.setInt32(38, 3780, true); view.setInt32(42, 3780, true);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const source = (y * width + x) * 4, target = 54 + (height - 1 - y) * stride + x * 3;
    const alpha = data[source + 3] / 255;
    bytes[target] = Math.round(data[source + 2] * alpha);
    bytes[target + 1] = Math.round(data[source + 1] * alpha);
    bytes[target + 2] = Math.round(data[source] * alpha);
  }
  return bytes;
}

export async function encodeResourceRecord(image) {
  const bmp = encodeBmp24(image);
  if (typeof CompressionStream === 'undefined') throw new Error(tr('此浏览器不支持 zlib 资源压缩，请使用新版 Chrome 或 Edge。'));
  const payload = new Uint8Array(await new Response(new Blob([bmp]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const header = new Uint8Array(8), view = new DataView(header.buffer);
  view.setUint32(0, bmp.length, true);
  view.setUint32(4, payload.length, true);
  return concat([header, payload]);
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Store-only ZIP with UTF-8 filenames, CRC32 and a standard central directory.
export function createZip(files) {
  const local = [], central = []; let offset = 0;
  if (files.length > 65535) throw new Error(tr('导出素材数量超过 ZIP 格式上限。'));
  for (const [name, content] of files) {
    const filename = encoder.encode(name), bytes = typeof content === 'string' ? encoder.encode(content) : content;
    if (bytes.length > 0xffffffff || offset + bytes.length + filename.length + 30 > 0xffffffff) throw new Error(tr('导出文件超过 ZIP 4 GB 上限，请拆分素材。'));
    const checksum = crc32(bytes);
    const header = new Uint8Array(30), l = new DataView(header.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x800, true);
    l.setUint16(12, 33, true); l.setUint32(14, checksum, true); l.setUint32(18, bytes.length, true); l.setUint32(22, bytes.length, true); l.setUint16(26, filename.length, true);
    const directory = new Uint8Array(46), c = new DataView(directory.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(14, 33, true);
    c.setUint32(16, checksum, true); c.setUint32(20, bytes.length, true); c.setUint32(24, bytes.length, true); c.setUint16(28, filename.length, true); c.setUint32(42, offset, true);
    local.push(header, filename, bytes); central.push(directory, filename); offset += header.length + filename.length + bytes.length;
  }
  const dir = concat(central), end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dir.length, true); e.setUint32(16, offset, true);
  return new Blob([...local, dir, end], { type: 'application/zip' });
}

export function md5(input) {
  const length = Math.ceil((input.length + 9) / 64) * 64;
  const bytes = new Uint8Array(length); bytes.set(input); bytes[input.length] = 128;
  const view = new DataView(bytes.buffer); view.setUint32(length - 8, (input.length * 8) >>> 0, true); view.setUint32(length - 4, Math.floor(input.length / 0x20000000), true);
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < length; offset += 64) {
    let [a, b, c, d] = state;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = 7 * i % 16; }
      const value = (a + f + constants[i] + view.getUint32(offset + g * 4, true)) | 0, shift = shifts[Math.floor(i / 16) * 4 + i % 4];
      const temp = d; d = c; c = b; b = (b + ((value << shift) | (value >>> (32 - shift)))) | 0; a = temp;
    }
    state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0; state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  }
  return state.flatMap(word => [word & 255, word >>> 8 & 255, word >>> 16 & 255, word >>> 24 & 255]).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function canvas(width, height) {
  if (width * height > 16777216) throw new Error(tr('导出区域超过 16777216 像素。'));
  const result = document.createElement('canvas'); result.width = Math.max(1, width); result.height = Math.max(1, height); return result;
}

function node(document, tag, attributes = {}) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function clone(document, element) { return document.importNode(element, true); }
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException(tr('导出已取消。'), 'AbortError');
}

// Raster textures use a fixed 12 fps, independently of the source rate.
export function videoSampleTimes(duration, fps = 12) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(tr('视频时长无效，无法完整逐帧导出。'));
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120) throw new Error(tr('无效的视频采样率。'));
  const count = Math.max(1, Math.ceil(duration * fps - 1e-7));
  if (count > MAX_FRAMES) throw new Error(tr('视频采样超过 36000 帧，请缩短素材后导出。'));
  return Array.from({ length: count }, (_, i) => Math.min(i / fps, Math.max(0, duration - 1e-7)));
}

export function verifyDecodedBudget(frameCount, width, height, retainedBytes = 0) {
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > MAX_FRAMES) throw new Error(tr('动画帧数无效或超过 36000 帧。'));
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16777216) throw new Error(tr('动画导出尺寸无效或超过 16777216 像素。'));
  const bytes = frameCount * width * height * 4;
  if (retainedBytes + bytes > MAX_DECODED_BYTES) throw new Error(tr('动画解码图像总量超过 256 MB，请降低尺寸或缩短动画后导出。'));
  return bytes;
}

function waitVideo(video, event, { signal, deadline, ready, label, timeout = 15000 }) {
  checkCancelled(signal);
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const remaining = Math.min(timeout, deadline - Date.now());
    let timer;
    const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, done); video.removeEventListener('error', fail); signal?.removeEventListener('abort', abort); };
    const done = () => { if (ready()) { cleanup(); resolve(); } };
    const fail = () => { cleanup(); reject(new Error(tr('浏览器无法解码视频 {file}（媒体错误 {code}）。请转换为浏览器支持的 MP4/H.264 或 WebM 后重试。', { file: label, code: video.error?.code || tr('未知') }))); };
    const abort = () => { cleanup(); reject(new DOMException(tr('导出已取消。'), 'AbortError')); };
    if (remaining <= 0) { reject(new Error(tr('视频 {file} 逐帧导出超过两分钟，请缩短素材后重试。', { file: label }))); return; }
    video.addEventListener(event, done); video.addEventListener('error', fail); signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => { cleanup(); reject(new Error(tr('读取视频 {file} 超时，请检查文件或缩短素材后重试。', { file: label }))); }, remaining);
    if (video.error) fail();
  });
}

// No autoplay or device access: a muted, detached video is decoded by explicit seeks.
export async function decodeVideoFrames(asset, { size, signal, retainedBytes = 0, onProgress } = {}) {
  checkCancelled(signal);
  const video = document.createElement('video'), frames = [], deadline = Date.now() + 120000;
  const ownedUrl = !asset.url, url = asset.url || URL.createObjectURL(asset.blob), label = asset.name || basename(asset.path);
  video.preload = 'auto'; video.muted = true; video.playsInline = true;
  try {
    const loaded = waitVideo(video, 'loadeddata', { signal, deadline, ready: () => video.readyState >= 2 && video.videoWidth > 0, label, timeout: 20000 });
    video.src = url; video.load(); await loaded;
    const times = videoSampleTimes(video.duration);
    const width = Math.max(1, Math.round(size?.width || video.videoWidth)), height = Math.max(1, Math.round(size?.height || video.videoHeight));
    verifyDecodedBudget(times.length, width, height, retainedBytes);
    for (let i = 0; i < times.length; i++) {
      checkCancelled(signal);
      if (Date.now() >= deadline) throw new Error(tr('视频 {file} 逐帧导出超过两分钟，请缩短素材后重试。', { file: label }));
      const target = times[i];
      if (Math.abs(video.currentTime - target) > 1e-6 || video.seeking) {
        const seek = waitVideo(video, 'seeked', { signal, deadline, ready: () => !video.seeking && Math.abs(video.currentTime - target) <= 1e-6 && video.readyState >= 2, label });
        video.currentTime = target; await seek;
      }
      const snapshot = canvas(width, height), ctx = snapshot.getContext('2d');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height); ctx.imageSmoothingEnabled = false;
      ctx.drawImage(video, 0, 0, width, height);
      frames.push(await createImageBitmap(snapshot));
      onProgress?.({ stage: 'decode', stageLabel: tr('解码素材'), file: label, completed: i + 1, total: times.length });
    }
    return frames;
  } catch (error) { frames.forEach(frame => frame.close?.()); throw error; }
  finally {
    video.pause(); video.removeAttribute('src'); video.load();
    if (ownedUrl) URL.revokeObjectURL(url);
  }
}

async function sizedBitmap(source, size) {
  if (!size) return createImageBitmap(source);
  const bitmap = canvas(size.width, size.height), ctx = bitmap.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, bitmap.width, bitmap.height); ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, bitmap.width, bitmap.height);
  return createImageBitmap(bitmap);
}

async function decodeImages(asset, options = {}) {
  checkCancelled(options.signal);
  if (/\.(mp4|avi|wmv|mpg|mpeg|webm|mov)$/i.test(asset.name || asset.path) || asset.type?.startsWith('video/')) return decodeVideoFrames(asset, options);
  if (!/\.gif$/i.test(asset.name || asset.path) && asset.type !== 'image/gif') {
    const source = await createImageBitmap(asset.blob);
    if (!options.size) return [source];
    try { return [await sizedBitmap(source, options.size)]; } finally { source.close(); }
  }
  if (typeof ImageDecoder === 'undefined' || !(await ImageDecoder.isTypeSupported('image/gif'))) throw new Error(tr('此浏览器无法完整解码 GIF 连续帧，请使用新版 Chrome/Edge 或替换素材。'));
  const decoder = new ImageDecoder({ data: await asset.blob.arrayBuffer(), type: 'image/gif' });
  const frames = []; let memory = 0;
  try {
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack.frameCount;
    if (count > MAX_FRAMES) throw new Error(tr('GIF 动画超过 36000 帧，请缩短素材。'));
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      checkCancelled(options.signal);
      const width = options.size?.width || image.displayWidth, height = options.size?.height || image.displayHeight;
      memory += width * height * 4;
      if ((options.retainedBytes || 0) + memory > MAX_DECODED_BYTES) { image.close(); throw new Error(tr('动画解码图像总量超过 256 MB，请降低尺寸或缩短动画后导出。')); }
      const bitmap = await sizedBitmap(image, options.size); image.close(); frames.push(bitmap);
    }
    return frames;
  } catch (error) { frames.forEach(image => image.close?.()); throw error;
  } finally { decoder.close(); }
}

function fileBitmap(source, task, file, applyFilter) {
  const bitmap = canvas(task.bounds.width, task.bounds.height), ctx = bitmap.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, bitmap.width, bitmap.height); ctx.imageSmoothingEnabled = false;
  const cut = child(file, 'IMAGE_CUT');
  const l = Number(cut?.getAttribute('IMAGE_CUT_LEFT') || 0), t = Number(cut?.getAttribute('IMAGE_CUT_TOP') || 0), r = Number(cut?.getAttribute('IMAGE_CUT_RIGHT') || 400), b = Number(cut?.getAttribute('IMAGE_CUT_BOTTOM') || 300);
  ctx.drawImage(source, l * source.width / 400, t * source.height / 300, Math.max(1, r - l) * source.width / 400, Math.max(1, b - t) * source.height / 300, 0, 0, bitmap.width, bitmap.height);
  const effect = Number(cut?.getAttribute('IMAGE_EFFECT') || 0);
  if (effect) ctx.putImageData(applyFilter(ctx.getImageData(0, 0, bitmap.width, bitmap.height), effect), 0, 0);
  return bitmap;
}

export function inspectPlaybackExport(screen, assets, options = {}) {
  const errors = [];
  if (Object.prototype.hasOwnProperty.call(options, 'profile')) errors.push(tr('XStudio JSON 为唯一播放格式，不支持 profile 选项。'));
  if (!screen.frames.some(frame => frame.enabled)) errors.push(tr('没有启用的节目。'));
  for (const frame of screen.frames.filter(f => f.enabled)) for (const task of frame.tasks) {
    const label = `${frame.name}/${task.name}`;
    if (task.kind === 'Unknown') errors.push(tr('{label}：未识别的内容类型，不能导出。', { label }));
    if (task.kind === 'Table' && !kids(task.find('TableData')).some(n => n.nodeName === 'Row')) errors.push(tr('{label}：缺少已解码的表格数据，请导入 CSV/TSV 或编辑表格后导出。', { label }));
    if (task.kind === 'File' && !task.files.length) errors.push(tr('{label}：文件列表为空。', { label }));
    const paths = task.files.map(file => file.getAttribute('FILE_PTAH') || '');
    const background = Number(task.get('Effect', 'BackgroundType', '0'));
    if (background >= 2) paths.push(task.get('Effect', background === 3 ? 'BackgroupAnimation' : 'BackgroupImage'));
    const fill = fillMode(task);
    if (fill >= 3) paths.push(task.get('FillEffect', 'fileName'));
    for (const path of paths) {
      if (/\.swf$/i.test(path)) errors.push(tr('{label}：Flash/SWF 已停用，请替换成视频后导出。', { label }));
      else if (!path || !resolveMediaAsset(path, assets)?.blob) errors.push(tr('{label}：缺少素材 {file}。', { label, file: basename(path) || tr('(空路径)') }));
    }
  }
  return [...new Set(errors)];
}

export async function exportPlaybackPackage(screen, assets, options = {}) {
  const { signal, onProgress } = options;
  checkCancelled(signal);
  const errors = inspectPlaybackExport(screen, assets, options);
  if (errors.length) throw new Error(tr('无法完整导出节目：\n{errors}', { errors: errors.join('\n') }));
  const renderer = await import('./renderer.js');
  if (!renderer.renderTaskPages) throw new Error(tr('节目绘制模块尚未提供完整分页导出接口。'));
  if (document.fonts?.ready) await document.fonts.ready;
  const warnings = [() => tr('静态位图和动态字形按 Web 预览逻辑生成；Android/Linux IPC 播放器尚未确定，其解析、排版、时序与实机输出仍待验证。')];
  const documentXml = new DOMParser().parseFromString('<LEDSYSTEM/>', 'application/xml'), root = documentXml.documentElement;
  root.setAttribute('LED_WEITH', screen.width); root.setAttribute('LED_HEIGHT', screen.height);
  root.setAttribute('ICREATE_PLAYER_VERSION', '1');
  const records = [], extraFiles = new Map(); let resourceOffset = 0;

  async function addImage(parent, bitmap) {
    checkCancelled(signal);
    const position = resourceOffset;
    const image = bitmap.getContext('2d').getImageData(0, 0, bitmap.width, bitmap.height);
    const record = await encodeResourceRecord(image);
    resourceOffset += record.length;
    if (resourceOffset > MAX_RESOURCE) throw new Error(tr('资源包超过 512 MB，请拆分节目或缩短动画。'));
    records.push(record);
    const info = node(documentXml, 'ImageInfo', { IMAGE_WIDTH: bitmap.width, IMAGE_HEIGHT: bitmap.height, Image_position: position, Image_size: bitmap.width * bitmap.height * 4, IMAGE_TYPE: 1 });
    if (parent) parent.appendChild(info);
    return info;
  }

  async function addAnimation(parent, images, size) {
    const start = resourceOffset;
    for (const image of images) {
      checkCancelled(signal);
      const bitmap = canvas(size.width, size.height), ctx = bitmap.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, bitmap.width, bitmap.height); ctx.imageSmoothingEnabled = false; ctx.drawImage(image, 0, 0, bitmap.width, bitmap.height);
      await addImage(null, bitmap);
    }
    parent.appendChild(node(documentXml, 'Amintion_Info', { Image_position: start, Amintion_FrameCount: images.length, Aniation_Rate: 12, IMAGE_TYPE: 1 }));
  }

  async function addBorder(parent, task) {
    const type = Number(task.get('Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE', '0')), width = Number(task.get('Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE', '0'));
    if (!type || width < 1) return;
    const frames = type === 2 ? 60 : 1, start = resourceOffset;
    for (let i = 0; i < frames; i++) {
      const bitmap = canvas(task.bounds.width, task.bounds.height), ctx = bitmap.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, bitmap.width, bitmap.height); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
      if (type === 2) { ctx.setLineDash([3, 3]); ctx.lineDashOffset = i / 10 % 6; }
      for (let n = 0; n < Math.min(width, (Math.min(bitmap.width, bitmap.height) + 1) / 2); n++) ctx.strokeRect(n + .5, n + .5, Math.max(0, bitmap.width - 2 * n - 1), Math.max(0, bitmap.height - 2 * n - 1));
      await addImage(null, bitmap);
    }
    const border = node(documentXml, 'PLAYER_BORDER', { Color: task.get('Window_info/WINDOW_BORER', 'WINDOW_BORER_COLOR', '0') });
    border.appendChild(node(documentXml, 'Amintion_Info', { Image_position: start, Amintion_FrameCount: frames, Aniation_Rate: 120, IMAGE_TYPE: 1 })); parent.appendChild(border);
  }

  async function addGlyphs(parent, task) {
    const shared = buildDynamicGlyphAtlas(task, { text: renderer.dynamicText(task, new Date()) });
    const atlas = node(documentXml, 'PLAYER_GLYPHS', { LineHeight: shared.lineHeight });
    atlas.appendChild(node(documentXml, 'WEEKDAYS', Object.fromEntries(shared.weekdays.map((day, i) => [`D${i}`, day]))));
    for (const mask of shared.glyphs) {
      const glyph = node(documentXml, 'Glyph', { Code: mask.code, Advance: mask.advance });
      await addImage(glyph, mask.canvas); atlas.appendChild(glyph);
    }
    parent.appendChild(atlas);
  }

  async function background(parent, task) {
    const type = Number(task.get('Effect', 'BackgroundType', '0'));
    const backgroundNode = node(documentXml, 'BACKGETOUP_INFO', { BackgroundType: type, BACKGROUND_TRANSPARENTCOLOR: task.get('Effect', 'clsAlphaColor', '0') });
    if (type === 1) backgroundNode.setAttribute('BACKGROUND_COLOR', task.get('Effect', 'Backgroup', '0'));
    if (type >= 2) {
      const path = task.get('Effect', type === 3 ? 'BackgroupAnimation' : 'BackgroupImage'), asset = resolveMediaAsset(path, assets), images = await decodeImages(asset, { size: task.bounds, signal, onProgress });
      try {
        if (type === 3) await addAnimation(backgroundNode, images, task.bounds);
        else {
          const bitmap = canvas(task.bounds.width, task.bounds.height), ctx = bitmap.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, bitmap.width, bitmap.height); ctx.imageSmoothingEnabled = false; ctx.drawImage(images[0], 0, 0, bitmap.width, bitmap.height); await addImage(backgroundNode, bitmap);
        }
      } finally { images.forEach(image => image.close?.()); }
    }
    parent.appendChild(backgroundNode);
  }

  for (const frame of screen.frames.filter(item => item.enabled)) {
    const target = node(documentXml, 'FRAMETASK', { Object_Name: frame.name, FRAMEBACKGROUND_COLOR: frame.get('', 'FRAMEBACKGROUND_COLOR', '0') }); root.appendChild(target);
    if (frame.find('TIME_RULE2')) target.appendChild(clone(documentXml, frame.find('TIME_RULE2')));
    for (const task of frame.tasks) {
      checkCancelled(signal);
      const types = { DateTime: 'DATETIME', Sensor: 'SensorShow', Timer: 'ICREATE_TIMER', Weather: 'ICREATE_WEATHER', File: 'FILE_LIST', Table: 'Text_object', Text: 'Text_object', WordArt: 'Text_object' };
      const item = node(documentXml, 'Window_task', { Task_type: types[task.kind], Object_Name: task.name }); target.appendChild(item);
      if (task.find('Window_info')) item.appendChild(clone(documentXml, task.find('Window_info')));
      const effect = task.find('Effect') ? clone(documentXml, task.find('Effect')) : node(documentXml, 'Effect'); effect.removeAttribute('Lock'); item.appendChild(effect);
      await addBorder(item, task);
      if (['DateTime', 'Timer', 'Sensor', 'Weather'].includes(task.kind)) {
        const property = { DateTime: 'clock', Timer: 'TimeEffect', Sensor: 'TandH', Weather: 'Weather' }[task.kind];
        if (task.find(property)) item.appendChild(clone(documentXml, task.find(property)));
        await addGlyphs(item, task);
      } else if (task.kind === 'File') {
        for (const file of task.files) {
          const path = file.getAttribute('FILE_PTAH'), asset = resolveMediaAsset(path, assets), extension = basename(path).split('.').pop().toLowerCase();
          const video = /^(mp4|avi|wmv|mpg|mpeg|webm|mov)$/.test(extension), gif = extension === 'gif';
          const fileNode = node(documentXml, 'FILE_OBJECT', { File_Type: video ? 2 : gif ? 3 : 1 }); item.appendChild(fileNode);
          for (const entry of kids(file).filter(n => ['Effect', 'FillEffect', 'OutLineEffect', 'IMAGE_CUT'].includes(n.nodeName))) fileNode.appendChild(clone(documentXml, entry));
          if (video) {
            const bytes = new Uint8Array(await asset.blob.arrayBuffer()), hash = md5(bytes); extraFiles.set(hash + '.' + extension, bytes);
            fileNode.appendChild(node(documentXml, 'Video_info', { Video_Path: basename(path), MD5_VALUE: hash }));
            warnings.push(() => tr('{label}：视频原文件已原样打包，{format} 编码支持需在目标播放器验证。', { label: `${frame.name}/${task.name}`, format: extension.toUpperCase() }));
          } else {
            const images = await decodeImages(asset, { signal, onProgress }), start = resourceOffset;
            try { for (const image of images) await addImage(gif ? null : fileNode, fileBitmap(image, task, file, renderer.applyMediaFilter)); }
            finally { images.forEach(image => image.close?.()); }
            if (gif) fileNode.appendChild(node(documentXml, 'Amintion_Info', { Image_position: start, Amintion_FrameCount: images.length, Aniation_Rate: 12, IMAGE_TYPE: 1 }));
          }
        }
      } else {
        const text = ['Text', 'WordArt'].includes(task.kind);
        const animationFill = fillMode(task) === 4, animationBackground = Number(task.get('Effect', 'BackgroundType', '0')) === 3;
        const rasterTask = new ProgramTask(task.data.cloneNode(true));
        if (text) {
          item.setAttribute('PLAYER_COMPOSED', '1'); item.appendChild(node(documentXml, 'TEXT_LAYOUT', { SingleLine: task.value('TXT_TYPE') === '1' ? 1 : 0 }));
        }
        if (task.kind === 'Table') item.setAttribute('PLAYER_COMPOSED', '1');
        if (text && (animationFill || animationBackground)) {
          const textures = new Map();
          try {
            const layout = new ProgramTask(task.data.cloneNode(true)); layout.set('Effect', 'BackgroundType', 0); layout.set('FillEffect', 'strFillType', 'NO_FILL');
            const layoutPages = await renderer.renderTaskPages(layout, { assets, time: 0 });
            const textureSize = { width: Math.max(...layoutPages.map(page => page.width)), height: Math.max(...layoutPages.map(page => page.height)) };
            let retainedBytes = 0;
            for (const path of [animationFill && task.get('FillEffect', 'fileName'), animationBackground && task.get('Effect', 'BackgroupAnimation')].filter(Boolean)) if (!textures.has(path)) {
              const images = await decodeImages(resolveMediaAsset(path, assets), { size: textureSize, signal, onProgress, retainedBytes });
              retainedBytes += images.reduce((bytes, image) => bytes + image.width * image.height * 4, 0); textures.set(path, images);
            }
            let frames = 1;
            for (const images of textures.values()) { frames = frames / gcd(frames, images.length) * images.length; if (frames > MAX_FRAMES) throw new Error(tr('文字填充和背景共同动画周期超过 36000 帧，请缩短素材。')); }
            const sequences = []; let pageCount = null, pendingBytes = 0;
            for (let tick = 0; tick < frames; tick++) {
              checkCancelled(signal);
              const overrides = new Map([...textures].map(([path, images]) => [path, images[tick % images.length]]));
              const pages = await renderer.renderTaskPages(rasterTask, { assets, time: tick / 12, textureOverrides: overrides });
              if (pageCount === null) { pageCount = pages.length; for (let i = 0; i < pageCount; i++) sequences.push([]); }
              if (pages.length !== pageCount || pageCount * frames > MAX_FRAMES) throw new Error(tr('动画文字分页变化或总帧数超过 36000，已取消导出。'));
              for (let i = 0; i < pages.length; i++) {
                checkCancelled(signal);
                const record = await encodeResourceRecord(pages[i].getContext('2d').getImageData(0, 0, pages[i].width, pages[i].height));
                pendingBytes += record.length;
                if (resourceOffset + pendingBytes > MAX_RESOURCE) throw new Error(tr('动画资源包超过 512 MB，请拆分节目。'));
                sequences[i].push(record);
              }
              onProgress?.({ stage: 'compose', stageLabel: tr('合成画面'), file: task.name, completed: tick + 1, total: frames });
            }
            effect.setAttribute('Image_object', pageCount);
            const animation = node(documentXml, 'PLAYER_RASTER_ANIMATION'); item.appendChild(animation);
            for (const sequence of sequences) {
              const start = resourceOffset;
              for (const record of sequence) { resourceOffset += record.length; if (resourceOffset > MAX_RESOURCE) throw new Error(tr('资源包超过 512 MB。')); records.push(record); }
              const page = node(documentXml, 'Page'); page.appendChild(node(documentXml, 'Amintion_Info', { Image_position: start, Amintion_FrameCount: frames, Aniation_Rate: 12, IMAGE_TYPE: 1 })); animation.appendChild(page);
            }
          } finally { for (const images of textures.values()) images.forEach(image => image.close?.()); }
        } else {
          const pages = await renderer.renderTaskPages(rasterTask, { assets, time: 0 }); effect.setAttribute('Image_object', pages.length);
          for (const page of pages) await addImage(item, page);
        }
        if (text) continue;
      }
      await background(item, task);
    }
  }
  const playlist = JSON.stringify({ format: 'xstudio.playback', version: 1, resource: 'Res.lib', document: encodeDocumentJson(documentXml) });
  const messages = [...new Set(warnings.map(message => message()))];
  const report = [tr('XStudio 离线播放包'), tr('播放包格式：XStudio JSON v1'), tr('屏幕：{width} × {height}', { width: screen.width, height: screen.height }), tr('清单字节：{bytes}', { bytes: encoder.encode(playlist).length }), tr('资源字节：{bytes}', { bytes: resourceOffset }), tr('尚未与任何具体 Android/Linux IPC 播放器完成实机适配。'), tr('不执行设备通信。'), '', ...messages].join('\r\n');
  checkCancelled(signal);
  return { blob: createZip([['playlist.json', playlist], ['Res.lib', concat(records)], ...extraFiles.entries(), ['export-report.txt', report]]), warnings: messages };
}
