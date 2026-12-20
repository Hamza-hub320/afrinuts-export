import test from 'node:test';
import assert from 'node:assert/strict';
import { canViewPlant, canViewPlantManagement } from '../src/lib/plantAccess.ts';
import { plantModel, rangeStart, batchProgramme, stageDurationMinutes, inventoryGroup } from '../src/lib/plantModel.ts';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const empty = () => ({ rcn: [], kernel: [], stages: [], bins: [], parts: [], picks: [], moves: [], machines: [], downtime: [], costs: [], events: [], certifications: [] });
const now = new Date('2026-12-18T12:00:00Z');
const today = Date.parse('2026-12-18T09:00:00Z');
test('programme follows the lot code before source type', () => {
    assert.equal(batchProgramme({ id: 1, batchNumber: 'AFN-COOP-ORG-261218-65D030', sourceType: 'COOPERATIVE' }), 'ORG');
    assert.equal(batchProgramme({ id: 2, batchNumber: 'LOT-CONV-123456', sourceType: 'OWN_FARM' }), 'CONV');
    assert.equal(batchProgramme({ id: 3, sourceType: 'OWN_FARM' }), 'ORG');
});
test('Plant is restricted to Owner, CEO and COO/CFO management', () => {
    assert.equal(canViewPlant('OWNER'), true);
    assert.equal(canViewPlant('CEO'), true);
    assert.equal(canViewPlant('MANAGER', ['COO']), true);
    assert.equal(canViewPlant('MANAGER', ['CFO']), true);
    assert.equal(canViewPlant('COMPLIANCE_OFFICER'), true);
    assert.equal(canViewPlantManagement('COMPLIANCE_OFFICER'), false);
    for (const role of ['INVESTOR', 'WORKER', 'FIELD_OFFICER', 'MANAGER']) {
        assert.equal(canViewPlant(role, role === 'MANAGER' ? ['CTO'] : ['CFO']), false);
    }
});
test('range starts use UTC calendar boundaries', () => {
    assert.equal(new Date(rangeStart('Day', now)).toISOString(), '2026-12-18T00:00:00.000Z');
    assert.equal(new Date(rangeStart('Week', now)).toISOString(), '2026-12-14T00:00:00.000Z');
    assert.equal(new Date(rangeStart('Month', now)).toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(new Date(rangeStart('Season', now)).toISOString(), '2026-01-01T00:00:00.000Z');
});
test('empty records never invent KPIs or costs', () => {
    const m = plantModel(empty(), 'Season', now);
    assert.equal(m.packedWholes, null);
    assert.equal(m.kor, null);
    assert.equal(m.capacity, null);
    assert.equal(m.rcnCost, null);
    assert.equal(m.conversionCost, null);
    assert.equal(m.machineRows.length, 7);
});
test('packed QC pass, signed loss, cost and downtime use recorded data', () => {
    const d = empty();
    d.rcn = [{ id: 1, batchNumber: 'LOT-1', weightKg: 1000, kernelQcVerdict: 'PASS' }];
    d.stages = [
        { id: 's1', batchId: 1, stage: 6, date: today, inputWeightKg: 100, outputWeightKg: 105, lossKg: -5 },
        { id: 's2', batchId: 1, stage: 9, date: today, outputWeightKg: 260, stageDataJson: '{"W240 (kg)":"200","W320 (kg)":"20"}' }
    ];
    d.costs = [{ id: 1, batchId: 1, category: 'PROCUREMENT', amount: 22000, date: today },
        { id: 2, batchId: 1, category: 'PROCESSING_CENTER', amount: 5000, date: today }];
    d.machines = [{ id: 'm', stage: 4, name: 'Sheller' }];
    d.downtime = [{ id: 1, machineId: 'm', cause: 'Power', minutes: 45, date: today },
        { id: 2, machineId: 'm', cause: 'Power', minutes: 90, date: today, deletedAt: today }];
    const m = plantModel(d, 'Day', now);
    assert.equal(m.packedWholes, 220);
    assert.equal(m.kor, 260);
    assert.equal(m.wholeShare, 220 / 260 * 100);
    assert.equal(m.rcnCost, null);
    assert.equal(m.conversionCost, null);
    assert.equal(m.loss.find(x => x.stage === 6).value, -5);
    assert.deepEqual(m.causeTotals, [0, 45, 0, 0]);
    assert.equal(m.machineRows.find(x => x.id === 'm').uptime, 90.625);
    assert.equal(plantModel(d, 'Day', new Date('2026-12-19T12:00:00Z')).packedWholes, null);
});
test('held lots and completed events do not count as saleable or open', () => {
    const d = empty();
    d.rcn = [{ id: 1, weightKg: 1000, kernelQcVerdict: 'FAIL' }];
    d.stages = [{ id: 's', batchId: 1, stage: 9, date: today, outputWeightKg: 250 }];
    d.events = [{ id: 'a', state: 'DONE', createdAt: today }, { id: 'b', state: 'UNSEEN', blocked: true, reason: 'Bin full', createdAt: today }];
    const m = plantModel(d, 'Day', now);
    assert.equal(m.kor, null);
    assert.equal(m.tasks.length, 1);
    assert.equal(m.tasks[0].reason, 'Bin full');
});
test('Compliance payload contains evidence and diagnostics without KPI inputs', async () => {
    const source = await readFile(new URL('../src/lib/plantProjection.ts', import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
        .replace("'./plantModel'", JSON.stringify(new URL('../src/lib/plantModel.ts', import.meta.url).href));
    const { compliancePlantData } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
    const d = empty();
    d.rcn = [{ id: 1, batchNumber: 'LOT', processingDate: today, weightKg: 1000, korGPerKg: 264 }];
    d.stages = [{ id: 's', batchId: 1, stage: 4, date: today, inputWeightKg: 1000, outputWeightKg: 900,
        lossKg: 100, stageDataJson: '{"Breakage (%)":"10","Price":"999"}', fifoOverrideJson: '{"reason":"FIFO","cost":999}' }];
    d.costs = [{ id: 'cost', amount: 999 }];
    const limited = compliancePlantData(d, now);
    const json = JSON.stringify(limited);
    for (const key of ['weightKg', 'inputWeightKg', 'outputWeightKg', 'lossKg', 'korGPerKg', 'Price', 'amount', 'cost"']) assert.ok(!json.includes(key), key);
    assert.equal(plantModel(limited, 'Day', now).loss[0].value, 10);
    assert.deepEqual(limited.costs, []);
});
test('warehouse weights use the current batch and avoid duplicating split lots', () => {
    const d = empty();
    d.rcn = [{ id: 1, weightKg: 1000, processingDate: today }];
    d.bins = [{ id: 'a', code: 'A', zone: 'RCN', currentBatchId: 1 }, { id: 'b', code: 'B', zone: 'RCN', currentBatchId: 1 }];
    d.parts = [{ id: 'p', code: 'A', batchId: 1, confirmed: true, kg: 600 }, { id: 'old', code: 'A', batchId: 2, confirmed: true, kg: 900 }];
    assert.equal(plantModel(d, 'Day', now).zoneRows[0].kg, null);
    d.parts.push({ id: 'q', code: 'B', batchId: 1, confirmed: true, kg: 400 });
    assert.equal(plantModel(d, 'Day', now).zoneRows[0].kg, 1000);
});


test('stage time hours and explicit minutes yield correct machine throughput', () => {
    for (const stage of [3, 5, 6]) assert.equal(stageDurationMinutes(stage, { Time: '2' }), 120);
    assert.equal(stageDurationMinutes(6, { 'Duration (minutes)': '30', Time: '2' }), 30);
    assert.equal(stageDurationMinutes(5, { 'Time (minutes)': '15' }), 15);
    const d = empty();
    d.rcn = [{ id: 1, batchNumber: '8238A4', weightKg: 2000, processingDate: today }];
    d.stages = [{ id: 's6', batchId: 1, stage: 6, machine: 'Humidifier', date: today,
        inputWeightKg: 540, outputWeightKg: 550, lossKg: -10, stageDataJson: '{"Time":"2"}' }];
    const m = plantModel(d, 'Day', now);
    const machine = m.machineRows.find(x => x.name === 'Humidifier');
    assert.equal(machine.throughput, 275);
    assert.equal(machine.active.batchNumber, '8238A4');
    assert.equal(m.kor, null);
});

test('machine aliases share one row and throughput is aggregated once per stage', () => {
    const d = empty();
    d.rcn = [{ id: 1, batchNumber: '8238A4', weightKg: 2000, processingDate: today },
        { id: 2, batchNumber: 'LOT-2', weightKg: 1000, processingDate: today }];
    d.machines = [{ id: 'h', stage: 6, name: 'Humidifier' }];
    d.stages = [
        { id: 's1', batchId: 1, stage: 6, machine: 'Humidification chamber', date: today,
            outputWeightKg: 550, stageDataJson: '{"Time":"2"}' },
        { id: 's2', batchId: 2, stage: 6, machine: 'Humidifier 2', date: today,
            outputWeightKg: 450, stageDataJson: '{"Time":"1"}' }
    ];
    const m = plantModel(d, 'Day', now);
    const machines = m.machineRows.filter(x => x.stage === 6);
    assert.equal(machines.length, 2);
    assert.equal(machines.find(x => x.id === 'h').throughput, 275);
    assert.equal(machines.find(x => x.id === 'h').active.batchNumber, '8238A4');
    assert.equal(m.stageThroughput.filter(x => x.stage === 6).length, 1);
    assert.equal(m.stageThroughput.find(x => x.stage === 6).throughput, 1000 / 3);
    assert.equal(m.stageThroughput.length, 7);
});


test('packed stock awaits QC without being held and uses the same date for range and cards', () => {
    const d = empty();
    const yesterday = Date.parse('2026-12-17T10:00:00Z');
    d.rcn = [
        { id: 1, batchNumber: '8238A4', weightKg: 2000, processingDate: yesterday, locationCode: 'OLD-RCN' },
        { id: 2, batchNumber: 'PASS', weightKg: 1000, processingDate: yesterday, kernelQcVerdict: 'PASS', locationCode: 'FIN-01' },
        { id: 3, batchNumber: 'FAIL', weightKg: 1000, processingDate: yesterday, kernelQcVerdict: 'FAIL' },
        { id: 4, batchNumber: 'OLD', weightKg: 1000, processingDate: today }
    ];
    d.stages = [1, 2, 3].map(id => ({ id: 's' + id, batchId: id, stage: 9, date: today, outputWeightKg: 530 }));
    d.stages.push({ id: 'old', batchId: 4, stage: 9, date: yesterday, outputWeightKg: 300 });
    d.bins = [{ id: 'bin', code: 'FIN-01', currentBatchId: 2 }];
    d.parts = [{ id: 'part', batchId: 2, code: 'FIN-01', confirmed: true, kg: 530 }];
    const stock = plantModel(d, 'Day', now).stock;
    assert.equal(stock.length, 3);
    const finished = stock.filter(b => inventoryGroup(b) === 'Finished kernels');
    assert.equal(finished.length, 2);
    assert.equal(finished.reduce((sum, b) => sum + b.weightKg, 0), 1060);
    assert.equal(stock.filter(b => inventoryGroup(b) === 'Held / quarantine').length, 1);
    assert.equal(stock.find(b => b.id === 1).inventoryState, 'Packed · awaiting Kernel QC');
    assert.equal(stock.find(b => b.id === 1).stockLocation, 'Packing area · awaiting Kernel QC');
    assert.equal(stock.find(b => b.id === 1).weightKg, 530);
    assert.equal(stock.find(b => b.id === 2).inventoryState, 'Finished kernels');
    assert.equal(stock.find(b => b.id === 2).stockLocation, 'FIN-01');
    assert.equal(stock.find(b => b.id === 3).inventoryState, 'Held / quarantine');
    d.rcn[0].kernelQcVerdict = 'PASS';
    d.bins.push({ id: 'bin2', code: 'FIN-02', currentBatchId: 1 });
    d.parts.push({ id: 'part2', batchId: 1, code: 'FIN-02', confirmed: true, kg: 530 });
    const passed = plantModel(d, 'Day', now).stock.find(b => b.id === 1);
    assert.equal(passed.inventoryState, 'Finished kernels');
    assert.equal(passed.stockLocation, 'FIN-02');
});

test('kernel documents join by lot number without duplicating or overwriting unrelated lots', () => {
    const d = empty();
    d.rcn = [{ id: 1, batchNumber: 'A', processingDate: today, weightKg: 1000 }];
    d.kernel = [{ id: 9, batchNumber: 'A', kernelQcVerdict: 'PASS' },
        { id: 1, batchNumber: 'B', processingDate: today, weightKg: 250 }];
    d.stages = [{ id: 's', batchId: 1, stage: 9, date: today, outputWeightKg: 260 }];
    const stock = plantModel(d, 'Day', now).stock;
    assert.equal(stock.length, 2);
    assert.equal(stock.find(b => b.batchNumber === 'A').inventoryState, 'Finished kernels');
    assert.equal(stock.find(b => b.batchNumber === 'B').weightKg, 250);
});
