import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { LedProject, EditorSession } from './model.js';
import { buildDynamicGlyphAtlas, dynamicFontSpec, dynamicGlyphCharacters, dynamicGlyphCacheStats, clearDynamicGlyphCache } from './dynamicGlyphs.js';
import { renderTaskPages, renderFrame, dynamicText, releaseRendererMedia } from './renderer.js';
import { plainTextToRtf } from './rtf.js';
import { exportPlaybackPackage } from './exporter.js';

let checks = 0;
async function test(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }
globalThis.DOMParser = DOMParser; globalThis.XMLSerializer = XMLSerializer;

await test('dynamic font spec shares explicit fallback, integer advances contract and legacy COLORREF', () => {
  const session = new EditorSession(); const task = session.addTask('DateTime');
  task.set('clock/dateFont', 'FaceName', 'Absent Font'); task.set('clock/dateFont', 'Height', -13);
  task.set('clock/dateFont', 'Weight', 700); task.set('clock/dateFont', 'Italic', 1); task.set('clock/dateFont', 'Underline', 1);
  task.set('clock', 'dateColor', 0xd17f31);
  const spec = dynamicFontSpec(task);
  assert.equal(spec.font, 'italic bold 13px "Absent Font", "Microsoft YaHei", sans-serif');
  assert.equal(spec.lineHeight, 16); assert.deepEqual(spec.color, [49, 127, 209]); assert.equal(spec.underline, true);
  assert.throws(() => dynamicFontSpec(session.addTask('Text')), /不使用动态字形/);
});

await test('dynamic alphabet covers configured Chinese labels, every weekday, digits and supplementary codepoints', () => {
  const session = new EditorSession(); const task = session.addTask('Timer'); task.set('TimeEffect', 'strInputWord', '倒计时😀');
  const chars = dynamicGlyphCharacters(task, '固定时刻');
  for (const char of Array.from('倒计时😀固定时刻星期日一二三四五六0123456789:-')) assert.ok(chars.includes(char));
  assert.equal(chars.filter(c => c === '😀').length, 1);
  assert.throws(() => dynamicGlyphCharacters(task, Array.from({ length: 2049 }, (_, i) => String.fromCodePoint(0x3400 + i)).join('')), /2048/);
});

if (!process.env.ICREATE_CANVAS_MODULE) {
  console.log('SKIP offscreen pixel/export tests: set ICREATE_CANVAS_MODULE to the installed @napi-rs/canvas module.');
} else {
  const require = createRequire(import.meta.url);
  const { createCanvas } = require(process.env.ICREATE_CANVAS_MODULE);
  globalThis.document = { createElement(name) { assert.equal(name, 'canvas'); return createCanvas(1, 1); } };

  function zipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), entries = new Map(); let cursor = 0;
    while (view.getUint32(cursor, true) === 0x04034b50) {
      assert.equal(view.getUint16(cursor + 8, true), 0);
      const size = view.getUint32(cursor + 18, true), names = view.getUint16(cursor + 26, true), extra = view.getUint16(cursor + 28, true);
      const name = new TextDecoder().decode(bytes.slice(cursor + 30, cursor + 30 + names)), start = cursor + 30 + names + extra;
      entries.set(name, bytes.slice(start, start + size)); cursor = start + size;
    }
    return entries;
  }

  // This intentionally does not import documentJson.js or the shared layout /
  // compositor. It models a separate player consuming the downloaded ZIP.
  function readManifest(files) {
    assert.equal(files.has('playlist.xml'), false);
    const manifest = JSON.parse(new TextDecoder().decode(files.get('playlist.json')));
    assert.equal(manifest.format, 'xstudio.playback'); assert.equal(manifest.version, 1); assert.equal(manifest.resource, 'Res.lib');
    const { v, s, d } = manifest.document;
    assert.equal(v, 1); assert.ok(Array.isArray(s) && Array.isArray(d));
    const string = value => { const result = typeof value === 'number' ? s[value] : value; assert.equal(typeof result, 'string'); return result; };
    const isElement = item => Array.isArray(item) && (typeof item[0] === 'string' || Number.isSafeInteger(item[0]) && item[0] >= 0);
    function element(node) {
      assert.ok(isElement(node) && Array.isArray(node[1]));
      assert.equal(node[1].length % 2, 0);
      const attributes = {};
      for (let i = 0; i < node[1].length; i += 2) attributes[string(node[1][i])] = string(node[1][i + 1]);
      return { name: string(node[0]), attributes, children: node.slice(2).filter(isElement).map(element) };
    }
    const roots = d.filter(isElement); assert.equal(roots.length, 1);
    return element(roots[0]);
  }

  const descendants = (node, name) => [...(node.name === name ? [node] : []), ...node.children.flatMap(item => descendants(item, name))];

  function readBitmap(resource, offset) {
    const record = new DataView(resource.buffer, resource.byteOffset + offset), originalSize = record.getUint32(0, true), packedSize = record.getUint32(4, true);
    const bmp = Buffer.from(inflateSync(resource.slice(offset + 8, offset + 8 + packedSize)));
    assert.equal(bmp.length, originalSize); assert.equal(bmp.toString('ascii', 0, 2), 'BM'); assert.equal(bmp.readUInt16LE(28), 24);
    const width = bmp.readInt32LE(18), height = bmp.readInt32LE(22), start = bmp.readUInt32LE(10), stride = Math.ceil(width * 3 / 4) * 4;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const source = start + (height - 1 - y) * stride + x * 3, target = (y * width + x) * 4;
      pixels.set([bmp[source + 2], bmp[source + 1], bmp[source], 255], target);
    }
    return { width, height, pixels, next: offset + 8 + packedSize };
  }

  function assertBitmapPixels(bitmap, page, label = 'page') {
    assert.equal(bitmap.width, page.width); assert.equal(bitmap.height, page.height);
    const expected = page.getContext('2d').getImageData(0, 0, page.width, page.height).data;
    for (let i = 0; i < expected.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) expected[i + channel] = Math.round(expected[i + channel] * expected[i + 3] / 255);
      expected[i + 3] = 255;
    }
    assert.equal(Buffer.compare(Buffer.from(bitmap.pixels), Buffer.from(expected)), 0, `${label} pixels`);
  }

  function readExportedAtlas(tree, resource) {
    const atlas = descendants(tree, 'PLAYER_GLYPHS')[0]; assert.ok(atlas);
    const lineHeight = Number(atlas.attributes.LineHeight), glyphs = new Map();
    assert.ok(Number.isInteger(lineHeight) && lineHeight > 0);
    for (const glyph of descendants(atlas, 'Glyph')) {
      const info = descendants(glyph, 'ImageInfo')[0], offset = Number(info.attributes.Image_position);
      assert.equal(info.attributes.IMAGE_TYPE, '1');
      const { width, height, pixels } = readBitmap(resource, offset);
      const advance = Number(glyph.attributes.Advance); assert.ok(Number.isInteger(advance)); assert.equal(width, advance); assert.equal(height, lineHeight);
      assert.equal(width, Number(info.attributes.IMAGE_WIDTH)); assert.equal(height, Number(info.attributes.IMAGE_HEIGHT));
      assert.equal(width * height * 4, Number(info.attributes.Image_size));
      const coverage = new Uint8Array(width * height);
      for (let i = 0; i < coverage.length; i++) {
        assert.equal(pixels[i * 4], pixels[i * 4 + 1]); assert.equal(pixels[i * 4], pixels[i * 4 + 2]); coverage[i] = pixels[i * 4];
      }
      glyphs.set(String.fromCodePoint(Number(glyph.attributes.Code)), { width, height, advance, coverage });
    }
    return { glyphs, lineHeight };
  }

  function composeProtocolText(text, width, height, atlas, background, color) {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) { pixels.set(background, i); pixels[i + 3] = 255; }
    let x = 0, y = 0;
    for (const character of Array.from(text)) {
      if (character === '\n') { x = 0; y += atlas.lineHeight; continue; }
      const glyph = atlas.glyphs.get(character); assert.ok(glyph, `No exported glyph for ${character}`);
      if (x > 0 && x + glyph.advance > width) { x = 0; y += atlas.lineHeight; }
      for (let gy = 0; gy < glyph.height && gy + y < height; gy++) for (let gx = 0; gx < glyph.width && gx + x < width; gx++) {
        const coverage = glyph.coverage[gy * glyph.width + gx], pixel = ((y + gy) * width + x + gx) * 4;
        for (let channel = 0; channel < 3; channel++) pixels[pixel + channel] = Math.round((color[channel] * coverage + pixels[pixel + channel] * (255 - coverage)) / 255);
      }
      x += glyph.advance;
    }
    return pixels;
  }

  async function actualExportComparison(kind, values, text, color, now, options = {}) {
    const session = new EditorSession(LedProject.create()); session.screen.width = 73; session.screen.height = 90;
    const task = session.addTask(kind);
    task.set('Effect', 'BackgroundType', 1); task.set('Effect', 'Backgroup', 0x162535);
    for (const [path, attrs] of Object.entries(values)) for (const [name, value] of Object.entries(attrs)) task.set(path, name, value);
    assert.equal(dynamicText(task, now, options), text);
    const [preview] = await renderTaskPages(task, { now, ...options });
    const result = await exportPlaybackPackage(session.screen, new Map());
    const files = zipEntries(new Uint8Array(await result.blob.arrayBuffer())), tree = readManifest(files), atlas = readExportedAtlas(tree, files.get('Res.lib'));
    console.log(`RESOURCE ${kind}: ${files.get('Res.lib').length} bytes SHA256 ${createHash('sha256').update(files.get('Res.lib')).digest('hex')}`);
    const protocolPixels = composeProtocolText(text, 73, 90, atlas, [53, 37, 22], color);
    assert.deepEqual(preview.getContext('2d').getImageData(0, 0, 73, 90).data, protocolPixels);
    console.log(`SIZE ${kind}: playlist.json ${files.get('playlist.json').length} UTF-8 bytes`);
    return { task, atlas, files };
  }

  await test('real DateTime preview equals independently decoded XStudio JSON/BMP pixels', async () => {
    await actualExportComparison('DateTime', {
      clock: { DateType: 1, InputWord: '到站：', bYear: 1, bMonth: 1, bDay: 1, bWeek: 1, Hour: 1, Minute: 1, Second: 1, Multiline: 1, dateColor: 0xd17f31 },
      'clock/dateFont': { FaceName: 'Missing Test Font', Height: -13, Weight: 700, Italic: 1, Underline: 1 }
    }, '到站：2026-11-04\n星期三\n13:05:09', [49, 127, 209], new Date(2026, 10, 4, 13, 5, 9));
  });

  await test('real Sensor JSON retains colored masks, integer metrics and resource offsets', async () => {
    await actualExportComparison('Sensor', {
      TandH: { Temperature: '温度:', Humidity: '湿度:', ShowTemperature: 1, ShowHumidity: 1, MuliteLine: 1, TextColor: 0x12abef },
      'TandH/TextLogFont': { FaceName: 'Arial', Height: -17, Weight: 400 }
    }, '温度:25.3°C\n湿度:61.2%', [239, 171, 18], new Date(2026, 10, 4), { temperature: 25.3, humidity: 61.2 });
  });

  await test('JSON-only static Text, WordArt and Table keep composed pages, backgrounds and compressed pixel resources', async () => {
    const session = new EditorSession(); session.screen.width = 80; session.screen.height = 32;
    const text = session.addTask('Text'); text.rtf = plainTextToRtf('Static pages', { size: 14 });
    const art = session.addTask('WordArt'); art.setValue('WORDART/ART_TEXT', plainTextToRtf('Art', { size: 15 }));
    const table = session.addTask('Table'), row = table.data.ownerDocument.createElement('Row'), cell = table.data.ownerDocument.createElement('Cell');
    cell.textContent = 'Table'; row.appendChild(cell); table.node('TableData').appendChild(row);
    for (const task of [text, art, table]) { task.bounds = { x: 0, y: 0, width: 80, height: 32 }; task.set('Effect', 'BackgroundType', 1); task.set('Effect', 'Backgroup', 0x162535); }
    const files = zipEntries(new Uint8Array(await (await exportPlaybackPackage(session.screen, new Map())).blob.arrayBuffer())), items = descendants(readManifest(files), 'Window_task');
    assert.equal(items.length, 3);
    for (const [index, task] of session.frame.tasks.entries()) {
      assert.equal(items[index].attributes.Task_type, 'Text_object'); assert.equal(items[index].attributes.PLAYER_COMPOSED, '1');
      assert.equal(descendants(items[index], 'FILE_OBJECT').length, 0);
      const pages = await renderTaskPages(task), infos = descendants(items[index], 'ImageInfo'); assert.equal(infos.length, pages.length);
      for (const [page, info] of infos.entries()) { assert.equal(info.attributes.IMAGE_TYPE, '1'); assertBitmapPixels(readBitmap(files.get('Res.lib'), Number(info.attributes.Image_position)), pages[page], task.kind); }
    }
  });

  await test('JSON-only animated text preserves every composed texture frame, sequential offsets and border masks', async () => {
    const oldDecoder = globalThis.ImageDecoder, oldBitmap = globalThis.createImageBitmap;
    const textures = ['#ff3412', '#1267ff'].map(color => { const image = createCanvas(80, 32); image.getContext('2d').fillStyle = color; image.getContext('2d').fillRect(0, 0, 80, 32); return image; });
    class Decoder {
      static async isTypeSupported() { return true; }
      constructor() { this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } }; }
      async decode({ frameIndex }) { const image = textures[frameIndex]; image.close = () => {}; image.displayWidth = image.width; image.displayHeight = image.height; return { image }; }
      close() {}
    }
    globalThis.ImageDecoder = Decoder;
    globalThis.createImageBitmap = async source => { const image = createCanvas(source.width, source.height); image.getContext('2d').drawImage(source, 0, 0); image.close = () => {}; return image; };
    try {
      const session = new EditorSession(); session.screen.width = 80; session.screen.height = 32;
      const task = session.addTask('Text'); task.rtf = plainTextToRtf('Texture', { size: 16 });
      task.set('FillEffect', 'strFillType', 'VIDEOFILL'); task.set('FillEffect', 'fileName', 'fill.gif');
      task.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE', 1); task.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE', 1);
      const assets = new Map([['fill.gif', { name: 'fill.gif', type: 'image/gif', blob: new Blob(['frames']) }]]);
      const files = zipEntries(new Uint8Array(await (await exportPlaybackPackage(session.screen, assets)).blob.arrayBuffer())), tree = readManifest(files);
      assert.equal(descendants(tree, 'PLAYER_BORDER').length, 1);
      const animation = descendants(descendants(tree, 'PLAYER_RASTER_ANIMATION')[0], 'Amintion_Info')[0];
      assert.equal(animation.attributes.Amintion_FrameCount, '2'); assert.equal(animation.attributes.Aniation_Rate, '12');
      let position = Number(animation.attributes.Image_position);
      for (let tick = 0; tick < 2; tick++) {
        const [page] = await renderTaskPages(task, { assets, time: tick / 12, textureOverrides: new Map([['fill.gif', textures[tick]]]) });
        const bitmap = readBitmap(files.get('Res.lib'), position); assertBitmapPixels(bitmap, page); position = bitmap.next;
      }
      assert.equal(position, files.get('Res.lib').length);
    } finally { globalThis.ImageDecoder = oldDecoder; globalThis.createImageBitmap = oldBitmap; releaseRendererMedia(); }
  });

  await test('a timer tick and later export reuse existing cached glyphs instead of rerasterizing the atlas', async () => {
    releaseRendererMedia();
    const session = new EditorSession(), task = session.addTask('Timer');
    task.set('TimeEffect', 'Target', '2030-01-02T00:00:00Z'); task.set('TimeEffect', 'strInputWord', '倒计时');
    task.set('TimeEffect/fontInputWord', 'Height', -13);
    await renderTaskPages(task, { now: new Date('2030-01-01T23:58:59Z') });
    const afterFirst = dynamicGlyphCacheStats();
    await renderTaskPages(task, { now: new Date('2030-01-01T23:59:00Z') });
    await exportPlaybackPackage(session.screen, new Map());
    assert.ok(afterFirst.entries > 0); assert.equal(dynamicGlyphCacheStats().rasterized, afterFirst.rasterized);
    releaseRendererMedia(); assert.equal(dynamicGlyphCacheStats().entries, 0); assert.equal(dynamicGlyphCacheStats().bytes, 0);
  });

  await test('font completion invalidates cached masks without destroying an export snapshot and supports injected canvas factories', async () => {
    clearDynamicGlyphCache();
    let finishFonts;
    const fonts = new EventTarget(); fonts.ready = new Promise(resolve => { finishFonts = resolve; }); globalThis.document.fonts = fonts;
    const task = new EditorSession().addTask('DateTime');
    const first = buildDynamicGlyphAtlas(task, { text: '测试', canvasFactory: createCanvas });
    const before = dynamicGlyphCacheStats();
    fonts.dispatchEvent(new Event('loadingdone')); assert.equal(dynamicGlyphCacheStats().entries, 0);
    assert.ok(first.glyphs[0].canvas.width > 0);
    const second = buildDynamicGlyphAtlas(task, { text: '测试', canvasFactory: createCanvas });
    assert.notEqual(first.glyphs[0].canvas, second.glyphs[0].canvas); assert.ok(dynamicGlyphCacheStats().rasterized > before.rasterized);
    finishFonts(); await Promise.resolve(); assert.equal(dynamicGlyphCacheStats().entries, 0);
    delete globalThis.document.fonts;
    assert.throws(() => buildDynamicGlyphAtlas(task, { canvasFactory() { throw new Error('factory used'); } }), /factory used/);
  });

  await test('dynamic raster dimensions and alphabets fail explicitly before unbounded allocation', async () => {
    const session = new EditorSession(), task = session.addTask('Weather');
    task.bounds = { x: 0, y: 0, width: 10000, height: 10000 };
    await assert.rejects(renderTaskPages(task), /16777216/);
    assert.throws(() => dynamicGlyphCharacters(task, 'a'.repeat(262145)), /动态内容过长/);
    assert.ok(dynamicGlyphCacheStats().bytes <= 32 * 1024 * 1024);
  });

  await test('a static-only project rerasterizes cached Text and WordArt after late font loading', () => {
    releaseRendererMedia();
    const oldFactory = globalThis.document.createElement, fonts = new EventTarget();
    fonts.ready = new Promise(() => {}); globalThis.document.fonts = fonts;
    let glyphPaints = 0;
    globalThis.document.createElement = name => {
      const result = oldFactory(name), ctx = result.getContext('2d'), fill = ctx.fillText.bind(ctx);
      ctx.fillText = (...args) => { glyphPaints++; return fill(...args); };
      result.getContext = () => ctx; return result;
    };
    try {
      const session = new EditorSession(); session.screen.width = 160; session.screen.height = 64;
      const text = session.addTask('Text'); text.rtf = plainTextToRtf('Static', { size: 22 }); text.setValue('CheckShadow', 0);
      const art = session.addTask('WordArt'); art.setValue('WORDART/ART_TEXT', plainTextToRtf('Art', { size: 18 })); art.setValue('CheckShadow', 0);
      const preview = createCanvas(160, 64);
      renderFrame(preview, session.frame, session.screen); const initial = glyphPaints;
      assert.ok(initial > 0);
      renderFrame(preview, session.frame, session.screen); assert.equal(glyphPaints, initial, 'unchanged frames should reuse static rasters');
      fonts.dispatchEvent(new Event('loadingdone'));
      renderFrame(preview, session.frame, session.screen); const refreshed = glyphPaints;
      assert.ok(refreshed >= initial * 2, 'both text surfaces should be repainted after fonts load');
      renderFrame(preview, session.frame, session.screen); assert.equal(glyphPaints, refreshed, 'new font rasters should be cached again');
    } finally { delete globalThis.document.fonts; globalThis.document.createElement = oldFactory; releaseRendererMedia(); }
  });
}

console.log(`${checks} shared dynamic glyph checks passed.`);
