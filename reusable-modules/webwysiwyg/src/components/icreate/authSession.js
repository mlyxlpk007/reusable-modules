import { tr } from './i18n.js';
import { readAuthIdentity, authSnapshotMatches } from '../../lib/authIdentity.js';

export function captureStudioAuth(storage = globalThis.localStorage) {
  return Object.freeze(readAuthIdentity(storage));
}

export function assertStudioAuth(snapshot, storage = globalThis.localStorage) {
  if (!snapshot) return;
  const current = captureStudioAuth(storage);
  if (!authSnapshotMatches(snapshot, storage)) {
    const error = new Error(tr('登录身份已改变，请先导出当前工程，再重新打开页面。当前内容不会上传到新账号。'));
    error.code = 'STUDIO_AUTH_CHANGED';
    throw error;
  }
  return current;
}
