import assert from 'node:assert/strict';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { EditorSession } from './model.js';
import { createServerProjectClient, serverStudioLocation } from './serverProjectClient.js';
import { saveProject, loadProject, reserveProjectServer, acknowledgeProjectServer, importProjectPackage, releaseAssets } from './storage.js';

globalThis.DOMParser = DOMParser; globalThis.XMLSerializer = XMLSerializer;
globalThis.localStorage = { getItem: () => 'zh-CN' };
let checks = 0;
async function test(name, action) { await action(); checks++; console.log('PASS ' + name); }
const session = new EditorSession(); session.addTask('File').addFile('素材.png');
const assets = new Map([['asset', { id: 'asset', name: '素材.png', path: '素材.png', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) }]]);
const document = session.project.toJson();
let packageBlob;
let packageMetadata;
const digest = async blob => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('');
await test('server save sends the complete editable snapshot and original media with an explicit expected version', async () => {
  const client = createServerProjectClient({ async put(path, form, options) {
    assert.equal(path, '/studio/projects/server-id'); assert.equal(form.get('expectedVersion'), '7');
    assert.equal(form.get('name'), '客户节目'); assert.equal(options.headers['Content-Type'], undefined);
    assert.equal(form.get('screenCount'), '1'); assert.equal(form.get('frameCount'), '1'); assert.equal(form.get('taskCount'), '1');
    packageBlob = form.get('package');
    const loaded = await importProjectPackage(packageBlob);
    assert.equal(loaded.name, '客户节目'); assert.deepEqual(loaded.project.toJson(), { ...document });
    assert.deepEqual(new Uint8Array(await [...loaded.assets.values()][0].blob.arrayBuffer()), new Uint8Array([1, 2, 3]));
    releaseAssets(loaded.assets);
    packageMetadata = { id: 'server-id', version: 8, size: packageBlob.size, sha256: await digest(packageBlob) };
    return { data: { data: packageMetadata } };
  } });
  const result = await client.save({ id: 'server-id', expectedVersion: 7, name: '客户节目', document, assets });
  assert.equal(result.version, 8); assert.equal(result.id, 'server-id'); assert.equal(result.sha256, await digest(packageBlob));
});

await test('API proxy outage is actionable in both locales and never retries or changes the project', async () => {
  const before = JSON.stringify(document);
  for (const language of ['zh-CN', 'en-US']) {
    globalThis.localStorage = { getItem: () => language };
    let calls = 0;
    const client = createServerProjectClient({ async put() {
      calls++;
      throw { message: 'Request failed with status code 500', response: { status: 503, data: { errorCode: 'API_UNAVAILABLE' } } };
    } });
    await assert.rejects(() => client.save({ id: 'a', expectedVersion: 0, name: 'A', document, assets }),
      error => error.code === 'API_UNAVAILABLE' && (language === 'zh-CN' ? /启动后端服务/.test(error.message) : /Start the backend service/.test(error.message)));
    assert.equal(calls, 1); assert.equal(JSON.stringify(document), before);
  }
  globalThis.localStorage = { getItem: () => 'zh-CN' };
});

await test('backup rejection is actionable in both locales and preserves the project without repeating a write', async () => {
  const before = JSON.stringify(document);
  for (const language of ['zh-CN', 'en-US']) {
    globalThis.localStorage = { getItem: () => language };
    let calls = 0;
    const rejected = async () => { calls++; throw { response: { status: 503, data: { errorCode: 'STUDIO_OBJECT_COPY_UNCONFIRMED' } } }; };
    const client = createServerProjectClient({ put: rejected, delete: rejected, post: rejected });
    for (const action of [
      () => client.save({ id: 'a', expectedVersion: 2, name: 'A', document, assets }),
      () => client.remove('a', 2),
      () => client.restore('a', 2, 1),
    ]) {
      await assert.rejects(action, error => error.code === 'STUDIO_OBJECT_COPY_UNCONFIRMED' &&
        (language === 'zh-CN' ? /备份.*管理员/.test(error.message) : /backup.*administrator/.test(error.message)));
    }
    assert.equal(calls, 3); assert.equal(JSON.stringify(document), before);
  }
  globalThis.localStorage = { getItem: () => 'zh-CN' };
});

await test('an interrupted proxy response keeps the save outcome unconfirmed in both locales without retry', async () => {
  const before = JSON.stringify(document);
  for (const language of ['zh-CN', 'en-US']) {
    globalThis.localStorage = { getItem: () => language }; let calls = 0;
    const client = createServerProjectClient({ async put() { calls++; throw { response: { status: 502, data: { errorCode: 'API_RESPONSE_UNCONFIRMED' } } }; } });
    await assert.rejects(() => client.save({ id: 'a', expectedVersion: 0, name: 'A', document, assets }),
      error => error.code === 'API_RESPONSE_UNCONFIRMED' && (language === 'zh-CN' ? /核对版本历史/.test(error.message) : /revision history/.test(error.message)));
    assert.equal(calls, 1); assert.equal(JSON.stringify(document), before);
  }
  globalThis.localStorage = { getItem: () => 'zh-CN' };
});

await test('a concurrent-version conflict is explicit and does not alter the editor snapshot', async () => {
  const before = JSON.stringify(document);
  const client = createServerProjectClient({ async put() { throw { response: { status: 409 } }; } });
  await assert.rejects(() => client.save({ id: 'a', expectedVersion: 2, name: 'A', document, assets }), /其他人修改/);
  assert.equal(JSON.stringify(document), before);
});

await test('unconfirmed save/delete/restore results explain revision verification in both locales without retrying or replacing the editor', async () => {
  const before = JSON.stringify(document);
  for (const language of ['zh-CN', 'en-US']) {
    globalThis.localStorage = { getItem: () => language };
    let calls = 0;
    const uncertain = async () => { calls++; throw { response: { status: 503, data: { errorCode: 'STUDIO_COMMIT_UNCONFIRMED' } } }; };
    const client = createServerProjectClient({ put: uncertain, delete: uncertain, post: uncertain });
    for (const action of [
      () => client.save({ id: 'a', expectedVersion: 2, name: 'A', document, assets }),
      () => client.remove('a', 2),
      () => client.restore('a', 2),
      () => client.restore('a', 2, 1),
    ]) {
      const previous = calls;
      await assert.rejects(action, error => error.code === 'STUDIO_COMMIT_UNCONFIRMED' &&
        (language === 'zh-CN' ? /核对版本历史/.test(error.message) : /revision history/.test(error.message)));
      assert.equal(calls, previous + 1);
      assert.equal(JSON.stringify(document), before);
    }
  }
  globalThis.localStorage = { getItem: () => 'zh-CN' };
});

await test('download binds the package to metadata and refuses a changed head during download', async () => {
  const client = createServerProjectClient({ async get(path) {
    if (!path.endsWith('/package')) return { data: { data: { ...packageMetadata, id: 'a' } } };
    return { data: packageBlob, headers: { 'x-studio-sha256': packageMetadata.sha256.toUpperCase(), 'x-studio-version': '8' } };
  } });
  const loaded = await client.load('a'); assert.equal(loaded.metadata.version, 8); assert.equal(loaded.assets.size, 1); releaseAssets(loaded.assets);
  const changed = createServerProjectClient({ async get(path) { return path.endsWith('/package') ? { data: packageBlob, headers: { 'x-studio-sha256': '0'.repeat(64), 'x-studio-version': '8' } } : { data: { data: { ...packageMetadata, id: 'a' } } }; } });
  await assert.rejects(() => changed.load('a'), /下载期间发生变化/);
});

await test('corrupted package bytes are rejected even when advertised size and checksum headers are unchanged', async () => {
  const client = createServerProjectClient({ async get(path) {
    if (!path.endsWith('/package')) return { data: { data: { ...packageMetadata, id: 'a' } } };
    return { data: new Blob(['X'.repeat(packageMetadata.size)]), headers: { 'x-studio-sha256': packageMetadata.sha256, 'x-studio-version': '8' } };
  } });
  await assert.rejects(() => client.load('a'), /工程包校验失败/);
});

await test('a malformed successful save response is unconfirmed rather than acknowledged as a durable version', async () => {
  const client = createServerProjectClient({ async put() { return { data: { data: { ...packageMetadata, id: 'another-project' } } }; } });
  await assert.rejects(() => client.save({ id: 'a', expectedVersion: 7, name: 'A', document, assets }), /未通过完整性验证/);
});

await test('delete and both restore operations pass CAS versions and server entry IDs are URL encoded', async () => {
  const calls = [];
  const client = createServerProjectClient({
    async delete(path, options) { calls.push([path, options.params.expectedVersion]); },
    async post(path, body, options) { calls.push([path, options.params.expectedVersion]); return { data: { data: { version: 11 } } }; }
  });
  await client.remove('a', 8); await client.restore('a', 9); await client.restore('a', 10, 2);
  assert.deepEqual(calls, [['/studio/projects/a', 8], ['/studio/projects/a/restore', 9], ['/studio/projects/a/revisions/2/restore', 10]]);
  assert.equal(new URLSearchParams(serverStudioLocation('中文/?#', true).split('?')[1]).get('serverProjectId'), '中文/?#');
});

// Request-level adapter with serial transaction scheduling, not a replacement
// for a real browser's IndexedDB implementation.
const records = new Map(); let queue = Promise.resolve();
const db = { transaction() {
  const prior = queue; let release, pending = 0, finished = false;
  queue = new Promise(resolve => { release = resolve; });
  const tx = { abort() { finished = true; release(); tx.onabort?.(); }, objectStore() {
    const request = action => {
      pending++; const result = {};
      prior.then(() => queueMicrotask(() => {
        if (finished) return;
        result.result = action(); result.onsuccess?.(); pending--;
        queueMicrotask(() => { if (!pending && !finished) { finished = true; tx.oncomplete?.(); release(); } });
      }));
      return result;
    };
    return { get: id => request(() => structuredClone(records.get(id))), put: record => request(() => { records.set(record.id, structuredClone(record)); return record.id; }) };
  } }; return tx;
} };
globalThis.indexedDB = { open() { const request = {}; queueMicrotask(() => { request.result = db; request.onsuccess?.(); }); return request; } };

await test('concurrent tabs reserve one remote identity and acknowledgements never rewrite a newer local document', async () => {
  const first = await saveProject({ id: 'local', name: 'A', document, assets });
  const [one, two] = await Promise.all([reserveProjectServer('local', 'tenant', 'remote-1'), reserveProjectServer('local', 'tenant', 'remote-2')]);
  assert.equal(one.id, two.id);
  const edited = new EditorSession(); edited.addTask('Text').rtf = '未上传的新编辑';
  const second = await saveProject({ id: 'local', name: 'B', project: edited.project, assets });
  await acknowledgeProjectServer('local', 'tenant', { id: one.id, version: 4 }, first.saveToken);
  const loaded = await loadProject('local');
  assert.equal(loaded.name, 'B'); assert.equal(loaded.project.screens[0].frames[0].tasks[0].rtf, '未上传的新编辑');
  assert.notEqual(loaded.saveToken, loaded.serverBindings.tenant.syncedSaveToken); assert.equal(loaded.saveToken, second.saveToken);
  releaseAssets(loaded.assets);
  await acknowledgeProjectServer('local', 'tenant', { id: one.id, version: 3 }, second.saveToken);
  assert.equal(records.get('local').serverBindings.tenant.version, 4);
});

await test('remote bindings are tenant scoped and cannot leak through native project package exports', async () => {
  await reserveProjectServer('local', 'tenant-b', 'remote-b');
  const loaded = await loadProject('local');
  assert.equal(loaded.serverBindings['tenant-b'].id, 'remote-b'); assert.notEqual(loaded.serverBindings.tenant.id, loaded.serverBindings['tenant-b'].id);
  assert.ok(!JSON.stringify(loaded.project.toJson()).includes('remote-b'));
  releaseAssets(loaded.assets);
});
await test('current access failures from every cloud operation preserve edits and media and never publish success or retry', async () => {
  const before = JSON.stringify(document), media = [...assets.entries()];
  const originalWindow = globalThis.window; let changes = 0;
  globalThis.window = new EventTarget(); window.addEventListener('xstudio:projects-changed', () => changes++);
  try {
    for (const language of ['zh-CN', 'en-US']) {
      globalThis.localStorage = { getItem: () => language };
      for (const [status, code] of [[403, 'CONTENT_ACCESS_CHANGED'], [503, 'CONTENT_ACCESS_UNAVAILABLE']]) {
        let requests = 0;
        const refuse = async () => { requests++; throw { response: { status, data: { errorCode: code } } }; };
        const client = createServerProjectClient({ get: refuse, put: refuse, delete: refuse, post: refuse });
        for (const operation of [() => client.list(), () => client.load('a'), () => client.revisions('a'),
          () => client.save({ id: 'a', expectedVersion: 2, name: 'A', document, assets }),
          () => client.remove('a', 2), () => client.restore('a', 2), () => client.restore('a', 2, 1)]) {
          const previous = requests;
          await assert.rejects(operation, error => error.code === code && (language === 'zh-CN' ? /核对/.test(error.message) : /check/.test(error.message)));
          assert.equal(requests, previous + 1);
        }
      }
    }
    assert.equal(changes, 0); assert.equal(JSON.stringify(document), before); assert.deepEqual([...assets.entries()], media);
  } finally { globalThis.window = originalWindow; globalThis.localStorage = { getItem: () => 'zh-CN' }; }
});
await test('a late private-error response is superseded by an account change rather than shown under a replacement identity', async () => {
  let current = true;
  const auth = {};
  const refuse = async () => { current = false; throw { response: { status: 403, data: { errorCode: 'CONTENT_ACCESS_CHANGED' } } }; };
  const client = createServerProjectClient({ get: refuse }, { captureAuth: () => auth, assertAuth: () => {
    if (!current) throw Object.assign(new Error('identity changed'), { code: 'STUDIO_AUTH_CHANGED' });
  } });
  await assert.rejects(() => client.list(), { code: 'STUDIO_AUTH_CHANGED' });
});
console.log(`${checks} XStudio server persistence checks passed.`);
