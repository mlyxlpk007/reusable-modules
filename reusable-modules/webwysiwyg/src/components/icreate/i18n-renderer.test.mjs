import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { EditorSession } from './model.js';
import { plainTextToRtf } from './rtf.js';
import { getLanguage, tr } from './i18n.js';
import { dynamicText, renderTaskPages, releaseRendererMedia } from './renderer.js';
import { encodeBmp24, inspectPlaybackExport, exportPlaybackPackage, videoSampleTimes } from './exporter.js';

globalThis.DOMParser = DOMParser; globalThis.XMLSerializer = XMLSerializer;
const savedStorage = globalThis.localStorage, storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const language = value => { storage.set('app_language', value); assert.equal(getLanguage(), value); };
let checks = 0;
async function test(name, action) { await action(); checks++; console.log(`PASS ${name}`); }

function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), entries = new Map(); let position = 0;
  while (view.getUint32(position, true) === 0x04034b50) {
    const length = view.getUint32(position + 18, true), names = view.getUint16(position + 26, true), extra = view.getUint16(position + 28, true);
    const start = position + 30 + names + extra, name = new TextDecoder().decode(bytes.slice(position + 30, position + 30 + names));
    entries.set(name, bytes.slice(start, start + length)); position = start + length;
  }
  return entries;
}

try {
  await test('render/export errors follow app_language and preserve names and paths as literal parameters', async () => {
    language('zh-CN');
    const session = new EditorSession(), file = session.addTask('File');
    session.frame.name = '颜色'; file.name = '屏幕'; file.addFile('保存.png');
    assert.throws(() => encodeBmp24({ width: 0, height: 0, data: [] }), /无效或过大/);
    assert.match(inspectPlaybackExport(session.screen, new Map()).join('\n'), /颜色\/屏幕：缺少素材 保存.png/);
    language('en-US');
    assert.throws(() => encodeBmp24({ width: 0, height: 0, data: [] }), /bitmap is invalid or too large/);
    assert.throws(() => videoSampleTimes(0), /video duration is invalid/);
    assert.match(inspectPlaybackExport(session.screen, new Map()).join('\n'), /颜色\/屏幕: Missing media 保存.png/);
    await assert.rejects(exportPlaybackPackage(session.screen, new Map()), /Cannot export the complete program:\n颜色\/屏幕: Missing media 保存.png/);
    assert.equal(tr('解码素材'), 'Decode media'); assert.equal(tr('合成画面'), 'Compose frames');
  });

  if (!process.env.ICREATE_CANVAS_MODULE) {
    console.log('SKIP offscreen locale/export checks: set ICREATE_CANVAS_MODULE to the installed @napi-rs/canvas module.');
  } else {
    const { createCanvas } = createRequire(import.meta.url)(process.env.ICREATE_CANVAS_MODULE);
    const oldDocument = globalThis.document, oldImage = globalThis.Image, oldDecoder = globalThis.ImageDecoder, oldBitmap = globalThis.createImageBitmap;
    globalThis.document = { createElement(name) { assert.equal(name, 'canvas'); return createCanvas(1, 1); } };
    try {
      await test('cached media errors change language without reloading media or translating filenames', async () => {
        releaseRendererMedia(); let loads = 0;
        class FailingImage extends EventTarget {
          set src(value) { this.source = value; loads++; queueMicrotask(() => this.dispatchEvent(new Event('error'))); }
          removeAttribute(name) { if (name === 'src') this.source = ''; }
        }
        globalThis.Image = FailingImage;
        const task = new EditorSession().addTask('File'); task.addFile('保存.png');
        const assets = new Map([['保存.png', { name: '保存.png', url: 'blob:locale-image', blob: new Blob(['bad'], { type: 'image/png' }) }]]);
        language('zh-CN'); await assert.rejects(renderTaskPages(task, { assets }), /浏览器无法解码素材：保存.png/);
        language('en-US'); await assert.rejects(renderTaskPages(task, { assets }), /browser cannot decode media: 保存.png/);
        assert.equal(loads, 1); releaseRendererMedia();

        class GifImage extends EventTarget {
          set src(value) { this.source = value; loads++; queueMicrotask(() => this.dispatchEvent(new Event('load'))); }
          removeAttribute(name) { if (name === 'src') this.source = ''; }
        }
        globalThis.Image = GifImage; globalThis.ImageDecoder = undefined;
        const gif = new EditorSession().addTask('File'); gif.addFile('颜色.gif');
        const gifAssets = new Map([['颜色.gif', { name: '颜色.gif', url: 'blob:locale-gif', blob: new Blob(['gif'], { type: 'image/gif' }) }]]);
        language('zh-CN'); await assert.rejects(renderTaskPages(gif, { assets: gifAssets }), /无法按 XStudio 帧率解码 GIF：颜色.gif。此浏览器无法完整解码/);
        language('en-US'); await assert.rejects(renderTaskPages(gif, { assets: gifAssets }), /Cannot decode GIF at the XStudio frame rate: 颜色.gif. This browser cannot decode every GIF frame/);
        assert.equal(loads, 2); releaseRendererMedia();
      });

      await test('all eight content types export identical JSON/resources/media across UI locales while reports and progress translate', async () => {
        language('zh-CN'); releaseRendererMedia();
        const session = new EditorSession(); session.screen.width = 80; session.screen.height = 40; session.frame.name = '颜色';
        const date = session.addTask('DateTime'); date.set('clock', 'InputWord', '日期：'); date.set('clock', 'bWeek', 1);
        const timer = session.addTask('Timer'); timer.set('TimeEffect', 'strInputWord', '还剩：'); timer.set('TimeEffect', 'Target', '2030-01-01T00:00:00Z');
        const sensor = session.addTask('Sensor'); sensor.set('TandH', 'Temperature', '温度:');
        const weather = session.addTask('Weather'); weather.set('Weather', 'Description', '晴，中文保持');
        const text = session.addTask('Text'); text.rtf = plainTextToRtf('文字 {bytes}', { size: 13 });
        text.set('FillEffect', 'strFillType', 'VIDEOFILL'); text.set('FillEffect', 'fileName', '填充.gif');
        const art = session.addTask('WordArt'); art.setValue('WORDART/ART_TEXT', plainTextToRtf('艺术字', { size: 14 }));
        const table = session.addTask('Table'), row = table.data.ownerDocument.createElement('Row'), cell = table.data.ownerDocument.createElement('Cell');
        cell.textContent = '表格内容'; row.appendChild(cell); table.node('TableData').appendChild(row);
        const file = session.addTask('File'); file.name = '屏幕'; file.addFile('保存.mp4'); file.addFile('填充.gif');
        const assets = new Map([
          ['填充.gif', { name: '填充.gif', type: 'image/gif', blob: new Blob(['gif source']) }],
          ['保存.mp4', { name: '保存.mp4', type: 'video/mp4', blob: new Blob(['unchanged video bytes']) }]
        ]);
        const textures = ['#ff3412', '#1267ff'].map(color => { const image = createCanvas(80, 40); image.getContext('2d').fillStyle = color; image.getContext('2d').fillRect(0, 0, 80, 40); image.close = () => {}; image.displayWidth = 80; image.displayHeight = 40; return image; });
        class Decoder {
          static async isTypeSupported() { return true; }
          constructor() { this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } }; }
          async decode({ frameIndex }) { return { image: textures[frameIndex] }; }
          close() {}
        }
        globalThis.ImageDecoder = Decoder;
        globalThis.createImageBitmap = async source => { const image = createCanvas(source.width, source.height); image.getContext('2d').drawImage(source, 0, 0); image.close = () => {}; return image; };
        const now = new Date(2026, 10, 4, 13, 5, 9), contents = [date, timer, sensor, weather].map(task => dynamicText(task, now));
        const zhProgress = [], enProgress = [];
        const zh = await exportPlaybackPackage(session.screen, assets, { onProgress: item => zhProgress.push(item) });
        language('en-US');
        const en = await exportPlaybackPackage(session.screen, assets, { onProgress: item => enProgress.push(item) });
        assert.deepEqual([date, timer, sensor, weather].map(task => dynamicText(task, now)), contents);
        const zhFiles = zipEntries(new Uint8Array(await zh.blob.arrayBuffer())), enFiles = zipEntries(new Uint8Array(await en.blob.arrayBuffer()));
        assert.deepEqual([...zhFiles.keys()], [...enFiles.keys()]);
        for (const [name, bytes] of zhFiles) if (name !== 'export-report.txt') assert.deepEqual(bytes, enFiles.get(name), `${name} changed with UI language`);
        const zhReport = new TextDecoder().decode(zhFiles.get('export-report.txt')), enReport = new TextDecoder().decode(enFiles.get('export-report.txt'));
        assert.match(zhReport, /^XStudio 离线播放包/); assert.match(zhReport, /资源字节：/);
        assert.match(enReport, /^XStudio offline playback package/); assert.match(enReport, /Resource bytes: /);
        assert.ok(en.warnings.some(message => message.startsWith('颜色/屏幕: The original video')));
        assert.ok(!en.warnings.some(message => message.includes('尚未确定')));
        assert.ok(zhProgress.length > 0); assert.equal(zhProgress[0].stageLabel, '合成画面');
        assert.equal(enProgress[0].stageLabel, 'Compose frames'); assert.equal(enProgress[0].stage, zhProgress[0].stage);
        assert.equal(enProgress[0].file, text.name);
      });
    } finally {
      releaseRendererMedia(); globalThis.document = oldDocument; globalThis.Image = oldImage;
      globalThis.ImageDecoder = oldDecoder; globalThis.createImageBitmap = oldBitmap;
    }
  }
} finally { globalThis.localStorage = savedStorage; }

console.log(`${checks} renderer/export locale checks passed.`);
