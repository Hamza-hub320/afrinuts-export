import type { Handler, HandlerEvent } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { authenticate, normalizeBusinessRoles } from './_lib/auth';

// Initialize Firebase Admin (only once)
if (!getApps().length) {
    initializeApp({
        credential: cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        }),
    });
}

const auth = getAuth();
const db = getFirestore();

const INVESTOR_TIERS = ['PROSPECT', 'NDA_SIGNED', 'INVESTED'] as const;
type InvestorTier = typeof INVESTOR_TIERS[number];
const LOGIN_ROLES = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'FIELD_OFFICER', 'WORKER', 'INVESTOR', 'SUPERVISOR', 'OPERATOR', 'FORKLIFT_OPERATOR'];
const BUSINESS_ROLES = ['CFO', 'COO', 'NDC_MANAGER', 'FARM_DIRECTOR', 'COMMERCIAL_DIRECTOR', 'CTO', 'COMPLIANCE_OFFICER', 'HR', 'OWNER', 'CEO', 'QC_OFFICER', 'SUPERVISOR', 'FIELD_SUPERVISOR', 'NDC_SUPERVISOR'];

export const handler: Handler = async (event: HandlerEvent) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };

    if (event.httpMethod === 'OPTIONS') {
        return {statusCode: 200, headers, body: ''};
    }

    try {
        const {action, uid, role} = JSON.parse(event.body || '{}');

        const gate = await authenticate(event);
        if (gate.ok === false) return { statusCode: gate.statusCode, headers, body: JSON.stringify({ error: gate.error }) };
        if (gate.actor.farmId !== '1') return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
        const decoded = { uid: gate.actor.uid };

        if (action === 'listUsers') {
            if (gate.actor.role !== 'OWNER') return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            const firestoreSnapshot = await db.collection('users').get();

            const firestoreUsers = firestoreSnapshot.docs.map(doc => {
                const data = doc.data();
                return {
                    uid: doc.id,
                    email: data.email || '',
                    displayName: data.name || data.displayName || '',
                    role: data.role || '',
                    businessRoles: normalizeBusinessRoles(data.businessRoles),
                    investorTier: data.investorTier ?? null,
                    disabled: data.isActive === false,
                    lastSignIn: data.lastLoginAt || null,
                    lastLoginDevice: data.lastLoginDevice || null,
                    createdAt: data.createdAt || null,
                    bio: data.bio || null,
                    company: data.company || null,
                    title: data.title || null,
                    phone: data.phone || null,
                };
            });

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({users: firestoreUsers}),
            };
        }

        if (action === 'listEligibleOwners') {
            const allowed = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER'];
            if (!['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'].includes(gate.actor.role)) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            const snapshot = await db.collection('users').get();
            const users = snapshot.docs.filter(doc => allowed.includes(doc.data().role) && doc.data().isActive !== false)
                .map(doc => ({ uid: doc.id, displayName: doc.data().name || doc.data().displayName || '', role: doc.data().role }));
            return { statusCode: 200, headers, body: JSON.stringify({ users }) };
        }

        // Protected actions — require OWNER role from Firestore
        const userDoc = await db.collection('users').doc(decoded.uid).get();
        const userRole = userDoc.exists ? userDoc.data()?.role : null;

        if (userRole !== 'OWNER' || gate.actor.role !== 'OWNER') {
            return {statusCode: 403, headers, body: JSON.stringify({error: 'Only owners can manage users'})};
        }

        // ============================================================
        // Part D — admin_events recorder. Top-level collection
        // admin_events/{eventId}; farmId is a field on each doc.
        // ============================================================
        const recordAdminEvent = async (evt: {
            type: 'ROLE_CHANGED' | 'BUSINESS_ROLES_CHANGED' | 'ACCOUNT_CREATED' | 'ACCOUNT_DISABLED' | 'ACCOUNT_ENABLED' | 'INVESTOR_TIER_CHANGED';
            targetUid: string;
            targetEmail: string;
            fromRole?: string | null;
            toRole?: string | null;
            reason?: string;
            fromTier?: InvestorTier | null;
            toTier?: InvestorTier | null;
        }) => {
            await db.collection('admin_events').add({
                type: evt.type,
                actorUid: decoded.uid,
                actorEmail: (await auth.getUser(decoded.uid)).email || '',
                actorRole: userRole,
                targetUid: evt.targetUid,
                targetEmail: evt.targetEmail,
                ...(evt.type !== 'INVESTOR_TIER_CHANGED' && {
                    fromRole: evt.fromRole ?? null,
                    toRole: evt.toRole ?? null,
                }),
                ...(evt.reason !== undefined && {reason: evt.reason}),
                ...(evt.type === 'INVESTOR_TIER_CHANGED' && {
                    fromTier: evt.fromTier ?? null,
                    toTier: evt.toTier ?? null,
                }),
                at: Date.now(),
                farmId: '1',
            });
        };

        if (action === 'setInvestorTier' && uid) {
            const {investorTier: newTier} = JSON.parse(event.body || '{}');
            if (!INVESTOR_TIERS.includes(newTier)) {
                return {statusCode: 400, headers, body: JSON.stringify({error: 'Invalid investor tier'})};
            }

            const targetDoc = await db.collection('users').doc(uid).get();
            const targetData = targetDoc.data() || {};
            if (!targetDoc.exists || targetData.role !== 'INVESTOR') {
                return {statusCode: 400, headers, body: JSON.stringify({error: 'Target user must have INVESTOR role'})};
            }

            const fromTier = (targetData.investorTier ?? null) as InvestorTier | null;
            if (fromTier === newTier) {
                return {statusCode: 200, headers, body: JSON.stringify({success: true, unchanged: true})};
            }

            await db.collection('users').doc(uid).update({investorTier: newTier});
            await recordAdminEvent({
                type: 'INVESTOR_TIER_CHANGED',
                targetUid: uid,
                targetEmail: targetData.email || '',
                fromTier,
                toTier: newTier,
            });
            return {statusCode: 200, headers, body: JSON.stringify({success: true})};
        }

        if (action === 'setRole' && uid && role) {
            if (!LOGIN_ROLES.includes(role)) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid role' }) };
            if (uid === decoded.uid && role !== 'OWNER') return { statusCode: 400, headers, body: JSON.stringify({ error: 'Cannot demote yourself' }) };
            const targetDoc = await db.collection('users').doc(uid).get();
            if (!targetDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'User not found' }) };
            const fromRole = targetDoc.exists ? (targetDoc.data()?.role ?? null) : null;
            const targetEmail = targetDoc.exists ? (targetDoc.data()?.email || '') : '';
            if (fromRole === 'OWNER' && role !== 'OWNER') {
                const owners = await db.collection('users').where('role', '==', 'OWNER').get();
                if (owners.docs.filter(doc => doc.data().isActive !== false).length <= 1) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Cannot demote the last active owner' }) };
            }

            const currentBusinessRoles = normalizeBusinessRoles(targetDoc.data()?.businessRoles);
            const businessRoles = role === 'SUPERVISOR' ? currentBusinessRoles : currentBusinessRoles.filter(value => value !== 'FIELD_SUPERVISOR' && value !== 'NDC_SUPERVISOR');
            await db.collection('users').doc(uid).update({role, businessRoles});
            await recordAdminEvent({
                type: 'ROLE_CHANGED',
                targetUid: uid,
                targetEmail,
                fromRole,
                toRole: role,
            });
            return {statusCode: 200, headers, body: JSON.stringify({success: true})};
        }

        if (action === 'setBusinessRoles' && uid) {
            const requestBody = JSON.parse(event.body || '{}');
            const targetDoc = await db.collection('users').doc(uid).get();
            if (!targetDoc.exists) {
                return {statusCode: 404, headers, body: JSON.stringify({error: 'User not found'})};
            }
            const targetData = targetDoc.data() || {};
            const businessRoles = normalizeBusinessRoles(requestBody.businessRoles);
            if (businessRoles.some(value => !BUSINESS_ROLES.includes(value))) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid business role' }) };
            const hasField = businessRoles.includes('FIELD_SUPERVISOR');
            const hasNdc = businessRoles.includes('NDC_SUPERVISOR');
            if ((hasField || hasNdc) && targetData.role !== 'SUPERVISOR') return { statusCode: 400, headers, body: JSON.stringify({ error: 'Supervisor area roles require the Supervisor login role' }) };
            if (hasField && hasNdc) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Choose one supervisor area' }) };
            const fromBusinessRoles = normalizeBusinessRoles(targetData.businessRoles);
            await db.collection('users').doc(uid).update({businessRoles});
            await recordAdminEvent({
                type: 'BUSINESS_ROLES_CHANGED',
                targetUid: uid,
                targetEmail: targetData.email || '',
                reason: `Business roles: ${fromBusinessRoles.join(', ') || '(none)'} → ${businessRoles.join(', ') || '(none)'}`,
            });
            return {statusCode: 200, headers, body: JSON.stringify({success: true, businessRoles})};
        }

        if (action === 'disableUser' && uid) {
            const {reason} = JSON.parse(event.body || '{}');
            const targetDoc = await db.collection('users').doc(uid).get();
            if (!targetDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'User not found' }) };
            if (uid === decoded.uid) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Cannot disable yourself' }) };
            if (targetDoc.data()?.role === 'OWNER') {
                const owners = await db.collection('users').where('role', '==', 'OWNER').get();
                if (owners.docs.filter(doc => doc.data().isActive !== false && doc.id !== uid).length === 0) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Cannot disable the last active owner' }) };
            }
            const targetEmail = targetDoc.exists ? (targetDoc.data()?.email || '') : '';

            await auth.updateUser(uid, { disabled: true });
            await auth.revokeRefreshTokens(uid);
            await db.collection('users').doc(uid).update({isActive: false});
            await recordAdminEvent({
                type: 'ACCOUNT_DISABLED',
                targetUid: uid,
                targetEmail,
                reason,
            });
            return {statusCode: 200, headers, body: JSON.stringify({success: true})};
        }

        if (action === 'enableUser' && uid) {
            const targetDoc = await db.collection('users').doc(uid).get();
            if (!targetDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'User not found' }) };
            const targetEmail = targetDoc.exists ? (targetDoc.data()?.email || '') : '';

            await auth.updateUser(uid, { disabled: false });
            await auth.revokeRefreshTokens(uid);
            await db.collection('users').doc(uid).update({isActive: true});
            await recordAdminEvent({
                type: 'ACCOUNT_ENABLED',
                targetUid: uid,
                targetEmail,
            });
            return {statusCode: 200, headers, body: JSON.stringify({success: true})};
        }

        if (action === 'createUser') {
            const {email: newEmail, role: newRole, investorTier: requestedInvestorTier, businessRoles: requestedBusinessRoles} = JSON.parse(event.body || '{}');
            const businessRoles = normalizeBusinessRoles(requestedBusinessRoles);
            if (businessRoles.some(value => !BUSINESS_ROLES.includes(value))) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid business role' }) };
            if ((businessRoles.includes('FIELD_SUPERVISOR') || businessRoles.includes('NDC_SUPERVISOR')) && newRole !== 'SUPERVISOR')
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'Supervisor area roles require the Supervisor login role' }) };
            if (businessRoles.includes('FIELD_SUPERVISOR') && businessRoles.includes('NDC_SUPERVISOR'))
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'Choose one supervisor area' }) };
            if (!newEmail || !newRole) {
                return {statusCode: 400, headers, body: JSON.stringify({error: 'email and role required'})};
            }
            if (requestedInvestorTier != null && !INVESTOR_TIERS.includes(requestedInvestorTier)) {
                return {statusCode: 400, headers, body: JSON.stringify({error: 'Invalid investor tier'})};
            }
            const tierToStore: InvestorTier | null = newRole === 'INVESTOR'
                ? (requestedInvestorTier || 'NDA_SIGNED')
                : null;
            if (!LOGIN_ROLES.includes(newRole)) {
                return {statusCode: 400, headers, body: JSON.stringify({error: `Invalid role: ${newRole}`})};
            }

            let existingUser: any = null;
            try {
                existingUser = await auth.getUserByEmail(newEmail);
            } catch (lookupErr: any) {
                if (lookupErr.code !== 'auth/user-not-found') {
                    throw lookupErr;
                }
            }

            if (existingUser) return { statusCode: 409, headers, body: JSON.stringify({ error: 'Auth account already exists; use enableUser or review the existing record' }) };

            const createdUser = await auth.createUser({email: newEmail});
            await db.collection('users').doc(createdUser.uid).set({
                role: newRole,
                isActive: true,
                createdAt: Date.now(),
                farmId: '1',
                email: newEmail,
                investorTier: tierToStore,
                ...(requestedBusinessRoles != null && {businessRoles}),
            });
            await recordAdminEvent({
                type: 'ACCOUNT_CREATED',
                targetUid: createdUser.uid,
                targetEmail: newEmail,
                toRole: newRole,
            });
            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({
                    success: true,
                    uid: createdUser.uid,
                    email: newEmail,
                    role: newRole,
                    existed: false
                }),
            };
        }

        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid action' }) };
    } catch (error: any) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: error.message }),
        };
    }
};
