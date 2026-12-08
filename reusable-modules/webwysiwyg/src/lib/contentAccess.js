export const contentAccessMessages = Object.freeze({
  'zh-CN': Object.freeze({
    Changed: '账号或节目访问权限已变化，后续操作已停止。请保留当前编辑内容，刷新节目／素材列表并核对已提交操作的结果，再决定是否重试。',
    Unavailable: '暂时无法确认当前访问权限，后续操作已停止。请保留当前编辑内容，恢复后核对服务器版本或素材记录；已提交的操作可能已保存。',
  }),
  'en-US': Object.freeze({
    Changed: 'Account or content access changed. Further operations stopped. Keep your edits, refresh the program or media list and check submitted operations before retrying.',
    Unavailable: 'Current access could not be confirmed. Further operations stopped. Keep your edits and check server versions or media records after recovery; submitted changes may already be saved.',
  }),
});

export function describeContentAccessFailure(error, language = 'zh-CN') {
  const code = error?.response?.data?.errorCode || error?.code;
  const kind = code === 'CONTENT_ACCESS_CHANGED' || error?.response?.status === 403 ? 'Changed'
    : code === 'CONTENT_ACCESS_UNAVAILABLE' ? 'Unavailable' : null;
  if (!kind) return null;
  return { code: kind === 'Changed' ? 'CONTENT_ACCESS_CHANGED' : 'CONTENT_ACCESS_UNAVAILABLE',
    key: `contentAccess.${kind}`, message: contentAccessMessages[language === 'en-US' ? 'en-US' : 'zh-CN'][kind] };
}

// Blob downloads receive problem+json as a Blob too. Parse only a small error
// document, never a program/media payload, and never automatically resubmit IO.
export async function normalizeContentAccessFailure(error, language = 'zh-CN') {
  const data = error?.response?.data;
  if (typeof Blob !== 'undefined' && data instanceof Blob && data.size <= 32768 && /json/i.test(data.type)) {
    try {
      const problem = JSON.parse(await data.text());
      if (problem?.errorCode === 'CONTENT_ACCESS_CHANGED' || problem?.errorCode === 'CONTENT_ACCESS_UNAVAILABLE') error.response.data = problem;
    } catch { /* An unreadable error body does not authorize any action. */ }
  }
  const failure = describeContentAccessFailure(error, language);
  if (failure) { error.code = failure.code; error.message = failure.message; error.xflowContentAccessFailure = failure; }
  return error;
}

export async function uploadContentBatch(files, upload, assertCurrent = () => {}) {
  let completed = 0, uncertain = 0, attempted = 0;
  for (const file of files) {
    assertCurrent(); attempted++;
    try { await upload(file); assertCurrent(); completed++; }
    catch (error) {
      assertCurrent(); uncertain++;
      if (describeContentAccessFailure(error) || !error?.response || error.response.status === 401 || error.response.status >= 500)
        return { completed, uncertain, skipped: files.length - attempted, error };
    }
  }
  return { completed, uncertain, skipped: 0, error: null };
}
