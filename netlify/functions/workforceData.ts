import type { Handler, HandlerEvent } from '@netlify/functions';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!getApps().length) {
    initializeApp({
        credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        }),
    });
}

const db = getFirestore();
const auth = getAuth();
const FARM_ID = '1';
const ALLOWED_ROLES = new Set(['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER']);
const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function response(statusCode: number, body: Record<string, unknown>) {
    return { statusCode, headers, body: JSON.stringify(body) };
}

function asDate(value: unknown): Date | null {
    if (value instanceof Date && Number.isFinite(value.getTime())) return value;
    if (typeof value === 'number' || typeof value === 'string') {
        const date = new Date(value);
        return Number.isFinite(date.getTime()) ? date : null;
    }
    return null;
}

function normalizeEmployee(id: string, data: FirebaseFirestore.DocumentData): Record<string, any> {
    const startDate = data.startDate instanceof Timestamp
        ? data.startDate.toMillis()
        : data.startDate instanceof Date ? data.startDate.getTime() : null;
    return { ...data, employeeId: id, startDate };
}

function normalizeAttendance(id: string, data: FirebaseFirestore.DocumentData): Record<string, any> {
    const toMillis = (value: unknown) => value instanceof Timestamp
        ? value.toMillis()
        : value instanceof Date ? value.getTime() : typeof value === 'number' ? value : null;
    return {
        ...data,
        attendanceId: data.attendanceId || id,
        date: toMillis(data.date),
        recordedAt: toMillis(data.recordedAt),
        createdAt: toMillis(data.createdAt),
        updatedAt: toMillis(data.updatedAt),
    };
}

function validateEditableFields(params: Record<string, any>, partial = false): Record<string, unknown> {
    const fields: Record<string, unknown> = {};
    if (!partial || params.name !== undefined) {
        if (typeof params.name !== 'string' || !params.name.trim()) throw new Error('name_required');
        fields.name = params.name.trim();
    }
    if (!partial || params.role !== undefined) {
        if (typeof params.role !== 'string' || !params.role.trim()) throw new Error('role_required');
        fields.role = params.role.trim();
    }
    if (!partial || params.fixedDays !== undefined) {
        const days = Array.isArray(params.fixedDays) ? params.fixedDays.join(',') : params.fixedDays;
        if (typeof days !== 'string' || !days.trim()) throw new Error('fixed_days_required');
        fields.fixedDays = days;
    }
    if (!partial || params.monthlySalary !== undefined) {
        const salary = Number(params.monthlySalary);
        if (!Number.isFinite(salary) || salary < 0) throw new Error('monthly_salary_invalid');
        fields.monthlySalary = salary;
    }
    if (!partial || params.startDate !== undefined) {
        const startDate = asDate(params.startDate);
        if (!startDate) throw new Error('start_date_invalid');
        fields.startDate = Timestamp.fromDate(startDate);
    }
    if (!partial || params.leaveEntitlementDays !== undefined) {
        const entitlement = Number(params.leaveEntitlementDays);
        if (!Number.isFinite(entitlement) || entitlement < 0) throw new Error('leave_entitlement_invalid');
        fields.leaveEntitlementDays = entitlement;
    }
    if (params.status !== undefined) {
        if (params.status !== 'ACTIVE' && params.status !== 'DEACTIVATED') throw new Error('status_invalid');
        fields.status = params.status;
    }
    return fields;
}

export const handler: Handler = async (event: HandlerEvent) => {
    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
    if (event.httpMethod !== 'POST') return response(405, { error: 'method_not_allowed' });

    try {
        const authorization = event.headers.authorization || event.headers.Authorization || '';
        const match = authorization.match(/^Bearer\s+(.+)$/i);
        if (!match) return response(401, { error: 'unauthorized' });

        let uid: string;
        try {
            uid = (await auth.verifyIdToken(match[1].trim())).uid;
        } catch {
            return response(401, { error: 'unauthorized' });
        }

        const actor = await db.collection('users').doc(uid).get();
        const role = actor.exists ? actor.data()?.role : null;
        if (typeof role !== 'string' || !ALLOWED_ROLES.has(role)) {
            return response(403, { error: 'not_authorized' });
        }

        const params = JSON.parse(event.body || '{}') as Record<string, any>;
        const action = params.action;
        const employees = db.collection('farms').doc(FARM_ID).collection('employees');

        if (action === 'getAllEmployees') {
            const snapshot = await employees.get();
            const records = snapshot.docs.map(doc => normalizeEmployee(doc.id, doc.data()));
            records.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
            return response(200, { employees: records });
        }

        if (action === 'getAttendance') {
            const month = typeof params.month === 'string' ? params.month : '';
            const matchMonth = month.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
            if (!matchMonth) return response(400, { error: 'month_invalid' });
            const year = Number(matchMonth[1]);
            const monthIndex = Number(matchMonth[2]) - 1;
            // Odienné is UTC+0, so UTC month boundaries are the farm-local boundaries.
            const monthStart = Date.UTC(year, monthIndex, 1);
            const nextMonthStart = Date.UTC(year, monthIndex + 1, 1);
            const snapshot = await db.collection('farms').doc(FARM_ID).collection('attendance')
                .where('date', '>=', monthStart)
                .where('date', '<', nextMonthStart)
                .get();
            const records = snapshot.docs.map(doc => normalizeAttendance(doc.id, doc.data()));

            const supervisorIds = [...new Set(records.map(record => String(record.recordedBy || '')).filter(Boolean))];
            if (supervisorIds.length) {
                const userRefs = supervisorIds.map(id => db.collection('users').doc(id));
                const userDocs = await db.getAll(...userRefs);
                const userNames = new Map(userDocs.map(user => {
                    const data = user.data() || {};
                    return [user.id, String(data.displayName || data.name || user.id)];
                }));
                records.forEach(record => {
                    const uid = String(record.recordedBy || '');
                    record.recordedByName = userNames.get(uid) || uid;
                });
            }
            records.sort((a, b) => (Number(b.date) || 0) - (Number(a.date) || 0) || (Number(b.recordedAt) || 0) - (Number(a.recordedAt) || 0));
            return response(200, { attendance: records });
        }

        if (action === 'addEmployee') {
            const fields = validateEditableFields(params);
            const now = Timestamp.now();
            const employee = {
                ...fields,
                site: 'Odienné Farm',
                status: 'ACTIVE',
                farmId: 1,
                createdAt: now,
                updatedAt: now,
            };
            const employeeId = await db.runTransaction(async transaction => {
                const snapshot = await transaction.get(employees);
                let latestYear = new Date().getFullYear();
                let latestNumber = 0;
                for (const doc of snapshot.docs) {
                    const match = doc.id.match(/^EMP-(\d{4})-(\d+)$/);
                    if (!match) continue;
                    const year = Number(match[1]);
                    const sequence = Number(match[2]);
                    if (year > latestYear || (year === latestYear && sequence > latestNumber)) {
                        latestYear = year;
                        latestNumber = sequence;
                    }
                }
                const id = `EMP-${latestYear}-${String(latestNumber + 1).padStart(3, '0')}`;
                transaction.create(employees.doc(id), employee);
                return id;
            });
            return response(200, { employee: normalizeEmployee(employeeId, employee) });
        }

        if (action === 'updateEmployee') {
            const employeeId = String(params.employeeId || '');
            if (!/^EMP-\d{4}-\d+$/.test(employeeId)) return response(400, { error: 'employee_id_invalid' });
            const fields = validateEditableFields(params, true);
            if (Object.keys(fields).length === 0) return response(400, { error: 'no_fields_to_update' });
            fields.updatedAt = Timestamp.now();
            await employees.doc(employeeId).update(fields);
            return response(200, { ok: true });
        }

        if (action === 'deactivateEmployee') {
            const employeeId = String(params.employeeId || '');
            if (!/^EMP-\d{4}-\d+$/.test(employeeId)) return response(400, { error: 'employee_id_invalid' });
            await employees.doc(employeeId).update({ status: 'DEACTIVATED', updatedAt: Timestamp.now() });
            return response(200, { ok: true });
        }

        return response(400, { error: 'unknown_action' });
    } catch (error: any) {
        const message = String(error?.message || 'request_failed');
        const isValidation = /^(name_required|role_required|fixed_days_required|monthly_salary_invalid|start_date_invalid|leave_entitlement_invalid|status_invalid|employee_id_invalid|month_invalid)$/.test(message);
        return response(isValidation ? 400 : 500, { error: message });
    }
};
