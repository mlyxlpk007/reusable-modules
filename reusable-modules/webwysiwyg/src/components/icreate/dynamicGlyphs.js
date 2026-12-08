import { tr } from './i18n.js';
// Shared Web-preview / PLAYER_GLYPHS raster contract. This is not a claim about
// an unidentified physical player's parser, formatting or scheduling behavior.
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_ATLAS_PIXELS = 16777216;
const MAX_CHARACTERS = 2048;
const MAX_TEXT_LENGTH = 262144;
const caches = new Map();
const watchedFonts = new WeakSet();
let cacheBytes = 0, rasterized = 0, fontEpoch = 0;
const WEEKDAYS = Object.freeze(['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']);
const BASE_CHARACTERS = '0123456789 /:-.%°CFdhms';
const defaultCanvasFactory = (width, height) => {
  const result = document.createElement('canvas'); result.width = width; result.height = height; return result;
};
const number = (task, path, attr, fallback = 0) => Number(task.get(path, attr, String(fallback))) || 0;

function makeCanvas(factory, width, height) {
  width = Math.max(1, Math.round(width)); height = Math.max(1, Math.round(height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width * height > MAX_ATLAS_PIXELS) throw new Error(tr('动态字形绘制尺寸无效或超过 16777216 像素。'));
  const result = factory(width, height);
  // Factories may return a reusable/default-size native canvas.
  if (result.width !== width) result.width = width;
  if (result.height !== height) result.height = height;
  return result;
}

// Drop ownership rather than zeroing canvases: an export can still hold a
// snapshot while a late-loaded font invalidates the preview's cache.
export function clearDynamicGlyphCache() { caches.clear(); cacheBytes = 0; fontEpoch++; }
export function dynamicGlyphCacheStats() {
  return { bytes: cacheBytes, entries: [...caches.values()].reduce((count, bucket) => count + bucket.size, 0), rasterized, fontEpoch };
}

function observeFonts() {
  const fonts = globalThis.document?.fonts;
  if (!fonts || watchedFonts.has(fonts)) return;
  watchedFonts.add(fonts);
  fonts.addEventListener?.('loadingdone', clearDynamicGlyphCache);
  fonts.addEventListener?.('loadingerror', clearDynamicGlyphCache);
  if (fonts.ready?.then) fonts.ready.then(clearDynamicGlyphCache, clearDynamicGlyphCache);
}

// Static text rasters also depend on the same browser font-loading lifecycle.
// Calling this installs the observer even when the project has no dynamic task.
export function getFontRasterEpoch() { observeFonts(); return fontEpoch; }

export function dynamicFontSpec(task) {
  const property = { DateTime: 'clock', Timer: 'TimeEffect', Sensor: 'TandH', Weather: 'Weather' }[task.kind];
  if (!property) throw new Error(tr('内容类型 {kind} 不使用动态字形。', { kind: task.kind }));
  const fontPath = property + ({ DateTime: '/dateFont', Timer: '/fontInputWord', Sensor: '/TextLogFont', Weather: '/fontText' }[task.kind]);
  const size = Math.max(1, Math.min(512, Math.abs(number(task, fontPath, 'Height', -16))));
  const family = String(task.get(fontPath, 'FaceName', 'Arial')).replace(/["\\\r\n]/g, '') || 'Arial';
  const bold = number(task, fontPath, 'Weight', 400) >= 700, italic = number(task, fontPath, 'Italic') !== 0, underline = number(task, fontPath, 'Underline') !== 0;
  const font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px "${family}", "Microsoft YaHei", sans-serif`;
  const lineHeight = Math.max(1, Math.ceil(size * 1.2));
  const colorField = { DateTime: 'dateColor', Timer: 'colorInputWord', Sensor: 'TextColor', Weather: 'colorText' }[task.kind];
  const value = number(task, property, colorField, 65280);
  return { property, fontPath, family, size, bold, italic, underline, font, lineHeight, color: [value & 255, value >>> 8 & 255, value >>> 16 & 255] };
}

export function dynamicGlyphCharacters(task, text = '') {
  if (String(text).length > MAX_TEXT_LENGTH) throw new Error(tr('动态内容过长，请缩短文字。'));
  const property = dynamicFontSpec(task).property;
  const attributes = Array.from(task.find?.(property)?.attributes || []).map(attribute => attribute.value).join('');
  const characters = [...new Set(Array.from(BASE_CHARACTERS + attributes + WEEKDAYS.join('') + text))].filter(character => character.codePointAt(0) >= 32).sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  if (characters.length > MAX_CHARACTERS) throw new Error(tr('动态内容使用超过 2048 个不同字符，请拆分节目。'));
  return characters;
}

function bucketFor(factory) {
  let bucket = caches.get(factory);
  if (!bucket) {
    bucket = new Map(); caches.set(factory, bucket);
    // Adapters belong to a render context, not each frame. Bound accidental
    // per-call factory creation without retaining every old native context.
    while (caches.size > 8) {
      const [oldFactory, oldBucket] = caches.entries().next().value;
      cacheBytes -= [...oldBucket.values()].reduce((bytes, entry) => bytes + entry.bytes, 0); caches.delete(oldFactory);
    }
  }
  return bucket;
}

function trimCache() {
  while (cacheBytes > MAX_CACHE_BYTES) {
    let oldest;
    for (const bucket of caches.values()) {
      const first = bucket.entries().next().value;
      if (first && (!oldest || first[1].used < oldest.entry.used)) oldest = { bucket, key: first[0], entry: first[1] };
    }
    if (!oldest) break;
    oldest.bucket.delete(oldest.key); cacheBytes -= oldest.entry.bytes;
  }
}

let useSequence = 0;
function cachedGlyph(character, spec, factory, measure) {
  const bucket = bucketFor(factory), key = `${spec.font}/${spec.lineHeight}/${spec.underline ? 1 : 0}/${fontEpoch}/${character}`;
  const found = bucket.get(key);
  if (found) { found.used = ++useSequence; bucket.delete(key); bucket.set(key, found); return found; }
  const advance = Math.max(1, Math.ceil(measure.measureText(character).width));
  const bitmap = makeCanvas(factory, advance, spec.lineHeight), ctx = bitmap.getContext('2d');
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, bitmap.width, bitmap.height);
  ctx.font = spec.font; ctx.textBaseline = 'top'; ctx.fillStyle = '#ffffff'; ctx.fillText(character, 0, 0);
  if (spec.underline) ctx.fillRect(0, Math.min(spec.lineHeight - 1, Math.ceil(spec.size)), advance, Math.max(1, Math.floor(spec.size / 16)));
  const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height), coverage = new Uint8Array(bitmap.width * bitmap.height);
  for (let i = 0; i < coverage.length; i++) {
    const value = pixels.data[i * 4]; coverage[i] = value;
    // Export one scalar coverage in each RGB channel, never LCD colored ink.
    pixels.data[i * 4 + 1] = value; pixels.data[i * 4 + 2] = value; pixels.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const result = { character, code: character.codePointAt(0), advance, canvas: bitmap, coverage, bytes: coverage.length * 5, used: ++useSequence };
  bucket.set(key, result); cacheBytes += result.bytes; rasterized++; trimCache(); return result;
}

export function buildDynamicGlyphAtlas(task, { text = '', canvasFactory = defaultCanvasFactory } = {}) {
  observeFonts();
  const spec = dynamicFontSpec(task), measure = makeCanvas(canvasFactory, 1, 1).getContext('2d'); measure.font = spec.font;
  const glyphs = [], byCharacter = new Map(); let pixels = 0;
  for (const character of dynamicGlyphCharacters(task, text)) {
    const glyph = cachedGlyph(character, spec, canvasFactory, measure);
    pixels += glyph.canvas.width * glyph.canvas.height;
    if (pixels > MAX_ATLAS_PIXELS) throw new Error(tr('动态字形图集超过 16777216 像素，请减小字号或拆分文字。'));
    glyphs.push(glyph); byCharacter.set(character, glyph);
  }
  return { ...spec, glyphs, byCharacter, weekdays: WEEKDAYS };
}

// Integer advances and line height are the values written to PLAYER_GLYPHS.
// The same grayscale mask is tinted here and stored as white-on-black BMP in
// Res.lib. The physical player's implementation remains a separate contract.
export function drawDynamicGlyphText(ctx, text, atlas, { color = atlas.color, x = 0, y = 0 } = {}) {
  const width = ctx.canvas.width, height = ctx.canvas.height;
  if (width * height > MAX_ATLAS_PIXELS) throw new Error(tr('动态内容绘制区域超过 16777216 像素。'));
  if (String(text).length > MAX_TEXT_LENGTH) throw new Error(tr('动态内容过长，请缩短文字。'));
  const pixels = ctx.getImageData(0, 0, width, height), data = pixels.data, left = Math.round(x);
  x = left; y = Math.round(y);
  for (const character of Array.from(text)) {
    if (character === '\r') continue;
    if (character === '\n') { y += atlas.lineHeight; x = left; continue; }
    const glyph = atlas.byCharacter.get(character);
    if (!glyph) {
      if (character.codePointAt(0) < 32) continue;
      throw new Error(tr('动态字形图集缺少字符 {character}。', { character }));
    }
    if (x + glyph.advance > width && x > left) { y += atlas.lineHeight; x = left; }
    for (let row = Math.max(0, -y); row < glyph.canvas.height && row + y < height; row++) for (let column = Math.max(0, -x); column < glyph.canvas.width && column + x < width; column++) {
      const coverage = glyph.coverage[row * glyph.canvas.width + column]; if (!coverage) continue;
      const target = ((row + y) * width + column + x) * 4, alpha = data[target + 3];
      const resultAlpha = coverage + Math.floor((alpha * (255 - coverage) + 127) / 255);
      for (let c = 0; c < 3; c++) data[target + c] = resultAlpha ? Math.round((color[c] * coverage * 255 + data[target + c] * alpha * (255 - coverage)) / (resultAlpha * 255)) : 0;
      data[target + 3] = resultAlpha;
    }
    x += glyph.advance;
  }
  ctx.putImageData(pixels, 0, 0);
  return { x, y, lineHeight: atlas.lineHeight };
}
