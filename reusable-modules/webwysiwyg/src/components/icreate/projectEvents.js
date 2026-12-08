export const AUTOSAVE_ID = 'xstudio-autosave';
const RECOVERY_IDS = new Set([AUTOSAVE_ID, 'icreate-autosave']);
const CHANGE_EVENT = 'xstudio:projects-changed';
const REVISION_KEY = 'xstudio_projects_revision';

export const isRecoveryProjectId = projectId => RECOVERY_IDS.has(projectId) || typeof projectId === 'string' && projectId.startsWith(AUTOSAVE_ID + ':');
export const studioAutosaveId = tenantId => tenantId ? `${AUTOSAVE_ID}:${tenantId}` : AUTOSAVE_ID;

// IndexedDB has no cross-tab change event. Signal only a revision after a
// successful write; project contents and media remain in IndexedDB.
export function publishProjectChange(projectId) {
  if (isRecoveryProjectId(projectId) || !globalThis.window) return;
  try { window.dispatchEvent(new Event(CHANGE_EVENT)); } catch { /* Storage remains usable without notifications. */ }
  try { window.localStorage.setItem(REVISION_KEY, `${Date.now()}:${globalThis.crypto?.randomUUID?.() || Math.random()}`); } catch { /* Focus refresh also covers blocked localStorage. */ }
}

export function subscribeProjectChanges(listener) {
  if (!globalThis.window) return () => {};
  const onStorage = event => { if (event.key === REVISION_KEY || event.key === null) listener(); };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
