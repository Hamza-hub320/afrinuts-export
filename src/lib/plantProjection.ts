import { plantModel, type PlantData, type PlantRange, type PlantRow } from './plantModel';

// Return only evidence and diagnostic fields to the limited audience. In particular,
// packed weights, intake weights, cost and capacity inputs never leave the server.
export function compliancePlantData(data: PlantData, now = new Date()): PlantData {
    const pick = (row: PlantRow, keys: string[]): PlantRow => {
        const result: PlantRow = { id: row.id };
        for (const key of keys) if (row[key] !== undefined) result[key] = row[key];
        return result;
    };
    const ranges: PlantRange[] = ['Day', 'Week', 'Month', 'Season'];
    const developmentLoss = ranges.flatMap(range => plantModel(data, range, now).loss.map(loss => ({
        id: range + '-' + loss.stage, range, stage: loss.stage, value: loss.value,
    })));
    return {
        rcn: data.rcn.map(r => ({ ...pick(r, ['batchNumber', 'processingDate', 'kernelQcVerdict', 'kernelQcDate', 'productType', 'locationCode', 'sourceType']),
            labRecorded: Number(r.korGPerKg) > 0 })),
        kernel: [],
        stages: data.stages.map(r => {
            const stage = pick(r, ['batchId', 'stage', 'date', 'createdAt', 'moisturePct']);
            let override: Record<string, unknown> = {};
            try { override = JSON.parse(String(r.fifoOverrideJson || '{}')) || {}; } catch { /* no override */ }
            stage.fifoOverrideJson = JSON.stringify(Object.fromEntries(['reason', 'who', 'when'].filter(k => override[k] !== undefined).map(k => [k, override[k]])));
            let details: Record<string, unknown> = {};
            try { details = JSON.parse(String(r.stageDataJson || '{}')) || {}; } catch { /* no evidence */ }
            const allowed = ['Breakage (%)', 'Uncut (%)', 'First pass efficiency (%)', 'Metal detection result', 'Lot code', 'Production code', 'Date code'];
            stage.stageDataJson = JSON.stringify(Object.fromEntries(allowed.filter(k => details[k] !== undefined).map(k => [k, details[k]])));
            return stage;
        }),
        bins: data.bins.map(r => pick(r, ['zone', 'bay', 'programmeRestriction', 'currentBatchId', 'status'])),
        parts: [],
        picks: data.picks.map(r => pick(r, ['batchId', 'reason', 'requestedBy', 'createdAt'])),
        moves: data.moves.map(r => pick(r, ['batchId', 'reason', 'movedBy', 'movedAt'])),
        machines: [],
        downtime: data.downtime.map(r => pick(r, ['machineId', 'stage', 'cause', 'minutes', 'date', 'deletedAt'])),
        costs: [], events: [],
        certifications: data.certifications.map(r => pick(r, ['certificationId', 'certificationName', 'status', 'approvalDate', 'expiryDate', 'updatedAt'])),
        developmentLoss,
    };
}
