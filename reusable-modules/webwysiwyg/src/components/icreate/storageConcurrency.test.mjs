import assert from 'node:assert/strict';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { EditorSession } from './model.js';
import { saveProject, loadProject, listProjects, reserveProjectServer, acknowledgeProjectServer, releaseAssets } from './storage.js';
import { subscribeProjectChanges } from './projectEvents.js';

globalThis.DOMParser = DOMParser; globalThis.XMLSerializer = XMLSerializer;
globalThis.localStorage = { getItem: () => 'zh-CN' };
const tab = new EventTarget(); tab.localStorage = { setItem() {} }; globalThis.window = tab;
let notifications = 0; const unsubscribe = subscribeProjectChanges(() => notifications++);
let checks = 0;
async function test(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }

// Serialize transactions, allow request handlers to enqueue more requests, and
// stage all mutations until commit. A failed transaction never applies its map.
let records = new Map(), transactionTail = Promise.resolve(), sequence = 0, failNextCommit = false;
const trace = [];
const db = { transaction(storeName, mode) {
  assert.equal(storeName, 'projects');
  const previous = transactionTail, number = ++sequence; let release;
  transactionTail = new Promise(resolve => { release = resolve; });
  let pending = 0, finished = false, staged;
  const abort = () => { if (finished) return; finished = true; trace.push({ number, mode, phase: 'abort' }); tx.onabort?.(); release(); };
  const tx = { abort, objectStore() {
    const request = (operation, key, value) => {
      pending++; const result = {};
      previous.then(() => queueMicrotask(() => {
        if (finished) return;
        staged ||= structuredClone(records);
        trace.push({ number, mode, phase: operation, key });
        if (operation === 'get') result.result = structuredClone(staged.get(key));
        else if (operation === 'getAll') result.result = structuredClone([...staged.values()]);
        else if (operation === 'put') { staged.set(key, structuredClone(value)); result.result = key; }
        result.onsuccess?.(); pending--;
        queueMicrotask(() => {
          if (finished || pending) return;
          finished = true;
          if (mode === 'readwrite' && failNextCommit) {
            failNextCommit = false; tx.error = { name: 'QuotaExceededError', message: 'fixture commit failed' };
            trace.push({ number, mode, phase: 'failed' }); tx.onerror?.(); release(); return;
          }
          if (mode === 'readwrite') records = staged;
          trace.push({ number, mode, phase: 'commit' }); tx.oncomplete?.(); release();
        });
      }));
      return result;
    };
    return { get: key => request('get', key), getAll: () => request('getAll'), put: value => request('put', value.id, value) };
  } }; return tx;
} };
globalThis.indexedDB = { open() { const result = {}; queueMicrotask(() => { result.result = db; result.onsuccess?.(); }); return result; } };

const documentWith = text => { const session = new EditorSession(); session.addTask('Text').rtf = text; return session.project.toJson(); };
const documentA = documentWith('A 原始编辑'), documentB = documentWith('B 离线编辑'), documentC = documentWith('C 其他窗口');
const assets = new Map([['asset', { id: 'asset', name: '素材.png', path: '素材.png', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) }]]);
const conflict = error => error.code === 'LOCAL_PROJECT_CONFLICT' && /其他窗口修改/.test(error.message);

try {
  await test('normal saves read the latest record and write it in one readwrite transaction', async () => {
    const first = await saveProject({ id: 'atomic', name: 'A', document: documentA, assets, expectedSaveToken: null, ownerTenantId: 'tenant-a' });
    const start = trace.length;
    const second = await saveProject({ id: 'atomic', name: 'B', document: documentB, expectedSaveToken: first.saveToken });
    const operations = trace.slice(start);
    assert.deepEqual(operations.map(entry => entry.phase), ['get', 'put', 'commit']);
    assert.equal(new Set(operations.map(entry => entry.number)).size, 1); assert.ok(operations.every(entry => entry.mode === 'readwrite'));
    assert.notEqual(first.saveToken, second.saveToken); assert.equal(second.ownerTenantId, 'tenant-a');
    assert.equal(records.get('atomic').assets.length, 1); assert.deepEqual(new Uint8Array(await records.get('atomic').assets[0].blob.arrayBuffer()), new Uint8Array([1, 2, 3]));
  });

  await test('two tabs saving the same token allow exactly one writer and retain a rejected edit as a separate copy', async () => {
    const first = await saveProject({ id: 'race', document: documentA, assets: [] });
    const outcomes = await Promise.allSettled([
      saveProject({ id: 'race', document: documentB, expectedSaveToken: first.saveToken }),
      saveProject({ id: 'race', document: documentC, expectedSaveToken: first.saveToken })
    ]);
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
    const failed = outcomes.find(result => result.status === 'rejected'); assert.ok(conflict(failed.reason));
    const winner = outcomes[0].status === 'fulfilled' ? documentB : documentC, loser = outcomes[0].status === 'rejected' ? documentB : documentC;
    assert.deepEqual(records.get('race').document, winner);
    const copy = await saveProject({ name: '冲突副本', document: loser, assets: [], expectedSaveToken: null });
    assert.notEqual(copy.id, 'race'); assert.deepEqual(records.get(copy.id).document, loser); assert.deepEqual(records.get('race').document, winner);
  });

  await test('a stale token never changes document, assets, owner, bindings or notifications', async () => {
    const before = structuredClone(records.get('atomic')), eventCount = notifications;
    await assert.rejects(() => saveProject({ id: 'atomic', document: documentC, assets: [], ownerTenantId: 'wrong-tenant', serverBindings: { tenant: { id: 'wrong-id', version: 99 } }, expectedSaveToken: 'stale-token' }), conflict);
    assert.deepEqual(records.get('atomic'), before); assert.equal(notifications, eventCount);
  });

  await test('a concurrent acknowledgement survives a normal save carrying stale bindings', async () => {
    const initial = await saveProject({ id: 'binding-race', document: documentA, assets: [], serverBindings: { tenant: { id: 'remote', version: 1 } } });
    await Promise.all([
      acknowledgeProjectServer('binding-race', 'tenant', { id: 'remote', version: 7 }, initial.saveToken),
      saveProject({ id: 'binding-race', document: documentB, expectedSaveToken: initial.saveToken, serverBindings: { tenant: { id: 'remote', version: 1 } } })
    ]);
    const current = records.get('binding-race');
    assert.equal(current.serverBindings.tenant.version, 7); assert.equal(current.serverBindings.tenant.syncedSaveToken, initial.saveToken);
    assert.notEqual(current.serverBindings.tenant.syncedSaveToken, current.saveToken); assert.deepEqual(current.document, documentB);
    await acknowledgeProjectServer('binding-race', 'tenant', { id: 'remote', version: 6 }, current.saveToken);
    assert.equal(records.get('binding-race').serverBindings.tenant.version, 7);
  });

  await test('binding merges preserve identities, equal-version acknowledgements and other tenants while accepting newer versions', async () => {
    await saveProject({ id: 'merge', document: documentA, assets: [], serverBindings: { a: { id: 'remote-a', version: 4, syncedSaveToken: 'latest-ack' }, b: { id: 'remote-b', version: 9 } } });
    await saveProject({ id: 'merge', document: documentB, serverBindings: { a: { id: 'remote-a', version: 4, syncedSaveToken: 'stale-ack' }, b: { id: 'different-id', version: 99 } } });
    assert.equal(records.get('merge').serverBindings.a.syncedSaveToken, 'latest-ack'); assert.equal(records.get('merge').serverBindings.b.id, 'remote-b');
    await saveProject({ id: 'merge', document: documentC, serverBindings: { a: { id: 'remote-a', version: 5 }, c: { id: 'remote-c', version: 0 } } });
    assert.equal(records.get('merge').serverBindings.a.version, 5); assert.equal(records.get('merge').serverBindings.b.version, 9); assert.equal(records.get('merge').serverBindings.c.id, 'remote-c');
    await saveProject({ id: 'merge', document: documentC, serverBindings: {} }); assert.equal(records.get('merge').serverBindings.a.version, 5);
    const reservation = await reserveProjectServer('merge', 'a', 'another-id'); assert.equal(reservation.id, 'remote-a');
  });

  await test('owner metadata is returned by save/load/list, retained when omitted and changed only when explicitly supplied', async () => {
    const first = await saveProject({ id: 'owned', document: documentA, assets: [], ownerTenantId: 'owner-a' }); assert.equal(first.ownerTenantId, 'owner-a');
    const second = await saveProject({ id: 'owned', document: documentB, expectedSaveToken: first.saveToken }); assert.equal(second.ownerTenantId, 'owner-a');
    const third = await saveProject({ id: 'owned', document: documentC, expectedSaveToken: second.saveToken, ownerTenantId: 'owner-b' }); assert.equal(third.ownerTenantId, 'owner-b');
    const loaded = await loadProject('owned'); assert.equal(loaded.ownerTenantId, 'owner-b'); releaseAssets(loaded.assets);
    assert.equal((await listProjects()).find(row => row.id === 'owned').ownerTenantId, 'owner-b');
    assert.equal(JSON.stringify(records.get('owned').document).includes('owner-b'), false);
  });

  await test('commit failure rolls back the entire record and emits no successful-save notification', async () => {
    const before = structuredClone(records.get('owned')), count = notifications;
    failNextCommit = true;
    await assert.rejects(() => saveProject({ id: 'owned', document: documentA, assets: [], ownerTenantId: 'not-committed', expectedSaveToken: before.saveToken }), /存储空间不足/);
    assert.deepEqual(records.get('owned'), before); assert.equal(notifications, count);
  });

  await test('undefined keeps unconditional-save compatibility, while null protects old records after their first token is assigned', async () => {
    records.set('legacy-token', { id: 'legacy-token', name: '旧JSON记录', format: 'xstudio.project', version: 1, document: documentA, assets: [], createdAt: '2026-01-01T00:00:00Z' });
    const first = await saveProject({ id: 'legacy-token', document: documentB, expectedSaveToken: null });
    assert.equal(first.createdAt, '2026-01-01T00:00:00Z'); assert.equal(typeof first.saveToken, 'string');
    await assert.rejects(() => saveProject({ id: 'legacy-token', document: documentC, expectedSaveToken: null }), conflict);
    await saveProject({ id: 'legacy-token', document: documentC }); assert.deepEqual(records.get('legacy-token').document, documentC);
  });
  console.log(`${checks} atomic local storage concurrency checks passed.`);
} finally { unsubscribe(); }
