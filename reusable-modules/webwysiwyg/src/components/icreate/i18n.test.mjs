import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';
import { getLanguage, tr, labelDictionary } from './i18n.js';
import { kindLabels } from './model.js';

const values = new Map();
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
let checks = 0;
function test(name, action) { action(); checks++; console.log(`PASS ${name}`); }

test('Studio follows the platform locale and ignores the retired independent preference', () => {
  values.set('icreate_web_language', 'en-US');
  assert.equal(getLanguage(), 'zh-CN'); assert.equal(tr('保存'), '保存');
  values.set('app_language', 'en-US'); assert.equal(getLanguage(), 'en-US'); assert.equal(tr('保存'), 'Save');
  values.set('app_language', 'zh-CN'); assert.equal(tr('Save'), '保存');
});

test('interpolation preserves literal user data, zero and unknown parameters', () => {
  values.set('app_language', 'en-US');
  const params = Object.freeze({ name: '保存 Save {count} $& 😀' });
  assert.equal(tr('删除 {name}', params), 'Delete 保存 Save {count} $& 😀');
  assert.equal(tr('已导入 {count} 个素材', { count: 0 }), 'Assets imported: 0');
  assert.equal(tr('已导入 {count} 个素材'), 'Assets imported: {count}');
  assert.deepEqual(params, { name: '保存 Save {count} $& 😀' });
  const data = { name: 'Save' }; assert.equal(tr(data), data);
});

test('retained dynamic status and error messages can change locale without retranslating their parameters', () => {
  values.set('app_language', 'en-US');
  const status = tr('已导入 {count} 个素材', { count: 3 });
  const deletion = tr('删除项目“{name}”？请先导出需要保留的项目。', { name: 'Save 删除😀' });
  values.set('app_language', 'zh-CN');
  assert.equal(tr(status), '已导入 3 个素材');
  assert.equal(tr(deletion), '删除项目“Save 删除😀”？请先导出需要保留的项目。');
  values.set('app_language', 'en-US'); assert.equal(tr(tr(status)), 'Assets imported: 3');
});

test('all locale entries retain identical named placeholders', () => {
  for (const label of Object.values(kindLabels)) assert.ok(Object.hasOwn(labelDictionary, label), label);
  for (const [source, target] of Object.entries(labelDictionary)) {
    assert.equal(typeof target, 'string'); assert.ok(target.length > 0, source);
    assert.deepEqual((source.match(/\{\w+\}/g) || []).sort(), (target.match(/\{\w+\}/g) || []).sort(), source);
  }
});

const traverse = traverseModule.default || traverseModule;
const modules = ['Canvas.jsx', 'Dialogs.jsx', 'Inspector.jsx', 'WorkspaceMedia.jsx', 'projectCatalog.js', 'serverProjectClient.js', 'authSession.js', 'storage.js', 'model.js', 'documentJson.js', 'dynamicGlyphs.js', 'renderer.js', 'exporter.js'];
modules.push('../../pages/ICreateEditor.jsx');
const missing = [];
for (const file of modules) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const check = label => {
    if (label?.type === 'StringLiteral' && /\p{Script=Han}/u.test(label.value) && !Object.hasOwn(labelDictionary, label.value)) missing.push(`${file}:${label.loc.start.line} ${label.value}`);
    if (label?.type === 'ConditionalExpression') { check(label.consequent); check(label.alternate); }
  };
  traverse(ast, {
    CallExpression(path) { if (path.node.callee.name === 'tr') check(path.node.arguments[0]); },
    JSXAttribute(path) { if (path.node.name.name === 'label' && path.parent.name?.name === 'Menu') check(path.node.value); }
  });
}
test('every explicitly translated Studio message has an English dictionary entry', () => { assert.deepEqual(missing, []); });

console.log(`${checks} Studio locale checks passed (${Object.keys(labelDictionary).length} entries).`);
