import { confirmBuyerReceipt, preferredTrace } from './_lib/buyerReceipt';
import { dispatchMoveForBatch, eventTimestamp, isDispatched, isReceivedAfterDispatch, isSimulation, readFinanceData, saleProjection } from './_lib/financeProjection';
import { legacyInvoice, invoiceSequence, formatInvoice } from './_lib/saleInvoice';
import { approvedReferences, lotKey } from './_lib/dispatchEligibility';
import { canReadTraceSaleState, canonicalTraceVerificationCode, saleListStatePayload, traceSaleStatePayload } from './_lib/traceShipmentState';
import { financeCapacity, saleApprovalGate, upfrontPercent, paymentSummary, validBalanceDueDays, balanceDueDays, normalizeBusinessRoles } from './_lib/finance';
import { checkedOfferTotal, renderSaleOfferEmail } from './_lib/saleOfferEmailContent';
import { canReadProcessingQueue, processingQueueStatus } from './_lib/processingQueueStatus';
import { isCancelledBatch } from './_lib/cancelledBatch';
import type { Handler, HandlerEvent } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { buyerDocuments } from './_lib/traceDocuments';
import { authenticate } from './_lib/auth';
import { buyerAccountIsDisabled, buyerOfferEmailMatches, buyerOfferRoleIsRefused, saleOfferResendError } from './_lib/saleOfferAccess';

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
    const actor = await db.collection('users').doc(uid).get();
    // Buyers authenticate through the buyers collection and do not have staff
    // users/{uid} records. An existing, explicitly disabled account stays blocked.
    if (buyerAccountIsDisabled(actor.exists, actor.data()?.isActive)) return null;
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
        if (!userRecord.emailVerified) return null;
        const email = userRecord.email;

        if (email) {
            snapshot = await db.collection('farms').doc(fid).collection('buyers').where('email', '==', email).where('isActive', '==', true).get();
            const claimable = snapshot.docs.filter(doc => !doc.data().uid);
            if (claimable.length === 1) {
                const buyerDoc = claimable[0];
                await db.runTransaction(async tx => {
                    const fresh = await tx.get(buyerDoc.ref);
                    if (fresh.data()?.uid || fresh.data()?.isActive !== true) throw new Error('buyer_not_claimable');
                    tx.update(buyerDoc.ref, { uid, lastLoginAt: new Date().toISOString() });
                });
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

// ── Role hierarchy ──────────────────────────────────────────
const ROLE_RANK: Record<string, number> = { OWNER: 2, CEO: 2, MANAGER: 1 };

async function getUserProfile(uid: string): Promise<{ role: string; name: string; email?: string; businessRoles?: unknown; isActive?: boolean } | null> {
    const doc = await db.collection('users').doc(uid).get();
    if (!doc.exists) return null;
    const data = doc.data() || {};
    if (typeof data.role !== 'string' || !ROLE_RANK[data.role]) return null;
    return {
        role: data.role,
        name: data.name || data.email || 'Admin',
        email: data.email,
        businessRoles: normalizeBusinessRoles(data.businessRoles),
        isActive: data.isActive,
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
    const approver = await getUserProfile(approverUid);
    return saleApprovalGate(approver, approverUid, requesterUid);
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
            qualityBatchId: Number(numericBatchId),
            qualityGrade: data.qualityGrade ?? null,
            korGPerKg: data.korGPerKg ?? null,
            moistureContent: data.moistureContent ?? null,
            nutCount: data.nutCountPerKg ?? null,
            weightKg,
            kernelOutputKg,
            productType: data.productType ?? null,
            packed,
            saleWeightKg,
            ...(includeEligibilityDetails ? {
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

async function getBatchAvailability(fid: string, batchNumbers: string[]): Promise<Record<string, { isTraced: boolean; isAssigned: boolean; isSold: boolean; isReceived: boolean; isDispatched: boolean; dispatchedAt: number; isActiveOffer: boolean }>> {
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
    const availabilityQualitySnapshots = await Promise.all(Array.from({ length: Math.ceil(ids.length / 10) }, (_, index) =>
        ['rcn_quality_batches', 'kernel_quality_batches'].map(name =>
            farmRef.collection(name).where('batchNumber', 'in', ids.slice(index * 10, index * 10 + 10)).get())
    ).flat());
    const availabilityQuality = availabilityQualitySnapshots.flatMap(snapshot => snapshot.docs
        .filter(doc => !isCancelledBatch(doc.data())).map(doc => ({ id: doc.id, ...doc.data() })));
    const movementIds = [...new Map(availabilityQuality.flatMap(item => {
        const numeric = Number(item.id);
        return Number.isSafeInteger(numeric) && String(numeric) === String(item.id)
            ? [[String(item.id), item.id], [`number:${item.id}`, numeric]]
            : [[String(item.id), item.id]];
    })).values()];
    const availabilityMoveSnapshots = await Promise.all(Array.from({ length: Math.ceil(movementIds.length / 10) }, (_, index) =>
        farmRef.collection('location_moves').where('batchId', 'in', movementIds.slice(index * 10, index * 10 + 10)).get()
    ));
    const availabilityMoves = availabilityMoveSnapshots.flatMap(snapshot => snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    const dispatchAtByBatch = new Map<string, number>();
    for (const batchNumber of ids) {
        if (!isDispatched([batchNumber], availabilityMoves, availabilityQuality)) continue;
        const move = dispatchMoveForBatch(batchNumber, availabilityMoves, availabilityQuality);
        const movedAt = eventTimestamp(move?.movedAt);
        if (movedAt > 0) dispatchAtByBatch.set(batchNumber, movedAt);
    }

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
    const masterReceiptCandidates: Array<{ batchIds: string[]; receivedAt: unknown }> = [];
    mastersSnapshot.docs.forEach(doc => {
        const master = doc.data();
        const masterId = String(master.masterBatchNumber || '');
        const childIds = parseMasterBatchNumbers(master.batchNumbers);
        masterReceiptCandidates.push({ batchIds: childIds, receivedAt: master.receivedAt });
        childIds.forEach(batchId => {
            tracedBatchIds.add(batchId);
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
            if (isReceivedAfterDispatch(trace.receivedAt, dispatchAtByBatch.get(batchId))) receivedBatchIds.add(batchId);
        }
    }));
    masterReceiptCandidates.forEach(({ batchIds, receivedAt }) => {
        const dispatchTimes = batchIds.map(batchId => dispatchAtByBatch.get(batchId) || 0);
        if (batchIds.length > 0 && dispatchTimes.every(time => time > 0) &&
            isReceivedAfterDispatch(receivedAt, Math.max(...dispatchTimes))) {
            batchIds.forEach(batchId => receivedBatchIds.add(batchId));
        }
    });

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
            isDispatched: dispatchAtByBatch.has(batchId),
            dispatchedAt: dispatchAtByBatch.get(batchId) || 0,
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

    let magicLink: string;
    try {
        const { getAuth } = await import('firebase-admin/auth');
        const continueUrl = new URL('https://www.afrinutsexport.com/portal/auth/callback');
        continueUrl.searchParams.set('redirect', `/portal/offer/${params.offerId}`);
        continueUrl.searchParams.set('email', params.to);
        magicLink = await getAuth().generateSignInWithEmailLink(params.to, {
            url: continueUrl.toString(), handleCodeInApp: true,
        });
    } catch {
        return { ok: false, error: 'secure_link_failed' };
    }
    let message: ReturnType<typeof renderSaleOfferEmail>;
    try {
        message = renderSaleOfferEmail({ ...params, url: magicLink });
    } catch {
        return { ok: false, error: 'offer_total_mismatch' };
    }

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: FROM_EMAIL, to: params.to, ...message }),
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
    const rawMoves: any[] = [];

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

    // Assigned-buyer responses may show the shipment identity and receipt
    // attribution, but never join price, totals, or revenue identifiers.
    const traceFinanceById = new Map<string, any>();
    if (rawTraces.length) {
        const financeRefs = rawTraces.map(trace => db.collection('farms').doc(fid)
            .collection('traceability_finance').doc(`batch-${trace.id}`));
        const financeDocs = await db.getAll(...financeRefs);
        financeDocs.forEach(doc => {
            if (doc.exists) {
                const data = doc.data() || {};
                traceFinanceById.set(doc.id.slice('batch-'.length), {
                    buyer: data.buyer || null, destination: data.destination || null,
                    receivedBy: data.receivedBy || null,
                });
            }
        });
        for (const trace of rawTraces) Object.assign(trace, traceFinanceById.get(String(trace.id)) || {});
    }

    const moveBatchIds = [...new Map(rawBatches.flatMap(batch => {
        const id = String(batch.id);
        const numeric = Number(id);
        return Number.isSafeInteger(numeric) && String(numeric) === id
            ? [[id, id], [`number:${id}`, numeric]]
            : [[id, id]];
    })).values()];
    for (let i = 0; i < moveBatchIds.length; i += 10) {
        const moveSnap = await db.collection('farms').doc(fid).collection('location_moves')
            .where('batchId', 'in', moveBatchIds.slice(i, i + 10)).get();
        moveSnap.docs.forEach(doc => rawMoves.push({ id: doc.id, ...doc.data() }));
    }
    const dispatchedMoves = new Map<string, any>();
    for (const batch of rawBatches) {
        const batchNumber = String(batch.batchNumber || '');
        if (!batchNumber || !isDispatched([batchNumber], rawMoves, rawBatches)) continue;
        const move = dispatchMoveForBatch(batchNumber, rawMoves, rawBatches);
        if (move) dispatchedMoves.set(batchNumber, move);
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

    const traceByBatch = new Map<string, any>();
    for (const trace of rawTraces) {
        const key = String(trace.batchNumber || '');
        const previous = traceByBatch.get(key);
        const dispatchAt = eventTimestamp(dispatchedMoves.get(key)?.movedAt);
        const previousIsReceived = isReceivedAfterDispatch(previous?.receivedAt, dispatchAt);
        const traceIsReceived = isReceivedAfterDispatch(trace.receivedAt, dispatchAt);
        if (!previous || (traceIsReceived && !previousIsReceived) ||
            (traceIsReceived === previousIsReceived && preferredTrace(previous, trace) === trace)) {
            traceByBatch.set(key, trace);
        }
    }
    const revenueByBatch = new Map(rawRevenues.map(r => [r.batchNumber, r]));

    const enriched = rawBatches.filter(b => dispatchedMoves.has(String(b.batchNumber || ''))).map(b => {
        const trace = traceByBatch.get(String(b.batchNumber || ''));
        const dispatchMove = dispatchedMoves.get(String(b.batchNumber || ''));
        const hasValidReceipt = isReceivedAfterDispatch(trace?.receivedAt, dispatchMove?.movedAt);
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
            shippedAt: toIsoDateOrNull(dispatchMove?.movedAt),
            receivedAt: hasValidReceipt ? toIsoDateOrNull(trace?.receivedAt) : null,
            receivedBy: hasValidReceipt ? trace?.receivedBy || null : null,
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
            status: 'SHIPPED',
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
            packed: Boolean(packedStage),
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


async function addSaleApprovalAudit(write: FirebaseFirestore.WriteBatch, farmId: string, buyerId: string,
    pending: any, actorUid: string, actor: any, kind: string, reason = '') {
    const farm = db.collection('farms').doc(farmId);
    const offers = await farm.collection('sale_offers').where('buyerId', '==', buyerId).get();
    const offer = offers.docs.find(d => Array.isArray(pending.items) && pending.items.length > 0 &&
        pending.items.every((id: string) => (d.data().batchIds || []).includes(id)));
    if (!offer) return;
    const id = kind + '-' + pending.id;
    write.create(farm.collection('finance_audit_events').doc(id), {
        id, kind, saleId: offer.id, buyerId, actorUid, actorName: actor?.name || 'Admin',
        capacity: financeCapacity(actor), createdAt: Date.now(), reason,
        isSimulation: /^SIM(?:\s|[-_]|$)/i.test(String(offer.data().buyerName || '')) || offer.data().isSimulation === true,
        pendingId: pending.id,
    });
}

function paymentSummaryForOffer(offer: any, finance: { records: any[] }) {
    return paymentSummary(Number(offer.totalFcfa || 0), offer.upfrontPercent,
        finance.records.filter(e => e.saleId === offer.offerId),
        finance.records.find(e => e.saleId === offer.offerId && e.kind === 'WAIVER'));
}

export const handler: Handler = async (event: HandlerEvent) => {
    // Buyer portal door is public only for signed-in buyers; every private action resolves an active buyer record and its assigned lots.
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };

    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };

    try {
        // Buyer offers currently live under farm 1; internal actions are checked against this assignment.
        const fid = '1';
        const viewerUid = await getViewerUid(event);
        if (!viewerUid) return { statusCode: 401, headers, body: JSON.stringify({ error: 'unauthenticated' }) };

        const query = event.queryStringParameters || {};
        const action = query.action;

        if (action === 'processing_queue_status') {
            if (event.httpMethod !== 'POST')
                return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
            const user = await db.collection('users').doc(viewerUid).get();
            if (!user.exists || user.data()?.isActive === false || !canReadProcessingQueue(user.data()?.role, user.data()?.businessRoles))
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
            'admin_resendSaleOffer',
            'admin_getAcceptedOfferForBatch',
            'admin_listSaleOffers',
            'finance_listSales',
            'admin_listPendingApprovals',
        ];

        if (adminActions.includes(action || '')) {
            const authGate = await authenticate(event);
            if (authGate.ok === false) return { statusCode: authGate.statusCode, headers, body: JSON.stringify({ error: authGate.error }) };
            if (authGate.actor.uid !== viewerUid) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            if (authGate.actor.farmId !== fid) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            const profile = await getUserProfile(viewerUid);
            const capacity = financeCapacity(profile);
            const active = !!profile && profile.isActive !== false;
            const ownerOrCeo = active && (profile?.role === 'OWNER' || profile?.role === 'CEO');
            const anyBuyerCapacity = active && capacity !== null;
            const financeApprovalCapacity = active && (capacity === 'CEO' || capacity === 'CFO');
            const allowed = action === 'finance_listSales'
                ? anyBuyerCapacity
                : action === 'admin_deleteBuyer'
                    ? ownerOrCeo
                    : action === 'admin_approveAssignment' || action === 'admin_rejectAssignment'
                        ? financeApprovalCapacity
                        : action === 'admin_withdrawAssignment'
                            ? active && ['OWNER', 'CEO', 'MANAGER'].includes(profile?.role || '')
                            : anyBuyerCapacity;
            if (!allowed) {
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
                for (const id of (pending.mode === 'remove' ? [] : pending.items as string[])) {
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
                                    : pending.kind === 'master'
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
                if (pending.mode === 'remove') {
                    next = current.filter((id: string) => !items.includes(id));
                } else if (pending.mode === 'set') {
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

                const farmRef = db.collection('farms').doc(fid);
                const matchingOffers = await farmRef.collection('sale_offers').where('buyerId', '==', buyerId).get();
                const offerDoc = matchingOffers.docs.find(d => d.data().status === 'ACCEPTED' &&
                    Array.isArray(pending.items) && pending.items.length > 0 &&
                    pending.items.every((id: string) => (d.data().batchIds || []).includes(id)));
                // Serialize the assignment, invoice and audit writes with the shared counter.
                const result = await db.runTransaction(async tx => {
                    const freshBuyer = await tx.get(buyerRef);
                    const freshList: any[] = freshBuyer.data()?.pendingAssignments || [];
                    const freshPending = freshList.find(p => p.id === pendingId);
                    if (!freshPending || freshPending.requestedBy !== pending.requestedBy) return false;
                    const freshActor = await tx.get(db.collection('users').doc(viewerUid));
                    const freshActorData = freshActor.data();
                    const freshCapacity = financeCapacity(freshActorData || null);
                    if (!freshActor.exists || freshActorData?.isActive === false || !freshCapacity || (freshCapacity !== 'CEO' && freshCapacity !== 'CFO') || freshPending.requestedBy === viewerUid) return false;
                    const freshRequester = await tx.get(db.collection('users').doc(String(freshPending.requestedBy || '')));
                    if (!freshRequester.exists || freshRequester.data()?.isActive === false) return false;
                    const freshAuditPayload: Record<string, any> = { pendingId };
                    if (freshPending.kind !== undefined) freshAuditPayload.kind = freshPending.kind;
                    if (freshPending.items !== undefined) freshAuditPayload.items = freshPending.items;
                    freshAuditPayload.mode = freshPending.mode || 'add';
                    if (freshPending.requestedBy !== undefined) freshAuditPayload.requestedBy = freshPending.requestedBy;
                    const freshOffer = offerDoc ? await tx.get(offerDoc.ref) : null;
                    const offer = freshOffer?.data();
                    let invoiceNumber = String(offer?.invoiceNumber || '').trim();
                    let issue = false;
                    let counterRef: FirebaseFirestore.DocumentReference | null = null;
                    let sequence = 0;
                    if (offer && offer.status === 'ACCEPTED' && !invoiceNumber) {
                        const revenues = await tx.get(farmRef.collection('revenues'));
                        const revenueRows = revenues.docs.map(d => d.data());
                        invoiceNumber = legacyInvoice(offer, revenueRows);
                        if (!invoiceNumber) {
                            const year = new Date().toISOString().slice(0, 4);
                            counterRef = farmRef.collection('finance_counters').doc('invoice-' + year);
                            const counter = await tx.get(counterRef);
                            const offers = await tx.get(farmRef.collection('sale_offers'));
                            const maxExisting = invoiceSequence([...revenueRows.map(r => r.invoiceNumber),
                                ...offers.docs.map(d => d.data().invoiceNumber)], year);
                            sequence = Math.max(Number(counter.data()?.sequence || 0), maxExisting) + 1;
                            invoiceNumber = formatInvoice(year, sequence);
                            issue = true;
                        }
                    }
                    const freshField = freshPending.kind === 'master' ? 'allowedMasterBatchIds' : 'allowedBatchIds';
                    const freshItems = Array.isArray(freshPending.items) ? freshPending.items : [];
                    const current: string[] = freshBuyer.data()?.[freshField] || [];
                    const next = freshPending.mode === 'remove' ? current.filter((id: string) => !freshItems.includes(id))
                        : freshPending.mode === 'set' ? freshItems : Array.from(new Set([...current, ...freshItems]));
                    tx.update(buyerRef, {
                        [freshField]: next, pendingAssignments: freshList.filter(p => p.id !== pendingId),
                        auditTrail: FieldValue.arrayUnion({ ts: now, action: 'pending_assign_approved', actor: viewerUid,
                            actorName: approver?.name || 'Admin', actorRole: approver?.role || 'OWNER',
                            capacity: financeCapacity(approver), payload: freshAuditPayload }),
                    });
                    if (offerDoc && offer && offer.status === 'ACCEPTED') {
                        if (invoiceNumber && !offer.invoiceNumber) {
                            tx.update(offerDoc.ref, { invoiceNumber, invoiceAt: Date.now(), invoiceIssuedBy: viewerUid,
                                invoiceIssuedByName: approver?.name || 'Admin' });
                        }
                        const auditId = 'SALE_APPROVED-' + pendingId;
                        tx.create(farmRef.collection('finance_audit_events').doc(auditId), {
                            id: auditId, kind: 'SALE_APPROVED', saleId: offer.offerId || offerDoc.id, buyerId,
                            actorUid: viewerUid, actorName: approver?.name || 'Admin', capacity: financeCapacity(approver),
                            createdAt: Date.now(), reason: '', pendingId, isSimulation: isSimulation(offer),
                        });
                        if (issue && counterRef) {
                            tx.set(counterRef, { sequence });
                            const id = 'INVOICE_ISSUED-' + offerDoc.id;
                            tx.create(farmRef.collection('finance_audit_events').doc(id), {
                                id, kind: 'INVOICE_ISSUED', saleId: offer.offerId || offerDoc.id, buyerId, invoiceNumber,
                                actorUid: viewerUid, actorName: approver?.name || 'Admin', capacity: financeCapacity(approver),
                                createdAt: Date.now(), isSimulation: isSimulation(offer),
                            });
                        }
                    }
                    return true;
                });
                if (!result) return { statusCode: 409, headers, body: JSON.stringify({ error: 'pending_changed' }) };

                // Buyer shipment notification is sent after confirmed dispatch.
                const notified = false;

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
                const rejectionWrite = db.batch();
                rejectionWrite.update(buyerRef, {
                    pendingAssignments: pendingList.filter((p: any) => p.id !== pendingId),
                    auditTrail: FieldValue.arrayUnion({
                        ts: new Date().toISOString(),
                        action: 'pending_assign_rejected',
                        actor: viewerUid,
                        actorName: rejecter?.name || 'Admin',
                        actorRole: rejecter?.role || 'OWNER',
                        capacity: financeCapacity(rejecter),
                        payload: { pendingId, kind: pending.kind, items: pending.items, reason: rejectionReason },
                    }),
                });

                await addSaleApprovalAudit(rejectionWrite, fid, buyerId, pending, viewerUid, rejecter, 'SALE_REJECTED', rejectionReason);
                await rejectionWrite.commit();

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
                if (body.upfrontPercent !== undefined && (typeof body.upfrontPercent !== 'number' ||
                    !Number.isInteger(body.upfrontPercent) || body.upfrontPercent < 0 || body.upfrontPercent > 100))
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_upfront_percent' }) };
                if (body.balanceDueDays !== undefined && !validBalanceDueDays(body.balanceDueDays))
                    return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_balance_due_days' }) };
                const createdAt = new Date().toISOString();
                const offerId = `OFFER-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
                const totalWeightKg = batchDetails.reduce((sum, batch) => sum + batch.saleWeightKg, 0);
                const totalFcfa = pricePerKgFcfa * totalWeightKg;
                try { checkedOfferTotal(batchDetails, pricePerKgFcfa, totalWeightKg, totalFcfa); }
                catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'offer_total_mismatch' }) }; }
                const offer = {
                    offerId,
                    totalWeightKg,
                    totalFcfa,
                    buyerId,
                    buyerName,
                    buyerEmail: normalizedEmail,
                    contactPerson,
                    destination,
                    batchIds,
                    pricePerKgFcfa,
                    paymentTerms,
                    upfrontPercent: upfrontPercent(body.upfrontPercent),
                    balanceDueDays: balanceDueDays(body.balanceDueDays),
                    isSimulation: existingBuyerSnapshot.docs[0]?.data().isSimulation === true ||
                        /^SIM(?:\s|[-_]|$)/i.test(buyerName),
                    status: 'PENDING',
                    createdBy: viewerUid,
                    createdByName: creator?.name || 'Admin',
                    createdByEmail,
                    createdAt,
                    lastOfferEmailAt: null,
                    lastOfferEmailOk: null,
                    lastOfferEmailError: null,
                    offerEmailSendCount: 0,
                    decidedAt: null,
                    decidedBy: null,
                };
                await db.collection('farms').doc(fid).collection('sale_offers').doc(offerId).set(offer);

                const emailResult = await sendSaleOfferEmail({
                    to: normalizedEmail,
                    emailBounced,
                    buyerName: existingBuyerSnapshot.docs[0]?.data().companyName || buyerName,
                    offerId,
                    batches: batchDetails,
                    pricePerKgFcfa,
                    totalWeightKg,
                    totalFcfa,
                    paymentTerms,
                });
                await db.collection('farms').doc(fid).collection('sale_offers').doc(offerId).update({
                    lastOfferEmailAt: new Date().toISOString(),
                    lastOfferEmailOk: emailResult.ok,
                    lastOfferEmailError: emailResult.error || null,
                    offerEmailSendCount: 1,
                });
                return { statusCode: 200, headers, body: JSON.stringify({ success: true, offerId, emailSent: emailResult.ok }) };
            }

            if (action === 'admin_resendSaleOffer') {
                if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };
                const body = JSON.parse(event.body || '{}');
                const offerId = typeof body.offerId === 'string' ? body.offerId.trim() : '';
                if (!offerId) return { statusCode: 400, headers, body: JSON.stringify({ error: 'offerId_required' }) };
                const offerRef = db.collection('farms').doc(fid).collection('sale_offers').doc(offerId);
                const offerDoc = await offerRef.get();
                const offer = offerDoc.data() || {};
                const resendError = saleOfferResendError(offerDoc.exists ? offer : null, capacity, viewerUid);
                if (resendError) return {
                    statusCode: resendError === 'offer_not_found' ? 404 : resendError === 'offer_already_decided' ? 409 : resendError === 'resend_too_soon' ? 429 : 403,
                    headers, body: JSON.stringify({ error: resendError }),
                };
                const batchIds = Array.isArray(offer.batchIds) ? offer.batchIds : [];
                const batches = await getSaleOfferBatchDetails(fid, batchIds, true);
                const buyerDoc = await db.collection('farms').doc(fid).collection('buyers').doc(String(offer.buyerId || '')).get();
                const emailResult = await sendSaleOfferEmail({
                    to: String(offer.buyerEmail || ''),
                    emailBounced: buyerDoc.data()?.emailBounced === true,
                    buyerName: String(offer.buyerName || buyerDoc.data()?.companyName || 'Buyer'),
                    offerId,
                    batches,
                    pricePerKgFcfa: Number(offer.pricePerKgFcfa || 0),
                    totalWeightKg: Number(offer.totalWeightKg || batches.reduce((sum, batch) => sum + batch.saleWeightKg, 0)),
                    totalFcfa: Number(offer.totalFcfa || 0),
                    paymentTerms: String(offer.paymentTerms || ''),
                });
                await offerRef.update({
                    lastOfferEmailAt: new Date().toISOString(),
                    lastOfferEmailOk: emailResult.ok,
                    lastOfferEmailError: emailResult.error || null,
                    offerEmailSendCount: Number(offer.offerEmailSendCount || 0) + 1,
                });
                return { statusCode: 200, headers, body: JSON.stringify({ success: true, offerId, emailSent: emailResult.ok, ...(emailResult.error ? { error: emailResult.error } : {}) }) };
            }

            if (action === 'finance_listSales') {
                const capacity = financeCapacity(await getUserProfile(viewerUid));
                if (!capacity) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
                const user = (await db.collection('users').doc(viewerUid).get()).data();
                if (String(user?.farmId ?? '') !== fid) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
                const [snapshot, finance] = await Promise.all([
                    db.collection('farms').doc(fid).collection('sale_offers').where('status', '==', 'ACCEPTED').get(),
                    readFinanceData(db, fid),
                ]);
                const sales = await Promise.all(snapshot.docs
                    .filter(d => capacity !== 'COMMERCIAL_DIRECTOR' || d.data().createdBy === viewerUid)
                    .map(async d => {
                        const offer = { ...d.data(), offerId: d.data().offerId || d.id };
                        const [batches, buyerDoc] = await Promise.all([
                            getSaleOfferBatchDetails(fid, offer.batchIds || [], true),
                            db.collection('farms').doc(fid).collection('buyers').doc(offer.buyerId).get()
                        ]);
                        const approved = approvedReferences(offer, buyerDoc.data()).length === (offer.batchIds || []).length && (offer.batchIds || []).length > 0;
                        const result = saleProjection({ ...offer, approved }, batches, finance.records, finance.revenues, finance.moves, finance.quality);
                        if (capacity === 'COMMERCIAL_DIRECTOR') {
                            const withoutAttachmentLocators = (value: any) => {
                                if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
                                const { attachmentId, attachmentLocalPath, attachmentName, ...visible } = value;
                                return visible;
                            };
                            return {
                                ...result,
                                receipts: Array.isArray(result.receipts) ? result.receipts.map(withoutAttachmentLocators) : [],
                                waiver: withoutAttachmentLocators(result.waiver),
                                delivery: withoutAttachmentLocators(result.delivery),
                                events: result.events.map(withoutAttachmentLocators),
                            };
                        }
                        return result;
                    }));
                const ownOfferIds = new Set(sales.map(sale => String(sale.offerId || '')));
                const audit = capacity === 'COMMERCIAL_DIRECTOR'
                    ? finance.audit.filter(event => ownOfferIds.has(String(event.saleId || '')))
                    : finance.audit;
                return { statusCode: 200, headers, body: JSON.stringify({ sales, audit }) };
            }

            if (action === 'admin_listSaleOffers') {
                const profile = await getUserProfile(viewerUid);
                const capacity = financeCapacity(profile);
                const farm = db.collection('farms').doc(fid);
                const [snapshot, finance] = await Promise.all([
                    farm.collection('sale_offers').orderBy('createdAt', 'desc').get(),
                    readFinanceData(db, fid),
                ]);
                const offers = await Promise.all(snapshot.docs.filter(doc => capacity !== 'COMMERCIAL_DIRECTOR' || doc.data().createdBy === viewerUid).map(async doc => {
                    const offer = doc.data();
                    const batches = await getSaleOfferBatchDetails(fid, Array.isArray(offer.batchIds) ? offer.batchIds : []);
                    const totalWeightKg = batches.reduce((sum, batch) => sum + batch.saleWeightKg, 0);
                    const offerId = offer.offerId || doc.id;
                    const buyerSnapshot = offer.buyerId ? await farm.collection('buyers').doc(String(offer.buyerId)).get() : null;
                    const approvedIds = approvedReferences({ ...offer, offerId }, buyerSnapshot?.data() || {});
                    const projection = saleProjection({ ...offer, offerId }, batches, finance.records,
                        finance.revenues, finance.moves, finance.quality);
                    return {
                        ...offer,
                        offerId,
                        batches: batches.map((batch: any) => ({
                            ...batch,
                            saleState: saleListStatePayload(projection,
                                approvedIds.some(id => lotKey(id) === lotKey(batch.batchId))),
                        })),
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
                const farm = db.collection('farms').doc(fid);
                const profileCapacity = financeCapacity(await getUserProfile(viewerUid));
                const isChief = profileCapacity === 'CEO' || profileCapacity === 'CFO';
                const buyersSnapshot = await farm.collection('buyers').get();
                const pendingAssignment = buyersSnapshot.docs.some(doc => {
                    const buyer = doc.data() || {};
                    return (Array.isArray(buyer.pendingAssignments) ? buyer.pendingAssignments : []).some((pending: any) =>
                        pending?.kind === 'batch' && pending?.mode !== 'remove' && pending?.status === 'pending'
                        && (isChief || pending?.requestedBy === viewerUid)
                        && (Array.isArray(pending?.items) ? pending.items : []).some((id: unknown) => String(id) === batchNumber));
                });
                if (accepted.empty) {
                    const matchingOffers = await farm.collection('sale_offers')
                        .where('batchIds', 'array-contains', batchNumber).get();
                    const saleOffered = matchingOffers.docs.some(doc => {
                        const candidate = doc.data() || {};
                        return candidate.status !== 'ACCEPTED' && candidate.status !== 'REJECTED'
                            && candidate.status !== 'WITHDRAWN'
                            && (isChief || candidate.createdBy === viewerUid);
                    });
                    return { statusCode: 200, headers, body: JSON.stringify({
                        offer: null,
                        saleState: { state: 'PENDING', approved: false, pendingAssignment, saleOffered,
                            invoiceNumber: '', expectedUpfront: 0, receivedUpfront: 0,
                            dispatchedAt: 0, receivedAt: 0, deliveredAt: 0 },
                    }) };
                }

                const offerDoc = accepted.docs[0];
                const offer = offerDoc.data();
                if (!canReadTraceSaleState(profileCapacity, viewerUid, offer)) {
                    return { statusCode: 200, headers, body: JSON.stringify({ offer: null,
                        saleState: { state: 'PENDING', approved: false, pendingAssignment: false,
                            saleOffered: false, invoiceNumber: '', expectedUpfront: 0,
                            receivedUpfront: 0, dispatchedAt: 0, receivedAt: 0, deliveredAt: 0 } }) };
                }
                const [buyerDoc, finance, batches] = await Promise.all([
                    offer.buyerId ? farm.collection('buyers').doc(String(offer.buyerId)).get() : Promise.resolve(null),
                    readFinanceData(db, fid),
                    getSaleOfferBatchDetails(fid, Array.isArray(offer.batchIds) ? offer.batchIds : [], true),
                ]);
                const traceCollection = farm.collection('batch_traceability');
                const traceSnapshots = await Promise.all([
                    traceCollection.where('batchNumber', '==', batchNumber).get(),
                    ...batches.map((batch: any) => traceCollection
                        .where('qualityBatchId', '==', Number(batch.qualityBatchId)).get()),
                ]);
                const traceDocsById = new Map<string, any>();
                traceSnapshots.forEach(snapshot => snapshot.docs.forEach(doc => traceDocsById.set(doc.id, doc)));
                const traceDocs = Array.from(traceDocsById.values());
                const buyerData = buyerDoc?.data() || {};
                const approvedBatchIds = approvedReferences(offer, buyerData);
                const approved = (offer.batchIds || []).length > 0
                    && approvedBatchIds.length === (offer.batchIds || []).length;
                const sale = saleProjection({ ...offer, offerId: offer.offerId || offerDoc.id, approved },
                    batches, finance.records, finance.revenues, finance.moves, finance.quality);
                const approvalStamps = (Array.isArray(buyerData.auditTrail) ? buyerData.auditTrail : [])
                    .filter((entry: any) => entry?.action === 'pending_assign_approved'
                        && entry?.payload?.kind === 'batch'
                        && (Array.isArray(entry?.payload?.items) ? entry.payload.items : []).some((id: unknown) =>
                            approvedBatchIds.includes(String(id))))
                    .map((entry: any) => eventTimestamp(entry.ts)).filter((stamp: number) => stamp > 0);
                const dispatchMove = dispatchMoveForBatch(batchNumber, finance.moves, finance.quality);
                const dispatchedAt = eventTimestamp(dispatchMove?.movedAt);
                const receiptStamps = traceDocs.map(doc => eventTimestamp(doc.data()?.receivedAt))
                    .filter((stamp: number) => isReceivedAfterDispatch(stamp, dispatchedAt));
                const receivedAt = receiptStamps.length ? Math.min(...receiptStamps) : 0;
                const deliveredAt = receivedAt || (sale.state === 'DELIVERED'
                    ? eventTimestamp(sale.delivery?.createdAt || sale.delivery?.receivedAt || sale.delivery?.deliveryDate)
                    : 0);
                let invoiceNumber = String(offer.invoiceNumber || '').trim();
                if (!invoiceNumber) {
                    const revenues = await db.collection('farms').doc(fid).collection('revenues').get();
                    invoiceNumber = legacyInvoice(offer, revenues.docs.map(d => d.data()));
                }
                let buyer = { companyName: '', contactPerson: '' };
                if (offer.buyerId) {
                    buyer = {
                        companyName: buyerData.companyName || '',
                        contactPerson: buyerData.contactPerson || '',
                    };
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
                        saleState: {
                            ...traceSaleStatePayload({ ...sale, invoiceNumber: sale.invoiceNumber || invoiceNumber || '' }, {
                            approved,
                            approvedAt: approvalStamps.length ? Math.max(...approvalStamps) : 0,
                            dispatchedAt,
                            receivedAt,
                            deliveredAt,
                            pendingAssignment,
                            saleOffered: false,
                            }),
                            verificationCode: canonicalTraceVerificationCode(traceDocs),
                        },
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
                const profile = await getUserProfile(viewerUid);
                const capacity = financeCapacity(profile);
                const finance = await readFinanceData(db, fid);
                const offerSnap = await db.collection('farms').doc(fid).collection('sale_offers').get();
                const offers = offerSnap.docs.map(d => ({ ...d.data(), offerId: d.data().offerId || d.id }));
                const pending: any[] = [];
                snapshot.docs.forEach(doc => {
                    const d = doc.data();
                    (d.pendingAssignments || []).forEach((p: any) => {
                        if (p.status === 'pending' && (capacity === 'CEO' || capacity === 'CFO' || p.requestedBy === viewerUid)) {
                            const offer = offers.find((o: any) => o.buyerId === doc.id && Array.isArray(p.items) && p.items.every((id: string) => o.batchIds?.includes(id)));
                            pending.push({
                                paymentSummary: offer && (capacity === 'CEO' || capacity === 'CFO') ? paymentSummaryForOffer(offer, finance) : null,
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

                const profile = await getUserProfile(viewerUid);
                const capacity = financeCapacity(profile);
                const finance = capacity === 'CEO' || capacity === 'CFO' ? await readFinanceData(db, fid) : null;
                const offerSnapshot = finance ? await db.collection('farms').doc(fid).collection('sale_offers').get() : null;
                const offers = offerSnapshot?.docs.map(d => ({ ...d.data(), offerId: d.data().offerId || d.id })) || [];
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
                        pendingAssignments: pendingList.filter((p: any) => capacity === 'CEO' || capacity === 'CFO' || p.requestedBy === viewerUid)
                            .map((p: any) => {
                                const offer: any = offers.find((o: any) => o.buyerId === doc.id && Array.isArray(p.items) && p.items.every((id: string) => o.batchIds?.includes(id)));
                                return { ...p, paymentSummary: offer && finance ? paymentSummaryForOffer(offer, finance) : null };
                            }),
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
                if (allowedBatchIds !== undefined || allowedMasterBatchIds !== undefined) return { statusCode: 400, headers, body: JSON.stringify({ error: 'allowed_ids_require_approval' }) };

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
                if (allowedMasterBatchIds !== undefined) return { statusCode: 400, headers, body: JSON.stringify({ error: 'allowed_ids_require_approval' }) };
                if (isActive !== undefined && !['OWNER', 'CEO'].includes((await getUserProfile(viewerUid))?.role || '')) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };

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
                    updates.uid = '';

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
                if (mode !== 'add' && mode !== 'remove') return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_assignment_mode' }) };

                // ── D12 gate: grants and removals both become pending requests. ──
                if (mode === 'add' || mode === 'remove') {
                    const buyerRef = db.collection('farms').doc(fid).collection('buyers').doc(buyerId);
                    const buyerDoc = await buyerRef.get();
                    if (!buyerDoc.exists) {
                        return { statusCode: 404, headers, body: JSON.stringify({ error: 'buyer_not_found' }) };
                    }

                    // Early exclusivity checks apply only to grants.
                    for (const id of (mode === 'add' ? batchIds as string[] : [])) {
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

                    if (mode === 'add' && kind === 'batch') {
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
                    } else if (mode === 'add') {
                        const masterSnapshots = await Promise.all(Array.from({ length: Math.ceil((batchIds as string[]).length / 10) }, (_, index) =>
                            db.collection('farms').doc(fid).collection('master_traceability')
                                .where('masterBatchNumber', 'in', (batchIds as string[]).slice(index * 10, index * 10 + 10)).get()
                        ));
                        const assignedMasters = masterSnapshots.flatMap(snapshot => snapshot.docs);
                        const childIds = [...new Set(assignedMasters.flatMap(doc => parseMasterBatchNumbers(doc.data().batchNumbers)))];
                        const availability = await getBatchAvailability(fid, childIds);
                        const receivedMaster = assignedMasters.find(doc => {
                            const children = parseMasterBatchNumbers(doc.data().batchNumbers);
                            const dispatchTimes = children.map(id => availability[id]?.dispatchedAt || 0);
                            return children.length > 0 && dispatchTimes.every(time => time > 0) &&
                                isReceivedAfterDispatch(doc.data().receivedAt, Math.max(...dispatchTimes));
                        });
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
                            action: mode === 'remove' ? 'pending_assign_removal_requested' : 'pending_assign_requested',
                            actor: viewerUid,
                            actorName: requester.name,
                            actorRole: requester.role,
                            payload: { pendingId, kind, mode, items: batchIds },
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

                return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_assignment_mode' }) };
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

                const allChildIds = [...new Set(snapshot.docs.flatMap(doc =>
                    parseMasterBatchNumbers(doc.data().batchNumbers)))];
                const availability = await getBatchAvailability(fid, allChildIds);

                const masters = snapshot.docs.map(doc => {
                    const d = doc.data();
                    const childBatchNumbers = parseMasterBatchNumbers(d.batchNumbers);
                    const dispatchTimes = childBatchNumbers.map(id => availability[id]?.dispatchedAt || 0);
                    const fullyDispatched = childBatchNumbers.length > 0 && dispatchTimes.every(time => time > 0);
                    const dispatchedAt = fullyDispatched ? Math.max(...dispatchTimes) : 0;
                    return {
                        id: doc.id,
                        masterBatchNumber: d.masterBatchNumber,
                        shipmentName: d.shipmentName || null,
                        buyer: d.buyer || null,
                        destination: d.destination || null,
                        exportDate: dispatchedAt || null,
                        totalBatches: d.totalBatches || childBatchNumbers.length,
                        totalWeightKg: d.totalWeightKg || 0,
                        grades: d.grades || null,
                        batchNumbers: childBatchNumbers,
                        traceabilityUrl: d.traceabilityUrl || null,
                        isReceived: fullyDispatched && isReceivedAfterDispatch(d.receivedAt, dispatchedAt),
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
            if (buyerOfferRoleIsRefused(viewerRole)) {
                return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_a_buyer' }) };
            }
            if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: JSON.stringify({ error: 'method_not_allowed' }) };

            const offerId = typeof query.offerId === 'string' ? query.offerId.trim() : '';
            if (!offerId) return { statusCode: 400, headers, body: JSON.stringify({ error: 'offerId_required' }) };
            const offerRef = db.collection('farms').doc(fid).collection('sale_offers').doc(offerId);
            const offerDoc = await offerRef.get();
            if (!offerDoc.exists) return { statusCode: 404, headers, body: JSON.stringify({ error: 'offer_not_found' }) };
            const offer = offerDoc.data() || {};
            if (!buyerOfferEmailMatches(offer.buyerEmail, buyer.email)) {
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
                            paymentStatus: await (async () => {
                                const finance = await readFinanceData(db, fid);
                                const summary = paymentSummary(Number(offer.totalFcfa || 0), offer.upfrontPercent,
                                    finance.records.filter(e => e.saleId === (offer.offerId || offerDoc.id)));
                                return { received: summary.received, outstanding: summary.outstanding, upfrontReceived: summary.upfrontReceived };
                            })(),
                            offerId: offer.offerId || offerDoc.id,
                            buyerName: offer.buyerName,
                            buyerEmail: offer.buyerEmail,
                            batchIds: offer.batchIds || [],
                            pricePerKgFcfa: offer.pricePerKgFcfa,
                            paymentTerms: offer.paymentTerms,
                            balanceDueDays: balanceDueDays(offer.balanceDueDays),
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

            const receipt = await confirmBuyerReceipt(db, fid, buyer, viewerUid, batchNumber, masterBatchNumber, parseMasterBatchNumbers);
            if ('forbidden' in receipt) return { statusCode: 403, headers, body: JSON.stringify({ error: 'not_authorized' }) };
            if ('unknownLot' in receipt) return { statusCode: 404, headers, body: JSON.stringify({ error: 'shipment_not_found' }) };
            if ('notDispatched' in receipt) return { statusCode: 409, headers, body: JSON.stringify({ error: 'not_dispatched' }) };
            return { statusCode: 200, headers, body: JSON.stringify({ success: true, ...receipt }) };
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
                const masterSnap = await db.collection('farms').doc(fid).collection('master_traceability')
                    .where('masterBatchNumber', '==', masterNumber).get();
                if (masterSnap.empty) continue;
                const selected = masterSnap.docs.map(d => ({ ...d.data(), id: d.id })).reduce(preferredTrace);
                const m: any = selected;
                const privateMaster = await db.collection('farms').doc(fid).collection('traceability_finance')
                    .doc(`master-${m.id}`).get();
                if (privateMaster.exists) {
                    const data = privateMaster.data() || {};
                    m.buyer = data.buyer || null;
                    m.destination = data.destination || null;
                    m.shipmentName = data.shipmentName || 'Master shipment';
                    m.receivedBy = data.receivedBy || null;
                }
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
                const masterSnap = await db.collection('farms').doc(fid).collection('master_traceability')
                    .where('masterBatchNumber', '==', master.masterBatchNumber).get();
                if (masterSnap.empty) continue;
                const masterCandidates = masterSnap.docs.map(d => ({ ...d.data(), id: d.id }));
                const masterFinanceDocs = await db.getAll(...masterCandidates.map(candidate =>
                    db.collection('farms').doc(fid).collection('traceability_finance').doc(`master-${candidate.id}`)));
                masterFinanceDocs.forEach((doc, index) => {
                    if (!doc.exists) return;
                    const data = doc.data() || {};
                    Object.assign(masterCandidates[index], {
                        buyer: data.buyer || null, destination: data.destination || null,
                        shipmentName: data.shipmentName || 'Master shipment', receivedBy: data.receivedBy || null,
                    });
                });
                const masterData = masterCandidates.reduce(preferredTrace);
                const childBatchNumbers = parseMasterBatchNumbers(masterData.batchNumbers);
                const children = await enrichBatches(fid, childBatchNumbers);
                if (!childBatchNumbers.length || children.length !== childBatchNumbers.length) continue;
                const dispatchTimes = children.map(child => new Date(child.shippedAt || '').getTime());
                if (dispatchTimes.some(time => !Number.isFinite(time) || time <= 0)) continue;
                const fullyDispatchedAt = Math.max(...dispatchTimes);
                const persistedMasterReceipt = masterCandidates
                    .filter(candidate => isReceivedAfterDispatch(candidate.receivedAt, fullyDispatchedAt))
                    .reduce<any | null>((best, candidate) => !best || preferredTrace(best, candidate) === candidate ? candidate : best, null);
                mastersWithChildren.push({
                    ...master,
                    exportDate: fullyDispatchedAt,
                    receivedAt: persistedMasterReceipt?.receivedAt || null,
                    receivedBy: persistedMasterReceipt?.receivedBy || null,
                    batches: children,
                });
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
                    isBulk: mastersWithChildren.length > 0 && enrichedBatches.length === 0,
                    masterBatch: mastersWithChildren.length > 0 ? mastersWithChildren[0] : null,
                }),
            };
        }

        return { statusCode: 400, headers, body: JSON.stringify({ error: 'unknown_action' }) };
    } catch (error: any) {
        console.error('Buyer portal error:', error);
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'internal_error' }) };
    }
};
