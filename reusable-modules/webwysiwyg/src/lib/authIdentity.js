// A UI ownership key, never an authorization decision. The API validates the
// signature, session, tenant and current authority epoch on every request.
export function tokenClaims(token) {
  try {
    const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const claims = JSON.parse(atob(part));
    return claims && typeof claims === 'object' && !Array.isArray(claims) ? claims : {};
  } catch { return {}; }
}
export function authIdentity(token = '', tenantId = '', role = '') {
  const claims = tokenClaims(token);
  const subject = claims.sub || claims.nameid || claims['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier'] || '';
  const signedRole = claims.role || claims['http://schemas.microsoft.com/ws/2008/06/identity/claims/role'] || '';
  const epoch = String(claims.xflow_authority_version ?? '');
  const session = claims.sid;
  const sessionKey = typeof session === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session)
    && /^[1-9]\d*$/.test(epoch) && typeof subject === 'string' && subject && claims.xflow_token_kind === 'access'
    && claims.tenant_id === tenantId ? JSON.stringify([session, epoch, subject, tenantId, signedRole]) : '';
  const key = token && tenantId ? JSON.stringify([sessionKey || token, tenantId, role || signedRole]) : '';
  return { token, tenantId, role: role || signedRole, subject, sessionKey, key, ownerKey: key,
    expiresAt: Number.isFinite(claims.exp) ? claims.exp * 1000 : null, generation: claims.xflow_session_generation };
}
export function readAuthIdentity(storage = globalThis.localStorage) {
  try { return authIdentity(storage?.getItem('token') || '', storage?.getItem('tenantId') || '', storage?.getItem('userRole') || ''); }
  catch { return authIdentity(); }
}
export function authSnapshotMatches(snapshot, storage = globalThis.localStorage) {
  if (!snapshot?.token || !snapshot.tenantId) return false;
  const current = readAuthIdentity(storage);
  if (snapshot.key) return snapshot.key === current.key;
  const original = authIdentity(snapshot.token, snapshot.tenantId, snapshot.role || '');
  return !!current.key && original.tenantId === current.tenantId &&
    (original.sessionKey ? original.sessionKey === current.sessionKey : original.token === current.token);
}
