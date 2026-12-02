import type { Handler, HandlerEvent } from '@netlify/functions';
import { getAuth } from 'firebase-admin/auth';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { db } from './_lib/firebase';

const FARM_ID = '1';
const INTERNAL_ROLES = new Set(['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER']);
const ASSIGN_ROLES = new Set(['OWNER', 'CEO', 'COMPLIANCE_OFFICER']);
const ROLE_LABEL: Record<string, string> = {
    CFO: 'CFO', COO: 'COO', FARM_DIRECTOR: 'Farm Director', COMMERCIAL_DIRECTOR: 'Commercial Director',
    CTO: 'CTO', COMPLIANCE_OFFICER: 'Compliance Officer', OWNER: 'Owner', CEO: 'CEO',
};
const businessRoleLabel = (roles: string[]) => roles.map(role => ROLE_LABEL[role] || role).join(' / ');
const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type AuthResult =
    | { ok: true; actorUid: string; actorRole: string }
    | { ok: false; statusCode: number; error: string };

function parseHistory(value: unknown): any[] {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function authorize(event: HandlerEvent): Promise<AuthResult> {
    const authorization = event.headers.authorization || event.headers.Authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return { ok: false, statusCode: 401, error: 'unauthorized' };

    let actorUid: string;
    try {
        actorUid = (await getAuth().verifyIdToken(match[1].trim())).uid;
    } catch {
        return { ok: false, statusCode: 401, error: 'unauthorized' };
    }

    const actorDoc = await db.collection('users').doc(actorUid).get();
    const actorRole = actorDoc.exists ? actorDoc.data()?.role : null;
    if (typeof actorRole !== 'string' || !INTERNAL_ROLES.has(actorRole)) {
        return { ok: false, statusCode: 403, error: 'not_authorized' };
    }
    return { ok: true, actorUid, actorRole };
}

function mapFinding(doc: QueryDocumentSnapshot<DocumentData>): Record<string, any> {
    const data = doc.data();
    const numericId = Number(data.id ?? doc.id);
    return {
        id: Number.isFinite(numericId) ? numericId : data.id ?? null,
        firestoreId: doc.id,
        scanId: data.scanId ?? null,
        farmId: data.farmId ?? 1,
        entityType: data.entityType ?? '',
        entityId: data.entityId ?? '',
        ruleCode: data.ruleCode ?? '',
        severity: data.severity ?? '',
        description: data.description ?? '',
        expectedValue: data.expectedValue ?? '',
        actualValue: data.actualValue ?? '',
        expectedNumeric: data.expectedNumeric ?? null,
        actualNumeric: data.actualNumeric ?? null,
        status: data.status ?? 'OPEN',
        detectedAt: data.detectedAt ?? null,
        resolvedAt: data.resolvedAt ?? null,
        resolvedBy: data.resolvedBy ?? null,
        resolutionNotes: data.resolutionNotes ?? null,
        updatedAt: data.updatedAt ?? null,
        historyJson: data.historyJson ?? '[]',
        history: parseHistory(data.historyJson),
        ownerId: data.ownerId ?? null,
        ownerName: data.ownerName ?? null,
        assignedBy: data.assignedBy ?? null,
        assignedAt: data.assignedAt ?? null,
    };
}

function visibleToRole(finding: Record<string, any>, role: string): boolean {
    return role === 'OWNER' || finding.ruleCode !== 'INT-09';
}

function response(statusCode: number, payload: unknown) {
    return { statusCode, headers, body: JSON.stringify(payload) };
}

export const handler: Handler = async (event: HandlerEvent) => {
    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
    if (event.httpMethod !== 'POST') return response(405, { error: 'method_not_allowed' });

    let params: any;
    try {
        params = JSON.parse(event.body || '{}');
    } catch {
        return response(400, { error: 'invalid_json' });
    }

    try {
        const gate = await authorize(event);
        if (!gate.ok) return response(gate.statusCode, { error: gate.error });
        const findingsRef = db.collection('farms').doc(FARM_ID).collection('integrity_findings');
        const action = params?.action;

        if (action === 'getFindings' || action === 'getMyAssigned') {
            const [snapshot, actorDoc] = await Promise.all([
                findingsRef.get(),
                action === 'getMyAssigned' ? db.collection('users').doc(gate.actorUid).get() : Promise.resolve(null),
            ]);
            const findings = snapshot.docs
                .map(mapFinding)
                .filter(finding => visibleToRole(finding, gate.actorRole))
                .sort((a, b) => Number(b.detectedAt ?? 0) - Number(a.detectedAt ?? 0));

            if (action === 'getFindings') return response(200, { findings });

            const actorData = actorDoc?.data() || {};
            const actorName = actorData.displayName || actorData.name || '';
            return response(200, {
                assignedOpen: findings.filter(finding => finding.ownerId === gate.actorUid
                    && ['OPEN', 'UNDER_REVIEW'].includes(finding.status)),
                resolvedByMe: findings
                    .filter(finding => finding.status === 'RESOLVED' && actorName && finding.resolvedBy === actorName)
                    .sort((a, b) => Number(b.resolvedAt ?? 0) - Number(a.resolvedAt ?? 0))
                    .slice(0, 3),
            });
        }

        if (action === 'assignOwner') {
            if (!ASSIGN_ROLES.has(gate.actorRole)) return response(403, { error: 'assign_not_authorized' });
            const findingId = typeof params.findingId === 'string' ? params.findingId.trim() : '';
            const ownerUid = typeof params.ownerUid === 'string' ? params.ownerUid.trim() : '';
            if (!findingId || !ownerUid) return response(400, { error: 'invalid_assignment' });

            const findingRef = findingsRef.doc(findingId);
            const [findingDoc, ownerDoc, actorDoc] = await Promise.all([
                findingRef.get(),
                db.collection('users').doc(ownerUid).get(),
                db.collection('users').doc(gate.actorUid).get(),
            ]);
            if (!findingDoc.exists) return response(404, { error: 'finding_not_found' });
            if (findingDoc.data()?.ruleCode === 'INT-09' && gate.actorRole !== 'OWNER') {
                return response(404, { error: 'finding_not_found' });
            }
            const ownerData = ownerDoc.data() || {};
            const ownerName = String(ownerData.displayName || ownerData.name || '');
            const ownerBusinessRoles = Array.isArray(ownerData.businessRoles)
                ? ownerData.businessRoles.map((role: unknown) => String(role))
                : [];
            if (!ownerDoc.exists || ownerBusinessRoles.length === 0) {
                return response(400, { error: 'invalid_owner' });
            }

            const actorData = actorDoc.data() || {};
            const actorName = String(actorData.displayName || actorData.name || gate.actorUid);
            const now = Date.now();
            const findingData = findingDoc.data() || {};
            const history = parseHistory(findingData.historyJson);
            history.push({
                status: 'ASSIGNED',
                actor: actorName,
                at: now,
                notes: `Assigned to ${ownerName} (${businessRoleLabel(ownerBusinessRoles)})`,
            });
            await findingRef.update({
                ownerId: ownerUid,
                ownerName,
                assignedBy: gate.actorUid,
                assignedAt: now,
                updatedAt: now,
                historyJson: JSON.stringify(history),
            });

            const updated = {
                ...findingData,
                id: Number(findingData.id ?? findingId),
                firestoreId: findingId,
                ownerId: ownerUid,
                ownerName,
                assignedBy: gate.actorUid,
                assignedAt: now,
                updatedAt: now,
                historyJson: JSON.stringify(history),
                history,
            };
            return response(200, { finding: updated });
        }

        return response(400, { error: 'unknown_action' });
    } catch (error) {
        console.error('Integrity data request failed:', error);
        return response(500, { error: 'server_error' });
    }
};
