import { layoutNativeText, nativeFontCss as fontCss } from './nativeTextLayout.js';
import { buildDynamicGlyphAtlas, drawDynamicGlyphText, clearDynamicGlyphCache, getFontRasterEpoch } from './dynamicGlyphs.js';
import { tr } from './i18n.js';

function drawingError(template, params = {}) {
  return Object.assign(new Error(tr(template, params)), { localizedMessage: () => tr(template, params) });
}

const mediaCache = new Map();
const rasterCache = new Map();
const MAX_GIF_FRAMES = 36000;
const MAX_GIF_BYTES = 256 * 1024 * 1024;
let mediaRevision = 0;
let rendererGeneration = 0;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (task, path, name, fallback = 0) => Number(task.get(path, name, String(fallback))) || 0;
const child = (node, name) => Array.from(node?.children || node?.childNodes || []).find(n => n.tagName === name);
export const colorRefToHex = value => '#' + [Number(value) & 255, (Number(value) >>> 8) & 255, (Number(value) >>> 16) & 255].map(v => v.toString(16).padStart(2, '0')).join('');
export const EFFECT_NAMES = ['立即显示', '向左移动', '向右移动', '向上移动', '向下移动', '向右展开', '向左展开', '向上展开', '向下展开', '上下合拢', '左右合拢', '上下展开', '左右展开', '交错移动', '水平交错', '垂直交错', '竖百叶', '横百叶', '向上拉幕', '向下拉幕', '向右拉幕', '向左拉幕', '左上斜入', '左下斜入'];

function makeCanvas(width, height) {
  width = Math.max(1, Math.round(width)); height = Math.max(1, Math.round(height));
  if (width * height > 16777216) throw drawingError('单个绘制区域超过 16777216 像素，请减小屏幕或窗口尺寸。');
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  return c;
}

export function findAsset(assets, path) {
  if (!path || !assets) return null;
  const normalize = p => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const wanted = normalize(path);
  const entries = assets instanceof Map ? [...assets.entries()] : Object.entries(assets);
  const exact = entries.find(([key, asset]) => normalize(key) === wanted || normalize(asset?.path) === wanted || asset?.aliases?.some(alias => normalize(alias) === wanted));
  if (exact) return exact[1];
  const basename = wanted.split('/').at(-1);
  const matches = entries.filter(([key, asset]) => normalize(key).split('/').at(-1) === basename || normalize(asset?.name).split('/').at(-1) === basename);
  // A basename collision must never silently choose another local file.
  return matches.length === 1 ? matches[0][1] : null;
}

function media(path, options) {
  if (options.textureOverrides?.has(path)) return options.textureOverrides.get(path);
  const asset = findAsset(options.assets, path);
  if (!asset) { options.warnings?.add(tr('缺少素材：{file}', { file: String(path).split(/[\\/]/).at(-1) })); return null; }
  const url = typeof asset === 'string' ? asset : asset.url;
  if (!url) { options.warnings?.add(tr('素材未加载：{path}', { path })); return null; }
  if (!mediaCache.has(url)) {
    const isVideo = (asset.blob?.type || '').startsWith('video/') || /\.(mp4|avi|wmv|mpg|mpeg|webm|mov)(?:$|[?#])/i.test(asset.name || path);
    const node = isVideo ? document.createElement('video') : new Image();
    const isGif = (asset.blob?.type || '') === 'image/gif' || /\.gif(?:$|[?#])/i.test(asset.name || path);
    const item = { node, isVideo, ready: false, error: null, promise: null, frames: null, duration: 0, disposed: false, decoder: null, activeFrame: null, dispose: null };
    node.crossOrigin = 'anonymous';
    item.promise = new Promise(resolve => {
      let timeout;
      const removeListeners = () => {
        node.removeEventListener(isVideo ? 'loadeddata' : 'load', success);
        node.removeEventListener('error', failure);
      };
      const closeDecoded = () => {
        try { item.decoder?.close(); } catch { /* The decoder may already be closed. */ }
        item.decoder = null;
        try { item.activeFrame?.close(); } catch { /* An in-flight decode can finish after cancellation. */ }
        item.activeFrame = null;
        for (const frame of item.frames || []) frame.close();
        item.frames = null;
      };
      item.dispose = () => {
        if (item.disposed) return;
        item.disposed = true; item.ready = false;
        clearTimeout(timeout); removeListeners(); closeDecoded();
        if (isVideo) node.pause();
        node.removeAttribute('src');
        if (isVideo) { try { node.load(); } catch { /* Unloading is best-effort on a detached element. */ } }
        resolve(item);
      };
      const success = async () => {
        if (item.disposed) return;
        clearTimeout(timeout); removeListeners();
        if (isGif) {
          try {
            if (!asset.blob) throw drawingError('GIF 素材缺少原始文件，请重新导入后预览或导出。');
            if (typeof ImageDecoder === 'undefined' || (ImageDecoder.isTypeSupported && !(await ImageDecoder.isTypeSupported('image/gif')))) throw drawingError('此浏览器无法完整解码 GIF 连续帧，请使用新版 Chrome/Edge 或替换素材。');
            const data = await asset.blob.arrayBuffer();
            if (item.disposed) return;
            const decoder = new ImageDecoder({ data, type: 'image/gif' }); item.decoder = decoder;
            await decoder.tracks.ready;
            if (item.disposed) return;
            item.frames = [];
            const count = decoder.tracks.selectedTrack.frameCount;
            if (!Number.isInteger(count) || count < 1 || count > MAX_GIF_FRAMES) throw drawingError('GIF 动画帧数无效或超过 36000 帧，请缩短素材。');
            let decodedBytes = 0;
            for (let i = 0; i < count; i++) {
              const decoded = await decoder.decode({ frameIndex: i }); item.activeFrame = decoded.image;
              if (item.disposed) { decoded.image.close(); item.activeFrame = null; return; }
              const frameBytes = decoded.image.displayWidth * decoded.image.displayHeight * 4;
              if (Number.isFinite(frameBytes) && decodedBytes + frameBytes > MAX_GIF_BYTES) throw drawingError('GIF 解码图像总量超过 256 MB，请降低尺寸或缩短动画。');
              let bitmap;
              try { bitmap = await createImageBitmap(decoded.image); }
              finally { decoded.image.close(); item.activeFrame = null; }
              if (item.disposed) { bitmap.close(); return; }
              decodedBytes += bitmap.width * bitmap.height * 4;
              if (decodedBytes > MAX_GIF_BYTES) { bitmap.close(); throw drawingError('GIF 解码图像总量超过 256 MB，请降低尺寸或缩短动画。'); }
              item.frames.push(bitmap);
            }
            decoder.close(); item.decoder = null; item.duration = item.frames.length / 12;
          } catch (error) {
            closeDecoded();
            if (item.disposed) return;
            item.error = () => tr('无法按 XStudio 帧率解码 GIF：{file}。{message}', { file: asset.name || path, message: error.localizedMessage?.() || error.message || '' });
          } finally {
            // Decoded frame bitmaps own GIF playback; release the native image decoder/cache.
            node.removeAttribute('src');
          }
        }
        if (item.disposed) return;
        if (isVideo && Number.isFinite(node.duration)) item.duration = node.duration;
        item.ready = true; mediaRevision++; resolve(item);
      };
      const failure = () => {
        if (item.disposed) return;
        clearTimeout(timeout); removeListeners(); closeDecoded();
        item.error = () => tr('浏览器无法解码素材：{file}。请转换为 PNG/JPEG/GIF 或兼容的 MP4/WebM。', { file: asset.name || path }); resolve(item);
      };
      timeout = setTimeout(failure, 20000);
      if (isVideo) {
        node.preload = 'auto'; node.muted = true; node.playsInline = true; node.loop = true;
        node.addEventListener('loadeddata', success, { once: true });
      } else node.addEventListener('load', success, { once: true });
      node.addEventListener('error', failure, { once: true });
      node.src = url;
    });
    mediaCache.set(url, item);
  }
  const item = mediaCache.get(url);
  if (item.error) { options.warnings?.add(item.error()); return null; }
  if (!item.ready) return null;
  if (item.frames?.length) return item.frames[Math.floor(Math.max(0, options.preview ? options.time || 0 : 0) * 12) % item.frames.length];
  if (item.isVideo && !options.probe) {
    const target = Math.max(0, options.time || 0) % (Number.isFinite(item.node.duration) && item.node.duration > 0 ? item.node.duration : 86400);
    if (Math.abs(item.node.currentTime - target) > .35 && !item.node.seeking) item.node.currentTime = target;
    if (options.preview && options.playing !== false && item.node.paused) item.node.play().catch(() => {});
    else if ((!options.preview || options.playing === false) && !item.node.paused) item.node.pause();
  }
  return item.node;
}

export function stopMedia() { for (const item of mediaCache.values()) if (item.isVideo) item.node.pause(); }

// Project changes own the resource lifecycle. Unlike stopMedia(), this releases
// decoded frames, pending decoders, native video buffers and cached text rasters.
export function releaseRendererMedia() {
  rendererGeneration++;
  for (const item of mediaCache.values()) item.dispose?.();
  mediaCache.clear();
  for (const pages of rasterCache.values()) for (const canvas of pages) { canvas.width = 1; canvas.height = 1; }
  rasterCache.clear(); mediaRevision++;
  clearDynamicGlyphCache();
}

function background(ctx, task, options) {
  if (options.omitBackground) return;
  const type = num(task, 'Effect', 'BackgroundType');
  ctx.fillStyle = type === 1 ? colorRefToHex(num(task, 'Effect', 'Backgroup')) : '#000000';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (type >= 2) {
    const image = media(task.get('Effect', type === 3 ? 'BackgroupAnimation' : 'BackgroupImage'), options);
    if (image) ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  }
}


// GDI+ HatchBrush foreground masks, captured from all HatchStyle values 0..52.
// Every 16x16 sample repeats at 8x8; each pair is one left-to-right bitmap row.
const HATCH_MASKS = [
  'ff00000000000000', '8080808080808080', 'c1e070381c0e0783', '83070e1c3870e0c1', 'ff80808080808080', 'c3e77e3c3c7ee7c3',
  '8000000008000000', '8000080080000800', '8800220088002200', '8822882288228822', 'aa44aa11aa44aa11', 'aa55aa51aa55aa15',
  'aa55aa55aa55aa55', 'ee55bb55ee55bb55', '77dd77dd77dd77dd', '77ffddff77ffddff', 'effffeffeffffeff', 'fffffff7ffffff7f',
  '8844221188442211', '1122448811224488', 'cc663399cc663399', '3366cc993366cc99', 'c1e070381c0e0783', '83070e1c3870e0c1',
  '8888888888888888', 'ff000000ff000000', '5555555555555555', 'ff00ff00ff00ff00', 'cccccccccccccccc', 'ffff0000ffff0000',
  '0000884422110000', '0000112244880000', 'f00000000f000000', '8080808008080808', '8008400210012004', 'b130031bd8c00c8d',
  '8142241881422418', '001825c0001825c0', '0102040818244281', 'ff808080ff080808', '8854224588142251', 'aa55aa55f0f0f0f0',
  '0010081000800180', 'aa00800080008000', '8000220008002200', '038448300c020101', 'ff66ff99ff66ff99', '77898f8f7798f8f8',
  'ff888888ff888888', '9966669999666699', 'f0f0f0f00f0f0f0f', '8244281028448201', '10387cfe7c381000'
];

export function hatchPixel(style, x, y) {
  const mask = HATCH_MASKS[clamp(Math.trunc(style), 0, 52)];
  return Boolean(parseInt(mask.slice((y & 7) * 2, (y & 7) * 2 + 2), 16) & (128 >> (x & 7)));
}

function textFill(ctx, task, options) {
  const mode = task.get('FillEffect', 'strFillType').trim().toUpperCase();
  const index = ['NO_FILL', 'GRADIENTFILL', 'PATTERNFILL', 'PICTUREFILL', 'VIDEOFILL'].indexOf(mode);
  const modeNumber = index >= 0 ? index : clamp(num(task, 'FillEffect', 'effectpage'), 0, 4);
  if (modeNumber === 1) {
    const direction = num(task, 'FillEffect', 'linearFillMode');
    const gradient = ctx.createLinearGradient(0, direction === 3 ? ctx.canvas.height : 0, direction === 1 ? 0 : ctx.canvas.width, direction === 0 ? 0 : ctx.canvas.height);
    gradient.addColorStop(0, colorRefToHex(num(task, 'FillEffect', 'StartColor', 255)));
    gradient.addColorStop(1, colorRefToHex(num(task, 'FillEffect', 'EndColor', 65280)));
    return gradient;
  }
  if (modeNumber === 2) {
    const hatch = makeCanvas(8, 8), h = hatch.getContext('2d');
    h.fillStyle = colorRefToHex(num(task, 'FillEffect', 'BackColor', 65280)); h.fillRect(0, 0, 8, 8);
    h.fillStyle = colorRefToHex(num(task, 'FillEffect', 'ForeColor', 255));
    const style = num(task, 'FillEffect', 'hatchStyle');
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (hatchPixel(style, x, y)) h.fillRect(x, y, 1, 1);
    return ctx.createPattern(hatch, 'repeat');
  }
  if (modeNumber >= 3) {
    const image = media(task.get('FillEffect', 'fileName'), options);
    if (image) {
      const texture = makeCanvas(ctx.canvas.width, ctx.canvas.height);
      texture.getContext('2d').drawImage(image, 0, 0, texture.width, texture.height);
      return ctx.createPattern(texture, 'no-repeat');
    }
  }
  return null;
}

function quantizeInk(canvas, footprint) {
  const ctx = canvas.getContext('2d'), image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Native TextColorBinarizer threshold is per channel (100), not luminance.
  for (let i = 0; i < image.data.length; i += 4) if (footprint[i + 3]) {
    for (let channel = 0; channel < 3; channel++) image.data[i + channel] = image.data[i + channel] < 100 ? 0 : 255;
  }
  ctx.putImageData(image, 0, 0);
}

export function dilateCoverage(coverage, width, height, radius, dx = 0, dy = 0) {
  const output = new Uint8Array(coverage.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const alpha = coverage[y * width + x]; if (!alpha) continue;
    for (let oy = -radius; oy <= radius; oy++) {
      const ty = y + oy + dy; if (ty < 0 || ty >= height) continue;
      const extent = Math.floor(Math.sqrt(radius * radius - oy * oy));
      for (let tx = Math.max(0, x + dx - extent), end = Math.min(width - 1, x + dx + extent); tx <= end; tx++) {
        const index = ty * width + tx; if (output[index] < alpha) output[index] = alpha;
      }
    }
  }
  return output;
}

function rotateRaster(source, angle) {
  if (!angle) return source;
  const canvas = makeCanvas(source.width, source.height), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(angle * Math.PI / 180);
  ctx.imageSmoothingEnabled = false; ctx.drawImage(source, -canvas.width / 2, -canvas.height / 2);
  return canvas;
}

function finishTextSurface(backdrop, ink, mask, task, options) {
  const angle = task.kind === 'WordArt' ? num(task, 'WORDART/ART_TEXT', 'ART_ANGLE') : 0;
  const textInk = rotateRaster(ink, angle), textMask = rotateRaster(mask, angle);
  const width = backdrop.width, height = backdrop.height, ctx = backdrop.getContext('2d');
  const colors = textInk.getContext('2d').getImageData(0, 0, width, height).data;
  const maskPixels = textMask.getContext('2d').getImageData(0, 0, width, height).data;
  const coverage = new Uint8Array(width * height);
  for (let i = 0; i < coverage.length; i++) coverage[i] = Math.max(maskPixels[i * 4], maskPixels[i * 4 + 1], maskPixels[i * 4 + 2]);
  const footprint = task.binaryTextColor ? new Uint8Array(maskPixels.length) : null;
  if (footprint) {
    for (let i = 0; i < coverage.length; i++) footprint[i * 4 + 3] = coverage[i];
    if (task.value('CheckShadow', '1') !== '0') for (let y = 0; y < height - 1; y++) for (let x = 0; x < width - 1; x++) {
      const dest = ((y + 1) * width + x + 1) * 4 + 3; footprint[dest] = Math.max(footprint[dest], coverage[y * width + x]);
    }
  }
  function layer(radius, dx, dy, attribute, fallback, alphaAttribute) {
    if (!radius) return;
    const expanded = dilateCoverage(coverage, width, height, radius, dx, dy);
    const ref = num(task, 'OutLineEffect', attribute, fallback), alpha = clamp(num(task, 'OutLineEffect', alphaAttribute, 255), 0, 255);
    const canvas = makeCanvas(width, height), paint = canvas.getContext('2d'), data = paint.createImageData(width, height);
    for (let i = 0; i < expanded.length; i++) {
      const p = i * 4; data.data[p] = ref & 255; data.data[p + 1] = (ref >>> 8) & 255; data.data[p + 2] = (ref >>> 16) & 255; data.data[p + 3] = Math.floor(expanded[i] * alpha / 255);
      if (footprint) footprint[p + 3] = Math.max(footprint[p + 3], data.data[p + 3]);
    }
    paint.putImageData(data, 0, 0); ctx.drawImage(canvas, 0, 0);
  }
  const inner = clamp(num(task, 'OutLineEffect', 'OutLinePathsize1'), 0, 64), outer = clamp(num(task, 'OutLineEffect', 'OutLinePathsize2'), 0, 64), shadow = clamp(num(task, 'OutLineEffect', 'OutLineShadowsize'), 0, 64);
  layer(shadow, num(task, 'OutLineEffect', 'OutLineOffsetx'), num(task, 'OutLineEffect', 'OutLineOffsety'), 'OutLineShadowColor', 8421504, 'OutLineAlphaShadow');
  if (outer) layer(inner + outer, 0, 0, 'OutLineColor2', 16711680, 'OutLineAlpha2');
  layer(inner, 0, 0, 'OutLineColor1', 255, 'OutLineAlpha1');
  const patternCanvas = makeCanvas(width, height), patternContext = patternCanvas.getContext('2d');
  const fill = textFill(patternContext, task, options);
  if (fill) { patternContext.fillStyle = fill; patternContext.fillRect(0, 0, width, height); }
  const pattern = fill ? patternContext.getImageData(0, 0, width, height).data : null;
  const glyphs = makeCanvas(width, height), glyphCtx = glyphs.getContext('2d'), result = glyphCtx.createImageData(width, height);
  for (let i = 0; i < coverage.length; i++) {
    const p = i * 4, alpha = coverage[i]; if (!alpha) continue;
    for (let channel = 0; channel < 3; channel++) result.data[p + channel] = pattern ? pattern[p + channel] : Math.min(255, Math.floor(colors[p + channel] * 255 / alpha));
    result.data[p + 3] = pattern ? Math.floor(alpha * pattern[p + 3] / 255) : alpha;
  }
  glyphCtx.putImageData(result, 0, 0); ctx.drawImage(glyphs, 0, 0);
  if (footprint) quantizeInk(backdrop, footprint);
  return backdrop;
}

export function textPages(task, options = {}) {
  const bounds = task.bounds;
  const { lines, surfaceWidth: width, spacing, lineSpacing, offsetY } = layoutNativeText(task, makeCanvas(1, 1).getContext('2d'));
  const pages = []; let page, ink, mask, ctx, inkCtx, maskCtx, y;
  function startPage() {
    page = makeCanvas(width, bounds.height); ctx = page.getContext('2d'); background(ctx, task, options);
    ink = makeCanvas(width, bounds.height); inkCtx = ink.getContext('2d');
    inkCtx.fillStyle = '#000'; inkCtx.fillRect(0, 0, width, bounds.height);
    mask = makeCanvas(width, bounds.height); maskCtx = mask.getContext('2d'); maskCtx.fillStyle = '#000'; maskCtx.fillRect(0, 0, width, bounds.height);
    y = offsetY;
  }
  function finishPage() {
    pages.push(finishTextSurface(page, ink, mask, task, options));
  }
  startPage();
  for (const r of lines) {
    const height = r.height;
    if ((y > offsetY && y + height > bounds.height) || (task.value('TXT_MULTILINE', '1') === '0' && y > offsetY)) { finishPage(); startPage(); }
    let x = r.x;
    for (const glyph of r.glyphs) {
      const baseline = y + height - Math.ceil(glyph.size * .16);
      if (glyph.background && glyph.background !== '#000000') { ctx.fillStyle = glyph.background; ctx.fillRect(x, y, glyph.width, height); }
      inkCtx.font = fontCss(glyph); inkCtx.textBaseline = 'alphabetic';
      if (task.value('CheckShadow', '1') !== '0') {
        ctx.font = fontCss(glyph); ctx.textBaseline = 'alphabetic'; ctx.fillStyle = colorRefToHex(Number(task.value('ShadowColor', '65536'))); ctx.fillText(glyph.text, x + 1, baseline + 1);
      }
      inkCtx.fillStyle = glyph.color; inkCtx.fillText(glyph.text, x, baseline);
      maskCtx.font = fontCss(glyph); maskCtx.textBaseline = 'alphabetic'; maskCtx.fillStyle = '#fff'; maskCtx.fillText(glyph.text, x, baseline);
      if (glyph.underline) { inkCtx.fillRect(x, baseline + 1, glyph.width, Math.max(1, glyph.size / 16)); maskCtx.fillRect(x, baseline + 1, glyph.width, Math.max(1, glyph.size / 16)); }
      x += glyph.width + spacing;
    }
    y += height + lineSpacing;
    if (pages.length > 1024) throw drawingError('文本分页超过 1024 页，请缩短文本。');
  }
  finishPage(); return pages;
}

export function dynamicText(task, now = new Date(), options = {}) {
  const pad = n => String(n).padStart(2, '0');
  if (task.kind === 'DateTime') {
    const parts = [], date = [], style = num(task, 'clock', 'DateType');
    const year = num(task, 'clock', 'YearStyle') ? String(now.getFullYear()).slice(-2) : now.getFullYear();
    const values = style === 1 ? [['bYear', year], ['bMonth', pad(now.getMonth() + 1)], ['bDay', pad(now.getDate())]] : [['bMonth', pad(now.getMonth() + 1)], ['bDay', pad(now.getDate())], ['bYear', year]];
    values.forEach(([key, v]) => { if (num(task, 'clock', key, 1)) date.push(v); });
    if (date.length) parts.push(date.join(style === 1 ? '-' : '/'));
    if (num(task, 'clock', 'bWeek')) parts.push(now.toLocaleDateString('zh-CN', { weekday: 'long' }));
    const time = [['Hour', now.getHours()], ['Minute', now.getMinutes()], ['Second', now.getSeconds()]].filter(([key]) => num(task, 'clock', key, 1)).map(([, v]) => pad(v));
    if (time.length) parts.push(time.join(':'));
    return task.get('clock', 'InputWord') + parts.join(num(task, 'clock', 'Multiline', 1) ? '\n' : ' ');
  }
  if (task.kind === 'Timer') {
    let current = now;
    const playback = task.get('TimeEffect', 'PlaybackState');
    if (playback === 'paused' && task.get('TimeEffect', 'PausedAt')) current = new Date(task.get('TimeEffect', 'PausedAt'));
    if (playback === 'stopped' && task.get('TimeEffect', 'PausedAt')) current = new Date(task.get('TimeEffect', 'PausedAt'));
    const raw = task.get('TimeEffect', 'Target');
    let target = raw ? new Date(raw) : new Date(num(task, 'TimeEffect/arriveDate', 'Year', now.getFullYear()), num(task, 'TimeEffect/arriveDate', 'Month', now.getMonth() + 1) - 1, num(task, 'TimeEffect/arriveDate', 'Day', now.getDate()), num(task, 'TimeEffect/arriveTime', 'Hour'), num(task, 'TimeEffect/arriveTime', 'Minute'), num(task, 'TimeEffect/arriveTime', 'Second'));
    if (!Number.isFinite(target.getTime())) target = current;
    const seconds = Math.floor(Math.abs(target - current) / 1000);
    const parts = [['ShowDay', Math.floor(seconds / 86400) + 'd'], ['ShowHour', pad(Math.floor(seconds / 3600) % 24) + 'h'], ['ShowMinute', pad(Math.floor(seconds / 60) % 60) + 'm'], ['ShowSecond', pad(seconds % 60) + 's']].filter(([key]) => num(task, 'TimeEffect', key, 1)).map(([, value]) => value);
    return task.get('TimeEffect', 'strInputWord') + ' ' + parts.join(num(task, 'TimeEffect', 'MuliteLine') ? '\n' : ' ');
  }
  if (task.kind === 'Sensor') {
    const fahrenheit = num(task, 'TandH', 'TemperatureType');
    const temperature = options.temperature == null ? '--' : (fahrenheit ? options.temperature * 9 / 5 + 32 : options.temperature).toFixed(1);
    const humidity = options.humidity == null ? '--' : Number(options.humidity).toFixed(1);
    const parts = [];
    if (num(task, 'TandH', 'ShowTemperature', 1)) parts.push(task.get('TandH', 'Temperature', 'Temperature:') + temperature + (fahrenheit ? '°F' : '°C'));
    if (num(task, 'TandH', 'ShowHumidity', 1)) parts.push(task.get('TandH', 'Humidity', 'Humidity:') + humidity + '%');
    return parts.join(num(task, 'TandH', 'MuliteLine') ? '\n' : ' ');
  }
  return options.weatherDescription || task.get('Weather', 'Description', task.get('Weather', 'WebDescription')) || task.get('Weather', 'strCurCity', task.get('Weather', 'City'));
}

function dynamicPages(task, options) {
  const canvas = makeCanvas(task.bounds.width, task.bounds.height), ctx = canvas.getContext('2d');
  background(ctx, task, options);
  const text = dynamicText(task, options.now, options);
  const atlas = buildDynamicGlyphAtlas(task, { text, canvasFactory: options.canvasFactory });
  drawDynamicGlyphText(ctx, text, atlas);
  return [canvas];
}

function tablePages(task, options) {
  const table = task.find ? task.find('TableData') : child(task.data, 'TableData');
  const rows = [...(table?.children || [])].filter(row => row.tagName === 'Row');
  if (!rows.length) {
    if (task.get('TableList', 'TABLE_PATH')) options.warnings.add(tr('旧版表格旁文件尚未解码，请导入 CSV/TSV 或在表格中编辑。'));
    return [makeCanvas(task.bounds.width, task.bounds.height)];
  }
  const columns = Math.max(1, ...rows.map(row => row.children.length));
  const jsonArray = (node, attr) => { try { const v = JSON.parse(node.getAttribute(attr) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const property = (node, index, fallback) => jsonArray(node, 'LegacyProperties')[index] ?? fallback;
  const sheetProperties = jsonArray(table, 'LegacyProperties');
  const rowHeights = jsonArray(table, 'RowHeights'), columnWidths = jsonArray(table, 'ColumnWidths');
  const read = (node, name, fallback) => node.getAttribute(name) == null ? fallback : Number(node.getAttribute(name));
  const sheetBg = read(table, 'BackgroundColor', sheetProperties[12] ?? 0), gridColor = read(table, 'GridColor', sheetProperties[13] ?? 8421504), textColor = read(table, 'TextColor', sheetProperties[14] ?? 65280);
  const pages = []; let canvas, ctx, y;
  const fresh = () => { canvas = makeCanvas(task.bounds.width, task.bounds.height); ctx = canvas.getContext('2d'); ctx.fillStyle = colorRefToHex(sheetBg); ctx.fillRect(0, 0, canvas.width, canvas.height); y = 0; };
  fresh();
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex], rowHeight = Math.max(1, read(row, 'Height', rowHeights[rowIndex] || read(table, 'RowHeight', 20)));
    if (y > 0 && y + rowHeight > canvas.height) { pages.push(canvas); fresh(); }
    let left = 0;
    [...row.children].forEach((cell, x) => {
      const cellWidth = Math.max(1, read(cell, 'Width', columnWidths[x] || read(table, 'ColumnWidth', task.bounds.width / columns)));
      const bg = read(cell, 'BackgroundColor', property(cell, 1, -1));
      ctx.fillStyle = colorRefToHex(bg < 0 ? sheetBg : bg); ctx.fillRect(left, y, cellWidth, rowHeight);
      ctx.strokeStyle = colorRefToHex(gridColor); ctx.lineWidth = 1; ctx.strokeRect(left + .5, y + .5, cellWidth - 1, rowHeight - 1);
      ctx.save(); ctx.beginPath(); ctx.rect(left + 1, y + 1, cellWidth - 2, rowHeight - 2); ctx.clip();
      const size = clamp(Math.abs(read(cell, 'FontSize', read(table, 'FontSize', property(cell, 12, -16)))), 1, 512);
      const flags = jsonArray(cell, 'FontFlags'), color = read(cell, 'Color', property(cell, 2, -1));
      ctx.font = fontCss({ font: cell.getAttribute('FaceName') || table.getAttribute('FontName') || 'Arial', size, bold: cell.getAttribute('Bold') === '1' || property(cell, 16, 400) >= 700, italic: cell.getAttribute('Italic') === '1' || flags[0] });
      ctx.textBaseline = 'top'; ctx.fillStyle = colorRefToHex(color < 0 ? textColor : color);
      const format = read(cell, 'Format', 0x24), padding = clamp(read(cell, 'Padding', property(cell, 3, 1)), 0, cellWidth / 2), available = Math.max(1, cellWidth - padding * 2);
      const lines = []; let content = '';
      for (const c of Array.from(cell.textContent)) {
        if (c === '\r') continue;
        if (c === '\n') { if (!(format & 32)) { lines.push(content); content = ''; } else content += ' '; continue; }
        if ((format & 16) && content && ctx.measureText(content + c).width > available) { lines.push(content); content = ''; }
        content += c;
      }
      lines.push(content);
      const lineHeight = Math.ceil(size * 1.2), totalHeight = lines.length * lineHeight;
      let ty = y + (format & 8 ? rowHeight - totalHeight : format & 4 ? (rowHeight - totalHeight) / 2 : 0);
      for (const text of lines) {
        const width = ctx.measureText(text).width, tx = left + padding + (format & 2 ? available - width : format & 1 ? (available - width) / 2 : 0);
        ctx.fillText(text, tx, ty);
        if (cell.getAttribute('Underline') === '1' || flags[1]) ctx.fillRect(tx, ty + size, width, 1);
        ty += lineHeight;
      }
      ctx.restore(); left += cellWidth;
    });
    y += rowHeight;
  }
  pages.push(canvas); return pages;
}

// These filters follow iCreate.Desktop/MediaImage.cs, including its no-op brightness/contrast.
export function applyMediaFilter(image, effect) {
  const { width: w, height: h, data } = image, src = new Uint8ClampedArray(data);
  const at = (x, y, c) => src[(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4 + c];
  const hist = new Uint32Array(256);
  for (let i = 0; i < src.length; i += 4) hist[Math.floor(src[i] * .299 + src[i + 1] * .587 + src[i + 2] * .114)]++;
  for (let i = 1; i < 256; i++) hist[i] += hist[i - 1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4, gray = Math.floor(src[p] * .299 + src[p + 1] * .587 + src[p + 2] * .114);
    for (let channel = 0; channel < 3; channel++) {
      let value = src[p + channel];
      if (effect === 1) value = 255 - value;
      else if (effect === 2) value = gray;
      else if (effect === 3) value = gray + (channel === 0 ? 68 : channel === 1 ? 34 : 0);
      else if (effect === 6) value = at(Math.floor(x / 4) * 4, Math.floor(y / 4) * 4, channel);
      else if (effect === 12) value = (value + (channel === 0 ? 10 : 0)) / 2;
      else if (effect === 13) value = at(x + ((x * 31 + y * 17) % 17 - 8), y + ((y * 29 + x * 13) % 17 - 8), channel);
      else if (effect === 14) value = at((x + 16) % w, (y + 16) % h, channel);
      else if (effect === 15) value = gray >= 128 ? 255 : 0;
      else if (effect === 18) value = 255 * hist[value] / (w * h);
      else if (effect === 20) value = Math.floor(value / 64) * 85;
      else if (effect === 21) value = value > 128 ? 255 - value : value;
      else if (![0, 7, 8].includes(effect)) {
        let total = 0, weights = 0; const samples = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const weight = [4, 5].includes(effect) ? dx + dy : effect === 10 ? (!dx && !dy ? 4 : !dx || !dy ? 2 : 1) : effect === 11 ? (!dx && !dy ? 9 : -1) : [16, 17].includes(effect) ? (!dx && !dy ? 8 : -1) : 1;
          const sample = at(x + dx, y + dy, channel); total += sample * weight; weights += weight; samples.push(sample);
        }
        value = effect === 19 ? samples.sort((a, b) => a - b)[4] : [4, 5].includes(effect) ? 128 + total * (effect === 4 ? 1 : -1) : total / (weights || 1);
      }
      data[p + channel] = Math.floor(clamp(value, 0, 255));
    }
    data[p + 3] = 255;
  }
  return image;
}

function filePages(task, options) {
  const entries = Array.from(task.files || []);
  if (!entries.length) return [makeCanvas(task.bounds.width, task.bounds.height)];
  const wrappers = entries.map(file => new Proxy(task, {
    get(target, property) {
      if (property === 'get') return (path, attr, fallback = '') => path === 'Effect' && child(file, 'Effect') ? child(file, 'Effect').getAttribute(attr) ?? fallback : target.get(path, attr, fallback);
      return Reflect.get(target, property);
    }
  }));
  const holds = entries.map((file, i) => {
    const path = file.getAttribute('FILE_PTAH') || '', asset = findAsset(options.assets, path);
    media(path, { ...options, probe: true });
    const item = mediaCache.get(typeof asset === 'string' ? asset : asset?.url);
    return Math.max(.05, num(wrappers[i], 'Effect', 'EffectStopTime', 1), item?.duration || 0);
  });
  const durations = entries.map((_, i) => num(wrappers[i], 'Effect', 'EffectDelay') + transitionSeconds(wrappers[i], num(wrappers[i], 'Effect', 'EffectIn')) + holds[i] + transitionSeconds(wrappers[i], num(wrappers[i], 'Effect', 'EffectOut'), false));
  const totalDuration = durations.reduce((a, b) => a + b, 0);
  let index = 0, local = Math.max(0, options.time) % totalDuration;
  if (options.preview) { for (; index < durations.length - 1 && local >= durations[index]; index++) local -= durations[index]; }
  const file = entries[index], path = file.getAttribute('FILE_PTAH') || '';
  const canvas = makeCanvas(task.bounds.width, task.bounds.height), ctx = canvas.getContext('2d');
  canvas.icreateMediaState = { task: wrappers[index], localTime: local, hold: holds[index], totalDuration };
  background(ctx, wrappers[index], options);
  if (/\.swf$/i.test(path)) { options.warnings.add(tr('SWF 已停用，请将素材替换为视频。')); return [canvas]; }
  const image = media(path, { ...options, time: Math.max(0, local - num(wrappers[index], 'Effect', 'EffectDelay')) });
  if (!image) return [canvas];
  const cut = child(file, 'IMAGE_CUT');
  const l = Number(cut?.getAttribute('IMAGE_CUT_LEFT') || 0), t = Number(cut?.getAttribute('IMAGE_CUT_TOP') || 0), r = Number(cut?.getAttribute('IMAGE_CUT_RIGHT') || 400), b = Number(cut?.getAttribute('IMAGE_CUT_BOTTOM') || 300);
  const width = image.videoWidth || image.naturalWidth || image.width, height = image.videoHeight || image.naturalHeight || image.height;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, l * width / 400, t * height / 300, Math.max(1, r - l) * width / 400, Math.max(1, b - t) * height / 300, 0, 0, canvas.width, canvas.height);
  const filter = Number(cut?.getAttribute('IMAGE_EFFECT') || 0);
  if (filter) ctx.putImageData(applyMediaFilter(ctx.getImageData(0, 0, canvas.width, canvas.height), filter), 0, 0);
  return [canvas];
}

export function effectDistance(task, effect) {
  const { width: w, height: h } = task.bounds;
  if (effect === 0) return 0;
  if ([3, 4, 7, 8, 15, 18, 19].includes(effect)) return h;
  if ([9, 11].includes(effect)) return Math.floor((h + 1) / 2);
  if ([10, 12].includes(effect)) return Math.floor((w + 1) / 2);
  if ([16, 17].includes(effect)) return 16;
  if ([22, 23].includes(effect)) return w + h;
  return w;
}

export function transitionSeconds(task, effect, entry = true) {
  return Math.ceil(effectDistance(task, effect) / Math.max(1, num(task, 'Effect', entry ? 'EffectInSpace' : 'EffectOutSpace', 1))) * Math.max(1, num(task, 'Effect', entry ? 'EffectInSpeed' : 'EffectOutSpeed', 100)) / 1000;
}

export function evaluateEffect(task, elapsed = 0, pages = 1, mediaHold = 0) {
  const delay = num(task, 'Effect', 'EffectDelay');
  if (elapsed < delay) return { page: 0, effect: 0, progress: 0, visible: false };
  const incoming = num(task, 'Effect', 'EffectIn'), outgoing = num(task, 'Effect', 'EffectOut');
  const entry = transitionSeconds(task, incoming), exit = transitionSeconds(task, outgoing, false), hold = Math.max(mediaHold, .05, num(task, 'Effect', 'EffectStopTime', 1));
  const cycle = Math.max(.05, entry + exit + hold), t = (elapsed - delay) % cycle;
  const page = Math.floor((elapsed - delay) / cycle) % Math.max(1, pages);
  const progress = (effect, time, entry) => {
    const distance = effectDistance(task, effect);
    const ticks = Math.floor(Math.max(0, time) * 1000 / Math.max(1, num(task, 'Effect', entry ? 'EffectInSpeed' : 'EffectOutSpeed', 100)) + .000001);
    return distance ? Math.min(1, ticks * Math.max(1, num(task, 'Effect', entry ? 'EffectInSpace' : 'EffectOutSpace', 1)) / distance) : 1;
  };
  if (t < entry) return { page, effect: incoming, progress: progress(incoming, t, true), visible: true };
  if (t < entry + hold) return { page, effect: 0, progress: 1, visible: !num(task, 'Effect', 'StopFlash') || Math.floor((t - entry) * 1000 / Math.max(1, num(task, 'Effect', 'StopFlashSpeed', 100))) % 2 === 0 };
  return { page, effect: outgoing, progress: 1 - progress(outgoing, t - entry - hold, false), visible: true, exiting: true };
}

function scrollingText(task, pages, elapsed) {
  const width = task.bounds.width, height = task.bounds.height;
  const incoming = num(task, 'Effect', 'EffectIn'), outgoing = num(task, 'Effect', 'EffectOut');
  const speed = Math.max(1, num(task, 'Effect', 'EffectInSpeed', 100)), step = Math.max(1, num(task, 'Effect', 'EffectInSpace', 1));
  const delay = Math.max(0, num(task, 'Effect', 'EffectDelay'));
  const entry = transitionSeconds(task, incoming), exit = transitionSeconds(task, outgoing, false), hold = Math.max(.05, num(task, 'Effect', 'EffectStopTime', 1));
  const travelFor = strip => Math.ceil(Math.max(0, strip.width - width) / step) * speed / 1000;
  const cycle = Math.max(.001, entry + travelFor(pages[0]) + hold + exit);
  const state = { page: 0, effect: 0, progress: 1, visible: elapsed >= delay };
  const viewport = makeCanvas(width, height);
  if (elapsed < delay) return { bitmap: viewport, state, duration: delay + pages.length * cycle };
  const t = (elapsed - delay) % cycle, index = Math.floor((elapsed - delay) / cycle) % pages.length;
  const strip = pages[index], overflow = Math.max(0, strip.width - width), travel = travelFor(strip);
  let x;
  if (t < entry) {
    const advance = Math.min(width, Math.floor(t * 1000 / speed) * step);
    x = incoming === 1 ? width - advance : -strip.width + advance;
  } else {
    const advance = Math.min(overflow, Math.floor(Math.min(travel, t - entry) * 1000 / speed + .00001) * step);
    x = incoming === 1 ? -advance : -overflow + advance;
    if (t >= entry + travel + hold) {
      const distance = effectDistance(task, outgoing), ticks = Math.floor(Math.max(0, t - entry - travel - hold) * 1000 / Math.max(1, num(task, 'Effect', 'EffectOutSpeed', 100)) + .000001);
      Object.assign(state, { effect: outgoing, progress: distance ? 1 - Math.min(1, ticks * Math.max(1, num(task, 'Effect', 'EffectOutSpace', 1)) / distance) : 0, exiting: true });
    } else if (t >= entry + travel) state.visible = !num(task, 'Effect', 'StopFlash') || Math.floor(Math.max(0, t - entry - travel) * 1000 / Math.max(1, num(task, 'Effect', 'StopFlashSpeed', 100))) % 2 === 0;
  }
  viewport.getContext('2d').drawImage(strip, x, 0);
  return { bitmap: viewport, state, duration: delay + pages.length * cycle };
}

function applyEffect(ctx, bitmap, bounds, state) {
  if (!state.visible) return;
  const { x, y, width: w, height: h } = bounds, p = clamp(state.progress, 0, 1), effect = state.effect;
  let dx = x, dy = y;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const clipRects = rects => { ctx.beginPath(); rects.forEach(r => ctx.rect(...r)); ctx.clip(); };
  if ([1, 2].includes(effect)) dx += Math.trunc(w * (1 - p)) * (effect === 1 ? 1 : -1) * (state.exiting ? -1 : 1);
  if ([3, 4].includes(effect)) dy += Math.trunc(h * (1 - p)) * (effect === 3 ? 1 : -1) * (state.exiting ? -1 : 1);
  if (effect === 5) clipRects([[x, y, Math.trunc(w * p), h]]);
  if (effect === 6) clipRects([[x + w - Math.trunc(w * p), y, Math.trunc(w * p), h]]);
  if (effect === 7) clipRects([[x, y + h - Math.trunc(h * p), w, Math.trunc(h * p)]]);
  if (effect === 8) clipRects([[x, y, w, Math.trunc(h * p)]]);
  if (effect === 9) { const s = Math.trunc(h * p / 2); clipRects([[x, y, w, s], [x, y + h - s, w, s]]); }
  if (effect === 10) { const s = Math.trunc(w * p / 2); clipRects([[x, y, s, h], [x + w - s, y, s, h]]); }
  if (effect === 11) clipRects([[x, y + Math.trunc(h * (1 - p) / 2), w, Math.trunc(h * p)]]);
  if (effect === 12) clipRects([[x + Math.trunc(w * (1 - p) / 2), y, Math.trunc(w * p), h]]);
  if ([13, 14, 15].includes(effect)) {
    const strip = effect === 13 ? Math.floor((h + 1) / 2) : 4, extent = effect === 15 ? w : h;
    for (let i = 0; i < extent; i += strip) {
      ctx.save(); clipRects([effect === 15 ? [x + i, y, Math.min(strip, extent - i), h] : [x, y + i, w, Math.min(strip, extent - i)]]);
      const direction = Math.floor(i / strip) % 2 ? -1 : 1;
      ctx.drawImage(bitmap, x + (effect === 15 ? 0 : direction * Math.trunc(w * (1 - p))), y + (effect === 15 ? direction * Math.trunc(h * (1 - p)) : 0), w, h);
      ctx.restore();
    }
    ctx.restore(); return;
  }
  if ([16, 17].includes(effect)) {
    const regions = [], extent = effect === 16 ? w : h;
    for (let i = 0; i < extent; i += 16) regions.push(effect === 16 ? [x + i, y, Math.trunc(16 * p), h] : [x, y + i, w, Math.trunc(16 * p)]);
    clipRects(regions);
  }
  if ([18, 19, 20, 21].includes(effect)) {
    ctx.drawImage(bitmap, x, y, w, h);
    const vertical = effect === 18 || effect === 19, reveal = Math.trunc((vertical ? h : w) * p);
    if (vertical) {
      const sourceY = clamp(effect === 18 ? h - reveal : reveal, 0, h - 1);
      const from = effect === 18 ? 0 : reveal, to = effect === 18 ? h - reveal : h;
      for (let yy = from; yy < to; yy++) ctx.drawImage(bitmap, 0, sourceY, bitmap.width, 1, x, y + yy, w, 1);
    } else {
      const sourceX = clamp(effect === 20 ? reveal : w - reveal - 1, 0, w - 1);
      const from = effect === 20 ? reveal : 0, to = effect === 20 ? w : w - reveal;
      for (let xx = from; xx < to; xx++) ctx.drawImage(bitmap, sourceX, 0, 1, bitmap.height, x + xx, y, 1, h);
    }
    ctx.restore(); return;
  }
  if ([22, 23].includes(effect)) {
    const regions = [], step = Math.trunc((w + h) * p);
    for (let yy = 0; yy < h; yy++) regions.push([x, y + yy, clamp(step - (effect === 22 ? yy : h - 1 - yy), 0, w), 1]);
    clipRects(regions);
  }
  ctx.drawImage(bitmap, dx, dy, w, h); ctx.restore();
}

function transparentBitmap(canvas, task) {
  if (num(task, 'Effect', 'BackgroundType') !== 0) return canvas;
  const copy = makeCanvas(canvas.width, canvas.height), ctx = copy.getContext('2d'); ctx.drawImage(canvas, 0, 0);
  const pixels = ctx.getImageData(0, 0, copy.width, copy.height);
  for (let i = 0; i < pixels.data.length; i += 4) if (!pixels.data[i] && !pixels.data[i + 1] && !pixels.data[i + 2]) pixels.data[i + 3] = 0;
  ctx.putImageData(pixels, 0, 0); return copy;
}

function border(ctx, task, bounds, time, preview) {
  const type = num(task, 'Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE'), width = num(task, 'Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE');
  if (!type || width <= 0) return;
  ctx.save(); ctx.lineWidth = 1; ctx.strokeStyle = colorRefToHex(num(task, 'Window_info/WINDOW_BORER', 'WINDOW_BORER_COLOR'));
  if (type === 2) { ctx.setLineDash([3, 3]); ctx.lineDashOffset = preview ? time * 12 % 6 : 0; }
  for (let i = 0; i < Math.min(width, (Math.min(bounds.width, bounds.height) + 1) / 2); i++) ctx.strokeRect(bounds.x + i + .5, bounds.y + i + .5, Math.max(0, bounds.width - i * 2 - 1), Math.max(0, bounds.height - i * 2 - 1));
  ctx.restore();
}

export function renderFrame(canvasOrContext, frame, screen, settings = {}) {
  const ctx = canvasOrContext.getContext ? canvasOrContext.getContext('2d') : canvasOrContext;
  const options = { assets: new Map(), time: 0, preview: false, now: new Date(), ...settings, warnings: new Set() };
  if (ctx.canvas.width !== screen.width || ctx.canvas.height !== screen.height) { ctx.canvas.width = screen.width; ctx.canvas.height = screen.height; }
  if (screen.width * screen.height > 16777216) throw drawingError('屏幕绘制面积超过 16777216 像素。');
  ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, screen.width, screen.height);
  ctx.fillStyle = frame?.background || '#000000'; ctx.fillRect(0, 0, screen.width, screen.height);
  let duration = .05;
  if (!frame) return { warnings: [], duration };
  for (const task of frame.tasks) {
    try {
      const bounds = settings.boundsOverrides?.get(task.id) || task.bounds;
      let pages;
      if (['Text', 'WordArt'].includes(task.kind)) {
        const texturePaths = [task.get('Effect', 'BackgroupImage'), task.get('Effect', 'BackgroupAnimation'), task.get('FillEffect', 'fileName')].filter(Boolean);
        const sources = texturePaths.map(path => { const asset = findAsset(options.assets, path); return typeof asset === 'string' ? asset : asset?.url || 'missing'; }).join('|');
        const key = new XMLSerializer().serializeToString(task.data) + '|' + getFontRasterEpoch() + '|' + mediaRevision + '|' + sources + '|' + (num(task, 'Effect', 'BackgroundType') >= 2 || task.get('FillEffect', 'fileName') ? Math.floor(options.time * 12) : '');
        pages = rasterCache.get(key);
        if (!pages) { pages = textPages(task, options); if (rasterCache.size > 80) rasterCache.delete(rasterCache.keys().next().value); rasterCache.set(key, pages); }
      } else if (task.kind === 'File') pages = filePages(task, options);
      else if (task.kind === 'Table') pages = tablePages(task, options);
      else pages = dynamicPages(task, options);
      const mediaState = pages[0]?.icreateMediaState;
      const effectiveTask = mediaState?.task || task;
      let state = options.preview ? evaluateEffect(effectiveTask, mediaState?.localTime ?? options.time, pages.length, mediaState?.hold || 0) : { page: 0, effect: 0, progress: 1, visible: true };
      let bitmap = pages[clamp(state.page, 0, pages.length - 1)];
      let scrollingDuration = 0;
      if (options.preview && task.kind === 'Text' && task.value('TXT_TYPE', '0') === '1' && [1, 2].includes(num(task, 'Effect', 'EffectIn'))) {
        const scrolling = scrollingText(task, pages, options.time); bitmap = scrolling.bitmap; state = scrolling.state; scrollingDuration = scrolling.duration;
      } else if (task.kind === 'Text' && task.value('TXT_TYPE', '0') === '1') {
        // Static single-line editing shows an unscaled viewport, never squeezes a long strip.
        const viewport = makeCanvas(task.bounds.width, task.bounds.height); viewport.getContext('2d').drawImage(bitmap, 0, 0); bitmap = viewport;
      }
      bitmap = transparentBitmap(bitmap, effectiveTask);
      ctx.save(); ctx.globalAlpha = clamp(num(effectiveTask, 'Effect', 'Alpha', 100), 0, 100) / 100;
      applyEffect(ctx, bitmap, bounds, state); ctx.restore();
      border(ctx, task, bounds, options.time, options.preview);
      duration = Math.max(duration, scrollingDuration || mediaState?.totalDuration || num(task, 'Effect', 'EffectDelay') + pages.length * (transitionSeconds(task, num(task, 'Effect', 'EffectIn')) + Math.max(.05, num(task, 'Effect', 'EffectStopTime', 1)) + transitionSeconds(task, num(task, 'Effect', 'EffectOut'), false)));
    } catch (error) { options.warnings.add(tr('{label}：{message}', { label: task.name || task.kind, message: error.message })); }
  }
  const warnings = [...options.warnings]; warnings.forEach(message => settings.onError?.(message));
  return { warnings, duration };
}

export async function exportFramePng(frame, screen, options = {}) {
  const generation = rendererGeneration;
  const canvas = makeCanvas(screen.width, screen.height);
  let result = renderFrame(canvas, frame, screen, options);
  await Promise.all([...mediaCache.values()].map(item => item.promise));
  if (generation !== rendererGeneration) throw drawingError('项目已切换，已取消图片导出。');
  rasterCache.clear(); result = renderFrame(canvas, frame, screen, options);
  if (result.warnings.length) throw new Error(result.warnings.join('\n'));
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(drawingError('无法导出 PNG。')), 'image/png'));
}

// Raw logical pages for the offline packager. They intentionally omit selection,
// border and transition effects; the native packager stores those as metadata.
export async function renderTaskPages(task, settings = {}) {
  const generation = rendererGeneration;
  const options = { assets: new Map(), time: 0, preview: false, now: new Date(), ...settings, warnings: new Set() };
  function draw() {
    if (['Text', 'WordArt'].includes(task.kind)) return textPages(task, options);
    if (task.kind === 'Table') return tablePages(task, options);
    if (task.kind !== 'File') return dynamicPages(task, options);
    const entries = Array.from(task.files || []);
    if (!entries.length) return [makeCanvas(task.bounds.width, task.bounds.height)];
    return entries.flatMap(file => {
      const proxy = new Proxy(task, { get(target, prop) { return prop === 'files' ? [file] : Reflect.get(target, prop); } });
      return filePages(proxy, options);
    });
  }
  draw();
  await Promise.all([...mediaCache.values()].map(item => item.promise));
  if (generation !== rendererGeneration) throw drawingError('项目已切换，已取消节目绘制。');
  const result = draw();
  if (options.warnings.size) throw new Error([...options.warnings].join('\n'));
  return result;
}
