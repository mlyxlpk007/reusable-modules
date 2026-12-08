import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { EditorSession, LedProject, ProgramTask, kindLabels } from './model.js';
import { createMediaAsset, exportProjectJson, exportProjectPackage, importProjectPackage, listProjects } from './storage.js';
import { decodeDocumentJson } from './documentJson.js';
import { dynamicFontSpec, dynamicGlyphCharacters, buildDynamicGlyphAtlas, clearDynamicGlyphCache, dynamicGlyphCacheStats } from './dynamicGlyphs.js';
import { modelEnglish } from './locales/model.js';
import { tr } from './i18n.js';

globalThis.DOMParser = DOMParser; globalThis.XMLSerializer = XMLSerializer;
let language = 'zh-CN';
globalThis.localStorage = { getItem(key) { return key === 'app_language' ? language : null; } };
let checks = 0;
async function test(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }
const errorEquals = message => error => error instanceof Error && error.message === message;
const languages = ['zh-CN', 'en-US'];

await test('every model/storage/codec/glyph error template has an English translation with matching named parameters', async () => {
  const found = new Set();
  for (const name of ['model.js', 'storage.js', 'documentJson.js', 'dynamicGlyphs.js']) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    for (const [, method, template] of source.matchAll(/\b(tr|fail)\('([^'\n]*)'/g)) found.add(method === 'fail' ? `工程 JSON 数据无效：${template}` : template);
  }
  assert.ok(found.size >= 70);
  for (const template of found) {
    assert.equal(typeof modelEnglish[template], 'string', template);
    const parameters = value => [...value.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map(match => match[1]).sort();
    assert.deepEqual(parameters(modelEnglish[template]), parameters(template), template);
  }
});

await test('model errors switch language while unsupported user content stays verbatim', () => {
  const kind = '保存 {kind} 😀';
  for (language of languages) {
    assert.throws(() => ProgramTask.create(kind), errorEquals(language === 'en-US' ? `Unsupported content type: ${kind}` : `不支持的内容类型：${kind}`));
    const session = new EditorSession();
    assert.throws(() => session.removeScreen(), errorEquals(language === 'en-US' ? 'The project must contain at least one screen.' : '项目至少保留一个屏幕。'));
    assert.throws(() => new LedProject(new DOMParser().parseFromString('<Other/>', 'application/xml')), errorEquals(language === 'en-US' ? 'Invalid project structure: the LedDoc root node is missing.' : '工程结构无效：缺少 LedDoc 根节点。'));
  }
});

await test('JSON/media validation is bilingual and never translates or interpolates the supplied asset name', async () => {
  const name = '选择素材 {name} C:\\中文目录\\广告😀.png', project = LedProject.create();
  for (language of languages) {
    await assert.rejects(() => importProjectPackage('{invalid'), errorEquals(language === 'en-US' ? 'This file is not valid XStudio project JSON.' : '文件不是有效的 XStudio 工程 JSON。'));
    await assert.rejects(() => exportProjectPackage(project, new Map([['asset', { name }]])), errorEquals(language === 'en-US' ? `Media ${name} has no original file to save. Import it again.` : `素材 ${name} 没有可保存的原始文件，请重新导入。`));
    assert.throws(() => createMediaAsset(null), errorEquals(language === 'en-US' ? 'Choose a valid media file.' : '请选择有效素材文件。'));
    const badMedia = { format: 'xstudio.project', version: 1, document: project.toJson(), assets: [{ id: 'a', name, path: name, base64: 'a' }] };
    await assert.rejects(() => importProjectPackage(JSON.stringify(badMedia)), errorEquals(language === 'en-US' ? 'The project package contains invalid media encoding.' : '项目包素材编码错误。'));
  }
});

await test('IndexedDB errors localize their explanation and preserve native error details', async () => {
  const detail = '选择素材 {error} /客户/广告.xstudio';
  try {
    for (language of languages) {
      globalThis.indexedDB = { open() {
        const request = { error: { message: detail } };
        queueMicrotask(() => request.onerror()); return request;
      } };
      await assert.rejects(() => listProjects(), errorEquals(language === 'en-US' ? `Cannot open the local project library: ${detail}` : `无法打开本地项目库：${detail}`));
    }
  } finally { delete globalThis.indexedDB; }
});

await test('codec errors are wrapped once in either language with namespace/limit fields preserved', () => {
  let retained;
  for (language of languages) {
    const prefix = '选择素材';
    assert.throws(() => decodeDocumentJson({ v: 1, s: [], d: [[`${prefix}:Node`, []]] }), error => {
      assert.equal(error.code, 'XSTUDIO_DOCUMENT_JSON');
      assert.equal(error.message, language === 'en-US' ? `Invalid project JSON data: Namespace ${prefix} is not declared.` : `工程 JSON 数据无效：命名空间 ${prefix} 未声明。`);
      retained = error;
      return true;
    });
    assert.throws(() => decodeDocumentJson({ v: 99 }), errorEquals(language === 'en-US' ? 'Invalid project JSON data: This document encoding version is not supported.' : '工程 JSON 数据无效：不支持的文档编码版本。'));
    assert.throws(() => decodeDocumentJson({ v: 1 }, { limits: { maxDepth: 0 } }), errorEquals(language === 'en-US' ? 'Invalid project JSON limit: maxDepth.' : '工程 JSON 限制 maxDepth 无效。'));
    assert.throws(() => dynamicFontSpec({ kind: '文字 {kind}' }), errorEquals(language === 'en-US' ? 'Content type 文字 {kind} does not use dynamic glyphs.' : '内容类型 文字 {kind} 不使用动态字形。'));
  }
  language = 'zh-CN'; assert.equal(tr(retained.message), '工程 JSON 数据无效：命名空间 选择素材 未声明。');
});

await test('UI language leaves default names, structural JSON, RTF, font fields and weekday glyphs unchanged', async () => {
  const create = () => {
    const session = new EditorSession();
    const clock = session.addTask('DateTime'); clock.name = '选择素材';
    clock.set('clock/dateFont', 'FaceName', '自定义中文字体'); clock.set('clock', 'dateColor', 0xd17f31);
    const text = session.addTask('Text'); text.rtf = '{\\rtf1\\ansi 保存 {name} 星期一}';
    return { session, clock };
  };
  const samples = [];
  for (language of languages) {
    const { session, clock } = create(), project = session.project;
    samples.push({
      project: JSON.stringify(project.toJson()), xml: project.toXml(), name: project.name,
      labels: JSON.stringify(kindLabels), spec: dynamicFontSpec(clock), alphabet: dynamicGlyphCharacters(clock, '保存星期一😀'),
      standalone: await exportProjectJson(project).text(), package: await (await exportProjectPackage(project, [])).text()
    });
  }
  assert.deepEqual(samples[0], samples[1]);
  assert.equal(samples[0].name, '未命名项目'); assert.equal(JSON.parse(samples[0].labels).DateTime, '日期时间');
  for (const character of '星期日一二三四五六') assert.ok(samples[0].alphabet.includes(character));
  assert.deepEqual(samples[0].spec.color, [49, 127, 209]);
});

if (process.env.ICREATE_CANVAS_MODULE) {
  const require = createRequire(import.meta.url), { createCanvas } = require(process.env.ICREATE_CANVAS_MODULE);
  await test('switching UI language preserves actual glyph pixels and reuses the existing raster cache', () => {
    const session = new EditorSession(), task = session.addTask('DateTime'), canvasFactory = (w, h) => createCanvas(w, h);
    globalThis.document = { createElement() { return createCanvas(1, 1); } };
    clearDynamicGlyphCache();
    language = 'zh-CN'; const zh = buildDynamicGlyphAtlas(task, { text: '星期一 😀', canvasFactory }), count = dynamicGlyphCacheStats().rasterized;
    language = 'en-US'; const en = buildDynamicGlyphAtlas(task, { text: '星期一 😀', canvasFactory });
    assert.equal(dynamicGlyphCacheStats().rasterized, count); assert.equal(en.font, zh.font); assert.deepEqual(en.weekdays, zh.weekdays);
    assert.equal(en.glyphs.length, zh.glyphs.length);
    for (let i = 0; i < en.glyphs.length; i++) {
      assert.equal(en.glyphs[i].canvas, zh.glyphs[i].canvas);
      const pixels = glyph => glyph.canvas.getContext('2d').getImageData(0, 0, glyph.canvas.width, glyph.canvas.height).data;
      assert.deepEqual(pixels(en.glyphs[i]), pixels(zh.glyphs[i]));
    }
  });
} else console.log('SKIP native glyph pixel check: set ICREATE_CANVAS_MODULE to @napi-rs/canvas.');

language = 'zh-CN';
console.log(`XStudio model i18n: ${checks} checks passed.`);
