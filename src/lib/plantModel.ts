export type PlantRange = 'Day' | 'Week' | 'Month' | 'Season';
export type PlantTab = 'Overview' | 'Line' | 'Inventory' | 'Machines' | 'Warehouse' | 'Compliance' | 'Development';
export type PlantRow = { id: string | number; [key: string]: unknown };
export type PlantData = Record<'rcn' | 'kernel' | 'stages' | 'bins' | 'parts' | 'picks' | 'moves' | 'machines' | 'downtime' | 'costs' | 'events' | 'certifications', PlantRow[]> & { developmentLoss?: PlantRow[] };
export const STAGES = ['Intake / storage', 'Calibration', 'Steaming / roasting', 'Shelling / cutting', 'Borma drying', 'Humidification', 'Peeling', 'Grading / colour sorting', 'Packing / metal detection'];
export const CAUSES = ['Material starvation', 'Power', 'Machine', 'Maintenance'];
export const ZONES = ['RCN store', 'Processing staging', 'Finished kernels', 'Held / quarantine', 'Dispatch'];
const zoneKeys = ['RCN', 'STAGING', 'FINISHED', 'HELD', 'DISPATCH'];
const machineNames = ['Steamer / roaster', 'Sheller / cutter', 'Borma dryer', 'Humidifier', 'Peeler', 'Grader / colour sorter', 'Packer / metal detector'];
const legacyMachineNames = ['Steamer 1', 'Sheller 1', 'Borma dryer 1', 'Humidification chamber', 'Peeling line', 'Colour sorter 1', 'Packing station · Metal detector'];
const normalizeMachine = (name: unknown) => string(name).trim().toLowerCase().replace(/\s+/g, ' ');
function machineKey(stage: number, name: unknown): string {
    const normalized = normalizeMachine(name);
    const index = stage - 3;
    const canonical = index >= 0 && index < machineNames.length &&
        (normalized === normalizeMachine(machineNames[index]) || normalized === normalizeMachine(legacyMachineNames[index]))
        ? normalizeMachine(machineNames[index]) : normalized;
    return stage + ':' + canonical;
}
export const number = (v: unknown): number => {
    if (typeof v !== 'number' && typeof v !== 'string') return 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
export const string = (v: unknown): string => typeof v === 'string' || typeof v === 'number' ? String(v) : '';
export function batchProgramme(batch: PlantRow): string {
    const token = string(batch.batchNumber).toUpperCase().split('-').find(part => part === 'ORG' || part === 'CONV');
    return token || (batch.sourceType === 'OWN_FARM' ? 'ORG' : batch.sourceType ? 'CONV' : '—');
}
export function jsonObject(v: unknown): Record<string, unknown> {
    try {
        const parsed = typeof v === 'string' ? JSON.parse(v) : v;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
}
// Farm OS records Time in hours for steaming, drying and humidification.
// Explicit minute fields take precedence for records carrying those labels.
export function stageDurationMinutes(stage: number, details: Record<string, unknown>): number {
    if (details['Duration (minutes)'] != null) return number(details['Duration (minutes)']);
    if (details['Time (minutes)'] != null) return number(details['Time (minutes)']);
    return [3, 5, 6].includes(stage) ? number(details.Time) * 60 : 0;
}
export function rangeStart(range: PlantRange, now: Date): number {
    const d = new Date(now);
    d.setUTCHours(0, 0, 0, 0);
    if (range === 'Week') d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    if (range === 'Month') d.setUTCDate(1);
    // No season boundary is recorded in Farm OS. Use calendar year to date.
    if (range === 'Season') { d.setUTCMonth(0, 1); }
    return d.getTime();
}
export function inventoryGroup(row: PlantRow): string {
    return row.inventoryState === 'Packed · awaiting Kernel QC' ? 'Finished kernels' : string(row.inventoryState);
}
export function plantModel(data: PlantData, range: PlantRange, now = new Date()) {
    const start = rangeStart(range, now);
    const inRange = (v: unknown) => number(v) >= start && number(v) <= now.getTime();
    const batchMap = new Map<string, PlantRow>();
    [...data.rcn, ...data.kernel].forEach(b => batchMap.set(string(b.id), b));
    const rcnMap = new Map(data.rcn.map(b => [string(b.id), b]));
    const stagesByKey = new Map<string, PlantRow>();
    for (const s of data.stages) {
        if (!rcnMap.has(string(s.batchId))) continue;
        const key = string(s.batchId) + ':' + number(s.stage);
        const old = stagesByKey.get(key);
        if (!old || number(s.createdAt) >= number(old.createdAt)) stagesByKey.set(key, s);
    }
    const allStages = [...stagesByKey.values()];
    const stages = allStages.filter(s => inRange(s.date));
    const latest = new Map<string, PlantRow>();
    for (const s of allStages) {
        const id = string(s.batchId);
        if (!latest.has(id) || number(s.stage) > number(latest.get(id)?.stage)) latest.set(id, s);
    }
    const packed = stages.filter(s => number(s.stage) === 9 && string(rcnMap.get(string(s.batchId))?.kernelQcVerdict).toUpperCase() !== 'FAIL');
    // A packed lot is saleable only after an explicit QC PASS.
    const passedIds = new Set(data.kernel.filter(b => string(b.kernelQcVerdict).toUpperCase() === 'PASS').map(b => string(b.id)));
    const passedNumbers = new Set(data.kernel.filter(b => string(b.kernelQcVerdict).toUpperCase() === 'PASS').map(b => string(b.batchNumber)));
    const saleable = packed.filter(s => string(rcnMap.get(string(s.batchId))?.kernelQcVerdict).toUpperCase() === 'PASS'
        || passedIds.has(string(s.batchId)) || passedNumbers.has(string(rcnMap.get(string(s.batchId))?.batchNumber)));
    const wholes = (s: PlantRow) => {
        const d = jsonObject(s.stageDataJson);
        const keys = ['W180 (kg)', 'W240 (kg)', 'W320 (kg)', 'W450 (kg)'];
        return keys.some(k => d[k] !== undefined && string(d[k]).trim() !== '') ? keys.reduce((a, k) => a + number(d[k]), 0) : null;
    };
    const sum = (rows: PlantRow[], f: (r: PlantRow) => number) => rows.reduce((a, r) => a + f(r), 0);
    const knownWholes = saleable.length > 0 && saleable.every(s => wholes(s) !== null);
    const packedWholes = knownWholes ? sum(saleable, s => wholes(s) ?? 0) : null;
    const inputKg = sum(saleable, s => number(rcnMap.get(string(s.batchId))?.weightKg));
    const outputKg = sum(saleable, s => number(s.outputWeightKg));
    const kor = inputKg > 0 && outputKg > 0 ? outputKg / inputKg * 1000 : null;
    const labRows = saleable.map(s => rcnMap.get(string(s.batchId))).filter(b => number(b?.korGPerKg) > 0 && number(b?.weightKg) > 0);
    const labWeight = labRows.reduce((a, b) => a + number(b?.weightKg), 0);
    const labKor = labWeight ? labRows.reduce((a, b) => a + number(b?.korGPerKg) * number(b?.weightKg), 0) / labWeight : null;
    const machines: PlantRow[] = [];
    const byMachine = new Map<string, PlantRow>();
    const byMachineId = new Map<string, PlantRow>();
    const addMachine = (m: PlantRow) => {
        const key = machineKey(number(m.stage), m.name);
        const existing = byMachine.get(key);
        const row = existing ?? m;
        if (!existing) { byMachine.set(key, row); machines.push(row); }
        byMachineId.set(string(m.id), row);
        return row;
    };
    for (const m of data.machines) if (number(m.stage) >= 3 && number(m.stage) <= 9) addMachine(m);
    for (const s of allStages) {
        const stage = number(s.stage), name = string(s.machine).trim();
        if (stage >= 3 && stage <= 9 && name)
            addMachine({ id: 'stage-' + stage + '-' + name, stage, name });
    }
    // Supply the catalogue default only when the stage has no recorded machine.
    for (let stage = 3; stage <= 9; stage++) if (!machines.some(m => number(m.stage) === stage))
        addMachine({ id: 'builtin-' + stage, stage, name: machineNames[stage - 3] });
    machines.sort((a, b) => number(a.stage) - number(b.stage));
    const down = data.downtime.filter(d => !number(d.deletedAt) && inRange(d.date));
    const causeIndex = (v: unknown) => {
        const text = string(v).toLowerCase().replace(/[_ -]/g, '');
        return CAUSES.findIndex(c => c.toLowerCase().replace(/ /g, '') === text || (c === 'Material starvation' && text === 'starvation'));
    };
    const causeTotals = CAUSES.map((_, i) => sum(down.filter(d => causeIndex(d.cause) === i), d => number(d.minutes)));
    const assignedMachine = (d: PlantRow) => byMachineId.get(string(d.machineId))
        ?? byMachine.get(machineKey(number(d.stage), d.machineName));
    for (const d of down) if (!assignedMachine(d))
        addMachine({ id: string(d.machineId) || 'unassigned-' + string(d.id), stage: number(d.stage), name: string(d.machineName) || 'Unassigned machine' });
    machines.sort((a, b) => number(a.stage) - number(b.stage));
    const throughputFor = (records: PlantRow[]) => {
        let duration = 0, output = 0;
        for (const s of records) {
            const mins = stageDurationMinutes(number(s.stage), jsonObject(s.stageDataJson));
            if (mins > 0 && number(s.outputWeightKg) > 0) { duration += mins; output += number(s.outputWeightKg); }
        }
        return duration > 0 ? output * 60 / duration : null;
    };
    const stageThroughput = Array.from({ length: 7 }, (_, i) => ({
        stage: i + 3, throughput: throughputFor(stages.filter(s => number(s.stage) === i + 3))
    }));
    const machineRows = machines.map((m): PlantRow & { causes: number[]; minutes: number; uptime: number | null; throughput: number | null; active: PlantRow | undefined; topCause: string | null } => {
        const own = down.filter(d => assignedMachine(d) === m || (!string(d.machineId) && string(m.id) === 'unassigned-' + string(d.id)));
        const causes = CAUSES.map((_, i) => sum(own.filter(d => causeIndex(d.cause) === i), d => number(d.minutes)));
        const minutes = sum(own, d => number(d.minutes));
        const records = stages.filter(s => machineKey(number(s.stage), s.machine) === machineKey(number(m.stage), m.name));
        const active = [...latest.values()].find(s => number(s.stage) < 9 &&
            machineKey(number(s.stage), s.machine) === machineKey(number(m.stage), m.name));
        const days = Math.floor((now.getTime() - start) / 86400000) + 1;
        return { ...m, causes, minutes, uptime: own.length ? Math.max(0, (480 * days - minutes) / (480 * days) * 100) : null,
            throughput: throughputFor(records), active: active ? rcnMap.get(string(active.batchId)) : undefined,
            topCause: Math.max(...causes) > 0 ? CAUSES[causes.indexOf(Math.max(...causes))] : null };
    });
    const calculatedLoss = STAGES.map((name, i) => {
        const rows = stages.filter(s => number(s.stage) === i + 1);
        const input = sum(rows, s => number(s.inputWeightKg));
        return { stage: i + 1, name, value: input > 0 ? sum(rows, s => number(s.lossKg)) / input * 100 : null };
    }).filter(x => x.stage >= 2 && x.value !== null).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const loss = data.developmentLoss ? data.developmentLoss.filter(r => r.range === range).map(r => ({
        stage: number(r.stage), name: STAGES[number(r.stage) - 1], value: number(r.value),
    })).sort((a, b) => b.value - a.value) : calculatedLoss;
    const trend = saleable.map(s => {
        const b = rcnMap.get(string(s.batchId));
        return { lot: string(b?.batchNumber), date: number(s.date), value: number(b?.weightKg) > 0 ? number(s.outputWeightKg) / number(b?.weightKg) * 1000 : null };
    }).filter(x => x.value !== null).sort((a, b) => a.date - b.date);
    const zoneRows = ZONES.map((name, i) => {
        const bins = data.bins.filter(b => string(b.zone).toUpperCase() === zoneKeys[i]);
        const occupied = bins.filter(b => number(b.currentBatchId) > 0 || string(b.status).toUpperCase() === 'OCCUPIED');
        let known = true;
        const kg = occupied.reduce((a, b) => {
            const parts = data.parts.filter(p => string(p.code) === string(b.code) && string(p.batchId) === string(b.currentBatchId) && p.confirmed === true);
            const batch = batchMap.get(string(b.currentBatchId));
            const sameBatchBins = data.bins.filter(bin => string(bin.currentBatchId) === string(b.currentBatchId));
            const last = latest.get(string(b.currentBatchId));
            const weight = parts.length ? sum(parts, p => number(p.kg)) : sameBatchBins.length === 1 && batch
                ? number(last?.outputWeightKg) || number(batch.weightKg) : 0;
            if (!weight) known = false;
            return a + weight;
        }, 0);
        return { name, total: bins.length, occupied: occupied.length, kg: known ? kg : null };
    });
    const events = data.events.filter(e => string(e.state).toLowerCase() !== 'done' && inRange(e.createdAt));
    const tasks: Array<PlantRow & { lotName: string }> = events.map(e => ({ ...e, lotName: string(rcnMap.get(string(e.batchId))?.batchNumber ?? batchMap.get(string(e.batchId))?.batchNumber ?? e.lot) }));
    for (const pick of data.picks.filter(p => ['PENDING', 'BLOCKED'].includes(string(p.status).toUpperCase()) && inRange(p.createdAt))) {
        if (tasks.some(t => string(t.batchId) === string(pick.batchId) && number(t.partIndex) === number(pick.partIndex) && string(t.type) === 'PICK')) continue;
        tasks.push({ ...pick, type: 'PICK', from: pick.sourceBin, to: pick.stagingBin, blocked: string(pick.status).toUpperCase() === 'BLOCKED',
            lotName: string(rcnMap.get(string(pick.batchId))?.batchNumber ?? pick.batchId) });
    }
    const breaches: PlantRow[] = [
        ...data.picks.filter(p => string(p.reason).toLowerCase().startsWith('fifo override') && inRange(p.createdAt)),
        ...data.moves.filter(p => string(p.reason).toLowerCase().startsWith('fifo override') && inRange(p.movedAt)),
        ...allStages.filter(s => string(jsonObject(s.fifoOverrideJson).reason) && inRange(s.date)).map(s => ({
            ...s, reason: jsonObject(s.fifoOverrideJson).reason, who: jsonObject(s.fifoOverrideJson).who
        }))
    ];
    const diagnostics = [
        { label: 'Shelling breakage', stage: 4, field: 'Breakage (%)' },
        { label: 'Uncut / unshelled rate', stage: 4, field: 'Uncut (%)' },
        { label: 'Peeling first-pass efficiency', stage: 7, field: 'First pass efficiency (%)' },
        { label: 'Peeling breakage', stage: 7, field: 'Breakage (%)' },
    ].map(d => {
        const readings = stages.filter(s => number(s.stage) === d.stage).map(s => ({
            date: number(s.date), value: jsonObject(s.stageDataJson)[d.field]
        })).filter(x => string(x.value).trim() !== '').sort((a, b) => a.date - b.date).map(x => number(x.value));
        const direction = readings.length < 2 ? 'Insufficient trend data' :
            readings[0] < readings[readings.length - 1] ? 'Rising' : readings[0] > readings[readings.length - 1] ? 'Falling' : 'Steady';
        return { label: d.label, readings, direction };
    });
    const evidence = [...rcnMap.values()].map(b => {
        const records = allStages.filter(s => string(s.batchId) === string(b.id));
        const packing = records.find(s => number(s.stage) === 9);
        const details = jsonObject(packing?.stageDataJson);
        return { batch: b, records, packing, verdict: string(b.kernelQcVerdict) || 'Not yet',
            metal: string(details['Metal detection result']), codes: ['Lot code','Production code','Date code'].every(k => !!string(details[k])) };
    }).filter(e => inRange(e.batch.processingDate) || e.records.some(s => inRange(s.date)))
        .sort((a, b) => number(a.batch.processingDate) - number(b.batch.processingDate));
    const programmeZones = data.bins.reduce<Record<string, { total: number; occupied: number }>>((acc, bin) => {
        if (string(bin.zone) !== 'RCN') return acc;
        const key = 'Bay ' + string(bin.bay) + ' · ' + (string(bin.programmeRestriction) || 'Unassigned');
        const row = acc[key] ?? { total: 0, occupied: 0 };
        row.total++; if (number(bin.currentBatchId) > 0) row.occupied++;
        acc[key] = row;
        return acc;
    }, {});
    const dispatched = new Set(data.moves.filter(m => string(m.fromCode).startsWith('DSP-') && !string(m.toCode)).map(m => string(m.batchId)));
    // Kernel documents can also describe an RCN lot already in the stage records.
    // Match by lot number before combining them, since collection IDs can overlap.
    const stockBatches = [...data.rcn];
    const standaloneKernel = new Set<PlantRow>();
    for (const kernel of data.kernel) {
        const lot = string(kernel.batchNumber);
        const index = lot ? stockBatches.findIndex(b => string(b.batchNumber) === lot) : -1;
        if (index >= 0) {
            const original = stockBatches[index];
            stockBatches[index] = { ...kernel, ...original,
                kernelQcVerdict: string(original.kernelQcVerdict) || kernel.kernelQcVerdict,
                locationCode: string(original.locationCode) || kernel.locationCode };
        } else {
            const standalone = { ...kernel, productType: 'KERNEL' };
            standaloneKernel.add(standalone);
            stockBatches.push(standalone);
        }
    }
    const binsByCode = new Map(data.bins.map(bin => [string(bin.code), bin]));
    const locationsByBatch = new Map<string, string[]>();
    for (const part of data.parts) {
        const code = string(part.code), id = string(part.batchId);
        if (part.confirmed !== true || !code || string(binsByCode.get(code)?.currentBatchId) !== id) continue;
        const locations = locationsByBatch.get(id) ?? [];
        locations.push(code); locationsByBatch.set(id, locations);
    }
    const stock = stockBatches.filter(b => standaloneKernel.has(b) || !dispatched.has(string(b.id))).map((b): PlantRow => {
        const last = standaloneKernel.has(b) ? undefined : latest.get(string(b.id));
        const packed = number(last?.stage) === 9 || string(b.productType).toUpperCase() === 'KERNEL';
        const verdict = string(b.kernelQcVerdict).trim().toUpperCase();
        const state = verdict === 'FAIL' ? 'Held / quarantine' : packed
            ? (verdict === 'PASS' ? 'Finished kernels' : 'Packed · awaiting Kernel QC')
            : number(last?.stage) > 1 ? 'Work in progress' : 'RCN';
        const confirmedBins = standaloneKernel.has(b) ? [] : [...(locationsByBatch.get(string(b.id)) ?? [])];
        const location = [...new Set(confirmedBins)].sort().join(', ')
            || (state === 'Packed · awaiting Kernel QC' ? '' : string(b.locationCode));
        const stockDate = number(last?.stage) === 9 ? last?.date : b.processingDate;
        return { ...b, productType: packed ? 'KERNEL' : b.productType, inventoryState: state,
            weightKg: last && number(last.stage) > 1 && number(last.outputWeightKg) > 0 ? last.outputWeightKg : b.weightKg,
            stockDate, stockLocation: location || (state === 'Packed · awaiting Kernel QC' ? 'Packing area · awaiting Kernel QC' : '') };
    }).filter(b => inRange(b.stockDate)).sort((a, b) => number(a.stockDate) - number(b.stockDate));
    return { start, packedWholes, saleableKg: outputKg > 0 ? outputKg : null, wholeShare: packedWholes !== null && outputKg > 0 ? packedWholes / outputKg * 100 : null,
        kor, capacity: null as number | null,
        // Farm OS has no line nameplate or completed payment/conversion accounting records.
        rcnCost: null as number | null, conversionCost: null as number | null,
        diagnostics, evidence, programmeZones, certifications: data.certifications, labKor, stages,
        trend, loss, latest, rcnMap, machineRows, stageThroughput, causeTotals, zoneRows, tasks, breaches,
        stock,
        inProcess: [...latest.values()].filter(s => number(s.stage) > 0 && number(s.stage) < 9 && inRange(s.date)),
    };
}
