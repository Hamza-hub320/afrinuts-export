import { isCancelledBatch } from './_lib/cancelledBatch';
import type { Handler } from '@netlify/functions';
import { getAuth } from 'firebase-admin/auth';
import { authenticate, hasRole, hasBusinessRole } from './_lib/auth';
import { db } from './_lib/firebase';
import { canViewPlant, canViewPlantManagement } from '../../src/lib/plantAccess';
import { compliancePlantData } from '../../src/lib/plantProjection';
import type { PlantData } from '../../src/lib/plantModel';

// The portal's existing internal dashboards use farm 1.
const FARM_ID = '1';
const collections = {
    rcn: ['rcn_quality_batches', ['id','batchNumber','batchStatus','processingDate','createdAt','weightKg','sourceType','qualityGrade','intakeGrade','locationCode','productType','kernelQcVerdict','kernelQcDate','korGPerKg']],
    kernel: ['kernel_quality_batches', ['id','batchNumber','batchStatus','processingDate','createdAt','weightKg','kernelOutputKg','kernelQcVerdict','qualityGrade','locationCode','productType']],
    stages: ['processing_stage_records', ['id','batchId','stage','inputWeightKg','outputWeightKg','lossKg','machine','date','createdAt','shift','operatorName','moisturePct','stageDataJson','fifoOverrideJson']],
    bins: ['warehouse_locations', ['code','zone','bay','capacityKg','programmeRestriction','status','currentBatchId','updatedAt']],
    parts: ['warehouse_parts', ['id','batchId','code','partIndex','totalParts','kg','confirmed','confirmedAt','proposal','reason']],
    picks: ['warehouse_processing_picks', ['id','batchId','partIndex','totalParts','kg','sourceBin','stagingBin','status','reason','oldestBatch','requestedBy','createdAt','updatedAt','confirmedAt']],
    moves: ['location_moves', ['id','batchId','fromCode','toCode','reason','movedBy','movedAt']],
    machines: ['plant_machines', ['id','stage','name','type','capacityKgPerHour','scheduledMinutes','lastMaintenance','nextMaintenance','measuredKgPerHour','measurementDate']],
    downtime: ['machine_downtimes', ['id','machineId','machineName','stage','cause','minutes','date','deletedAt']],
    events: ['warehouse_notification_events', ['id','batchId','type','lot','partIndex','totalParts','kg','from','to','state','blocked','reason','createdAt']],
    certifications: ['certifications', ['certificationId','certificationName','status','approvalDate','expiryDate','updatedAt']]
} satisfies Record<string, [string, string[]]>;

const reply = (statusCode: number, body: unknown) => ({
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store',
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS' },
    body: JSON.stringify(body),
});

export const handler: Handler = async event => {
    if (event.httpMethod === 'OPTIONS') return reply(200, {});
    if (event.httpMethod !== 'POST') return reply(405, { error: 'method_not_allowed' });
    const gate = await authenticate(event);
    if (gate.ok === false) return reply(gate.statusCode, { error: gate.error });
    if (gate.actor.farmId !== FARM_ID) return reply(403, { error: 'not_authorized' });
    try {
        try {
            if (JSON.parse(event.body || '{}').action !== 'getPlantData') return reply(400, { error: 'invalid_action' });
        } catch { return reply(400, { error: 'invalid_json' }); }
        if (!(hasRole(gate.actor, ['OWNER', 'CEO', 'COMPLIANCE_OFFICER']) || (gate.actor.role === 'MANAGER' && hasBusinessRole(gate.actor, ['COO', 'CFO', 'NDC_MANAGER'])))) return reply(403, { error: 'forbidden' });
        const farm = db.collection('farms').doc(FARM_ID);
        const entries = await Promise.all(Object.entries(collections).map(async ([key, [name, fields]]) => {
            const snapshot = await farm.collection(name).select(...fields).get();
            return [key, snapshot.docs.map(doc => {
                const data = doc.data();
                if (key === 'stages') {
                    let details: Record<string, unknown> = {};
                    try { details = JSON.parse(data.stageDataJson || '{}') || {}; } catch { /* missing details */ }
                    const evidence = ['Time','Duration (minutes)','Time (minutes)','Breakage (%)','Uncut (%)',
                        'First pass efficiency (%)','Surface moisture','Moisture in','Moisture out','Moisture before packing',
                        'Metal detection result','Lot code','Production code','Date code','Carton count',
                        'W180 (kg)','W240 (kg)','W320 (kg)','W450 (kg)','Broken (kg)','Splits (kg)'];
                    data.stageDataJson = JSON.stringify(Object.fromEntries(evidence.filter(k => details[k] !== undefined).map(k => [k, details[k]])));
                }
                return { ...data, id: data.id ?? doc.id };
            }).filter(data => (key !== 'rcn' && key !== 'kernel') || !isCancelledBatch(data))];
        }));
        const data = { ...Object.fromEntries(entries), costs: [] } as PlantData;
        return reply(200, canViewPlantManagement(gate.actor.role, gate.actor.businessRoles) ? data : compliancePlantData(data));
    } catch {
        return reply(503, { error: 'plant_data_unavailable' });
    }
};
