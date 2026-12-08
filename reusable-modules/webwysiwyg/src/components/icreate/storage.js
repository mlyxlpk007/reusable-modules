import { tr } from './i18n.js';
import { LedProject } from './model.js';
import { isRecoveryProjectId, publishProjectChange } from './projectEvents.js';

const DATABASE = 'xflow-icreate-projects';
const VERSION = 1;
const STORE = 'projects';
const FORMAT = 'xstudio.project';
const PACKAGE_VERSION = 1;
const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;
let databasePromise;
const id = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const basename = path => String(path || '').replace(/\\/g, '/').split('/').pop();
const normalized = path => String(path || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

function database() {
  if (!globalThis.indexedDB) return Promise.reject(new Error(tr('浏览器无法使用本地项目库，请允许此站点使用 IndexedDB。')));
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); databasePromise = null; };
        resolve(db);
      };
      request.onerror = () => { databasePromise = null; reject(new Error(tr('无法打开本地项目库：{error}', { error: request.error?.message || tr('未知错误') }))); };
      request.onblocked = () => { databasePromise = null; reject(new Error(tr('项目库正在其他窗口升级，请关闭其他 XStudio 页面后重试。'))); };
    });
  }
  return databasePromise;
}

async function transaction(mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    let result;
    try {
      const request = operation(store);
      request.onsuccess = () => { result = request.result; };
    } catch (error) { reject(error); tx.abort(); return; }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(new Error(tx.error?.name === 'QuotaExceededError' ? tr('浏览器存储空间不足。请先导出备份，再清理不需要的项目或素材。') : tr('项目存储失败：{error}', { error: tx.error?.message || tr('未知错误') })));
    tx.onabort = () => reject(new Error(tr('项目存储未完成：{error}', { error: tx.error?.message || tr('操作已取消') })));
  });
}

export function assetEntries(assets) {
  if (!assets) return [];
  if (assets instanceof Map) return Array.from(assets.entries());
  if (Array.isArray(assets)) return assets.map((asset, index) => [asset.id || asset.path || asset.name || String(index), asset]);
  return Object.entries(assets);
}

function mimeType(name) {
  const extension = basename(name).split('.').pop().toLowerCase();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', mpg: 'video/mpeg', mpeg: 'video/mpeg', csv: 'text/csv', tsv: 'text/tab-separated-values' }[extension] || 'application/octet-stream';
}

function toStoredAsset(key, value) {
  const blob = value instanceof Blob ? value : value?.blob || value?.file;
  if (!(blob instanceof Blob)) throw new Error(tr('素材 {name} 没有可保存的原始文件，请重新导入。', { name: value?.name || key }));
  const name = value.name || basename(value.path) || basename(key) || '未命名素材';
  return { id: value.id || key || id(), name, path: value.path || key || name, aliases: Array.from(new Set([...(value.aliases || []), key, name].filter(Boolean))), type: value.type || blob.type || mimeType(name), size: blob.size, lastModified: value.lastModified || 0, blob };
}

function toLiveAssets(stored = []) {
  return new Map(stored.map(asset => [asset.id || asset.path, { ...asset, size: asset.blob.size, url: URL.createObjectURL(asset.blob) }]));
}

export function createMediaAsset(file, path = file?.name) {
  if (!(file instanceof Blob)) throw new Error(tr('请选择有效素材文件。'));
  const assetId = id();
  return { id: assetId, name: file.name || basename(path) || '未命名素材', path: path || assetId, aliases: [path, file.name].filter(Boolean), type: file.type || mimeType(path), size: file.size, lastModified: file.lastModified || 0, blob: file, url: URL.createObjectURL(file) };
}

// Exact path/id first. A basename is accepted only when it identifies one unique file.
// This binds imported names and relative media paths without inventing files.
export function resolveMediaAsset(path, assets) {
  if (!path) return null;
  const entries = assetEntries(assets);
  const target = normalized(path);
  const exact = entries.find(([key, asset]) => [key, asset.id, asset.path, asset.url, ...(asset.aliases || [])].filter(Boolean).some(value => normalized(value) === target));
  if (exact) return exact[1];
  const name = normalized(basename(path));
  const matches = entries.filter(([, asset]) => [asset.name, asset.path, ...(asset.aliases || [])].filter(Boolean).some(value => normalized(basename(value)) === name));
  return matches.length === 1 ? matches[0][1] : null;
}

export function releaseAssets(assets) {
  for (const [, asset] of assetEntries(assets)) if (asset.url?.startsWith('blob:')) URL.revokeObjectURL(asset.url);
}

export async function listProjects() {
  const records = await transaction('readonly', store => store.getAll());
  return records.filter(isSupportedRecord).map(record => ({ ...projectMetadata(record), assetCount: record.assets?.length || 0, bytes: (record.assets || []).reduce((total, asset) => total + (asset.blob?.size || 0), 0) + new TextEncoder().encode(JSON.stringify(record.document)).length })).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function projectMetadata(record) {
  const { id, name, format, version, createdAt, updatedAt, screenCount, frameCount, taskCount, sourceProjectId, saveToken, serverBindings, ownerTenantId } = record;
  return { id, name, format, version, createdAt, updatedAt, screenCount, frameCount, taskCount, sourceProjectId, saveToken, serverBindings, ownerTenantId };
}

function requireSupportedRecord(record) {
  if (!isSupportedRecord(record)) throw new Error(tr('此本地记录不是受支持的 XStudio JSON 工程。原记录已保留，请新建工程。'));
}

function isSupportedRecord(record) { return record.format === FORMAT && record.version === PACKAGE_VERSION && record.document?.v === 1; }

// A normal save must not roll back a binding acknowledged by another tab.
// Equal versions retain the committed acknowledgement and syncedSaveToken.
function mergeServerBindings(latest = {}, incoming = {}) {
  const entries = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
  const merged = new Map(entries(latest));
  for (const [tenant, candidate] of entries(incoming)) {
    const current = merged.get(tenant);
    if (!current || (candidate?.id === current.id && Number.isSafeInteger(candidate?.version) && Number.isSafeInteger(current.version) && candidate.version > current.version)) merged.set(tenant, candidate);
  }
  return Object.fromEntries(merged);
}

export async function saveProject({ id: projectId, name, project, document, assets, sourceProjectId = null, serverBindings, expectedSaveToken, ownerTenantId }) {
  if (!(project instanceof LedProject) && !document) throw new Error(tr('请提供 XStudio 工程的结构化 JSON 数据。'));
  const source = project instanceof LedProject ? project : LedProject.fromJson(document);
  const savedDocument = source.toJson(), recordId = projectId || id();
  const incomingAssets = assets === undefined ? undefined : assetEntries(assets).map(([key, asset]) => toStoredAsset(key, asset));
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
    let record;
    const request = store.get(recordId);
    request.onsuccess = () => {
      try {
        const existing = request.result;
        if (existing) requireSupportedRecord(existing);
        // null permits a new record or an old record without a save token;
        // undefined deliberately preserves the legacy unconditional-save API.
        if (expectedSaveToken !== undefined && (existing?.saveToken ?? null) !== expectedSaveToken) {
          const error = new Error(tr('此本地工程已在其他窗口修改，请另存为副本。'));
          error.code = 'LOCAL_PROJECT_CONFLICT';
          throw error;
        }
        const now = new Date().toISOString();
        const storedAssets = incomingAssets ?? assetEntries(existing?.assets).map(([key, asset]) => toStoredAsset(key, asset));
        record = {
          id: recordId,
          name: String(name || source.name || '未命名项目').trim() || '未命名项目',
          format: FORMAT,
          version: PACKAGE_VERSION,
          sourceProjectId: isRecoveryProjectId(recordId) && typeof sourceProjectId === 'string' && !isRecoveryProjectId(sourceProjectId) ? sourceProjectId : null,
          saveToken: id(),
          serverBindings: mergeServerBindings(existing?.serverBindings, serverBindings),
          ownerTenantId: ownerTenantId === undefined ? existing?.ownerTenantId : ownerTenantId,
          document: savedDocument,
          assets: storedAssets,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          screenCount: source.screens.length,
          frameCount: source.screens.reduce((sum, screen) => sum + screen.frames.length, 0),
          taskCount: source.screens.reduce((sum, screen) => sum + screen.frames.reduce((count, frame) => count + frame.tasks.length, 0), 0)
        };
        store.put(record);
      } catch (error) { reject(error); tx.abort(); }
    };
    tx.oncomplete = () => {
      publishProjectChange(recordId);
      const { assets: ignoredAssets, document: ignoredDocument, ...metadata } = record;
      resolve({ ...metadata, assetCount: record.assets.length });
    };
    tx.onerror = () => reject(new Error(tx.error?.name === 'QuotaExceededError' ? tr('浏览器存储空间不足。请先导出备份，再清理不需要的项目或素材。') : tr('项目存储失败：{error}', { error: tx.error?.message || tr('未知错误') })));
    tx.onabort = () => reject(new Error(tr('项目存储未完成：{error}', { error: tx.error?.message || tr('操作已取消') })));
  });
}

export async function loadProject(projectId) {
  const record = await transaction('readonly', store => store.get(projectId));
  if (!record) throw new Error(tr('项目不存在，可能已在其他窗口被删除。'));
  requireSupportedRecord(record);
  const project = LedProject.fromJson(record.document); project.name = record.name;
  return { ...projectMetadata(record), document: record.document, project, assets: toLiveAssets(record.assets) };
}

export async function deleteProject(projectId) {
  await transaction('readwrite', store => store.delete(projectId));
  publishProjectChange(projectId);
}

// Reserve/acknowledge remote identity in one IDB transaction. Neither operation
// rewrites document or assets, so a late upload cannot erase another tab's edit.
async function updateServerBinding(projectId, tenantId, update) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
    let result;
    const request = store.get(projectId);
    request.onsuccess = () => {
      try {
        const record = request.result;
        if (!record) throw new Error(tr('项目不存在，可能已在其他窗口被删除。'));
        requireSupportedRecord(record);
        record.serverBindings ||= {};
        result = update(record.serverBindings[tenantId], record);
        record.serverBindings[tenantId] = result;
        store.put(record);
      } catch (error) { reject(error); tx.abort(); }
    };
    tx.oncomplete = () => { publishProjectChange(projectId); resolve(result); };
    tx.onerror = () => reject(tx.error || new Error(tr('服务器同步标记未能保存在本浏览器。')));
    tx.onabort = () => reject(tx.error || new Error(tr('服务器同步标记未能保存在本浏览器。')));
  });
}

export function reserveProjectServer(projectId, tenantId, remoteId) {
  return updateServerBinding(projectId, tenantId, existing => existing || { id: remoteId || id(), version: 0 });
}

export function acknowledgeProjectServer(projectId, tenantId, binding, saveToken) {
  return updateServerBinding(projectId, tenantId, existing => {
    if (existing && (existing.id !== binding.id || existing.version > binding.version)) return existing;
    return { ...binding, syncedSaveToken: saveToken };
  });
}

export async function renameProject(projectId, name) {
  const record = await transaction('readonly', store => store.get(projectId));
  if (!record) throw new Error(tr('项目不存在。'));
  record.name = String(name).trim();
  if (!record.name) throw new Error(tr('项目名称不能为空。'));
  record.updatedAt = new Date().toISOString();
  await transaction('readwrite', store => store.put(record));
  publishProjectChange(projectId);
  return record;
}

async function blobBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 0x8000) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(chunks.join(''));
}

function base64Blob(base64, type) {
  if (typeof base64 !== 'string' || !/^[A-Za-z\d+/]*={0,2}$/.test(base64)) throw new Error(tr('项目包素材编码错误。'));
  let binary;
  try { binary = atob(base64); } catch { throw new Error(tr('项目包素材编码错误。')); }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function exportProjectPackage(project, assets, name = project.name || '未命名项目') {
  const document = project.toJson();
  const rows = [];
  for (const [key, asset] of assetEntries(assets)) {
    const stored = toStoredAsset(key, asset);
    const { blob, ...metadata } = stored;
    rows.push({ ...metadata, base64: await blobBase64(blob) });
  }
  const result = new Blob([JSON.stringify({ format: FORMAT, version: PACKAGE_VERSION, name, document, assets: rows })], { type: 'application/vnd.xstudio.project+json' });
  if (result.size > MAX_PACKAGE_BYTES) throw new Error(tr('项目包超过 512 MB，请拆分节目或素材后备份。'));
  return result;
}

export function exportProjectJson(project, name = project.name || '未命名项目') {
  const result = new Blob([JSON.stringify({ format: FORMAT, version: PACKAGE_VERSION, name, document: project.toJson() })], { type: 'application/json' });
  if (result.size > MAX_PACKAGE_BYTES) throw new Error(tr('工程 JSON 超过 512 MB，请拆分节目后导出。'));
  return result;
}

export async function importProjectPackage(input) {
  if (input?.name && !/\.(json|xstudio)$/i.test(input.name)) throw new Error(tr('仅支持 .json 或 .xstudio 工程文件，旧 .xml/.icreate 格式已停用。'));
  if (typeof input !== 'string' && !(input instanceof Blob)) throw new Error(tr('请选择有效的 UTF-8 XStudio 工程 JSON 文件。'));
  if (input instanceof Blob && input.size > MAX_PACKAGE_BYTES) throw new Error(tr('项目包超过 512 MB，请拆分素材后重试。'));
  let text;
  try { text = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer()); }
  catch { throw new Error(tr('工程文件必须采用有效的 UTF-8 编码。')); }
  if (text.length > MAX_PACKAGE_BYTES) throw new Error(tr('项目包过大。'));
  const filename = input?.name ? input.name.replace(/\.[^.]+$/, '') : '导入项目';
  let content;
  try { content = JSON.parse(text); } catch { throw new Error(tr('文件不是有效的 XStudio 工程 JSON。')); }
  if (!content || content.format !== FORMAT || content.version !== PACKAGE_VERSION) throw new Error(tr('无法识别此 XStudio 工程格式或版本。'));
  const assets = content.assets === undefined ? [] : content.assets;
  if (!Array.isArray(assets)) throw new Error(tr('工程素材列表格式无效。'));
  const project = LedProject.fromJson(content.document); project.name = String(content.name || filename);
  const rows = [];
  const seenIds = new Set();
  for (const asset of assets) {
    if (!asset || typeof asset.name !== 'string' || typeof asset.path !== 'string' || typeof asset.id !== 'string' || seenIds.has(asset.id)) throw new Error(tr('项目包素材记录无效或标识重复。'));
    seenIds.add(asset.id);
    rows.push({ id: asset.id, path: asset.path, name: asset.name, aliases: Array.isArray(asset.aliases) ? asset.aliases.filter(v => typeof v === 'string') : [], type: String(asset.type || mimeType(asset.name)), lastModified: Number(asset.lastModified) || 0, blob: base64Blob(asset.base64, asset.type) });
  }
  return { name: project.name, document: content.document, project, assets: toLiveAssets(rows) };
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
