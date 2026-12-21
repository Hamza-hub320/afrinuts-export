import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadProcessingQueue, processingQueueStatus } from '../netlify/functions/_lib/processingQueueStatus.ts';

test('queue access is limited to the four internal roles', () => {
    for (const role of ['OWNER','CEO','MANAGER','SUPERVISOR']) assert.equal(canReadProcessingQueue(role), true);
    for (const role of ['OPERATOR','FORKLIFT_OPERATOR','QC_OFFICER','FIELD_OFFICER','BUYER',undefined])
        assert.equal(canReadProcessingQueue(role), false);
});

test('response contains only lot references and receipt flags', () => {
    const result = processingQueueStatus([
        {status:'PENDING', batchIds:['LOT-A','MASTER'], buyerName:'private', pricePerKgFcfa:999},
        {status:'CANCELLED', batchIds:['LOT-B']},
        {status:'EXPIRED', batchIds:['LOT-C']},
        {status:'ACCEPTED', batchIds:['LOT-D'], companyName:'private'},
    ], [{masterBatchNumber:'MASTER', batchNumbers:['LOT-E'], receivedAt:12, buyerEmail:'private'}],
    [{batchNumber:'LOT-A', receivedAt:0}, {batchNumber:'LOT-D', receivedAt:42, destination:'private'}],
    x => x || []);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), {
        activeOfferBatchIds:['LOT-A','MASTER','LOT-D','LOT-E'],
        receivedByBatchNumber:{'LOT-A':false,'LOT-D':true,'LOT-E':true},
    });
});
