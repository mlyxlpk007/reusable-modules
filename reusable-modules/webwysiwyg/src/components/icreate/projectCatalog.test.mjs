import assert from 'node:assert/strict';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

globalThis.DOMParser = DOMParser; globalThis.XMLSerializer = XMLSerializer;
const preferences = new Map();
globalThis.localStorage = { getItem: key => preferences.get(key) ?? null };
const tab = new EventTarget(), signals = [];
tab.localStorage = { setItem: (key, value) => signals.push({ key, value }) };
globalThis.window = tab;

const { EditorSession } = await import('./model.js');
const { listStudioPrograms, studioProgramLocation, studioEntryRequest, loadStudioEntry } = await import('./projectCatalog.js');
const { AUTOSAVE_ID, isRecoveryProjectId, publishProjectChange, subscribeProjectChanges } = await import('./projectEvents.js');
const { saveProject, loadProject, deleteProject, renameProject, releaseAssets } = await import('./storage.js');

let checks = 0;
async function test(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }

// Request-level IndexedDB adapter: request success and transaction commit are
// separate phases. Writes remain staged until commit, allowing notification
// ordering and failed-commit behavior to be checked without a browser.
const records = new Map(), operations = [], pendingCommits = [];
const databaseState = { pauseWrites: false, failNextCommit: false };
const fakeDb = { close() {}, transaction(storeName, mode) {
  assert.equal(storeName, 'projects');
  let pending = 0, finished = false, completionQueued = false;
  const mutations = [];
  const tx = { abort() { tx.aborted = true; finished = true; tx.onabort?.(); }, objectStore() {
    const request = (operation, key, value) => {
      pending++; const result = {};
      queueMicrotask(() => {
        if (tx.aborted) return;
        operations.push({ phase: 'request', operation, key, mode });
        result.result = operation === 'getAll' ? structuredClone([...records.values()])
          : operation === 'get' ? structuredClone(records.get(key)) : operation === 'put' ? key : undefined;
        if (operation === 'put') mutations.push(() => records.set(key, structuredClone(value)));
        if (operation === 'delete') mutations.push(() => records.delete(key));
        result.onsuccess?.(); pending--;
        const complete = () => {
          if (finished || pending) return;
          finished = true;
          if (mode === 'readwrite' && databaseState.failNextCommit) {
            databaseState.failNextCommit = false;
            tx.error = { name: 'QuotaExceededError', message: 'test commit rejected' };
            operations.push({ phase: 'failed', operation, key, mode }); tx.onerror?.(); return;
          }
          for (const mutation of mutations) mutation();
          operations.push({ phase: 'commit', operation, key, mode }); tx.oncomplete?.();
        };
        queueMicrotask(() => {
          if (finished || pending || completionQueued) return;
          completionQueued = true;
          if (mode === 'readwrite' && databaseState.pauseWrites) pendingCommits.push(complete);
          else complete();
        });
      });
      return result;
    };
    return {
      get: key => request('get', key), getAll: () => request('getAll'),
      put: value => request('put', value.id, value), delete: key => request('delete', key)
    };
  } };
  return tx;
} };
globalThis.indexedDB = { open(name, version) {
  assert.equal(name, 'xflow-icreate-projects'); assert.equal(version, 1);
  const request = {}; queueMicrotask(() => { request.result = fakeDb; request.onsuccess?.(); }); return request;
} };

async function waitForStagedWrite() {
  for (let attempts = 0; attempts < 30; attempts++) {
    if (pendingCommits.length) return;
    await Promise.resolve();
  }
  assert.fail('Expected a staged IndexedDB write');
}
function storageEvent(key) {
  const event = new Event('storage'); Object.defineProperty(event, 'key', { value: key }); tab.dispatchEvent(event);
}
const recoveryIds = [AUTOSAVE_ID, 'icreate-autosave'];
const session = new EditorSession();
session.addTask('Text'); session.addFrame(); session.addTask('Table'); session.addScreen('第二屏', 64, 32); session.addTask('DateTime');
const project = session.project, document = project.toJson();
const assetBlob = new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' });
const oldSavedId = '已保存/节目?#& +%';
const existing = {
  id: oldSavedId, name: '既有客户节目', format: 'xstudio.project', version: 1, document,
  createdAt: '2026-10-01T01:00:00.000Z', updatedAt: '2026-10-02T02:00:00.000Z',
  screenCount: 2, frameCount: 3, taskCount: 3,
  assets: [{ id: 'media', name: '广告.png', path: '素材/广告.png', type: assetBlob.type, blob: assetBlob }]
};
records.set(existing.id, structuredClone(existing));
const unsupported = { id: 'old-xml', name: '必须保留的旧工程', xml: '<LedDoc/>', assets: [] };
records.set(unsupported.id, structuredClone(unsupported));
for (const id of recoveryIds) records.set(id, { ...structuredClone(existing), id, name: '自动恢复草稿' });

await test('existing supported projects appear with accurate metadata without rewriting records, while drafts and old XML stay hidden', async () => {
  const before = structuredClone(records), rows = await listStudioPrograms();
  assert.equal(rows.length, 1); const row = rows[0];
  assert.equal(row.id, oldSavedId); assert.equal(row.title, existing.name);
  assert.equal(row._editor, 'xstudio'); assert.equal(row._type, 'program'); assert.equal(row.source, 'xstudio-local');
  assert.equal(row.screenCount, 2); assert.equal(row.frameCount, 3); assert.equal(row.taskCount, 3); assert.equal(row.assetCount, 1);
  assert.equal(row.createdAt, existing.createdAt); assert.equal(row.updatedAt, existing.updatedAt);
  assert.equal(row.bytes, 3 + new TextEncoder().encode(JSON.stringify(document)).length);
  assert.ok(!Object.hasOwn(row, 'document')); assert.ok(!Object.hasOwn(row, 'assets'));
  assert.deepEqual(records, before); assert.equal(operations.filter(entry => entry.mode === 'readwrite').length, 0);
  await assert.rejects(() => loadProject('old-xml'), /原记录已保留/);
  assert.deepEqual(records.get('old-xml'), unsupported); assert.equal(signals.length, 0);
});

await test('Studio URLs preserve exact IDs, distinguish empty explicit IDs, and keep new/preview intent unambiguous', () => {
  for (const id of [oldSavedId, '', '客户 😀 /?projectId=wrong#preview&x=1']) {
    const url = new URL(studioProgramLocation(id, { preview: true }), 'https://test.invalid');
    assert.equal(url.pathname, '/content/studio'); assert.equal(url.hash, ''); assert.equal(url.searchParams.get('projectId'), id);
    assert.deepEqual(studioEntryRequest(url.search), { projectId: id, newProject: false, preview: true });
  }
  assert.equal(studioProgramLocation(null), '/content/studio');
  assert.deepEqual(studioEntryRequest(studioProgramLocation(null, { newProject: true, preview: true }).split('?')[1]), { projectId: null, newProject: true, preview: false });
  assert.deepEqual(studioEntryRequest('?projectId=B&new=1&preview=1'), { projectId: 'B', newProject: false, preview: true });
  assert.deepEqual(studioEntryRequest('?preview=1'), { projectId: null, newProject: false, preview: false });
  assert.deepEqual(studioEntryRequest('?projectId=&new=1'), { projectId: '', newProject: false, preview: false });
});

await test('explicit IDs load directly over any draft, and missing or reserved IDs never fall back to recovery', async () => {
  const calls = [], saved = { id: 'B', name: '指定工程' };
  const storage = { listProjects() { assert.fail('An explicit request must not list or recover drafts'); }, async loadProject(id) {
    calls.push(id); if (id !== 'B') throw new Error('requested project missing'); return saved;
  } };
  const request = studioEntryRequest('?projectId=B&preview=1');
  assert.deepEqual(await loadStudioEntry(request, storage), { saved, projectId: 'B', restored: false });
  assert.equal(request.preview, true);
  for (const id of ['missing', '']) await assert.rejects(() => loadStudioEntry({ projectId: id }, storage), /requested project missing/);
  for (const id of recoveryIds) await assert.rejects(() => loadStudioEntry({ projectId: id }, storage), /自动恢复草稿不能作为已保存节目打开/);
  assert.deepEqual(calls, ['B', 'missing', '']);
  const noReads = { listProjects() { assert.fail('New intent must not list drafts'); }, loadProject() { assert.fail('New intent must not load drafts'); } };
  assert.equal(await loadStudioEntry(studioEntryRequest('?new=1'), noReads), null);
});

await test('draft recovery binds only a valid saved origin and old or deleted origins reopen as copies', async () => {
  preferences.set('icreate_web_current_project', 'unrelated-last-project');
  const normal = [{ id: 'A' }, { id: 'B' }], request = studioEntryRequest('');
  for (const [sourceProjectId, expected] of [[undefined, null], [null, null], ['A', 'A'], ['B', 'B'], ['deleted', null], [AUTOSAVE_ID, null], ['icreate-autosave', null]]) {
    const calls = [], saved = { id: AUTOSAVE_ID, sourceProjectId };
    const result = await loadStudioEntry(request, {
      async listProjects() { return [...normal, ...recoveryIds.map(id => ({ id }))]; },
      async loadProject(id) { calls.push(id); return saved; }
    });
    assert.deepEqual(result, { saved, projectId: expected, restored: true }); assert.deepEqual(calls, [AUTOSAVE_ID]);
  }
  const legacy = { id: 'icreate-autosave' };
  assert.deepEqual(await loadStudioEntry(request, { async listProjects() { return [...normal, legacy]; }, async loadProject(id) { assert.equal(id, legacy.id); return legacy; } }), { saved: legacy, projectId: null, restored: true });
  assert.equal(await loadStudioEntry(request, { async listProjects() { return normal; }, loadProject() { assert.fail('No recovery record exists'); } }), null);
});

await test('manual save, rename and delete notify this tab and write a cross-tab revision only after transaction commit', async () => {
  const observed = [], startSignals = signals.length;
  const unsubscribe = subscribeProjectChanges(() => observed.push({ name: records.get('manual-notify')?.name, exists: records.has('manual-notify'), last: operations.at(-1) }));
  databaseState.pauseWrites = true;
  try {
    const saving = saveProject({ id: 'manual-notify', name: '通知测试', project, assets: [] });
    await waitForStagedWrite(); assert.equal(observed.length, 0); assert.equal(signals.length, startSignals); assert.equal(records.has('manual-notify'), false);
    pendingCommits.shift()(); await saving;
    assert.equal(observed.length, 1); assert.equal(observed[0].name, '通知测试'); assert.equal(observed[0].last.phase, 'commit');
    const renaming = renameProject('manual-notify', '改名后');
    await waitForStagedWrite(); assert.equal(observed.length, 1); assert.equal(records.get('manual-notify').name, '通知测试');
    pendingCommits.shift()(); await renaming;
    assert.equal(observed.length, 2); assert.equal(observed[1].name, '改名后'); assert.equal(observed[1].last.phase, 'commit');
    const deleting = deleteProject('manual-notify');
    await waitForStagedWrite(); assert.equal(observed.length, 2); assert.equal(records.has('manual-notify'), true);
    pendingCommits.shift()(); await deleting;
    assert.equal(observed.length, 3); assert.equal(observed[2].exists, false); assert.equal(observed[2].last.phase, 'commit');
    assert.equal(signals.length - startSignals, 3);
    for (const signal of signals.slice(startSignals)) { assert.equal(signal.key, 'xstudio_projects_revision'); assert.equal(typeof signal.value, 'string'); assert.ok(!signal.value.includes('通知测试')); }
  } finally { databaseState.pauseWrites = false; unsubscribe(); }
});

await test('only autosaves retain a valid origin and autosave writes, renames and deletes produce no catalog signal', async () => {
  const startSignals = signals.length; let observed = 0; const unsubscribe = subscribeProjectChanges(() => observed++);
  try {
    for (const id of recoveryIds) {
      await saveProject({ id, name: '恢复来源', project, sourceProjectId: oldSavedId, assets: [] });
      assert.equal(records.get(id).sourceProjectId, oldSavedId);
      const loaded = await loadProject(id); assert.equal(loaded.sourceProjectId, oldSavedId); releaseAssets(loaded.assets);
      await renameProject(id, '恢复草稿改名'); await deleteProject(id);
    }
    assert.equal(observed, 0); assert.equal(signals.length, startSignals);
    await saveProject({ id: AUTOSAVE_ID, project, sourceProjectId: 'icreate-autosave', assets: [] });
    assert.equal(records.get(AUTOSAVE_ID).sourceProjectId, null);
    await saveProject({ id: AUTOSAVE_ID, project, sourceProjectId: 123, assets: [] });
    assert.equal(records.get(AUTOSAVE_ID).sourceProjectId, null);
    await saveProject({ id: 'manual-origin', project, sourceProjectId: oldSavedId, assets: [] });
    assert.equal(records.get('manual-origin').sourceProjectId, null); assert.equal(observed, 1);
  } finally { unsubscribe(); }
});

await test('subscriptions ignore unrelated storage changes, handle remote revisions and storage clears, and fully unsubscribe', () => {
  let observed = 0; const unsubscribe = subscribeProjectChanges(() => observed++);
  storageEvent('app_language'); storageEvent('icreate_web_workbench_settings'); assert.equal(observed, 0);
  storageEvent('xstudio_projects_revision'); assert.equal(observed, 1);
  storageEvent(null); assert.equal(observed, 2);
  for (const id of recoveryIds) publishProjectChange(id);
  assert.equal(observed, 2);
  publishProjectChange('manual-source'); assert.equal(observed, 3);
  unsubscribe(); unsubscribe();
  publishProjectChange('after-unsubscribe'); storageEvent('xstudio_projects_revision'); storageEvent(null);
  assert.equal(observed, 3);
});

await test('notification exceptions never turn an already committed manual save, rename or delete into failure', async () => {
  const dispatch = tab.dispatchEvent, localStorage = tab.localStorage;
  tab.dispatchEvent = () => { throw new Error('events blocked'); };
  tab.localStorage = { setItem() { throw new Error('localStorage blocked'); } };
  try {
    const saved = await saveProject({ id: 'blocked-notify', project, name: '已提交', assets: [] });
    assert.equal(saved.id, 'blocked-notify'); assert.equal(records.get(saved.id).name, '已提交');
    await renameProject(saved.id, '仍可改名'); assert.equal(records.get(saved.id).name, '仍可改名');
    await deleteProject(saved.id); assert.equal(records.has(saved.id), false);
  } finally { tab.dispatchEvent = dispatch; tab.localStorage = localStorage; }
});

await test('a rejected IndexedDB commit leaves records unchanged and emits no successful-change notifications', async () => {
  const startSignals = signals.length; let observed = 0; const unsubscribe = subscribeProjectChanges(() => observed++);
  databaseState.failNextCommit = true;
  try {
    await assert.rejects(() => saveProject({ id: 'failed-commit', name: '未保存', project, assets: [] }), /浏览器存储空间不足/);
    assert.equal(records.has('failed-commit'), false); assert.equal(observed, 0); assert.equal(signals.length, startSignals);
    assert.deepEqual(records.get('old-xml'), unsupported);
  } finally { databaseState.failNextCommit = false; unsubscribe(); }
});

await test('tenant-specific recovery selects only its own draft and uses the origin record token for later local CAS', async () => {
  const saved = { id: 'xstudio-autosave:tenant-a', sourceProjectId: 'A', saveToken: 'draft-token', ownerTenantId: 'tenant-a' };
  const result = await loadStudioEntry({ projectId: null, tenantId: 'tenant-a' }, {
    async listProjects() { return [{ id: 'A', ownerTenantId: 'tenant-a', saveToken: 'saved-token' }, { id: 'xstudio-autosave:tenant-b' }, { id: saved.id }]; },
    async loadProject(id) { assert.equal(id, saved.id); return saved; }
  });
  assert.equal(result.projectId, 'A'); assert.equal(result.saved.originSaveToken, 'saved-token');
  assert.notEqual(result.saved.originSaveToken, result.saved.saveToken);
});

await test('an explicit foreign-tenant local project is rejected and another tenant legacy draft is never auto-restored', async () => {
  await assert.rejects(() => loadStudioEntry({ projectId: 'foreign', tenantId: 'b' }, { async loadProject() { return { ownerTenantId: 'a', assets: new Map() }; } }), /另一个租户/);
  assert.equal(await loadStudioEntry({ projectId: null, tenantId: 'b' }, { async listProjects() { return [{ id: 'xstudio-autosave:a' }, { id: 'xstudio-autosave', ownerTenantId: 'a' }]; }, async loadProject() { assert.fail('A foreign or unassigned draft must not auto-open'); } }), null);
});

console.log(`${checks} XStudio project catalog and recovery checks passed.`);
