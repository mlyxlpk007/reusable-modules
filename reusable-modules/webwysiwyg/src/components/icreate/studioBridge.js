import { STUDIO_PROTOCOL, STUDIO_CAPABILITIES, validateSchema } from './studioCapabilities.js';
import { commitStudioCalls, describeStudioAssets, describeStudioDocument, findStudioObject, getStudioCapability, validateStudioCalls } from './studioTools.js';
import { exportFramePng, renderFrame } from './renderer.js';
import { authorizedAsset } from './studioNativeProperties.js';
import { parseStudioDelimited } from './studioClient.js';

let current = null, serial = 0;
const availability = new Set(), chatListeners = new Set();
const editorIdentity = () => globalThis.crypto?.randomUUID?.() || `studio-${Date.now()}-${++serial}`;
const jsonCopy = value => JSON.parse(JSON.stringify(value));
const abort = signal => { if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError'); };
const failure = (batch, revision, error) => ({ batchId: batch?.batchId, token: batch?.token, editorId: batch?.editorId,
  beforeRevision: revision, afterRevision: revision, applied: false,
  results: Array.isArray(batch?.calls) ? batch.calls.map(call => ({ id: call.id, name: call.name, ok: false, error })) : [], error });

function safeCall(action, ...args) { try { action?.(...args); } catch (error) { console.error('Studio observer failed', error); } }
function emit() { for (const listener of availability) safeCall(listener); }
function fingerprint(editor) {
  const assets = editor.adapter.getAssets();
  const media = [...assets].map(([path, asset]) => {
    let blob = 0;
    if (asset?.blob && typeof asset.blob === 'object') {
      if (!editor.blobs.has(asset.blob)) editor.blobs.set(asset.blob, ++editor.blobSequence);
      blob = editor.blobs.get(asset.blob);
    }
    return [path, asset?.id, asset?.path, asset?.name, asset?.type, asset?.blob?.type, asset?.blob?.size ?? asset?.size, asset?.url, asset?.aliases, blob];
  });
  return JSON.stringify([editor.adapter.getGeneration?.() ?? 0, editor.adapter.getName?.() || '', editor.adapter.session.snapshot(), media]);
}
function ready(editor) {
  if (!editor || editor.disposed || current !== editor || !editor.adapter.isReady()) return false;
  editor.adapter.assertActor?.();
  if (editor.adapter.getActorKey() !== editor.actor) {
    const error = new Error('STUDIO_AUTH_CHANGED'); error.code = 'STUDIO_AUTH_CHANGED'; throw error;
  }
  return true;
}
function refresh(editor) {
  if (!ready(editor)) return false;
  if (editor.applying) return true;
  const generation = editor.adapter.getGeneration?.() ?? 0;
  if (generation !== editor.generation) {
    // Replacing a project is a different editing lease, even when its serialized
    // content equals the previous project. Old promises retain their batch ID
    // and are fenced after every await; their receipts never enter this cache.
    editor.generation = generation;
    editor.editorId = editorIdentity();
    editor.lease = {};
    editor.revision = 0;
    editor.fingerprint = null;
    editor.receipts = new Map();
    editor.running = null;
  }
  const next = fingerprint(editor);
  if (editor.fingerprint !== null && next !== editor.fingerprint) editor.revision++;
  editor.fingerprint = next;
  return true;
}

export function registerStudioEditor(adapter) {
  if (!adapter?.session || typeof adapter.isReady !== 'function' || typeof adapter.getAssets !== 'function' || typeof adapter.getActorKey !== 'function') throw new Error('Invalid Studio editor adapter');
  if (current) { current.disposed = true; current.unsubscribe?.(); }
  const editor = { adapter, editorId: editorIdentity(), lease: {}, generation: adapter.getGeneration?.() ?? 0, actor: adapter.getActorKey(), revision: 0,
    fingerprint: null, blobs: new WeakMap(), blobSequence: 0, receipts: new Map(), running: null, applying: false, disposed: false };
  current = editor;
  editor.unsubscribe = adapter.session.subscribe(() => { if (editor.applying) return; try { refresh(editor); } catch { /* Availability becomes false after actor changes. */ } emit(); });
  const notify = () => { try { refresh(editor); } catch { /* getContext must return unavailable for changed actors. */ } emit(); };
  notify();
  return { get editorId() { return editor.editorId; }, notify, dispose() { editor.disposed = true; editor.unsubscribe?.(); if (current === editor) current = null; emit(); } };
}

export function getContext() {
  const editor = current;
  try {
    if (editor?.applying || !refresh(editor)) return null;
    const { adapter } = editor;
    const document = describeStudioDocument(adapter.session, adapter.getName?.());
    document.canUndo = adapter.session.canUndo; document.canRedo = adapter.session.canRedo;
    document.clipboardAvailable = adapter.session.canPaste;
    document.rendering = { logicalPixels: true, htmlCss: false, sensorValues: 'unavailable-unless-real-data-bound', physicalPlayerVerified: false,
      screenPixelLimit: 16777216, transitionNames: 'capability registry indices 0..23', schedulePreview: false };
    return { protocol: STUDIO_PROTOCOL, editorId: editor.editorId, revision: editor.revision, document,
      capabilities: jsonCopy(STUDIO_CAPABILITIES), assets: describeStudioAssets(adapter.getAssets()),
      fonts: ['Arial', 'Tahoma', 'Segoe UI', 'Microsoft YaHei', 'SimSun', 'SimHei', 'KaiTi', 'Consolas', 'Times New Roman'].map(family => ({ family, installedVerified: false, metrics: 'Measured by the native canvas; browser fallback may be used.' })) };
  } catch { return null; }
}

export function subscribeAvailability(listener) { availability.add(listener); return () => availability.delete(listener); }
export function subscribeChatOpen(listener) { chatListeners.add(listener); return () => chatListeners.delete(listener); }
export function openChat() { if (!getContext()) return false; for (const listener of chatListeners) safeCall(listener); return true; }

async function prepareFonts(signal) {
  abort(signal);
  const fonts = globalThis.document?.fonts;
  if (fonts?.ready) {
    let handler;
    const canceled = signal && new Promise((_, reject) => { handler = () => reject(signal.reason || new DOMException('Aborted', 'AbortError')); signal.addEventListener('abort', handler, { once: true }); });
    try { await (canceled ? Promise.race([fonts.ready, canceled]) : fonts.ready); }
    finally { if (handler) signal.removeEventListener('abort', handler); }
  }
  abort(signal);
}

async function run(editor, batch, signal) {
  const guard = () => {
    abort(signal);
    if (!refresh(editor)) throw new Error('STUDIO_EDITOR_UNAVAILABLE');
    if (editor.editorId !== batch.editorId) throw new Error('STUDIO_EDITOR_CHANGED');
    if (editor.revision !== batch.expectedRevision) throw new Error('STUDIO_REVISION_CONFLICT');
  };
  guard();
  validateStudioCalls(batch.calls);
  await prepareFonts(signal);
  guard();
  const before = editor.revision, adapter = editor.adapter, call = batch.calls[0], capability = getStudioCapability(call.name);
  let results, externalStarted = false;
  try {
    if (capability.exclusive) {
      const args = call.arguments, suffix = call.name.slice(7), callbacks = adapter.callbacks || {};
      if (suffix === 'undo' || suffix === 'redo') {
        guard(); editor.applying = true;
        try { adapter.session[suffix](); } finally { editor.applying = false; }
        results = [{ id: call.id, name: call.name, ok: true, result: { available: suffix === 'undo' ? adapter.session.canUndo : adapter.session.canRedo } }];
      } else if (suffix === 'import_asset') {
        const task = findStudioObject(adapter.session, args.taskId), { asset } = authorizedAsset(adapter.getAssets(), args.assetId);
        if (asset.blob.size > 2 * 1024 * 1024) throw new Error('STUDIO_ARGUMENT_LIMIT');
        const raw = await asset.blob.text(); guard();
        validateSchema(raw, { type: 'string', maxLength: 2 * 1024 * 1024 });
        let internal;
        if (args.format === 'csv' || args.format === 'tsv') internal = { id: call.id, name: 'studio_set_table', arguments: { taskId: task?.id, rows: parseStudioDelimited(raw, args.format === 'tsv' ? '\t' : ',') } };
        else {
          if (!task || !['Text', 'WordArt'].includes(task.kind)) throw new Error('STUDIO_KIND_MISMATCH');
          if (args.format === 'rtf' && !/^\{\\rtf\d\b/.test(raw)) throw new Error('STUDIO_INVALID_RTF');
          if (args.format === 'text') internal = { id: call.id, name: 'studio_set_text', arguments: { taskId: task.id, text: raw } };
        }
        guard(); editor.applying = true;
        try {
          if (internal) commitStudioCalls(adapter.session, [internal], adapter.getAssets(), { canvasFactory: adapter.canvasFactory });
          else adapter.session.transact('XMate · authorized RTF import', () => task.setValue(task.kind === 'WordArt' ? 'WORDART/ART_TEXT' : 'Content', raw));
        } finally { editor.applying = false; }
        results = [{ id: call.id, name: call.name, ok: true, result: { id: task.id, assetId: args.assetId, imported: true, format: args.format, embeddedObjectsRendered: false } }];
      } else if (suffix === 'refresh_weather') {
        const task = findStudioObject(adapter.session, args.taskId);
        if (task?.kind !== 'Weather') throw new Error('STUDIO_KIND_MISMATCH');
        if (!callbacks.refreshWeather) throw new Error('STUDIO_ACTION_UNAVAILABLE');
        const result = await callbacks.refreshWeather(task.get('Weather', 'strCurCity', task.get('Weather', 'City')), { signal });
        guard(); if (!result?.text) throw new Error('STUDIO_WEATHER_UNAVAILABLE');
        editor.applying = true;
        try { adapter.session.transact('XMate · weather', () => { task.set('Weather', 'Description', result.text); task.set('Weather', 'WebSource', result.source || 'platform'); task.set('Weather', 'WebUpdatedAt', result.queriedAt || new Date().toISOString()); }); }
        finally { editor.applying = false; }
        results = [{ id: call.id, name: call.name, ok: true, result: { id: task.id, source: task.get('Weather', 'WebSource'), updatedAt: task.get('Weather', 'WebUpdatedAt') } }];
      } else if (suffix === 'preview') {
        const frame = args.programId ? findStudioObject(adapter.session, args.programId) : adapter.session.frame;
        const screen = adapter.session.project.screens.find(screen => screen.frames.includes(frame));
        if (!frame || !screen) throw new Error('STUDIO_OBJECT_NOT_FOUND');
        const png = await exportFramePng(frame, screen, { assets: adapter.getAssets(), preview: true, time: args.time || 0 });
        guard();
        const canvas = adapter.canvasFactory ? adapter.canvasFactory() : globalThis.document.createElement('canvas');
        const rendered = renderFrame(canvas, frame, screen, { assets: adapter.getAssets(), preview: true, time: args.time || 0 });
        callbacks.preview?.({ programId: frame.id });
        results = [{ id: call.id, name: call.name, ok: true, result: { rendered: true, width: screen.width, height: screen.height, pngBytes: png.size, warnings: rendered.warnings, duration: rendered.duration, previewRequested: Boolean(callbacks.preview), physicalPlayerVerified: false } }];
      } else {
        const callback = suffix === 'save' ? callbacks.save : suffix === 'export' ? callbacks.export : null;
        if (!callback) throw new Error('STUDIO_ACTION_UNAVAILABLE');
        guard();
        externalStarted = true;
        const result = await callback(args, { signal, assertCurrent: guard });
        if (!result || typeof result !== 'object') throw new Error('STUDIO_ACTION_UNCONFIRMED');
        // Do not re-run a real IO operation if its response is lost or the
        // document changed meanwhile. Its receipt carries actual metadata only.
        if (!refresh(editor)) throw new Error('STUDIO_EDITOR_UNAVAILABLE');
        if (editor.editorId !== batch.editorId) throw new Error('STUDIO_EDITOR_CHANGED');
        results = [{ id: call.id, name: call.name, ok: true, result }];
      }
    } else {
      guard(); editor.applying = true;
      try { results = commitStudioCalls(adapter.session, batch.calls, adapter.getAssets(), { canvasFactory: adapter.canvasFactory }); }
      finally { editor.applying = false; }
    }
    refresh(editor); safeCall(adapter.onApplied); emit();
    return { batchId: batch.batchId, token: batch.token, editorId: editor.editorId, beforeRevision: before, afterRevision: editor.revision, applied: true, results, error: null };
  } catch (error) {
    editor.applying = false;
    if (error.code === 'STUDIO_AUTH_CHANGED' || error.message === 'STUDIO_AUTH_CHANGED') throw error;
    if (editor.editorId !== batch.editorId) return failure(batch, batch.expectedRevision, 'STUDIO_EDITOR_CHANGED');
    if (externalStarted && call.name === 'studio_save' && error.code === 'STUDIO_OBJECT_COPY_UNCONFIRMED') {
      if (!refresh(editor)) return failure(batch, before, 'STUDIO_EDITOR_UNAVAILABLE');
      if (editor.editorId !== batch.editorId) return failure(batch, before, 'STUDIO_EDITOR_CHANGED');
      return failure(batch, editor.revision, editor.revision !== batch.expectedRevision ? 'STUDIO_REVISION_CONFLICT' : 'STUDIO_OBJECT_COPY_UNCONFIRMED');
    }
    if (externalStarted && error.message !== 'STUDIO_REVISION_CONFLICT') return failure(batch, before, 'STUDIO_ACTION_RESULT_UNKNOWN');
    if (signal?.aborted) throw error;
    refresh(editor);
    return failure(batch, editor.revision, editor.revision !== batch.expectedRevision ? 'STUDIO_REVISION_CONFLICT' : error.message || 'STUDIO_OPERATION_FAILED');
  }
}

export async function executeBatch(batch, { signal } = {}) {
  abort(signal);
  const editor = current;
  if (!editor || !ready(editor)) return failure(batch, editor?.revision || 0, 'STUDIO_EDITOR_UNAVAILABLE');
  refresh(editor);
  if (!batch || Object.keys(batch).some(key => !['batchId', 'token', 'editorId', 'expectedRevision', 'calls'].includes(key)) ||
    typeof batch.batchId !== 'string' || batch.batchId.length > 128 || !batch.batchId || typeof batch.token !== 'string' || !batch.token || batch.token.length > 1024 ||
    !Number.isSafeInteger(batch.expectedRevision) || batch.expectedRevision < 0) return failure(batch, editor.revision, 'STUDIO_INVALID_BATCH');
  let fingerprint;
  try { fingerprint = JSON.stringify(batch); }
  catch { return failure(batch, editor.revision, 'STUDIO_INVALID_BATCH'); }
  if (editor.editorId !== batch.editorId) return failure(batch, editor.revision, 'STUDIO_EDITOR_CHANGED');
  const cached = editor.receipts.get(batch.batchId);
  if (cached) return cached.fingerprint === fingerprint ? jsonCopy(cached.receipt) : failure(batch, editor.revision, 'STUDIO_DUPLICATE_BATCH_CONFLICT');
  if (editor.revision !== batch.expectedRevision) return failure(batch, editor.revision, 'STUDIO_REVISION_CONFLICT');
  if (editor.running) {
    if (editor.running.batchId === batch.batchId && editor.running.fingerprint === fingerprint) return jsonCopy(await editor.running.promise);
    return failure(batch, editor.revision, 'STUDIO_EDITOR_BUSY');
  }
  // Never evict an executed batch and accidentally execute it again. The
  // bounded lease must be reopened after a very long sequence of AI batches.
  if (editor.receipts.size >= 256) return failure(batch, editor.revision, 'STUDIO_BATCH_CAPACITY');
  const lease = editor.lease;
  const pending = { batchId: batch.batchId, fingerprint, promise: null };
  editor.running = pending;
  pending.promise = run(editor, batch, signal).catch(error => {
    if (signal?.aborted || error.code === 'STUDIO_AUTH_CHANGED' || error.message === 'STUDIO_AUTH_CHANGED') throw error;
    refresh(editor); return failure(batch, editor.lease !== lease ? batch.expectedRevision : editor.revision, editor.lease !== lease ? 'STUDIO_EDITOR_CHANGED' : error.message || 'STUDIO_OPERATION_FAILED');
  }).then(receipt => { if (editor.lease === lease && !editor.disposed) editor.receipts.set(batch.batchId, { fingerprint, receipt: jsonCopy(receipt) }); return receipt; })
    .finally(() => { if (editor.running === pending) editor.running = null; });
  return jsonCopy(await pending.promise);
}

export const studioBridge = Object.freeze({ getContext, executeBatch, subscribeAvailability, openChat, subscribeChatOpen });
export default studioBridge;
