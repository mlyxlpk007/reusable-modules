import { exportProjectPackage, importProjectPackage, releaseAssets } from './storage.js';
import { LedProject } from './model.js';
import { publishProjectChange } from './projectEvents.js';
import { tr, getLanguage } from './i18n.js';
import { normalizeContentAccessFailure } from '../../lib/contentAccess.js';

const path = id => '/studio/projects/' + encodeURIComponent(id);
const maximumBytes = 512 * 1024 * 1024;
async function operationError(error) {
  await normalizeContentAccessFailure(error, getLanguage());
  if (error?.xflowContentAccessFailure) return error;
  if (error?.response?.data?.errorCode === 'API_UNAVAILABLE') {
    const result = new Error(tr('无法连接平台 API，请先启动后端服务，然后重试。'), { cause: error });
    result.code = 'API_UNAVAILABLE';
    return result;
  }
  if (error?.response?.data?.errorCode === 'STUDIO_OBJECT_COPY_UNCONFIRMED') {
    const result = new Error(tr('节目备份尚未确认，请联系管理员检查备份状态后重试。当前编辑内容未改变。'), { cause: error });
    result.code = 'STUDIO_OBJECT_COPY_UNCONFIRMED';
    return result;
  }
  if (!['STUDIO_COMMIT_UNCONFIRMED', 'API_RESPONSE_UNCONFIRMED'].includes(error?.response?.data?.errorCode)) return error;
  const result = new Error(tr('服务器暂未确认本次操作结果，请先刷新节目列表并核对版本历史，再决定是否重试。'), { cause: error });
  result.code = error.response.data.errorCode;
  return result;
}
function requireMetadata(value, id, expectedVersion) {
  if (!value || typeof value.id !== 'string' || !value.id || id != null && value.id !== id ||
    !Number.isSafeInteger(value.version) || value.version < 1 || expectedVersion != null && value.version !== expectedVersion ||
    !Number.isSafeInteger(value.size) || value.size < 1 || value.size > maximumBytes || !/^[a-f\d]{64}$/i.test(value.sha256 || '')) {
    throw new Error(tr('服务器响应未通过完整性验证，请从节目管理核对保存结果。'));
  }
  return value;
}
async function packageHash(blob) {
  if (!globalThis.crypto?.subtle) throw new Error(tr('当前连接不能安全校验工程，请使用 HTTPS 或本机地址。'));
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function serverStudioLocation(id, preview = false) {
  const params = new URLSearchParams({ serverProjectId: id });
  if (preview) params.set('preview', '1');
  return '/content/studio?' + params;
}

// Transport injection lets storage/CAS/error behavior run in offline tests.
export function createServerProjectClient(http, { captureAuth = () => null, assertAuth = () => {} } = {}) {
  const options = (auth, extra = {}) => { const current = assertAuth(auth) || auth; return { ...extra, ...(current ? { xflowAuthSnapshot: current } : {}) }; };
  return {
    async list(includeDeleted = false) {
      const auth = captureAuth();
      try {
        const response = await http.get('/studio/projects', options(auth, { params: { includeDeleted } }));
        assertAuth(auth); const rows = response.data.data;
        if (!Array.isArray(rows)) throw new Error(tr('服务器响应未通过完整性验证，请从节目管理核对保存结果。'));
        return rows.map(row => requireMetadata(row));
      } catch (error) { assertAuth(auth); throw await operationError(error); }
    },
    async save({ id, expectedVersion, name, document, assets, auth = captureAuth(), signal, assertCurrent }) {
      const checkCurrent = () => { signal?.throwIfAborted(); assertAuth(auth); assertCurrent?.(); };
      checkCurrent();
      const project = LedProject.fromJson(document);
      const blob = await exportProjectPackage(project, assets, name);
      checkCurrent();
      const sha256 = await packageHash(blob);
      checkCurrent();
      const form = new FormData();
      form.append('package', blob, 'project.xstudio');
      form.append('name', name);
      form.append('expectedVersion', String(expectedVersion));
      form.append('screenCount', String(project.screens.length));
      form.append('frameCount', String(project.screens.reduce((sum, screen) => sum + screen.frames.length, 0)));
      form.append('taskCount', String(project.screens.reduce((sum, screen) => sum + screen.frames.reduce((n, frame) => n + frame.tasks.length, 0), 0)));
      try {
        checkCurrent();
        const result = (await http.put(path(id), form, options(auth, { headers: { 'Content-Type': undefined }, timeout: 600000, ...(signal ? { signal } : {}) }))).data.data;
        assertAuth(auth);
        requireMetadata(result, id, expectedVersion + 1);
        if (result.size !== blob.size || result.sha256.toLowerCase() !== sha256) throw new Error(tr('服务器响应未通过完整性验证，请从节目管理核对保存结果。'));
        publishProjectChange('server:' + id);
        return result;
      } catch (error) {
        assertAuth(auth);
        if (error.response?.status === 409) throw new Error(tr('服务器节目已被其他人修改。当前内容已保留在本浏览器，请打开服务器最新版本核对，或另存为新工程。'));
        throw await operationError(error);
      }
    },
    async load(id, auth = captureAuth()) {
      try {
        const metadata = requireMetadata((await http.get(path(id), options(auth))).data.data, id);
        const response = await http.get(path(id) + '/package', options(auth, { responseType: 'blob', timeout: 600000 }));
        assertAuth(auth);
        const hash = response.headers?.['x-studio-sha256'];
        if (typeof hash !== 'string' || hash.toLowerCase() !== metadata.sha256.toLowerCase() || Number(response.headers?.['x-studio-version']) !== metadata.version) throw new Error(tr('服务器版本在下载期间发生变化，请重新打开。'));
        if (!(response.data instanceof Blob) || response.data.size !== metadata.size || await packageHash(response.data) !== metadata.sha256.toLowerCase()) throw new Error(tr('工程包校验失败，当前内容不会替换为损坏数据。'));
        const loaded = await importProjectPackage(response.data);
        try { assertAuth(auth); } catch (error) { releaseAssets(loaded.assets); throw error; }
        return { ...loaded, metadata };
      } catch (error) { assertAuth(auth); throw await operationError(error); }
    },
    async remove(id, expectedVersion) {
      const auth = captureAuth();
      try { await http.delete(path(id), options(auth, { params: { expectedVersion } })); }
      catch (error) { assertAuth(auth); throw await operationError(error); }
      assertAuth(auth);
      publishProjectChange('server:' + id);
    },
    async revisions(id) {
      const auth = captureAuth();
      try { const result = await http.get(path(id) + '/revisions', options(auth)); assertAuth(auth); return result.data.data; }
      catch (error) { assertAuth(auth); throw await operationError(error); }
    },
    async restore(id, expectedVersion, revision) {
      const suffix = revision == null ? '/restore' : '/revisions/' + encodeURIComponent(revision) + '/restore';
      const auth = captureAuth();
      let result;
      try { result = (await http.post(path(id) + suffix, null, options(auth, { params: { expectedVersion } }))).data.data; }
      catch (error) { assertAuth(auth); throw await operationError(error); }
      assertAuth(auth);
      publishProjectChange('server:' + id);
      return result;
    }
  };
}
