import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTrustScore } from '../src/utils/trustScore.ts';
import { computeTrustScoreServer } from '../netlify/functions/_lib/trustFormulas.ts';

test('cancelled linked deliveries do not inflate Trust or change the promise', () => {
    const input = {
        supplier: { id: '1', name: 'Madinani', status: 'ACTIVE', isActive: true },
        batches: [
            { id: 1, weightKg: 2000, verifiedAt: 1, rcnQualityScore: 80 },
            { id: 2, weightKg: 2000, verifiedAt: 1, rcnQualityScore: 80, batchStatus: 'CANCELLED' },
            { id: 3, weightKg: 2000, batchStatus: 'CANCEL_PENDING' }
        ],
        commitments: [{ id: '1', committedKg: 2000, committedDate: 1, status: 'FULFILLED', linkedBatchIds: [1, 2, 3] }]
    };
    const before = structuredClone(input);
    const local = computeTrustScore(input);
    const server = computeTrustScoreServer(input);
    assert.equal(local.dimensions.delivery, 100);
    assert.equal(local.capacityKg, 2000);
    assert.equal(local.verifiedTransactions, 1);
    assert.deepEqual(server.dimensions, local.dimensions);
    assert.equal(server.overall, local.overall);
    assert.equal(server.capacityKg, local.capacityKg);
    assert.deepEqual(input, before);
});
