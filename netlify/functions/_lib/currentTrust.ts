import { isCancelledBatch } from './cancelledBatch';
// netlify/functions/_lib/currentTrust.ts
//
// S8 — shared write helper for `supplier_current_trust`.
//
// Recomputes a single supplier's trust via computeTrustScoreServer with
// targeted reads for that one supplier only (profile + its batches +
// commitments + inspections), then overwrites its current-trust doc.
//
// Called from:
//   - supplierData.ts  validateEvidence  (after validatedAt stamp)
//   - supplierData.ts  resolveDispute    (after dispute-doc update)
//   - supplierNetwork.ts recalculateTrustBatch (batch path; it already
//     holds trustBySupplier from loadTrustMap, so it writes directly
//     using this file's pure writeCurrentDoc() rather than recomputing).
//
// DO NOT call loadTrustMap from here — that is the full-scan path S8
// removes from every per-request flow (brief correction 4).

import { db } from './firebase';
import {
    computeTrustScoreServer,
    TrustInput,
    TrustResult,
    SCORING_VERSION,
} from './trustFormulas';
import { computeBatchStats } from './developmentRules';

/**
 * Pure writer: persists a TrustResult into `supplier_current_trust`.
 * If overall is null the doc is deleted (absence = unscored), matching
 * the pre-S8 `overall: null` semantics.
 *
 * Use this from batch paths that already have the TrustResult in hand.
 */
export async function writeCurrentDoc(
    fid: string,
    supplierId: string,
    trust: TrustResult,
    evidenceCounts: {
        validatedBatches: number;
        validatedCommitments: number;
        validatedInspections: number;
    },
    batchStats: {
        verifiedVolumeKg: number;
        verifiedCount: number;
        avgMoisture: number | null;
        avgDefectRate: number | null;
        highMoistureShare: number;
        mediumMoistureShare: number;
        highDefectShare: number;
        mediumDefectShare: number;
        highMoistureCount: number;
        highDefectCount: number;
        verifiedBatches: Array<{
            verifiedAt: number;
            processingDate?: number | null;
            moistureContent?: number | null;
            defectiveRate?: number | null;
        }>;
    }
): Promise<void> {
    const ref = db
        .collection('farms').doc(fid)
        .collection('supplier_current_trust')
        .doc(supplierId);

    if (trust.overall === null) {
        await ref.delete().catch(() => { /* not-found is fine */ });
        return;
    }

    await ref.set(
        {
            supplierId,
            overall: trust.overall,
            confidence: trust.confidence,
            verifiedTransactions: trust.verifiedTransactions,
            dimensions: trust.dimensions ?? null,
            weights: (trust as any).weights ?? null,
            flags: (trust as any).flags ?? [],
            flagDetails: (trust as any).flagDetails ?? [],
            hasCriticalViolation: trust.hasCriticalViolation ?? false,
            scoringVersion: SCORING_VERSION,
            capacityKg: trust.capacityKg ?? 0,
            computedAt: Date.now(),
            overallSortable: trust.overall ?? -1,
            evidenceCounts,
            // S8-C1 — materialized batch stats for the summary's
            // development pipeline. Same write, same doc. See
            // s8c1-batch-stats-brief-2026-11-13.md.
            batchStats,
        },
        { merge: false }
    );
}

/**
 * Recompute + write, single-supplier path.
 * Used by supplierData.ts validateEvidence / resolveDispute.
 * All reads are scoped to the one supplier — no full scan.
 */
export async function recomputeAndWriteCurrent(
    fid: string,
    supplierId: string
): Promise<void> {
    const result = await calculateCurrent(fid, supplierId);
    if (result) await writeCurrentDoc(fid, supplierId, result.trust, result.counts, result.batchStats);
}

/** Read-only recomputation for suppliers with withdrawn batches. */
export async function calculateCurrent(fid: string, supplierId: string) {
    const farmRef = db.collection('farms').doc(fid);

    // The evidence collections key supplierId numerically; current-trust
    // keys by supplier doc id string. Coerce here, once.
    const numericSupplierId = Number(supplierId);

    const [supplierDoc, batchesSnap, commitmentsSnap, inspectionsSnap] = await Promise.all([
        farmRef.collection('suppliers').doc(supplierId).get(),
        Number.isFinite(numericSupplierId)
            ? farmRef.collection('rcn_quality_batches').where('supplierId', '==', numericSupplierId).get()
            : Promise.resolve({ docs: [] as any[] } as any),
        Number.isFinite(numericSupplierId)
            ? farmRef.collection('supplier_commitments').where('supplierId', '==', numericSupplierId).get()
            : Promise.resolve({ docs: [] as any[] } as any),
        Number.isFinite(numericSupplierId)
            ? farmRef.collection('supplier_inspections').where('supplierId', '==', numericSupplierId).get()
            : Promise.resolve({ docs: [] as any[] } as any),
    ]);

    if (!supplierDoc.exists) {
        // Nothing to score. Do not create a placeholder current doc.
        return;
    }

    const s: any = { id: supplierDoc.id, ...supplierDoc.data() };

    const batches = batchesSnap.docs.filter((d: any) => !isCancelledBatch(d.data())).map((d: any) => {
        const data: any = d.data();
        return {
            id: d.id,
            supplierId: data.supplierId,
            productType: data.productType,
            weightKg: data.weightKg,
            qualityScore: data.qualityScore,
            rcnQualityScore: data.rcnQualityScore,
            defectiveRate: data.defectiveRate,
            moistureContent: data.moistureContent,
            korGPerKg: data.korGPerKg,
            nutCountPerKg: data.nutCountPerKg,
            foreignMatter: data.foreignMatter,
            aflatoxinPpb: data.aflatoxinPpb,
            heavyMetalsPpb: data.heavyMetalsPpb,
            pesticideResiduePpb: data.pesticideResiduePpb,
            farmOsMonitored: data.farmOsMonitored,
            verifiedAt: data.verifiedAt,
            processingDate: data.processingDate,
            testResults: data.testResults,
        };
    });

    const commitments = commitmentsSnap.docs
        .map((d: any) => ({ firestoreId: d.id, ...d.data() } as any))
        .filter((c: any) => c.validatedAt);

    const inspections = inspectionsSnap.docs
        .map((d: any) => ({ firestoreId: d.id, ...d.data() } as any))
        .filter((i: any) => i.validatedAt);

    const input: TrustInput = {
        supplier: {
            id: s.id,
            name: s.name,
            status: s.status,
            isActive: s.isActive ?? s.status === 'ACTIVE',
            latitude: s.latitude,
            longitude: s.longitude,
            hasLocation: s.hasLocation,
            registrationNumber: s.registrationNumber,
            farmerIdNumber: s.farmerIdNumber,
            dataConsentGiven: s.dataConsentGiven,
            dataConsentScope: s.dataConsentScope,
            dataConsentWithdrawnDate: s.dataConsentWithdrawnDate,
            firebreakProtection: s.firebreakProtection,
            noChildLabor: s.noChildLabor,
            sustainableHarvesting: s.sustainableHarvesting,
            isCertified: s.isCertified,
            certificationType: s.certificationType,
        },
        batches,
        commitments,
        inspections,
    };

    const trust = computeTrustScoreServer(input);

    // S8-C1 — compute per-supplier batch stats from the SAME batches
    // the trust engine just scored, using the shared developmentRules
    // helper (single source of truth for the share/average formulas).
    // Verified batches only — unverified batches never feed any rule.
    const stats = computeBatchStats(batches);
    const verifiedVolumeKg = stats.verifiedBatches.reduce(
        (sum: number, b: any) => sum + (b.weightKg || 0),
        0
    );
    const batchStats = {
        verifiedVolumeKg,
        verifiedCount: stats.verifiedCount,
        avgMoisture: stats.avgMoisture,
        avgDefectRate: stats.avgDefectRate,
        highMoistureShare: stats.highMoistureShare,
        mediumMoistureShare: stats.mediumMoistureShare,
        highDefectShare: stats.highDefectShare,
        mediumDefectShare: stats.mediumDefectShare,
        highMoistureCount: stats.highMoistureCount,
        highDefectCount: stats.highDefectCount,
        verifiedBatches: (stats.verifiedBatches || []).map((b: any) => ({
            verifiedAt: b.verifiedAt,
            processingDate: b.processingDate ?? null,
            moistureContent: b.moistureContent ?? null,
            defectiveRate: b.defectiveRate ?? null,
        })),
    };

    return { trust, counts: {
        validatedBatches: batches.filter((b: any) => b.verifiedAt && b.verifiedAt > 0).length,
        validatedCommitments: commitments.length,
        validatedInspections: inspections.length,
    }, batchStats };
}