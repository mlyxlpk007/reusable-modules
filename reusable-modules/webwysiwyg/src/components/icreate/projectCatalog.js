import { listProjects, loadProject, releaseAssets } from './storage.js';
import { AUTOSAVE_ID, isRecoveryProjectId, studioAutosaveId } from './projectEvents.js';
import { tr } from './i18n.js';

export async function listStudioPrograms(tenantId) {
  return (await listProjects()).filter(project => !isRecoveryProjectId(project.id) && (!tenantId || !project.ownerTenantId || project.ownerTenantId === tenantId)).map(project => ({
    ...project,
    title: project.name,
    _type: 'program',
    _editor: 'xstudio',
    source: 'xstudio-local'
  }));
}

export function studioProgramLocation(projectId, { preview = false, newProject = false } = {}) {
  const params = new URLSearchParams();
  if (newProject) params.set('new', '1');
  else if (projectId != null) {
    params.set('projectId', projectId);
    if (preview) params.set('preview', '1');
  }
  return '/content/studio' + (params.size ? `?${params}` : '');
}

export function studioEntryRequest(search = '') {
  const params = new URLSearchParams(search);
  const projectId = params.has('projectId') ? params.get('projectId') : null;
  return { projectId, newProject: projectId === null && params.get('new') === '1', preview: projectId !== null && params.get('preview') === '1' };
}

// An explicit management-list selection must never open some other project's
// recovery draft. Old drafts without an origin reopen as a copy, never under a
// global "last project" ID which may have changed in another browser tab.
export async function loadStudioEntry(request, storage = { listProjects, loadProject }) {
  if (request.projectId !== null) {
    if (isRecoveryProjectId(request.projectId)) throw new Error(tr('自动恢复草稿不能作为已保存节目打开，请从项目库恢复。'));
    const saved = await storage.loadProject(request.projectId);
    if (request.tenantId && saved.ownerTenantId && saved.ownerTenantId !== request.tenantId) { releaseAssets(saved.assets); throw new Error(tr('此本地工程属于另一个租户，请切换回原账号后打开。')); }
    return { saved, projectId: request.projectId, restored: false };
  }
  if (request.newProject) return null;
  const projects = await storage.listProjects();
  const draft = request.tenantId ? projects.find(project => project.id === studioAutosaveId(request.tenantId))
    : projects.find(project => project.id === AUTOSAVE_ID) || projects.find(project => project.id === 'icreate-autosave');
  if (!draft) return null;
  const saved = await storage.loadProject(draft.id);
  const origin = projects.find(project => project.id === saved.sourceProjectId && !isRecoveryProjectId(project.id) && (!request.tenantId || !project.ownerTenantId || project.ownerTenantId === request.tenantId));
  const projectId = origin?.id || null;
  saved.originSaveToken = origin?.saveToken || null;
  return { saved, projectId, restored: true };
}
