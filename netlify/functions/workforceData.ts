import type { Handler, HandlerEvent } from '@netlify/functions';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { authenticate, hasRole, hasBusinessRole, normalizeBusinessRoles } from './_lib/auth';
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

function timestampMillis(value: unknown): number | null {
    if (value instanceof Timestamp) return value.toMillis();
    if (value instanceof Date) return value.getTime();
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function completedAssignmentDays(assignedAt: number, unassignedAt: number): number {
    const assignedDate = new Date(assignedAt);
    const unassignedDate = new Date(unassignedAt);
    const assignedDay = Date.UTC(assignedDate.getUTCFullYear(), assignedDate.getUTCMonth(), assignedDate.getUTCDate());
    const unassignedDay = Date.UTC(unassignedDate.getUTCFullYear(), unassignedDate.getUTCMonth(), unassignedDate.getUTCDate());
    return Math.max(1, Math.round((unassignedDay - assignedDay) / 86400000));
}

function normalizeLeaveRequest(id: string, data: FirebaseFirestore.DocumentData): Record<string, any> {
    return {
        ...data,
        leaveId: data.leaveId || id,
        startDate: timestampMillis(data.startDate),
        endDate: timestampMillis(data.endDate),
        requestedAt: timestampMillis(data.requestedAt),
        decidedAt: timestampMillis(data.decidedAt),
        createdAt: timestampMillis(data.createdAt),
        updatedAt: timestampMillis(data.updatedAt),
    };
}

const normalizeWorkArea = (value: unknown) => value === 'NDC' ? 'NDC' : 'FIELD';

async function findUsersByBusinessRole(role: string): Promise<Array<Record<string, any>>> {
    const snapshot = await db.collection('users').get();
    return snapshot.docs.filter(doc => doc.data().isActive !== false && normalizeBusinessRoles(doc.data().businessRoles).includes(role))
        .map(doc => ({ ...doc.data(), uid: doc.id, businessRoles: normalizeBusinessRoles(doc.data().businessRoles) }));
}

async function findUsersByRole(role: string): Promise<Array<Record<string, any>>> {
    const snapshot = await db.collection('users').where('role', '==', role).get();
    return snapshot.docs.filter(doc => doc.data().isActive !== false).map(doc => ({ ...doc.data(), uid: doc.id }));
}

async function findUserByEmployeeId(employeeId: string): Promise<Record<string, any> | null> {
    const snapshot = await db.collection('users').where('employeeId', '==', employeeId).get();
    const doc = snapshot.docs.find(user => user.data().isActive !== false);
    return doc ? { ...doc.data(), uid: doc.id } : null;
}

async function findSupervisorForArea(workArea: unknown): Promise<Record<string, any> | null> {
    const area = normalizeWorkArea(workArea);
    const assignedRole = area === 'NDC' ? 'NDC_SUPERVISOR' : 'FIELD_SUPERVISOR';
    const [assigned, legacy] = await Promise.all([
        findUsersByBusinessRole(assignedRole),
        findUsersByRole('SUPERVISOR'),
    ]);
    const supervisors = assigned.filter(user => user.role === 'SUPERVISOR');
    const selected = supervisors.find(user => {
        const roles = normalizeBusinessRoles(user.businessRoles);
        return roles.includes(assignedRole) && !(roles.includes('FIELD_SUPERVISOR') && roles.includes('NDC_SUPERVISOR'));
    });
    if (selected) return selected;
    const employees = db.collection('farms').doc(FARM_ID).collection('employees');
    for (const supervisor of legacy) {
        const roles = normalizeBusinessRoles(supervisor.businessRoles);
        if (roles.includes('FIELD_SUPERVISOR') || roles.includes('NDC_SUPERVISOR')) continue;
        if (typeof supervisor.employeeId !== 'string' || !supervisor.employeeId) continue;
        const employee = await employees.doc(supervisor.employeeId).get();
        if (employee.exists && normalizeWorkArea(employee.data()?.workArea) === area) return supervisor;
    }
    return null;
}

async function writeLeaveNotifications(notifications: Array<Record<string, unknown>>) {
    if (!notifications.length) return;
    const createdAt = Timestamp.now();
    const expiresAt = Timestamp.fromMillis(createdAt.toMillis() + 90 * 24 * 60 * 60 * 1000);
    const collection = db.collection('farms').doc(FARM_ID).collection('notifications');
    await Promise.all(notifications.map(notification => collection.doc().create({
        ...notification,
        read: false,
        createdAt,
        expiresAt,
        farmId: Number(FARM_ID),
    })));
}

function parseFarmDate(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const millis = Date.UTC(year, month - 1, day);
    const date = new Date(millis);
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? millis : null;
}

function farmTodayStartMillis(): number {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Abidjan', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
    return Date.UTC(value('year'), value('month') - 1, value('day'));
}

function countWorkingDays(startMillis: number, endMillis: number, fixedDays: unknown): number {
    const scheduled = new Set(String(fixedDays || '').split(',').map(day => day.trim()).filter(Boolean));
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    let count = 0;
    for (let day = startMillis; day <= endMillis; day += 24 * 60 * 60 * 1000) {
        if (scheduled.has(weekdays[new Date(day).getUTCDay()])) count += 1;
    }
    return count;
}

function approvedAnnualUsed(snapshot: FirebaseFirestore.QuerySnapshot, employeeId: string, year: number): number {
    return snapshot.docs.reduce((total, doc) => {
        const leave = doc.data();
        const startDate = timestampMillis(leave.startDate);
        if (leave.employeeId !== employeeId || leave.type !== 'ANNUAL' || leave.status !== 'APPROVED' || startDate === null || new Date(startDate).getUTCFullYear() !== year) return total;
        return total + Math.max(0, Number(leave.workingDays) || 0);
    }, 0);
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
    if (!partial || params.workArea !== undefined) {
        if (params.workArea !== 'FIELD' && params.workArea !== 'NDC') throw new Error('work_area_invalid');
        fields.workArea = params.workArea;
    }
    if (!partial || params.isSeniorTeam !== undefined) {
        if (typeof params.isSeniorTeam !== 'boolean') throw new Error('senior_team_invalid');
        fields.isSeniorTeam = params.isSeniorTeam;
    }
    return fields;
}

export const handler: Handler = async (event: HandlerEvent) => {
    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
    if (event.httpMethod !== 'POST') return response(405, { error: 'method_not_allowed' });

    try {
        const gate = await authenticate(event);
        if (gate.ok === false) return response(gate.statusCode, { error: gate.error });
        if (gate.actor.farmId !== String(FARM_ID)) return response(403, { error: 'not_authorized' });
        const uid = gate.actor.uid;
        const role = gate.actor.role;
        const actorBusinessRoles = gate.actor.businessRoles;
        const params = JSON.parse(event.body || '{}') as Record<string, any>;
        const action = params.action;
        const notificationActions = new Set(['getMyNotifications', 'markNotificationRead']);
        const mayAddLeaveRequest = hasRole(gate.actor, ['CEO', 'OWNER']) || hasBusinessRole(gate.actor, ['HR']);
        if (!notificationActions.has(action)
            && !(action === 'addLeaveRequest' && mayAddLeaveRequest)
            && (typeof role !== 'string' || !ALLOWED_ROLES.has(role))) {
            return response(403, { error: 'not_authorized' });
        }

        const employees = db.collection('farms').doc(FARM_ID).collection('employees');
        const leaveRequests = db.collection('farms').doc(FARM_ID).collection('leave_requests');

        if (action === 'getMyNotifications') {
            const snapshot = await db.collection('farms').doc(FARM_ID).collection('notifications')
                .where('recipientUid', '==', uid)
                .orderBy('createdAt', 'desc')
                .limit(50)
                .get();
            const notifications = snapshot.docs.map(doc => {
                const data = doc.data();
                return { ...data, id: doc.id, createdAt: timestampMillis(data.createdAt), expiresAt: timestampMillis(data.expiresAt) };
            });
            return response(200, { notifications });
        }

        if (action === 'markNotificationRead') {
            const notificationId = typeof params.notificationId === 'string' ? params.notificationId : '';
            if (!notificationId) return response(200, { error: 'notification_not_found' });
            const notificationRef = db.collection('farms').doc(FARM_ID).collection('notifications').doc(notificationId);
            const notification = await notificationRef.get();
            if (!notification.exists || notification.data()?.recipientUid !== uid) return response(200, { error: 'notification_not_found' });
            await notificationRef.update({ read: true });
            return response(200, { ok: true });
        }

        if (action === 'getAllEmployees') {
            const snapshot = await employees.get();
            const records = snapshot.docs.map(doc => normalizeEmployee(doc.id, doc.data()));
            records.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
            return response(200, { employees: records });
        }

        if (action === 'getContractorPerformance') {
            const snapshot = await db.collection('farms').doc(FARM_ID).collection('task_assignments').get();
            const byContractor = new Map<string, { assignedTasks: number; completedTasks: number; daysOfWork: number }>();
            snapshot.docs.forEach(doc => {
                const data = doc.data();
                if (typeof data.assignedTo !== 'string' || !data.assignedTo) return;
                const contractorName = data.assignedTo;
                const stats = byContractor.get(contractorName) || { assignedTasks: 0, completedTasks: 0, daysOfWork: 0 };
                stats.assignedTasks += 1;

                const completed = data.unassignedAt !== null && data.unassignedAt !== undefined;
                if (completed) {
                    stats.completedTasks += 1;
                    const assignedAt = timestampMillis(data.assignedAt);
                    const unassignedAt = timestampMillis(data.unassignedAt);
                    if (assignedAt !== null && unassignedAt !== null) {
                        stats.daysOfWork += completedAssignmentDays(assignedAt, unassignedAt);
                    }
                }
                byContractor.set(contractorName, stats);
            });

            const contractors = [...byContractor.entries()]
                .map(([contractorName, stats]) => ({ contractorName, ...stats, payBasis: 'Per contract' }))
                .sort((a, b) => a.contractorName.localeCompare(b.contractorName));
            return response(200, { contractors });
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

        if (action === 'getLeaveRequests') {
            const snapshot = await leaveRequests.get();
            const records = snapshot.docs.map(doc => normalizeLeaveRequest(doc.id, doc.data()));
            records.sort((a, b) => (Number(b.startDate) || 0) - (Number(a.startDate) || 0) || (Number(b.requestedAt) || 0) - (Number(a.requestedAt) || 0));
            const actorIds = [...new Set(records.flatMap(record => [String(record.requestedBy || ''), String(record.approvedBy || '')]).filter(Boolean))];
            if (actorIds.length) {
                const userDocs = await db.getAll(...actorIds.map(id => db.collection('users').doc(id)));
                const names = new Map<string, string>(userDocs.map(user => {
                    const data = user.data() || {};
                    return [user.id, String(data.displayName || data.name || user.id)];
                }));
                records.forEach(record => {
                    const requestedBy = String(record.requestedBy || '');
                    const approvedBy = String(record.approvedBy || '');
                    if (requestedBy) record.requestedByName = names.get(requestedBy) || requestedBy;
                    if (approvedBy) record.approvedByName = names.get(approvedBy) || approvedBy;
                });
            }
            return response(200, { leaveRequests: records });
        }

        if (action === 'addLeaveRequest') {
            if (role !== 'CEO' && role !== 'OWNER' && !actorBusinessRoles.includes('HR')) {
                return response(200, { error: 'leave_add_requires_hr_ceo_owner' });
            }
            const employeeId = String(params.employeeId || '');
            const type = params.type;
            const startMillis = parseFarmDate(params.startDate);
            const endMillis = parseFarmDate(params.endDate);
            if (!/^EMP-\d{4}-\d+$/.test(employeeId)) return response(200, { error: 'employee_not_found' });
            if (type !== 'ANNUAL' && type !== 'MEDICAL') return response(200, { error: 'leave_type_invalid' });
            if (startMillis === null || endMillis === null) return response(200, { error: 'leave_date_invalid' });
            if (startMillis > endMillis) return response(200, { error: 'leave_date_order_invalid' });
            if (params.reason !== undefined && typeof params.reason !== 'string') return response(200, { error: 'leave_reason_invalid' });

            const employeeSnapshot = await employees.doc(employeeId).get();
            if (!employeeSnapshot.exists) return response(200, { error: 'employee_not_found' });
            const employee = employeeSnapshot.data() || {};
            if (employee.status !== 'ACTIVE') return response(200, { error: 'employee_not_active' });

            const workingDays = countWorkingDays(startMillis, endMillis, employee.fixedDays);
            const leaveYear = new Date(startMillis).getUTCFullYear();
            if (type === 'ANNUAL') {
                if (startMillis - farmTodayStartMillis() < 3 * 24 * 60 * 60 * 1000) {
                    return response(200, { error: 'annual_leave_requires_3_days_notice' });
                }
                const allRequests = await leaveRequests.get();
                const used = approvedAnnualUsed(allRequests, employeeId, leaveYear);
                const entitlement = Math.max(0, Number(employee.leaveEntitlementDays) || 0);
                if (workingDays > entitlement - used) return response(200, { error: 'annual_balance_exceeded' });
            }

            const now = Timestamp.now();
            const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
            const created = await db.runTransaction(async transaction => {
                const snapshot = await transaction.get(leaveRequests);
                let latestNumber = 0;
                for (const doc of snapshot.docs) {
                    const match = doc.id.match(/^LEAVE-(\d{4})-(\d+)$/);
                    if (match && Number(match[1]) === leaveYear) latestNumber = Math.max(latestNumber, Number(match[2]));
                }
                const leaveId = `LEAVE-${leaveYear}-${String(latestNumber + 1).padStart(3, '0')}`;
                const request = {
                    leaveId,
                    employeeId,
                    type,
                    startDate: startMillis,
                    endDate: endMillis,
                    workingDays,
                    status: 'PENDING',
                    ...(reason ? { reason } : {}),
                    requestedBy: uid,
                    requestedAt: now.toMillis(),
                    approvedBy: null,
                    decidedAt: null,
                    farmId: Number(FARM_ID),
                    createdAt: now,
                    updatedAt: now,
                };
                transaction.create(leaveRequests.doc(leaveId), request);
                return request;
            });
            try {
                const employeeName = String(employee.name || employeeId);
                const requesterRole = String(employee.role || '').trim().toLowerCase();
                const requesterUser = await findUserByEmployeeId(employeeId);
                const requesterUid = requesterUser?.uid || null;
                const requesterIsCeo = requesterRole === 'chief executive officer';
                const workArea = normalizeWorkArea(employee.workArea);
                const recipientByUid = new Map<string, Record<string, unknown>>();
                const addRecipient = (recipient: Record<string, any> | null | undefined) => {
                    if (!recipient?.uid || recipient.uid === requesterUid) return;
                    recipientByUid.set(String(recipient.uid), {
                        recipientUid: String(recipient.uid),
                        isRequester: false,
                        type: 'LEAVE_REQUEST_CREATED',
                        leaveId: created.leaveId,
                        employeeId,
                        employeeName,
                        leaveType: type,
                        startDate: created.startDate,
                        endDate: created.endDate,
                        workingDays: created.workingDays,
                        decision: null,
                        reason: null,
                    });
                };
                const areaRole = workArea === 'NDC' ? 'NDC_MANAGER' : 'FARM_DIRECTOR';
                const areaManagers = await findUsersByBusinessRole(areaRole);
                for (const manager of areaManagers) {
                    if (manager.uid === requesterUid) {
                        const redirectRole = requesterIsCeo ? 'OWNER' : 'CEO';
                        (await findUsersByRole(redirectRole)).forEach(addRecipient);
                    } else {
                        addRecipient(manager);
                    }
                }
                const requiresCeo = employee.isSeniorTeam === true
                    || (type === 'ANNUAL' && workingDays > 5)
                    || (type === 'MEDICAL' && workingDays > 3)
                    || requesterIsCeo;
                if (requiresCeo) (await findUsersByRole(requesterIsCeo ? 'OWNER' : 'CEO')).forEach(addRecipient);
                await writeLeaveNotifications([...recipientByUid.values()]);
            } catch (notificationError) {
                console.error('Could not write leave-request creation notifications:', notificationError);
            }
            return response(200, { leaveRequest: normalizeLeaveRequest(String(created.leaveId), created) });
        }

        if (action === 'decideLeaveRequest') {
            const leaveId = String(params.leaveId || '');
            const decision = params.decision;
            if (!/^LEAVE-\d{4}-\d{3,}$/.test(leaveId)) return response(200, { error: 'leave_id_invalid' });
            if (decision !== 'APPROVED' && decision !== 'REJECTED') return response(200, { error: 'leave_decision_invalid' });

            const now = Timestamp.now();
            const decided: Record<string, any> = await db.runTransaction(async transaction => {
                const requestRef = leaveRequests.doc(leaveId);
                const requestSnapshot = await transaction.get(requestRef);
                if (!requestSnapshot.exists) throw new Error('leave_request_not_found');
                const request = requestSnapshot.data() || {};
                if (request.status !== 'PENDING') throw new Error('leave_request_not_pending');
                if (role !== 'MANAGER' && role !== 'CEO' && role !== 'OWNER' && !(role === 'COMPLIANCE_OFFICER' && request.type === 'MEDICAL')) throw new Error('manager_approval_required');
                const requesterSnapshot = await transaction.get(employees.doc(String(request.employeeId || '')));
                if (!requesterSnapshot.exists) throw new Error('employee_not_found');
                const requester = requesterSnapshot.data() || {};
                const requesterWorkArea = requester.workArea === 'NDC' ? 'NDC' : 'FIELD';
                const requesterIsSeniorTeam = requester.isSeniorTeam === true;
                const requesterRoleLower = String(requester.role || '').trim().toLocaleLowerCase();
                const approverBusinessRoles = normalizeBusinessRoles(gate.actor.data.businessRoles);
                const workingDays = Math.max(0, Number(request.workingDays) || 0);
                const seniorApprover = role === 'CEO' || role === 'OWNER';
                if (requesterRoleLower === 'chief executive officer' && role !== 'OWNER') {
                    throw new Error('ceo_leave_requires_owner');
                }
                if (requesterIsSeniorTeam && !seniorApprover) {
                    throw new Error('senior_leave_requires_ceo_owner');
                }
                const complianceMedicalException = role === 'COMPLIANCE_OFFICER' && request.type === 'MEDICAL';
                if (!requesterIsSeniorTeam && requesterRoleLower !== 'chief executive officer' && !seniorApprover && !complianceMedicalException) {
                    const requiredBusinessRole = requesterWorkArea === 'NDC' ? 'NDC_MANAGER' : 'FARM_DIRECTOR';
                    if (!approverBusinessRoles.includes(requiredBusinessRole)) throw new Error('area_manager_required');
                }
                if (request.type === 'MEDICAL' && workingDays > 3 && !seniorApprover) throw new Error('medical_approval_requires_ceo_owner');

                const employee = requester;
                if (decision === 'APPROVED') {
                    if (request.type === 'ANNUAL') {
                        const isFarmDirector = String(employee.role || '').trim().toLocaleLowerCase() === 'farm director';
                        if ((workingDays > 5 || isFarmDirector) && !seniorApprover) {
                            throw new Error(isFarmDirector ? 'director_annual_approval_requires_ceo_owner' : 'annual_approval_requires_ceo_owner');
                        }
                        if (!seniorApprover && role !== 'MANAGER') throw new Error('manager_approval_required');
                        const annualStart = timestampMillis(request.startDate);
                        const leaveYear = annualStart === null ? NaN : new Date(annualStart).getUTCFullYear();
                        const allRequests = await transaction.get(leaveRequests);
                        const used = approvedAnnualUsed(allRequests, String(request.employeeId), leaveYear);
                        const entitlement = Math.max(0, Number(employee.leaveEntitlementDays) || 0);
                        if (workingDays > entitlement - used) throw new Error('annual_balance_exceeded');
                    } else if (request.type === 'MEDICAL') {
                        if (workingDays > 3 && !seniorApprover) throw new Error('medical_approval_requires_ceo_owner');
                        if (workingDays <= 3 && !seniorApprover && role !== 'MANAGER' && role !== 'COMPLIANCE_OFFICER') throw new Error('manager_approval_required');
                    } else {
                        throw new Error('leave_type_invalid');
                    }
                    // Harvest-period escalation remains manual in v1 because no harvest calendar exists.
                }

                const updates = { status: decision, approvedBy: uid, decidedAt: now.toMillis(), updatedAt: now };
                transaction.update(requestRef, updates);
                return { ...request, ...updates, leaveId };
            });
            try {
                const employeeId = String(decided.employeeId || '');
                const requesterSnapshot = await employees.doc(employeeId).get();
                const requester = requesterSnapshot.data() || {};
                const employeeName = String(requester.name || employeeId);
                const requesterUser = await findUserByEmployeeId(employeeId);
                const supervisor = await findSupervisorForArea(requester.workArea);
                const recipientByUid = new Map<string, Record<string, unknown>>();
                const addRecipient = (recipient: Record<string, any> | null | undefined) => {
                    if (!recipient?.uid || recipient.uid === uid) return;
                    recipientByUid.set(String(recipient.uid), {
                        recipientUid: String(recipient.uid),
                        isRequester: recipient.uid === requesterUser?.uid,
                        type: 'LEAVE_REQUEST_DECIDED',
                        leaveId,
                        employeeId,
                        employeeName,
                        leaveType: decided.type,
                        startDate: decided.startDate,
                        endDate: decided.endDate,
                        workingDays: decided.workingDays,
                        decision,
                        reason: decision === 'REJECTED' && typeof params.reason === 'string' ? params.reason : null,
                    });
                };
                addRecipient(requesterUser);
                if (supervisor && supervisor.uid !== requesterUser?.uid && supervisor.uid !== uid) addRecipient(supervisor);
                await writeLeaveNotifications([...recipientByUid.values()]);
            } catch (notificationError) {
                console.error('Could not write leave-request decision notifications:', notificationError);
            }
            return response(200, { leaveRequest: normalizeLeaveRequest(leaveId, decided) });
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
        const isLeaveValidation = /^(employee_not_found|employee_not_active|leave_type_invalid|leave_date_invalid|leave_date_order_invalid|leave_reason_invalid|annual_leave_requires_3_days_notice|annual_balance_exceeded|leave_id_invalid|leave_decision_invalid|leave_request_not_found|leave_request_not_pending|director_annual_approval_requires_ceo_owner|annual_approval_requires_ceo_owner|medical_approval_requires_ceo_owner|manager_approval_required|senior_leave_requires_ceo_owner|ceo_leave_requires_owner|area_manager_required)$/.test(message);
        const isValidation = /^(name_required|role_required|fixed_days_required|monthly_salary_invalid|start_date_invalid|leave_entitlement_invalid|status_invalid|work_area_invalid|senior_team_invalid|employee_id_invalid|month_invalid)$/.test(message);
        // The current portal API wrapper discards non-2xx response bodies, so return leave validation errors in-band for clear UI feedback.
        if (isLeaveValidation) return response(200, { error: message });
        return response(isValidation ? 400 : 500, { error: message });
    }
};
