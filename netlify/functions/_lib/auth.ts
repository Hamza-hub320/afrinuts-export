import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { db } from './firebase';
import { financeCapacity, normalizeBusinessRoles } from './finance';
export { normalizeBusinessRoles } from './finance';

export type Actor = { uid: string; role: string; businessRoles: string[]; farmId: string; capacity: ReturnType<typeof financeCapacity>; token: DecodedIdToken; data: Record<string, any> };
export type AuthResult = { ok: true; actor: Actor } | { ok: false; statusCode: 401 | 403; error: 'unauthorized' | 'not_authorized' };

export async function authenticate(event: { headers: Record<string, string | undefined> }): Promise<AuthResult> {
    const header = event.headers.authorization || event.headers.Authorization || '';
    const token = header.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (!token) return { ok: false, statusCode: 401, error: 'unauthorized' };
    let decoded: DecodedIdToken;
    try { decoded = await getAuth().verifyIdToken(token); } catch { return { ok: false, statusCode: 401, error: 'unauthorized' }; }
    const doc = await db.collection('users').doc(decoded.uid).get();
    if (!doc.exists || doc.data()?.isActive === false) return { ok: false, statusCode: 403, error: 'not_authorized' };
    const data = doc.data() || {};
    const businessRoles = normalizeBusinessRoles(data.businessRoles);
    return { ok: true, actor: { uid: decoded.uid, role: String(data.role || ''), businessRoles, farmId: String(data.farmId ?? '1'), capacity: financeCapacity({ ...data, businessRoles }), token: decoded, data } };
}

export const hasRole = (actor: Actor, roles: readonly string[]) => roles.includes(actor.role);
export const hasBusinessRole = (actor: Actor, roles: readonly string[]) => roles.some(role => actor.businessRoles.includes(role));
export const sameFarm = (actor: Actor, requested?: unknown) => requested === undefined || requested === null || String(requested) === actor.farmId;
export function authResponse(result: Exclude<AuthResult, { ok: true }>, headers: Record<string, string>) {
    return { statusCode: result.statusCode, headers, body: JSON.stringify({ error: result.error }) };
}
