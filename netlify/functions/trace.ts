import { isCancelledBatch } from './_lib/cancelledBatch';
import { isLiveTraceRecord, selectLiveBatchDetails } from './_lib/traceVisibility';
import { resolveBulkWeightKg } from './_lib/bulkWeight';
import type { Handler, HandlerEvent } from '@netlify/functions';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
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

// ============================================================
// RATE LIMITING (Upstash Redis)
// ============================================================
// Add to Netlify env:
//   UPSTASH_REDIS_URL   = https://xxx.upstash.io
//   UPSTASH_REDIS_TOKEN = xxx
// Free tier: 10,000 commands/day — plenty for a public trace page.
//
// If unset, rate limiting is skipped (dev-friendly).
// ============================================================

const RATE_LIMIT_MAX = 30;      // 30 requests
const RATE_LIMIT_WINDOW = 60;   // per 60 seconds, per IP

async function checkRateLimit(ip: string): Promise<{ ok: boolean; remaining?: number }> {
    const url = process.env.UPSTASH_REDIS_URL;
    const token = process.env.UPSTASH_REDIS_TOKEN;
    if (!url || !token) return { ok: true };

    const key = `rl:trace:${ip}`;
    try {
        const incrRes = await fetch(`${url}/incr/${key}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!incrRes.ok) return { ok: true };
        const count = (await incrRes.json()).result as number;

        if (count === 1) {
            await fetch(`${url}/expire/${key}/${RATE_LIMIT_WINDOW}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
            });
        }

        return {
            ok: count <= RATE_LIMIT_MAX,
            remaining: Math.max(0, RATE_LIMIT_MAX - count),
        };
    } catch {
        return { ok: true };
    }
}

// ============================================================
// LOGGING
// ============================================================

function log(level: 'info' | 'warn' | 'error', event: string, data: Record<string, any> = {}) {
    const payload = { ts: new Date().toISOString(), level, event, ...data };
    if (level === 'error') console.error(JSON.stringify(payload));
    else if (level === 'warn') console.warn(JSON.stringify(payload));
    else console.info(JSON.stringify(payload));
}

function requestId(event: HandlerEvent): string {
    // Netlify sets `x-nf-request-id`; fall back to a short random ID
    return (event.headers['x-nf-request-id'] as string) || Math.random().toString(36).slice(2, 10);
}

// ============================================================
// DATA FETCHING (unchanged)
// ============================================================

async function fetchBatchDetails(fid: string, batchNumber: string) {
    const [rcnBatchSnapshot, kernelBatchSnapshot] = await Promise.all([
        db.collection('farms').doc(fid)
            .collection('rcn_quality_batches')
            .where('batchNumber', '==', batchNumber)
            .limit(1)
            .get(),
        db.collection('farms').doc(fid)
            .collection('kernel_quality_batches')
            .where('batchNumber', '==', batchNumber)
            .limit(1)
            .get(),
    ]);

    const batchDoc = rcnBatchSnapshot.docs[0] || kernelBatchSnapshot.docs[0];
    if (!batchDoc) return null;

    const batchData = { id: batchDoc.id, ...batchDoc.data() } as any;

    if (isCancelledBatch(batchData) || !isLiveTraceRecord(batchData)) return { batchData, supplier: null, traceability: null, revenues: [] };

    let supplier: any = null;
    if (batchData.supplierId) {
        const supplierDoc = await db
            .collection('farms').doc(fid)
            .collection('suppliers')
            .doc(String(batchData.supplierId))
            .get();
        if (supplierDoc.exists) {
            supplier = { id: supplierDoc.id, ...supplierDoc.data() };
        }
    }

    const traceSnapshot = await db
        .collection('farms').doc(fid)
        .collection('batch_traceability')
        .where('batchNumber', '==', batchNumber)
        .get();
    let traceability: any = null;
    if (!traceSnapshot.empty) {
        const candidates = traceSnapshot.docs.filter(d => isLiveTraceRecord(d.data())
            && (d.get('qualityBatchId') == null || String(d.get('qualityBatchId')) === String(batchData.id)));
        if (!candidates.length) return null;
        candidates.sort((a, b) => Number(Boolean(b.get('masterBatchId'))) - Number(Boolean(a.get('masterBatchId')))
            || Number(a.get('createdAt') || 0) - Number(b.get('createdAt') || 0)
            || a.id.localeCompare(b.id));
        const traceDoc = candidates[0];
        if (traceDoc) traceability = { id: traceDoc.id, ...traceDoc.data() };
    }

    const stageSnapshot = await db.collection('farms').doc(fid)
        .collection('processing_stage_records')
        .where('batchId', '==', String(batchData.id))
        .get();
    batchData.processingStageRecords = stageSnapshot.docs.map(doc => doc.data());

    const revSnapshot = await db
        .collection('farms').doc(fid)
        .collection('revenues')
        .where('batchNumber', '==', batchNumber)
        .limit(1)
        .get();
    const revenues = revSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));

    return { batchData, supplier, traceability, revenues };
}

// ============================================================
// HELPERS (unchanged)
// ============================================================

function extractCountry(destination: string | undefined | null): string | null {
    if (!destination) return null;
    const parts = destination.split(',').map(p => p.trim()).filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 1] : parts[0];
}

async function getAuthorizedTraceFinance(farmId: string, kind: 'batch' | 'master', traceId: string) {
    if (!traceId) return null;
    const snapshot = await db.collection('farms').doc(farmId).collection('traceability_finance')
        .doc(`${kind}-${traceId}`).get();
    return snapshot.exists ? snapshot.data() : null;
}

function parseDocuments(traceability: any): Record<string, any> {
    if (!traceability?.documents) return {};
    try {
        return typeof traceability.documents === 'string'
            ? JSON.parse(traceability.documents)
            : traceability.documents || {};
    } catch {
        return {};
    }
}

function parseTestResults(batchData: any): Record<string, any> {
    if (!batchData.testResults) return {};
    try {
        return typeof batchData.testResults === 'string'
            ? JSON.parse(batchData.testResults)
            : batchData.testResults || {};
    } catch {
        return {};
    }
}

function isBatchInspected(batchData: any): boolean {
    return (batchData.qualityScore ?? 0) > 0
        || (batchData.moistureContent ?? 0) > 0
        || (batchData.defectiveRate ?? 0) > 0
        || (batchData.kernelRatio ?? 0) > 0;
}

// ============================================================
// PUBLIC VIEW MAPPER (unchanged)
// ============================================================

function mapToPublicBatch(batchData: any, supplier: any, traceability: any) {
    if (isCancelledBatch(batchData) || !isLiveTraceRecord(batchData)) return { id: batchData.id, batchId: batchData.batchNumber, status: 'Cancelled — withdrawn' };
    const inspected = isBatchInspected(batchData);

    const disposed = Array.isArray(batchData.processingStageRecords) && batchData.processingStageRecords
        .filter((stage: any) => Number(stage.stage) === 9)
        .some((stage: any) => {
            try {
                const events = typeof stage.correctionsJson === 'string'
                    ? JSON.parse(stage.correctionsJson)
                    : stage.correctionsJson;
                return Array.isArray(events) && events.some((event: any) => event?.event === 'DISPOSED');
            } catch { return false; }
        });
    const held = batchData.kernelQcVerdict === 'FAIL';
    if (held) {
        return {
            id: batchData.id,
            batchId: batchData.batchNumber,
            status: disposed ? 'Withdrawn — quality' : 'Held for quality investigation — not for sale',
        };
    }

    let status: string;
    if (!inspected) {
        status = 'RECEIVED';
    } else if (traceability) {
        status = 'SHIPPED';
    } else {
        status = 'QUALITY_VERIFIED';
    }

    return {
        id: batchData.id,
        batchId: batchData.batchNumber,
        originCountry: "Côte d'Ivoire",
        originRegion: 'Odienné',
        sourceType: batchData.sourceType,
        processingDate: new Date(batchData.processingDate).toISOString(),
        qualityGrade: batchData.qualityGrade,
        isInspected: inspected,
        certifications: traceability?.certificationIds
            ? String(traceability.certificationIds).split(',').map((c: string) => c.trim()).filter(Boolean)
            : [],
        destinationCountry: traceability?.destinationCountry || extractCountry(traceability?.destination),
        status,
        weightClass: batchData.weightKg
            ? `~${Math.round(batchData.weightKg / 1000)}T`
            : null,
        hasDigitalSignature: !!(traceability?.verificationCode || batchData.verificationCode),
        isDemo: batchData.isDemo === true,
    };
}

// ============================================================
// PRIVATE VIEW MAPPER (unchanged)
// ============================================================

function mapToPrivateBatch(
    batchData: any,
    supplier: any,
    traceability: any,
    revenues: any[],
    privateFinance: any = null,
) {
    const publicData = mapToPublicBatch(batchData, supplier, traceability);
    if (isCancelledBatch(batchData) || !isLiveTraceRecord(batchData) || batchData.kernelQcVerdict === 'FAIL') return publicData;
    const testResults = parseTestResults(batchData);
    const docs = parseDocuments(traceability);
    const inspected = isBatchInspected(batchData);

    const verificationCode = traceability?.verificationCode || batchData.verificationCode || null;
    const sigTimestamp = traceability?.updatedAt || traceability?.createdAt || batchData.updatedAt;

    return {
        ...publicData,
        destination: privateFinance?.destination || traceability?.destination || null,
        buyer: privateFinance?.buyer || traceability?.buyer || revenues[0]?.buyer || null,
        farmLocation: supplier?.location || "Odienné, Côte d'Ivoire",
        block: batchData.blockId ? `Block ${batchData.blockId}` : null,
        latitude: supplier?.latitude ?? null,
        longitude: supplier?.longitude ?? null,
        farmer: supplier
            ? {
                id: supplier.id,
                name: supplier.contactPerson,
                role: supplier.type?.replace(/_/g, ' ') || 'Farmer',
                photo: supplier.photoUrl || '',
                yearsFarming: `${supplier.yearsFarming || 0}+ years`,
                location: supplier.location || 'Odienné',
                bio: supplier.bio || 'Dedicated cashew farmer in the Odienné region.',
                quote: supplier.quote || null,
            }
            : null,
        supplier: supplier
            ? {
                id: supplier.id,
                type: supplier.type?.replace(/_/g, ' ') || 'Independent',
                farmSize: supplier.farmSize ? `${supplier.farmSize} ha` : 'N/A',
                farmOsStatus: 'Active',
                season: '2026',
                traceLevel: 'Block-Level Verified',
                cooperative:
                    supplier.type === 'COOPERATIVE' ? supplier.name : 'AfriNuts Network',
            }
            : null,
        processingInfo: `${batchData.sourceType?.replace(/_/g, ' ')} · ${batchData.qualityGrade}`,
        processingMethod: traceability?.processingMethod || 'Steam roasting (100% chemical-free)',
        processingFacility:
            traceability?.processingFacility || 'AfriNuts NDC (Nuts Distribution Center)',
        processingLocation: traceability?.processingLocation || "Odienné, Côte d'Ivoire",
        shellingMethod: traceability?.shellingMethod || 'Semi-automated',
        gradingMethod: traceability?.gradingMethod || 'Manual inspection + electronic sorting',
        qualityScore: inspected ? batchData.qualityScore : null,
        moistureContent: inspected ? batchData.moistureContent : null,
        defectiveRate: inspected ? batchData.defectiveRate : null,
        kernelRatio: inspected ? batchData.kernelRatio : null,
        nutCount: inspected ? batchData.nutCountPerKg : null,
        overallScore: inspected ? Math.round((batchData.qualityScore ?? 0) * 10) / 10 : null,
        testResults: inspected
            ? {
                aflatoxin: testResults.aflatoxin ?? null,
                heavyMetals: testResults.heavyMetals ?? null,
                pesticideResidue: testResults.pesticideResidue ?? null,
            }
            : null,
        rawWeightKg: batchData.weightKg || null,
        kernelWeightKg: revenues[0]?.quantityKg || null,
        yieldPercentage:
            batchData.weightKg && revenues[0]?.quantityKg
                ? (revenues[0].quantityKg / batchData.weightKg) * 100
                : traceability?.yieldPercentage || null,
        pricePerKg: revenues[0]?.pricePerKg || null,
        totalAmount: revenues[0]?.totalAmount || null,
        documents: buyerDocuments(docs),
        verificationCode,
        digitalSignature: verificationCode
            ? {
                code: verificationCode,
                signature: `FOS-SIG-${verificationCode.toLowerCase()}`,
                signedDate: sigTimestamp
                    ? new Date(sigTimestamp).toLocaleString()
                    : null,
            }
            : null,
        sustainability: {
            noChildLabor: batchData.noChildLabor || false,
            farmOsMonitored: batchData.farmOsMonitored || false,
            firebreak: batchData.firebreakProtection || false,
            sustainableHarvesting: batchData.sustainableHarvesting || false,
        },
        farmOsMetadata: {
            recordId: `FOS-${batchData.batchNumber}`,
            created: new Date(batchData.createdAt).toLocaleDateString(),
            lastUpdated: new Date(batchData.updatedAt).toLocaleDateString(),
            verificationStatus: batchData.verifiedAt ? 'Verified' : 'Pending',
        },
        sourceType: batchData.sourceType,
        supplierId: batchData.supplierId,
        slug: batchData.batchNumber?.toLowerCase(),
    };
}

// ============================================================
// AUTHENTICATION (unchanged)
// ============================================================

async function getViewerUid(event: HandlerEvent): Promise<string | null> {
    const authHeader = event.headers.authorization || event.headers.Authorization;
    if (!authHeader?.startsWith('Bearer ')) return null;

    try {
        const { getAuth } = await import('firebase-admin/auth');
        const token = authHeader.replace('Bearer ', '');
        const decoded = await getAuth().verifyIdToken(token);
        return decoded.uid;
    } catch (err) {
        log('warn', 'invalid_token', { err: String(err) });
        return null;
    }
}

async function isViewerAuthorizedForBatch(
    fid: string,
    viewerUid: string,
    batchNumber: string,
    batchData: any
): Promise<boolean> {
    try {
        const actor = await db.collection('users').doc(viewerUid).get();
        if (!actor.exists || actor.data()?.isActive === false) return false;
        const buyerSnapshot = await db
            .collection('farms').doc(fid)
            .collection('buyers')
            .where('uid', '==', viewerUid)
            .where('isActive', '==', true)
            .limit(1)
            .get();

        if (!buyerSnapshot.empty) {
            const buyerData = buyerSnapshot.docs[0].data();
            const allowedBatchIds: string[] = buyerData.allowedBatchIds || [];
            const buyerIds: string[] = batchData.buyerIds || [];
            if (allowedBatchIds.includes(batchNumber) || buyerIds.includes(viewerUid)) return true;
        }
    } catch (err) {
        log('warn', 'buyer_lookup_failed', { err: String(err) });
    }

    return false;
}

/**
 * New helper: check whether a viewer is authorized for a MASTER (bulk)
 * shipment — based on the buyer record's allowedMasterBatchIds, NOT
 * per-child batch ownership. This matches the admin assignment model.
 */
async function isViewerAuthorizedForMaster(
    fid: string,
    viewerUid: string,
    masterBatchNumber: string
): Promise<boolean> {
    try {
        const buyerSnapshot = await db
            .collection('farms').doc(fid)
            .collection('buyers')
            .where('uid', '==', viewerUid)
            .where('isActive', '==', true)
            .limit(1)
            .get();

        if (!buyerSnapshot.empty) {
            const buyerData = buyerSnapshot.docs[0].data();
            const allowedMasterBatchIds: string[] = buyerData.allowedMasterBatchIds || [];
            if (allowedMasterBatchIds.includes(masterBatchNumber)) return true;
        }
    } catch (err) {
        log('warn', 'buyer_master_lookup_failed', { err: String(err) });
    }
    return false;
}

// ============================================================
// HANDLER
// ============================================================

export const handler: Handler = async (event: HandlerEvent) => {
    // Public trace door maps only approved public batch fields; private buyer details require a verified active buyer record.
    const rid = requestId(event);
    const baseHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'X-Request-Id': rid,
    };

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers: baseHeaders, body: '' };
    }

    // ── Rate limit (only GET) ─────────────────────────────
    const ip =
        (event.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        (event.headers['client-ip'] as string) ||
        'unknown';

    const rl = await checkRateLimit(ip);
    if (!rl.ok) {
        log('warn', 'rate_limited', { rid, ip });
        return {
            statusCode: 429,
            headers: { ...baseHeaders, 'Retry-After': String(RATE_LIMIT_WINDOW) },
            body: JSON.stringify({ error: 'rate_limited', message: 'Too many requests. Try again shortly.' }),
        };
    }

    try {
        const query = event.queryStringParameters || {};
        const batchId = query.batchId;
        const fid = '1';

        const viewerUid = await getViewerUid(event);

        // ── Case: no batchId → reject (no public index) ────────────
        if (!batchId || batchId.trim() === '') {
            return {
                statusCode: 400,
                headers: { ...baseHeaders, 'Cache-Control': 'no-store' },
                body: JSON.stringify({
                    error: 'batch_id_required',
                    message: 'A batchId query parameter is required to fetch traceability data.',
                }),
            };
        }

        // ── Case: master (bulk) ───────────────────────────
        // IMPORTANT: query directly by masterBatchNumber instead of loading
        // the whole collection. This is what was slow at scale.
        const masterSnap = await db
            .collection('farms').doc(fid)
            .collection('master_traceability')
            .where('masterBatchNumber', '==', batchId)
            .limit(1)
            .get();

        if (!masterSnap.empty) {
            const masterData = { id: masterSnap.docs[0].id, ...masterSnap.docs[0].data() } as any;

            const batchNumbers: string[] = typeof masterData.batchNumbers === 'string'
                ? JSON.parse(masterData.batchNumbers)
                : masterData.batchNumbers || [];

            const batchDetails = await Promise.all(
                [...new Map(batchNumbers.map(n => [n.trim().toUpperCase(), n.trim()])).values()]
                    .map((bn: string) => fetchBatchDetails(fid, bn))
            );
            const validDetails = selectLiveBatchDetails(batchDetails);

            // ── Authorize via the master doc, not per-child ──
            let isAuthorized = false;
            if (viewerUid) {
                isAuthorized = await isViewerAuthorizedForMaster(fid, viewerUid, batchId);
            }
            const privateMasterFinance = isAuthorized
                ? await getAuthorizedTraceFinance(fid, 'master', masterData.id)
                : null;

            const batches = await Promise.all(validDetails.map(async d => {
                const privateBatchFinance = isAuthorized && d.traceability?.id
                    ? await getAuthorizedTraceFinance(fid, 'batch', d.traceability.id) : null;
                const mapped = isAuthorized
                    ? mapToPrivateBatch(d.batchData, d.supplier, d.traceability, d.revenues, privateBatchFinance)
                    : mapToPublicBatch(d.batchData, d.supplier, d.traceability);
                if (!('weightClass' in mapped)) return mapped;
                const weight = resolveBulkWeightKg(d.batchData, d.batchData.processingStageRecords || [], d.traceability);
                return { ...mapped, weightClass: weight > 0 ? `${weight.toLocaleString('en-US')} kg` : null };
            }));

            const farmers = isAuthorized
                ? batches
                    .map((b: any) => b.farmer)
                    .filter((f: any, i: number, arr: any[]) =>
                        f && arr.findIndex((x: any) => x?.id === f.id) === i
                    )
                : null;

            const supplierTypes = isAuthorized
                ? [...new Set(batches.map((b: any) => b.supplier?.type).filter(Boolean))]
                : null;

            const sustainability = isAuthorized
                ? {
                    noChildLabor: batches.every((b: any) => b.sustainability?.noChildLabor),
                    farmOsMonitored: batches.some((b: any) => b.sustainability?.farmOsMonitored),
                    firebreak: batches.every((b: any) => b.sustainability?.firebreak),
                    sustainableHarvesting: batches.every((b: any) => b.sustainability?.sustainableHarvesting),
                }
                : null;

            log('info', 'master_resolved', {
                rid, masterBatchNumber: batchId, view: isAuthorized ? 'private' : 'public',
                childBatches: validDetails.length,
            });

            return {
                statusCode: 200,
                headers: {
                    ...baseHeaders,
                    'Cache-Control': isAuthorized
                        ? 'private, no-store'
                        : 'no-store',
                },
                body: JSON.stringify({
                    isBulk: true,
                    view: isAuthorized ? 'private' : 'public',
                    masterBatch: {
                        id: masterData.id,
                        masterBatchNumber: masterData.masterBatchNumber,
                        shipmentName: isAuthorized ? (privateMasterFinance?.shipmentName || masterData.shipmentName) : 'Master shipment',
                        buyer: isAuthorized ? (privateMasterFinance?.buyer || null) : null,
                        destination: isAuthorized ? (privateMasterFinance?.destination || null) : null,
                        destinationCountry: masterData.destinationCountry || extractCountry(masterData.destination),
                        exportDate: masterData.exportDate,
                        totalBatches: validDetails.length,
                        totalWeightKg: validDetails.reduce((sum, d) => sum + resolveBulkWeightKg(
                            d.batchData, d.batchData.processingStageRecords || [], d.traceability), 0),
                        grades: masterData.grades,
                        traceabilityUrl: masterData.traceabilityUrl,
                        isDemo: masterData.isDemo === true,
                    },
                    batches,
                    farmers,
                    supplierTypes,
                    sustainability,
                    farmOsMetadata: {
                        recordId: `FOS-MB-${masterData.masterBatchNumber}`,
                        created: new Date(masterData.createdAt).toLocaleDateString(),
                        lastUpdated: new Date(masterData.updatedAt).toLocaleDateString(),
                        verificationStatus: 'Verified',
                    },
                    requiresAuthForFullRecord: !isAuthorized,
                }),
            };
        }

        // ── Case: single batch ────────────────────────────
        const detail = await fetchBatchDetails(fid, batchId);
        if (!detail) {
            log('info', 'batch_not_found', { rid, batchId });
            return {
                statusCode: 200,
                headers: { ...baseHeaders, 'Cache-Control': 'no-store' },
                body: JSON.stringify({ batch: null }),
            };
        }

        let isAuthorized = false;
        if (viewerUid) {
            isAuthorized = await isViewerAuthorizedForBatch(
                fid, viewerUid, detail.batchData.batchNumber, detail.batchData
            );
        }

        log('info', 'batch_resolved', {
            rid, batchId, view: isAuthorized ? 'private' : 'public',
        });

        if (isAuthorized) {
            const privateFinance = detail.traceability?.id
                ? await getAuthorizedTraceFinance(fid, 'batch', detail.traceability.id) : null;
            return {
                statusCode: 200,
                headers: { ...baseHeaders, 'Cache-Control': 'private, no-store' },
                body: JSON.stringify({
                    isBulk: false,
                    view: 'private',
                    batch: mapToPrivateBatch(
                        detail.batchData,
                        detail.supplier,
                        detail.traceability,
                        detail.revenues,
                        privateFinance
                    ),
                }),
            };
        } else {
            return {
                statusCode: 200,
                headers: { ...baseHeaders, 'Cache-Control': 'no-store' },
                body: JSON.stringify({
                    isBulk: false,
                    view: 'public',
                    batch: mapToPublicBatch(
                        detail.batchData,
                        detail.supplier,
                        detail.traceability
                    ),
                    requiresAuthForFullRecord: true,
                }),
            };
        }
    } catch (error: any) {
        log('error', 'handler_exception', { rid, err: error?.message, stack: error?.stack });
        return {
            statusCode: 500,
            headers: baseHeaders,
            body: JSON.stringify({ error: 'internal_error', rid }),
        };
    }
};
