import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { plainTextToRtf, rtfToRuns, rtfToText, runsToRtf } from './rtf.js';
import { applyMediaFilter, dilateCoverage, dynamicText, evaluateEffect, transitionSeconds, textPages, renderFrame, renderTaskPages, releaseRendererMedia } from './renderer.js';

let checks = 0;
function test(name, action) { action(); checks++; console.log(`PASS ${name}`); }
function task(values = {}, extra = {}) {
  return {
    id: 'fixture', name: 'Fixture', kind: 'Text', bounds: { x: 0, y: 0, width: 200, height: 64 },
    rtf: plainTextToRtf('iCreate 中文', { size: 24 }), data: values,
    get: (path, attr, fallback = '') => values[`${path}/${attr}`] ?? fallback,
    value: (path, fallback = '') => values[path] ?? fallback,
    ...extra
  };
}

test('RTF retains Unicode, surrogate pairs, literal braces, escapes and multiline formatting', () => {
  const original = '中文 LED \\ {屏幕}\n第二行😀';
  const rtf = plainTextToRtf(original, { font: 'Arial', size: 24, color: '#ab12ef', bold: true, align: 'center' });
  assert.equal(rtfToText(rtf), original);
  const runs = rtfToRuns(rtf);
  assert.equal(runs[0].font, 'Arial'); assert.equal(runs[0].size, 24);
  assert.equal(runs[0].color, '#ab12ef'); assert.equal(runs[0].bold, true); assert.equal(runs[0].align, 'center');
});

test('mixed RTF run colors and paragraph alignment remain distinct', () => {
  const rtf = runsToRtf([
    { text: 'Left\n', font: 'Arial', size: 12, color: '#ff0000', align: 'left' },
    { text: 'Right', font: 'Tahoma', size: 32, color: '#0000ff', align: 'right', italic: true }
  ]);
  const runs = rtfToRuns(rtf);
  assert.equal(runs[0].text, 'Left\n'); assert.equal(runs[1].text, 'Right');
  assert.equal(runs[1].color, '#0000ff'); assert.equal(runs[1].font, 'Tahoma'); assert.equal(runs[1].align, 'right');
});

test('native delay, step-based entry, hold, exit and page cycle timings are retained', () => {
  const t = task({ 'Effect/EffectIn': '1', 'Effect/EffectOut': '4', 'Effect/EffectInSpeed': '100', 'Effect/EffectOutSpeed': '50', 'Effect/EffectInSpace': '2', 'Effect/EffectOutSpace': '1', 'Effect/EffectStopTime': '1', 'Effect/EffectDelay': '2' }, { bounds: { x: 0, y: 0, width: 10, height: 8 } });
  assert.equal(transitionSeconds(t, 1), .5); assert.equal(transitionSeconds(t, 4, false), .4);
  assert.equal(evaluateEffect(t, 1).visible, false); assert.equal(evaluateEffect(t, 2).progress, 0);
  assert.equal(evaluateEffect(t, 2.5).effect, 0); assert.equal(evaluateEffect(t, 3.6).exiting, true);
  assert.equal(evaluateEffect(t, 4, 2).page, 1);
});

test('outline dilation uses a disk and respects offset and image bounds', () => {
  const source = new Uint8Array(25); source[12] = 200;
  const cross = dilateCoverage(source, 5, 5, 1);
  assert.deepEqual([...cross].map((v, i) => v ? i : -1).filter(i => i >= 0), [7, 11, 12, 13, 17]);
  const shifted = dilateCoverage(source, 5, 5, 1, 2, 0);
  assert.deepEqual([...shifted].map((v, i) => v ? i : -1).filter(i => i >= 0), [9, 13, 14, 19]);
});

test('media filters preserve desktop RGB mathematics', () => {
  const pixel = value => ({ width: 1, height: 1, data: new Uint8ClampedArray([...value, 255]) });
  assert.deepEqual([...applyMediaFilter(pixel([200, 100, 50]), 1).data], [55, 155, 205, 255]);
  assert.deepEqual([...applyMediaFilter(pixel([240, 150, 70]), 20).data], [255, 170, 85, 255]);
  assert.deepEqual([...applyMediaFilter(pixel([130, 128, 1]), 21).data], [125, 128, 1, 255]);
});

test('sensor and weather never fabricate readings', () => {
  const t = task({}, { kind: 'Sensor' });
  assert.equal(dynamicText(t), 'Temperature:--°C Humidity:--%');
  assert.equal(dynamicText(task({ 'Weather/strCurCity': '深圳' }, { kind: 'Weather' })), '深圳');
  assert.equal(dynamicText(task({ 'Weather/Description': '实测数据' }, { kind: 'Weather' })), '实测数据');
});

test('timer freezes at its explicit pause time', () => {
  const t = task({ 'TimeEffect/Target': '2030-01-02T00:00:00Z', 'TimeEffect/PlaybackState': 'paused', 'TimeEffect/PausedAt': '2030-01-01T23:59:00Z' }, { kind: 'Timer' });
  assert.equal(dynamicText(t, new Date('2030-01-01T23:59:40Z')), ' 0d 00h 01m 00s');
});

// Optional native offscreen Canvas adapter for raster checks. No browser or user
// profile is controlled. Set ICREATE_CANVAS_MODULE to an installed @napi-rs/canvas.
if (process.env.ICREATE_CANVAS_MODULE) {
  const require = createRequire(import.meta.url);
  const { createCanvas } = require(process.env.ICREATE_CANVAS_MODULE);
  globalThis.document = { createElement(name) { assert.equal(name, 'canvas'); return createCanvas(1, 1); } };
  globalThis.XMLSerializer = class { serializeToString(value) { return JSON.stringify(value); } };
  test('binary RGB raster only quantizes glyph coverage and preserves the background', () => {
    const t = task({ CheckShadow: '0', 'Effect/BackgroundType': '1', 'Effect/Backgroup': '3351057' }, { binaryTextColor: true, rtf: plainTextToRtf('Test', { color: '#7b3dfe', size: 24 }) });
    const [canvas] = textPages(t);
    assert.equal(canvas.width, 200); assert.equal(canvas.height, 64);
    const pixels = canvas.getContext('2d').getImageData(0, 0, 200, 64).data;
    assert.deepEqual([...pixels.slice(-4)], [17, 34, 51, 255]);
    let binary = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 17 && pixels[i + 1] === 34 && pixels[i + 2] === 51) continue;
      for (let channel = 0; channel < 3; channel++) assert.ok([0, 255].includes(pixels[i + channel]));
      binary++;
    }
    assert.ok(binary > 20);
  });
  test('text pagination and transparent composition use actual logical pixels', () => {
    const t = task({ CheckShadow: '0' }, { rtf: plainTextToRtf('one\ntwo\nthree\nfour', { size: 32 }) });
    assert.ok(textPages(t).length > 1);
    const canvas = createCanvas(200, 64);
    renderFrame(canvas, { background: '#123456', tasks: [t] }, { width: 200, height: 64 });
    assert.deepEqual([...canvas.getContext('2d').getImageData(199, 63, 1, 1).data], [18, 52, 86, 255]);
  });

  class MediaNode {
    constructor() { this.listeners = new Map(); this.pauses = 0; this.loads = 0; this.paused = true; this.currentTime = 0; this.duration = 2; }
    addEventListener(name, callback) { this.listeners.set(name, callback); }
    removeEventListener(name) { this.listeners.delete(name); }
    removeAttribute(name) { if (name === 'src') this.src = ''; }
    pause() { this.pauses++; this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    load() { this.loads++; }
    dispatch(name) { return this.listeners.get(name)?.(); }
  }
  const videos = [], images = [];
  globalThis.document = { createElement(name) { if (name === 'canvas') return createCanvas(1, 1); const node = new MediaNode(); videos.push(node); return node; } };
  globalThis.Image = class extends MediaNode { constructor() { super(); images.push(this); } };
  const fileTask = (path, type = '') => {
    const file = { children: [], getAttribute: name => name === 'FILE_PTAH' ? path : null };
    const t = task({}, { kind: 'File', files: [file] });
    return { t, assets: new Map([[path, { name: path, path, url: `blob:test-${path}`, blob: new Blob(['test'], { type }) }]]) };
  };

  releaseRendererMedia();
  {
    const { t, assets } = fileTask('clip.mp4', 'video/mp4');
    const pending = renderTaskPages(t, { assets });
    const rejected = assert.rejects(pending, /项目已切换/);
    releaseRendererMedia(); await rejected;
    assert.equal(videos[0].pauses, 1); assert.equal(videos[0].loads, 1); assert.equal(videos[0].src, '');
    assert.equal(videos[0].listeners.size, 0);
    checks++; console.log('PASS releasing a project unloads video and cancels pending raster work');
  }
  {
    let decodedClosed = 0, bitmapClosed = 0, decoderClosed = 0;
    globalThis.ImageDecoder = class {
      constructor() { this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } }; }
      async decode() { return { image: { close() { decodedClosed++; } } }; }
      close() { decoderClosed++; }
    };
    globalThis.createImageBitmap = async () => { const bitmap = createCanvas(2, 2); bitmap.close = () => bitmapClosed++; return bitmap; };
    const { t, assets } = fileTask('animation.gif', 'image/gif');
    const pending = renderTaskPages(t, { assets });
    await images.at(-1).dispatch('load'); await pending;
    assert.equal(images.at(-1).src, '');
    releaseRendererMedia(); releaseRendererMedia();
    assert.equal(decodedClosed, 2); assert.equal(bitmapClosed, 2); assert.equal(decoderClosed, 1);
    checks++; console.log('PASS releasing decoded GIFs closes every bitmap and is idempotent');
  }
  {
    let decodedClosed = 0, bitmapClosed = 0, decoderClosed = 0;
    let frameCount = 1001, bitmapWidth = 2, bitmapHeight = 2;
    globalThis.ImageDecoder = class {
      constructor() { this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount } }; }
      async decode() { return { image: { close() { decodedClosed++; } } }; }
      close() { decoderClosed++; }
    };
    globalThis.createImageBitmap = async () => { const bitmap = createCanvas(2, 2); bitmap.width = bitmapWidth; bitmap.height = bitmapHeight; bitmap.close = () => bitmapClosed++; return bitmap; };
    const { t, assets } = fileTask('long-animation.gif', 'image/gif');
    const pending = renderTaskPages(t, { assets });
    await images.at(-1).dispatch('load'); await pending;
    assert.equal(decodedClosed, 1001);
    releaseRendererMedia(); assert.equal(bitmapClosed, 1001); assert.equal(decoderClosed, 1);
    checks++; console.log('PASS GIF preview decodes the complete animation beyond the former 1000-frame cutoff');

    frameCount = 36001;
    const excessive = fileTask('excessive.gif', 'image/gif');
    const tooMany = renderTaskPages(excessive.t, { assets: excessive.assets });
    const rejectedFrames = assert.rejects(tooMany, /36000/);
    await images.at(-1).dispatch('load'); await rejectedFrames;
    releaseRendererMedia();
    assert.equal(decodedClosed, 1001);
    checks++; console.log('PASS excessive GIFs fail explicitly rather than exporting or previewing a truncated cycle');

    frameCount = 2; bitmapWidth = 8192; bitmapHeight = 8193;
    const oversized = fileTask('oversized.gif', 'image/gif');
    // This test uses an inert bitmap descriptor, avoiding allocation of the rejected pixels.
    globalThis.createImageBitmap = async () => ({ width: bitmapWidth, height: bitmapHeight, close() { bitmapClosed++; } });
    const tooLarge = renderTaskPages(oversized.t, { assets: oversized.assets });
    const rejectedSize = assert.rejects(tooLarge, /256 MB/);
    await images.at(-1).dispatch('load'); await rejectedSize;
    releaseRendererMedia();
    assert.equal(decodedClosed, 1002); assert.equal(bitmapClosed, 1002); assert.equal(decoderClosed, 3);
    checks++; console.log('PASS GIF preview rejects oversized decoded pixels and releases partial resources');

    globalThis.ImageDecoder = undefined;
    const unsupported = fileTask('unsupported.gif', 'image/gif');
    const noDecoder = renderTaskPages(unsupported.t, { assets: unsupported.assets });
    const rejectedDecoder = assert.rejects(noDecoder, /无法完整解码 GIF 连续帧/);
    await images.at(-1).dispatch('load'); await rejectedDecoder;
    releaseRendererMedia();
    checks++; console.log('PASS unsupported GIF decoding reports the incompatibility instead of changing preview playback timing');

    const missingSource = fileTask('url-only.gif', 'image/gif');
    delete missingSource.assets.get('url-only.gif').blob;
    const urlOnly = renderTaskPages(missingSource.t, { assets: missingSource.assets });
    const rejectedSource = assert.rejects(urlOnly, /GIF 素材缺少原始文件/);
    await images.at(-1).dispatch('load'); await rejectedSource;
    assert.equal(images.at(-1).src, ''); releaseRendererMedia();
    checks++; console.log('PASS GIF assets without original bytes fail explicitly and release the native image source');
  }
  {
    let finishBitmap, signalBitmap, lateBitmapClosed = 0;
    const bitmapStarted = new Promise(resolve => { signalBitmap = resolve; });
    globalThis.ImageDecoder = class {
      constructor() { this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 1 } }; }
      async decode() { return { image: { close() {} } }; }
      close() {}
    };
    globalThis.createImageBitmap = () => { signalBitmap(); return new Promise(resolve => { finishBitmap = resolve; }); };
    const { t, assets } = fileTask('inflight.gif', 'image/gif');
    const pending = renderTaskPages(t, { assets });
    const load = images.at(-1).dispatch('load');
    await bitmapStarted;
    const rejected = assert.rejects(pending, /项目已切换/);
    releaseRendererMedia(); await rejected;
    const bitmap = createCanvas(2, 2); bitmap.close = () => lateBitmapClosed++;
    finishBitmap(bitmap); await load;
    assert.equal(lateBitmapClosed, 1);
    checks++; console.log('PASS a GIF bitmap completing after disposal is immediately closed');
  }
}

console.log(`${checks} iCreate rendering checks passed.`);
