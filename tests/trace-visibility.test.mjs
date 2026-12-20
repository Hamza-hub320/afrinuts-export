import test from 'node:test';
import assert from 'node:assert/strict';
import { isLiveTraceRecord, selectLiveBatchDetails } from '../netlify/functions/_lib/traceVisibility.ts';

test('cancelled, pending and superseded trace records are withdrawn', () => {
    for (const record of [{status:'CANCELLED'}, {batchStatus:'CANCEL_PENDING'}, {duplicateOfTraceId:1}])
        assert.equal(isLiveTraceRecord(record), false);
});
test('bulk counts and weights use the same live unique rows', () => {
    const rows = selectLiveBatchDetails([
        {batchData:{id:1, batchNumber:'AE5BF2', batchStatus:'CANCELLED', weightKg:2000}},
        {batchData:{id:2, batchNumber:'8238A4', weightKg:530}},
        {batchData:{id:2, batchNumber:'8238A4', weightKg:530}},
        {batchData:{id:3, batchNumber:' 8238a4 ', weightKg:530}},
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows.reduce((sum, r) => sum + r.batchData.weightKg, 0), 530);
});
