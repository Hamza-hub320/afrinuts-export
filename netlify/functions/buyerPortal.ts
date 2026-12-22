import { canReadProcessingQueue, processingQueueStatus } from './_lib/processingQueueStatus';
import { isCancelledBatch } from './_lib/cancelledBatch';
import type { Handler, HandlerEvent } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { buyerDocuments } from './_lib/traceDocuments';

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

async function getViewerUid(event: HandlerEvent): Promise<string | null> {
    const authHeader = event.headers.authorization || event.headers.Authorization;
    if (!authHeader?.startsWith('Bearer ')) return null;

    try {
        const { getAuth } = await import('firebase-admin/auth');
        const token = authHeader.replace('Bearer ', '');
        const decoded = await getAuth().verifyIdToken(token);
        return decoded.uid;
    } catch (err) {
        console.warn('Invalid auth token:', err);
        return null;
    }
}

interface BuyerRecord {
    id: string;
    uid?: string;
    email: string;
    companyName: string;
    contactPerson: string;
    allowedBatchIds: string[];
    allowedMasterBatchIds: string[];
    isActive: boolean;
}

async function getBuyerRecord(fid: string, uid: string): Promise<BuyerRecord | null> {
    let snapshot = await db.collection('farms').doc(fid).collection('buyers').where('uid', '==', uid).where('isActive', '==', true).limit(1).get();

    if (!snapshot.empty) {
        const doc = snapshot.docs[0];
        const data = doc.data() as any;
        return {
            id: doc.id, uid: data.uid, email: data.email, companyName: data.companyName,
            contactPerson: data.contactPerson,
            allowedBatchIds: data.allowedBatchIds || [],
            allowedMasterBatchIds: data.allowedMasterBatchIds || [],
            isActive: data.isActive,
        };
    }

    try {
        const { getAuth } = await import('firebase-admin/auth');
        const userRecord = await getAuth().getUser(uid);
        const email = userRecord.email;

        if (email) {
            snapshot = await db.collection('farms').doc(fid).collection('buyers').where('email', '==', email).where('isActive', '==', true).limit(1).get();
            if (!snapshot.empty) {
                const buyerDoc = snapshot.docs[0];
                await buyerDoc.ref.update({ uid, lastLoginAt: new Date().toISOString() });
                const data = buyerDoc.data() as any;
                return {
                    id: buyerDoc.id, uid, email: data.email, companyName: data.companyName,
                    contactPerson: data.contactPerson,
                    allowedBatchIds: data.allowedBatchIds || [],
                    allowedMasterBatchIds: data.allowedMasterBatchIds || [],
                    isActive: data.isActive,
                };
            }
        }
    } catch (err) {
        console.warn('Email lookup failed:', err);
    }
    return null;
}

// ── Consent gate for farmer PII shown to buyers ──
// Returns only the fields the farmer consented to share. Missing scopes
// get a safe fallback so the UI doesn't break — the buyer sees a proper
// anonymized view rather than a null-checking mess in every component.
function buildGatedFarmer(supplier: any): any {
    if (!supplier) return null;

    // Withdrawal overrides everything — treat as fully withdrawn
    const withdrawn = !!supplier.dataConsentWithdrawnDate;

    const scopes = new Set<string>(
        withdrawn ? [] : (Array.isArray(supplier.dataConsentScope) ? supplier.dataConsentScope : [])
    );
    const consentGiven = supplier.dataConsentGiven === true && !withdrawn;

    const hasIdentity = consentGiven && scopes.has('identity');
    const hasLocation = consentGiven && scopes.has('location');
    const hasPhoto = consentGiven && scopes.has('photo');

    // Base shape — always returned, so the UI can render a consistent card
    return {
        // Stable, non-identifying ID — safe to expose
        id: supplier.id,

        // ── Identity gate ──
        name: hasIdentity ? (supplier.contactPerson || 'Farmer') : 'Verified Farmer',
        role: supplier.type?.replace(/_/g, ' ') || 'Farmer',
        bio: hasIdentity ? (supplier.bio || 'Dedicated cashew farmer in the Odienné region.') : null,
        quote: hasIdentity ? (supplier.quote || null) : null,
        yearsFarming: hasIdentity && supplier.yearsFarming ? `${supplier.yearsFarming}+ years` : null,

        // ── Photo gate ──
        photo: hasPhoto ? (supplier.photoUrl || '') : '',

        // ── Location gate ──
        // `location` here is the string label (e.g. "Odienné · Block 3").
        // Precise GPS coordinates are handled separately in the batch object.
        location: hasLocation ? (supplier.location || 'Odienné') : 'Côte d\'Ivoire',

        // ── Non-identifying flags (always safe to expose) ──
        // These describe how the crop was grown, not who grew it.
        // Agronomic facts are already implied by the batch's certifications
        // and quality grade. No consent needed to show them.
        traceLevel: supplier.traceLevel || null,
        cooperative: supplier.type === 'COOPERATIVE' ? supplier.name : null,

        // ── Consent state (boolean flags, not the record) ──
        // The buyer sees *that* consent exists for the fields they can see,
        // but not the signed record (dates, version, text, who signed it).
        consentShared: {
            identity: hasIdentity,
            location: hasLocation,
            photo: hasPhoto,
        },
    };
}


// ── Helper: find another buyer that already owns a given batch / master ──
async function findBuyerOwner(
    fid: string,
    id: string,
    kind: 'batch' | 'master',
    excludeBuyerId: string
): Promise<{ id: string; companyName: string; viaMaster?: string } | null> {
    // ── 1. Direct ownership (respect excludeBuyerId — allows self-removal) ──
    const directField = kind === 'master' ? 'allowedMasterBatchIds' : 'allowedBatchIds';
    const direct = await db
        .collection('farms').doc(fid)
        .collection('buyers')
        .where(directField, 'array-contains', id)
        .limit(5)
        .get();
    for (const doc of direct.docs) {
        if (doc.id === excludeBuyerId) continue;
        const data = doc.data();
        return { id: doc.id, companyName: data.companyName || 'another buyer' };
    }

    // ── 2. If we're checking a batch, check whether it lives inside ANY bulk ──
    //     regardless of whether that bulk belongs to the current buyer or
    //     someone else. Child batches are properties of the bulk, not the
    //     buyer — they can never be individually assigned while the bulk exists.
    if (kind === 'batch') {
        const mastersSnap = await db
            .collection('farms').doc(fid)
            .collection('master_traceability')
            .get();

        const parentMasters: string[] = [];
        mastersSnap.docs.forEach(m => {
            const children = parseMasterBatchNumbers(m.data().batchNumbers);
            if (children.includes(id)) parentMasters.push(m.data().masterBatchNumber);
        });

        if (parentMasters.length > 0) {
            const ownersSnap = await db
                .collection('farms').doc(fid)
                .collection('buyers')
                .where('allowedMasterBatchIds', 'array-contains-any', parentMasters.slice(0, 10))
                .limit(5)
                .get();

            // If the parent bulk is assigned to ANYONE (including excludeBuyerId),
            // the child is locked. No `continue` here.
            for (const doc of ownersSnap.docs) {
                const data = doc.data();
                return {
                    id: doc.id,
                    companyName: data.companyName || 'another buyer',
                    viaMaster: parentMasters[0],
                };
            }
        }
    }

    return null;
}

// ── Helper: check if the viewer is an admin (reuses users/{uid}.role) ──
const ADMIN_ROLES = new Set(['OWNER', 'CEO', 'MANAGER']);

async function isAdmin(uid: string): Promise<boolean> {
    const userDoc = await db.collection('users').doc(uid).get();
    if (!userDoc.exists) return false;
    const role = userDoc.data()?.role;
    return typeof role === 'string' && ADMIN_ROLES.has(role);
}

// ── Role hierarchy ──────────────────────────────────────────
const ROLE_RANK: Record<string, number> = { OWNER: 2, CEO: 2, MANAGER: 1 };

async function getUserProfile(uid: string): Promise<{ role: string; name: string; email?: string } | null> {
    const doc = await db.collection('users').doc(uid).get();
    if (!doc.exists) return null;
    const data = doc.data() || {};
    if (typeof data.role !== 'string' || !ROLE_RANK[data.role]) return null;
    return {
        role: data.role,
        name: data.name || data.email || 'Admin',
        email: data.email,
    };
}

async function resolveUserEmail(uid: string): Promise<string> {
    const profile = await getUserProfile(uid);
    if (profile?.email) return profile.email;
    try {
        const { getAuth } = await import('firebase-admin/auth');
        return (await getAuth().getUser(uid)).email || '';
    } catch (err) {
        console.warn('Could not resolve user email:', err);
        return '';
    }
}

async function canApprove(
    approverUid: string,
    requesterUid: string
): Promise<{ ok: boolean; reason?: string }> {
    if (approverUid === requesterUid) {
        return { ok: false, reason: 'cannot_approve_own_request' };
    }
    const approver = await getUserProfile(approverUid);
    const requester = await getUserProfile(requesterUid);
    if (!approver) return { ok: false, reason: 'approver_not_an_admin' };
    if (!requester) return { ok: false, reason: 'requester_not_an_admin' };

    const approverRank = ROLE_RANK[approver.role];
    const requesterRank = ROLE_RANK[requester.role];

    // Strictly higher rank can approve
    if (approverRank > requesterRank) return { ok: true };

    // Same-rank admins may cross-approve; self-approval is blocked above.
    if (approverRank === requesterRank && (approver.role === 'OWNER' || approver.role === 'CEO' || approver.role === 'MANAGER')) return { ok: true };

    return {
        ok: false,
        reason:
            approverRank === requesterRank
                ? 'same_role_cannot_approve'
                : 'insufficient_role_to_approve',
    };
}

async function canWithdraw(
    viewerUid: string,
    pending: { requestedBy?: string }
): Promise<{ ok: boolean; reason?: string }> {
    const viewer = await getUserProfile(viewerUid);
    if (!viewer) return { ok: false, reason: 'withdrawer_not_an_admin' };
    if (viewerUid === pending.requestedBy || viewer.role === 'OWNER' || viewer.role === 'CEO') {
        return { ok: true };
    }
    return { ok: false, reason: 'not_requester_or_senior' };
}

// ── Helper: get child batch numbers for a given master batch number ──
async function getMasterChildBatches(fid: string, masterBatchNumber: string): Promise<string[]> {
    const snap = await db
        .collection('farms').doc(fid)
        .collection('master_traceability')
        .where('masterBatchNumber', '==', masterBatchNumber)
        .limit(1)
        .get();
    if (snap.empty) return [];
    return parseMasterBatchNumbers(snap.docs[0].data().batchNumbers);
}

// ── Helper: generate a buyer document ID ───────────────────
function generateBuyerId(): string {
    const ts = Date.now();
    const rand = Math.random().toString(36).substring(2, 8);
    return `buyer_${ts}_${rand}`;
}

async function getSaleOfferBatchDetails(fid: string, batchIds: string[], includeEligibilityDetails = false): Promise<any[]> {
    return Promise.all(batchIds.map(async batchId => {
        const [rcn, kernel] = await Promise.all([
            db.collection('farms').doc(fid).collection('rcn_quality_batches')
                .where('batchNumber', '==', batchId).limit(1).get(),
            db.collection('farms').doc(fid).collection('kernel_quality_batches')
                .where('batchNumber', '==', batchId).limit(1).get(),
        ]);
        const docs = [...rcn.docs, ...kernel.docs].filter(doc => !isCancelledBatch(doc.data()));
        docs.sort((a, b) => {
            const aHasQc = Number(a.get('kernelQcDate') || 0) > 0;
            const bHasQc = Number(b.get('kernelQcDate') || 0) > 0;
            if (aHasQc !== bHasQc) return aHasQc ? -1 : 1;
            if (a.ref.parent.id === 'rcn_quality_batches' && b.ref.parent.id !== 'rcn_quality_batches') return -1;
            if (b.ref.parent.id === 'rcn_quality_batches' && a.ref.parent.id !== 'rcn_quality_batches') return 1;
            return 0;
        });
        const doc = docs[0];
        if (!doc) return null;
        const data = doc.data();
        const weightKg = Number(data.weightKg) || 0;
        const kernelOutputKg = Number(data.kernelOutputKg) || 0;
        const numericBatchId = String(data.id ?? doc.id);
        const stageSnapshot = await db.collection('farms').doc(fid).collection('processing_stage_records')
            .where('batchId', '==', numericBatchId).get();
        const stageRecords = stageSnapshot.docs.map(stageDoc => stageDoc.data());
        const packedStage = stageRecords.find(stage => Number(stage.stage) === 9);
        const packed = Boolean(packedStage);
        const packedWeightKg = packed ? Number(packedStage.outputWeightKg) || 0 : null;
        const inProcess = stageRecords.length > 0 && !packed;
        const kernelQcVerdict = data.kernelQcVerdict ?? null;
        const kernelQcDate = Number(data.kernelQcDate) || 0;
        const kernelMoistureContent = Number(data.kernelMoistureContent) || 0;
        const saleWeightKg = getSaleWeightKg({
            packed,
            packedWeightKg,
            productType: data.productType,
            kernelOutputKg,
            weightKg,
        });
        return {
            batchId: data.batchNumber || batchId,
            qualityGrade: data.qualityGrade ?? null,
            korGPerKg: data.korGPerKg ?? null,
            moistureContent: data.moistureContent ?? null,
            nutCount: data.nutCountPerKg ?? null,
            weightKg,
            kernelOutputKg,
            productType: data.productType ?? null,
            saleWeightKg,
            ...(includeEligibilityDetails ? {
                packed,
                packedWeightKg,
                inProcess,
                kernelQcVerdict,
                kernelQcDate,
                kernelMoistureContent,
            } : {}),
        };
    })).then(rows => rows.filter(Boolean));
}

const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char] || char));

function extractCountry(destination: string | undefined | null): string | null {
    if (!destination) return null;
    const parts = destination.split(',').map(p => p.trim()).filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 1] : parts[0];
}

function parseDocuments(traceability: any): Record<string, any> {
    if (!traceability?.documents) return {};
    try {
        return typeof traceability.documents === 'string' ? JSON.parse(traceability.documents) : traceability.documents || {};
    } catch { return {}; }
}

function parseTestResults(batchData: any): Record<string, any> {
    if (!batchData.testResults) return {};
    try {
        return typeof batchData.testResults === 'string' ? JSON.parse(batchData.testResults) : batchData.testResults || {};
    } catch { return {}; }
}

function isBatchInspected(batchData: any): boolean {
    return (batchData.qualityScore ?? 0) > 0 || (batchData.moistureContent ?? 0) > 0 || (batchData.defectiveRate ?? 0) > 0 || (batchData.kernelRatio ?? 0) > 0;
}

function parseMasterBatchNumbers(raw: any): string[] {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try { return JSON.parse(String(raw)); } catch { return []; }
}

function hasMeasuredKernelQcPass(batch: any): boolean {
    return batch.kernelQcVerdict === 'PASS'
        && Number(batch.kernelQcDate) > 0
        && Number(batch.kernelMoistureContent) > 0;
}

function isSaleBatchEligible(batch: any, availability: any): boolean {
    if (!['PREMIUM', 'STANDARD'].includes(batch.qualityGrade)
        || availability?.isTraced !== true
        || availability?.isAssigned === true
        || availability?.isSold === true
        || availability?.isReceived === true
        || availability?.isActiveOffer === true) return false;

    if (batch.inProcess === true) return false;
    if (batch.packed === true) return hasMeasuredKernelQcPass(batch);
    if (batch.productType === 'KERNEL') {
        return hasMeasuredKernelQcPass(batch) && Number(batch.kernelOutputKg) > 0;
    }
    return batch.productType === 'RCN';
}

function getSaleWeightKg(batch: any): number {
    if (batch.packed === true) return Number(batch.packedWeightKg) || 0;
    if (batch.productType === 'KERNEL') {
        return Number(batch.kernelOutputKg) > 0 ? Number(batch.kernelOutputKg) : 0;
    }
    return Number(batch.weightKg) || 0;
}

async function getBatchAvailability(fid: string, batchNumbers: string[]): Promise<Record<string, { isTraced: boolean; isAssigned: boolean; isSold: boolean; isReceived: boolean; isActiveOffer: boolean }>> {
    const ids = [...new Set(batchNumbers.filter(Boolean))];
    if (ids.length === 0) return {};

    const farmRef = db.collection('farms').doc(fid);
    const [buyersSnapshot, mastersSnapshot, offersSnapshot] = await Promise.all([
        farmRef.collection('buyers').get(),
        farmRef.collection('master_traceability').get(),
        farmRef.collection('sale_offers').where('status', 'in', ['PENDING', 'ACCEPTED']).get(),
    ]);
    const individualTraceSnapshots = await Promise.all(Array.from({ length: Math.ceil(ids.length / 10) }, (_, index) =>
        farmRef.collection('batch_traceability').where('batchNumber', 'in', ids.slice(index * 10, index * 10 + 10)).get()
    ));

    const assignedBatchIds = new Set<string>();
    const assignedMasterIds = new Set<string>();
    const pendingBatchIds = new Set<string>();
    const pendingMasterIds = new Set<string>();
    buyersSnapshot.docs.forEach(doc => {
        const buyer = doc.data();
        (Array.isArray(buyer.allowedBatchIds) ? buyer.allowedBatchIds : []).forEach((id: string) => assignedBatchIds.add(id));
        (Array.isArray(buyer.allowedMasterBatchIds) ? buyer.allowedMasterBatchIds : []).forEach((id: string) => assignedMasterIds.add(id));
        (Array.isArray(buyer.pendingAssignments) ? buyer.pendingAssignments : []).forEach((pending: any) => {
            if (pending.status !== 'pending' || !Array.isArray(pending.items)) return;
            const target = pending.kind === 'master' ? pendingMasterIds : pendingBatchIds;
            pending.items.forEach((id: string) => target.add(id));
        });
    });

    const tracedBatchIds = new Set<string>();
    const receivedBatchIds = new Set<string>();
    const parentMastersByBatch = new Map<string, string[]>();
    mastersSnapshot.docs.forEach(doc => {
        const master = doc.data();
        const masterId = String(master.masterBatchNumber || '');
        parseMasterBatchNumbers(master.batchNumbers).forEach(batchId => {
            tracedBatchIds.add(batchId);
            if (Number(master.receivedAt ?? 0) > 0) receivedBatchIds.add(batchId);
            const parents = parentMastersByBatch.get(batchId) || [];
            if (masterId) parents.push(masterId);
            parentMastersByBatch.set(batchId, parents);
        });
    });
    individualTraceSnapshots.forEach(snapshot => snapshot.docs.forEach(doc => {
        const trace = doc.data();
        const batchId = trace.batchNumber;
        if (typeof batchId === 'string') {
            tracedBatchIds.add(batchId);
            if (Number(trace.receivedAt ?? 0) > 0) receivedBatchIds.add(batchId);
        }
    }));

    const revenueSnapshots = await Promise.all(Array.from({ length: Math.ceil(ids.length / 10) }, (_, index) =>
        farmRef.collection('revenues').where('batchNumber', 'in', ids.slice(index * 10, index * 10 + 10)).get()
    ));
    const soldBatchIds = new Set<string>();
    revenueSnapshots.forEach(snapshot => snapshot.docs.forEach(doc => {
        const batchId = doc.data().batchNumber;
        if (typeof batchId === 'string') soldBatchIds.add(batchId);
    }));

    const activeOfferBatchIds = new Set<string>();
    offersSnapshot.docs.forEach(doc => {
        const offer = doc.data();
        (Array.isArray(offer.batchIds) ? offer.batchIds : []).forEach((batchId: unknown) => {
            if (typeof batchId === 'string') activeOfferBatchIds.add(batchId);
        });
    });

    return Object.fromEntries(ids.map(batchId => {
        const parentMasters = parentMastersByBatch.get(batchId) || [];
        const assignedThroughMaster = parentMasters.some(masterId => assignedMasterIds.has(masterId) || pendingMasterIds.has(masterId));
        return [batchId, {
            isTraced: tracedBatchIds.has(batchId),
            isAssigned: assignedBatchIds.has(batchId) || pendingBatchIds.has(batchId) || assignedThroughMaster,
            isSold: soldBatchIds.has(batchId),
            isReceived: receivedBatchIds.has(batchId),
            isActiveOffer: activeOfferBatchIds.has(batchId),
        }];
    }));
}

function toIsoDateOrNull(value: unknown): string | null {
    if (value == null || value === '') return null;
    try {
        const date = typeof value === 'object' && value !== null && 'toDate' in value
            ? (value as { toDate: () => Date }).toDate()
            : new Date(value as string | number);
        return Number.isFinite(date.getTime()) ? date.toISOString() : null;
    } catch {
        return null;
    }
}

function parseBuyerArray(value: unknown): any[] {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function effectiveCertificationStatus(data: any, now: number): string {
    const status = data.status || 'NOT_STARTED';
    const expiryDate = Number(data.expiryDate ?? 0);
    return status === 'CERTIFIED' && expiryDate > 0 && expiryDate < now ? 'EXPIRED' : status;
}

function buyerMilestones(statusHistoryJson: unknown, targetDateValue: unknown) {
    const labels: Record<string, string> = {
        IN_PROGRESS: 'Preparation started',
        AUDIT_READY: 'Audit ready',
        CERTIFIED: 'Certified',
        SUSPENDED: 'Suspended',
        EXPIRED: 'Expired',
    };
    const milestones = parseBuyerArray(statusHistoryJson).flatMap(event => {
        const date = Number(event?.date ?? 0);
        if (!(date > 0)) return [];
        const label = event?.fromStatus == null ? 'Programme created' : labels[String(event?.toStatus || '').toUpperCase()];
        return label ? [{ label, date }] : [];
    });
    const targetDate = Number(targetDateValue ?? 0);
    if (targetDate > 0) milestones.push({ label: 'Target certification', date: targetDate });
    return milestones.sort((a, b) => a.date - b.date);
}

function buyerProgrammeShape(doc: FirebaseFirestore.DocumentSnapshot, now: number) {
    const data = doc.data() || {};
    return {
        certificationId: doc.id,
        certificationName: data.certificationName ?? '',
        effectiveStatus: effectiveCertificationStatus(data, now),
        certificationBody: data.certificationBody ?? '',
        scope: data.scope ?? '',
        targetDate: Number(data.targetDate ?? 0),
        approvalDate: Number(data.approvalDate ?? 0),
        expiryDate: Number(data.expiryDate ?? 0),
        milestones: buyerMilestones(data.statusHistoryJson, data.targetDate),
    };
}

function buyerEvidenceSummary(items: any[]) {
    const total = items.length;
    const closed = items.filter(item => String(item?.status || '').toUpperCase() === 'CLOSED').length;
    return { total, closed, open: total - closed, closurePct: total ? Math.round(closed / total * 100) : null };
}

function buyerSafeUrl(value: unknown): string | null {
    if (typeof value !== 'string' || !value) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
    } catch {
        return null;
    }
}

async function buyerComplianceProgramme(fid: string, certificationDoc: FirebaseFirestore.DocumentSnapshot) {
    const farmRef = db.collection('farms').doc(fid);
    const data = certificationDoc.data() || {};
    const programme = buyerProgrammeShape(certificationDoc, Date.now());
    if (programme.effectiveStatus !== 'CERTIFIED') return { programme };

    const documentsSnapshot = await farmRef.collection('documents')
        .where('certificationId', '==', certificationDoc.id)
        .get();
    const currentCertificate = documentsSnapshot.docs
        .filter(doc => {
            const document = doc.data();
            return String(document.documentType ?? '').toUpperCase() === 'CERTIFICATE'
                && Number(document.issueDate ?? 0) > 0;
        })
        .sort((a, b) => Number(b.data().issueDate ?? 0) - Number(a.data().issueDate ?? 0))[0];

    if (!currentCertificate || data.buyerPublishedCertificateId !== currentCertificate.id) return { programme };

    const [audits, inspections, verifications] = await Promise.all([
        farmRef.collection('audits').where('certificationId', '==', certificationDoc.id).get(),
        farmRef.collection('inspections').where('certificationId', '==', certificationDoc.id).get(),
        farmRef.collection('verifications').where('certificationId', '==', certificationDoc.id).get(),
    ]);
    const validated = (snapshot: FirebaseFirestore.QuerySnapshot) => snapshot.docs
        .filter(doc => Number(doc.data().validatedAt ?? 0) > 0);
    const supersededIds = (snapshot: FirebaseFirestore.QuerySnapshot) => new Set(
        snapshot.docs
            .map(doc => doc.data().supersedesId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0),
    );
    const auditSupersededIds = supersededIds(audits);
    const inspectionSupersededIds = supersededIds(inspections);
    const verificationSupersededIds = supersededIds(verifications);

    return {
        programme,
        certificate: {
            documentId: currentCertificate.id,
            documentName: currentCertificate.data().documentName ?? '',
            issueDate: Number(currentCertificate.data().issueDate ?? 0),
            expiryDate: Number(currentCertificate.data().expiryDate ?? 0),
            fileUrl: buyerSafeUrl(currentCertificate.data().fileUrl),
        },
        audits: validated(audits)
            .filter(doc => !auditSupersededIds.has(doc.id))
            .map(doc => {
                const record = doc.data();
                const findings = parseBuyerArray(record.findingsJson);
                return {
                    auditId: doc.id,
                    auditType: record.auditType ?? '',
                    auditDate: Number(record.auditDate ?? 0),
                    auditorName: record.auditorName ?? '',
                    auditorBody: record.auditorBody ?? '',
                    scope: record.scope ?? '',
                    status: record.status ?? '',
                    reportUrl: buyerSafeUrl(record.reportUrl),
                    findingsSummary: buyerEvidenceSummary(findings),
                };
            })
            .sort((a, b) => b.auditDate - a.auditDate),
        inspections: validated(inspections)
            .filter(doc => !inspectionSupersededIds.has(doc.id))
            .map(doc => {
                const record = doc.data();
                const actions = parseBuyerArray(record.correctiveActionsJson);
                return {
                    inspectionId: doc.id,
                    inspectionDate: Number(record.inspectionDate ?? 0),
                    inspectorName: record.inspectorName ?? '',
                    inspectorBody: record.inspectorBody ?? '',
                    status: record.status ?? '',
                    correctiveActionsSummary: buyerEvidenceSummary(actions),
                };
            })
            .sort((a, b) => b.inspectionDate - a.inspectionDate),
        verifications: validated(verifications)
            .filter(doc => !verificationSupersededIds.has(doc.id))
            .map(doc => {
                const record = doc.data();
                return {
                    verificationId: doc.id,
                    verificationType: record.verificationType ?? '',
                    verificationDate: Number(record.verificationDate ?? 0),
                    verifiedBy: record.verifiedBy ?? '',
                    status: record.status ?? '',
                    evidenceCount: parseBuyerArray(record.evidenceJson).length,
                };
            })
            .sort((a, b) => b.verificationDate - a.verificationDate),
    };
}

// ── Email helper (Resend) ─────────────────────────────────
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const FROM_EMAIL = process.env.FROM_EMAIL || 'AfriNuts Export <noreply@afrinutsexport.com>';

async function sendBuyerNotification(params: {
    emailBounced: boolean;
    to: string;
    companyName: string;
    contactPerson?: string;
    kind: 'batch' | 'master';
    ids: string[];
    masterSummary?: string;
}): Promise<{ ok: boolean; error?: string }> {
    if (params.emailBounced) {
        console.warn(`Skipping email to bounced buyer: ${params.to}`);
        return { ok: false, error: 'email_bounced' };
    }
    if (!RESEND_API_KEY) {
        console.warn('RESEND_API_KEY missing — skipping buyer notification');
        return { ok: false, error: 'no_api_key' };
    }

    // Generate a sign-in link server-side
    let magicLink = 'https://www.afrinutsexport.com/portal/login';
    try {
        const { getAuth } = await import('firebase-admin/auth');
        magicLink = await getAuth().generateSignInWithEmailLink(params.to, {
            url: 'https://www.afrinutsexport.com/portal/auth/callback?redirect=%2Fportal',
            handleCodeInApp: true,
        });
    } catch (err) {
        console.warn('generateSignInWithEmailLink failed, falling back to /portal/login', err);
    }

    const headline = params.kind === 'master'
        ? `Bulk shipment ${params.masterSummary || params.ids[0]} is now available`
        : `${params.ids.length} new batch${params.ids.length !== 1 ? 'es' : ''} assigned`;

    // Batch chips styled like mini InfoCards
    const idListHtml = params.kind === 'master'
        ? `<div style="margin-top:16px;padding:16px;background:#ffffff;border-radius:12px;border:2px solid #5A7411;text-align:center;box-shadow:0 4px 12px rgba(90,116,17,0.1);">
             <p style="margin:0;color:#5A4D47;font-size:11px;text-transform:uppercase;letter-spacing:1.5px;font-weight:700;">Bulk Shipment</p>
             <p style="margin:6px 0 0;color:#5A7411;font-family:ui-monospace,SFMono-Regular,monospace;font-size:15px;font-weight:700;">${params.masterSummary || params.ids[0]}</p>
           </div>`
        : params.ids.map(id => `
            <div style="margin-top:12px;padding:12px 16px;background:#ffffff;border-radius:12px;border:1px solid #DEDAD4;box-shadow:0 2px 8px rgba(90,77,71,0.05);">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" style="font-family:ui-monospace,SFMono-Regular,monospace;font-size:13px;color:#5A7411;font-weight:600;">
                    <span style="color:#E04E00;margin-right:8px;">▸</span>${id}
                  </td>
                  <td align="right" style="font-size:11px;font-weight:800;color:#E04E00;text-transform:uppercase;letter-spacing:1px;white-space:nowrap;">
                    Assigned
                  </td>
                </tr>
              </table>
            </div>
          `).join('');

    const html = `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <style>
                body { margin: 0; padding: 0; background-color: #F5F5F5; }
                @media (max-width: 600px) {
                    .email-container { padding: 16px !important; }
                    .email-card { border-radius: 16px !important; }
                }
            </style>
        </head>
        <body style="margin:0;padding:0;background-color:#F5F5F5;">
            <!-- Background matching your body gradient -->
            <div class="email-container" style="background: linear-gradient(145deg, #F5F5F5 0%, #DEDAD4 100%); padding:40px 20px;font-family:'Inter',system-ui,-apple-system,sans-serif;">
                
                <!-- Main InfoCard Wrapper -->
                <div class="email-card" style="max-width:540px;margin:0 auto;background: linear-gradient(135deg, rgba(90,116,17,0.05) 0%, rgba(224,78,0,0.05) 100%); border-radius:24px; border:2px solid rgba(90,116,17,0.2); overflow:hidden; box-shadow:0 20px 40px rgba(90,77,71,0.15);">

                     <!-- Header -->
                    <div style="background: rgba(255,255,255,0.4); padding:32px 24px 24px; text-align:center; border-bottom:1px solid rgba(90,116,17,0.1);">
                        
                        <!-- Replaced 'A' with live logo URL -->
                        <img src="https://www.afrinutsexport.com/logo-email.webp" 
                             alt="AfriNuts Export" 
                             width="64" 
                             style="display:inline-block; width:64px; height:auto; margin-bottom:12px; border-radius:8px;" />
                             
                        <h1 style="color:#5A7411;font-size:24px;font-weight:700;margin:0;letter-spacing:-0.5px;font-family:'Playfair Display',serif;">AfriNuts Export</h1>
                        <p style="color:#E04E00;font-size:11px;font-weight:700;margin:6px 0 0;text-transform:uppercase;letter-spacing:2px;">Buyer Portal</p>
                    </div>

                    <!-- Body -->
                    <div style="padding:32px 24px;">
                        <p style="color:#5A4D47;font-size:16px;margin:0 0 20px; font-weight: 500;">
                            Hello <strong style="color:#5A7411;">${params.contactPerson || params.companyName}</strong>,
                        </p>

                        <!-- Status banner (Accent styled) -->
                        <div style="background-color:rgba(224,78,0,0.08); border:1px solid rgba(224,78,0,0.2); border-radius:12px; padding:14px 16px; margin-bottom:20px; box-shadow:inset 0 2px 4px rgba(255,255,255,0.5);">
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                    <td width="24" valign="middle" style="font-size:16px;color:#E04E00;">✦</td>
                                    <td style="padding-left:10px;color:#9C3D10;font-size:14px;font-weight:700;line-height:1.4;">
                                        ${headline}
                                    </td>
                                </tr>
                            </table>
                        </div>

                        <p style="color:#5A4D47;font-size:14px;line-height:1.6;margin:0 0 12px;">
                            Assigned to <strong style="color:#5A7411;">${params.companyName}</strong> in your buyer portal.
                        </p>

                        <!-- Batch / bulk chips -->
                        ${idListHtml}

                        <!-- CTA button (Primary gradient) -->
                        <div style="margin-top:32px;text-align:center;">
                            <a href="${magicLink}"
                               style="display:inline-block; background: linear-gradient(90deg, #5A7411, #E04E00); color:#ffffff; text-decoration:none; padding:14px 32px; border-radius:100px; font-weight:700; font-size:15px; box-shadow:0 8px 20px rgba(224,78,0,0.3); letter-spacing:0.5px;">
                                Open Buyer Portal →
                            </a>
                        </div>

                        <p style="color:#8A7C74;font-size:12px;text-align:center;margin-top:28px;line-height:1.6;">
                            This secure link is one-time use and expires in <strong style="color:#5A4D47;">1 hour</strong>.<br/>
                            If you didn't request this, you can safely ignore this email.
                        </p>
                    </div>

                    <!-- Footer -->
                    <div style="background: rgba(255,255,255,0.4); padding:24px; text-align:center; border-top:1px solid rgba(90,116,17,0.1);">
                        <p style="color:#5A4D47;font-size:12px;margin:0 0 8px; font-weight:500;">
                            AfriNuts Export · Odienné, Côte d'Ivoire
                        </p>
                        <p style="margin:0;">
                            <a href="https://www.afrinutsexport.com" style="color:#5A7411;text-decoration:none;font-size:12px;font-weight:700;">www.afrinutsexport.com</a>
                        </p>
                    </div>
                </div>
            </div>
        </body>
        </html>
    `;

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${RESEND_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: FROM_EMAIL,
                to: params.to,
                subject: params.kind === 'master'
                    ? `✦ Bulk shipment available: ${params.masterSummary?.split('·')[0]?.trim() || params.ids[0]}`
                    : `✦ ${params.ids.length} new batch${params.ids.length !== 1 ? 'es' : ''} assigned to ${params.companyName}`,
                html,
            }),
        });

        if (!res.ok) {
            const text = await res.text();
            console.warn('Resend error:', res.status, text);
            return { ok: false, error: `resend_${res.status}` };
        }
        return { ok: true };
    } catch (err: any) {
        console.warn('sendBuyerNotification failed:', err?.message);
        return { ok: false, error: err?.message || 'unknown' };
    }
}

async function sendSaleOfferEmail(params: {
    to: string;
    emailBounced: boolean;
    buyerName: string;
    offerId: string;
    batches: any[];
    pricePerKgFcfa: number;
    totalWeightKg: number;
    totalFcfa: number;
    paymentTerms: string;
}): Promise<{ ok: boolean; error?: string }> {
    if (params.emailBounced) return { ok: false, error: 'email_bounced' };
    if (!RESEND_API_KEY) return { ok: false, error: 'no_api_key' };

    let magicLink = 'https://www.afrinutsexport.com/portal/login';
    try {
        const { getAuth } = await import('firebase-admin/auth');
        const continueUrl = new URL('https://www.afrinutsexport.com/portal/auth/callback');
        continueUrl.searchParams.set('redirect', `/portal/offer/${params.offerId}`);
        continueUrl.searchParams.set('email', params.to);
        magicLink = await getAuth().generateSignInWithEmailLink(params.to, {
            url: continueUrl.toString(),
            handleCodeInApp: true,
        });
    } catch (err) {
        console.warn('Sale offer magic-link generation failed, falling back to /portal/login', err);
    }

    const batchRows = params.batches.map(batch => `
        <tr>
          <td style="padding:10px 6px;border-bottom:1px solid #DEDAD4;font-family:ui-monospace,SFMono-Regular,monospace;color:#5A7411;word-break:break-all;overflow-wrap:break-word;">${escapeHtml(batch.batchId)}</td>
          <td style="padding:10px 6px;border-bottom:1px solid #DEDAD4;">${escapeHtml(batch.qualityGrade || '—')}</td>
          <td style="padding:10px 6px;border-bottom:1px solid #DEDAD4;">${batch.korGPerKg == null ? '—' : escapeHtml(batch.korGPerKg)} g/kg</td>
          <td align="right" style="padding:10px 6px;border-bottom:1px solid #DEDAD4;">${escapeHtml(batch.saleWeightKg)} kg</td>
        </tr>`).join('');
    const money = (value: number) => new Intl.NumberFormat('fr-FR').format(value);
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
      <body style="margin:0;padding:0;background:#F5F5F5;font-family:'Inter',system-ui,-apple-system,sans-serif;color:#292524;">
        <div style="padding:40px 20px;background:linear-gradient(145deg,#F5F5F5 0%,#DEDAD4 100%);">
        <div style="max-width:540px;margin:0 auto;background:linear-gradient(135deg,rgba(90,116,17,0.05) 0%,rgba(224,78,0,0.05) 100%);border-radius:24px;border:2px solid rgba(90,116,17,0.2);overflow:hidden;box-shadow:0 20px 40px rgba(90,77,71,0.15);">
          <div style="background:rgba(255,255,255,0.4);padding:32px 24px 24px;text-align:center;border-bottom:1px solid rgba(90,116,17,0.1);">
            <img src="https://www.afrinutsexport.com/logo-email.webp" alt="AfriNuts Export" width="64" style="display:inline-block;width:64px;height:auto;margin-bottom:12px;border-radius:8px;" />
            <h1 style="color:#5A7411;font-size:24px;font-weight:700;margin:0;letter-spacing:-0.5px;font-family:'Playfair Display',serif;">AfriNuts Export</h1>
            <p style="color:#E04E00;font-size:11px;font-weight:700;margin:6px 0 0;text-transform:uppercase;letter-spacing:2px;">Buyer Portal</p>
          </div>
          <div style="padding:32px 24px;">
            <h1 style="font-size:24px;margin:0 0 12px;color:#292524;">Sale offer from AfriNuts Export</h1>
            <p style="line-height:1.6;color:#5A4D47;">Hello ${escapeHtml(params.buyerName)}, please review the agreed batches and terms below.</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;background:#fff;border-radius:12px;overflow:hidden;font-size:13px;">
              <colgroup><col style="width:38%"><col style="width:20%"><col style="width:20%"><col style="width:22%"></colgroup>
              <thead><tr style="color:#5A4D47;text-align:left;"><th style="padding:10px 8px;">Batch</th><th style="padding:10px 8px;">Grade</th><th style="padding:10px 8px;">KOR</th><th style="padding:10px 8px;text-align:right;">Weight</th></tr></thead>
              <tbody>${batchRows}</tbody>
            </table>
            <div style="margin-top:18px;padding:18px;background:#fff;border:1px solid #DEDAD4;border-radius:12px;line-height:1.8;">
              <div>Agreed price: <strong>${money(params.pricePerKgFcfa)} FCFA/kg</strong></div>
              <div>Total weight: <strong>${money(params.totalWeightKg)} kg</strong></div>
              <div>Derived total: <strong>${money(params.totalFcfa)} FCFA</strong></div>
              <div style="margin-top:8px;">Payment terms: ${escapeHtml(params.paymentTerms)}</div>
            </div>
            <div style="margin-top:28px;text-align:center;"><a href="${escapeHtml(magicLink)}" style="display:inline-block;background:linear-gradient(90deg,#5A7411,#E04E00);color:#fff;text-decoration:none;padding:14px 32px;border-radius:100px;font-weight:700;">Review your offer →</a></div>
            <p style="color:#8A7C74;font-size:12px;text-align:center;margin-top:24px;line-height:1.6;">This secure link is one-time use and expires in <strong>1 hour</strong>.</p>
          </div>
          <div style="background:rgba(255,255,255,0.4);padding:24px;text-align:center;border-top:1px solid rgba(90,116,17,0.1);color:#5A4D47;font-size:12px;">AfriNuts Export · Odienné, Côte d'Ivoire<br/><a href="https://www.afrinutsexport.com" style="color:#5A7411;text-decoration:none;font-weight:700;">www.afrinutsexport.com</a></div>
        </div></div>
      </body></html>`;

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: FROM_EMAIL, to: params.to, subject: 'Sale offer from AfriNuts Export', html }),
        });
        if (!res.ok) {
            console.warn('Resend sale offer email error:', res.status, await res.text());
            return { ok: false, error: `resend_${res.status}` };
        }
        return { ok: true };
    } catch (err: any) {
        console.warn('sendSaleOfferEmail failed:', err?.message);
        return { ok: false, error: err?.message || 'unknown' };
    }
}

async function sendOfferDecisionEmail(params: {
    to: string;
    status: 'ACCEPTED' | 'REJECTED';
    buyerName: string;
    offerId: string;
    batchIds: string[];
    pricePerKgFcfa: number;
}): Promise<{ ok: boolean; error?: string }> {
    if (!params.to || !RESEND_API_KEY) return { ok: false, error: params.to ? 'no_api_key' : 'missing_recipient' };
    const accepted = params.status === 'ACCEPTED';
    const subject = accepted ? 'Buyer accepted your sale offer' : 'Buyer rejected your sale offer';
    const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#F5F5F5;font-family:Arial,sans-serif;color:#292524;">
      <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #d8dfc8;border-radius:20px;overflow:hidden;">
        <div style="padding:22px 28px;background:#5A7411;color:#fff;font-size:20px;font-weight:700;">AfriNuts Export</div>
        <div style="padding:28px;"><h1 style="font-size:22px;margin:0 0 14px;">${escapeHtml(subject)}</h1>
          <p><strong>${escapeHtml(params.buyerName)}</strong> ${accepted ? 'accepted' : 'rejected'} offer ${escapeHtml(params.offerId)}.</p>
          <p>Batch IDs: ${params.batchIds.map(escapeHtml).join(', ')}</p>
          <p>Agreed price: ${new Intl.NumberFormat('fr-FR').format(params.pricePerKgFcfa)} FCFA/kg</p>
          <p style="color:#8A7C74;font-size:12px;">This is an automated sale-offer status email.</p>
        </div>
      </div></body></html>`;
    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: FROM_EMAIL, to: params.to, subject, html }),
        });
        if (!res.ok) {
            console.warn('Resend decision email error:', res.status, await res.text());
            return { ok: false, error: `resend_${res.status}` };
        }
        return { ok: true };
    } catch (err: any) {
        console.warn('sendOfferDecisionEmail failed:', err?.message);
        return { ok: false, error: err?.message || 'unknown' };
    }
}

async function sendAssignmentDecisionEmail(params: {
    to: string;
    status: 'APPROVED' | 'REJECTED';
    requesterName: string;
    buyerName: string;
    kind: string;
    items: string[];
    reason?: string | null;
    decidedByName: string;
}): Promise<{ ok: boolean; error?: string }> {
    if (!params.to) return { ok: false, error: 'missing_recipient' };
    if (!RESEND_API_KEY) return { ok: false, error: 'no_api_key' };

    const approved = params.status === 'APPROVED';
    const subject = approved
        ? 'Your assignment request was approved'
        : 'Your assignment request was rejected';
    const itemList = params.items.map(escapeHtml).join(', ');
    const reasonLine = approved ? '' : `<p>Reason: ${escapeHtml(params.reason || '')}</p>`;
    const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#F5F5F5;font-family:Arial,sans-serif;color:#292524;">
      <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #d8dfc8;border-radius:20px;overflow:hidden;">
        <div style="padding:22px 28px;background:#5A7411;color:#fff;font-size:20px;font-weight:700;">AfriNuts Export</div>
        <div style="padding:28px;"><h1 style="font-size:22px;margin:0 0 14px;">${escapeHtml(subject)}</h1>
          <p><strong>${escapeHtml(params.requesterName)}</strong>, your request to assign ${itemList} to ${escapeHtml(params.buyerName)} was ${approved ? 'approved' : 'rejected'} by ${escapeHtml(params.decidedByName)}.</p>
          ${reasonLine}
          <p style="color:#8A7C74;font-size:12px;">This is an automated assignment status email.</p>
        </div>
      </div></body></html>`;
    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: FROM_EMAIL, to: params.to, subject, html }),
        });
        if (!res.ok) {
            console.warn('Resend assignment decision email error:', res.status, await res.text());
            return { ok: false, error: `resend_${res.status}` };
        }
        return { ok: true };
    } catch (err: any) {
        console.warn('sendAssignmentDecisionEmail failed:', err?.message);
        return { ok: false, error: err?.message || 'unknown' };
    }
}

async function sendPendingAssignmentNoticeEmail(params: {
    to: string;
    requesterName: string;
    requesterRole: string;
    buyerName: string;
    kind: 'batch' | 'master';
    items: string[];
    requestedAt: string;
}): Promise<{ ok: boolean; error?: string }> {
    if (!params.to) return { ok: false, error: 'missing_recipient' };
    if (!RESEND_API_KEY) return { ok: false, error: 'no_api_key' };

    const subject = 'New assignment request awaiting approval';
    const itemLabel = params.kind === 'master' ? 'Master shipment' : 'Batch';
    const itemList = params.items.map(escapeHtml).join(', ');
    const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#F5F5F5;font-family:Arial,sans-serif;color:#292524;">
      <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #d8dfc8;border-radius:20px;overflow:hidden;">
        <div style="padding:22px 28px;background:#5A7411;color:#fff;font-size:20px;font-weight:700;">AfriNuts Export</div>
        <div style="padding:28px;"><h1 style="font-size:22px;margin:0 0 14px;">${escapeHtml(subject)}</h1>
          <p><strong>${escapeHtml(params.requesterName)}</strong> (${escapeHtml(params.requesterRole)}) requested an assignment to <strong>${escapeHtml(params.buyerName)}</strong>.</p>
          <p>${escapeHtml(itemLabel)}${params.items.length === 1 ? '' : 's'}: ${itemList}</p>
          <p>Requested at: ${escapeHtml(params.requestedAt)}</p>
          <p>This request is awaiting approval by the CFO or the CEO.</p>
          <p style="color:#8A7C74;font-size:12px;">This is an automated pending assignment notice.</p>
        </div>
      </div></body></html>`;
    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: FROM_EMAIL, to: params.to, subject, html }),
        });
        if (!res.ok) {
            const error = `resend_${res.status}`;
            console.warn('Pending assignment notice failed (non-fatal)', params.to, error, await res.text());
            return { ok: false, error };
        }
        return { ok: true };
    } catch (err: any) {
        const error = err?.message || 'unknown';
        console.warn('Pending assignment notice failed (non-fatal)', params.to, error);
        return { ok: false, error };
    }
}

// ── Shared batch enrichment (used by single-batch and bulk paths) ──
async function enrichBatches(fid: string, batchNumbers: string[]): Promise<any[]> {
    if (batchNumbers.length === 0) return [];

    const chunks: string[][] = [];
    for (let i = 0; i < batchNumbers.length; i += 10) {
        chunks.push(batchNumbers.slice(i, i + 10));
    }

    const rawBatches: any[] = [];
    const rawTraces: any[] = [];
    const rawRevenues: any[] = [];
    const rawStageRecords: any[] = [];

    for (const chunk of chunks) {
        const [rcnBatchSnap, kernelBatchSnap, tSnap, rSnap] = await Promise.all([
            db.collection('farms').doc(fid).collection('rcn_quality_batches').where('batchNumber', 'in', chunk).get(),
            db.collection('farms').doc(fid).collection('kernel_quality_batches').where('batchNumber', 'in', chunk).get(),
            db.collection('farms').doc(fid).collection('batch_traceability').where('batchNumber', 'in', chunk).get(),
            db.collection('farms').doc(fid).collection('revenues').where('batchNumber', 'in', chunk).get(),
        ]);
        [...rcnBatchSnap.docs, ...kernelBatchSnap.docs]
            .filter(doc => !isCancelledBatch(doc.data()))
            .forEach(doc => rawBatches.push({ id: doc.id, ...doc.data() }));
        tSnap.docs.forEach(doc => rawTraces.push({ id: doc.id, ...doc.data() }));
        rSnap.docs.forEach(doc => rawRevenues.push({ id: doc.id, ...doc.data() }));
    }

    const numericBatchIds = [...new Set(rawBatches.map(batch => String(batch.id)).filter(Boolean))];
    for (let i = 0; i < numericBatchIds.length; i += 10) {
        const stageSnap = await db.collection('farms').doc(fid).collection('processing_stage_records')
            .where('batchId', 'in', numericBatchIds.slice(i, i + 10)).get();
        stageSnap.docs.forEach(doc => rawStageRecords.push(doc.data()));
    }
    const stageRecordsByBatch = new Map<string, any[]>();
    rawStageRecords.forEach(stage => {
        const key = String(stage.batchId);
        const records = stageRecordsByBatch.get(key) || [];
        records.push(stage);
        stageRecordsByBatch.set(key, records);
    });

    const ownFarmBlockIds = [...new Set(
        rawBatches
            .filter(batch => batch.sourceType === 'OWN_FARM' && batch.blockId != null && batch.blockId !== '')
            .map(batch => String(batch.blockId))
    )];
    const blockHarvestDateById = new Map<string, string | null>();
    if (ownFarmBlockIds.length > 0) {
        const blockRefs = ownFarmBlockIds.map(blockId => db.collection('farms').doc(fid).collection('blocks').doc(blockId));
        const blockSnapshots = await db.getAll(...blockRefs);
        blockSnapshots.forEach((blockSnapshot, index) => {
            const blockData = blockSnapshot.exists ? blockSnapshot.data() || {} : {};
            let history = blockData.harvestHistory;
            if (typeof history === 'string') {
                try { history = JSON.parse(history); } catch { history = []; }
            }
            const latestHarvest = Array.isArray(history) && history.length > 0 ? history[history.length - 1] : null;
            blockHarvestDateById.set(ownFarmBlockIds[index], toIsoDateOrNull(latestHarvest?.harvestDate));
        });
    }

    const supplierIds = [...new Set(rawBatches.map(b => b.supplierId).filter(Boolean))];
    const supplierMap = new Map<number, any>();
    if (supplierIds.length > 0) {
        const supplierSnapshot = await db.collection('farms').doc(fid).collection('suppliers').get();
        supplierSnapshot.docs.forEach(doc => {
            const data = doc.data();
            if (data.id) supplierMap.set(data.id, data);
        });
    }

    const traceByBatch = new Map(rawTraces.map(t => [t.batchNumber, t]));
    const revenueByBatch = new Map(rawRevenues.map(r => [r.batchNumber, r]));

    const enriched = rawBatches.map(b => {
        const trace = traceByBatch.get(b.batchNumber);
        const revenue = revenueByBatch.get(b.batchNumber);
        const supplier = supplierMap.get(b.supplierId);
        const testResults = parseTestResults(b);
        const docs = parseDocuments(trace);
        const inspected = isBatchInspected(b);
        const stageRecords = (stageRecordsByBatch.get(String(b.id)) || []).sort((a, b) => Number(a.stage) - Number(b.stage));
        const packedStage = stageRecords.find(stage => Number(stage.stage) === 9);
        const latestStage = stageRecords.length ? stageRecords[stageRecords.length - 1] : null;
        const stageNames = ['', 'Intake / storage', 'Calibration', 'Steaming / roasting', 'Shelling / cutting', 'Borma drying', 'Humidification', 'Peeling', 'Grading / colour sorting', 'Packing / metal detection'];

        const consentGiven = supplier?.dataConsentGiven === true && !supplier?.dataConsentWithdrawnDate;
        const hasLocation = consentGiven
            && Array.isArray(supplier?.dataConsentScope)
            && supplier.dataConsentScope.includes('location');

        const latitude = hasLocation
            ? (supplier?.latitude ?? 9.51)
            : 9.51;
        const longitude = hasLocation
            ? (supplier?.longitude ?? -7.5692)
            : -7.5692;

        const verificationCode = trace?.verificationCode || b.verificationCode || null;
        const sigTimestamp = trace?.updatedAt || trace?.createdAt || b.updatedAt;

        return {
            id: b.id,
            batchId: b.batchNumber,
            processingDate: toIsoDateOrNull(b.processingDate),
            harvestDate: b.sourceType === 'OWN_FARM'
                ? (blockHarvestDateById.get(String(b.blockId)) || null)
                : (toIsoDateOrNull(b.harvestDate) ?? toIsoDateOrNull(b.createdAt)),
            shippedAt: toIsoDateOrNull(trace?.createdAt),
            receivedAt: toIsoDateOrNull(trace?.receivedAt),
            qualityGrade: b.qualityGrade,
            intakeGrade: inspected ? b.intakeGrade ?? null : null,
            intakeRcnQualityScore: inspected ? b.intakeRcnQualityScore ?? null : null,
            regradeGrade: inspected ? b.regradeGrade ?? null : null,
            regradeRcnQualityScore: inspected ? b.regradeRcnQualityScore ?? null : null,
            regradeDate: inspected ? toIsoDateOrNull(b.regradeDate) : null,
            regradeBy: inspected ? b.regradeBy ?? null : null,
            regradeNote: inspected ? b.regradeNote ?? null : null,
            sourceType: b.sourceType,
            isInspected: inspected,
            status: trace ? 'SHIPPED' : (inspected ? 'QUALITY_VERIFIED' : 'RECEIVED'),
            packedAt: packedStage ? toIsoDateOrNull(packedStage.date) : null,
            packedWeightKg: packedStage ? Number(packedStage.outputWeightKg) || null : null,
            currentStage: packedStage ? null : latestStage ? `Stage ${latestStage.stage} of 9 — ${stageNames[Number(latestStage.stage)] || 'Processing'}` : null,
            stageStatus: packedStage ? 'Packed' : null,
            verificationCode,

            farmLocation: supplier?.location || "Odienné, Côte d'Ivoire",
            block: b.blockId ? `Block ${b.blockId}` : null,
            latitude,
            longitude,
            destination: trace?.destination || null,
            destinationCountry: extractCountry(trace?.destination),
            buyer: trace?.buyer || revenue?.buyer || null,

            processingInfo: `${b.sourceType?.replace(/_/g, ' ')} · ${b.qualityGrade}`,
            processingFacility: trace?.processingFacility || 'AfriNuts NDC (Nuts Distribution Center)',
            processingLocation: trace?.processingLocation || "Odienné, Côte d'Ivoire",
            processingMethod: trace?.processingMethod || 'Steam roasting (100% chemical-free)',
            shellingMethod: trace?.shellingMethod || 'Semi-automated',
            gradingMethod: trace?.gradingMethod || 'Manual inspection + electronic sorting',
            yieldPercentage: trace?.yieldPercentage || null,

            qualityScore: inspected ? b.qualityScore : null,
            moistureContent: inspected ? b.moistureContent : null,
            defectiveRate: inspected ? b.defectiveRate : null,
            kernelRatio: inspected ? b.kernelRatio : null,
            korGPerKg: inspected ? b.korGPerKg ?? null : null,
            nutCount: inspected ? b.nutCountPerKg : null,
            productType: b.productType || null,
            kernelMoistureContent: inspected ? b.kernelMoistureContent ?? null : null,
            kernelNutCountPerKg: inspected ? b.kernelNutCountPerKg ?? null : null,
            kernelDefectiveRate: inspected ? b.kernelDefectiveRate ?? null : null,
            brokenKernels: inspected ? b.brokenKernels ?? null : null,
            overallScore: inspected ? Math.round((b.qualityScore ?? 0) * 10) / 10 : null,
            testResults: inspected ? { aflatoxin: testResults.aflatoxin ?? null, heavyMetals: testResults.heavyMetals ?? null, pesticideResidue: testResults.pesticideResidue ?? null } : null,

            rawWeightKg: b.weightKg || null,
            kernelWeightKg: revenue?.quantityKg || null,

            supplier: supplier ? {
                id: supplier.id,
                type: supplier.type?.replace(/_/g, ' ') || 'Independent',
                farmOsStatus: 'Active',
                season: '2026',
            } : null,

            farmer: buildGatedFarmer(supplier),


            documents: buyerDocuments(docs),

            digitalSignature: verificationCode ? {
                code: verificationCode,
                signature: `FOS-SIG-${verificationCode.toLowerCase()}`,
                signedDate: sigTimestamp ? new Date(sigTimestamp).toLocaleString() : null,
            } : null,

            sustainability: {
                noChildLabor: b.noChildLabor || false,
                farmOsMonitored: b.farmOsMonitored || false,
                firebreak: b.firebreakProtection || false,
                sustainableHarvesting: b.sustainableHarvesting || false,
            },

            farmOsMetadata: {
                recordId: `FOS-${b.batchNumber}`,
                created: new Date(b.createdAt).toLocaleDateString(),
                lastUpdated: new Date(b.updatedAt).toLocaleDateString(),
                verificationStatus: b.verifiedAt ? 'Verified' : 'Pending',
            },

            certifications: trace?.certificationIds ? String(trace.certificationIds).split(',').map((c: string) => c.trim()).filter(Boolean) : [],
        };
    });

    enriched.sort((a, b) => new Date(b.processingDate).getTime() - new Date(a.processingDate).getTime());
    return enriched;
}

export const handler: Handler = async (event: HandlerEvent) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };

    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };

    try {
        const fid = '1';
        const viewerUid = await getViewerUid(event);
        if (!viewerUid) return { statusCode: 401, headers, body: JSON.stringify({ error: 'unauthenticated' }) };

        const query = event.queryStringParameters || {};
        const action = query.action;

        if (action === 'processing_queue_status') {
            if (event.httpMethod !== 'POST')
                return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
            const user = await db.collection('users').doc(viewerUid).get();
            if (!user.exists || user.data()?.isActive === false || !canReadProcessingQueue(user.data()?.role))
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            const farm = db.collection('farms').doc(fid);
            const [offers, masters, traces] = await Promise.all([
                farm.collection('sale_offers').get(),
                farm.collection('master_traceability').get(),
                farm.collection('batch_traceability').get(),
            ]);
            const result = processingQueueStatus(offers.docs.map(d => d.data()), masters.docs.map(d => d.data()),
                traces.docs.map(d => d.data()), parseMasterBatchNumbers);
            return { statusCode: 200, headers, body: JSON.stringify(result) };
        }

        // ── ADMIN ACTIONS: gate on users/{uid}.role, do NOT require a buyer record ──
        const adminActions = [
            'admin_listBuyers',
            'admin_createBuyer',
            'admin_resolveBuyer',
            'admin_updateBuyer',
            'admin_deleteBuyer',
            'admin_assignBatches',
            'admin_listBatches',
            'admin_listMasterBatches',
            'admin_listAssignments',
            'admin_approveAssignment',
            'admin_rejectAssignment',
            'admin_withdrawAssignment',
            'admin_createSaleOffer',
            'admin_getAcceptedOfferForBatch',
            'admin_listSaleOffers',
            'admin_listPendingApprovals',
        ];

        if (adminActions.includes(action || '')) {
            const adminOk = await isAdmin(viewerUid);
            if (!adminOk) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            }

            if (action === 'admin_approveAssignment') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const { buyerId, pendingId } = JSON.parse(event.body || '{}');
                if (!buyerId || !pendingId) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'buyerId and pendingId required' }) };
                }

                const buyerRef = db.collection('farms').doc(fid).collection('buyers').doc(buyerId);
                const buyerDoc = await buyerRef.get();
                if (!buyerDoc.exists) {
                    return { statusCode: 404, headers, body: JSON.stringify({ error: 'buyer_not_found' }) };
                }

                const buyer = buyerDoc.data() || {};
                const pendingList: any[] = buyer.pendingAssignments || [];
                const pending = pendingList.find((p: any) => p.id === pendingId);
                if (!pending) {
                    return { statusCode: 404, headers, body: JSON.stringify({ error: 'pending_not_found' }) };
                }

                // ── Hierarchy check ──
                const gate = await canApprove(viewerUid, pending.requestedBy);
                if (!gate.ok) {
                    return {
                        statusCode: 403,
                        headers,
                        body: JSON.stringify({
                            error: gate.reason,
                            hint:
                                gate.reason === 'cannot_approve_own_request' ? 'A second admin must approve this request.' :
                                    gate.reason === 'same_role_cannot_approve' ? 'Only a senior role (OWNER) can approve this request.' :
                                        gate.reason === 'insufficient_role_to_approve' ? "Your role is below the requester's — only a senior admin can approve." :
                                            'You cannot approve this request.',
                        }),
                    };
                }

                // ── Re-check exclusivity (state may have drifted since request) ──
                for (const id of pending.items as string[]) {
                    const owner = await findBuyerOwner(fid, id, pending.kind, buyerId);
                    if (owner) {
                        const isSelf = owner.id === buyerId;
                        return {
                            statusCode: 409,
                            headers,
                            body: JSON.stringify({
                                error: 'already_assigned_to_other_buyer',
                                hint: owner.viaMaster
                                    ? isSelf
                                        ? `Batch ${id} is already part of your bulk shipment ${owner.viaMaster}. It's covered by the bulk — no need to assign it individually.`
                                        : `Batch ${id} is part of bulk ${owner.viaMaster} already assigned to ${owner.companyName}.`
                                    : kind === 'master'
                                        ? `Bulk shipment ${id} is already assigned to ${owner.companyName}.`
                                        : `Batch ${id} is already assigned to ${owner.companyName}.`,
                                batchId: id,
                                ownerBuyerId: owner.id,
                                ownerCompanyName: owner.companyName,
                                viaMaster: owner.viaMaster || null,
                            }),
                        };
                    }
                }

                // ── Re-check kind-mixing ──
                const field = pending.kind === 'master' ? 'allowedMasterBatchIds' : 'allowedBatchIds';
                const current: string[] = buyer[field] || [];

                // ── Compute next: 'set' replaces, 'add' appends ──
                let next: string[];
                const items = Array.isArray(pending.items) ? pending.items : [];
                if (pending.mode === 'set') {
                    next = items;
                } else {
                    next = Array.from(new Set([...current, ...items]));
                }

                const approver = await getUserProfile(viewerUid);
                const now = new Date().toISOString();


                const auditPayload: Record<string, any> = { pendingId };
                if (pending.kind !== undefined) auditPayload.kind = pending.kind;
                if (pending.items !== undefined) auditPayload.items = pending.items;
                if (pending.mode !== undefined) auditPayload.mode = pending.mode;
                else auditPayload.mode = 'add'; // legacy entries were always 'add' behavior
                if (pending.requestedBy !== undefined) auditPayload.requestedBy = pending.requestedBy;

                await buyerRef.update({
                    [field]: next,
                    pendingAssignments: pendingList.filter((p: any) => p.id !== pendingId),
                    auditTrail: FieldValue.arrayUnion({
                        ts: now,
                        action: 'pending_assign_approved',
                        actor: viewerUid,
                        actorName: approver?.name || 'Admin',
                        actorRole: approver?.role || 'OWNER',
                        payload: auditPayload,
                    }),
                });

                // ── Send email — only about items the buyer didn't already have ──
                const currentSet = new Set(current);
                const newlyAssigned = (pending.items as string[]).filter((id: string) => !currentSet.has(id));

                let notified = false;
                if (newlyAssigned.length > 0 && buyer.email && buyer.emailBounced !== true) {
                    try {
                        let masterSummary: string | undefined;
                        if (pending.kind === 'master') {
                            const mSnap = await db.collection('farms').doc(fid)
                                .collection('master_traceability')
                                .where('masterBatchNumber', '==', newlyAssigned[0])
                                .limit(1).get();
                            if (!mSnap.empty) {
                                const m = mSnap.docs[0].data();
                                masterSummary = `${m.masterBatchNumber} · ${m.totalBatches} batches · ${((m.totalWeightKg||0)/1000).toFixed(1)}T${m.destination ? ` · ${m.destination}` : ''}`;
                            }
                        }
                        const result = await sendBuyerNotification({
                            emailBounced: false,
                            to: buyer.email,
                            companyName: buyer.companyName || 'Buyer',
                            contactPerson: buyer.contactPerson,
                            kind: pending.kind,
                            ids: newlyAssigned,
                            masterSummary,
                        });
                        notified = result.ok;
                    } catch (err) {
                        console.warn('Notification after approval failed (non-fatal):', err);
                    }
                }

                // ── R12: email the requester ──
                try {
                    const requesterEmail = await resolveUserEmail(pending.requestedBy);
                    if (requesterEmail) {
                        const requester = await getUserProfile(pending.requestedBy);
                        const result = await sendAssignmentDecisionEmail({
                            to: requesterEmail,
                            status: 'APPROVED',
                            requesterName: requester?.name || 'Admin',
                            buyerName: buyer.companyName || 'Buyer',
                            kind: pending.kind,
                            items: pending.items as string[],
                            decidedByName: approver?.name || 'Admin',
                        });
                        if (!result.ok) console.warn('Requester approval notification failed (non-fatal):', result.error);
                    }
                } catch (err) {
                    console.warn('Requester approval notification failed (non-fatal):', err);
                }

                const fresh = (await buyerRef.get()).data() || {};
                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({
                        success: true,
                        approved: true,
                        notified,
                        allowedBatchIds: fresh.allowedBatchIds || [],
                        allowedMasterBatchIds: fresh.allowedMasterBatchIds || [],
                        emailBounced: fresh.emailBounced === true,
                    }),
                };
            }

            if (action === 'admin_rejectAssignment') {
                if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };

                const { buyerId, pendingId, reason } = JSON.parse(event.body || '{}');
                const rejectionReason = typeof reason === 'string' ? reason.trim() : '';
                if (!buyerId || !pendingId) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'buyerId and pendingId required' }) };
                }
                if (!rejectionReason) {
                    return {
                        statusCode: 400,
                        headers,
                        body: JSON.stringify({ error: 'reason_required', hint: 'A reason is required when rejecting an assignment request.' }),
                    };
                }

                const buyerRef = db.collection('farms').doc(fid).collection('buyers').doc(buyerId);
                const buyerDoc = await buyerRef.get();
                if (!buyerDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'buyer_not_found' }) };

                const buyer = buyerDoc.data() || {};
                const pendingList: any[] = buyer.pendingAssignments || [];
                const pending = pendingList.find((p: any) => p.id === pendingId);
                if (!pending) return { statusCode: 404, headers, body: JSON.stringify({ error: 'pending_not_found' }) };

                const gate = await canApprove(viewerUid, pending.requestedBy);
                if (!gate.ok) {
                    return { statusCode: 403, headers, body: JSON.stringify({ error: gate.reason }) };
                }

                const rejecter = await getUserProfile(viewerUid);
                await buyerRef.update({
                    pendingAssignments: pendingList.filter((p: any) => p.id !== pendingId),
                    auditTrail: FieldValue.arrayUnion({
                        ts: new Date().toISOString(),
                        action: 'pending_assign_rejected',
                        actor: viewerUid,
                        actorName: rejecter?.name || 'Admin',
                        actorRole: rejecter?.role || 'OWNER',
                        payload: { pendingId, kind: pending.kind, items: pending.items, reason: rejectionReason },
                    }),
                });

                try {
                    const requesterEmail = await resolveUserEmail(pending.requestedBy);
                    if (requesterEmail) {
                        const requester = await getUserProfile(pending.requestedBy);
                        const result = await sendAssignmentDecisionEmail({
                            to: requesterEmail,
                            status: 'REJECTED',
                            requesterName: requester?.name || 'Admin',
                            buyerName: buyer.companyName || 'Buyer',
                            kind: pending.kind,
                            items: pending.items as string[],
                            reason: rejectionReason,
                            decidedByName: rejecter?.name || 'Admin',
                        });
                        if (!result.ok) console.warn('Requester rejection notification failed (non-fatal):', result.error);
                    }
                } catch (err) {
                    console.warn('Requester rejection notification failed (non-fatal):', err);
                }

                return { statusCode: 200, headers, body: JSON.stringify({ success: true, rejected: true }) };
            }

            if (action === 'admin_createSaleOffer') {
                if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };

                const body = JSON.parse(event.body || '{}');
                const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim() : '';
                const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim().toLowerCase() : '';
                const contactPerson = typeof body.contactPerson === 'string' ? body.contactPerson.trim() : '';
                const destination = typeof body.destination === 'string' ? body.destination.trim() : '';
                const batchIds: string[] = Array.isArray(body.batchIds)
                    ? [...new Set<string>(body.batchIds.filter((id: unknown): id is string => typeof id === 'string').map(id => id.trim()).filter(Boolean))]
                    : [];
                const pricePerKgFcfa = body.pricePerKgFcfa;
                const paymentTerms = typeof body.paymentTerms === 'string' ? body.paymentTerms.trim() : '';
                if (!buyerName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)
                    || batchIds.length === 0 || typeof pricePerKgFcfa !== 'number' || !Number.isFinite(pricePerKgFcfa) || pricePerKgFcfa <= 0 || !paymentTerms) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_sale_offer' }) };
                }

                const batchDetails = await getSaleOfferBatchDetails(fid, batchIds, true);
                const batchAvailability = await getBatchAvailability(fid, batchIds);
                if (batchDetails.length !== batchIds.length || batchDetails.some(batch =>
                    !isSaleBatchEligible(batch, batchAvailability[batch.batchId])
                )) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_batch' }) };
                }

                const normalizedEmail = buyerEmail;
                const buyersRef = db.collection('farms').doc(fid).collection('buyers');
                const existingBuyerSnapshot = await buyersRef.where('email', '==', normalizedEmail).limit(1).get();
                let buyerId: string;
                let emailBounced = false;
                if (!existingBuyerSnapshot.empty) {
                    const buyerDoc = existingBuyerSnapshot.docs[0];
                    buyerId = buyerDoc.id;
                    emailBounced = buyerDoc.data().emailBounced === true;
                } else {
                    buyerId = generateBuyerId();
                    await buyersRef.doc(buyerId).set({
                        uid: '',
                        email: normalizedEmail,
                        companyName: buyerName,
                        contactPerson,
                        allowedBatchIds: [],
                        allowedMasterBatchIds: [],
                        isActive: true,
                        createdAt: new Date().toISOString(),
                        lastLoginAt: null,
                        createdBy: viewerUid,
                    });
                }

                const creator = await getUserProfile(viewerUid);
                let createdByEmail = creator?.email || '';
                if (!createdByEmail) {
                    try {
                        const { getAuth } = await import('firebase-admin/auth');
                        createdByEmail = (await getAuth().getUser(viewerUid)).email || '';
                    } catch (err) {
                        console.warn('Could not resolve sale offer creator email:', err);
                    }
                }
                const createdAt = new Date().toISOString();
                const offerId = `OFFER-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
                const offer = {
                    offerId,
                    buyerId,
                    buyerName,
                    buyerEmail: normalizedEmail,
                    contactPerson,
                    destination,
                    batchIds,
                    pricePerKgFcfa,
                    paymentTerms,
                    status: 'PENDING',
                    createdBy: viewerUid,
                    createdByName: creator?.name || 'Admin',
                    createdByEmail,
                    createdAt,
                    decidedAt: null,
                    decidedBy: null,
                };
                await db.collection('farms').doc(fid).collection('sale_offers').doc(offerId).set(offer);

                const totalWeightKg = batchDetails.reduce((sum, batch) => sum + batch.saleWeightKg, 0);
                const emailResult = await sendSaleOfferEmail({
                    to: normalizedEmail,
                    emailBounced,
                    buyerName,
                    offerId,
                    batches: batchDetails,
                    pricePerKgFcfa,
                    totalWeightKg,
                    totalFcfa: pricePerKgFcfa * totalWeightKg,
                    paymentTerms,
                });
                return { statusCode: 200, headers, body: JSON.stringify({ success: true, offerId, emailSent: emailResult.ok }) };
            }

            if (action === 'admin_listSaleOffers') {
                const snapshot = await db.collection('farms').doc(fid).collection('sale_offers')
                    .orderBy('createdAt', 'desc').get();
                const offers = await Promise.all(snapshot.docs.map(async doc => {
                    const offer = doc.data();
                    const batches = await getSaleOfferBatchDetails(fid, Array.isArray(offer.batchIds) ? offer.batchIds : []);
                    const totalWeightKg = batches.reduce((sum, batch) => sum + batch.saleWeightKg, 0);
                    return {
                        ...offer,
                        offerId: offer.offerId || doc.id,
                        batches,
                        totalWeightKg,
                        totalFcfa: Number(offer.pricePerKgFcfa || 0) * totalWeightKg,
                    };
                }));
                return { statusCode: 200, headers, body: JSON.stringify({ offers }) };
            }

            if (action === 'admin_getAcceptedOfferForBatch') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const body = JSON.parse(event.body || '{}');
                const batchNumber = typeof body.batchNumber === 'string' ? body.batchNumber.trim() : '';
                if (!batchNumber) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'batchNumber_required' }) };
                }

                const accepted = await db.collection('farms').doc(fid).collection('sale_offers')
                    .where('batchIds', 'array-contains', batchNumber)
                    .where('status', '==', 'ACCEPTED')
                    .limit(1)
                    .get();
                if (accepted.empty) {
                    return { statusCode: 200, headers, body: JSON.stringify({ offer: null }) };
                }

                const offer = accepted.docs[0].data();
                let buyer = { companyName: '', contactPerson: '' };
                if (offer.buyerId) {
                    const buyerDoc = await db.collection('farms').doc(fid).collection('buyers').doc(offer.buyerId).get();
                    if (buyerDoc.exists) {
                        const buyerData = buyerDoc.data() || {};
                        buyer = {
                            companyName: buyerData.companyName || '',
                            contactPerson: buyerData.contactPerson || '',
                        };
                    }
                }

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({
                        offer: {
                            buyerName: offer.buyerName || '',
                            buyerEmail: offer.buyerEmail || '',
                            buyerId: offer.buyerId || '',
                            pricePerKgFcfa: Number(offer.pricePerKgFcfa) || 0,
                            paymentTerms: offer.paymentTerms || '',
                            destination: offer.destination || '',
                            contactPerson: offer.contactPerson || buyer.contactPerson || '',
                        },
                        buyer,
                    }),
                };
            }

            if (action === 'admin_withdrawAssignment') {
                if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };

                const { buyerId, pendingId } = JSON.parse(event.body || '{}');
                if (!buyerId || !pendingId) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'buyerId and pendingId required' }) };
                }

                const buyerRef = db.collection('farms').doc(fid).collection('buyers').doc(buyerId);
                const buyerDoc = await buyerRef.get();
                if (!buyerDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'buyer_not_found' }) };

                const buyer = buyerDoc.data() || {};
                const pendingList: any[] = buyer.pendingAssignments || [];
                const pending = pendingList.find((p: any) => p.id === pendingId && p.status === 'pending');
                if (!pending) return { statusCode: 404, headers, body: JSON.stringify({ error: 'pending_not_found' }) };

                const gate = await canWithdraw(viewerUid, pending);
                if (!gate.ok) {
                    return { statusCode: 403, headers, body: JSON.stringify({ error: gate.reason }) };
                }

                const withdrawer = await getUserProfile(viewerUid);
                await buyerRef.update({
                    pendingAssignments: pendingList.filter((p: any) => p.id !== pendingId),
                    auditTrail: FieldValue.arrayUnion({
                        ts: new Date().toISOString(),
                        action: 'pending_assign_withdrawn',
                        actor: viewerUid,
                        actorName: withdrawer?.name || 'Admin',
                        actorRole: withdrawer?.role || 'OWNER',
                        payload: { pendingId, kind: pending.kind, items: pending.items },
                    }),
                });

                return { statusCode: 200, headers, body: JSON.stringify({ success: true, withdrawn: true }) };
            }

            if (action === 'admin_listPendingApprovals') {
                const snapshot = await db.collection('farms').doc(fid).collection('buyers').get();
                const pending: any[] = [];
                snapshot.docs.forEach(doc => {
                    const d = doc.data();
                    (d.pendingAssignments || []).forEach((p: any) => {
                        if (p.status === 'pending') {
                            pending.push({
                                buyerId: doc.id,
                                buyerName: d.companyName || 'Buyer',
                                ...p,
                            });
                        }
                    });
                });
                pending.sort((a, b) => (b.requestedAt || '').localeCompare(a.requestedAt || ''));
                return { statusCode: 200, headers, body: JSON.stringify({ pending }) };
            }

            // ── Action: list all buyers (admin only) ───────────────
            if (action === 'admin_listBuyers') {
                const snapshot = await db
                    .collection('farms').doc(fid)
                    .collection('buyers')
                    .orderBy('createdAt', 'desc')
                    .get();

                const buyers = snapshot.docs.map(doc => {
                    const data = doc.data();
                    const masterIds: string[] = data.allowedMasterBatchIds || [];
                    const pendingList: any[] = data.pendingAssignments || [];
                    return {
                        id: doc.id,
                        email: data.email,
                        companyName: data.companyName,
                        contactPerson: data.contactPerson,
                        allowedBatchIds: data.allowedBatchIds || [],
                        allowedBatchCount: (data.allowedBatchIds || []).length,
                        allowedMasterBatchIds: masterIds,
                        allowedMasterCount: masterIds.length,
                        isActive: data.isActive !== false,
                        uid: data.uid || null,
                        createdAt: data.createdAt,
                        lastLoginAt: data.lastLoginAt || null,
                        emailBounced: data.emailBounced === true,
                        emailBounceType: data.emailBounceType || null,
                        lastBounceAt: data.lastBounceAt || null,
                        pendingCount: pendingList.length,
                        pendingAssignments: pendingList,
                        auditTrail: (data.auditTrail || []).slice(-20),
                    };
                });

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ buyers }),
                };
            }

            // ── Action: create new buyer (admin only) ──────────────
            if (action === 'admin_createBuyer') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const body = JSON.parse(event.body || '{}');
                const { email, companyName, contactPerson, allowedBatchIds, allowedMasterBatchIds } = body;

                if (!email || !companyName) {
                    return {
                        statusCode: 400,
                        headers,
                        body: JSON.stringify({ error: 'email and companyName are required' }),
                    };
                }

                const existing = await db
                    .collection('farms').doc(fid)
                    .collection('buyers')
                    .where('email', '==', email.trim().toLowerCase())
                    .limit(1)
                    .get();

                if (!existing.empty) {
                    return {
                        statusCode: 409,
                        headers,
                        body: JSON.stringify({ error: 'buyer_with_email_exists' }),
                    };
                }

                const buyerId = generateBuyerId();
                await db
                    .collection('farms').doc(fid)
                    .collection('buyers')
                    .doc(buyerId)
                    .set({
                        uid: '',
                        email: email.trim().toLowerCase(),
                        companyName: companyName.trim(),
                        contactPerson: (contactPerson || '').trim(),
                        allowedBatchIds: Array.isArray(allowedBatchIds) ? allowedBatchIds : [],
                        allowedMasterBatchIds: Array.isArray(allowedMasterBatchIds) ? allowedMasterBatchIds : [],
                        isActive: true,
                        createdAt: new Date().toISOString(),
                        lastLoginAt: null,
                        createdBy: viewerUid,
                    });

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ id: buyerId, success: true }),
                };
            }

            // ── Action: find or create buyer for the Farm OS Set Export flow ──
            if (action === 'admin_resolveBuyer') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const body = JSON.parse(event.body || '{}');
                const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
                const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
                const contactPerson = typeof body.contactPerson === 'string' ? body.contactPerson.trim() : '';

                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !companyName) {
                    return {
                        statusCode: 400,
                        headers,
                        body: JSON.stringify({ error: 'A valid email and companyName are required.' }),
                    };
                }

                const buyersRef = db.collection('farms').doc(fid).collection('buyers');
                const existing = await buyersRef.where('email', '==', email).limit(1).get();
                if (!existing.empty) {
                    return {
                        statusCode: 200,
                        headers,
                        body: JSON.stringify({ buyerId: existing.docs[0].id, created: false }),
                    };
                }

                const buyerId = generateBuyerId();
                await buyersRef.doc(buyerId).set({
                    uid: '',
                    email,
                    companyName,
                    contactPerson,
                    allowedBatchIds: [],
                    allowedMasterBatchIds: [],
                    isActive: true,
                    createdAt: new Date().toISOString(),
                    lastLoginAt: null,
                    createdBy: viewerUid,
                });

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ buyerId, created: true }),
                };
            }

            // ── Action: update buyer (admin only) ──────────────────
            if (action === 'admin_updateBuyer') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const body = JSON.parse(event.body || '{}');
                const { buyerId, companyName, contactPerson, isActive, allowedMasterBatchIds, emailBounced, email } = body;

                if (!buyerId) {
                    return {
                        statusCode: 400,
                        headers,
                        body: JSON.stringify({ error: 'buyerId is required' }),
                    };
                }

                const updates: Record<string, any> = {};
                if (companyName !== undefined) updates.companyName = companyName.trim();
                if (contactPerson !== undefined) updates.contactPerson = contactPerson.trim();
                if (isActive !== undefined) updates.isActive = !!isActive;
                if (allowedMasterBatchIds !== undefined && Array.isArray(allowedMasterBatchIds)) {
                    updates.allowedMasterBatchIds = allowedMasterBatchIds;
                }

                // Handle email change
                if (email !== undefined) {
                    const cleanEmail = email.trim().toLowerCase();

                    // Check for conflict — another buyer already has this email
                    const existing = await db.collection('farms').doc(fid)
                        .collection('buyers')
                        .where('email', '==', cleanEmail)
                        .get();

                    const hasConflict = existing.docs.some(doc => doc.id !== buyerId);
                    if (hasConflict) {
                        return {
                            statusCode: 409,
                            headers,
                            body: JSON.stringify({
                                error: 'email_already_exists',
                                hint: 'Another buyer already uses this email.',
                            }),
                        };
                    }

                    updates.email = cleanEmail;

                    // Editing the email auto-clears bounce state (unless the caller explicitly sent emailBounced)
                    if (emailBounced === undefined) {
                        updates.emailBounced = false;
                        updates.emailBounceType = null;
                        updates.emailBounceReason = null;
                        updates.lastBounceAt = null;
                    }
                }

                // Handle explicit bounce flag changes (e.g. "Clear bounce flag" button without changing email)
                if (emailBounced !== undefined) {
                    updates.emailBounced = !!emailBounced;
                    if (!emailBounced) {
                        updates.emailBounceType = null;
                        updates.emailBounceReason = null;
                        updates.lastBounceAt = null;
                    }
                }

                if (Object.keys(updates).length === 0) {
                    return {
                        statusCode: 400,
                        headers,
                        body: JSON.stringify({ error: 'no_updates' }),
                    };
                }

                await db
                    .collection('farms').doc(fid)
                    .collection('buyers')
                    .doc(buyerId)
                    .update(updates);

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ success: true }),
                };
            }

            // ── Action: assign or remove batches / master batches (admin only) ──
            if (action === 'admin_assignBatches') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const body = JSON.parse(event.body || '{}');
                const { buyerId, batchIds, mode } = body;
                const kind: 'batch' | 'master' = body.kind === 'master' ? 'master' : 'batch';
                // mode: 'add' | 'remove' | 'set'

                if (!buyerId || !Array.isArray(batchIds)) {
                    return {
                        statusCode: 400,
                        headers,
                        body: JSON.stringify({ error: 'buyerId and batchIds[] are required' }),
                    };
                }

                // ── APPROVAL GATE: mode 'add' creates a pending request, does not apply ──
                if (mode === 'add') {
                    const buyerRef = db.collection('farms').doc(fid).collection('buyers').doc(buyerId);
                    const buyerDoc = await buyerRef.get();
                    if (!buyerDoc.exists) {
                        return { statusCode: 404, headers, body: JSON.stringify({ error: 'buyer_not_found' }) };
                    }

                    // Early validity checks (fail fast so we don't queue impossible requests)
                    for (const id of batchIds as string[]) {
                        const owner = await findBuyerOwner(fid, id, kind, buyerId);
                        if (owner) {
                            const isSelf = owner.id === buyerId;
                            return {
                                statusCode: 409,
                                headers,
                                body: JSON.stringify({
                                    error: 'already_assigned_to_other_buyer',
                                    hint: owner.viaMaster
                                        ? isSelf
                                            ? `Batch ${id} is already part of your bulk shipment ${owner.viaMaster}. It's covered by the bulk — no need to assign it individually.`
                                            : `Batch ${id} is part of bulk ${owner.viaMaster} already assigned to ${owner.companyName}.`
                                        : kind === 'master'
                                            ? `Bulk shipment ${id} is already assigned to ${owner.companyName}.`
                                            : `Batch ${id} is already assigned to ${owner.companyName}.`,
                                    batchId: id,
                                    ownerBuyerId: owner.id,
                                    ownerCompanyName: owner.companyName,
                                    viaMaster: owner.viaMaster || null,
                                }),
                            };
                        }
                    }

                    if (kind === 'batch') {
                        const availability = await getBatchAvailability(fid, batchIds as string[]);
                        const receivedBatchId = (batchIds as string[]).find(id => availability[id]?.isReceived === true);
                        if (receivedBatchId) {
                            return {
                                statusCode: 409,
                                headers,
                                body: JSON.stringify({
                                    error: 'batch_already_received',
                                    batchId: receivedBatchId,
                                    hint: 'This batch was already received by the buyer. The sale is closed — it cannot be assigned again.',
                                }),
                            };
                        }
                    } else {
                        const masterSnapshots = await Promise.all(Array.from({ length: Math.ceil((batchIds as string[]).length / 10) }, (_, index) =>
                            db.collection('farms').doc(fid).collection('master_traceability')
                                .where('masterBatchNumber', 'in', (batchIds as string[]).slice(index * 10, index * 10 + 10)).get()
                        ));
                        const receivedMaster = masterSnapshots.flatMap(snapshot => snapshot.docs)
                            .find(doc => Number(doc.data().receivedAt ?? 0) > 0);
                        if (receivedMaster) {
                            return {
                                statusCode: 409,
                                headers,
                                body: JSON.stringify({
                                    error: 'master_already_received',
                                    masterBatchNumber: receivedMaster.data().masterBatchNumber,
                                    hint: 'This bulk shipment was already received by the buyer. The sale is closed — it cannot be assigned again.',
                                }),
                            };
                        }
                    }

                    // 3. Duplicate pending check  👈 NEW — goes here
                    const existingPending: any[] = buyerDoc.data()?.pendingAssignments || [];
                    const duplicate = existingPending.find((p: any) =>
                        p.kind === kind &&
                        p.mode === mode &&
                        p.items.length === batchIds.length &&
                        p.items.every((existingId: string) => batchIds.includes(existingId))
                    );
                    if (duplicate) {
                        return {
                            statusCode: 409,
                            headers,
                            body: JSON.stringify({
                                error: 'pending_already_exists',
                                hint: 'This exact assignment is already pending approval.',
                                existingPendingId: duplicate.id,
                            }),
                        };
                    }

                    // Create pending entry + audit trail in one write
                    const requester = await getUserProfile(viewerUid);
                    if (!requester) {
                        return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
                    }

                    const pendingId = `pa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                    const now = new Date().toISOString();

                    await buyerRef.update({
                        pendingAssignments: FieldValue.arrayUnion({
                            id: pendingId,
                            kind,
                            mode,
                            items: batchIds,
                            requestedBy: viewerUid,
                            requestedByName: requester.name,
                            requestedByRole: requester.role,
                            requestedAt: now,
                            status: 'pending',
                        }),
                        auditTrail: FieldValue.arrayUnion({
                            ts: now,
                            action: 'pending_assign_requested',
                            actor: viewerUid,
                            actorName: requester.name,
                            actorRole: requester.role,
                            payload: { pendingId, kind, items: batchIds },
                        }),
                    });

                    const pendingNoticeParams = {
                        requesterName: requester.name,
                        requesterRole: requester.role,
                        buyerName: buyerDoc.data()?.companyName || 'Buyer',
                        kind,
                        items: batchIds as string[],
                        requestedAt: now,
                    };
                    for (const recipient of ['Sekou@afrinutsexport.com', 'hamza@afrinutsexport.com']) {
                        try {
                            const notice = await sendPendingAssignmentNoticeEmail({
                                ...pendingNoticeParams,
                                to: recipient,
                            });
                            if (!notice.ok) {
                                console.warn('Pending assignment notice failed (non-fatal)', recipient, notice.error || 'unknown');
                            }
                        } catch (err: any) {
                            console.warn('Pending assignment notice failed (non-fatal)', recipient, err?.message || 'unknown');
                        }
                    }

                    return {
                        statusCode: 200,
                        headers,
                        body: JSON.stringify({
                            success: true,
                            pending: true,
                            pendingId,
                            message: 'Submitted for approval. A senior admin must approve before the buyer is notified.',
                        }),
                    };
                }

                const buyerRef = db
                    .collection('farms').doc(fid)
                    .collection('buyers')
                    .doc(buyerId);

                const buyerDoc = await buyerRef.get();
                if (!buyerDoc.exists) {
                    return { statusCode: 404, headers, body: JSON.stringify({ error: 'buyer_not_found' }) };
                }

                // ── Exclusivity: batch/master can only belong to one buyer ──
                if (mode === 'add') {
                    for (const id of batchIds as string[]) {
                        const owner = await findBuyerOwner(fid, id, kind, buyerId);
                        if (owner) {
                            return {
                                statusCode: 409,
                                headers,
                                body: JSON.stringify({
                                    error: 'already_assigned_to_other_buyer',
                                    hint: owner.viaMaster
                                        ? `Batch ${id} is part of bulk shipment ${owner.viaMaster} already assigned to ${owner.companyName}.`
                                        : kind === 'master'
                                            ? `Bulk shipment ${id} is already assigned to ${owner.companyName}.`
                                            : `Batch ${id} is already assigned to ${owner.companyName}.`,
                                    batchId: id,
                                    ownerBuyerId: owner.id,
                                    ownerCompanyName: owner.companyName,
                                    viaMaster: owner.viaMaster || null,
                                }),
                            };
                        }
                    }
                }

                const field = kind === 'master' ? 'allowedMasterBatchIds' : 'allowedBatchIds';
                const current: string[] = buyerDoc.data()?.[field] || [];
                let next: string[];

                if (mode === 'add') {
                    next = Array.from(new Set([...current, ...batchIds]));
                } else if (mode === 'remove') {
                    next = current.filter(id => !batchIds.includes(id));
                } else {
                    next = batchIds;
                }

                await buyerRef.update({ [field]: next });

                // Notify buyer of newly assigned shipments (best-effort, non-blocking)
                if (mode === 'add') {
                    const buyerData = buyerDoc.data() || {};
                    const alreadyHad: string[] = buyerData?.[field] || [];
                    const newlyAssigned = (batchIds as string[]).filter(id => !alreadyHad.includes(id));

                    if (newlyAssigned.length > 0 && buyerData.email) {
                        try {
                            let masterSummary: string | undefined;
                            if (kind === 'master') {
                                // Fetch the master doc for a nicer summary
                                const mSnap = await db.collection('farms').doc(fid)
                                    .collection('master_traceability')
                                    .where('masterBatchNumber', '==', newlyAssigned[0])
                                    .limit(1).get();
                                if (!mSnap.empty) {
                                    const m = mSnap.docs[0].data();
                                    masterSummary = `${m.masterBatchNumber} · ${m.totalBatches} batches · ${((m.totalWeightKg||0)/1000).toFixed(1)}T${m.destination ? ` · ${m.destination}` : ''}`;
                                }
                            }
                            await sendBuyerNotification({
                                emailBounced: buyerData.emailBounced === true,
                                to: buyerData.email,
                                companyName: buyerData.companyName || 'Buyer',
                                contactPerson: buyerData.contactPerson,
                                kind,
                                ids: newlyAssigned,
                                masterSummary,
                            });
                        } catch (notifyErr) {
                            // Never fail the assignment because of email
                            console.warn('Buyer notification failed (non-fatal):', notifyErr);
                        }
                    }
                }

                const fresh = (await buyerRef.get()).data() || {};

                let notified = false;
                if (mode === 'add') {
                    const buyerData = buyerDoc.data() || {};
                    const alreadyHad: string[] = buyerData?.[field] || [];
                    const newlyAssigned = (batchIds as string[]).filter(id => !alreadyHad.includes(id));

                    if (newlyAssigned.length > 0 && buyerData.email) {
                        try {
                            let masterSummary: string | undefined;
                            if (kind === 'master') {
                                const mSnap = await db.collection('farms').doc(fid)
                                    .collection('master_traceability')
                                    .where('masterBatchNumber', '==', newlyAssigned[0])
                                    .limit(1).get();
                                if (!mSnap.empty) {
                                    const m = mSnap.docs[0].data();
                                    masterSummary = `${m.masterBatchNumber} · ${m.totalBatches} batches · ${((m.totalWeightKg||0)/1000).toFixed(1)}T${m.destination ? ` · ${m.destination}` : ''}`;
                                }
                            }

                            // This is the only place we call sendBuyerNotification
                            const result = await sendBuyerNotification({
                                emailBounced: buyerData.emailBounced === true,
                                to: buyerData.email,
                                companyName: buyerData.companyName || 'Buyer',
                                contactPerson: buyerData.contactPerson,
                                kind,
                                ids: newlyAssigned,
                                masterSummary,
                            });
                            notified = result.ok;
                        } catch (notifyErr) {
                            console.warn('Buyer notification failed (non-fatal):', notifyErr);
                        }
                    }
                }

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({
                        success: true,
                        kind,
                        allowedBatchIds: fresh.allowedBatchIds || [],
                        allowedMasterBatchIds: fresh.allowedMasterBatchIds || [],
                        notified,
                        emailBounced: fresh.emailBounced === true,
                    }),
                };
            }



            // ── Action: delete buyer (admin only) ──────────────────
            if (action === 'admin_deleteBuyer') {
                if (event.httpMethod !== 'POST') {
                    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                }

                const body = JSON.parse(event.body || '{}');
                const { buyerId } = body;

                if (!buyerId) {
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'buyerId is required' }) };
                }

                await db
                    .collection('farms').doc(fid)
                    .collection('buyers')
                    .doc(buyerId)
                    .delete();

                return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
            }

            // ── Action: list all available batches (admin only) ────
            if (action === 'admin_listBatches') {
                const [rcnSnapshot, kernelSnapshot, stageRecordsSnapshot] = await Promise.all([
                    db.collection('farms').doc(fid).collection('rcn_quality_batches')
                        .orderBy('processingDate', 'desc').limit(150).get(),
                    db.collection('farms').doc(fid).collection('kernel_quality_batches')
                        .orderBy('processingDate', 'desc').limit(150).get(),
                    db.collection('farms').doc(fid).collection('processing_stage_records').get(),
                ]);
                const sortedDocs = [...rcnSnapshot.docs, ...kernelSnapshot.docs]
                    .filter(doc => !isCancelledBatch(doc.data()))
                    .sort((a, b) => Number(b.get('processingDate') || 0) - Number(a.get('processingDate') || 0));
                const docsByBatchNumber = new Map<string, (typeof sortedDocs)[number]>();
                const docsWithoutBatchNumber: typeof sortedDocs = [];
                sortedDocs.forEach(doc => {
                    const batchNumber = String(doc.get('batchNumber') || '');
                    if (!batchNumber) {
                        docsWithoutBatchNumber.push(doc);
                        return;
                    }
                    const previous = docsByBatchNumber.get(batchNumber);
                    if (!previous) {
                        docsByBatchNumber.set(batchNumber, doc);
                        return;
                    }
                    const docHasQc = Number(doc.get('kernelQcDate') || 0) > 0;
                    const previousHasQc = Number(previous.get('kernelQcDate') || 0) > 0;
                    if ((docHasQc && !previousHasQc)
                        || (docHasQc === previousHasQc
                            && doc.ref.parent.id === 'rcn_quality_batches'
                            && previous.ref.parent.id !== 'rcn_quality_batches')) {
                        docsByBatchNumber.set(batchNumber, doc);
                    }
                });
                const batchDocs = [...docsByBatchNumber.values(), ...docsWithoutBatchNumber]
                    .sort((a, b) => Number(b.get('processingDate') || 0) - Number(a.get('processingDate') || 0))
                    .slice(0, 150);
                const stageRecordsByBatchId = new Map<string, any[]>();
                stageRecordsSnapshot.docs.forEach(stageDoc => {
                    const stage = stageDoc.data();
                    const batchId = String(stage.batchId || '');
                    if (!batchId) return;
                    const records = stageRecordsByBatchId.get(batchId) || [];
                    records.push(stage);
                    stageRecordsByBatchId.set(batchId, records);
                });
                const batchNumbers = batchDocs.map(doc => String(doc.get('batchNumber') || '')).filter(Boolean);
                const batchAvailability = await getBatchAvailability(fid, batchNumbers);
                const [partsSnapshot, locationsSnapshot] = await Promise.all([
                    db.collection('farms').doc(fid).collection('warehouse_parts').get(),
                    db.collection('farms').doc(fid).collection('warehouse_locations').get(),
                ]);
                const finishedCodes = new Set(locationsSnapshot.docs.filter(d => d.get('zone') === 'FINISHED')
                    .map(d => String(d.get('code') || d.id)));
                const cartonsByBatch = new Map<string, number>();
                partsSnapshot.docs.forEach(doc => {
                    const part = doc.data();
                    if (!part.confirmed || !(finishedCodes.has(String(part.code)) || String(part.code).startsWith('FIN-'))) return;
                    const id = String(part.batchId);
                    cartonsByBatch.set(id, (cartonsByBatch.get(id) || 0) + (Number(part.bags) || 0));
                });

                const batches = batchDocs
                    .map(doc => {
                        const data = doc.data();
                        const batchId = String(data.batchNumber || '');
                        const stageRecords = stageRecordsByBatchId.get(String(data.id ?? doc.id)) || [];
                        const packedStage = stageRecords.find(stage => Number(stage.stage) === 9);
                        const packed = Boolean(packedStage);
                        const cartonCount = cartonsByBatch.get(String(data.id ?? doc.id)) ?? null;
                        return {
                            id: doc.id,
                            cartonCount,
                            saleWeightKg: getSaleWeightKg({packed, packedWeightKg: packed ? Number(packedStage.outputWeightKg) || 0 : null,
                                productType: data.productType, kernelOutputKg: Number(data.kernelOutputKg) || 0, weightKg: Number(data.weightKg) || 0}),
                            batchId: data.batchNumber,
                            processingDate: data.processingDate,
                            qualityGrade: data.qualityGrade,
                            intakeGrade: data.intakeGrade ?? null,
                            intakeRcnQualityScore: data.intakeRcnQualityScore ?? null,
                            regradeGrade: data.regradeGrade ?? null,
                            regradeRcnQualityScore: data.regradeRcnQualityScore ?? null,
                            regradeDate: data.regradeDate ?? null,
                            regradeBy: data.regradeBy ?? null,
                            regradeNote: data.regradeNote ?? null,
                            korGPerKg: data.korGPerKg ?? null,
                            moistureContent: data.moistureContent ?? null,
                            nutCount: data.nutCountPerKg ?? null,
                            sourceType: data.sourceType,
                            weightKg: data.weightKg,
                            kernelOutputKg: Number(data.kernelOutputKg) || null,
                            productType: data.productType,
                            packed,
                            packedWeightKg: packed ? Number(packedStage.outputWeightKg) || 0 : null,
                            inProcess: stageRecords.length > 0 && !packed,
                            kernelQcVerdict: data.kernelQcVerdict ?? null,
                            kernelQcDate: Number(data.kernelQcDate) || 0,
                            kernelMoistureContent: Number(data.kernelMoistureContent) || 0,
                            ...(batchAvailability[batchId] || { isTraced: false, isAssigned: false, isSold: false, isReceived: false, isActiveOffer: false }),
                            // Kept internal — not sent to the UI, but used to decide
                            // which phase the batch belongs to when Phase 2 lands.
                            _phase: data.productType === 'RCN' ? 1 : 2,
                        };
                    })
                    // ── Hide rejected batches from the assign dropdown ──
                    .filter(b => b.qualityGrade !== 'REJECT')
                    // ── Show the 100 most recent non-rejected ──
                    .slice(0, 100)
                    .map(({ _phase, ...rest }) => rest); // strip internal field

                return { statusCode: 200, headers, body: JSON.stringify({ batches }) };
            }

            // ── Action: list master batches / bulk shipments (admin only) ──
            if (action === 'admin_listMasterBatches') {
                const snapshot = await db
                    .collection('farms').doc(fid)
                    .collection('master_traceability')
                    .orderBy('exportDate', 'desc')
                    .limit(100)
                    .get();

                const masters = snapshot.docs.map(doc => {
                    const d = doc.data();
                    const childBatchNumbers = parseMasterBatchNumbers(d.batchNumbers);
                    return {
                        id: doc.id,
                        masterBatchNumber: d.masterBatchNumber,
                        shipmentName: d.shipmentName || null,
                        buyer: d.buyer || null,
                        destination: d.destination || null,
                        exportDate: d.exportDate || null,
                        totalBatches: d.totalBatches || childBatchNumbers.length,
                        totalWeightKg: d.totalWeightKg || 0,
                        grades: d.grades || null,
                        batchNumbers: childBatchNumbers,
                        traceabilityUrl: d.traceabilityUrl || null,
                        isReceived: Number(d.receivedAt ?? 0) > 0,
                    };
                });

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ masters }),
                };
            }

            // ── Action: assignment ownership map (admin only) ──────
            if (action === 'admin_listAssignments') {
                const [buyersSnap, mastersSnap] = await Promise.all([
                    db.collection('farms').doc(fid).collection('buyers').get(),
                    db.collection('farms').doc(fid).collection('master_traceability').get(),
                ]);

                const batchOwners: Record<string, string> = {};
                const masterOwners: Record<string, string> = {};

                buyersSnap.docs.forEach(doc => {
                    const d = doc.data();
                    (d.allowedBatchIds || []).forEach((b: string) => { batchOwners[b] = d.companyName || 'Buyer'; });
                    (d.allowedMasterBatchIds || []).forEach((m: string) => { masterOwners[m] = d.companyName || 'Buyer'; });
                });

                // childBatchNumber → parent masterBatchNumber (used by the UI to gray out
                // batches that are already inside someone's bulk shipment)
                const childToMaster: Record<string, string> = {};
                mastersSnap.docs.forEach(doc => {
                    const d = doc.data();
                    const children = parseMasterBatchNumbers(d.batchNumbers);
                    children.forEach(c => { childToMaster[c] = d.masterBatchNumber; });
                });

                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({ batchOwners, masterOwners, childToMaster }),
                };
            }

            return { statusCode: 400, headers, body: JSON.stringify({ error: 'unknown_admin_action' }) };
        }

        // ── BUYER ACTIONS: require a buyer record ──────────────────
        const buyer = await getBuyerRecord(fid, viewerUid);
        if (!buyer) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_a_buyer' }) };

        if (['getSaleOffer', 'acceptSaleOffer', 'rejectSaleOffer'].includes(action || '')) {
            const roleDoc = await db.collection('users').doc(viewerUid).get();
            const viewerRole = roleDoc.exists ? roleDoc.data()?.role : null;
            if (['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'FIELD_OFFICER', 'WORKER'].includes(viewerRole)) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_a_buyer' }) };
            }
            if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };

            const offerId = typeof query.offerId === 'string' ? query.offerId.trim() : '';
            if (!offerId) return { statusCode: 400, headers, body: JSON.stringify({ error: 'offerId_required' }) };
            const offerRef = db.collection('farms').doc(fid).collection('sale_offers').doc(offerId);
            const offerDoc = await offerRef.get();
            if (!offerDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'offer_not_found' }) };
            const offer = offerDoc.data() || {};
            if (String(offer.buyerEmail || '').toLowerCase() !== String(buyer.email || '').toLowerCase()) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            }

            if (action === 'getSaleOffer') {
                const batches = await getSaleOfferBatchDetails(fid, Array.isArray(offer.batchIds) ? offer.batchIds : []);
                const totalWeightKg = batches.reduce((sum, batch) => sum + batch.saleWeightKg, 0);
                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify({
                        offer: {
                            offerId: offer.offerId || offerDoc.id,
                            buyerName: offer.buyerName,
                            buyerEmail: offer.buyerEmail,
                            batchIds: offer.batchIds || [],
                            pricePerKgFcfa: offer.pricePerKgFcfa,
                            paymentTerms: offer.paymentTerms,
                            status: offer.status,
                            createdAt: offer.createdAt,
                            decidedAt: offer.decidedAt ?? null,
                            batches,
                            totalWeightKg,
                            totalFcfa: Number(offer.pricePerKgFcfa || 0) * totalWeightKg,
                        },
                    }),
                };
            }

            const nextStatus = action === 'acceptSaleOffer' ? 'ACCEPTED' : 'REJECTED';
            const decidedAt = new Date().toISOString();
            const result = await db.runTransaction(async transaction => {
                const currentDoc = await transaction.get(offerRef);
                if (!currentDoc.exists) return { error: 'offer_not_found' as const };
                const current = currentDoc.data() || {};
                if (String(current.buyerEmail || '').toLowerCase() !== String(buyer.email || '').toLowerCase()) {
                    return { error: 'not_authorized' as const };
                }
                if (current.status !== 'PENDING') return { error: 'offer_already_decided' as const };
                transaction.update(offerRef, { status: nextStatus, decidedAt, decidedBy: viewerUid });
                return { offer: current };
            });
            if ('error' in result) {
                const statusCode = result.error === 'offer_not_found' ? 404 : result.error === 'not_authorized' ? 403 : 409;
                return { statusCode, headers, body: JSON.stringify({ error: result.error }) };
            }

            try {
                await sendOfferDecisionEmail({
                    to: result.offer.createdByEmail || '',
                    status: nextStatus,
                    buyerName: result.offer.buyerName || buyer.companyName,
                    offerId,
                    batchIds: result.offer.batchIds || [],
                    pricePerKgFcfa: Number(result.offer.pricePerKgFcfa || 0),
                });
            } catch (err) {
                console.warn('Offer decision notification failed (non-fatal):', err);
            }
            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ success: true, accepted: nextStatus === 'ACCEPTED', rejected: nextStatus === 'REJECTED' }),
            };
        }

        if (action === 'confirmReceipt') {
            const roleDoc = await db.collection('users').doc(viewerUid).get();
            const viewerRole = roleDoc.exists ? roleDoc.data()?.role : null;
            if (['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'FIELD_OFFICER', 'WORKER'].includes(viewerRole)) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_a_buyer' }) };
            }

            const masterBatchNumber = typeof query.masterBatchNumber === 'string' ? query.masterBatchNumber.trim() : '';
            const batchNumber = typeof query.batchNumber === 'string' ? query.batchNumber.trim() : '';
            if (Boolean(masterBatchNumber) === Boolean(batchNumber)) {
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'exactly_one_shipment_identifier_required' }) };
            }

            if (batchNumber) {
                if (!(buyer.allowedBatchIds || []).includes(batchNumber)) {
                    return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
                }

                const traceSnapshot = await db.collection('farms').doc(fid).collection('batch_traceability')
                    .where('batchNumber', '==', batchNumber)
                    .limit(1)
                    .get();
                if (traceSnapshot.empty) {
                    return { statusCode: 404, headers, body: JSON.stringify({ error: 'batch_not_shipped' }) };
                }

                const traceRef = traceSnapshot.docs[0].ref;
                const receipt = await db.runTransaction(async transaction => {
                    const traceDoc = await transaction.get(traceRef);
                    if (!traceDoc.exists) return { notFound: true as const };
                    const traceData = traceDoc.data() || {};
                    if (Number(traceData.receivedAt ?? 0) > 0) return { unchanged: true as const };

                    const stampedAt = Date.now();
                    transaction.update(traceRef, { receivedAt: stampedAt, receivedBy: buyer.id });
                    return { unchanged: false as const, receivedAt: stampedAt };
                });

                if ('notFound' in receipt) {
                    return { statusCode: 404, headers, body: JSON.stringify({ error: 'batch_not_shipped' }) };
                }
                return {
                    statusCode: 200,
                    headers,
                    body: JSON.stringify(receipt.unchanged
                        ? { success: true, unchanged: true }
                        : { success: true, receivedAt: receipt.receivedAt }),
                };
            }

            const masterSnapshot = await db.collection('farms').doc(fid).collection('master_traceability')
                .where('masterBatchNumber', '==', masterBatchNumber)
                .limit(1)
                .get();
            if (masterSnapshot.empty) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            }

            const masterRef = masterSnapshot.docs[0].ref;
            const receipt = await db.runTransaction(async transaction => {
                const masterDoc = await transaction.get(masterRef);
                if (!masterDoc.exists) return { notAuthorized: true as const };
                const masterData = masterDoc.data() || {};
                const masterChildren = parseMasterBatchNumbers(masterData.batchNumbers);
                const assignedToBuyer = (buyer.allowedMasterBatchIds || []).includes(masterBatchNumber)
                    || masterChildren.some((childNumber: string) => (buyer.allowedBatchIds || []).includes(childNumber));
                if (!assignedToBuyer) return { notAuthorized: true as const };

                const receivedAt = Number(masterData.receivedAt ?? 0);
                if (receivedAt > 0) return { unchanged: true as const };

                const stampedAt = Date.now();
                transaction.update(masterRef, { receivedAt: stampedAt, receivedBy: buyer.id });
                return { unchanged: false as const, receivedAt: stampedAt };
            });

            if ('notAuthorized' in receipt) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            }
            return {
                statusCode: 200,
                headers,
                body: JSON.stringify(receipt.unchanged
                    ? { success: true, unchanged: true }
                    : { success: true, receivedAt: receipt.receivedAt }),
            };
        }

        if (action === 'complianceProgrammes') {
            const programmesSnapshot = await db.collection('farms').doc(fid).collection('certifications').get();
            const now = Date.now();
            const programmes = programmesSnapshot.docs
                .map(doc => buyerProgrammeShape(doc, now))
                .sort((a, b) => a.certificationName.localeCompare(b.certificationName));
            return { statusCode: 200, headers, body: JSON.stringify({ programmes }) };
        }

        if (action === 'complianceProgramme') {
            const certificationId = typeof query.certificationId === 'string' ? query.certificationId.trim() : '';
            if (!certificationId) {
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_certification_id' }) };
            }
            const certificationDoc = await db.collection('farms').doc(fid).collection('certifications').doc(certificationId).get();
            if (!certificationDoc.exists) {
                return { statusCode: 404, headers, body: JSON.stringify({ error: 'programme_not_found' }) };
            }
            const details = await buyerComplianceProgramme(fid, certificationDoc);
            return { statusCode: 200, headers, body: JSON.stringify(details) };
        }

        if (!action || action === 'me') {
            return {
                statusCode: 200, headers,
                body: JSON.stringify({
                    buyer: {
                        id: buyer.id,
                        email: buyer.email,
                        companyName: buyer.companyName,
                        contactPerson: buyer.contactPerson,
                        allowedBatchCount: (buyer.allowedBatchIds || []).length,
                        allowedMasterCount: (buyer.allowedMasterBatchIds || []).length,
                    },
                }),
            };
        }

        if (action === 'myBatches') {
            const allowedBatchIds: string[] = buyer.allowedBatchIds || [];
            const allowedMasterBatchIds: string[] = buyer.allowedMasterBatchIds || [];

            // ── Resolve any assigned masters ──
            const masters: any[] = [];
            for (const masterNumber of allowedMasterBatchIds) {
                const masterSnap = await db
                    .collection('farms').doc(fid)
                    .collection('master_traceability')
                    .where('masterBatchNumber', '==', masterNumber)
                    .limit(1)
                    .get();
                if (masterSnap.empty) continue;
                const m = masterSnap.docs[0].data();
                masters.push({
                    masterBatchNumber: m.masterBatchNumber,
                    shipmentName: m.shipmentName || null,
                    buyer: m.buyer || null,
                    destination: m.destination || null,
                    totalBatches: m.totalBatches || parseMasterBatchNumbers(m.batchNumbers).length,
                    totalWeightKg: m.totalWeightKg || 0,
                    grades: m.grades || null,
                    exportDate: m.exportDate || null,
                    receivedAt: m.receivedAt || null,
                    receivedBy: m.receivedBy || null,
                });
            }

            // ── Enrich individual batches ──
            const enrichedBatches = allowedBatchIds.length > 0
                ? await enrichBatches(fid, allowedBatchIds)
                : [];

            // ── Enrich master children (each master becomes a group) ──
            const mastersWithChildren: any[] = [];
            for (const master of masters) {
                const masterSnap = await db
                    .collection('farms').doc(fid)
                    .collection('master_traceability')
                    .where('masterBatchNumber', '==', master.masterBatchNumber)
                    .limit(1)
                    .get();
                if (masterSnap.empty) continue;
                const childBatchNumbers = parseMasterBatchNumbers(masterSnap.docs[0].data().batchNumbers);
                const children = await enrichBatches(fid, childBatchNumbers);
                mastersWithChildren.push({ ...master, batches: children });
            }

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({
                    buyer: { companyName: buyer.companyName, contactPerson: buyer.contactPerson },
                    // ── New shape: both arrays present, either may be empty ──
                    batches: enrichedBatches,
                    masters: mastersWithChildren,
                    // ── Legacy flags for backward compat with the current buyer dashboard ──
                    isBulk: masters.length > 0 && enrichedBatches.length === 0,
                    masterBatch: masters.length > 0 ? masters[0] : null,
                }),
            };
        }

        return { statusCode: 400, headers, body: JSON.stringify({ error: 'unknown_action' }) };
    } catch (error: any) {
        console.error('Buyer portal error:', error);
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'internal_error' }) };
    }
};
